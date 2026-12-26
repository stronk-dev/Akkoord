package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

func setupMedia(t *testing.T, maxFile, quota int64, ff ...string) (*httptest.Server, *store.Store, string) {
	t.Helper()
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	dir := filepath.Join(t.TempDir(), "media")
	opts := []Option{WithRecordings(filepath.Join(t.TempDir(), "rec"), 1<<30), WithMedia(dir, maxFile, quota, "")}
	if len(ff) == 2 {
		opts = append(opts, WithFFmpeg(ff[0], ff[1]))
	}
	h := New(conn, opts...)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.(Handler).Close() })
	return ts, &store.Store{DB: conn}, dir
}

// ---------- fixtures ----------

// exifTIFF is a little-endian TIFF block with an Orientation, a capture
// time and a GPS IFD holding a latitude.
func exifTIFF(orientation uint16, taken string) []byte {
	le := binary.LittleEndian
	b := []byte("II*\x00\x08\x00\x00\x00")
	// IFD0 at 8: 3 entries (12 bytes each) + next = 2+36+4 = 42 -> ends at 50.
	exifAt, gpsAt := uint32(50), uint32(50+18)
	dateAt := gpsAt + 2 + 12 + 4
	ifd := func(entries ...[12]byte) []byte {
		out := le.AppendUint16(nil, uint16(len(entries)))
		for _, e := range entries {
			out = append(out, e[:]...)
		}
		return le.AppendUint32(out, 0)
	}
	ent := func(tag, typ uint16, count, val uint32) (e [12]byte) {
		le.PutUint16(e[0:], tag)
		le.PutUint16(e[2:], typ)
		le.PutUint32(e[4:], count)
		le.PutUint32(e[8:], val)
		return
	}
	b = append(b, ifd(ent(0x0112, 3, 1, uint32(orientation)), ent(0x8769, 4, 1, exifAt), ent(0x8825, 4, 1, gpsAt))...)
	b = append(b, ifd(ent(0x9003, 2, 20, dateAt))...)     // Exif IFD at 50: 18 bytes
	b = append(b, ifd(ent(0x0001, 2, 2, uint32('N')))...) // GPS IFD: GPSLatitudeRef "N"
	return append(b, append([]byte(taken), 0)...)         // the date string
}

func segment(m byte, payload []byte) []byte {
	out := []byte{0xFF, m, 0, 0}
	binary.BigEndian.PutUint16(out[2:], uint16(len(payload)+2))
	return append(out, payload...)
}

// photoJPEG is a w×h JPEG with Exif (orientation, time, GPS), an XMP
// packet, IPTC, a comment and a motion-photo trailer after the image.
func photoJPEG(t *testing.T, w, h int, orientation uint16) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x * 255 / w), uint8(y * 255 / h), 90, 255})
		}
	}
	var enc bytes.Buffer
	if err := jpeg.Encode(&enc, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	b := enc.Bytes()
	var out []byte
	out = append(out, b[:2]...)
	out = append(out, segment(0xE1, append([]byte("Exif\x00\x00"), exifTIFF(orientation, "2026:12:12 21:40:00")...))...)
	out = append(out, segment(0xE1, []byte("http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta>GPSLatitude 52</x:xmpmeta>"))...)
	out = append(out, segment(0xED, []byte("Photoshop 3.0\x00IPTC city Utrecht"))...)
	out = append(out, segment(0xFE, []byte("owner: Bas"))...)
	out = append(out, b[2:]...)
	return append(out, []byte("ftypmp42 MotionPhoto trailer GPS")...)
}

// scanData is everything from the first SOS to EOI.
func scanData(b []byte) []byte {
	i := bytes.Index(b, []byte{0xFF, 0xDA})
	j := bytes.LastIndex(b, []byte{0xFF, 0xD9})
	if i < 0 || j < i {
		return nil
	}
	return b[i : j+2]
}

func TestStripJPEGRemovesGPSKeepsPixels(t *testing.T) {
	in := photoJPEG(t, 64, 48, 6)
	if info := func() exifInfo { i, _ := stripJPEG(bytes.NewReader(in), &bytes.Buffer{}); return i }(); !info.HadGPS {
		t.Fatal("fixture: no GPS IFD read")
	}
	var out bytes.Buffer
	info, err := stripJPEG(bytes.NewReader(in), &out)
	if err != nil {
		t.Fatal(err)
	}
	if info.Orientation != 6 || info.Taken.IsZero() || info.Taken.Format("2006-01-02 15:04") != "2026-12-12 21:40" {
		t.Fatalf("read %+v", info)
	}
	o := out.Bytes()
	for _, leak := range []string{"GPS", "xmpmeta", "Utrecht", "owner", "MotionPhoto", "2026:12:12"} {
		if bytes.Contains(o, []byte(leak)) {
			t.Errorf("stripped JPEG still holds %q", leak)
		}
	}
	if !bytes.HasSuffix(o, []byte{0xFF, 0xD9}) {
		t.Error("data after the end of the image kept")
	}
	// The only Exif left is the orientation.
	i := bytes.Index(o, []byte("Exif\x00\x00"))
	if i < 0 {
		t.Fatal("orientation segment missing")
	}
	if again := parseExif(o[i+6:]); again.Orientation != 6 || again.HadGPS || !again.Taken.IsZero() {
		t.Fatalf("minimal exif = %+v", again)
	}
	// Pixels untouched: the entropy-coded data is byte for byte the same,
	// and both decode to the same image.
	if !bytes.Equal(scanData(in), scanData(o)) {
		t.Fatal("scan data changed")
	}
	a, _ := jpeg.Decode(bytes.NewReader(in[:bytes.LastIndex(in, []byte{0xFF, 0xD9})+2]))
	b, err := jpeg.Decode(bytes.NewReader(o))
	if err != nil || a.Bounds() != b.Bounds() {
		t.Fatalf("decode: %v", err)
	}
	for y := 0; y < 48; y++ {
		for x := 0; x < 64; x++ {
			if a.At(x, y) != b.At(x, y) {
				t.Fatalf("pixel %d,%d differs", x, y)
			}
		}
	}
}

func TestPhotoCopiesUpright(t *testing.T) {
	dir := t.TempDir()
	var o bytes.Buffer
	if _, err := stripJPEG(bytes.NewReader(photoJPEG(t, 3000, 2000, 6)), &o); err != nil {
		t.Fatal(err)
	}
	orig := filepath.Join(dir, "o.jpg")
	os.WriteFile(orig, o.Bytes(), 0o600)
	w, h, err := photoCopies(orig, filepath.Join(dir, "d.jpg"), filepath.Join(dir, "t.jpg"), 6)
	if err != nil || w != 2000 || h != 3000 {
		t.Fatalf("copies = %d×%d %v", w, h, err)
	}
	for f, long := range map[string]int{"d.jpg": displayPx, "t.jpg": thumbPx} {
		cfg, _, err := imageConfig(filepath.Join(dir, f))
		if err != nil || cfg.Height != long || cfg.Width >= cfg.Height {
			t.Errorf("%s = %+v %v (want portrait, long edge %d)", f, cfg, err, long)
		}
	}
	// A decompression bomb is refused from its header.
	bomb := filepath.Join(dir, "bomb.png")
	var png bytes.Buffer
	png.Write(pngSig)
	ihdr := binary.BigEndian.AppendUint32(binary.BigEndian.AppendUint32(nil, 30000), 30000)
	ihdr = append(ihdr, 8, 2, 0, 0, 0)
	png.Write(binary.BigEndian.AppendUint32(nil, uint32(len(ihdr))))
	png.WriteString("IHDR")
	png.Write(ihdr)
	png.Write(binary.BigEndian.AppendUint32(nil, pngCRC("IHDR", ihdr)))
	os.WriteFile(bomb, png.Bytes(), 0o600)
	if _, _, err := photoCopies(bomb, filepath.Join(dir, "x.jpg"), filepath.Join(dir, "y.jpg"), 0); err == nil || !strings.Contains(err.Error(), "too large") {
		t.Fatalf("bomb: %v", err)
	}
}

// movFile is a minimal MP4: ftyp, moov(mvhd, udta(©xyz), meta, trak(tkhd, udta)), mdat.
func movFile() []byte {
	box := func(typ string, body ...[]byte) []byte {
		b := bytes.Join(body, nil)
		out := binary.BigEndian.AppendUint32(nil, uint32(len(b)+8))
		return append(append(out, typ...), b...)
	}
	mvhd := make([]byte, 100)
	created := uint32(time.Date(2026, 12, 12, 20, 47, 30, 0, time.UTC).Sub(mac1904) / time.Second)
	binary.BigEndian.PutUint32(mvhd[4:], created)
	binary.BigEndian.PutUint32(mvhd[12:], 1000)  // timescale
	binary.BigEndian.PutUint32(mvhd[16:], 42500) // 42.5 s
	tkhd := make([]byte, 84)
	binary.BigEndian.PutUint32(tkhd[40:], 0)     // a = 0
	binary.BigEndian.PutUint32(tkhd[44:], 1<<16) // b = 1: rotated 90
	binary.BigEndian.PutUint32(tkhd[76:], 1920<<16)
	binary.BigEndian.PutUint32(tkhd[80:], 1080<<16)
	return append(append(box("ftyp", []byte("isom\x00\x00\x02\x00isomiso2")),
		box("moov", box("mvhd", mvhd), box("udta", box("\xa9xyz", []byte("+52.0907+005.1214/"))),
			box("meta", []byte("com.apple.quicktime.location.ISO6709 +52.09+005.12/")),
			box("trak", box("tkhd", tkhd), box("udta", []byte("loci GPS"))))...),
		box("mdat", bytes.Repeat([]byte{7}, 64))...)
}

func TestBlankMovMeta(t *testing.T) {
	p := filepath.Join(t.TempDir(), "v.mp4")
	in := movFile()
	os.WriteFile(p, in, 0o600)
	info, err := blankMovMeta(p)
	if err != nil {
		t.Fatal(err)
	}
	if info.Duration != 42.5 || info.Width != 1080 || info.Height != 1920 || time.UnixMilli(info.Created).UTC().Format("15:04:05") != "20:47:30" {
		t.Fatalf("info = %+v", info)
	}
	out, _ := os.ReadFile(p)
	if len(out) != len(in) {
		t.Fatal("size changed")
	}
	for _, typ := range []string{"udta", "meta", "\xa9xyz", "52.09", "GPS"} {
		if bytes.Contains(out, []byte(typ)) {
			t.Errorf("box %q still there", typ)
		}
	}
	if !bytes.Contains(out, []byte("mdat")) || !bytes.Contains(out, []byte("mvhd")) {
		t.Error("the media boxes must stay")
	}
	os.WriteFile(p, []byte("\x00\x00\x00\x20ftypisom\x00\x00\x00\xffmoov"), 0o600)
	if _, err := blankMovMeta(p); err == nil {
		t.Error("a broken container must be reported")
	}
}

// ---------- the API ----------

type mItem struct {
	ID        int64
	State     string
	Kind      string
	Received  int64
	SharedAt  int64  `json:"shared_at"`
	TakenAt   int64  `json:"taken_at"`
	TakenSrc  string `json:"taken_src"`
	Thumb     bool
	Display   bool
	Poster    bool
	Stream    string
	Warn      string
	Width     int
	Height    int
	Src       map[string]string
	CanDelete bool `json:"can_delete"`
}

type mList struct {
	Items []mItem
	Tray  []mItem
	Night struct {
		Key     string
		Aanhang bool
		Cover   int64
	}
	Quota *struct {
		Used, Max int64
		Warn      bool
	}
}

func mChunk(c *client, id int64, off int, b []byte) (int, int64) {
	c.t.Helper()
	var out struct{ Received int64 }
	code, body, _ := c.raw("PUT", "/api/media/"+itoa(id)+"/chunk?offset="+itoa(int64(off)), b, nil)
	json.Unmarshal(body, &out)
	return code, out.Received
}

// upload puts a whole file on night key and completes it.
func upload(t *testing.T, c *client, night, key string, data []byte, extra map[string]any) mItem {
	t.Helper()
	req := map[string]any{"night": night, "name": key + ".jpg", "size": len(data), "client_key": key}
	for k, v := range extra {
		req[k] = v
	}
	var it mItem
	if code := c.do("POST", "/api/media", req, &it); code != 201 {
		t.Fatalf("create %s = %d", key, code)
	}
	if code, got := mChunk(c, it.ID, 0, data); code != 200 || got != int64(len(data)) {
		t.Fatalf("chunk = %d %d", code, got)
	}
	var done mItem
	if code := c.do("POST", "/api/media/"+itoa(it.ID)+"/complete", nil, &done); code != 200 {
		t.Fatalf("complete = %d", code)
	}
	return done
}

func list(c *client, night string) (mList, string) {
	_, body, _ := c.raw("GET", "/api/media?night="+night, nil, nil)
	var l mList
	json.Unmarshal(body, &l)
	return l, string(body)
}

func TestMediaUploadResumeDedupe(t *testing.T) {
	ts, st, dir := setupMedia(t, 64<<20, 0)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	night := "n2026-12-12_avond_0"
	data := photoJPEG(t, 320, 200, 1)

	// Start, send half, "reload": the same client_key finds the row and its offset.
	req := map[string]any{"night": night, "name": "IMG_1.jpg", "size": len(data), "client_key": "k1", "taken_at": time.Date(2026, 12, 12, 21, 0, 0, 0, time.UTC).UnixMilli(), "taken_src": "file"}
	var it mItem
	if code := a.do("POST", "/api/media", req, &it); code != 201 || it.State != "uploading" {
		t.Fatalf("create = %d %+v", code, it)
	}
	half := len(data) / 2
	mChunk(a, it.ID, 0, data[:half])
	var again mItem
	if code := a.do("POST", "/api/media", req, &again); code != 200 || again.ID != it.ID || again.Received != int64(half) {
		t.Fatalf("resume = %d %+v", code, again)
	}
	if code, _ := mChunk(a, it.ID, half+10, data[half+10:]); code != 409 {
		t.Fatalf("gap = %d", code)
	}
	if code, got := mChunk(a, it.ID, half, data[half:]); code != 200 || got != int64(len(data)) {
		t.Fatalf("rest = %d %d", code, got)
	}
	var done mItem
	a.do("POST", "/api/media/"+itoa(it.ID)+"/complete", nil, &done)
	if done.State != "ready" || !done.Thumb || !done.Display || done.Width != 320 || done.SharedAt != 0 || done.TakenSrc != "exif" {
		t.Fatalf("done = %+v", done)
	}
	orig, _ := os.ReadFile(filepath.Join(dir, itoa(it.ID)+".o.jpg"))
	if bytes.Contains(orig, []byte("GPS")) || len(orig) == 0 {
		t.Fatal("stored original keeps GPS")
	}
	if _, err := os.Stat(filepath.Join(dir, itoa(it.ID)+".part")); err == nil {
		t.Fatal("part file left")
	}

	// The same bytes again: by hash before uploading, and found at complete.
	sum := sha256.Sum256(data)
	var dup struct {
		Dup  bool
		Item mItem
	}
	if code := a.do("POST", "/api/media", map[string]any{"night": night, "name": "copy.jpg", "size": len(data), "client_key": "k2", "sha256": hex.EncodeToString(sum[:])}, &dup); code != 200 || !dup.Dup || dup.Item.ID != it.ID {
		t.Fatalf("dedupe by hash = %d %+v", code, dup)
	}
	var it3 mItem
	a.do("POST", "/api/media", map[string]any{"night": night, "name": "airdrop.jpg", "size": len(data), "client_key": "k3"}, &it3)
	mChunk(a, it3.ID, 0, data)
	dup.Dup = false
	if code := a.do("POST", "/api/media/"+itoa(it3.ID)+"/complete", nil, &dup); code != 200 || !dup.Dup || dup.Item.ID != it.ID {
		t.Fatalf("dedupe at complete = %d %+v", code, dup)
	}
	if code := a.do("GET", "/api/media/"+itoa(it3.ID), nil, nil); code != 404 {
		t.Fatalf("duplicate row kept: %d", code)
	}

	// Not a photo or video: refused at the first chunk and dropped.
	var bad mItem
	a.do("POST", "/api/media", map[string]any{"night": night, "name": "x.jpg", "size": 20, "client_key": "k4"}, &bad)
	if code, _ := mChunk(a, bad.ID, 0, []byte("<html><script>x</script>")[:20]); code != 415 {
		t.Fatalf("html = %d", code)
	}
	if code := a.do("GET", "/api/media/"+itoa(bad.ID), nil, nil); code != 404 {
		t.Fatal("refused upload kept")
	}
	// Bad night, unknown event.
	if code := a.do("POST", "/api/media", map[string]any{"night": "2026-12-12", "size": 5}, nil); code != 400 {
		t.Fatalf("bad night = %d", code)
	}
	if code := a.do("POST", "/api/media", map[string]any{"night": "n2026-12-12__999", "size": 5}, nil); code != 400 {
		t.Fatalf("unknown event = %d", code)
	}
}

func TestMediaLimitsAndQuota(t *testing.T) {
	// The defaults (DESIGN §9b): 4 GB a file, 500 GB a band, a warning from 80%.
	if DefaultMediaMaxMB != 4096 || DefaultMediaQuotaGB != 500 || mediaQuotaWarn != 0.8 {
		t.Fatalf("defaults: %d MB, %d GB, %v", DefaultMediaMaxMB, DefaultMediaQuotaGB, mediaQuotaWarn)
	}
	ts, st, _ := setupMedia(t, 50_000, 100_000)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	if code := a.do("POST", "/api/media", map[string]any{"night": "n2026-12-12__0", "size": 60_000, "client_key": "big"}, nil); code != 413 {
		t.Fatalf("over the file limit = %d", code)
	}
	data := photoJPEG(t, 200, 150, 1)
	up := upload(t, a, "n2026-12-12__0", "p1", data, nil)
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{up.ID}}, nil)
	var l mList
	l, _ = list(a, "n2026-12-12__0")
	if l.Quota == nil || l.Quota.Used == 0 || l.Quota.Max != 100_000 {
		t.Fatalf("quota = %+v", l.Quota)
	}
	// Fill the band towards its quota: the warning shows from 80%, then uploads are refused.
	for i := 0; l.Quota.Used < 80_000 && i < 40; i++ {
		upload(t, a, "n2026-12-12__0", "f"+itoa(int64(i)), photoJPEG(t, 200+i, 150, 1), nil)
		l, _ = list(a, "n2026-12-12__0")
	}
	if !l.Quota.Warn {
		t.Fatalf("no warning at %d of %d", l.Quota.Used, l.Quota.Max)
	}
	var e struct{ Error string }
	if code := a.do("POST", "/api/media", map[string]any{"night": "n2026-12-12__0", "size": 40_000, "client_key": "over"}, &e); code != 507 || e.Error != "quota" {
		t.Fatalf("over quota = %d %+v", code, e)
	}
}

func TestMediaPrivacy(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	x := joined(t, ts, st, other, "Xander")
	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	next(t, bch, "presence")

	night := "n2026-12-12_avond_0"
	it := upload(t, a, night, "secret-dirk-sneeze", photoJPEG(t, 120, 80, 1), nil)
	paths := []string{"/api/media/" + itoa(it.ID), "/api/media/" + itoa(it.ID) + "/file?v=t", "/api/media/" + itoa(it.ID) + "/file?v=d", "/api/media/" + itoa(it.ID) + "/file?v=o"}

	// In Anna's tray: Bas sees nothing, not even a count; every endpoint is 404; no event reached him.
	l, raw := list(b, night)
	if len(l.Items) != 0 || len(l.Tray) != 0 || strings.Contains(raw, "secret") || strings.Contains(raw, `"id":`+itoa(it.ID)) {
		t.Fatalf("tray leaked: %s", raw)
	}
	_, nraw, _ := b.raw("GET", "/api/media/nights", nil, nil)
	if strings.Contains(string(nraw), "2026-12-12") {
		t.Fatalf("tray leaked into nights: %s", nraw)
	}
	for _, p := range paths {
		if code, _, _ := b.raw("GET", p, nil, nil); code != 404 {
			t.Errorf("Bas GET %s = %d", p, code)
		}
	}
	if code := b.do("DELETE", paths[0], nil, nil); code != 404 {
		t.Errorf("Bas deletes a tray item = %d", code)
	}
	if code := b.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil); code != 200 {
		t.Fatal("share call")
	}
	if l, _ := list(b, night); len(l.Items) != 0 {
		t.Fatal("Bas shared Anna's tray item")
	}
	noMediaEvent(t, bch, "the uploader's tray")
	la, _ := list(a, night)
	if len(la.Tray) != 1 || la.Tray[0].ID != it.ID {
		t.Fatalf("Anna's tray = %+v", la.Tray)
	}

	// Delen met band: Bas hears and sees it.
	var sh struct{ Shared []int64 }
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, &sh)
	if len(sh.Shared) != 1 {
		t.Fatalf("share = %+v", sh)
	}
	if !mediaEvent(t, bch) {
		t.Fatal("Bas got no event")
	}
	l, _ = list(b, night)
	if len(l.Items) != 1 || l.Night.Cover != it.ID || !l.Items[0].CanDelete {
		t.Fatalf("Bas's list = %+v", l)
	}
	for _, p := range paths {
		code, _, h := b.raw("GET", p, nil, nil)
		if code != 200 || !strings.Contains(h.Get("Cache-Control"), "no-store") {
			t.Errorf("Bas GET %s = %d %q", p, code, h.Get("Cache-Control"))
		}
	}
	// Range requests work (video seeking).
	if code, body, _ := b.raw("GET", paths[3], nil, map[string]string{"Range": "bytes=0-1"}); code != 206 || len(body) != 2 {
		t.Errorf("range = %d %d", code, len(body))
	}
	// Another band: 404 everywhere, also on its own band path.
	for _, p := range paths {
		if code, _, _ := x.raw("GET", p, nil, nil); code != 404 {
			t.Errorf("other band GET %s = %d", p, code)
		}
	}
	if l, _ := list(x, night); len(l.Items) != 0 {
		t.Fatal("other band sees the night")
	}

	// Any lid deletes a shared item.
	if code := b.do("DELETE", paths[0], nil, nil); code != 204 {
		t.Fatalf("lid deletes = %d", code)
	}
	if code, _, _ := a.raw("GET", paths[0], nil, nil); code != 404 {
		t.Fatal("deleted item still there")
	}
	// The uploader deletes their own tray item.
	own := upload(t, a, night, "own", photoJPEG(t, 90, 60, 1), nil)
	if code := a.do("DELETE", "/api/media/"+itoa(own.ID), nil, nil); code != 204 {
		t.Fatalf("uploader deletes = %d", code)
	}
}

func TestMayViewMediaTiers(t *testing.T) {
	shared := store.Media{Uploader: 1, State: "ready", SharedAt: 1}
	tray := store.Media{Uploader: 1, State: "ready"}
	cases := []struct {
		viewer  int64
		tier    string
		it      store.Media
		aanhang bool
		want    bool
	}{
		{1, tierLid, tray, false, true},        // the uploader's tray
		{2, tierLid, tray, true, false},        // nobody else's, flagged or not
		{2, tierAanhang, tray, true, false},    // never aanhang
		{2, tierLid, shared, false, true},      // lids see the band's
		{2, tierInvaller, shared, false, true}, // invallers too
		{2, tierAanhang, shared, false, false}, // aanhang: not an unflagged night
		{2, tierAanhang, shared, true, true},   // aanhang: a flagged night
		{2, "", shared, true, false},           // unknown tier: default deny
		{2, tierLid, store.Media{Uploader: 1, State: "processing", SharedAt: 1}, false, false},
		{2, tierLid, store.Media{Uploader: 1, State: "ready", SharedAt: 1, Warn: "meta"}, false, false},
	}
	for i, c := range cases {
		if got := mayViewMedia(c.viewer, c.tier, c.it, c.aanhang); got != c.want {
			t.Errorf("case %d: %v, want %v", i, got, c.want)
		}
	}
	if mayDeleteMedia(2, tierInvaller, shared) || !mayDeleteMedia(2, tierLid, shared) || !mayDeleteMedia(1, tierAanhang, tray) || mayDeleteMedia(2, tierLid, tray) {
		t.Error("delete rights")
	}
}

func TestMediaNightAanhangAndCover(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	night := "n2026-12-12__0"
	p1 := upload(t, a, night, "p1", photoJPEG(t, 60, 120, 1), nil) // portrait
	p2 := upload(t, a, night, "p2", photoJPEG(t, 120, 60, 1), nil) // landscape: the default cover
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{p1.ID, p2.ID}}, nil)
	l, _ := list(a, night)
	if l.Night.Cover != p2.ID {
		t.Fatalf("default cover = %d", l.Night.Cover)
	}
	var out mList
	if code := a.do("PUT", "/api/media/night?night="+night, map[string]any{"aanhang": true, "cover": p1.ID}, &out); code != 200 || !out.Night.Aanhang || out.Night.Cover != p1.ID {
		t.Fatalf("night = %d %+v", code, out.Night)
	}
	if code := a.do("PUT", "/api/media/night?night="+night, map[string]any{"cover": 99999}, nil); code != 400 {
		t.Fatalf("foreign cover = %d", code)
	}
	var ns []struct {
		Key   string
		Count int
		Cover string
	}
	a.do("GET", "/api/media/nights", nil, &ns)
	if len(ns) != 1 || ns[0].Count != 2 || !strings.Contains(ns[0].Cover, "/api/media/"+itoa(p1.ID)+"/") {
		t.Fatalf("nights = %+v", ns)
	}
}

func TestMediaOnTheTimeline(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(a, rec.ID, 0, data)
	var full recDoc
	a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &full)
	a.do("PUT", "/api/recordings/"+itoa(rec.ID), map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": full.Rev}, nil)
	start := time.Date(2026, 12, 12, 20, 2, 15, 0, time.UTC).UnixMilli()
	if code := a.do("PUT", "/api/media/clock?recording="+itoa(rec.ID), map[string]any{"start": start, "src": "start"}, nil); code != 200 {
		t.Fatalf("clock = %d", code)
	}
	photo := upload(t, b, "n2026-12-12__0", "solo", photoJPEG(t, 80, 60, 1), nil)
	// Its EXIF says 21:40 local; the device's own reading wins. Put it at 100 s.
	st.DB.Exec(`UPDATE media SET taken_at = ?, shared_at = 1 WHERE id = ?`, start+100_000, photo.ID)
	var marks struct {
		Marks []struct {
			ID int64
			T  float64
		}
		Clock *struct {
			Start, Offset int64
			Editable      bool
		}
	}
	a.do("GET", "/api/media/marks?recording="+itoa(rec.ID), nil, &marks)
	if len(marks.Marks) != 1 || marks.Marks[0].ID != photo.ID || marks.Marks[0].T != 100 || marks.Clock == nil || !marks.Clock.Editable {
		t.Fatalf("marks = %+v", marks)
	}
	// The uploader nudges the clock 10 s earlier: the photo sits 10 s later.
	if code := a.do("PUT", "/api/media/clock?recording="+itoa(rec.ID), map[string]any{"offset": -10_000}, &marks); code != 200 || marks.Marks[0].T != 110 {
		t.Fatalf("nudge = %d %+v", code, marks)
	}
	// Only the recording's uploader sets its clock; Bas cannot see Anna's private round at all.
	if code := b.do("PUT", "/api/media/clock?recording="+itoa(rec.ID), map[string]any{"offset": 0}, nil); code != 404 {
		t.Fatalf("Bas on a private round = %d", code)
	}
	// On a take: the source's clock, through its kept spans (a skip cut out 30-60 s).
	keeps := []recSpan{{0, 30}, {60, 600}}
	if tt, ok := onClock(keeps, 110); !ok || tt != 80 {
		t.Fatalf("onClock = %v %v", tt, ok)
	}
	if _, ok := onClock(keeps, 45); ok {
		t.Fatal("a photo in a cut-out stretch has no place on the take")
	}
}

func TestSignedMediaURL(t *testing.T) {
	s := &server{media: localMedia{t.TempDir()}, mediaOrigin: "https://media.example"}
	u := s.mediaSrc(3, 7, "t")
	if !strings.HasPrefix(u, "https://media.example/m/3/7/t?e=") {
		t.Fatalf("url = %s", u)
	}
	var exp int64
	var tok string
	q := u[strings.Index(u, "?")+1:]
	for _, kv := range strings.Split(q, "&") {
		k, v, _ := strings.Cut(kv, "=")
		if k == "e" {
			exp, _ = parseInt(v)
		} else {
			tok = v
		}
	}
	if tok != s.mediaToken(3, 7, "t", exp) || tok == s.mediaToken(3, 8, "t", exp) || tok == s.mediaToken(4, 7, "t", exp) || tok == s.mediaToken(3, 7, "o", exp) {
		t.Fatal("token not bound to band, item and file")
	}
}

func parseInt(s string) (int64, error) { return strconv.ParseInt(s, 10, 64) }

// noMediaEvent asserts that no media event reaches ch for a while.
func noMediaEvent(t *testing.T, ch <-chan liveEvent, what string) {
	t.Helper()
	end := time.After(300 * time.Millisecond)
	for {
		select {
		case ev := <-ch:
			if ev.Topic == "media" {
				t.Fatalf("%s: leaked a live event %+v", what, ev)
			}
		case <-end:
			return
		}
	}
}

func mediaEvent(t *testing.T, ch <-chan liveEvent) bool {
	t.Helper()
	end := time.After(time.Second)
	for {
		select {
		case ev := <-ch:
			if ev.Topic == "media" {
				return true
			}
		case <-end:
			return false
		}
	}
}

func TestVideoWithoutTranscoder(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ws, _ := st.CreateWorkspace(t.Context(), "Maanlicht")
	a := joined(t, ts, st, ws, "Mira")
	it := upload(t, a, "n2026-12-12_avond_0", "video", movFile(), nil)
	if it.State != "ready" || it.Src["z"] != "" || it.Src["s"] == "" {
		t.Fatalf("playback choices %+v", it)
	}
	if code, _, _ := a.raw("GET", it.Src["s"], nil, nil); code != 200 {
		t.Fatalf("original playback %d", code)
	}
	if code, _, _ := a.raw("GET", "/api/media/"+itoa(it.ID)+"/file?v=z", nil, nil); code != 404 {
		t.Fatalf("missing low stream %d", code)
	}
}

// With a real ffmpeg: a phone-like clip with a location gets a clean
// original (no location), a poster, a thumbnail and the 1080p playback copy.
func TestMediaVideoJob(t *testing.T) {
	ff, fp := FindFFmpeg("", "")
	if ff == "" || fp == "" {
		t.Skip("no ffmpeg on PATH")
	}
	src := filepath.Join(t.TempDir(), "clip.mov")
	out, err := exec.Command(ff, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=960x540:rate=25:duration=2", "-f", "lavfi", "-i", "sine=duration=2",
		"-c:v", "libx264", "-pix_fmt", "yuv444p", "-c:a", "aac", "-metadata", "location=+52.0907+005.1214/", "-metadata", "com.apple.quicktime.location.ISO6709=+52.0907+005.1214/",
		"-movflags", "use_metadata_tags", "-y", src).CombinedOutput()
	if err != nil {
		t.Skipf("ffmpeg cannot make the clip: %v %s", err, out)
	}
	ts, st, dir := setupMedia(t, 64<<20, 0, ff, fp)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	data, _ := os.ReadFile(src)
	it := upload(t, a, "n2026-12-12__0", "clip", data, nil)
	if it.Kind != "video" || it.State != "processing" {
		t.Fatalf("after upload = %+v", it)
	}
	var got mItem
	for end := time.Now().Add(60 * time.Second); time.Now().Before(end); time.Sleep(200 * time.Millisecond) {
		a.do("GET", "/api/media/"+itoa(it.ID), nil, &got)
		if got.State == "ready" && got.Stream != "" {
			break
		}
	}
	if got.State != "ready" || got.Stream != "copy" || !got.Poster || !got.Thumb || got.Width != 960 || got.Src["z"] == "" {
		t.Fatalf("after the jobs = %+v", got)
	}
	orig := filepath.Join(dir, itoa(it.ID)+".o.mov")
	tags, _ := exec.Command(fp, "-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "json", orig).Output()
	if strings.Contains(string(tags), "52.09") {
		t.Fatalf("location still in the original: %s", tags)
	}
	probe, _ := exec.Command(fp, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", filepath.Join(dir, itoa(it.ID)+".s.mp4")).Output()
	if strings.TrimSpace(string(probe)) != "h264,yuv420p" {
		t.Fatalf("playback copy = %q", probe)
	}
	code, _, h := a.raw("GET", "/api/media/"+itoa(it.ID)+"/file?v=s", nil, map[string]string{"Range": "bytes=0-99"})
	if code != 206 || h.Get("Content-Type") != "video/mp4" {
		t.Fatalf("stream = %d %s", code, h.Get("Content-Type"))
	}
	low := filepath.Join(dir, mLow(it.ID))
	vm, err := (tools{ffmpeg: ff, ffprobe: fp}).probeVideo(context.Background(), low)
	if err != nil || vm.Height != 480 || vm.Codec != "h264" || vm.Audio != "aac" || vm.PixFmt != "yuv420p" {
		t.Fatalf("low copy %+v: %v", vm, err)
	}
	data, _ = os.ReadFile(low)
	if bytes.Index(data, []byte("moov")) < 0 || bytes.Index(data, []byte("moov")) > bytes.Index(data, []byte("mdat")) {
		t.Fatal("low copy not progressive")
	}
	code, part, h := a.raw("GET", got.Src["z"], nil, map[string]string{"Range": "bytes=0-99"})
	if code != 206 || h.Get("Content-Type") != "video/mp4" || !bytes.Equal(part, data[:100]) {
		t.Fatalf("low range %d", code)
	}
	b := joined(t, ts, st, ws, "Una")
	if code, _, _ := b.raw("GET", got.Src["z"], nil, nil); code != 404 {
		t.Fatalf("another member can reach a private copy: %d", code)
	}
}

// A photo taken during a published song sits on that song's take, at the
// same moment of the music; the band sees it there, the clock stays the
// source uploader's.
func TestMediaOnATake(t *testing.T) {
	f := newTakeFixture(t)
	var res publishResult
	if code := f.a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev}, &res); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	take := f.takes(t)[f.src.Chapters[0].ID].Take // 0.2-1.0 s of the source
	start := time.Date(2026, 12, 12, 20, 0, 0, 0, time.UTC).UnixMilli()
	if code := f.a.do("PUT", "/api/media/clock?recording="+itoa(f.src.ID), map[string]any{"start": start, "src": "start"}, nil); code != 200 {
		t.Fatalf("clock = %d", code)
	}
	in := upload(t, f.b, "n2026-12-12__0", "in", photoJPEG(t, 40, 30, 1), nil)
	out := upload(t, f.b, "n2026-12-12__0", "out", photoJPEG(t, 41, 30, 1), nil)
	tray := upload(t, f.b, "n2026-12-12__0", "tray", photoJPEG(t, 42, 30, 1), nil)
	f.st.DB.Exec(`UPDATE media SET taken_at = ? WHERE id = ?`, start+700, in.ID)   // 0.7 s: on the take at 0.5 s
	f.st.DB.Exec(`UPDATE media SET taken_at = ? WHERE id = ?`, start+1500, out.ID) // 1.5 s: after the song
	f.st.DB.Exec(`UPDATE media SET taken_at = ? WHERE id = ?`, start+800, tray.ID) // in the song, but still in Bas's tray
	f.b.do("POST", "/api/media/share", map[string]any{"ids": []int64{in.ID, out.ID}}, nil)
	var marks struct {
		Marks []struct {
			ID int64
			T  float64
		}
		Clock any
	}
	_, raw, _ := f.c.raw("GET", "/api/media/marks?recording="+itoa(take), nil, nil)
	json.Unmarshal(raw, &marks)
	if len(marks.Marks) != 1 || marks.Marks[0].ID != in.ID || marks.Marks[0].T != 0.5 || marks.Clock != nil {
		t.Fatalf("Cor's marks on the take = %s", raw)
	}
	if strings.Contains(string(raw), "source") || strings.Contains(string(raw), "start") {
		t.Fatalf("the source leaks through the marks: %s", raw)
	}
	// Bas sees his own tray photo on the take too; nobody else does.
	var bm struct{ Marks []struct{ ID int64 } }
	f.b.do("GET", "/api/media/marks?recording="+itoa(take), nil, &bm)
	if len(bm.Marks) != 2 {
		t.Fatalf("Bas's marks = %+v", bm)
	}
}

// Aanhang: nothing of an unmarked night, never a tray item, never an
// upload; a lid's "Ook voor aanhang" opens the shared items of that night
// only, over HTTP and over the live channel.
func TestAanhangMedia(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	g := newClient(t, ts.URL)
	if tier := inviteAs(t, a, b, g, "aanhang", "Groupie"); tier != "aanhang" {
		t.Fatalf("tier = %q", tier)
	}
	gch, stop := stream(t, g, "groupie")
	defer stop()
	next(t, gch, "presence")

	night, other := "n2026-06-20_avond_0", "n2026-06-18_avond_0"
	tray := upload(t, a, night, "tray-secret", photoJPEG(t, 50, 40, 1), nil)
	shared := upload(t, a, night, "shared", photoJPEG(t, 51, 40, 1), nil)
	elsewhere := upload(t, a, other, "elsewhere", photoJPEG(t, 52, 40, 1), nil)
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{shared.ID, elsewhere.ID}}, nil)
	noMediaEvent(t, gch, "an unmarked night")

	hidden := func(when string, ids ...int64) {
		t.Helper()
		for _, id := range ids {
			for _, p := range []string{"/api/media/" + itoa(id), "/api/media/" + itoa(id) + "/file?v=t", "/api/media/" + itoa(id) + "/file?v=o"} {
				if code, _, _ := g.raw("GET", p, nil, nil); code != 404 {
					t.Errorf("%s: aanhang GET %s = %d", when, p, code)
				}
			}
		}
	}
	l, _ := list(g, night)
	_, nraw, _ := g.raw("GET", "/api/media/nights", nil, nil)
	if len(l.Items)+len(l.Tray) != 0 || strings.Contains(string(nraw), "2026") {
		t.Fatalf("unmarked night visible: %+v %s", l, nraw)
	}
	hidden("unmarked", tray.ID, shared.ID, elsewhere.ID)

	// No uploading, sharing, deleting or night settings for aanhang.
	for _, c := range []struct{ method, path string }{{"POST", "/api/media"}, {"POST", "/api/media/share"}, {"DELETE", "/api/media/" + itoa(shared.ID)},
		{"PUT", "/api/media/night?night=" + night}, {"PUT", "/api/media/" + itoa(shared.ID) + "/chunk?offset=0"}, {"PUT", "/api/media/clock?recording=1"}} {
		if code := g.do(c.method, c.path, map[string]any{"night": night, "size": 10, "ids": []int64{shared.ID}, "aanhang": true}, nil); code != 403 {
			t.Errorf("aanhang %s %s = %d, want 403", c.method, c.path, code)
		}
	}
	// Only a lid marks a night.
	if code := g.do("PUT", "/api/media/night?night="+night, map[string]any{"aanhang": true}, nil); code != 403 {
		t.Fatal("aanhang marked a night")
	}
	if code := a.do("PUT", "/api/media/night?night="+night, map[string]any{"aanhang": true}, nil); code != 200 {
		t.Fatalf("mark = %d", code)
	}
	if !mediaEvent(t, gch) {
		t.Fatal("aanhang not told the night opened")
	}
	l, raw := list(g, night)
	if len(l.Items) != 1 || l.Items[0].ID != shared.ID || len(l.Tray) != 0 || l.Quota != nil || strings.Contains(raw, "tray-secret") || strings.Contains(raw, `"can_manage":true`) {
		t.Fatalf("marked night for aanhang: %s", raw)
	}
	if l.Items[0].CanDelete {
		t.Fatal("aanhang may delete")
	}
	hidden("marked", tray.ID, elsewhere.ID)
	if code, _, _ := g.raw("GET", "/api/media/"+itoa(shared.ID)+"/file?v=d", nil, nil); code != 200 {
		t.Fatalf("aanhang file = %d", code)
	}
	_, nraw, _ = g.raw("GET", "/api/media/nights", nil, nil)
	if !strings.Contains(string(nraw), night) || strings.Contains(string(nraw), other) {
		t.Fatalf("nights for aanhang: %s", nraw)
	}
	// Live: a newly shared item of the marked night reaches aanhang; one of another night does not.
	late := upload(t, a, other, "late", photoJPEG(t, 53, 40, 1), nil)
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{late.ID}}, nil)
	noMediaEvent(t, gch, "another night")
	more := upload(t, a, night, "more", photoJPEG(t, 54, 40, 1), nil)
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{more.ID}}, nil)
	if !mediaEvent(t, gch) {
		t.Fatal("aanhang missed a share on a marked night")
	}
	// Switched off again: aanhang hears it (to drop what it showed) and sees nothing.
	a.do("PUT", "/api/media/night?night="+night, map[string]any{"aanhang": false}, nil)
	if !mediaEvent(t, gch) {
		t.Fatal("aanhang not told the night closed")
	}
	if l, _ := list(g, night); len(l.Items) != 0 {
		t.Fatal("closed night still visible")
	}
	hidden("closed", shared.ID, more.ID)
}

package server

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// heifFile builds a small HEIF: an image item, an Exif item and an XMP
// item (mime, RDF/XML), each with one extent in mdat.
func heifFile(exif, xmp []byte) []byte {
	box := func(typ string, body ...[]byte) []byte {
		b := bytes.Join(body, nil)
		return append(append(binary.BigEndian.AppendUint32(nil, uint32(len(b)+8)), typ...), b...)
	}
	full := func(typ string, ver byte, body ...[]byte) []byte {
		return box(typ, append([]byte{ver, 0, 0, 0}, bytes.Join(body, nil)...))
	}
	infe := func(id uint16, typ string, extra string) []byte {
		return full("infe", 2, binary.BigEndian.AppendUint16(nil, id), []byte{0, 0}, []byte(typ), []byte("\x00"+extra))
	}
	image := bytes.Repeat([]byte{0x42}, 32)
	items := [][]byte{image, exif, xmp}
	meta := func(base uint32) []byte {
		iloc := []byte{0x44, 0x00, 0, 3}
		off := base
		for i, data := range items {
			iloc = binary.BigEndian.AppendUint16(iloc, uint16(i+1))
			iloc = append(iloc, 0, 0, 0, 1) // data_reference_index, one extent
			iloc = binary.BigEndian.AppendUint32(iloc, off)
			iloc = binary.BigEndian.AppendUint32(iloc, uint32(len(data)))
			off += uint32(len(data))
		}
		return full("meta", 0,
			full("hdlr", 0, []byte("\x00\x00\x00\x00pict"), make([]byte, 13)),
			full("iinf", 0, []byte{0, 3}, infe(1, "hvc1", ""), infe(2, "Exif", ""), infe(3, "mime", "application/rdf+xml\x00")),
			full("iloc", 0, iloc))
	}
	ftyp := box("ftyp", []byte("heic\x00\x00\x00\x00mif1heic"))
	m := meta(0)
	base := uint32(len(ftyp) + len(m) + 8)
	return bytes.Join([][]byte{ftyp, meta(base), box("mdat", bytes.Join(items, nil))}, nil)
}

func TestBlankHEIC(t *testing.T) {
	exif := []byte("\x00\x00\x00\x06Exif\x00\x00MM GPSLatitude 52.0907")
	xmp := []byte(`<x:xmpmeta><exif:GPSLatitude>52,5.4N</exif:GPSLatitude></x:xmpmeta>`)
	raw := heifFile(exif, xmp)
	path := filepath.Join(t.TempDir(), "photo.heic")
	os.WriteFile(path, raw, 0o600)
	if heicClean(path) {
		t.Fatal("a HEIC with Exif counts as clean")
	}
	if err := blankHEIC(path); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(path)
	if len(got) != len(raw) || bytes.Contains(got, []byte("GPS")) || !bytes.Contains(got, bytes.Repeat([]byte{0x42}, 32)) {
		t.Fatalf("blanked: same size %v, GPS left %v", len(got) == len(raw), bytes.Contains(got, []byte("GPS")))
	}
	if !heicClean(path) {
		t.Fatal("blanked HEIC is not clean")
	}
	// A container the walk cannot read is refused, never half cleaned.
	broken := append([]byte(nil), raw[:len(raw)-40]...)
	os.WriteFile(path, broken, 0o600)
	if blankHEIC(path) == nil || heicClean(path) {
		t.Fatal("a truncated HEIC was accepted")
	}
}

// machineMedia starts an app with recordings and media but no ffmpeg, and
// one machine that holds preparation, video copies and alignment.
func machineMedia(t *testing.T) (*machineRig, fakeWorker, string) {
	t.Helper()
	dir := t.TempDir()
	mdir := filepath.Join(dir, "media")
	r := machineSetup(t, WithRecordings(filepath.Join(dir, "recordings"), 8<<20), WithMedia(mdir, 0, 0, ""))
	kinds := []string{"mprep", "mstream", "align", "align-vocal"}
	id, lane := r.fakeMachine("kelder", kinds...)
	for _, k := range kinds {
		r.duty(id, "job:"+k, true, 200)
	}
	r.until("lanes", func() bool { return len(lane().Duties) == len(kinds) })
	w := fakeWorker{t, r, id, lane}
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["mprep","mstream","align","align-vocal"],"slots":{"audio":1}}`)
	return r, w, mdir
}

type mediaClaim struct {
	Lease, Kind string
	Size        int64
	Recipe      struct {
		Photo, Poster, Low, LowOnly bool
		Step                        float64
	}
}

func (f fakeWorker) claimAs(kind string) (mediaClaim, int) {
	f.t.Helper()
	b, _ := json.Marshal(map[string]any{"kinds": []string{kind}})
	code, raw := f.do("POST", "/claim", "", b, map[string]string{"X-Jobs": version.JobsProtocol})
	var c mediaClaim
	if code == 200 {
		json.Unmarshal(raw, &c)
	}
	return c, code
}

func mp4Bytes() []byte {
	return append([]byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2"), bytes.Repeat([]byte{1}, 256)...)
}

// A photo or video reaches a machine only after its location was removed
// here; the machine's outputs are checked before they are installed.
func TestMachineMediaWork(t *testing.T) {
	ctx := t.Context()
	r, w, mdir := machineMedia(t)
	s := r.link.s
	a := r.ad
	item := func(id int64) store.Media {
		t.Helper()
		ws := s.st.DB.QueryRow("SELECT workspace_id FROM media WHERE id=?", id)
		var wsID int64
		ws.Scan(&wsID)
		it, err := s.st.MediaByID(ctx, wsID, id)
		if err != nil {
			t.Fatal(err)
		}
		return it
	}
	jobState := func(id int64, kind string) string {
		var st string
		s.st.DB.QueryRow("SELECT state FROM jobs WHERE media_id=? AND kind=?", id, kind).Scan(&st)
		return st
	}

	// A video: the Go walk blanks its location at upload, so mprep may go
	// to the machine at once.
	video := upload(t, a, "n2026-12-12_avond_0", "clip", movFile(), nil)
	if video.State != "processing" {
		t.Fatalf("video after upload: %+v", video)
	}
	c, code := w.claimAs("mprep")
	if code != 200 || c.Kind != "mprep" || !c.Recipe.Poster || c.Recipe.Photo {
		t.Fatalf("mprep claim %d %+v", code, c)
	}
	code, src := w.do("GET", "/source", c.Lease, nil, nil)
	if code != 200 || int64(len(src)) != c.Size || bytes.Contains(src, []byte("52.09")) {
		t.Fatalf("source %d, location left %v", code, bytes.Contains(src, []byte("52.09")))
	}
	meta := map[string]any{"duration": 42.5, "width": 1080, "height": 1920, "codec": "hevc", "pix_fmt": "yuv420p10le", "audio": "aac"}
	poster := photoJPEG(t, 320, 180, 1)
	for label, bad := range map[string]struct {
		outs []output
		meta map[string]any
	}{
		"no size":           {nil, map[string]any{"duration": 42.5, "codec": "hevc"}},
		"another length":    {nil, map[string]any{"duration": 90, "width": 1080, "height": 1920, "codec": "hevc"}},
		"odd codec":         {nil, map[string]any{"duration": 42.5, "width": 1080, "height": 1920, "codec": "../x"}},
		"poster not a JPEG": {[]output{{"poster.jpg", []byte("not a picture")}}, meta},
	} {
		if code := w.complete(c.Lease, bad.outs, bad.meta, false); code != 422 {
			t.Fatalf("%s: %d", label, code)
		}
	}
	if code := w.complete(c.Lease, []output{{"stream.mp4", mp4Bytes()}}, meta, false); code != 400 {
		t.Fatalf("an output mprep does not make: %d", code)
	}
	if code := w.complete(c.Lease, []output{{"poster.jpg", poster}}, meta, false); code != 204 {
		t.Fatalf("mprep complete %d", code)
	}
	it := item(video.ID)
	if it.State != "ready" || !it.Poster || !it.Thumb || it.Width != 1080 || it.Stream != "" {
		t.Fatalf("after mprep: %+v", it)
	}
	if p, _ := os.ReadFile(filepath.Join(mdir, mPoster(video.ID))); bytes.Contains(p, []byte("GPS")) || bytes.Contains(p, []byte("Utrecht")) {
		t.Fatal("the poster kept its metadata")
	}
	waitFor(t, "mstream queued", func() bool { return jobState(video.ID, "mstream") == "queued" })
	c, code = w.claimAs("mstream")
	if code != 200 || c.Kind != "mstream" || !c.Recipe.Low || c.Recipe.LowOnly {
		t.Fatalf("mstream claim %d", code)
	}
	if code := w.complete(c.Lease, []output{{"stream.mp4", []byte("RIFF....WAVE")}}, nil, false); code != 422 {
		t.Fatalf("a copy that is no MP4: %d", code)
	}
	if code := w.complete(c.Lease, []output{{"stream.mp4", mp4Bytes()}}, nil, true); code != 422 {
		t.Fatalf("a wrong checksum: %d", code)
	}
	if code := w.complete(c.Lease, []output{{"stream.mp4", mp4Bytes()}, {"low.mp4", []byte("not an mp4")}}, nil, false); code != 422 {
		t.Fatalf("invalid low copy %d", code)
	}
	if code := w.complete(c.Lease, []output{{"stream.mp4", mp4Bytes()}, {"low.mp4", mp4Bytes()}}, nil, false); code != 204 {
		t.Fatalf("mstream complete %d", code)
	}
	if it := item(video.ID); it.Stream != "copy" || !it.LowCopy {
		t.Fatalf("after mstream: %+v", it)
	}
	if b, _ := os.ReadFile(filepath.Join(mdir, mStream(video.ID))); !bytes.Equal(b, mp4Bytes()) {
		t.Fatal("playback copy not installed")
	}

	if b, _ := os.ReadFile(filepath.Join(mdir, mLow(video.ID))); !bytes.Equal(b, mp4Bytes()) {
		t.Fatal("low playback copy not installed")
	}

	// A previous release already finished the normal stream. Backfill just
	// the missing 480p copy on restart, without replacing the existing stream.
	if _, err := s.st.DB.Exec(`UPDATE jobs SET spec_json='{}' WHERE media_id=? AND kind='mstream'`, video.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.st.DB.Exec(`UPDATE media SET low_copy=0 WHERE id=?`, video.ID); err != nil {
		t.Fatal(err)
	}
	s.deriveMedia()
	c, code = w.claimAs("mstream")
	if code != 200 || !c.Recipe.Low || !c.Recipe.LowOnly {
		t.Fatalf("backfill claim %d %+v", code, c)
	}
	if code := w.complete(c.Lease, []output{{"low.mp4", mp4Bytes()}}, nil, false); code != 204 {
		t.Fatalf("backfill %d", code)
	}
	if it := item(video.ID); it.Stream != "copy" || !it.LowCopy {
		t.Fatalf("backfill %+v", it)
	}
	s.deriveMedia()
	if _, code := w.claimAs("mstream"); code != 204 {
		t.Fatalf("duplicate backfill %d", code)
	}

	// A HEIC: mclean blanks it here first; only then may the machine
	// convert it. The JPEG is written again without metadata.
	exif := []byte("\x00\x00\x00\x06Exif\x00\x00MM GPSLatitude 52.0907")
	heic := heifFile(exif, []byte("<x:xmpmeta>GPS 52.09</x:xmpmeta>"))
	photo := upload(t, a, "n2026-12-12_avond_0", "heic", heic, nil)
	waitFor(t, "mclean done", func() bool { return jobState(photo.ID, "mclean") == "done" })
	orig := filepath.Join(mdir, mOrig(photo.ID, "heic"))
	if b, _ := os.ReadFile(orig); bytes.Contains(b, []byte("GPS")) {
		t.Fatal("location left in the HEIC")
	}
	c, code = w.claimAs("mprep")
	if code != 200 || !c.Recipe.Photo {
		t.Fatalf("HEIC mprep claim %d %+v", code, c)
	}
	if _, src := w.do("GET", "/source", c.Lease, nil, nil); bytes.Contains(src, []byte("GPS")) {
		t.Fatal("the machine got the location")
	}
	if code := w.complete(c.Lease, []output{{"photo.jpg", []byte("\xff\xd8 not really")}}, nil, false); code != 422 {
		t.Fatalf("a broken JPEG: %d", code)
	}
	if code := w.complete(c.Lease, []output{{"photo.jpg", photoJPEG(t, 64, 48, 6)}}, nil, false); code != 204 {
		t.Fatalf("HEIC complete %d", code)
	}
	it = item(photo.ID)
	if it.State != "ready" || it.Ext != "jpg" || it.Warn != "" || !it.Display || !it.Thumb {
		t.Fatalf("after the conversion: %+v", it)
	}
	b, err := os.ReadFile(filepath.Join(mdir, mOrig(photo.ID, "jpg")))
	for _, leak := range []string{"GPS", "xmpmeta", "Utrecht", "owner", "MotionPhoto"} {
		if err != nil || bytes.Contains(b, []byte(leak)) {
			t.Fatalf("the JPEG kept %q (%v)", leak, err)
		}
	}
	if _, err := os.Stat(orig); !os.IsNotExist(err) {
		t.Fatal("the HEIC stayed")
	}

	// A HEIC the walk cannot read stays here: with no ffmpeg here it fails
	// and never reaches the machine.
	bad := upload(t, a, "n2026-12-12_avond_0", "kapot", append([]byte("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic"), bytes.Repeat([]byte{9}, 64)...), nil)
	waitFor(t, "kapot failed", func() bool { return item(bad.ID).State == "failed" })
	if it := item(bad.ID); it.Warn != "meta" {
		t.Fatalf("unreadable HEIC: %+v", it)
	}
	if _, code := w.claimAs("mprep"); code != 204 {
		t.Fatalf("an unclean HEIC went out: %d", code)
	}

	// An item marked warn never goes out, whatever is queued for it.
	other := movFile()
	other[len(other)-1] = 8 // another clip, not a duplicate
	warned := upload(t, a, "n2026-12-12_avond_0", "warn", other, nil)
	waitFor(t, "warn queued", func() bool { return jobState(warned.ID, "mprep") == "queued" })
	s.st.DB.Exec("UPDATE media SET warn='meta' WHERE id=?", warned.ID)
	if _, code := w.claimAs("mprep"); code != 204 {
		t.Fatalf("a warned video went out: %d", code)
	}
	if jobState(warned.ID, "mprep") != "queued" {
		t.Fatal("the warned item's job was taken")
	}
	s.st.DB.Exec("UPDATE media SET warn='' WHERE id=?", warned.ID)

	// A HEIC changed back after mclean (an upload from before mclean
	// existed looks the same): checked once more, it stays here.
	again := upload(t, a, "n2026-12-12_avond_0", "opnieuw", heifFile(exif, []byte("<x/>")), nil)
	waitFor(t, "mclean done", func() bool { return jobState(again.ID, "mclean") == "done" })
	// The warned video's job comes first in the queue: take it out of the way.
	if c, code := w.claimAs("mprep"); code == 200 {
		w.do("POST", "/fail", c.Lease, []byte(`{"reason":"input"}`), nil)
	}
	os.WriteFile(filepath.Join(mdir, mOrig(again.ID, "heic")), heifFile(exif, []byte("<x/>")), 0o600)
	if _, code := w.claimAs("mprep"); code != 204 {
		t.Fatalf("a HEIC with Exif went out: %d", code)
	}
	if it := item(again.ID); it.Warn != "meta" {
		t.Fatalf("the HEIC was not kept here: %+v", it)
	}
}

// Alignment on a machine: the recording's audio goes out with the step
// only, an envelope comes back, and this server makes the proposal.
func TestMachineAlignment(t *testing.T) {
	r, w, _ := machineMedia(t)
	s := r.link.s
	a := r.ad
	_, rec := partUpload(t, a, partFixture())
	song, _ := mkSong(t, a, "Title: Maanlicht\n[Vers]\nOnder de maan\nNog een stap\n[Refrein]\nNaar het plein\n")
	s.st.DB.Exec("UPDATE recordings SET duration=120,probed=1,chapters_json=? WHERE id=?", fmt.Sprintf(`[{"id":"ch1","start":60,"end":120,"song":%d}]`, song), rec)
	s.st.PrepareAlignmentJobs(t.Context())
	waitFor(t, "align queued", func() bool {
		var n int
		s.st.DB.QueryRow("SELECT count(*) FROM jobs WHERE kind='align' AND state='queued'").Scan(&n)
		return n == 1
	})
	c, code := w.claimAs("align")
	if code != 200 || c.Recipe.Step != mediaproc.EnvelopeStep {
		t.Fatalf("align claim %d %+v", code, c)
	}
	if code, src := w.do("GET", "/source", c.Lease, nil, nil); code != 200 || !bytes.Equal(src, partFixture()) {
		t.Fatalf("source %d", code)
	}
	amps := make([]float64, int(120/mediaproc.EnvelopeStep))
	for i := range amps {
		amps[i] = 0.1 + 0.8*float64(i%40)/40
	}
	short := mediaproc.EnvelopeBytes(amps[:200]) // 10 s of a 120 s recording
	loud := mediaproc.EnvelopeBytes([]float64{2})
	for label, b := range map[string][]byte{"too short": short, "out of range": loud, "not whole floats": []byte{1, 2, 3}} {
		if code := w.complete(c.Lease, []output{{"envelope.f32", b}}, nil, false); code != 422 {
			t.Fatalf("%s: %d", label, code)
		}
	}
	if code := w.complete(c.Lease, []output{{"envelope.f32", mediaproc.EnvelopeBytes(amps)}}, nil, false); code != 204 {
		t.Fatalf("align complete %d", code)
	}
	var proposals int
	s.st.DB.QueryRow("SELECT count(*) FROM jobs WHERE kind='align' AND state='done' AND runner_id=?", w.id).Scan(&proposals)
	if proposals != 1 {
		t.Fatal("the alignment job did not finish on the machine")
	}
	s.st.DB.QueryRow("SELECT count(*) FROM song_alignment_proposals WHERE recording_id=?", rec).Scan(&proposals)
	if proposals != 1 {
		t.Fatal("no proposal from the machine's envelope")
	}
}

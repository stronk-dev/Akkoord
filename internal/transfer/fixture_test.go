package transfer

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"image"
	"image/png"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func instance(t *testing.T) (string, *store.Store) {
	t.Helper()
	root := t.TempDir()
	for _, dir := range []string{"recordings", "media"} {
		check(t, os.Mkdir(filepath.Join(root, dir), 0700))
	}
	conn, err := dbtest.Open(t.Context(), filepath.Join(root, "akkoord.db"))
	check(t, err)
	t.Cleanup(func() { conn.Close() })
	return root, &store.Store{DB: conn}
}

func readFile(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	check(t, err)
	return b
}

// Include empty directories and any SQLite sidecars as well as file contents.
// Keep the target closed so its own WAL maintenance cannot mask a change.
func fingerprint(t *testing.T, root string) [32]byte {
	t.Helper()
	var tree bytes.Buffer
	check(t, filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		fmt.Fprintf(&tree, "%q %s %d\n", path, info.Mode(), info.ModTime().UnixNano())
		if !d.IsDir() {
			fmt.Fprintf(&tree, "%x\n", sha256.Sum256(readFile(t, path)))
		}
		return nil
	}))
	return sha256.Sum256(tree.Bytes())
}

type fixture struct {
	target string
	before [32]byte
	v1     []byte
	m      manifest
	files  map[string][]byte
}

func (f fixture) unchanged(t *testing.T) {
	t.Helper()
	if fingerprint(t, f.target) != f.before {
		t.Fatal("preview changed the target instance")
	}
}

func (f fixture) blob(id int64, b []byte) blob {
	path := fmt.Sprintf("blobs/%d", id)
	f.files[path] = b
	return blob{path, int64(len(b)), fmt.Sprintf("%x", sha256.Sum256(b))}
}

// Write only packages made by this test, never a general purpose export.
func archive(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for n, data := range files {
		w, err := z.Create(n)
		check(t, err)
		_, err = w.Write(data)
		check(t, err)
	}
	check(t, z.Close())
	return out.Bytes()
}

func (f fixture) bundle(t *testing.T) []byte {
	t.Helper()
	b, err := json.Marshal(f.m)
	check(t, err)
	files := map[string][]byte{"manifest.json": b}
	for n, data := range f.files {
		files[n] = data
	}
	return archive(t, files)
}

func instances(t *testing.T) fixture {
	t.Helper()
	ctx := t.Context()
	target, empty := instance(t)
	var n int
	check(t, empty.DB.QueryRow("SELECT count(*) FROM workspaces").Scan(&n))
	if n != 0 {
		t.Fatal("non-empty target")
	}
	check(t, empty.DB.QueryRow("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").Scan(&n))
	t.Logf("Synthetic instance schema %d, %d application tables", db.Latest(), n)
	check(t, empty.DB.Close())
	f := fixture{target: target, before: fingerprint(t, target), files: map[string][]byte{}}
	source, st := instance(t)
	exec := func(q string, args ...any) {
		t.Helper()
		_, err := st.DB.Exec(q, args...)
		check(t, err)
	}
	ws, err := st.CreateWorkspace(ctx, "River")
	check(t, err)
	other, err := st.CreateWorkspace(ctx, "Hill")
	check(t, err)
	join := func() (string, int64) {
		token, err := st.CreateSetup(ctx, ws, time.Hour)
		check(t, err)
		session, id, _, err := st.Join(ctx, token, "Robin", 0, true)
		check(t, err)
		return session, id
	}
	session, a := join()
	_, b := join()
	me, err := st.SessionMember(ctx, session)
	check(t, err)
	first, err := st.CreateSong(ctx, ws, a, "Title: Light\n\n[Intro]\nG\n")
	check(t, err)
	head, err := st.SaveSong(ctx, ws, first.ID, first.Rev, b, "Title: Light\n\n[Intro]\nG D\n", false)
	check(t, err)
	fork, err := st.ForkVersion(ctx, ws, head.ID, 0, head.Rev, a, "Quiet")
	check(t, err)
	versions, err := st.Versions(ctx, ws, head.ID)
	check(t, err)
	if len(versions) != 2 || versions[0].ID != fork.ForkOf || fork.ForkRev != head.Rev {
		t.Fatal("missing fork")
	}
	rows := fmt.Sprintf(`{"items":[{"song":%d},{"song":%d,"version":%d}]}`, head.ID, head.ID, fork.ID)
	sl, err := st.CreateSetlist(ctx, ws, "Two endings", []byte(rows))
	check(t, err)
	link, err := st.CreateShareLink(ctx, store.ShareLink{WorkspaceID: ws, Kind: "song", TargetID: head.ID, Rights: "public-scat"}, a)
	check(t, err)
	check(t, st.Revoke(ctx, me, link.Ref))
	if _, err := st.ResolveShareLink(ctx, link.Token); err != store.ErrNotFound {
		t.Fatalf("share survived revocation: %v", err)
	}
	exec("INSERT INTO band_connections(from_ws,to_ws,requested_by,note,state,created_at) VALUES(?,?,?,'other-band-history','accepted',1)", ws, other, b)
	exec("INSERT INTO song_files(workspace_id,song_id,name,mime,size,data,created_by) VALUES(?,?,'score.pdf','application/pdf',?,?,?)", ws, head.ID, len(score), []byte(score), b)
	rec, media := filepath.Join(source, "recordings"), filepath.Join(source, "media")
	for i, v := range []struct{ visibility, state, body string }{{"band", "published", wavHead + "audio-original"}, {"private", "draft", "private-mix"}} {
		exec(`INSERT INTO recordings(id,workspace_id,day,uploaded_by,ext,size,received,state,visibility) VALUES(?,?,'2026-01-03',?,'wav',?,?,?,?)`, i+1, ws, a, len(v.body), len(v.body), v.state, v.visibility)
		check(t, os.WriteFile(filepath.Join(rec, fmt.Sprintf("%d.wav", i+1)), []byte(v.body), 0600))
	}
	// A detached recording belongs only to its owner. No band projection
	// may chase the member's account to include the recording.
	exec(`INSERT INTO recordings(id,workspace_id,owner_account,day,ext,size,received,state,visibility)
 VALUES(3,NULL,?,'2026-01-03','wav',13,13,'draft','private')`, me.Account)
	check(t, os.WriteFile(filepath.Join(rec, "3.wav"), []byte("personal-only"), 0600))
	// The cleaned bytes differ from the original upload's length and digest.
	for i, body := range []string{"cleaned-picture", "private-tray"} {
		exec(`INSERT INTO media(id,workspace_id,day,uploader_id,name,ext,kind,state,size,received,shared_at,created_at,updated_at)
  VALUES(?,?,'2026-01-03',?,'image','jpg','photo','ready',99,99,NULLIF(?,0),1,1)`, i+1, ws, b, 1-i)
		check(t, os.WriteFile(filepath.Join(media, fmt.Sprintf("%d.o.jpg", i+1)), []byte(body), 0600))
	}
	// Build a closed projection from this fixture's known source identities.
	// No IDs escape an installation and matching names do not collapse authors.
	f.m = manifest{Format: format, Version: version, Schema: db.Latest(), Band: "River",
		People: []person{{ID: 11, Name: "Robin", Tier: "lid", Instrument: "gitaar", Roles: []role{{"zang", true}, {"geluid", false}}}, {ID: 12, Name: "Robin", Tier: "lid"}},
		Songs: []song{
			{ID: 21, Title: head.Title, Head: 32, BandRow: 22, Grips: 61, Status: "klaar"},
			{ID: 22, Title: head.Title, Head: 32, VersionOf: 21, VersionName: versions[0].Name, Grips: 61, Status: "klaar"},
			{ID: 23, Title: fork.Title, Head: 33, VersionOf: 21, VersionName: fork.Name, ForkRow: 22, ForkRev: 32, Old: true, Status: "klaar"},
		},
		Setlists: []setlist{{ID: 41, Name: sl.Name, Date: "2027-01-15", Place: "De Kelder", Items: []slot{{Song: 21, Capo: new(2)}, {Break: true, Note: "Pauze"}, {Song: 21, Version: 23, Join: true}}}},
	}
	f.m.Series, f.m.Events, f.m.Available, f.m.Agreements, f.m.Refs, f.m.Roles = []series{}, []event{}, []answer{}, []agreement{}, []songRef{}, []songRoles{}
	f.m.Played, f.m.Gear, f.m.Comments, f.m.Ratings, f.m.Nights, f.m.Shares = []playedDay{}, []gearItem{}, []thread{}, []rating{}, []night{}, []share{}
	// Band grips of the Bandversie (mirrored on the root), the snapshot saved
	// with its head revision, and two shared ink layers: the band's and one
	// of the two people called Robin.
	f.m.Grips = []grip{{ID: 61, Song: 22, Name: "Light", File: f.blob(61, []byte(gripBody))}}
	f.m.Snapshots = []snapshot{{ID: 62, File: f.blob(62, []byte(gripBody))}}
	f.m.Ink = []ink{
		{ID: 71, Song: 21, Layer: 0, UpdatedBy: 11, At: 1767000000, File: f.blob(71, []byte(`[{"c":"#c00","p":[[1,2],[3,4]]}]`))},
		{ID: 72, Song: 21, Layer: 12, UpdatedBy: 12, At: 1767000100, File: f.blob(72, []byte(`[{"c":"#00c","p":[[5,6]]}]`))},
	}
	var att []byte
	check(t, st.DB.QueryRow("SELECT data FROM song_files WHERE workspace_id=? AND song_id=?", ws, head.ID).Scan(&att))
	// Assets: a PDF, a night's recording with chapters, markers and a skip,
	// a take of it, a loose backing track of the quiet version, a take whose
	// source stayed behind (a private round), a photo and two videos. The
	// photo and the MP4 still carry a location; the WebM cannot be cleaned
	// without ffmpeg.
	item0 := 0
	f.m.Assets = []asset{
		{ID: 51, Kind: "attachment", Owner: 12, Scope: "band", Song: 21, Name: "score.pdf", At: 1767100000, File: f.blob(51, att)},
		{ID: 52, Kind: "recording", Owner: 11, Scope: "band", Name: "Repetitie", At: 1767200000, Day: "2026-01-03", Part: "avond",
			Rec: &recDetail{Kind: "session", State: "published", Origin: "repetitie", Setlist: 41, Duration: 10, Gain: -1.5, Norm: true,
				Chapters: []chapter{
					{ID: "aaaa1111", Start: 0, End: 4, Title: "Light", Song: 21, Version: 23, Item: &item0, Marks: []mark{{1.5, "solo"}}, Keep: true},
					{ID: "bbbb2222", Start: 5, End: 9, Title: "Warm"},
				},
				Skips: []span{{4, 5}}},
			File: f.blob(52, readFile(t, filepath.Join(rec, "1.wav")))},
		{ID: 53, Kind: "photo", Owner: 12, Scope: "band", Name: "image", At: 1767200100, Day: "2026-01-03", Part: "avond", Taken: 1767199000000, File: f.blob(53, locatedPNG(t))},
		{ID: 54, Kind: "recording", Owner: 12, Scope: "band", Name: "Light", At: 1767200200, Day: "2026-01-03", Part: "avond",
			Rec: &recDetail{Kind: "session", State: "published", Duration: 4, Chapters: []chapter{{ID: "cccc3333", Start: 0, End: 4, Title: "Light", Song: 21}}, Skips: []span{},
				Take: true, Source: 52, SourceChapter: "aaaa1111", Aanhang: true},
			File: f.blob(54, []byte(wavHead+"take-light"))},
		{ID: 55, Kind: "recording", Owner: 12, Scope: "band", Song: 21, Name: "Backing", At: 1767200300, Day: "2026-01-04",
			Rec:  &recDetail{Kind: "backing", State: "draft", Version: 23, Duration: 3, Chapters: []chapter{}, Skips: []span{}, StemGroup: "", OwnWork: true},
			File: f.blob(55, []byte("fLaC"+"backing-track"))},
		{ID: 56, Kind: "recording", Owner: 11, Scope: "band", Name: "Warm", At: 1767200400, Day: "2026-01-03",
			Rec:  &recDetail{Kind: "session", State: "published", Duration: 2, Chapters: []chapter{{ID: "dddd4444", Start: 0, End: 2, Title: "Warm"}}, Skips: []span{}, Take: true},
			File: f.blob(56, []byte("OggS"+"orphan-take"))},
		{ID: 57, Kind: "video", Owner: 11, Scope: "band", Name: "clip", At: 1767200500, Day: "2026-01-03", Part: "avond", Taken: 1767199500000, File: f.blob(57, locatedMP4())},
		{ID: 58, Kind: "video", Owner: 12, Scope: "band", Name: "phone", At: 1767200600, Day: "2026-01-03", File: f.blob(58, []byte("\x1a\x45\xdf\xa3webm-with-location"))},
	}
	people := map[int64]int64{a: 11, b: 12}
	songs := map[int64]int64{versions[0].ID: 22, fork.ID: 23}
	revs := map[int64]int64{first.Rev: 31, head.Rev: 32, fork.Rev: 33}
	for _, r := range []int64{first.Rev, head.Rev, fork.Rev} {
		var songID, author, parent, at int64
		var body, kind, label string
		check(t, st.DB.QueryRow("SELECT song_id,author_id,coalesce(parent_id,0),body,kind,label,created_at FROM revisions WHERE id=?", r).Scan(&songID, &author, &parent, &body, &kind, &label, &at))
		v := revision{ID: revs[r], Song: songs[songID], Parent: revs[parent], Author: people[author], Kind: kind, Label: label, At: at, File: f.blob(revs[r], []byte(body))}
		if r == head.Rev {
			v.Sheet = 62
		}
		f.m.Revisions = append(f.m.Revisions, v)
	}
	check(t, st.DB.QueryRow(`SELECT
 (SELECT count(*) FROM recordings WHERE workspace_id=?1 AND visibility='private'),
 (SELECT count(*) FROM media WHERE workspace_id=?1 AND shared_at IS NULL),
 (SELECT count(*) FROM band_connections WHERE from_ws=?1 OR to_ws=?1),
 (SELECT count(*) FROM share_links WHERE workspace_id=?1)`, ws).Scan(&f.m.Omitted.PrivateRecordings, &f.m.Omitted.UnsharedMedia, &f.m.Omitted.CrossBand, &f.m.Omitted.ActiveLinks))
	f.m.Omitted.KnownRevoked = 1 // witnessed above, not inferred from a missing row
	// Exercise the real v1 download in process with local placement only.
	h := server.New(st.DB, server.WithRecordings(rec, 1<<20), server.WithMedia(media, 1<<20, 0, "")).(server.Handler)
	defer h.Close()
	req := httptest.NewRequest("GET", "/api/band/export", nil)
	req.AddCookie(&http.Cookie{Name: "ak_s", Value: session})
	out := httptest.NewRecorder()
	h.ServeHTTP(out, req)
	if out.Code != 200 {
		t.Fatalf("v1 export: HTTP %d", out.Code)
	}
	f.v1 = out.Body.Bytes()
	return f
}

const score = "%PDF-1.4\n% synthetic chart\n%%EOF\n"

// wavHead is enough of a WAV header for the container sniffer.
const wavHead = "RIFF\x24\x00\x00\x00WAVE"

// The location planted in the photo and the video: it must never reach the target.
const location = "GPS+52.3731+004.8922"

// locatedPNG is a 4×3 PNG with an eXIf chunk that carries a location.
func locatedPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 3))
	for i := range img.Pix {
		img.Pix[i] = byte(i * 7)
	}
	var b bytes.Buffer
	check(t, png.Encode(&b, img))
	raw := b.Bytes()
	chunk := func(typ string, data []byte) []byte {
		out := binary.BigEndian.AppendUint32(nil, uint32(len(data)))
		out = append(out, typ...)
		out = append(out, data...)
		return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(append([]byte(typ), data...)))
	}
	ihdrEnd := 8 + 8 + 13 + 4
	out := append([]byte{}, raw[:ihdrEnd]...)
	out = append(out, chunk("eXIf", []byte("MM\x00\x2a"+location))...)
	return append(out, raw[ihdrEnd:]...)
}

// locatedMP4 is a minimal MP4 whose moov carries a udta box with ©xyz.
func locatedMP4() []byte {
	box := func(typ string, body ...[]byte) []byte {
		n := 8
		for _, b := range body {
			n += len(b)
		}
		out := binary.BigEndian.AppendUint32(nil, uint32(n))
		out = append(out, typ...)
		for _, b := range body {
			out = append(out, b...)
		}
		return out
	}
	mvhd := make([]byte, 100)
	binary.BigEndian.PutUint32(mvhd[12:], 1000) // time scale
	binary.BigEndian.PutUint32(mvhd[16:], 4000) // 4 s
	ftyp := box("ftyp", []byte("isom\x00\x00\x02\x00isommp41"))
	moov := box("moov", box("mvhd", mvhd), box("udta", box("\xa9xyz", []byte("\x00\x14\x15\xc7"+location))))
	return append(append(ftyp, moov...), box("mdat", []byte("frames"))...)
}

const gripBody = `{"chords":[{"name":"G","frets":"320003"}]}`

func TestOfflineInstances(t *testing.T) {
	f := instances(t)
	defer f.unchanged(t)
	if f.m.Omitted != (omissions{PrivateRecordings: 1, UnsharedMedia: 1, CrossBand: 1, KnownRevoked: 1}) {
		t.Fatal(f.m.Omitted)
	}
	for _, data := range [][]byte{f.v1, f.bundle(t)} {
		z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		check(t, err)
		files := map[string]string{}
		for _, entry := range z.File {
			r, err := entry.Open()
			check(t, err)
			b, err := io.ReadAll(r)
			check(t, err)
			check(t, r.Close())
			v := string(b)
			for _, secret := range []string{"private-tray", "other-band-history", "private-mix", "personal-only", "token_hash", "account_id"} {
				if strings.Contains(v, secret) {
					t.Fatalf("forbidden bytes in %s", entry.Name)
				}
			}
			files[entry.Name] = v
		}
		if files["manifest.json"] != "" {
			if files["blobs/51"] != score || files["blobs/52"] != wavHead+"audio-original" || !strings.Contains(files["blobs/53"], location) || len(files) != 16 {
				t.Fatal("wrong preview inventory")
			}
			continue
		}
		var idx struct {
			Version                                      int
			Members, Songs, Revisions, Media, Recordings []map[string]any
			Setlists                                     []struct{ Body struct{ Items []slot } }
		}
		check(t, json.Unmarshal([]byte(files["index.json"]), &idx))
		if idx.Version != 1 || len(idx.Members) != 2 || idx.Members[0]["name"] != idx.Members[1]["name"] || idx.Members[0]["id"] != nil ||
			len(idx.Songs) != 3 || idx.Songs[0]["version_of"] != nil || len(idx.Revisions) != 3 || len(idx.Setlists) != 1 || len(idx.Media) != 1 || len(idx.Recordings) != 1 {
			t.Fatal("review changed v1 shape before assuming compatibility")
		}
		items := idx.Setlists[0].Body.Items
		if len(items) != 2 || items[0].Song <= 0 || items[0].Song != items[1].Song || items[0].Version != 0 || items[1].Version <= 0 {
			t.Fatal("v1 lost repeated song or pin")
		}
		if files[fmt.Sprint(idx.Media[0]["file"])] != "cleaned-picture" || files[fmt.Sprint(idx.Recordings[0]["file"])] != wavHead+"audio-original" || idx.Media[0]["size"] != float64(99) {
			t.Fatal("v1 original byte projection changed")
		}
		for _, v := range files {
			if v == score {
				t.Fatal("v1 now contains PDF attachments, revisit inventory")
			}
		}
	}
}

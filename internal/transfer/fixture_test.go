package transfer

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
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
	conn, err := db.Open(t.Context(), filepath.Join(root, "akkoord.db"))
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
	for i, v := range []struct{ visibility, state, body string }{{"band", "published", "audio-original"}, {"private", "draft", "private-mix"}} {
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
		Setlists: []setlist{{ID: 41, Name: sl.Name, Date: "2027-01-15", Place: "De Kelder", Items: []slot{{Song: 21, Capo: 2}, {Break: true, Note: "Pauze"}, {Song: 21, Version: 23, Join: true}}}},
	}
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
	f.m.Assets = []asset{
		{51, "attachment", 12, "band", 21, f.blob(51, att)},
		{52, "recording", 11, "band", 0, f.blob(52, readFile(t, filepath.Join(rec, "1.wav")))},
		{53, "photo", 12, "band", 0, f.blob(53, readFile(t, filepath.Join(media, "1.o.jpg")))},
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
			if files["blobs/51"] != score || files["blobs/52"] != "audio-original" || files["blobs/53"] != "cleaned-picture" || len(files) != 11 {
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
		if files[fmt.Sprint(idx.Media[0]["file"])] != "cleaned-picture" || files[fmt.Sprint(idx.Recordings[0]["file"])] != "audio-original" || idx.Media[0]["size"] != float64(99) {
			t.Fatal("v1 original byte projection changed")
		}
		for _, v := range files {
			if v == score {
				t.Fatal("v1 now contains PDF attachments, revisit inventory")
			}
		}
	}
}

package transfer

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The round-trip proof (V08, DESIGN §9f): a band exported from one server,
// imported into a new band on another and exported again gives the same
// bundle after the documented normalisation. Nothing private travels, the
// target holds no orphan rows or files, a second import of the same band is
// refused, and a rolled-back import leaves nothing so the next pass is clean.

// source is a band built through the app's own store calls where they exist
// and plain rows where the upload path is HTTP only.
type source struct {
	root    string
	st      *store.Store
	ws      int64
	session string   // a signed-in member's session token: must never travel
	planted []string // bytes of private or personal material: must never travel
}

// Markers planted in what must stay behind.
const (
	privateMix    = "private-mix-of-robin"
	privateInk    = "#p1v4te"
	personalGrips = "Mijn eigen grepen"
	trayPhoto     = "unshared-tray-photo"
	otherBandText = "Title: Elsewhere only"
	trashedText   = "Title: Weggegooid"
	leftOut       = "removed-member-ink"
	// The second Robin's own material: it travels only because that Robin
	// ticked *Mijn eigen opnames, grepen en pen meenemen* (V14).
	ownTake  = "own-take-of-second-robin"
	ownInk   = "#0wn1nk"
	ownGrips = "Vullers van Robin"
)

func newSource(t *testing.T) source {
	t.Helper()
	ctx := t.Context()
	root, st := instance(t)
	exec := func(q string, args ...any) {
		t.Helper()
		_, err := st.DB.Exec(q, args...)
		check(t, err)
	}
	ws, err := st.CreateWorkspace(ctx, "River")
	check(t, err)
	other, err := st.CreateWorkspace(ctx, "Hill")
	check(t, err)
	var codes []string // join codes and share tokens: must never travel
	join := func(band int64, name string) (string, int64) {
		token, err := st.CreateSetup(ctx, band, time.Hour)
		check(t, err)
		codes = append(codes, token)
		session, id, _, err := st.Join(ctx, token, name, 0, true)
		check(t, err)
		return session, id
	}
	session, a := join(ws, "Robin")
	bSession, b := join(ws, "Robin") // the same name: two seats
	_, fan := join(ws, "Kim")
	_, gone := join(ws, "Sam")
	_, stranger := join(other, "Noor")
	exec(`UPDATE members SET tier='aanhang' WHERE id=?`, fan)
	exec(`UPDATE members SET instrument='gitaar' WHERE id=?`, a)
	_, err = st.SetMemberRoles(ctx, a, []string{"zang", "geluid"}, []string{"zang"}, nil)
	check(t, err)
	me, err := st.SessionMember(ctx, session)
	check(t, err)

	// Songs: history on the Bandversie, a fork, grips, a second song with
	// a status, a song in the trash, and one of the other band.
	first, err := st.CreateSong(ctx, ws, a, "Title: Light\nArtist: The River\nKey: G\n\n[Intro]\nG\n")
	check(t, err)
	_, err = st.CreateSongSheet(ctx, ws, first.ID, a, []byte(gripBody))
	check(t, err)
	doc, err := st.Song(ctx, ws, first.ID)
	check(t, err)
	head, err := st.SaveSong(ctx, ws, first.ID, doc.Rev, b, "Title: Light\nArtist: The River\nKey: G\n\n[Intro]\nG D\n\n[Couplet]\nG\nzing zacht\n", false)
	check(t, err)
	fork, err := st.ForkVersion(ctx, ws, head.ID, 0, head.Rev, a, "Quiet")
	check(t, err)
	_, err = st.SaveSong(ctx, ws, fork.ID, fork.Rev, gone, "Title: Light\nKey: E\n\n[Intro]\nE\n", false)
	check(t, err)
	second, err := st.CreateSong(ctx, ws, b, "Title: Warm\n\n[Refrein]\nC F\nwarm\n")
	check(t, err)
	exec(`UPDATE songs SET status='klaar' WHERE id=?`, second.ID)
	trashed, err := st.CreateSong(ctx, ws, a, trashedText+"\n\n[Intro]\nA\n")
	check(t, err)
	check(t, st.DeleteSong(ctx, ws, trashed.ID))
	_, err = st.CreateSong(ctx, other, stranger, otherBandText+"\n\n[Intro]\nC\n")
	check(t, err)
	versions, err := st.Versions(ctx, ws, head.ID)
	check(t, err)
	if len(versions) != 2 {
		t.Fatalf("%d versions", len(versions))
	}

	// A set with a repeat, a pin, a break, an explicit capo 0 (none, not the
	// song's own) and a tempo.
	rows := fmt.Sprintf(`{"date":"2027-02-01","place":"De Kelder","items":[{"song":%d,"capo":0,"bpm":96},{"break":true,"note":"Pauze"},{"song":%d,"version":%d,"join":true,"medley":"Slot"},{"song":%d,"transpose":2}]}`,
		head.ID, head.ID, fork.ID, second.ID)
	set, err := st.CreateSetlist(ctx, ws, "Winter", []byte(rows))
	check(t, err)

	// Ink: the band's layer and one Robin's layer are shared; a removed
	// member's layer, private ink and a personal grip set are personal.
	_, err = st.SaveInk(ctx, ws, head.ID, 0, a, 0, []byte(`[{"c":"#c00","p":[[1,2],[3,4]]}]`))
	check(t, err)
	_, err = st.SaveInk(ctx, ws, head.ID, b, b, 0, []byte(`[{"c":"#00c","p":[[5,6]]}]`))
	check(t, err)
	_, err = st.SaveInk(ctx, ws, second.ID, gone, gone, 0, []byte(`[{"c":"`+leftOut+`","p":[[7,8]]}]`))
	check(t, err)
	exec(`INSERT INTO ink_private(song_id, member_id, strokes, updated_at) VALUES (?,?,?,1)`, head.ID, a, `[{"c":"`+privateInk+`"}]`)
	_, err = st.CreateSheet(ctx, ws, me.Account, personalGrips, []byte(gripBody), "")
	check(t, err)
	check(t, st.RemoveMember(ctx, ws, gone))
	// The second Robin's private pen and personal collectie, taken by
	// their own consent (V14); a second take of theirs is below.
	exec(`INSERT INTO ink_private(song_id, member_id, strokes, updated_at) VALUES (?,?,?,2)`, second.ID, b, `[{"c":"`+ownInk+`","p":[[1,1]]}]`)
	bMe, err := st.SessionMember(ctx, bSession)
	check(t, err)
	_, err = st.CreateSheet(ctx, ws, bMe.Account, ownGrips, []byte(gripBody), "")
	check(t, err)
	check(t, st.SetCarry(ctx, ws, b, true))

	// A PDF on the song, then recordings: a night with chapters, a take of
	// it, a private recording and a take cut from it, a loose backing track
	// of the quiet version, and a release master.
	exec("INSERT INTO song_files(workspace_id,song_id,name,mime,size,data,created_by,created_at) VALUES(?,?,'score.pdf','application/pdf',?,?,?,1767100000)", ws, head.ID, len(score), []byte(score), b)
	recDir, mediaDir := filepath.Join(root, "recordings"), filepath.Join(root, "media")
	chapters := fmt.Sprintf(`[{"id":"aaaa1111","start":0,"end":4,"title":"Light","song":%d,"version":%d,"item":0,"marks":[{"t":1.5,"label":"solo"}],"keep":true},{"id":"bbbb2222","start":5,"end":9,"title":"Warm","song":%d}]`, head.ID, fork.ID, second.ID)
	type rec struct {
		id                               int64
		by                               int64
		vis, state, kind, origin, body   string
		chapters, skips                  string
		setlist, song, version, sourceID any
		sourceRev, aanhang, master       int
		created                          int64
	}
	for _, r := range []rec{
		{1, a, "band", "published", "session", "repetitie", wavHead + "night", chapters, `[{"start":4,"end":5}]`, set.ID, nil, nil, nil, 0, 0, 0, 1767200000},
		{2, a, "private", "draft", "session", "repetitie", wavHead + privateMix, `[{"id":"eeee5555","start":0,"end":3,"title":"Mix"}]`, `[]`, nil, nil, nil, nil, 0, 0, 0, 1767200050},
		{3, b, "band", "published", "session", "repetitie", wavHead + "take-light", fmt.Sprintf(`[{"id":"cccc3333","start":0,"end":4,"title":"Light","song":%d}]`, head.ID), `[]`, nil, nil, nil, int64(1), 1, 1, 0, 1767200100},
		{4, b, "band", "published", "session", "repetitie", "OggS" + "take-of-private", `[{"id":"dddd4444","start":0,"end":2,"title":"Mix"}]`, `[]`, nil, nil, nil, int64(2), 1, 0, 0, 1767200150},
		{5, b, "band", "draft", "backing", "", "fLaC" + "backing", `[]`, `[]`, nil, head.ID, fork.ID, nil, 0, 0, 0, 1767200200},
		{6, a, "band", "published", "session", "studio", wavHead + "release-master", `[]`, `[]`, nil, nil, nil, nil, 0, 0, 1, 1767200250},
		{7, b, "private", "draft", "home", "", wavHead + ownTake, fmt.Sprintf(`[{"id":"ffff6666","start":0,"end":3,"title":"Warm","song":%d}]`, second.ID), `[]`, nil, second.ID, nil, nil, 0, 0, 0, 1767200260},
	} {
		duration := 10.0
		exec(`INSERT INTO recordings(id,workspace_id,name,day,part,uploaded_by,ext,size,received,state,visibility,shared_at,duration,chapters_json,skips_json,
			setlist_id,song_id,version_id,source_id,source_rev,source_chapter,for_aanhang,release_master,kind,origin,gain,norm,created_at,updated_at)
			VALUES(?,?,?,'2026-01-03','avond',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,-1.5,1,?,?)`,
			r.id, ws, fmt.Sprintf("Opname %d", r.id), r.by, extOf(r.body), len(r.body), len(r.body), r.state, r.vis, sharedAt(r.vis, r.created), duration, r.chapters, r.skips,
			r.setlist, r.song, r.version, r.sourceID, r.sourceRev, sourceChapter(r.sourceID), r.aanhang, r.master, r.kind, r.origin, r.created, r.created)
		check(t, os.WriteFile(filepath.Join(recDir, fmt.Sprintf("%d.%s", r.id, extOf(r.body))), []byte(r.body), 0600))
	}
	exec(`UPDATE recording_id_clock SET last_id = 7`)

	// Media: a shared clean photo, a shared MP4, an unshared photo (the
	// tray) and a WebM still waiting for this server to remove its location.
	clean := cleaned(t, locatedPNG(t))
	for _, m := range []struct {
		id                     int64
		kind, ext, state, body string
		shared                 bool
		taken                  int64
		src                    string
	}{
		{1, "photo", "png", "ready", string(clean), true, 1767199000000, "exif"},
		{2, "video", "mp4", "ready", string(cleaned(t, locatedMP4())), true, 1767200400000, "upload"},
		{3, "photo", "jpg", "ready", trayPhoto, false, 0, "upload"},
		{4, "video", "webm", "processing", "\x1a\x45\xdf\xa3webm", true, 0, "upload"},
	} {
		var shared any
		if m.shared {
			shared = int64(1767200300000) + m.id
		}
		exec(`INSERT INTO media(id,workspace_id,day,part,uploader_id,kind,state,shared_at,name,ext,size,received,taken_at,taken_src,created_at,updated_at)
			VALUES(?,?,'2026-01-03','avond',?,?,?,?,?,?,?,?,?,?,?,?)`, m.id, ws, b, m.kind, m.state, shared, fmt.Sprintf("beeld %d", m.id), m.ext, len(m.body), len(m.body),
			m.taken, m.src, int64(1767200300000)+m.id*1000, int64(1767200300000)+m.id*1000)
		check(t, os.WriteFile(filepath.Join(mediaDir, fmt.Sprintf("%d.o.%s", m.id, m.ext)), []byte(m.body), 0600))
	}
	link, err := st.CreateShareLink(ctx, store.ShareLink{WorkspaceID: ws, Kind: "song", TargetID: head.ID, Rights: "public-scat"}, a)
	check(t, err)
	codes = append(codes, link.Token)
	// A recovery secret on a seat: it stays with the source.
	exec(`UPDATE members SET recovery_hash = ? WHERE id = ?`, []byte("recovery-secret-of-robin"), a)
	exec("INSERT INTO band_connections(from_ws,to_ws,requested_by,note,state,created_at) VALUES(?,?,?,'other-band-history','accepted',1)", ws, other, b)
	rest := addRest(t, st, restIDs{ws: ws, a: a, b: b, gone: gone, account: me.Account, head: head.ID, fork: fork.ID, second: second.ID, trashed: trashed.ID, set: set.ID})
	codes = append(codes, rest...)
	return source{root: root, st: st, ws: ws, session: session,
		planted: append(codes, privateMix, privateInk, personalGrips, trayPhoto, otherBandText, trashedText, leftOut, "release-master", "other-band-history", "recovery-secret-of-robin", session)}
}

func extOf(body string) string {
	switch {
	case strings.HasPrefix(body, "OggS"):
		return "ogg"
	case strings.HasPrefix(body, "fLaC"):
		return "flac"
	}
	return "wav"
}

func sharedAt(vis string, at int64) any {
	if vis == "band" {
		return at
	}
	return nil
}

func sourceChapter(src any) string {
	switch src {
	case int64(1):
		return "aaaa1111"
	case int64(2):
		return "eeee5555"
	}
	return ""
}

// cleaned is a photo or video as stored after upload: no location left.
func cleaned(t *testing.T, data []byte) []byte {
	t.Helper()
	dir := t.TempDir()
	in, out := filepath.Join(dir, "in"), filepath.Join(dir, "out")
	check(t, os.WriteFile(in, data, 0600))
	m, err := server.PrepareMedia(in, out)
	check(t, err)
	if m.State != "ready" {
		t.Fatal("not cleaned")
	}
	b := readFile(t, out+".o")
	if bytes.Contains(b, []byte(location)) {
		t.Fatal("location left")
	}
	return b
}

// exportBand runs export-band on a database and returns the bundle, its
// manifest digest and the report.
func exportBand(t *testing.T, root string, ws int64, problem string) ([]byte, string, exportReport) {
	t.Helper()
	out := filepath.Join(t.TempDir(), "band.zip")
	var buf bytes.Buffer
	err := ExportBand([]string{"-data", filepath.Join(root, "akkoord.db"), "-workspace-id", fmt.Sprint(ws), "-out", out}, &buf)
	var r exportReport
	check(t, json.Unmarshal(buf.Bytes(), &r))
	if problem != "" {
		if err == nil || !strings.Contains(err.Error(), problem) || r.Status != "rejected" {
			t.Fatalf("expected %q, got %v (%+v)", problem, err, r)
		}
		if _, err := os.Stat(out); err == nil {
			t.Fatal("a refused export left a bundle")
		}
		return nil, "", r
	}
	check(t, err)
	b := readFile(t, out)
	if info, err := os.Stat(out); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatal("the bundle holds the band's lyrics: operator-only, mode 0600")
	}
	return b, r.Digest, r
}

// unzip returns the manifest and every blob of a bundle.
func unzip(t *testing.T, b []byte) (manifest, []byte, map[string][]byte) {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	check(t, err)
	files := map[string][]byte{}
	for _, f := range z.File {
		r, err := f.Open()
		check(t, err)
		data, err := io.ReadAll(r)
		check(t, err)
		r.Close()
		files[f.Name] = data
	}
	var m manifest
	raw := files["manifest.json"]
	check(t, json.Unmarshal(raw, &m))
	return m, raw, files
}

// normalized is the documented comparison (product/V08/README.md): the
// source's own omission counts describe what stayed behind there and are
// compared separately. Bundle ids, blob paths and times are already stable:
// the exporter numbers objects in a canonical order and import keeps times.
func normalized(t *testing.T, m manifest) []byte {
	t.Helper()
	m.Omitted = omissions{}
	b, err := json.MarshalIndent(m, "", " ")
	check(t, err)
	return b
}

func importBundle(t *testing.T, root string, b []byte, digest, problem string) importReport {
	t.Helper()
	file := filepath.Join(t.TempDir(), "band.zip")
	check(t, os.WriteFile(file, b, 0600))
	var out bytes.Buffer
	err := ImportBand([]string{"-data", filepath.Join(root, "akkoord.db"), "-sha256", digest, file}, &out)
	var r importReport
	check(t, json.Unmarshal(out.Bytes(), &r))
	if problem != "" {
		if err == nil || !strings.Contains(err.Error(), problem) {
			t.Fatalf("expected %q, got %v", problem, err)
		}
		return r
	}
	check(t, err)
	return r
}

func openDB(t *testing.T, root string) *sql.DB {
	t.Helper()
	conn, err := dbtest.Open(t.Context(), filepath.Join(root, "akkoord.db"))
	check(t, err)
	t.Cleanup(func() { conn.Close() })
	return conn
}

func TestRoundTrip(t *testing.T) {
	src := newSource(t)
	bundleA, digestA, repA := exportBand(t, src.root, src.ws, "")
	mA, rawA, filesA := unzip(t, bundleA)

	t.Run("export of the source", func(t *testing.T) {
		if repA.Status != "exported" || repA.Digest != fmt.Sprintf("%x", sha256.Sum256(rawA)) || repA.Counts == nil {
			t.Fatalf("report %+v", repA)
		}
		// The report never names the band, people, songs or paths.
		js, _ := json.Marshal(repA)
		for _, s := range []string{"River", "Robin", "Light", "Kelder", "score.pdf", src.root} {
			if strings.Contains(string(js), s) {
				t.Fatalf("export report exposed %q", s)
			}
		}
		c := repA.Counts
		if c.People != 3 || c.Songs != 2 || c.Versions != 2 || c.Revisions != 6 || c.Setlists != 1 || c.Pins != 1 || c.Grips != 2 || c.Ink != 2 ||
			c.Attachments != 1 || c.Recordings != 4 || c.Photos != 1 || c.Videos != 1 || c.Own != 3 {
			t.Fatalf("counts %+v", c)
		}
		if c.Events != 3 || c.Answers != 2 || c.Agreements != 2 || c.Refs != 1 || c.Roles != 2 || c.Played != 1 || c.Gear != 2 || c.Comments != 3 ||
			c.Ratings != 3 || c.Nights != 2 || c.Shares != 6 { // nights: the gig's settings and the losse opname of its day (S96)
			t.Fatalf("counts of the rest %+v", c)
		}
		o := mA.Omitted
		// left out: lineup, availability, vote, ref, two role players (one per
		// snapshot is someone who left), history song, played song, thread,
		// two ratings, a cover; public: the page, a public night.
		if o.Unlinked < 10 || o.PublicSurfaces != 2 {
			t.Fatalf("omissions of the rest %+v", o)
		}
		o = mA.Omitted
		if o.PrivateRecordings != 1 || o.UnsharedMedia != 2 || o.Personal < 4 || o.CrossBand != 1 || o.ActiveLinks != 1 {
			t.Fatalf("omissions %+v", o)
		}
		// What may never travel: sessions, credentials, personal and
		// private material, another band's songs, the trash.
		for name, data := range filesA {
			for _, s := range src.planted {
				if bytes.Contains(data, []byte(s)) {
					t.Fatalf("%s carries %q", name, s)
				}
			}
		}
		// No key of the manifest names an access grant or a secret.
		var tree any
		check(t, json.Unmarshal(rawA, &tree))
		for _, k := range keys(tree) {
			if k == "active_links" {
				continue // a count of what stayed behind
			}
			for _, bad := range []string{"account", "session", "passkey", "token", "recovery", "email", "mail", "code", "key", "secret", "password", "slug", "invite", "link", "feed", "hash"} {
				if strings.Contains(strings.ToLower(k), bad) {
					t.Fatalf("manifest key %q", k)
				}
			}
		}
		// The exporter's own bundle passes the preview.
		file := filepath.Join(t.TempDir(), "a.zip")
		check(t, os.WriteFile(file, bundleA, 0600))
		var out bytes.Buffer
		check(t, PreviewBand([]string{"-sha256", digestA, file}, &out))
		// The explicit capo 0 of the first set slot survives as "none".
		if it := mA.Setlists[0].Items[0]; it.Capo == nil || *it.Capo != 0 || it.BPM == nil || *it.BPM != 96 {
			t.Fatalf("set slot lost its capo or tempo: %+v", it)
		}
	})

	target, tst := instance(t)
	check(t, tst.DB.Close())
	conn := openDB(t, target)
	st := &store.Store{DB: conn}
	other, err := st.CreateWorkspace(t.Context(), "Elsewhere")
	check(t, err)
	before := tableCounts(t, conn)

	// Rollback: a failure on the last write leaves no row and no file, and
	// the next pass is clean.
	t.Run("rollback", func(t *testing.T) {
		_, err := conn.Exec(`CREATE TRIGGER v08_fail BEFORE INSERT ON band_imports BEGIN SELECT RAISE(ABORT, 'refused'); END`)
		check(t, err)
		importBundle(t, target, bundleA, digestA, "rolled back")
		_, err = conn.Exec(`DROP TRIGGER v08_fail`)
		check(t, err)
		if d := diffCounts(before, tableCounts(t, conn)); len(d) != 0 {
			t.Fatalf("rolled-back import left rows: %v", d)
		}
		noFiles(t, target)
	})

	rep := importBundle(t, target, bundleA, digestA, "")
	wsB := rep.Workspace
	if wsB == 0 || wsB == other {
		t.Fatalf("import %+v", rep)
	}
	bundleB, digestB, repB := exportBand(t, target, wsB, "")
	mB, _, _ := unzip(t, bundleB)

	t.Run("equal after normalisation", func(t *testing.T) {
		a, b := normalized(t, mA), normalized(t, mB)
		if !bytes.Equal(a, b) {
			al, bl := strings.Split(string(a), "\n"), strings.Split(string(b), "\n")
			for i := range min(len(al), len(bl)) {
				if al[i] != bl[i] {
					t.Fatalf("line %d differs:\nA %s\nB %s", i+1, al[i], bl[i])
				}
			}
			t.Fatalf("lengths differ: %d vs %d lines", len(al), len(bl))
		}
		// B's source held nothing private or personal: only derived files
		// (the photo's copies, made at import) are counted there.
		if o := mB.Omitted; o.PrivateRecordings+o.UnsharedMedia+o.Personal+o.CrossBand+o.ActiveLinks+o.KnownRevoked != 0 {
			t.Fatalf("the imported band has something private or personal: %+v", mB.Omitted)
		}
		if *repB.Counts != *repA.Counts {
			t.Fatalf("counts %+v vs %+v", repB.Counts, repA.Counts)
		}
		if digestB == digestA {
			t.Fatal("the digests differ by the omission counts")
		}
	})

	t.Run("no private access expansion", func(t *testing.T) {
		q := func(query string, args ...any) int {
			var n int
			check(t, conn.QueryRow(query, args...).Scan(&n))
			return n
		}
		for what, n := range map[string]int{
			// The consented private take is held for its seat (V14): a
			// private row with no uploader and no owner, seen by nobody.
			"private recordings":       q(`SELECT count(*) FROM recordings WHERE workspace_id=? AND visibility!='band' AND (uploaded_by IS NOT NULL OR owner_account IS NOT NULL)`, wsB),
			"unshared media":           q(`SELECT count(*) FROM media WHERE workspace_id=? AND shared_at IS NULL`, wsB),
			"public media":             q(`SELECT count(*) FROM media WHERE workspace_id=? AND public_key IS NOT NULL`, wsB),
			"private ink":              q(`SELECT count(*) FROM ink_private p JOIN songs s ON s.id=p.song_id WHERE s.workspace_id=?`, wsB),
			"personal grip sets":       q(`SELECT count(*) FROM voicing_sheets WHERE workspace_id=? AND (owner_id IS NOT NULL OR owner_account IS NOT NULL)`, wsB),
			"seats with an account":    q(`SELECT count(*) FROM members WHERE workspace_id=? AND account_id IS NOT NULL`, wsB),
			"public band page":         q(`SELECT count(*) FROM band_pages WHERE workspace_id=? AND (public_on=1 OR public_slug IS NOT NULL OR public_by IS NOT NULL)`, wsB),
			"public nights":            q(`SELECT count(*) FROM public_nights WHERE workspace_id=?`, wsB),
			"lesbrief links":           q(`SELECT count(*) FROM lesson_brief_links WHERE workspace_id=?`, wsB),
			"gig brief links":          q(`SELECT count(*) FROM event_brief_links WHERE workspace_id=?`, wsB),
			"stage plan links":         q(`SELECT count(*) FROM stage_plot_links WHERE workspace_id=?`, wsB),
			"kijklinks":                q(`SELECT count(*) FROM kijklinks k JOIN events e ON e.id=k.event_id WHERE e.workspace_id=?`, wsB),
			"watch keys":               q(`SELECT count(*) FROM watch_links w JOIN events e ON e.id=w.event_id WHERE e.workspace_id=?`, wsB),
			"live settings":            q(`SELECT count(*) FROM live_settings l JOIN events e ON e.id=l.event_id WHERE e.workspace_id=?`, wsB),
			"venue agreements":         q(`SELECT count(*) FROM direct_agreements WHERE workspace_id=?`, wsB),
			"personal nights":          q(`SELECT count(*) FROM events WHERE owner_account IS NOT NULL`),
			"private draft edits":      q(`SELECT count(*) FROM recording_revisions h JOIN recordings r ON r.id=h.recording_id WHERE r.workspace_id=? AND h.band=0`, wsB),
			"private conversations":    q(`SELECT count(*) FROM conversations WHERE workspace_id=? AND scope='private'`, wsB),
			"helpers":                  q(`SELECT count(*) FROM recording_helpers h JOIN recordings r ON r.id=h.recording_id WHERE r.workspace_id=?`, wsB),
			"releases":                 q(`SELECT count(*) FROM recordings WHERE workspace_id=? AND release_master=1`, wsB),
			"share links":              q(`SELECT count(*) FROM share_links WHERE workspace_id=?`, wsB),
			"sessions of the band":     q(`SELECT count(*) FROM sessions`),
			"accounts on the target":   q(`SELECT count(*) FROM accounts`),
			"removed or waiting seats": q(`SELECT count(*) FROM members WHERE workspace_id=? AND (removed_at IS NOT NULL OR tier='wacht')`, wsB),
		} {
			if n != 0 {
				t.Errorf("%s: %d on the target", what, n)
			}
		}
		// The second Robin's three items wait for that seat's claim.
		if q(`SELECT count(*) FROM seat_carry c JOIN members m ON m.id=c.member_id WHERE m.workspace_id=?`, wsB) != 3 ||
			q(`SELECT count(DISTINCT c.member_id) FROM seat_carry c JOIN members m ON m.id=c.member_id WHERE m.workspace_id=?`, wsB) != 1 ||
			q(`SELECT count(*) FROM recordings r JOIN seat_carry c ON c.recording_id=r.id WHERE r.workspace_id=? AND r.visibility='private' AND r.uploaded_by IS NULL AND r.owner_account IS NULL`, wsB) != 1 {
			t.Fatal("the consented material is not held for its seat")
		}
		// Aanhang ticks stay as they were: the published take marked for
		// aanhang is the only one, on both sides; the aanhang seat stays one.
		ticks := func(c *sql.DB, ws int64) string {
			var s sql.NullString
			check(t, c.QueryRow(`SELECT group_concat(name) FROM (SELECT name FROM recordings WHERE workspace_id=? AND for_aanhang=1 ORDER BY name)`, ws).Scan(&s))
			return s.String
		}
		if a, b := ticks(src.st.DB, src.ws), ticks(conn, wsB); a != b || b != "Opname 3" {
			t.Fatalf("aanhang ticks %q → %q", a, b)
		}
		if q(`SELECT count(*) FROM members WHERE workspace_id=? AND tier='aanhang'`, wsB) != 1 {
			t.Fatal("aanhang seat")
		}
		// Each recording keeps its uploader seat, by bundle identity, not by
		// name: both Robins exist, and the uploads of each stay theirs.
		var aSeat, bSeat int64
		check(t, conn.QueryRow(`SELECT id FROM members WHERE workspace_id=? AND instrument='gitaar'`, wsB).Scan(&aSeat))
		check(t, conn.QueryRow(`SELECT id FROM members WHERE workspace_id=? AND display_name='Robin' AND id!=?`, wsB, aSeat).Scan(&bSeat))
		for name, want := range map[string]int64{"Opname 1": aSeat, "Opname 3": bSeat, "Opname 4": bSeat, "Opname 5": bSeat} {
			var by int64
			check(t, conn.QueryRow(`SELECT uploaded_by FROM recordings WHERE workspace_id=? AND name=?`, wsB, name).Scan(&by))
			if by != want {
				t.Fatalf("%s: uploader seat", name)
			}
		}
		// The take cut from a private recording stands alone; nothing points
		// at a recording the band never shared.
		if q(`SELECT count(*) FROM recordings WHERE workspace_id=? AND name='Opname 4' AND source_id IS NULL`, wsB) != 1 {
			t.Fatal("a take whose source is private must stand alone")
		}
		// The other band on the target is untouched.
		if q(`SELECT count(*) FROM members WHERE workspace_id=?`, other) != 0 || q(`SELECT count(*) FROM songs WHERE workspace_id=?`, other) != 0 {
			t.Fatal("the other band changed")
		}
	})

	t.Run("the rest of the band", func(t *testing.T) {
		a, b := carried(t, src.st.DB, src.ws), carried(t, conn, wsB)
		for k, n := range a {
			if b[k] != n || n == 0 {
				t.Errorf("%s: %d on the source, %d on the target", k, n, b[k])
			}
		}
		q := func(query string, args ...any) int64 {
			var n int64
			check(t, conn.QueryRow(query, args...).Scan(&n))
			return n
		}
		// The night's recording continues its history after the newest edit
		// the band saw; its take stays in step.
		if q(`SELECT rev FROM recordings WHERE workspace_id=? AND name='Opname 1'`, wsB) != 2 || q(`SELECT source_rev FROM recordings WHERE workspace_id=? AND name='Opname 3'`, wsB) != 2 {
			t.Fatal("recording revision after its history")
		}
		// Ratings are keyed by the target recording's own judge origin.
		var origin string
		check(t, conn.QueryRow(`SELECT judge_origin FROM recordings WHERE workspace_id=? AND name='Opname 1'`, wsB).Scan(&origin))
		if q(`SELECT count(*) FROM take_ratings WHERE workspace_id=? AND take_key=?`, wsB, store.JudgeKey(origin, "aaaa1111")) != 3 {
			t.Fatal("ratings not under the target's take key")
		}
		// What was shared arrives as intents that grant nothing; the
		// outsider's name and fee never travel.
		if q(`SELECT count(*) FROM share_intents WHERE workspace_id=?`, wsB) != 6 || q(`SELECT count(*) FROM share_intents WHERE workspace_id=? AND detail LIKE '%Bea%'`, wsB) != 0 {
			t.Fatal("share intents")
		}
		if q(`SELECT count(*) FROM share_intents i JOIN members m ON m.id=json_extract(i.detail,'$.person') WHERE i.workspace_id=? AND m.workspace_id=? AND i.kind='gigbrief'`, wsB, wsB) != 1 {
			t.Fatal("a member's gig brief keeps its seat")
		}
		// The archive mark names the target's own event.
		if q(`SELECT count(*) FROM archived_nights n JOIN events e ON n.night='n'||e.day||'_'||e.part||'_'||e.id WHERE n.workspace_id=? AND e.workspace_id=?`, wsB, wsB) != 1 {
			t.Fatal("archived night key")
		}
	})

	t.Run("no orphans", func(t *testing.T) {
		orphans(t, conn, target)
	})

	t.Run("double import refused", func(t *testing.T) {
		now := tableCounts(t, conn)
		// The same bundle again.
		r := importBundle(t, target, bundleA, digestA, "already imported")
		if r.Workspace != 0 {
			t.Fatal("a refused import named a band")
		}
		// The same band exported again (its own omissions differ, so its
		// manifest digest does too): the content is the same band, refused.
		importBundle(t, target, bundleB, digestB, "already imported")
		// A bundle of the source re-exported after nothing changed.
		again, digestAgain, _ := exportBand(t, src.root, src.ws, "")
		if digestAgain != digestA || !bytes.Equal(again, bundleA) {
			t.Fatal("an unchanged band exports to the same bytes")
		}
		if d := diffCounts(now, tableCounts(t, conn)); len(d) != 0 {
			t.Fatalf("refused imports changed the target: %v", d)
		}
		orphans(t, conn, target)
	})

	t.Run("second pass is clean", func(t *testing.T) {
		// Deleting the imported band removes its rows, files stay until the
		// server's own cleanup; once the band is gone the bundle imports
		// again into a new band and exports equal once more.
		_, err := conn.Exec(`DELETE FROM workspaces WHERE id=?`, wsB)
		check(t, err)
		for _, dir := range []string{"recordings", "media"} {
			entries, err := os.ReadDir(filepath.Join(target, dir))
			check(t, err)
			for _, e := range entries {
				check(t, os.Remove(filepath.Join(target, dir, e.Name())))
			}
		}
		r := importBundle(t, target, bundleA, digestA, "")
		if r.Workspace == 0 || r.Status != "imported" {
			t.Fatal("a second pass makes a new band")
		}
		bundleC, _, _ := exportBand(t, target, r.Workspace, "")
		mC, _, _ := unzip(t, bundleC)
		if !bytes.Equal(normalized(t, mA), normalized(t, mC)) {
			t.Fatal("the second pass differs")
		}
		orphans(t, conn, target)
	})
}

// orphans: every row of the restored bands points at rows that exist, every
// recording and media row has its file, every file belongs to a row, and no
// staging remains.
func orphans(t *testing.T, conn *sql.DB, root string) {
	t.Helper()
	rows, err := conn.Query(`PRAGMA foreign_key_check`)
	check(t, err)
	n := 0
	for rows.Next() {
		n++
	}
	rows.Close()
	if n != 0 {
		t.Fatalf("%d rows point at nothing", n)
	}
	owned := map[string]bool{}
	recs, err := conn.Query(`SELECT id, ext FROM recordings`)
	check(t, err)
	for recs.Next() {
		var id int64
		var ext string
		check(t, recs.Scan(&id, &ext))
		owned[filepath.Join("recordings", fmt.Sprintf("%d.%s", id, ext))] = true
	}
	recs.Close()
	meds, err := conn.Query(`SELECT id, ext, display, thumb FROM media`)
	check(t, err)
	for meds.Next() {
		var id int64
		var ext string
		var display, thumb bool
		check(t, meds.Scan(&id, &ext, &display, &thumb))
		owned[filepath.Join("media", fmt.Sprintf("%d.o.%s", id, ext))] = true
		if display {
			owned[filepath.Join("media", fmt.Sprintf("%d.d.jpg", id))] = true
		}
		if thumb {
			owned[filepath.Join("media", fmt.Sprintf("%d.t.jpg", id))] = true
		}
	}
	meds.Close()
	var files []string
	for _, dir := range []string{"recordings", "media"} {
		entries, err := os.ReadDir(filepath.Join(root, dir))
		check(t, err)
		for _, e := range entries {
			files = append(files, filepath.Join(dir, e.Name()))
		}
	}
	for _, f := range files {
		if !owned[f] {
			t.Fatalf("%s belongs to no row", f)
		}
	}
	for f := range owned {
		if !slices.Contains(files, f) {
			t.Fatalf("%s: a row without its file (files %v)", f, files)
		}
	}
	// Rows of a band that point at another band's rows.
	var cross int
	check(t, conn.QueryRow(`SELECT
		(SELECT count(*) FROM recordings r JOIN members m ON m.id=r.uploaded_by WHERE m.workspace_id!=r.workspace_id) +
		(SELECT count(*) FROM recordings r JOIN songs s ON s.id=r.song_id WHERE s.workspace_id!=r.workspace_id) +
		(SELECT count(*) FROM recordings r JOIN setlists s ON s.id=r.setlist_id WHERE s.workspace_id!=r.workspace_id) +
		(SELECT count(*) FROM recordings r JOIN recordings o ON o.id=r.source_id WHERE o.workspace_id IS NOT r.workspace_id) +
		(SELECT count(*) FROM media x JOIN members m ON m.id=x.uploader_id WHERE m.workspace_id!=x.workspace_id) +
		(SELECT count(*) FROM revisions v JOIN songs s ON s.id=v.song_id JOIN members m ON m.id=v.author_id WHERE m.workspace_id!=s.workspace_id) +
		(SELECT count(*) FROM songs s JOIN songs o ON o.id IN (s.version_of, s.band_row, s.fork_row) WHERE o.workspace_id!=s.workspace_id) +
		(SELECT count(*) FROM songs s JOIN revisions v ON v.id IN (s.head_revision_id, s.fork_rev) JOIN songs o ON o.id=v.song_id WHERE o.workspace_id!=s.workspace_id) +
		(SELECT count(*) FROM songs s JOIN voicing_sheets g ON g.id=s.voicing_sheet_id WHERE g.workspace_id!=s.workspace_id) +
		(SELECT count(*) FROM ink i JOIN songs s ON s.id=i.song_id JOIN members m ON m.id=i.layer WHERE i.layer!=0 AND m.workspace_id!=s.workspace_id) +
		(SELECT count(*) FROM song_files f JOIN songs s ON s.id=f.song_id WHERE s.workspace_id!=f.workspace_id) +
		(SELECT count(*) FROM recordings r JOIN events e ON e.id=r.event_id WHERE e.workspace_id IS NOT r.workspace_id) +
		(SELECT count(*) FROM media x JOIN events e ON e.id=x.event_id WHERE e.workspace_id IS NOT x.workspace_id) +
		(SELECT count(*) FROM events e JOIN members m ON m.id IN (e.created_by, e.updated_by, e.state_by) WHERE m.workspace_id IS NOT e.workspace_id) +
		(SELECT count(*) FROM events e JOIN setlists s ON s.id=e.setlist_id WHERE s.workspace_id IS NOT e.workspace_id) +
		(SELECT count(*) FROM events e JOIN event_series x ON x.id=e.series_id WHERE x.workspace_id IS NOT e.workspace_id) +
		(SELECT count(*) FROM event_lineup l JOIN events e ON e.id=l.event_id WHERE e.workspace_id IS NOT l.workspace_id) +
		(SELECT count(*) FROM event_lineup l JOIN members m ON m.id=l.member_id WHERE m.workspace_id!=l.workspace_id) +
		(SELECT count(*) FROM availability a JOIN members m ON m.id=a.member_id WHERE m.workspace_id!=a.workspace_id) +
		(SELECT count(*) FROM agreement_votes v JOIN band_agreements a ON a.id=v.agreement_id JOIN members m ON m.id=v.member_id WHERE m.workspace_id!=a.workspace_id) +
		(SELECT count(*) FROM song_refs f JOIN recordings r ON r.id=f.recording_id WHERE r.workspace_id IS NOT f.workspace_id) +
		(SELECT count(*) FROM song_refs f JOIN songs s ON s.id=f.song_id WHERE s.workspace_id!=f.workspace_id) +
		(SELECT count(*) FROM song_role_revisions v JOIN songs s ON s.id IN (v.song_id, v.version_id) WHERE s.workspace_id!=v.workspace_id) +
		(SELECT count(*) FROM song_role_revisions v JOIN events e ON e.id=v.event_id WHERE e.workspace_id IS NOT v.workspace_id) +
		(SELECT count(*) FROM song_role_revisions v, json_each(v.body) p, json_each(json_extract(p.value,'$.players')) pl
			LEFT JOIN members m ON m.id=json_extract(pl.value,'$.id') WHERE m.workspace_id IS NOT v.workspace_id) +
		(SELECT count(*) FROM played p JOIN events e ON e.id=p.event_id WHERE e.workspace_id IS NOT p.workspace_id) +
		(SELECT count(*) FROM played_songs x JOIN played p ON p.id=x.played_id JOIN songs s ON s.id=x.song_id WHERE s.workspace_id!=p.workspace_id) +
		(SELECT count(*) FROM played_songs x JOIN played p ON p.id=x.played_id WHERE x.song_id!=0 AND NOT EXISTS (SELECT 1 FROM songs WHERE id=x.song_id)) +
		(SELECT count(*) FROM gear_items g JOIN members m ON m.id=g.keeper WHERE m.workspace_id!=g.workspace_id) +
		(SELECT count(*) FROM gear_loans l JOIN gear_items g ON g.id=l.item_id JOIN members m ON m.id=l.borrower WHERE m.workspace_id!=g.workspace_id) +
		(SELECT count(*) FROM recording_revisions h JOIN recordings r ON r.id=h.recording_id JOIN members m ON m.id=h.author_id WHERE m.workspace_id IS NOT r.workspace_id) +
		(SELECT count(*) FROM conversations c JOIN recordings r ON r.id=c.recording_id WHERE r.workspace_id IS NOT c.workspace_id) +
		(SELECT count(*) FROM messages x JOIN conversations c ON c.id=x.conversation_id JOIN members m ON m.id=x.author_id WHERE c.recording_id IS NOT NULL AND m.workspace_id IS NOT c.workspace_id) +
		(SELECT count(*) FROM take_ratings t JOIN members m ON m.id=t.member_id WHERE m.workspace_id!=t.workspace_id) +
		(SELECT count(*) FROM take_ratings t WHERE NOT EXISTS (SELECT 1 FROM recordings r WHERE r.workspace_id=t.workspace_id AND r.judge_origin=t.origin)) +
		(SELECT count(*) FROM media_nights n JOIN media x ON x.id=n.cover_id WHERE x.workspace_id IS NOT n.workspace_id) +
		(SELECT count(*) FROM media_nights n WHERE n.event_id!=0 AND NOT EXISTS (SELECT 1 FROM events e WHERE e.id=n.event_id AND e.workspace_id=n.workspace_id)) +
		(SELECT count(*) FROM share_intents i JOIN songs s ON s.id IN (i.song_id, i.version_id) WHERE s.workspace_id!=i.workspace_id) +
		(SELECT count(*) FROM share_intents i JOIN setlists s ON s.id=i.setlist_id WHERE s.workspace_id!=i.workspace_id) +
		(SELECT count(*) FROM share_intents i JOIN events e ON e.id=i.event_id WHERE e.workspace_id IS NOT i.workspace_id)`).Scan(&cross))
	if cross != 0 {
		t.Fatalf("%d rows point into another band", cross)
	}
	staging, _ := filepath.Glob(filepath.Join(root, "*", ".import-*"))
	if len(staging) != 0 {
		t.Fatalf("staging left behind: %d", len(staging))
	}
}

// TestExportBlocked: open activity blocks a transferable snapshot (V02):
// an upload in progress, a waiting joiner, a recording whose file is gone.
func TestExportBlocked(t *testing.T) {
	for _, c := range []struct {
		name, setup, problem string
	}{
		{"upload in progress", `UPDATE recordings SET state='uploading', received=1 WHERE id=1`, "uploads"},
		{"waiting joiner", `UPDATE members SET tier='wacht' WHERE display_name='Kim'`, "tier_changes"},
		{"file missing", `UPDATE recordings SET ext='mp3' WHERE id=5`, "missing"},
	} {
		t.Run(c.name, func(t *testing.T) {
			src := newSource(t)
			_, err := src.st.DB.Exec(c.setup)
			check(t, err)
			_, _, r := exportBand(t, src.root, src.ws, "source conflicts")
			js, _ := json.Marshal(r.Blocked)
			if !strings.Contains(string(js), `"`+c.problem+`":1`) {
				t.Fatalf("conflicts %s", js)
			}
		})
	}
	t.Run("usage", func(t *testing.T) {
		src := newSource(t)
		exportBand(t, src.root, src.ws+100, "no band")
	})
}

// keys lists every object key of a decoded JSON document.
func keys(v any) []string {
	var out []string
	switch x := v.(type) {
	case map[string]any:
		for k, c := range x {
			out = append(out, k)
			out = append(out, keys(c)...)
		}
	case []any:
		for _, c := range x {
			out = append(out, keys(c)...)
		}
	}
	return out
}

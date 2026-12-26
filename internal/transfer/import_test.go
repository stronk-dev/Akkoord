package transfer

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Row counts of every application table: a refused import must leave all of
// them as they were.
func tableCounts(t *testing.T, conn *sql.DB) map[string]int {
	t.Helper()
	rows, err := conn.Query("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name")
	check(t, err)
	var names []string
	for rows.Next() {
		var n string
		check(t, rows.Scan(&n))
		names = append(names, n)
	}
	check(t, rows.Err())
	rows.Close()
	out := map[string]int{}
	for _, n := range names {
		var c int
		check(t, conn.QueryRow(`SELECT count(*) FROM "`+n+`"`).Scan(&c))
		out[n] = c
	}
	return out
}

func diffCounts(before, after map[string]int) []string {
	var d []string
	for n, c := range after {
		if before[n] != c {
			d = append(d, fmt.Sprintf("%s %d→%d", n, before[n], c))
		}
	}
	return d
}

// The secrets and access a band move must never carry or create (V05, V06).
var accessTables = []string{"accounts", "sessions", "passkeys", "webauthn_challenges", "invites", "join_requests",
	"share_links", "account_recoveries", "reclaims", "push_subscriptions", "mail_addresses", "mail_tokens",
	"provider_links", "machine_codes", "machines", "calendar_feeds", "band_connections", "band_pages"}

func TestImportBand(t *testing.T) {
	f := instances(t)
	ctx := t.Context()
	// The target already serves another band with a signed-in member. The
	// import must not touch it nor give that account a seat.
	conn, err := dbtest.Open(ctx, filepath.Join(f.target, "akkoord.db"))
	check(t, err)
	defer conn.Close()
	st := &store.Store{DB: conn}
	otherWS, err := st.CreateWorkspace(ctx, "Elsewhere")
	check(t, err)
	tok, err := st.CreateSetup(ctx, otherWS, time.Hour)
	check(t, err)
	session, _, _, err := st.Join(ctx, tok, "Sam", 0, true)
	check(t, err)
	sam, err := st.SessionMember(ctx, session)
	check(t, err)

	raw, err := json.Marshal(f.m)
	check(t, err)
	digest := fmt.Sprintf("%x", sha256.Sum256(raw))
	file := filepath.Join(t.TempDir(), "river.zip")
	dbPath := filepath.Join(f.target, "akkoord.db")
	run := func(t *testing.T, b []byte, args []string, problem string) importReport {
		t.Helper()
		check(t, os.WriteFile(file, b, 0600))
		before := tableCounts(t, conn)
		var out bytes.Buffer
		err := ImportBand(append(args, file), &out)
		if !bytes.Equal(b, readFile(t, file)) {
			t.Fatal("import edited its input")
		}
		// The report never carries names, song text, file paths or secrets.
		for _, secret := range []string{"Robin", "Light", "River", "Kelder", "Pauze", "gitaar", "320003", "#c00", "Repetitie", "score.pdf", "solo", location, f.target, file, tok, session} {
			if strings.Contains(out.String(), secret) {
				t.Fatalf("import report exposed %q", secret)
			}
		}
		var r importReport
		check(t, json.Unmarshal(out.Bytes(), &r))
		if problem != "" {
			if err == nil || !strings.Contains(err.Error(), problem) || r.Status != "rejected" || r.Workspace != 0 {
				t.Fatalf("expected %q, got %v (%+v)", problem, err, r)
			}
			if d := diffCounts(before, tableCounts(t, conn)); len(d) != 0 {
				t.Fatalf("refused import changed the target: %v", d)
			}
			return r
		}
		check(t, err)
		after := tableCounts(t, conn)
		for _, n := range accessTables {
			if after[n] != before[n] {
				t.Fatalf("import created access or secrets in %s: %d→%d", n, before[n], after[n])
			}
		}
		return r
	}
	good := f.bundle(t)

	t.Run("refused", func(t *testing.T) {
		run(t, good, []string{"-data", dbPath}, "-sha256")
		run(t, good, []string{"-data", dbPath, "-sha256", strings.Repeat("0", 64)}, "manifest SHA-256 mismatch")
		run(t, f.v1, []string{"-data", dbPath, "-sha256", digest}, "readable v1")
		// Planted credentials: the typed manifest has no field for them.
		for _, extra := range []string{`"account_id":7,`, `"session":"x",`, `"passkey":"x",`, `"recovery_hash":"x",`, `"join_code":"x",`, `"backup_key":"x",`} {
			planted := []byte("{" + extra + string(raw[1:]))
			files := map[string][]byte{"manifest.json": planted}
			for n, b := range f.files {
				files[n] = b
			}
			run(t, archive(t, files), []string{"-data", dbPath, "-sha256", fmt.Sprintf("%x", sha256.Sum256(planted))}, "manifest shape")
		}
		var m manifest
		check(t, json.Unmarshal(raw, &m))
		m.Version = 2
		v2, err := json.Marshal(m)
		check(t, err)
		files := map[string][]byte{"manifest.json": v2}
		for n, b := range f.files {
			files[n] = b
		}
		run(t, archive(t, files), []string{"-data", dbPath, "-sha256", fmt.Sprintf("%x", sha256.Sum256(v2))}, "version 2")
		// Version 3 had no recording details: a restore from it would lose them.
		m.Version = 3
		v3, err := json.Marshal(m)
		check(t, err)
		files["manifest.json"] = v3
		run(t, archive(t, files), []string{"-data", dbPath, "-sha256", fmt.Sprintf("%x", sha256.Sum256(v3))}, "version 3")
		// A private recording never travels, whatever the bundle claims.
		priv := f.m
		priv.Assets = append([]asset{}, f.m.Assets...)
		priv.Assets[1].Scope = "private"
		pb, err := json.Marshal(priv)
		check(t, err)
		files["manifest.json"] = pb
		run(t, archive(t, files), []string{"-data", dbPath, "-sha256", fmt.Sprintf("%x", sha256.Sum256(pb))}, "private material")
		// A byte changed in a recording: nothing is written, no file is left.
		files["manifest.json"] = raw
		files["blobs/52"] = []byte(wavHead + "audio-originaX")
		run(t, archive(t, files), []string{"-data", dbPath, "-sha256", digest}, "SHA-256 mismatch")
		noFiles(t, f.target)
	})

	t.Run("rolled back", func(t *testing.T) {
		// A failure on the last table written: no half band remains.
		_, err := conn.Exec(`CREATE TRIGGER v06_fail BEFORE INSERT ON band_imports BEGIN SELECT RAISE(ABORT, 'Robin'); END`)
		check(t, err)
		defer conn.Exec(`DROP TRIGGER v06_fail`)
		run(t, good, []string{"-data", dbPath, "-sha256", digest}, "rolled back")
		noFiles(t, f.target) // renamed files are taken back, staging is removed
	})

	// A kill leaves what a killed run can leave: this bundle's staging and,
	// between the renames and the commit, final names no row owns. The retry
	// stages again and replaces them; the database never saw the killed run.
	var nextRec, nextMedia int64
	check(t, conn.QueryRow("SELECT last_id+1 FROM recording_id_clock").Scan(&nextRec))
	check(t, conn.QueryRow("SELECT coalesce(max(id),0)+1 FROM media").Scan(&nextMedia))
	recDir, mediaDir := filepath.Join(f.target, "recordings"), filepath.Join(f.target, "media")
	check(t, os.WriteFile(filepath.Join(recDir, fmt.Sprintf(".import-%s-52", digest[:16])), []byte("half"), 0600))
	check(t, os.WriteFile(filepath.Join(recDir, fmt.Sprintf("%d.wav", nextRec)), []byte("killed"), 0600))
	check(t, os.WriteFile(filepath.Join(mediaDir, fmt.Sprintf("%d.o.png", nextMedia)), []byte("killed"), 0600))

	var r importReport
	t.Run("imported", func(t *testing.T) {
		r = run(t, good, []string{"-data", dbPath, "-sha256", digest}, "")
	})
	if r.Workspace == 0 || r.Workspace == otherWS || r.Status != "imported" || r.Counts == nil || r.Seats != 2 || r.Restored == nil ||
		*r.Restored != (restored{Attachments: 1, Recordings: 4, Photos: 1, Videos: 2, DerivePending: 5, LocationPending: 1}) {
		t.Fatalf("unexpected report %+v", r)
	}
	ws := r.Workspace
	q := func(query string, args ...any) *sql.Row { return conn.QueryRow(query, args...) }

	t.Run("band is new and isolated", func(t *testing.T) {
		var name string
		var creator sql.NullInt64
		check(t, q("SELECT name, created_by_account FROM workspaces WHERE id=?", ws).Scan(&name, &creator))
		if name != "River" || creator.Valid {
			t.Fatal("band name or creator")
		}
		var n int
		check(t, q("SELECT count(*) FROM members WHERE workspace_id=? AND account_id IS NOT NULL", ws).Scan(&n))
		if n != 0 {
			t.Fatal("a seat was bound to an account without a claim")
		}
		check(t, q("SELECT count(*) FROM members WHERE account_id=? AND workspace_id=?", sam.Account, ws).Scan(&n))
		if n != 0 {
			t.Fatal("an account of the target got a seat")
		}
		if _, err := st.SessionMember(ctx, session); err != nil {
			t.Fatal("the other band's session broke")
		}
		check(t, q("SELECT count(*) FROM band_imports WHERE workspace_id=? AND manifest_sha256=?", ws, digest).Scan(&n))
		if n != 1 {
			t.Fatal("import mark missing")
		}
	})

	seat := map[string]int64{}
	t.Run("seats", func(t *testing.T) {
		rows, err := conn.Query("SELECT id, display_name, tier, instrument, recovery_hash IS NULL, invited_by IS NULL FROM members WHERE workspace_id=? ORDER BY id", ws)
		check(t, err)
		defer rows.Close()
		var ids []int64
		for rows.Next() {
			var id int64
			var name, tier, instrument string
			var noRecovery, noInviter bool
			check(t, rows.Scan(&id, &name, &tier, &instrument, &noRecovery, &noInviter))
			if name != "Robin" || tier != "lid" || !noRecovery || !noInviter {
				t.Fatal("seat fields")
			}
			ids = append(ids, id)
			if instrument == "gitaar" {
				seat["11"] = id
			} else {
				seat["12"] = id
			}
		}
		if len(ids) != 2 || seat["11"] == 0 || seat["12"] == 0 {
			t.Fatal("two equal names must stay two seats")
		}
		var roles string
		check(t, q("SELECT group_concat(role||':'||usual, ',') FROM (SELECT role, usual FROM member_roles WHERE member_id=? ORDER BY role)", seat["11"]).Scan(&roles))
		if roles != "geluid:0,zang:1" {
			t.Fatalf("roles %q", roles)
		}
	})

	t.Run("songs, versions and lineage", func(t *testing.T) {
		type row struct {
			id, head                                  int64
			versionOf, bandRow, forkRow, forkRev, old sql.NullInt64
			sheet                                     sql.NullInt64
			name, title, status                       string
			manual                                    sql.NullInt64
		}
		rows, err := conn.Query(`SELECT id, head_revision_id, version_of, band_row, fork_row, fork_rev, version_old, voicing_sheet_id, version_name, title, status, status_manual
			FROM songs WHERE workspace_id=? ORDER BY id`, ws)
		check(t, err)
		var songs []row
		for rows.Next() {
			var s row
			check(t, rows.Scan(&s.id, &s.head, &s.versionOf, &s.bandRow, &s.forkRow, &s.forkRev, &s.old, &s.sheet, &s.name, &s.title, &s.status, &s.manual))
			songs = append(songs, s)
		}
		rows.Close()
		if len(songs) != 3 {
			t.Fatalf("%d songs", len(songs))
		}
		root, band, quiet := songs[0], songs[1], songs[2]
		if root.versionOf.Valid || root.bandRow.Int64 != band.id || band.versionOf.Int64 != root.id || quiet.versionOf.Int64 != root.id {
			t.Fatal("arrangement links")
		}
		if root.head != band.head || !root.sheet.Valid || root.sheet != band.sheet || root.title != "Light" || band.name != f.m.Songs[1].VersionName || quiet.name != "Quiet" {
			t.Fatal("root must mirror its Bandversie, titles are derived from the text")
		}
		if quiet.forkRow.Int64 != band.id || quiet.forkRev.Int64 != band.head || !quiet.old.Valid || band.old.Valid {
			t.Fatal("fork and Oude versies")
		}
		if root.status != "klaar" || !root.manual.Valid {
			t.Fatal("a status the target cannot derive arrives as a manual choice")
		}
		// Revision chain: 31 → 32 on the Bandversie, 33 alone on the fork.
		byBody := map[string]struct {
			id, song, author, at int64
			parent               sql.NullInt64
			kind, label, sheet   string
			authorAcct           sql.NullInt64
		}{}
		revs, err := conn.Query(`SELECT r.id, r.song_id, r.parent_id, r.author_id, r.created_at, r.kind, r.label, coalesce(r.sheet_json,''), r.author_account, r.body
			FROM revisions r JOIN songs s ON s.id=r.song_id WHERE s.workspace_id=?`, ws)
		check(t, err)
		n := 0
		for revs.Next() {
			var v struct {
				id, song, author, at int64
				parent               sql.NullInt64
				kind, label, sheet   string
				authorAcct           sql.NullInt64
			}
			var body string
			check(t, revs.Scan(&v.id, &v.song, &v.parent, &v.author, &v.at, &v.kind, &v.label, &v.sheet, &v.authorAcct, &body))
			byBody[fmt.Sprint(v.song, body)] = v
			n++
			if v.authorAcct.Valid {
				t.Fatal("an author account travelled")
			}
		}
		revs.Close()
		if n != 3 {
			t.Fatalf("%d revisions", n)
		}
		src := map[int64]revision{}
		for _, v := range f.m.Revisions {
			src[v.ID] = v
		}
		body := func(id int64) string { return string(f.files[fmt.Sprintf("blobs/%d", id)]) }
		r31, r32, r33 := byBody[fmt.Sprint(band.id, body(31))], byBody[fmt.Sprint(band.id, body(32))], byBody[fmt.Sprint(quiet.id, body(33))]
		if r31.id == 0 || r32.id == 0 || r33.id == 0 || r32.parent.Int64 != r31.id || r31.parent.Valid || r33.parent.Valid || band.head != r32.id || quiet.head != r33.id {
			t.Fatal("revision lineage")
		}
		if r31.author != seat["11"] || r32.author != seat["12"] || r33.author != seat["11"] {
			t.Fatal("authors must map to their own seat, not by name")
		}
		if r31.at != src[31].At || r33.kind != "fork" || r33.label != src[33].Label || r32.sheet != gripBody || r31.sheet != `{"chords":[]}` {
			t.Fatal("kind, label, time or grips snapshot")
		}
		var grips string
		var gripSong int64
		check(t, q("SELECT body_json, song_id FROM voicing_sheets WHERE id=? AND workspace_id=? AND owner_id IS NULL AND owner_account IS NULL", band.sheet.Int64, ws).Scan(&grips, &gripSong))
		if grips != gripBody || gripSong != band.id {
			t.Fatal("band grips")
		}
		var layers string
		check(t, q("SELECT group_concat(layer||'='||updated_by||'='||strokes, ' ') FROM (SELECT * FROM ink WHERE song_id=? ORDER BY layer)", root.id).Scan(&layers))
		want := fmt.Sprintf(`0=%d=%s %d=%d=%s`, seat["11"], body(71), seat["12"], seat["12"], body(72))
		if layers != want {
			t.Fatalf("ink layers %q, want %q", layers, want)
		}
		var setName, setBody string
		check(t, q("SELECT name, body_json FROM setlists WHERE workspace_id=?", ws).Scan(&setName, &setBody))
		wantSet := fmt.Sprintf(`{"date":"2027-01-15","place":"De Kelder","items":[{"song":%d,"capo":2},{"break":true,"note":"Pauze"},{"song":%d,"version":%d,"join":true}]}`, root.id, root.id, quiet.id)
		if setName != f.m.Setlists[0].Name || setBody != wantSet {
			t.Fatalf("set %s", setBody)
		}
	})

	t.Run("media graph", func(t *testing.T) {
		root := songID(t, conn, ws)
		var quiet, set int64
		check(t, q("SELECT id FROM songs WHERE workspace_id=? AND version_name='Quiet'", ws).Scan(&quiet))
		check(t, q("SELECT id FROM setlists WHERE workspace_id=?", ws).Scan(&set))
		blob := func(id int64) []byte { return f.files[fmt.Sprintf("blobs/%d", id)] }
		var data []byte
		var song, by int64
		var name string
		check(t, q("SELECT song_id, created_by, name, data FROM song_files WHERE workspace_id=?", ws).Scan(&song, &by, &name, &data))
		if song != root || by != seat["12"] || name != "score.pdf" || !bytes.Equal(data, blob(51)) {
			t.Fatal("song attachment")
		}
		type rec struct {
			id, by, shared, source, sourceRev, setlist, songID, version                    sql.NullInt64
			ext, state, vis, day, part, chapters, skips, peaks, kind, sourceChapter, proxy string
			gain                                                                           float64
			norm, aanhang, ownWork, probed, peakRate                                       int
			owner                                                                          sql.NullInt64
		}
		recs := map[string]rec{}
		rows, err := conn.Query(`SELECT id, uploaded_by, shared_at, source_id, source_rev, setlist_id, song_id, version_id, ext, state, visibility, day, coalesce(part,''),
			chapters_json, skips_json, peaks_json, kind, source_chapter, proxy_ext, gain, norm, for_aanhang, own_work, probed, peak_rate, owner_account, name FROM recordings WHERE workspace_id=?`, ws)
		check(t, err)
		for rows.Next() {
			var x rec
			var n string
			check(t, rows.Scan(&x.id, &x.by, &x.shared, &x.source, &x.sourceRev, &x.setlist, &x.songID, &x.version, &x.ext, &x.state, &x.vis, &x.day, &x.part,
				&x.chapters, &x.skips, &x.peaks, &x.kind, &x.sourceChapter, &x.proxy, &x.gain, &x.norm, &x.aanhang, &x.ownWork, &x.probed, &x.peakRate, &x.owner, &n))
			recs[n] = x
		}
		rows.Close()
		if len(recs) != 4 {
			t.Fatalf("%d recordings", len(recs))
		}
		night, take, backing, orphan := recs["Repetitie"], recs["Light"], recs["Backing"], recs["Warm"]
		for n, x := range recs {
			if x.vis != "band" || !x.shared.Valid || x.owner.Valid || x.probed != 0 || x.peakRate != 0 || x.proxy != "" || x.peaks != "[]" {
				t.Fatalf("%s: shared with the band, no account, derived files pending", n)
			}
		}
		if night.by.Int64 != seat["11"] || night.shared.Int64 != 1767200000 || night.state != "published" || night.day != "2026-01-03" || night.part != "avond" ||
			night.setlist.Int64 != set || night.gain != -1.5 || night.norm != 1 || night.ext != "wav" || night.kind != "session" {
			t.Fatalf("night recording %+v", night)
		}
		wantCh := fmt.Sprintf(`[{"id":"aaaa1111","start":0,"end":4,"title":"Light","song":%d,"version":%d,"item":0,"marks":[{"t":1.5,"label":"solo"}],"keep":true},{"id":"bbbb2222","start":5,"end":9,"title":"Warm"}]`, root, quiet)
		if night.chapters != wantCh || night.skips != `[{"start":4,"end":5}]` {
			t.Fatalf("chapters %s skips %s", night.chapters, night.skips)
		}
		if take.source.Int64 != night.id.Int64 || take.sourceChapter != "aaaa1111" || take.sourceRev.Int64 <= 0 || take.aanhang != 1 || take.by.Int64 != seat["12"] {
			t.Fatalf("take link %+v", take)
		}
		if orphan.source.Valid || orphan.sourceRev.Int64 <= 0 || orphan.ext != "ogg" {
			t.Fatal("a take whose source stayed behind stands alone")
		}
		if backing.kind != "backing" || backing.songID.Int64 != root || backing.version.Int64 != quiet || backing.state != "draft" || backing.ext != "flac" || backing.ownWork != 1 || backing.setlist.Valid {
			t.Fatalf("loose recording %+v", backing)
		}
		for n, id := range map[string]int64{"Repetitie": 52, "Light": 54, "Backing": 55, "Warm": 56} {
			x := recs[n]
			got := readFile(t, filepath.Join(recDir, fmt.Sprintf("%d.%s", x.id.Int64, x.ext)))
			if !bytes.Equal(got, blob(id)) {
				t.Fatalf("%s: stored bytes differ from the bundle", n)
			}
		}
		var leftover int
		check(t, q("SELECT count(*) FROM recordings WHERE id=?", nextRec).Scan(&leftover))
		if leftover != 1 {
			t.Fatal("the retry did not reuse the killed run's id")
		}
		type med struct {
			id, shared, taken           int64
			kind, state, warn, ext, src string
			thumb, display, w, h        int
			by                          int64
		}
		meds := map[string]med{}
		rows, err = conn.Query(`SELECT id, coalesce(shared_at,0), taken_at, kind, state, warn, ext, taken_src, thumb, display, width, height, uploader_id, name FROM media WHERE workspace_id=?`, ws)
		check(t, err)
		for rows.Next() {
			var x med
			var n string
			check(t, rows.Scan(&x.id, &x.shared, &x.taken, &x.kind, &x.state, &x.warn, &x.ext, &x.src, &x.thumb, &x.display, &x.w, &x.h, &x.by, &n))
			meds[n] = x
		}
		rows.Close()
		photo, clip, phone := meds["image"], meds["clip"], meds["phone"]
		if len(meds) != 3 || photo.kind != "photo" || photo.state != "ready" || photo.warn != "" || photo.thumb != 1 || photo.display != 1 || photo.w != 4 || photo.h != 3 ||
			photo.shared != 1767200100000 || photo.taken != 1767199000000 || photo.by != seat["12"] || photo.ext != "png" {
			t.Fatalf("photo %+v", photo)
		}
		if clip.kind != "video" || clip.state != "ready" || clip.warn != "" || clip.ext != "mp4" || clip.by != seat["11"] {
			t.Fatalf("video %+v", clip)
		}
		if phone.state != "processing" || phone.warn != "meta" {
			t.Fatalf("a video whose location cannot be removed here stays hidden %+v", phone)
		}
		for _, x := range []med{photo, clip, phone} {
			b := readFile(t, filepath.Join(mediaDir, fmt.Sprintf("%d.o.%s", x.id, x.ext)))
			if x.state != "processing" && bytes.Contains(b, []byte(location)) {
				t.Fatalf("media %d: the location came back", x.id)
			}
		}
		for _, n := range []string{"d.jpg", "t.jpg"} {
			readFile(t, filepath.Join(mediaDir, fmt.Sprintf("%d.%s", photo.id, n)))
		}
		for _, dir := range []string{recDir, mediaDir} {
			entries, err := os.ReadDir(dir)
			check(t, err)
			for _, e := range entries {
				if string(readFile(t, filepath.Join(dir, e.Name()))) == "killed" {
					t.Fatalf("%s: a killed run's leftover survived the retry", e.Name())
				}
			}
		}
		staging, _ := filepath.Glob(filepath.Join(f.target, "*", ".import-*"))
		if len(staging) != 0 {
			t.Fatalf("staging left behind: %d", len(staging))
		}
		var jobs int
		check(t, q("SELECT count(*) FROM jobs WHERE workspace_id=? AND kind='storage'", ws).Scan(&jobs))
		if jobs != 0 {
			t.Fatal("local placement needs no transfer")
		}
	})

	t.Run("authenticated playback", func(t *testing.T) {
		tok, err := st.CreateSetup(ctx, ws, time.Hour)
		check(t, err)
		lead, _, _, err := st.Join(ctx, tok, "Kim", 0, true)
		check(t, err)
		h := server.New(conn, server.WithRecordings(recDir, 1<<20), server.WithMedia(mediaDir, 1<<20, 0, "")).(server.Handler)
		defer h.Close()
		get := func(cookie, path string) (int, []byte) {
			req := httptest.NewRequest("GET", path, nil)
			req.AddCookie(&http.Cookie{Name: "ak_s", Value: cookie})
			out := httptest.NewRecorder()
			h.ServeHTTP(out, req)
			return out.Code, out.Body.Bytes()
		}
		var recID, photoID, phoneID int64
		check(t, q("SELECT id FROM recordings WHERE workspace_id=? AND name='Repetitie'", ws).Scan(&recID))
		check(t, q("SELECT id FROM media WHERE workspace_id=? AND name='image'", ws).Scan(&photoID))
		check(t, q("SELECT id FROM media WHERE workspace_id=? AND name='phone'", ws).Scan(&phoneID))
		if code, b := get(lead, fmt.Sprintf("/api/recordings/%d/audio", recID)); code != 200 || !bytes.Equal(b, f.files["blobs/52"]) {
			t.Fatalf("a member of the band plays the recording: HTTP %d", code)
		}
		if code, b := get(lead, fmt.Sprintf("/api/media/%d/file?v=o", photoID)); code != 200 || bytes.Contains(b, []byte(location)) || !bytes.HasPrefix(b, []byte("\x89PNG")) {
			t.Fatalf("a member of the band sees the clean photo: HTTP %d", code)
		}
		if code, _ := get(lead, fmt.Sprintf("/api/media/%d/file?v=o", phoneID)); code == 200 {
			t.Fatal("a video that may still hold its location was served")
		}
		if code, _ := get(session, fmt.Sprintf("/api/recordings/%d/audio", recID)); code == 200 {
			t.Fatal("another band's member played the recording")
		}
		if code, _ := get(session, fmt.Sprintf("/api/media/%d/file?v=o", photoID)); code == 200 {
			t.Fatal("another band's member saw the photo")
		}
	})

	t.Run("the band works in the app", func(t *testing.T) {
		doc, err := st.Song(ctx, ws, songID(t, conn, ws))
		check(t, err)
		if doc.Body != body(f, 32) {
			t.Fatal("song head")
		}
		vs, err := st.Versions(ctx, ws, doc.ID)
		check(t, err)
		if len(vs) != 2 {
			t.Fatalf("%d versions", len(vs))
		}
		ls, err := st.Ink(ctx, ws, doc.ID)
		check(t, err)
		if len(ls) != 2 || ls[1].Name != "Robin" {
			t.Fatal("ink through the store")
		}
	})

	t.Run("once per bundle", func(t *testing.T) {
		run(t, good, []string{"-data", dbPath, "-sha256", digest}, "already imported")
	})
}

// noFiles: the target's recordings and media folders hold nothing, not
// even staging.
func noFiles(t *testing.T, root string) {
	t.Helper()
	for _, dir := range []string{"recordings", "media"} {
		entries, err := os.ReadDir(filepath.Join(root, dir))
		check(t, err)
		for _, e := range entries {
			t.Fatalf("%s left in %s", e.Name(), dir)
		}
	}
}

// Placement follows the table: under an s3 default every placed original
// gets a storage job, as an upload would; a hidden item waits.
func TestImportBandPlacement(t *testing.T) {
	f := instances(t)
	conn, err := dbtest.Open(t.Context(), filepath.Join(f.target, "akkoord.db"))
	check(t, err)
	defer conn.Close()
	_, err = conn.Exec(`INSERT INTO server_settings(key, value) VALUES('recording_storage', 'local+s3')`)
	check(t, err)
	raw, err := json.Marshal(f.m)
	check(t, err)
	file := filepath.Join(t.TempDir(), "river.zip")
	check(t, os.WriteFile(file, f.bundle(t), 0600))
	var out bytes.Buffer
	check(t, ImportBand([]string{"-data", filepath.Join(f.target, "akkoord.db"), "-sha256", fmt.Sprintf("%x", sha256.Sum256(raw)), file}, &out))
	var r importReport
	check(t, json.Unmarshal(out.Bytes(), &r))
	var recJobs, mediaJobs int
	check(t, conn.QueryRow("SELECT count(*) FROM jobs WHERE workspace_id=? AND kind='storage' AND recording_id IS NOT NULL", r.Workspace).Scan(&recJobs))
	check(t, conn.QueryRow("SELECT count(*) FROM jobs WHERE workspace_id=? AND kind='storage' AND media_id IS NOT NULL", r.Workspace).Scan(&mediaJobs))
	if recJobs != 4 || mediaJobs != 2 || r.Restored == nil || r.Restored.PlacementQueued != 6 {
		t.Fatalf("storage jobs: %d recordings, %d media (%+v)", recJobs, mediaJobs, r.Restored)
	}
}

func songID(t *testing.T, conn *sql.DB, ws int64) int64 {
	t.Helper()
	var id int64
	check(t, conn.QueryRow("SELECT id FROM songs WHERE workspace_id=? AND version_of IS NULL", ws).Scan(&id))
	return id
}

func body(f fixture, id int64) string { return string(f.files[fmt.Sprintf("blobs/%d", id)]) }

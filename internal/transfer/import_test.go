package transfer

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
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
	conn, err := db.Open(ctx, filepath.Join(f.target, "akkoord.db"))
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
		for _, secret := range []string{"Robin", "Light", "River", "Kelder", "Pauze", "gitaar", "320003", "#c00", file, tok, session} {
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
	})

	t.Run("rolled back", func(t *testing.T) {
		// A failure on the last table written: no half band remains.
		_, err := conn.Exec(`CREATE TRIGGER v06_fail BEFORE INSERT ON band_imports BEGIN SELECT RAISE(ABORT, 'Robin'); END`)
		check(t, err)
		defer conn.Exec(`DROP TRIGGER v06_fail`)
		run(t, good, []string{"-data", dbPath, "-sha256", digest}, "rolled back")
	})

	var r importReport
	t.Run("imported", func(t *testing.T) {
		r = run(t, good, []string{"-data", dbPath, "-sha256", digest}, "")
	})
	if r.Workspace == 0 || r.Workspace == otherWS || r.Status != "imported" || r.Counts == nil || r.Seats != 2 || r.AssetsWaiting != 3 {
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
		// Media is V07: nothing of it is written yet.
		var media int
		check(t, q("SELECT (SELECT count(*) FROM song_files WHERE workspace_id=?1)+(SELECT count(*) FROM recordings WHERE workspace_id=?1)+(SELECT count(*) FROM media WHERE workspace_id=?1)", ws).Scan(&media))
		if media != 0 {
			t.Fatal("assets written before V07")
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

func songID(t *testing.T, conn *sql.DB, ws int64) int64 {
	t.Helper()
	var id int64
	check(t, conn.QueryRow("SELECT id FROM songs WHERE workspace_id=? AND version_of IS NULL", ws).Scan(&id))
	return id
}

func body(f fixture, id int64) string { return string(f.files[fmt.Sprintf("blobs/%d", id)]) }

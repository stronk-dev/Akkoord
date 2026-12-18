package server

import (
	"context"
	"database/sql"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type closeDoc struct {
	Phase    string
	Agreed   []string
	Waiting  []string
	Mine     bool
	WipeAt   int64 `json:"wipe_at"`
	Exported int64
	Fresh    bool
	Blocked  bool
	Resting  bool
	Spaces   []string
}

type closeRes struct {
	State   closeDoc
	Started bool
	Undone  bool
}

// closeClock: a server with recordings and media whose clock the test moves.
func closeClock(t *testing.T) (*server, *store.Store, string, string, func(d time.Duration), *httptest.Server) {
	t.Helper()
	var now atomic.Int64
	now.Store(time.Now().Unix())
	var srv *server
	dir := t.TempDir()
	recDir, mediaDir := filepath.Join(dir, "rec"), filepath.Join(dir, "media")
	ts, st := setupWith(t, withNow(func() time.Time { return time.Unix(now.Load(), 0) }),
		WithRecordings(recDir, 1<<30), WithMedia(mediaDir, 64<<20, 0, ""), func(s *server) { srv = s })
	st.Now = srv.st.Now
	return srv, st, recDir, mediaDir, func(d time.Duration) { now.Add(int64(d / time.Second)) }, ts
}

// Band opheffen (U16): every lid agrees after the band export; one lid says
// no and it is off; the 30 days are read-only and a lid or the admin undoes
// them; afterwards nothing of the band is left: no row that points at it or
// its members, no recording or media file. A member's own 1-on-1 messages
// move to their other band; the shared space stays for the other band.
func TestBandClose(t *testing.T) {
	srv, st, recDir, mediaDir, later, ts := closeClock(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	vossen, _ := st.CreateWorkspace(ctx, "Vossen")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	iv, fan := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, a, iv, "invaller", "Ivo")
	inviteAs(t, a, a, fan, "aanhang", "Fien")
	c := joined(t, ts, st, vossen, "Carla")
	want(t, joinWith(t, b, st, vossen, "Bas"), 200) // Bas plays in Vossen too
	wslug := slugOf(t, st, ws)
	bw := "/api/b/" + wslug

	// The band's material: a song, a recording, a photo, a message.
	song := newSong(t, a, "Title: Havenlicht\n\n[Couplet]\nC\nla la\n")
	rec := uploadRec(t, a, "Repetitie", true)
	priv := uploadRec(t, iv, "Privé van Ivo", false)
	ph := upload(t, a, "n2026-12-12__0", "foto1", photoJPEG(t, 40, 30, 1), nil)
	if rec == 0 || priv == 0 || ph.ID == 0 || song == 0 {
		t.Fatal("setup")
	}
	if n := countFiles(t, recDir) + countFiles(t, mediaDir); n < 3 {
		t.Fatalf("files before = %d", n)
	}
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := st.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	var aid, bid, bVossen, cid, aAcct, bAcct, cAcct int64
	st.DB.QueryRow(`SELECT id, account_id FROM members WHERE workspace_id = ? AND display_name = 'Anna'`, ws).Scan(&aid, &aAcct)
	st.DB.QueryRow(`SELECT id, account_id FROM members WHERE workspace_id = ? AND display_name = 'Bas'`, ws).Scan(&bid, &bAcct)
	st.DB.QueryRow(`SELECT id FROM members WHERE workspace_id = ? AND display_name = 'Bas'`, vossen).Scan(&bVossen)
	st.DB.QueryRow(`SELECT id, account_id FROM members WHERE workspace_id = ? AND display_name = 'Carla'`, vossen).Scan(&cid, &cAcct)
	// A shared space of Wolven and Vossen, with a line from each.
	sp := exec(`INSERT INTO spaces(name, created_by_ws, created_by, created_at) VALUES ('Wolven & Vossen', ?, ?, 1)`, ws, aid)
	exec(`INSERT INTO space_bands(space_id, workspace_id, joined_at) VALUES (?, ?, 1), (?, ?, 1)`, sp, ws, sp, vossen)
	spConv := exec(`INSERT INTO conversations(scope, space_id, kind, title, created_at, last_at) VALUES ('space', ?, 'channel', 'Algemeen', 1, 1)`, sp)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, 'van de wolven', 1, 1), (?, ?, ?, 'van de vossen', 1, 1)`, spConv, ws, aid, spConv, vossen, cid)
	// Gesprekken: Bas (as Wolven) with Carla, and Anna (in no other band) with Carla.
	direct := func(m, acct int64, label string) int64 {
		s := exec(`INSERT INTO spaces(name, created_at) VALUES ('pair', 1)`)
		conv := exec(`INSERT INTO conversations(scope, space_id, kind, title, created_at, last_at) VALUES ('space', ?, 'channel', 'pair', 1, 1)`, s)
		lo, hi, lm, hm := acct, cAcct, m, cid
		if lo > hi {
			lo, hi, lm, hm = hi, lo, hm, lm
		}
		exec(`INSERT INTO direct_pairs(space_id, conversation_id, a_account, a_member, a_label, b_account, b_member, b_label, created_at) VALUES (?,?,?,?,?,?,?,?,1)`, s, conv, lo, lm, label, hi, hm, "Carla", 1)
		exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, 'hoi carla', 1, 1)`, conv, ws, m)
		return conv
	}
	basPair, annaPair := direct(bid, bAcct, "Bas · Wolven"), direct(aid, aAcct, "Anna · Wolven")

	// ---- who may: lids only; the export first ----
	want(t, iv.do("GET", "/api/band/opheffen", nil, nil), 403)
	want(t, fan.do("POST", "/api/band/opheffen", nil, nil), 403)
	var res closeRes
	var refused struct{ Export bool }
	want(t, a.do("POST", "/api/band/opheffen", nil, &refused), 409)
	if !refused.Export {
		t.Fatal("no export: not told to export first")
	}
	var st0 closeDoc
	want(t, a.do("GET", "/api/band/opheffen", nil, &st0), 200)
	if st0.Phase != "" || st0.Fresh || len(st0.Spaces) != 1 || st0.Spaces[0] != "Wolven & Vossen" {
		t.Fatalf("before = %+v", st0)
	}
	if code, _, _ := a.raw("GET", "/api/band/export", nil, nil); code != 200 {
		t.Fatalf("export = %d", code)
	}

	// ---- Anna proposes, Bas says no: off the table ----
	want(t, a.do("POST", "/api/band/opheffen", nil, &res), 200)
	if res.Started || res.State.Phase != "voorstel" || strings.Join(res.State.Agreed, ",") != "Anna" || strings.Join(res.State.Waiting, ",") != "Bas" || !res.State.Fresh {
		t.Fatalf("proposed = %+v", res)
	}
	// Bas has it in his bell and as a push under requests: band, fact, path.
	closeNotices := func(c *client) []alertNotice {
		t.Helper()
		var ns []alertNotice
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		var out []alertNotice
		for _, n := range ns {
			if n.Kind == "opheffen" {
				out = append(out, n)
			}
		}
		return out
	}
	if ns := closeNotices(b); len(ns) != 1 || ns[0].Alert == nil || ns[0].Alert.Kind != "requests" || ns[0].Alert.Title != "Wolven" ||
		ns[0].Alert.Path != "/b/"+wslug+"/band/instellingen#opheffen" || !strings.Contains(ns[0].Alert.Body, "voorgesteld") {
		t.Fatalf("Bas's notice = %+v", ns)
	}
	if len(closeNotices(a)) != 0 || len(closeNotices(iv)) != 0 || len(closeNotices(fan)) != 0 {
		t.Fatal("the proposer, the invaller or the aanhang got a notice")
	}
	want(t, b.do("DELETE", bw+"/band/opheffen", nil, &res), 200)
	if len(closeNotices(b)) != 0 {
		t.Fatal("the notice stayed after the proposal ended")
	}
	if res.Undone || res.State.Phase != "" {
		t.Fatalf("no = %+v", res)
	}
	want(t, b.do("DELETE", bw+"/band/opheffen", nil, nil), 404)

	// ---- both agree: read-only, the date on every tier ----
	want(t, a.do("POST", "/api/band/opheffen", nil, &res), 200)
	if len(closeNotices(b)) != 1 {
		t.Fatal("no notice for the new proposal")
	}
	want(t, b.do("POST", bw+"/band/opheffen", nil, &res), 200)
	if len(closeNotices(b)) != 0 {
		t.Fatal("the notice stayed after Bas answered")
	}
	if !res.Started || res.State.Phase != "bedenktijd" || res.State.WipeAt == 0 {
		t.Fatalf("agreed = %+v", res)
	}
	for _, x := range []*client{iv, fan} {
		var me struct {
			BandStatus *store.BandStatus `json:"band_status"`
		}
		want(t, x.do("GET", "/api/me", nil, &me), 200)
		if me.BandStatus == nil || me.BandStatus.Reason != store.ReasonClose || me.BandStatus.Closes != res.State.WipeAt {
			t.Fatalf("band status for a non-lid = %+v", me.BandStatus)
		}
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Nieuw\n"}, nil), 403)
	want(t, a.do("POST", "/api/band/opheffen", nil, nil), 409) // already closing
	if code, _, _ := a.raw("GET", "/api/band/export", nil, nil); code != 200 {
		t.Fatalf("export while closing = %d", code)
	}
	// The band, the aanhang and the shared space were told.
	for _, scope := range []string{"band", "aanhang"} {
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.workspace_id = ? AND c.scope = ? AND m.body LIKE '%opgeheven%'`, ws, scope).Scan(&n)
		if n != 1 {
			t.Fatalf("%s channel told %d times", scope, n)
		}
	}

	// ---- a lid undoes it; then the admin undoes it ----
	want(t, b.do("DELETE", bw+"/band/opheffen", nil, &res), 200)
	if !res.Undone || st.BandStatusOf(ctx, ws).State != store.BandActive {
		t.Fatalf("undo = %+v %+v", res, st.BandStatusOf(ctx, ws))
	}
	want(t, a.do("POST", "/api/band/opheffen", nil, nil), 200)
	want(t, b.do("POST", bw+"/band/opheffen", nil, nil), 200)
	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandActive}); err != nil {
		t.Fatal(err)
	}
	if st.Closing(ctx, ws) {
		t.Fatal("the admin's active state left the closure")
	}

	// ---- for good: nothing happens before the 30 days ----
	later(store.ExportFresh + time.Hour) // a day later the export is too old to propose
	want(t, a.do("POST", "/api/band/opheffen", nil, &refused), 409)
	a.raw("GET", "/api/band/export", nil, nil)
	want(t, a.do("POST", "/api/band/opheffen", nil, nil), 200)
	want(t, b.do("POST", bw+"/band/opheffen", nil, nil), 200)
	var members []int64
	mrows, _ := st.DB.Query(`SELECT id FROM members WHERE workspace_id = ?`, ws)
	for mrows.Next() {
		var id int64
		mrows.Scan(&id)
		members = append(members, id)
	}
	mrows.Close()
	if len(members) != 4 {
		t.Fatalf("members = %v", members)
	}
	later(29 * 24 * time.Hour)
	srv.runCloseSweep(ctx)
	if !st.Closing(ctx, ws) {
		t.Fatal("wiped before the 30 days")
	}
	later(2 * 24 * time.Hour)
	srv.runCloseSweep(ctx)

	// No row points at the band or at its members.
	if left := bandLeftovers(t, st.DB, ws, members); len(left) > 0 {
		t.Fatalf("rows left after the wipe: %v", left)
	}
	// No file of its recordings or photos.
	if n := countFiles(t, recDir); n != 0 {
		t.Fatalf("recording files left: %d", n)
	}
	if n := countFiles(t, mediaDir); n != 0 {
		t.Fatalf("media files left: %d", n)
	}
	// The admin log says so.
	var logged int
	st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action = 'band_closed' AND target LIKE 'Wolven%'`).Scan(&logged)
	if logged != 1 {
		t.Fatal("no band_closed in the admin log")
	}

	// Bas keeps Vossen and his 1-on-1 line (now his Vossen member's); Anna,
	// in no other band, stays signed in without a band; her line went.
	var me struct {
		Tier      string
		Workspace store.Workspace
	}
	want(t, b.do("GET", "/api/me", nil, &me), 200)
	if me.Workspace.ID != vossen {
		t.Fatalf("Bas now in %+v", me.Workspace)
	}
	want(t, b.do("GET", bw+"/me", nil, nil), 404)
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone {
		t.Fatalf("Anna's tier = %q", me.Tier)
	}
	var author, wsOf int64
	if err := st.DB.QueryRow(`SELECT author_id, workspace_id FROM messages WHERE conversation_id = ?`, basPair).Scan(&author, &wsOf); err != nil || author != bVossen || wsOf != vossen {
		t.Fatalf("Bas's 1-on-1 line: %d %d %v", author, wsOf, err)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM messages WHERE conversation_id = ?`, annaPair).Scan(&n)
	if n != 0 {
		t.Fatal("a line of someone in no other band stayed without a band")
	}
	// The space stays for Vossen with only their line.
	var bodies string
	st.DB.QueryRow(`SELECT group_concat(body) FROM messages WHERE conversation_id = ?`, spConv).Scan(&bodies)
	if bodies != "van de vossen" {
		t.Fatalf("space after = %q", bodies)
	}
	want(t, c.do("GET", "/api/me", nil, nil), 200)
}

// A resting band can be closed; waking waits until the closure is undone,
// and undoing returns it to rest.
func TestBandCloseFromRest(t *testing.T) {
	_, st, _, _, _, ts := closeClock(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	want(t, a.do("POST", "/api/rust/vote", nil, nil), 200)
	if !st.Resting(ctx, ws) {
		t.Fatal("not resting")
	}
	a.raw("GET", "/api/band/export", nil, nil)
	var res closeRes
	want(t, a.do("POST", "/api/band/opheffen", nil, &res), 200) // one lid: at once
	if !res.Started || st.BandStatusOf(ctx, ws).Reason != store.ReasonClose {
		t.Fatalf("closing from rest = %+v", res)
	}
	var refused struct{ Closing bool }
	want(t, a.do("POST", "/api/rust/wake", nil, &refused), 409)
	if !refused.Closing {
		t.Fatal("woke a closing band")
	}
	want(t, a.do("DELETE", "/api/band/opheffen", nil, &res), 200)
	if bs := st.BandStatusOf(ctx, ws); !res.Undone || bs.Reason != store.ReasonRest || !st.Resting(ctx, ws) {
		t.Fatalf("undone to %+v", bs)
	}
	// A band paused by the admin cannot be closed this way.
	want(t, a.do("POST", "/api/rust/wake", nil, nil), 200)
	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly}); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/band/opheffen", nil, nil), 409)
}

// countFiles: regular files in dir, except the media URL key.
func countFiles(t *testing.T, dir string) int {
	t.Helper()
	es, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	n := 0
	for _, e := range es {
		if e.Type().IsRegular() && e.Name() != mediaURLKeyFile {
			n++
		}
	}
	return n
}

// bandLeftovers: every table and column that still points at band ws (by a
// foreign key to workspaces, or a workspace_id or last_ws column without
// one) or at one of its members (by a foreign key to members).
func bandLeftovers(t *testing.T, db *sql.DB, ws int64, members []int64) []string {
	t.Helper()
	type ref struct{ table, col, to string }
	var refs []ref
	rows, err := db.Query(`SELECT m.name, p."from", p."table" FROM sqlite_schema m, pragma_foreign_key_list(m.name) p
		WHERE m.type = 'table' AND p."table" IN ('workspaces', 'members')
		UNION SELECT m.name, c.name, 'workspaces' FROM sqlite_schema m, pragma_table_info(m.name) c
		WHERE m.type = 'table' AND c.name IN ('workspace_id', 'last_ws')`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var r ref
		if err := rows.Scan(&r.table, &r.col, &r.to); err != nil {
			t.Fatal(err)
		}
		refs = append(refs, r)
	}
	rows.Close()
	var left []string
	for _, r := range refs {
		ids := []int64{ws}
		if r.to == "members" {
			ids = members
		}
		for _, id := range ids {
			var n int
			if err := db.QueryRow(`SELECT count(*) FROM "`+r.table+`" WHERE "`+r.col+`" = ?`, id).Scan(&n); err != nil {
				t.Fatal(err)
			}
			if n > 0 {
				left = append(left, r.table+"."+r.col)
			}
		}
	}
	var n int
	db.QueryRow(`SELECT count(*) FROM workspaces WHERE id = ?`, ws).Scan(&n)
	if n > 0 {
		left = append(left, "workspaces")
	}
	return left
}

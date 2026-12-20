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
// its members, no shared recording or media file. A member's own 1-on-1 messages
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
	sharedPhoto := upload(t, a, "n2026-12-12__0", "foto2", photoJPEG(t, 60, 30, 1), nil)
	want(t, a.do("POST", "/api/media/share", map[string]any{"ids": []int64{sharedPhoto.ID}}, nil), 200)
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
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, author_account, author_label, body, created_at, updated_at) VALUES (?, ?, ?, ?, 'Anna', 'van de wolven', 1, 1), (?, ?, ?, ?, 'Carla', 'van de vossen', 1, 1)`, spConv, ws, aid, aAcct, spConv, vossen, cid, cAcct)
	// Gesprekken: Bas (as Wolven) with Carla, and Anna (in no other band) with Carla.
	direct := func(m, acct int64, label string) int64 {
		s := exec(`INSERT INTO spaces(name, created_at) VALUES ('pair', 1)`)
		conv := exec(`INSERT INTO conversations(scope, space_id, kind, title, created_at, last_at) VALUES ('space', ?, 'channel', 'pair', 1, 1)`, s)
		lo, hi, lm, hm := acct, cAcct, m, cid
		if lo > hi {
			lo, hi, lm, hm = hi, lo, hm, lm
		}
		exec(`INSERT INTO direct_pairs(space_id, conversation_id, a_account, a_member, a_label, b_account, b_member, b_label, created_at) VALUES (?,?,?,?,?,?,?,?,1)`, s, conv, lo, lm, label, hi, hm, "Carla", 1)
		exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, author_account, author_label, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'hoi carla', 1, 1)`, conv, ws, m, acct, strings.Split(label, " · ")[0])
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
	// An interrupted closure rolls back the transfers and keeps all files.
	files := countFiles(t, mediaDir)
	exec(`CREATE TRIGGER stop_wipe BEFORE DELETE ON workspaces BEGIN SELECT RAISE(ABORT,'fixture'); END`)
	if err := srv.wipeBand(ctx, ws); err == nil {
		t.Fatal("closure unexpectedly succeeded")
	}
	exec(`DROP TRIGGER stop_wipe`)
	if _, err := st.MediaByID(ctx, ws, ph.ID); err != nil || countFiles(t, mediaDir) != files {
		t.Fatalf("closure was not atomic: %v", err)
	}
	srv.runCloseSweep(ctx)

	// No row points at the band or at its members.
	if left := bandLeftovers(t, st.DB, ws, members); len(left) > 0 {
		t.Fatalf("rows left after the wipe: %v", left)
	}
	// Their unshared originals are still playable, each by its owner alone.
	var photos, rounds ownList
	want(t, a.do("GET", "/api/me/recordings", nil, &photos), 200)
	want(t, iv.do("GET", "/api/me/recordings", nil, &rounds), 200)
	if len(photos.Media) != 1 || photos.Media[0].ID != ph.ID || len(photos.Recordings) != 0 || len(rounds.Media) != 0 || len(rounds.Recordings) != 1 || rounds.Recordings[0].ID != priv {
		t.Fatalf("personal files = %+v / %+v", photos, rounds)
	}
	want(t, a.do("GET", photos.Media[0].File, nil, nil), 200)
	want(t, iv.do("GET", photos.Media[0].File, nil, nil), 404)
	want(t, iv.do("GET", rounds.Recordings[0].Audio, nil, nil), 200)
	want(t, a.do("GET", rounds.Recordings[0].Audio, nil, nil), 404)
	if n := countFiles(t, recDir); n != 1 {
		t.Fatalf("recording files left: %d", n)
	}
	if n := countFiles(t, mediaDir); n == 0 {
		t.Fatal("lost tray files")
	}
	// The admin log says so.
	var logged int
	st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action = 'band_closed' AND target LIKE 'Wolven%'`).Scan(&logged)
	if logged != 1 {
		t.Fatal("no band_closed in the admin log")
	}

	// Bas keeps Vossen; Anna, in no other band, stays signed in without a
	// band. Both keep their 1-on-1 lines: the person's, without the band.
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
	for pair, acct := range map[int64]int64{basPair: bAcct, annaPair: aAcct} {
		var author, wsOf sql.NullInt64
		var account int64
		if err := st.DB.QueryRow(`SELECT author_id, workspace_id, author_account FROM messages WHERE conversation_id = ?`, pair).Scan(&author, &wsOf, &account); err != nil || author.Valid || wsOf.Valid || account != acct {
			t.Fatalf("1-on-1 line of %d: %v %v %d %v", acct, author, wsOf, account, err)
		}
	}
	// Anna, in no band, reads and writes her Gesprek with Carla.
	var ms struct{ Messages []store.Message }
	want(t, a.do("GET", "/api/convs/"+itoa(annaPair)+"/messages", nil, &ms), 200)
	if len(ms.Messages) != 1 || !ms.Messages[0].Mine || ms.Messages[0].AuthorName != "Anna" {
		t.Fatalf("Anna's Gesprek without a band = %+v", ms.Messages)
	}
	want(t, a.do("POST", "/api/convs/"+itoa(annaPair)+"/messages", map[string]any{"text": "nog steeds hier"}, nil), 201)
	var cnt store.Counts
	want(t, a.do("GET", "/api/convs/counts", nil, &cnt), 200)
	want(t, a.do("GET", "/api/notices", nil, nil), 200)
	if gs := gesprekken(t, a, ""); len(gs) != 1 || gs[0].ID != annaPair || gs[0].Gone {
		t.Fatalf("Anna's Gesprekken without a band = %+v", gs)
	}
	// She was let in, so her whole home stays (ownership step 4): she reacts as herself.
	var r store.Message
	want(t, a.do("POST", "/api/messages/"+itoa(ms.Messages[0].ID)+"/reactions", map[string]any{"key": "👍", "on": true}, &r), 200)
	if len(r.Reactions) != 1 || !r.Reactions[0].Mine || r.Reactions[0].Who[0] != "Anna" {
		t.Fatalf("Anna's reaction without a band = %+v", r.Reactions)
	}
	want(t, a.do("GET", "/api/me/muzikantkaart", nil, nil), 200)
	want(t, a.do("POST", "/api/convs/"+itoa(basPair)+"/messages", map[string]any{"text": "meelezen?"}, nil), 403)
	// The space stays for Vossen, with Anna's line under her name, without the band.
	var bodies string
	st.DB.QueryRow(`SELECT group_concat(body) FROM messages WHERE conversation_id = ?`, spConv).Scan(&bodies)
	if bodies != "van de wolven,van de vossen" {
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

// What a wipe keeps of the people. A member's words move to their other
// band only in a plein and a 1-on-1 (never a shared space or the band's own
// channel); a person block holds for the account even when the blocked
// membership goes, and can still be lifted; an open contact request goes
// on from the requester's other band. RSVPs and samen pairs of the wiped
// memberships go with them.
func TestBandCloseWipeKeeps(t *testing.T) {
	srv, st, _, _, later, ts := closeClock(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	vossen, _ := st.CreateWorkspace(ctx, "Vossen")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, vossen, "Carla")
	joined(t, ts, st, kraaien, "Dirk")
	want(t, joinWith(t, b, st, vossen, "Bas"), 200)
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := st.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	who := func(w int64, name string) (id, acct int64) {
		t.Helper()
		if err := st.DB.QueryRow(`SELECT id, account_id FROM members WHERE workspace_id = ? AND display_name = ?`, w, name).Scan(&id, &acct); err != nil {
			t.Fatal(name, err)
		}
		return
	}
	aid, aAcct := who(ws, "Anna")
	bid, bAcct := who(ws, "Bas")
	bVossen, _ := who(vossen, "Bas")
	_, cAcct := who(vossen, "Carla")
	did, dAcct := who(kraaien, "Dirk")

	// Bas (as Wolven) writes in a plein, a space shared with Vossen and the band channel.
	pl := exec(`INSERT INTO spaces(name, created_at) VALUES ('Plein Noord', 1)`)
	exec(`INSERT INTO pleinen(space_id, title, kind, owner_ws, created_at) VALUES (?, 'Noord', 'regio', ?, 1)`, pl, kraaien)
	plConv := exec(`INSERT INTO conversations(scope, space_id, kind, title, created_at, last_at) VALUES ('space', ?, 'channel', 'Noord', 1, 1)`, pl)
	sp := exec(`INSERT INTO spaces(name, created_by_ws, created_by, created_at) VALUES ('Wolven & Vossen', ?, ?, 1)`, ws, aid)
	exec(`INSERT INTO space_bands(space_id, workspace_id, joined_at) VALUES (?, ?, 1), (?, ?, 1)`, sp, ws, sp, vossen)
	spConv := exec(`INSERT INTO conversations(scope, space_id, kind, title, created_at, last_at) VALUES ('space', ?, 'channel', 'Algemeen', 1, 1)`, sp)
	bandConv := exec(`INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES ('band', ?, 'channel', 'Band', 1, 1)`, ws)
	msg := func(conv int64) int64 {
		return exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, author_account, author_label, body, created_at, updated_at) VALUES (?, ?, ?, ?, 'Bas', 'regel', 1, 1)`, conv, ws, bid, bAcct)
	}
	plMsg, spMsg, bandMsg := msg(plConv), msg(spConv), msg(bandConv)

	// Carla blocks Bas (seen as Wolven) and Anna; Bas and Anna asked Dirk
	// for contact, Dirk asked Bas (as Wolven).
	exec(`INSERT INTO person_blocks(account_id, blocked_member, blocked_account, name, created_at) VALUES (?, ?, ?, 'Bas · Wolven', 1), (?, ?, ?, 'Anna · Wolven', 2)`, cAcct, bid, bAcct, cAcct, aid, aAcct)
	contact := func(fm, fa, tm, ta int64) int64 {
		return exec(`INSERT INTO contact_requests(from_member, from_account, to_member, to_account, body, created_at) VALUES (?,?,?,?,'hallo',1)`, fm, fa, tm, ta)
	}
	basAsks, annaAsks, dirkAsks := contact(bid, bAcct, did, dAcct), contact(aid, aAcct, did, dAcct), contact(did, dAcct, bid, bAcct)

	// Bas (as Wolven) going to a Kraaien jam, and a samen pair with Dirk.
	ev := exec(`INSERT INTO events(workspace_id, day, part, kind, place) VALUES (?, '2026-12-20', 'avond', 'optreden', 'Hal')`, kraaien)
	exec(`INSERT INTO event_rsvps(event_id, account_id, member_id, category, status, created_at, updated_at) VALUES (?, ?, ?, 'publiek', 'going', 1, 1)`, ev, bAcct, bid)
	lo, hi, lm, hm := bAcct, dAcct, bid, did
	if lo > hi {
		lo, hi, lm, hm = hi, lo, hm, lm
	}
	exec(`INSERT INTO samen_pairs(event_id, a, a_member, b, b_member) VALUES (?, ?, ?, ?, ?)`, ev, lo, lm, hi, hm)

	a.raw("GET", "/api/band/export", nil, nil)
	want(t, a.do("POST", "/api/band/opheffen", nil, nil), 200)
	want(t, b.do("POST", "/api/b/"+slugOf(t, st, ws)+"/band/opheffen", nil, nil), 200)
	later(store.CloseWait + time.Hour)
	srv.runCloseSweep(ctx)
	if st.Closing(ctx, ws) {
		t.Fatal("not wiped")
	}

	// The plein and shared-space lines stay Bas's, without the band (they
	// do not move to his other band); the band channel's line is gone.
	for _, id := range []int64{plMsg, spMsg} {
		var wsOf sql.NullInt64
		var account int64
		if err := st.DB.QueryRow(`SELECT workspace_id, author_account FROM messages WHERE id = ?`, id).Scan(&wsOf, &account); err != nil || wsOf.Valid || account != bAcct {
			t.Fatalf("line %d: %v %v %d", id, err, wsOf, account)
		}
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM messages WHERE id = ?`, bandMsg).Scan(&n)
	if n != 0 {
		t.Fatal("the band channel's line stayed")
	}
	var vossenLines int
	st.DB.QueryRow(`SELECT count(*) FROM messages WHERE workspace_id = ?`, vossen).Scan(&vossenLines)
	if vossenLines != 0 {
		t.Fatalf("Vossen got %d lines", vossenLines)
	}

	// Both blocks hold, detached from the gone memberships.
	if !st.BlockedBy(ctx, cAcct, bAcct) || !st.BlockedBy(ctx, cAcct, aAcct) {
		t.Fatal("wiping the band lifted a block")
	}
	var priv struct {
		Blocks []store.PersonBlock
	}
	want(t, c.do("GET", "/api/me/privacy", nil, &priv), 200)
	if len(priv.Blocks) != 2 || priv.Blocks[0].Member != 0 || priv.Blocks[0].Name != "Anna · Wolven" || priv.Blocks[0].ID == 0 {
		t.Fatalf("blocks after = %+v", priv.Blocks)
	}
	want(t, c.do("DELETE", "/api/person-blocks/0?blok="+itoa(priv.Blocks[0].ID), nil, nil), 204)
	if st.BlockedBy(ctx, cAcct, aAcct) || !st.BlockedBy(ctx, cAcct, bAcct) {
		t.Fatal("lifting the detached block")
	}
	want(t, c.do("DELETE", "/api/person-blocks/0", nil, nil), 404)

	// Bas's request goes on from Vossen; Anna's and the one to Bas's Wolven go.
	var from int64
	if err := st.DB.QueryRow(`SELECT from_member FROM contact_requests WHERE id = ?`, basAsks).Scan(&from); err != nil || from != bVossen {
		t.Fatalf("Bas's request: %v from %d", err, from)
	}
	for _, id := range []int64{annaAsks, dirkAsks} {
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM contact_requests WHERE id = ?`, id).Scan(&n)
		if n != 0 {
			t.Fatalf("request %d kept", id)
		}
	}
	// RSVPs and samen pairs of the wiped membership go.
	var rsvps, pairs int
	st.DB.QueryRow(`SELECT count(*) FROM event_rsvps WHERE event_id = ?`, ev).Scan(&rsvps)
	st.DB.QueryRow(`SELECT count(*) FROM samen_pairs WHERE event_id = ?`, ev).Scan(&pairs)
	if rsvps != 0 || pairs != 0 {
		t.Fatalf("rsvps %d, pairs %d", rsvps, pairs)
	}
}

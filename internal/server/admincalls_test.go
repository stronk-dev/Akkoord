package server

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Admin calls arrive (S86): a problem report, a plan request, a held invite
// and a failed job each reach every admin's bell once, until resolved, and
// the notice opens the item itself when one waits.
func TestAdminCallsArrive(t *testing.T) {
	var srv *server
	ts, st := setupWith(t, func(s *server) { srv = s })
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	bas := joined(t, ts, st, ws, "Bas")
	trusted(t, st, noor, bas)
	srv.opsMu.Lock()
	srv.opsDisks = func(context.Context) []string { return nil }
	srv.opsMu.Unlock()
	sweep := func() { srv.opsSweep(ctx) }
	find := func(what string) (n opsNotice) {
		t.Helper()
		for _, x := range opsNotices(t, noor) {
			if x.What == what && !x.Read {
				n = x
			}
		}
		return n
	}

	// A member reports a problem: one notice that opens that report.
	var rep struct{ ID int64 }
	want(t, bas.do("POST", "/api/problems", map[string]any{"note": "De knop doet niets"}, &rep), 200)
	sweep()
	p := find("problems")
	if p.ID == 0 || p.Count != 1 || p.Alert == nil || !strings.Contains(p.Alert.Path, "view=problemen") || !strings.Contains(p.Alert.Path, "item="+strconv.FormatInt(rep.ID, 10)) {
		t.Fatalf("problem notice: %+v", p)
	}
	if p.Alert.Body == "" || strings.Contains(p.Alert.Body, "knop") {
		t.Fatalf("the notice must say a report waits, never its words: %+v", p.Alert)
	}
	// A second report: still one notice (the queue was not empty), and the
	// list opens now, not one item.
	want(t, bas.do("POST", "/api/problems", map[string]any{"note": "Nog iets"}, nil), 200)
	sweep()
	if n := unreadOps(opsNotices(t, noor), "problems"); n != 1 {
		t.Fatalf("%d problem notices after a second report", n)
	}

	// A band asks for another plan.
	if _, err := st.DB.Exec(`INSERT INTO plans(key, label, offered) VALUES ('groot', 'Groot', 1) ON CONFLICT(key) DO UPDATE SET offered=1`); err != nil {
		t.Fatal(err)
	}
	want(t, noor.do("POST", "/api/band/plan/request", map[string]any{"plan": "groot", "note": "We groeien"}, nil), 204)
	sweep()
	if pl := find("plans"); pl.Alert == nil || !strings.Contains(pl.Alert.Path, "tab=plannen") || !strings.Contains(pl.Alert.Path, "item=") {
		t.Fatalf("plan request notice: %+v", pl)
	}

	// A band on invite review makes a link: it is held, the admins hear.
	if err := st.SetInviteReview(ctx, store.CLI, ws, true); err != nil {
		t.Fatal(err)
	}
	want(t, noor.do("POST", "/api/invites", nil, nil), 200)
	sweep()
	if h := find("held"); h.Alert == nil || !strings.Contains(h.Alert.Path, "focus=admHeld") {
		t.Fatalf("held invite notice: %+v", h)
	}

	// A job fails: the admins hear; looking at the failed jobs answers it;
	// the next failure is news again.
	fail := func() {
		t.Helper()
		if _, err := st.DB.Exec(`INSERT INTO recordings(workspace_id,day,name,state,size,ext) VALUES(?,'2026-01-02','Take','draft',500,'wav')`, ws); err != nil {
			t.Fatal(err)
		}
		now := time.Now().UnixMilli()
		if _, err := st.DB.Exec(`INSERT INTO jobs(workspace_id,recording_id,kind,spec_json,state,created_at,updated_at)
			SELECT workspace_id,max(id),'peaks','{}','failed',?,? FROM recordings`, now, now+1); err != nil {
			t.Fatal(err)
		}
	}
	fail()
	sweep()
	j := find("jobs")
	if j.Alert == nil || !strings.Contains(j.Alert.Path, "jobs=failed") {
		t.Fatalf("failed job notice: %+v", j)
	}
	time.Sleep(5 * time.Millisecond)
	want(t, noor.do("GET", "/api/admin/jobs?view=failed", nil, nil), 200)
	sweep()
	if find("jobs").ID != 0 {
		t.Fatal("the failed-jobs notice stays after the admin looked")
	}
	time.Sleep(5 * time.Millisecond)
	fail()
	sweep()
	if find("jobs").ID == 0 {
		t.Fatal("a new failure after looking is not news")
	}

	// Members never see admin calls.
	if ns := opsNotices(t, bas); len(ns) != 0 {
		t.Fatalf("a member sees admin calls: %+v", ns)
	}

	// Vandaag's Beheer line: one kind waiting opens that kind, one item that item.
	if r := adminRole([]adminWait{{Key: "problems", N: 1, Item: 7}}); r.Href != "/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs&item=7" {
		t.Fatalf("one problem: %q", r.Href)
	}
	if r := adminRole([]adminWait{{Key: "held", N: 2}}); r.Href != "/beheer?tab=toelaten&view=uitnodigingen&focus=admHeld" {
		t.Fatalf("held: %q", r.Href)
	}
	if r := adminRole([]adminWait{{Key: "problems", N: 1, Item: 7}, {Key: "plans", N: 1, Item: 3}}); r.Href != "/beheer" {
		t.Fatalf("two kinds: %q", r.Href)
	}
}

// An admin answers a problem report (S86): the answer reaches the reporter's
// bell (push and mail say only that one came), opens their report in Hulp,
// and only admins may answer.
func TestProblemReply(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	bas := joined(t, ts, st, ws, "Bas")
	var rep struct{ ID int64 }
	want(t, bas.do("POST", "/api/problems", map[string]any{"note": "De knop doet niets"}, &rep), 200)
	path := "/api/admin/problems/" + strconv.FormatInt(rep.ID, 10)

	want(t, bas.do("PUT", path, map[string]any{"reply": "Hoi"}, nil), 404)
	want(t, noor.do("PUT", path, map[string]any{"reply": "   "}, nil), 400)
	want(t, noor.do("PUT", path, map[string]any{"reply": strings.Repeat("x", 501)}, nil), 400)
	var res struct{ Told bool }
	want(t, noor.do("PUT", path, map[string]any{"reply": "Opgelost in de volgende versie, dank je!", "done": true}, &res), 200)
	if !res.Told {
		t.Fatal("the reporter was not told")
	}

	var ns []struct {
		Kind    string `json:"kind"`
		Page    string `json:"page"`
		Excerpt string `json:"excerpt"`
		Read    bool   `json:"read"`
		Alert   *Alert `json:"alert"`
	}
	want(t, bas.do("GET", "/api/notices", nil, &ns), 200)
	var found bool
	for _, n := range ns {
		if n.Kind != "scene-problem" {
			continue
		}
		found = true
		if n.Page != "/hulp?melding="+strconv.FormatInt(rep.ID, 10) || !strings.Contains(n.Excerpt, "Opgelost") {
			t.Fatalf("bell: %+v", n)
		}
		if n.Alert == nil || n.Alert.Kind != "talk" || strings.Contains(n.Alert.Body, "Opgelost") || n.Alert.Path != n.Page {
			t.Fatalf("push must not carry the words: %+v", n.Alert)
		}
	}
	if !found {
		t.Fatalf("no answer in the reporter's bell: %+v", ns)
	}

	// The reporter reads it again in Hulp; the report is handled.
	var mine []store.MyProblem
	want(t, bas.do("GET", "/api/problems", nil, &mine), 200)
	if len(mine) != 1 || mine[0].Reply != "Opgelost in de volgende versie, dank je!" || mine[0].Done == 0 {
		t.Fatalf("own reports: %+v", mine)
	}
	// Someone else sees none of it.
	var theirs []store.MyProblem
	want(t, noor.do("GET", "/api/problems", nil, &theirs), 200)
	if len(theirs) != 0 {
		t.Fatalf("another person's reports: %+v", theirs)
	}
	var adm []store.Problem
	want(t, noor.do("GET", "/api/admin/problems", nil, &adm), 200)
	if len(adm) != 1 || adm[0].Reply == "" || adm[0].ReplyBy != "Noor" || !adm[0].Reporter || adm[0].Done == 0 {
		t.Fatalf("admin list: %+v", adm)
	}
	// The audit log says an answer went, never its words.
	log, _ := st.AdminLog(ctx, 5)
	if len(log) == 0 || log[0].Action != "problem_reply_done" || strings.Contains(log[0].Target+log[0].Detail, "Opgelost") {
		t.Fatalf("log: %+v", log)
	}
}

// Lid aanwijzen (S86): a band whose only lid deleted their account gets a
// lid from its remaining members through Beheer, with a fresh sign-in and
// an audit line; refused while the band has a lid.
func TestAppointLid(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	lies := joined(t, ts, st, ws, "Lies")
	bram := joined(t, ts, st, ws, "Bram")
	other, _ := st.CreateWorkspace(ctx, "Kraaien")
	anna := joined(t, ts, st, other, "Anna")
	makeAdmin(t, st, anna)
	bramID := meIn(t, bram, "").ID
	if _, err := st.DB.Exec(`UPDATE members SET tier='invaller' WHERE id=?`, bramID); err != nil {
		t.Fatal(err)
	}
	path := "/api/admin/bands/" + strconv.FormatInt(ws, 10) + "/lid"

	// While Lies is lid, the band runs itself.
	want(t, anna.do("POST", path, map[string]any{"member": bramID}, nil), 409)

	// Lies leaves Akkoord; the band goes read-only with the orphan note.
	want(t, lies.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	var detail struct {
		NoLid bool `json:"no_lid"`
	}
	want(t, anna.do("GET", "/api/admin/bands/"+strconv.FormatInt(ws, 10), nil, &detail), 200)
	if !detail.NoLid {
		t.Fatal("Beheer does not see that the band has no lid")
	}

	// Members and a stale session may not.
	want(t, bram.do("POST", path, map[string]any{"member": bramID}, nil), 404)
	staleAll(t, st)
	want(t, anna.do("POST", path, map[string]any{"member": bramID}, nil), 403)
	st.DB.Exec(`UPDATE sessions SET auth_at = auth_at + 3600`)

	var res struct{ Reopened bool }
	want(t, anna.do("POST", path, map[string]any{"member": bramID}, &res), 200)
	if !res.Reopened {
		t.Fatal("the band did not open again")
	}
	if tier, _ := st.TierOf(ctx, bramID); tier != store.TierLid {
		t.Fatalf("Bram is %q", tier)
	}
	b, _ := st.AdminBandByID(ctx, ws)
	if b.Status.State != store.BandActive {
		t.Fatalf("band state %+v", b.Status)
	}
	log, _ := st.AdminLog(ctx, 5)
	if len(log) == 0 || log[0].Action != "band_lid_appointed" || !strings.Contains(log[0].Target, "Wolven") || !strings.Contains(log[0].Detail, "Bram") || log[0].Actor != "Anna" {
		t.Fatalf("log: %+v", log)
	}
	// Bram is told in his bell (band leader's decision, 23 Dec 2026): a fixed
	// line that he is lid of the band now, leading to Band.
	var ns []struct {
		Kind  string `json:"kind"`
		Home  string `json:"home"`
		Read  bool   `json:"read"`
		Alert *Alert `json:"alert"`
	}
	want(t, bram.do("GET", "/api/notices", nil, &ns), 200)
	var told int
	for _, n := range ns {
		if n.Kind != "lid" {
			continue
		}
		told++
		if n.Read || n.Home != "Wolven" || n.Alert == nil || n.Alert.Kind != "requests" || n.Alert.Body != "Je bent nu lid van Wolven" || !strings.HasSuffix(n.Alert.Path, "/band") {
			t.Fatalf("lid notice: %+v alert %+v", n, n.Alert)
		}
	}
	if told != 1 {
		t.Fatalf("%d lid notices in Bram's bell: %+v", told, ns)
	}
	if en := noticeEN.alertOf(store.BandNotice{Notice: store.Notice{Kind: "lid"}, Home: "Wolven"}); en == nil || en.Body != "You are now a member of Wolven" {
		t.Fatalf("English line: %+v", en)
	}
	// Now the band has a lid again: no second appointment.
	want(t, anna.do("POST", path, map[string]any{"member": bramID}, nil), 409)
}

// The update helper's field starts with the tag the version check found,
// and the update decision moves with Overdragen (S86).
func TestUpdateFoundAndHandOver(t *testing.T) {
	var srv *server
	ts, st := setupWith(t, WithFakeVersionCheck("v2027.01.15,v2026.12.20"), func(s *server) { srv = s })
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	noorAcct := makeAdmin(t, st, noor)
	bas := joined(t, ts, st, ws, "Bas")
	basAcct := makeAdmin(t, st, bas)
	if err := st.SetVersionCheck(ctx, store.CLI, true); err != nil {
		t.Fatal(err)
	}
	srv.checkVersion(ctx)
	var u struct {
		Found      string `json:"found"`
		Designated bool   `json:"designated"`
	}
	want(t, noor.do("GET", "/api/admin/update", nil, &u), 200)
	if u.Found != "v2027.01.15" {
		t.Fatalf("found = %q", u.Found)
	}

	if _, err := st.Update(ctx, store.Actor{}, store.UpdateCommand{UpdateRequest: store.UpdateRequest{Action: "designate"}, Account: noorAcct}); err != nil {
		t.Fatal(err)
	}
	want(t, noor.do("POST", "/api/admin/handover", map[string]int64{"to": basAcct}, nil), 204)
	want(t, bas.do("GET", "/api/admin/update", nil, &u), 200)
	if !u.Designated {
		t.Fatal("the designation stayed behind at the hand-over")
	}
}

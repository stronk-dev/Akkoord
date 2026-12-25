package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestCrewJourney(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Home")
	other, _ := st.CreateWorkspace(ctx, "Away")
	host := joined(t, ts, st, ws, "Anna")
	guest := joined(t, ts, st, other, "Guest")
	fan := joined(t, ts, st, ws, "Fan")
	sub := joined(t, ts, st, ws, "Sub")
	setTierDB(t, st, fan, store.TierAanhang)
	setTierDB(t, st, sub, store.TierInvaller)
	var song struct{ ID int64 }
	want(t, host.do("POST", "/api/songs", map[string]string{"body": "Title: Licht\n\n[Couplet]\nG\nprivate lyric\n"}, &song), 201)
	var sl store.Setlist
	want(t, host.do("POST", "/api/setlists", map[string]any{"name": "Stage", "items": []map[string]any{{"song": song.ID, "note": "private cue"}}}, &sl), 201)
	var ev store.Event
	want(t, host.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(2), "part": "avond", "place": "Hall", "kind": "optreden", "setlist": sl.ID, "state": "bevestigd", "note": "private note", "details": map[string]string{"doors": "19:30", "phone": "private phone", "contact": "private contact", "notes": "private notes", "address": "Grote Markt 1", "parking": "Achter de zaal"}}, &ev), 201)
	const path = "/api/crew"
	board := path + "?event=" + itoa(ev.ID)
	want(t, newClient(t, ts.URL).do("GET", board, nil, nil), 401)
	want(t, guest.do("GET", board, nil, nil), 404)
	create := crewRequest{Event: ev.ID, Action: "create", Role: "sound", Rev: ev.Rev, Brief: "Stage left", Contact: "Eva"}
	for _, c := range []*client{fan, sub, guest} {
		want(t, c.do("POST", path, create, nil), 404)
	}
	create.Media = []int64{999}
	want(t, host.do("POST", path, create, nil), 400)
	create.Media = nil
	want(t, host.do("POST", path, create, nil), 200)
	read := func(c *client, url string) crewJob {
		t.Helper()
		var b crewBoard
		want(t, c.do("GET", url, nil, &b), 200)
		if len(b.Jobs) != 1 {
			t.Fatalf("jobs %+v", b)
		}
		return b.Jobs[0]
	}
	job := read(host, board)
	req := func(c *client, action string, p int64, code int) string {
		t.Helper()
		var res struct{ Token string }
		want(t, c.do("POST", path, crewRequest{ID: job.ID, Action: action, Person: p, Rev: job.Rev}, &res), code)
		return res.Token
	}
	token := req(host, "invite", 0, 200)
	var b crewBoard
	preview := func(c *client, code int) {
		t.Helper()
		b = crewBoard{}
		want(t, c.do("POST", path+"/preview", map[string]string{"token": token}, &b), code)
	}
	preview(guest, 200)
	if b.Host || len(b.Jobs) != 1 || b.Jobs[0].Contact != "" || b.Jobs[0].Brief != "" || b.Jobs[0].Invite || b.Jobs[0].Times != nil || b.Jobs[0].Address != "" {
		t.Fatalf("preview %+v", b)
	}
	job = b.Jobs[0]
	req(guest, "apply", 0, 404)
	apply := crewRequest{Action: "apply", Token: token, ID: job.ID, Rev: job.Rev}
	want(t, guest.do("POST", path, apply, nil), 200)
	preview(sub, 404)
	want(t, sub.do("POST", path, apply, nil), 404)
	req(host, "cancel", 0, 409)
	if len(notices(t, host, "crew")) != 1 {
		t.Fatal("host needs a notice")
	}
	job = read(guest, path)
	if job.Mine != "pending" || job.Brief != "" || job.Times != nil || job.Address != "" || len(job.People) != 0 {
		t.Fatal(job)
	}
	req(fan, "apply", 0, 200)
	job = read(host, board)
	if len(job.People) != 2 || !job.People[0].Outside || job.People[1].Outside {
		t.Fatal(job)
	}
	outside, reserve := job.People[0].ID, job.People[1].ID
	req(sub, "accept", outside, 404)
	checkOverview := func(confirmed bool) {
		t.Helper()
		var start startOut
		want(t, guest.do("GET", "/api/me/start", nil, &start), 200)
		count := 0
		for _, x := range start.Todo {
			if x.Kind == "crew" {
				count++
				if x.Href != "/ik?crew="+itoa(job.ID) || x.Details == nil || x.Details.Kind != "sound" || x.Details.Day != ev.Day {
					t.Fatalf("crew destination %+v", x)
				}
			}
		}
		var ov ovOut
		want(t, guest.do("GET", "/api/me/overzicht", nil, &ov), 200)
		if (count == 1) != confirmed || count > 1 || ov.CrewCount != count {
			t.Fatalf("confirmed %v, tasks %d, overview %d", confirmed, count, ov.CrewCount)
		}
	}
	checkOverview(false)
	req(host, "accept", outside, 200)
	checkOverview(true)
	req(host, "accept", reserve, 409)
	job = read(guest, path)
	data, _ := json.Marshal(job)
	if job.Mine != "confirmed" || job.Contact != "Eva" || job.Brief != "Stage left" || job.Times == nil || job.Times.Doors != "19:30" || job.Address != "Grote Markt 1" || job.Parking != "Achter de zaal" || strings.Join(job.Titles, ",") != "Licht" || strings.Contains(string(data), "private") || len(job.People) != 0 {
		t.Fatalf("guest %s", data)
	}
	if len(notices(t, guest, "crew")) != 1 || tierOf(t, fan) != "aanhang" {
		t.Fatal("lost notice or tier")
	}
	if j := read(fan, board); j.Mine != "pending" || !j.Filled || j.Contact != "" || j.People != nil {
		t.Fatal(j)
	}
	// Moving the actual booking retains both the outside helper and the
	// pending reserve with the same permissions and a new job revision.
	rev := job.Rev
	for _, start := range []string{"18:30", "19:45"} {
		want(t, host.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"rev": ev.Rev, "day": dayAhead(4), "part": "avond", "place": "New hall", "start": start, "kind": "optreden", "setlist": sl.ID, "note": "private note"}, &ev), 200)
	}
	job = read(guest, path)
	if job.Rev <= rev || job.Mine != "confirmed" || job.Contact != "Eva" || job.Start != "19:45" || job.Day != dayAhead(4) {
		t.Fatal(job)
	}
	for _, helper := range []*client{fan, guest} {
		var ns []store.Notice
		want(t, helper.do("GET", "/api/notices", nil, &ns), 200)
		found := 0
		for _, n := range ns {
			if n.Kind == "crew" && strings.HasPrefix(n.What, "moved:") {
				found++
				if n.Day != dayAhead(4) || n.CrewStart != "19:45" || n.Event != 0 || n.CrewPart != "avond" {
					t.Fatal(n)
				}
			}
		}
		if found != 1 {
			t.Fatal(ns)
		}
	}
	if j := read(fan, board); j.Mine != "pending" || j.Contact != "" {
		t.Fatal(j)
	}
	job = read(host, board)
	req(host, "accept", reserve, 200)
	checkOverview(false)
	var empty crewBoard
	want(t, guest.do("GET", path, nil, &empty), 200)
	if len(empty.Jobs) != 0 || len(notices(t, guest, "crew")) != 1 {
		t.Fatal("replacement must leave only generic ended notice")
	}
	job = read(fan, path)
	if job.Mine != "confirmed" || job.Contact != "Eva" {
		t.Fatal(job)
	}
	req(fan, "withdraw", 0, 200)
	job = read(host, board)
	if job.Filled || len(job.People) != 0 {
		t.Fatal(job)
	}
	req(sub, "apply", 0, 200)
	job = read(host, board)
	req(host, "decline", job.People[0].ID, 200)
	job = read(sub, path)
	if job.Mine != "declined" || job.Contact != "" {
		t.Fatal(job)
	}
	req(sub, "apply", 0, 409)
	req(host, "cancel", 0, 200)
	if len(notices(t, sub, "crew")) != 0 {
		t.Fatal("stale notice")
	}
}

func TestCrewExpiryAndMembership(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Home")
	other, _ := st.CreateWorkspace(ctx, "Elsewhere")
	a, b := joined(t, ts, st, ws, "Host"), joined(t, ts, st, ws, "Volunteer")
	mid := memberID(t, b)
	want(t, joinWith(t, b, st, other, "B"), 200)
	day := dayAhead(2)
	ev := mkEvent(t, a, day, "avond", "optreden")
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO crew_jobs(workspace_id,event_id,role,contact) VALUES(?,?,'merch','secret')`, ws, ev.ID)
	add := func() {
		exec(`INSERT INTO crew_helpers(job_id,member_id,account_id,state) SELECT j.id,m.id,m.account_id,'confirmed' FROM members m,crew_jobs j WHERE m.id=?`, mid)
	}
	count := func(wantN int) {
		t.Helper()
		var board crewBoard
		want(t, b.do("GET", "/api/crew", nil, &board), 200)
		if len(board.Jobs) != wantN {
			t.Fatal(board)
		}
	}
	add()
	count(1)
	// An old "jonger dan 16" mark (before U12) keeps the helper.
	exec(`UPDATE members SET minor=1 WHERE workspace_id=? AND account_id=(SELECT account_id FROM members WHERE id=?)`, other, mid)
	count(1)
	exec(`UPDATE members SET tier='wacht' WHERE id=?`, mid)
	exec(`UPDATE members SET tier='lid' WHERE id=?`, mid)
	count(0)
	add()
	exec(`UPDATE events SET place='New hall' WHERE id=?`, ev.ID)
	exec(`UPDATE events SET place='' WHERE id=?`, ev.ID)
	count(1)
	exec(`UPDATE events SET day=? WHERE id=?`, time.Now().AddDate(0, 0, -2).Format(time.DateOnly), ev.ID)
	count(0)
	exec(`INSERT INTO crew_jobs(workspace_id,event_id,role,contact) VALUES(?,?,'merch','expired')`, ws, ev.ID)
	add()
	count(0)
	want(t, a.do("GET", "/api/crew?event="+itoa(ev.ID), nil, nil), 404)
	// Moving an expired or cancelled assignment back into the future must
	// never revive a previously granted handover.
	exec(`UPDATE events SET day=? WHERE id=?`, day, ev.ID)
	count(0)
	exec(`INSERT INTO crew_jobs(workspace_id,event_id,role,contact) VALUES(?,?,'merch','active')`, ws, ev.ID)
	add()
	count(1)
	exec(`UPDATE events SET state='geschrapt' WHERE id=?`, ev.ID)
	exec(`UPDATE events SET state='bevestigd' WHERE id=?`, ev.ID)
	count(0)
	if got := time.Unix(store.CrewExpiry("2027-03-27"), 0).Format("2006-01-02 15:04"); got != "2027-03-28 12:00" {
		t.Fatal(got)
	}
}

func TestCrewInvitationRotationAndBlocks(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	home, _ := st.CreateWorkspace(ctx, "Thuis")
	away, _ := st.CreateWorkspace(ctx, "Gast")
	a, b := joined(t, ts, st, home, "Sam"), joined(t, ts, st, away, "Roos")
	ev := mkEvent(t, a, dayAhead(5), "middag", "optreden")
	const path = "/api/crew"
	want(t, a.do("POST", path, crewRequest{Action: "create", Role: "photo", Rev: ev.Rev, Event: ev.ID}, nil), 200)
	action := func(kind string) string {
		t.Helper()
		var board crewBoard
		want(t, a.do("GET", path+"?event="+itoa(ev.ID), nil, &board), 200)
		job := board.Jobs[0]
		var res struct{ Token string }
		want(t, a.do("POST", path, crewRequest{Action: kind, ID: job.ID, Rev: job.Rev}, &res), 200)
		return res.Token
	}
	preview := func(token string, status int) crewBoard {
		t.Helper()
		var board crewBoard
		want(t, b.do("POST", path+"/preview", map[string]string{"token": token}, &board), status)
		return board
	}
	old := action("invite")
	preview(old, 200)
	next := action("invite")
	preview(old, 404)
	preview(next, 200)
	action("revoke")
	preview(next, 404)
	fresh := action("invite")
	job := preview(fresh, 200).Jobs[0]
	want(t, b.do("POST", path, crewRequest{Action: "apply", Token: fresh, Rev: job.Rev, ID: job.ID}, nil), 200)
	link := action("invite")
	if _, err := st.DB.Exec(`INSERT INTO band_blocks(workspace_id,blocked_ws,created_at) VALUES(?,?,unixepoch())`, home, away); err != nil {
		t.Fatal(err)
	}
	preview(link, 404)
	if _, err := st.DB.Exec(`DELETE FROM band_blocks`); err != nil {
		t.Fatal(err)
	}
	var board crewBoard
	want(t, b.do("GET", path, nil, &board), 200)
	if len(board.Jobs) != 0 {
		t.Fatal("unblocking restored the old application")
	}
	preview(link, 200)
	if _, err := st.DB.Exec(`UPDATE events SET state='geschrapt' WHERE id=?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE events SET state='bevestigd' WHERE id=?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	preview(link, 404)
}

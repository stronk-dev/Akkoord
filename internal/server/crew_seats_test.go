package server

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

const mySeats = "/api/me/crew"
const bandSeats = "/api/crew/seats"

func readSeats(t *testing.T, c *client) personalCrew {
	t.Helper()
	var b personalCrew
	want(t, c.do("GET", mySeats, nil, &b), 200)
	if b.Seats == nil || b.Gigs == nil || b.Jobs == nil {
		t.Fatalf("incomplete account response: %+v", b)
	}
	return b
}

func currentSeat(t *testing.T, c *client, id int64) crewSeat {
	t.Helper()
	var b struct{ Seats []crewSeat }
	want(t, c.do("GET", bandSeats, nil, &b), 200)
	for _, s := range b.Seats {
		if s.ID == id {
			return s
		}
	}
	t.Fatalf("missing seat %d in %+v", id, b)
	return crewSeat{}
}

func activateSeat(t *testing.T, host, helper *client, role string) crewSeat {
	t.Helper()
	var link struct {
		Token string
		Seat  crewSeat
	}
	want(t, host.do("POST", bandSeats, crewRequest{Action: "invite", Role: role}, &link), 200)
	var preview map[string]string
	request := crewRequest{Action: "preview", Token: link.Token}
	want(t, helper.do("POST", mySeats, request, &preview), 200)
	if len(preview) != 2 || preview["role"] != role || preview["band"] == "" || preview["band"] != link.Seat.Band {
		t.Fatal(preview, link.Seat)
	}
	request.Action, request.Name = "join", "Sound desk"
	want(t, helper.do("POST", mySeats, request, nil), 200)
	for _, g := range readSeats(t, helper).Gigs {
		if g.Seat == link.Seat.ID {
			t.Fatalf("pending seat disclosed gig %+v", g)
		}
	}
	s := currentSeat(t, host, link.Seat.ID)
	if s.State != "pending" || s.Name != "Sound desk" || len(notices(t, host, "crew")) == 0 {
		t.Fatal(s)
	}
	want(t, host.do("POST", bandSeats, crewRequest{Action: "accept", ID: s.ID, Rev: link.Seat.Rev}, nil), 409)
	want(t, host.do("POST", bandSeats, crewRequest{Action: "accept", ID: s.ID, Rev: s.Rev}, nil), 200)
	return currentSeat(t, host, s.ID)
}

func seatGig(t *testing.T, host *client, day int) store.Event {
	t.Helper()
	var ev store.Event
	want(t, host.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(day), "part": "avond", "place": "Hall", "kind": "optreden", "state": "bevestigd", "note": "private note", "details": map[string]string{"doors": "19:30", "phone": "private phone", "address": "Kade 4"}}, &ev), 201)
	return ev
}

func seatBoard(t *testing.T, host *client, id int64) crewBoard {
	t.Helper()
	var b crewBoard
	want(t, host.do("GET", "/api/crew?event="+itoa(id), nil, &b), 200)
	return b
}

func TestCrewSeatThreeBands(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	var hosts []*client
	var second *client
	var gigs []store.Event
	for _, band := range []string{"North", "Quay", "Crosswind"} {
		ws, _ := st.CreateWorkspace(ctx, band)
		h := joined(t, ts, st, ws, "Planner")
		if len(hosts) == 0 {
			second = joined(t, ts, st, ws, "Other planner")
		}
		hosts = append(hosts, h)
		gigs = append(gigs, seatGig(t, h, 2))
	}
	other, _ := st.CreateWorkspace(ctx, "Elsewhere")
	helper := joined(t, ts, st, other, "Desk")
	stranger := joined(t, ts, st, other, "Other")
	account := accountOf(t, helper)
	neverLetIn(t, st, helper)
	endMembership(t, st, helper)
	if len(readSeats(t, helper).Seats) != 0 {
		t.Fatal("unexpected initial seat")
	}
	host, ev := hosts[0], gigs[0]
	var song struct{ ID int64 }
	want(t, host.do("POST", "/api/songs", map[string]string{"body": "Title: Harbour\n\n[Couplet]\nG\nprivate lyric\n"}, &song), 201)
	var sl store.Setlist
	want(t, host.do("POST", "/api/setlists", map[string]any{"name": "Stage", "items": []map[string]any{{"song": song.ID, "note": "private cue"}}}, &sl), 201)
	want(t, host.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"rev": ev.Rev, "day": ev.Day, "part": "avond", "place": "Hall", "kind": "optreden", "setlist": sl.ID, "note": "private note", "details": map[string]string{"doors": "19:30", "phone": "private phone", "address": "Kade 4"}}, &ev), 200)
	for i, input := range []map[string]any{{"kind": "repetitie", "state": "bevestigd"}, {"kind": "optreden", "state": "optie"}} {
		input["day"], input["part"] = dayAhead(i+6), "avond"
		want(t, host.do("POST", "/api/planner/events", input, nil), 201)
	}
	var player store.Member
	want(t, host.do("GET", "/api/me", nil, &player), 200)
	if err := st.SetBandLineup(ctx, player.Workspace.ID, []store.LineupSlot{{Member: player.ID, Role: "zang"}, {Member: player.ID, Role: "bas"}}); err != nil {
		t.Fatal(err)
	}
	want(t, host.do("PUT", "/api/stageplot", map[string]any{"body": plotBody{
		Auto: true, Note: "privateCrewField stage",
		Items:  []plotItem{{K: "zang", L: "privateCrewField label", X: 50, Y: 40}, {K: "persoon", M: player.ID, Anchor: player.ID, X: 34, Y: 56, Monitor: "privateCrewField monitor"}},
		Inputs: []plotInput{{Ch: 1, Src: "Kick", Mic: "Beta 52", Who: "privateCrewField name", Note: "privateCrewField note"}, {Ch: 2, Src: "privateCrewField source", Mic: "privateCrewField mic", Stand: "privateCrewField stand"}},
	}}, nil), 200)
	var seats []crewSeat
	for _, h := range hosts {
		seats = append(seats, activateSeat(t, h, helper, "sound"))
	}
	s := seats[0]
	// Eligibility for equipment is the explicit release OR an independent
	// confirmed sound task. A withdrawn release URL must itself stay dead.
	technical := func(wantAccess bool) {
		t.Helper()
		r := httptest.NewRequest("GET", "/", nil)
		r = r.WithContext(context.WithValue(ctx, ctxKey{}, store.Member{Account: account}))
		r.SetPathValue("id", itoa(s.ID))
		r.SetPathValue("event", itoa(ev.ID))
		_, _, ok := (&server{st: st}).seatTechnical(httptest.NewRecorder(), r, true)
		if ok != wantAccess {
			t.Fatalf("technical access = %v, want %v", ok, wantAccess)
		}
	}
	technical(false)
	a := readSeats(t, helper)
	if len(a.Seats) != 3 || len(a.Gigs) != 3 || len(a.Jobs) != 0 || a.Gigs[0].Plot || a.Gigs[0].Shared || len(notices(t, helper, "crew")) != 3 {
		t.Fatalf("bad initial account view: %+v", a)
	}
	for _, path := range []string{"/api/songs", "/api/members", "/api/crew", "/api/recordings", "/api/setlists", "/api/planner/events/" + itoa(ev.ID), bandSeats} {
		want(t, helper.do("GET", path, nil, nil), 403)
	}
	plot := mySeats + "/seats/" + itoa(s.ID) + "/events/" + itoa(ev.ID) + "/plot"
	gear := strings.TrimSuffix(plot, "/plot") + "/gear"
	want(t, helper.do("GET", gear, nil, nil), 404)
	want(t, helper.do("GET", plot, nil, nil), 404)
	change := crewRequest{Action: "share", Event: ev.ID, Rev: ev.Rev, Seat: s.ID, SeatRev: s.Rev}
	want(t, hosts[1].do("POST", "/api/crew", change, nil), 404)
	want(t, host.do("POST", "/api/crew", change, nil), 200)
	want(t, host.do("POST", "/api/crew", change, nil), 409)
	technical(true)
	a = readSeats(t, helper)
	if !a.Gigs[0].Plot || !a.Gigs[0].Shared || a.Gigs[1].Shared || !seatBoard(t, host, ev.ID).Seats[0].Shared {
		t.Fatal(a)
	}
	path := "/api/planner/events/" + itoa(ev.ID) + "/needs"
	want(t, host.do("PUT", path, map[string]any{"rev": 0, "op": map[string]any{"op": "extra", "item": map[string]any{"k": "overig", "l": "private name", "n": 2}}}, nil), 200)
	code, data, headers := helper.raw("GET", gear, nil, nil)
	if code != 200 || !strings.Contains(string(data), `"label":"overig"`) || strings.Contains(string(data), "private") || !strings.Contains(headers.Get("Cache-Control"), "no-store") {
		t.Fatalf("gear %d: %s", code, data)
	}
	want(t, stranger.do("GET", gear, nil, nil), 404)
	code, data, headers = helper.raw("GET", plot, nil, nil)
	if code != 200 || !strings.Contains(string(data), "Beta 52") || strings.Contains(string(data), "private phone") || strings.Contains(string(data), "Harbour") || !strings.Contains(headers.Get("Cache-Control"), "no-store") {
		t.Fatalf("plot %d: %s", code, data)
	}
	if strings.Contains(string(data), "Planner") || strings.Contains(string(data), "privateCrewField") || !strings.Contains(string(data), "Positie 1") || !strings.Contains(string(data), "left:34.00%") || !strings.Contains(string(data), "SM58") {
		t.Fatalf("seat-only technical projection: %s", data)
	}
	want(t, stranger.do("GET", plot, nil, nil), 404)
	want(t, helper.do("GET", mySeats+"/seats/"+itoa(seats[1].ID)+"/events/"+itoa(ev.ID)+"/plot", nil, nil), 404)
	want(t, newClient(t, ts.URL).do("GET", plot, nil, nil), 401)
	change.Action, change.SeatRev = "unshare", currentSeat(t, host, s.ID).Rev
	want(t, host.do("POST", "/api/crew", change, nil), 200)
	want(t, helper.do("GET", plot, nil, nil), 404)
	want(t, helper.do("GET", gear, nil, nil), 404)
	change.Action, change.SeatRev = "share", currentSeat(t, host, s.ID).Rev
	want(t, host.do("POST", "/api/crew", change, nil), 200)

	night := store.Night{Day: ev.Day, Part: ev.Part, Event: ev.ID}.Key()
	video := upload(t, host, night, "intro", movFile(), map[string]any{"name": "intro.mp4"})
	want(t, host.do("POST", "/api/media/share", map[string]any{"ids": []int64{video.ID}}, nil), 200)
	create := crewRequest{Action: "create", Role: "sound", Rev: ev.Rev, Event: ev.ID, Brief: "Stage left", Contact: "Eva", Media: []int64{video.ID}}
	want(t, host.do("POST", "/api/crew", create, nil), 200)
	job := seatBoard(t, host, ev.ID).Jobs[0]
	ask := crewRequest{Action: "ask", Rev: job.Rev, ID: job.ID, Seat: seats[1].ID}
	want(t, host.do("POST", "/api/crew", ask, nil), 404)
	ask.Seat = s.ID
	want(t, host.do("POST", "/api/crew", ask, nil), 200)
	job = readSeats(t, helper).Jobs[0]
	clip := mySeats + "/" + itoa(job.ID) + "/media/" + itoa(video.ID)
	assignment := mySeats + "/" + itoa(job.ID) + "/plot"
	want(t, helper.do("GET", assignment, nil, nil), 404)
	want(t, helper.do("GET", clip, nil, nil), 404)
	if job.Mine != "asked" || len(job.Titles) != 0 || job.Seat != s.ID || job.Event != ev.ID || job.Brief != "" || len(job.Media) != 0 || job.Contact != "" || job.Times != nil {
		t.Fatalf("asked: %+v", job)
	}
	accept := crewRequest{Action: "accept", ID: job.ID, Rev: job.Rev, Person: seatBoard(t, host, ev.ID).Jobs[0].People[0].ID}
	want(t, host.do("POST", "/api/crew", accept, nil), 409)
	apply := crewRequest{Action: "apply", Rev: job.Rev, ID: job.ID, Seat: s.ID}
	want(t, stranger.do("POST", mySeats, apply, nil), 404)
	want(t, helper.do("POST", mySeats, apply, nil), 200)
	job = readSeats(t, helper).Jobs[0]
	if job.Mine != "pending" || len(job.Titles) != 0 || job.Contact != "" || job.Plot || len(job.People) != 0 {
		t.Fatal(job)
	}
	accept.Rev = job.Rev
	want(t, host.do("POST", "/api/crew", accept, nil), 200)
	job = readSeats(t, helper).Jobs[0]
	doc, _ := json.Marshal(job)
	if job.Mine != "confirmed" || strings.Join(job.Titles, ",") != "Harbour" || job.Contact != "Eva" || job.Times == nil || job.Times.Doors != "19:30" || job.Address != "Kade 4" || !job.Plot || len(job.Media) != 1 || strings.Contains(string(doc), "private") {
		t.Fatalf("confirmed: %s", doc)
	}
	code, data, _ = helper.raw("GET", assignment, nil, nil)
	if code != 200 || !strings.Contains(string(data), "Planner") || !strings.Contains(string(data), "privateCrewField monitor") || !strings.Contains(string(data), "privateCrewField stage") {
		t.Fatal("confirmed task lost its annotated technical plan")
	}
	want(t, stranger.do("GET", assignment, nil, nil), 404)
	rng := map[string]string{"Range": "bytes=4-7"}
	code, data, headers = helper.raw("GET", clip, nil, rng)
	if code != 206 || string(data) != "ftyp" || !strings.Contains(headers.Get("Cache-Control"), "no-store") {
		t.Fatalf("range %d: %q", code, data)
	}
	code, _, _ = stranger.raw("GET", clip, nil, rng)
	want(t, code, 404)
	var ov ovOut
	want(t, helper.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.CrewCount != 1 {
		t.Fatalf("expected one assignment, got %d", ov.CrewCount)
	}
	for _, start := range []string{"17:00", "19:45"} {
		want(t, host.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"rev": ev.Rev, "day": dayAhead(4), "part": "avond", "place": "New hall", "start": start, "kind": "optreden"}, &ev), 200)
	}
	want(t, helper.do("GET", plot, nil, nil), 404)
	want(t, helper.do("GET", assignment, nil, nil), 200)
	technical(true)
	var ns []store.Notice
	want(t, helper.do("GET", "/api/notices", nil, &ns), 200)
	moved := 0
	for _, n := range ns {
		if n.Kind == "crew" && n.What == "moved:"+itoa(job.ID) {
			moved++
			if n.Day != ev.Day || n.CrewStart != "19:45" || n.Event != 0 {
				t.Fatal(n)
			}
		}
	}
	if moved != 1 {
		t.Fatalf("expected one schedule notice: %+v", ns)
	}
	host = second
	remove := crewRequest{Action: "remove", ID: s.ID, Rev: s.Rev}
	want(t, host.do("POST", bandSeats, remove, nil), 409)
	preview := currentSeat(t, host, s.ID)
	if len(preview.Jobs) != 1 || preview.Jobs[0] != job.ID {
		t.Fatal(preview)
	}
	remove.Rev = preview.Rev
	want(t, host.do("POST", bandSeats, remove, nil), 200)
	technical(false)
	want(t, helper.do("GET", assignment, nil, nil), 404)
	code, _, _ = helper.raw("GET", clip, nil, rng)
	want(t, code, 404)
	a = readSeats(t, helper)
	if len(a.Seats) != 2 || len(a.Gigs) != 2 || len(a.Jobs) != 0 || len(notices(t, helper, "crew")) != 2 || seatBoard(t, host, ev.ID).Jobs[0].Filled {
		t.Fatal(a)
	}
	fresh := activateSeat(t, host, helper, "sound")
	if fresh.ID == s.ID || len(readSeats(t, helper).Jobs) != 0 {
		t.Fatal(fresh)
	}
	want(t, helper.do("GET", assignment, nil, nil), 404)
	want(t, helper.do("POST", mySeats, crewRequest{Action: "leave", ID: fresh.ID, Rev: fresh.Rev}, nil), 200)
}

// Two planners acting on the same board may never both confirm. A seat
// and an ordinary membership also cannot claim the same job twice.
func TestCrewSeatConcurrentAssignments(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "North")
	host := joined(t, ts, st, ws, "Planner")
	second := joined(t, ts, st, ws, "Second planner")
	ev := seatGig(t, host, 3)
	members := []*client{joined(t, ts, st, ws, "First"), joined(t, ts, st, ws, "Second")}
	setTierDB(t, st, members[0], store.TierAanhang)
	want(t, members[0].do("GET", bandSeats, nil, nil), 403)
	if len(readSeats(t, members[0]).Gigs) != 0 {
		t.Fatal("fan has no crew seat")
	}
	want(t, host.do("POST", "/api/crew", crewRequest{Action: "create", Role: "merch", Event: ev.ID, Rev: ev.Rev, Contact: "Chosen contact"}, nil), 200)
	var seats []crewSeat
	for i, c := range members {
		seat := activateSeat(t, host, c, "merch")
		seats = append(seats, seat)
		j := seatBoard(t, host, ev.ID).Jobs[0]
		want(t, host.do("POST", "/api/crew", crewRequest{Action: "ask", Rev: j.Rev, ID: j.ID, Seat: seat.ID}, nil), 200)
		j = readSeats(t, c).Jobs[0]
		want(t, c.do("POST", "/api/crew", crewRequest{Action: "apply", Rev: j.Rev, ID: j.ID}, nil), 409)
		want(t, c.do("POST", mySeats, crewRequest{Action: "apply", Rev: j.Rev, ID: j.ID, Seat: seat.ID}, nil), 200)
		var oneOff crewBoard
		want(t, c.do("GET", "/api/crew", nil, &oneOff), 200)
		if len(oneOff.Jobs) != 0 {
			t.Fatalf("seat %d returned as a member task", i)
		}
	}
	want(t, second.do("POST", "/api/crew", crewRequest{Action: "share", Event: ev.ID, Rev: ev.Rev, Seat: seats[1].ID, SeatRev: currentSeat(t, second, seats[1].ID).Rev}, nil), 404)
	j := seatBoard(t, host, ev.ID).Jobs[0]
	if len(j.People) != 2 || j.Filled || j.People[0].Seat != seats[0].ID || j.People[1].Seat != seats[1].ID {
		t.Fatal(j)
	}
	done := make(chan int, 2)
	for i, c := range []*client{host, second} {
		go func() {
			status := 0
			defer func() { done <- status }()
			status = c.do("POST", "/api/crew", crewRequest{Action: "accept", ID: j.ID, Rev: j.Rev, Person: j.People[i].ID}, nil)
		}()
	}
	a, b := <-done, <-done
	if !(a == 200 && b == 409 || a == 409 && b == 200) {
		t.Fatalf("concurrent confirmation: %d %d", a, b)
	}
	confirmed := 0
	for i, c := range members {
		// Losing the ordinary membership must not take away the standing seat.
		endMembership(t, st, c)
		j := readSeats(t, c).Jobs[0]
		if j.Mine == "confirmed" {
			confirmed++
			if j.Contact != "Chosen contact" {
				t.Fatal(j)
			}
		} else if j.Mine != "pending" || j.Contact != "" {
			t.Fatal(j)
		}
		want(t, c.do("POST", mySeats, crewRequest{Action: "withdraw", Rev: j.Rev, ID: j.ID, Seat: seats[i].ID}, nil), 200)
		if len(readSeats(t, c).Jobs) != 0 {
			t.Fatal("withdrawal left an assignment")
		}
	}
	if confirmed != 1 || seatBoard(t, host, ev.ID).Jobs[0].Filled {
		t.Fatal("wrong number of assignments")
	}
}

func TestCrewSeatRevocations(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "North")
	away, _ := st.CreateWorkspace(ctx, "Elsewhere")
	host := joined(t, ts, st, ws, "Planner")
	helper := joined(t, ts, st, away, "Desk")
	outsider := joined(t, ts, st, away, "Other")
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	var link struct {
		Token string
		Seat  crewSeat
	}
	want(t, host.do("POST", bandSeats, crewRequest{Action: "invite", Role: "door"}, &link), 200)
	request := crewRequest{Action: "join", Token: link.Token, Name: "First"}
	want(t, helper.do("POST", mySeats, request, nil), 200)
	want(t, outsider.do("POST", mySeats, request, nil), 404)
	exec("UPDATE crew_seats SET expires=unixepoch()-1 WHERE id=?", link.Seat.ID)
	want(t, host.do("POST", bandSeats, crewRequest{Action: "accept", ID: link.Seat.ID, Rev: 2}, nil), 404)
	ev := seatGig(t, host, 4)
	seat := activateSeat(t, host, helper, "sound")
	share := crewRequest{Action: "share", Seat: seat.ID, SeatRev: seat.Rev, Event: ev.ID, Rev: ev.Rev}
	want(t, host.do("POST", "/api/crew", share, nil), 200)
	want(t, host.do("POST", "/api/crew", crewRequest{Action: "create", Role: "sound", Rev: ev.Rev, Event: ev.ID}, nil), 200)
	j := seatBoard(t, host, ev.ID).Jobs[0]
	want(t, host.do("POST", "/api/crew", crewRequest{Action: "ask", Seat: seat.ID, Rev: j.Rev, ID: j.ID}, nil), 200)
	j = readSeats(t, helper).Jobs[0]
	want(t, helper.do("POST", mySeats, crewRequest{Action: "decline", Seat: seat.ID, Rev: j.Rev, ID: j.ID}, nil), 200)
	if readSeats(t, helper).Jobs[0].Mine != "declined" {
		t.Fatal("decline not saved")
	}
	exec("UPDATE events SET state='geschrapt' WHERE id=?", ev.ID)
	if b := readSeats(t, helper); len(b.Seats) != 1 || len(b.Jobs) != 0 || len(b.Gigs) != 0 {
		t.Fatal(b)
	}
	exec("UPDATE events SET state='bevestigd' WHERE id=?", ev.ID)
	if b := readSeats(t, helper); len(b.Gigs) != 1 || b.Gigs[0].Shared || len(b.Jobs) != 0 {
		t.Fatal("cancelled gig revived prior access", b)
	}
	exec("UPDATE events SET day=? WHERE id=?", dayAhead(-3), ev.ID)
	if b := readSeats(t, helper); len(b.Gigs) != 0 {
		t.Fatal("expired gig", b)
	}
	exec("INSERT INTO band_blocks(workspace_id,blocked_ws,created_at) VALUES(?,?,unixepoch())", away, ws)
	exec("DELETE FROM band_blocks")
	if b := readSeats(t, helper); len(b.Seats) != 0 || len(notices(t, helper, "crew")) != 0 {
		t.Fatal("old seat returned after unblocking", b)
	}
	activateSeat(t, host, helper, "sound")
	exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", accountOf(t, helper), accountOf(t, host))
	exec("DELETE FROM person_blocks")
	if b := readSeats(t, helper); len(b.Seats) != 0 || len(notices(t, helper, "crew")) != 0 {
		t.Fatal("old seat returned after person unblock", b)
	}
}

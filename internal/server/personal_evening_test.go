package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestPersonalEvening(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Maan")
	host := joined(t, ts, st, ws, "Iris")
	friend := joined(t, ts, st, ws, "Bo")
	player := joined(t, ts, st, ws, "Kiki")
	card := map[string]any{"on": true, "name": "Iris", "instruments": []string{"bas"}, "region": "utrecht"}
	want(t, host.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	day := time.Now().AddDate(0, 0, 10).Format(time.DateOnly)
	data := map[string]any{"visibility": "hub", "day": day, "part": "avond", "start": "20:00", "region": "utrecht", "venue": "Het Podium", "city": "Zeist", "address": "Kade 12", "kind": "jam", "level": "beginners", "instruments": map[string]int{"gitaar": 2, "bas": 1, "drums": 1, "zang": 2}}
	const path = "/api/scene/avonden"
	endMembership(t, st, host)
	want(t, host.do("POST", path, data, nil), 403)
	trusted(t, st, friend, player)
	if _, err := st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()"); err != nil {
		t.Fatal(err)
	}
	data["kind"] = "gig"
	want(t, host.do("POST", path, data, nil), 400)
	data["kind"] = "jam"
	var e store.SceneEvent
	want(t, host.do("POST", path, data, &e), 201)
	if e.Band != 0 || e.BandName != "Iris" || e.City != "Zeist" || e.Address != "Kade 12" || e.Public || e.Level != "beginners" {
		t.Fatalf("personal jam %+v", e)
	}
	id := itoa(e.ID)
	edit := path + "/" + id
	event := "/api/scene/events/" + id
	var list struct{ Items []store.AgendaItem }
	want(t, host.do("GET", "/api/scene/agenda", nil, &list), 200)
	if len(list.Items) != 1 || !list.Items[0].Host || list.Items[0].Address != "" {
		t.Fatalf("host agenda %+v", list.Items)
	}
	p, code, raw := sceneOf(t, friend, e.ID)
	if code != 200 || p.Host || strings.Contains(raw, "Kade 12") || !strings.Contains(raw, "Het Podium") {
		t.Fatal(raw)
	}
	want(t, friend.do("PUT", edit, data, nil), 403)
	want(t, friend.do("PUT", event, data, nil), 403)
	want(t, friend.do("POST", edit+"/oproep", map[string]string{"instrument": "bas"}, nil), 403)
	independent := joined(t, ts, st, ws, "Mira")
	trusted(t, st, independent)
	card["name"] = "Mira"
	want(t, independent.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	want(t, independent.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"gitaar"}, "region": "utrecht"}, nil), 200)
	endMembership(t, st, independent)
	for i, inst := range []string{"gitaar", "drums", "bas", "zang"} {
		status := 201
		if i == 3 {
			status = 409
		}
		want(t, host.do("POST", edit+"/oproep", map[string]string{"instrument": inst}, nil), status)
	}
	qs := questions(t, independent)
	if len(qs) != 1 || qs[0].Band != "Iris" || qs[0].Place != "" {
		t.Fatalf("personal call %+v", qs)
	}
	want(t, independent.do("POST", "/api/invaller/vragen/"+itoa(qs[0].ID), map[string]string{"answer": "kan"}, nil), 200)
	if p, _, _ := sceneOf(t, independent, e.ID); p.Event.Address != "Kade 12" || p.Mine == nil || p.Mine.Band != "" {
		t.Fatalf("independent RSVP %+v", p)
	}
	want(t, independent.do("DELETE", event+"/rsvp", nil, nil), 204)
	if _, _, raw := sceneOf(t, independent, e.ID); strings.Contains(raw, "Kade 12") {
		t.Fatal("address retained after withdrawal")
	}
	var agenda []store.MyEvent
	want(t, host.do("GET", "/api/me/agenda?from="+day+"&to="+day, nil, &agenda), 200)
	if len(agenda) != 1 || agenda[0].Source != "scene" || agenda[0].ID != e.ID {
		t.Fatalf("host agenda %+v", agenda)
	}
	want(t, player.do("PUT", event+"/rsvp", map[string]any{"category": "meespelen", "instrument": "bas"}, nil), 200)
	p, _, _ = sceneOf(t, player, e.ID)
	if p.Event.Address != "Kade 12" {
		t.Fatal("accepted player did not see address")
	}
	p, _, _ = sceneOf(t, host, e.ID)
	if len(p.RSVPs) != 1 || p.RSVPs[0].Name != "Kiki" {
		t.Fatalf("host answers %+v", p)
	}
	var costs wbwEventPage
	ledger := "/api/wbw/events/" + id
	want(t, host.do("GET", ledger, nil, &costs), 200)
	if costs.Me >= 0 || len(costs.Candidates) != 2 || costs.PotBand != "" {
		t.Fatalf("costs %+v", costs)
	}
	want(t, friend.do("GET", ledger, nil, nil), 404)
	want(t, host.do("POST", ledger+"/expenses", map[string]any{"description": "Zaal", "amount": 2000, "mode": "weights", "payer": costs.Me, "parts": parts(costs.Me, 2, memberID(t, player), 2)}, nil), 201)
	if ov, _ := wbwBal(t, host); ov.Total != 1000 {
		t.Fatalf("balance %+v", ov)
	}
	data["rev"], data["scene_rev"] = e.Rev, e.SceneRev
	data["start"] = "21:00"
	want(t, host.do("PUT", edit, data, &e), 200)
	want(t, host.do("PUT", edit, data, nil), 409)
	data["rev"], data["scene_rev"], data["cancel"] = e.Rev, e.SceneRev, true
	want(t, host.do("PUT", edit, data, &e), 200)
	if e.State != "geschrapt" {
		t.Fatalf("not cancelled %+v", e)
	}
	want(t, friend.do("GET", event, nil, nil), 404)
	want(t, host.do("GET", event, nil, nil), 200)
}

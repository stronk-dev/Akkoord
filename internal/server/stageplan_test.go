package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestStageChannelDefaults(t *testing.T) {
	people := []plotItem{
		{K: "persoon", L: "Anna", Anchor: 1, Roles: []string{"gitaar", "zang"}},
		{K: "persoon", L: "Bram", Anchor: 2, Roles: []string{"bas", "zang"}},
		{K: "persoon", L: "Lies", Anchor: 3, Roles: []string{"altsaxofoon", "toetsen"}},
		{K: "persoon", L: "Jules", Anchor: 4, Roles: []string{"drums", "backings"}},
	}
	b := plotBody{Items: people}
	reconcileChannels(&b)
	if l := b.Inputs; len(l) != 12 || l[0].Src != "Kick" || l[4].Mic != "DI" || l[5].Src != "Gitaarversterker" || l[7].Mic != "DI" || l[8].Stand != "clip" || l[10].Who != "Bram" || l[11].Stand != "galg" {
		t.Fatalf("channels: %+v", l)
	}
	b.Inputs[4].Ch, b.Inputs[4].Mic, b.Inputs[4].Edited = 17, "Eigen DI", true
	b.Removed = []sourceRef{*b.Inputs[7].Ref}
	b.Items[0].Roles = append(b.Items[0].Roles, "akoestische gitaar")
	reconcileChannels(&b)
	if l := b.Inputs; len(l) != 12 || l[6].Mic != "DI" || l[11].Mic != "Eigen DI" || l[11].Ch != 17 {
		t.Fatalf("regeneration: %+v", l)
	}
}

func TestStagePlotForGig(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	a := joined(t, ts, st, ws, "Bram Privé")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Vera Geheim")
	var m, v store.Member
	want(t, a.do("GET", "/api/me", nil, &m), 200)
	want(t, inv.do("GET", "/api/me", nil, &v), 200)
	var ev store.Event
	day := time.Now().AddDate(0, 0, 3).Format("2006-01-02")
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd"}, &ev), 201)
	if err := st.SetBandLineup(ctx, ws, []store.LineupSlot{{Member: m.ID, Role: "bas"}, {Member: m.ID, Role: "zang"}}); err != nil {
		t.Fatal(err)
	}
	const band = "/api/stageplot"
	gig := band + "?event=" + itoa(ev.ID)
	read := func(path string) struct {
		Rev  int64
		Own  bool
		Body plotBody
	} {
		var p struct {
			Rev  int64
			Own  bool
			Body plotBody
		}
		want(t, a.do("GET", path, nil, &p), 200)
		return p
	}
	body := plotBody{Auto: true, Items: []plotItem{{K: "persoon", M: m.ID, X: 21, Y: 40, Monitor: "Mix 2"}}}
	want(t, a.do("PUT", band, map[string]any{"body": body}, nil), 200)
	answer := func(value string) {
		want(t, a.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": value}, nil), 204)
	}
	answer("misschien")
	if read(gig).Body.Items[0].Out {
		t.Fatal("tentative player lost their place")
	}
	answer("niet")
	absent := read(gig).Body
	if len(absent.Items) != 1 || !absent.Items[0].Out || absent.Items[0].X != 21 || len(absent.Inputs) != 2 || !absent.Inputs[0].Out || !absent.Inputs[1].Out || read(band).Body.Items[0].Out {
		t.Fatalf("uncovered player: %+v", absent)
	}
	if err := st.SaveLineup(ctx, store.Member{Workspace: store.Workspace{ID: ws}}, ev.ID, []store.LineupSlot{{Member: v.ID, Role: "bas"}}, nil); err != nil {
		t.Fatal(err)
	}
	p := read(gig)
	if p.Own || p.Rev != 0 || len(p.Body.Items) != 1 || p.Body.Items[0].X != 21 || p.Body.Items[0].For != "Bram" || p.Body.Items[0].L != "Vera" || len(p.Body.Inputs) != 2 || !p.Body.Inputs[1].Out {
		t.Fatalf("inherited %+v", p)
	}
	p.Body.Inputs[0].Mic, p.Body.Inputs[0].Edited = "Eigen DI", true
	want(t, a.do("PUT", gig, map[string]any{"body": p.Body}, nil), 409)
	save := map[string]any{"body": p.Body, "band_rev": 1}
	want(t, inv.do("PUT", gig, save, nil), 403)
	want(t, a.do("PUT", gig, save, nil), 200)
	want(t, a.do("PUT", gig, save, nil), 409)
	if read(band).Body.Items[0].L != "Bram" || read(band).Body.Inputs[0].Mic != "DI" || !read(gig).Own || read(gig).Body.Inputs[0].Mic != "Eigen DI" {
		t.Fatal("copy on edit")
	}
	var link struct{ Path string }
	want(t, a.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/briefs", map[string]bool{"plot": true}, &link), 201)
	code, data, _ := newClient(t, ts.URL).raw("GET", link.Path, nil, nil)
	page := string(data)
	if code != 200 || !strings.Contains(page, "Eigen DI") || !strings.Contains(page, "voor Bram") || !strings.Contains(page, "Vera") || !strings.Contains(page, "Mix 2") || !strings.Contains(page, "<th>Wie</th>") || strings.Contains(page, "Privé") || strings.Contains(page, "Geheim") {
		t.Fatalf("brief %d: %s", code, page)
	}
	want(t, a.do("PUT", gig, map[string]any{"reset": true, "rev": read(gig).Rev}, nil), 200)
	if read(gig).Own || read(gig).Body.Inputs[0].Mic != "DI" {
		t.Fatal("did not return to band plan")
	}
	other, _ := st.CreateWorkspace(ctx, "Andere band")
	outsider := joined(t, ts, st, other, "Mira")
	want(t, outsider.do("GET", gig, nil, nil), 404)
	want(t, outsider.do("PUT", gig, save, nil), 404)
}

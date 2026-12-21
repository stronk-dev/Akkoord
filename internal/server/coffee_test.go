package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestCoffee(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	sender := joined(t, ts, st, ws, "Mira")
	card := func(c *client, name string) int64 {
		t.Helper()
		v, err := st.SaveCard(ctx, accountOf(t, c), store.MusicianCard{On: true, Name: name, Instruments: []string{"Bas"}})
		if err != nil {
			t.Fatal(err)
		}
		return v.ID
	}
	source := card(sender, "Mira speelt bas")
	var targets []*client
	var cards []int64
	for _, n := range []string{"Rik", "Noor", "Hans", "Vera"} {
		w, _ := st.CreateWorkspace(ctx, "Trio "+n)
		c := joined(t, ts, st, w, n)
		targets = append(targets, c)
		cards = append(cards, card(c, n))
	}
	send := func(i, status int) int64 {
		t.Helper()
		var sent store.Contact
		want(t, sender.do("POST", "/api/contact/koffie", map[string]any{"card": cards[i], "text": "Kennismaken?", "preference": "jam"}, &sent), status)
		if status == 201 && (sent.State != "pending" || sent.Kind != "coffee") {
			t.Fatal(sent)
		}
		return sent.ID
	}
	var me struct {
		Can bool `json:"can_coffee"`
	}
	want(t, sender.do("GET", "/api/me", nil, &me), 200)
	if me.Can {
		t.Fatal("coffee during probation")
	}
	send(0, 403)
	skip(15 * 24 * time.Hour)
	want(t, sender.do("GET", "/api/me", nil, &me), 200)
	if !me.Can {
		t.Fatal("no coffee after probation")
	}
	want(t, sender.do("POST", "/api/contact/koffie", map[string]any{"card": cards[0], "text": "Bel 0612345678"}, nil), 400)
	id := send(0, 201)
	in := privacyOf(t, targets[0]).Incoming
	if len(in) != 1 || in[0].Card != source || in[0].From != "Mira speelt bas" || in[0].FromBand != 0 || in[0].Preference != "jam" {
		t.Fatalf("recipient sees %+v", in)
	}
	decide := func(i int, id int64, action, mode string, status int) {
		t.Helper()
		want(t, targets[i].do("POST", "/api/contact/"+itoa(id), map[string]string{"action": action, "mode": mode}, nil), status)
	}
	report := map[string]any{"kind": "coffee", "id": id, "category": "spam"}
	want(t, targets[1].do("POST", "/api/reports", report, nil), 404)
	want(t, targets[0].do("POST", "/api/reports", report, nil), 201)
	decide(1, id, "accept", "", 404)
	decide(0, id, "ignore", "", 200)
	send(0, 429)
	block := send(1, 201)
	decide(1, block, "block", "", 200)
	if !st.BlockedBy(ctx, accountOf(t, targets[1]), accountOf(t, sender)) {
		t.Fatal("missing account block")
	}
	pending := send(2, 201)
	send(3, 429)
	out := privacyOf(t, sender).Outgoing
	if len(out) != 3 {
		t.Fatal(out)
	}
	for _, c := range out {
		if c.State != "pending" || c.From != "" || c.Conv != 0 || c.Card != 0 {
			t.Fatal(c)
		}
	}
	skip(14 * 24 * time.Hour)
	decide(2, pending, "accept", "", 404)
	if len(privacyOf(t, sender).Outgoing) != 0 || len(privacyOf(t, targets[2]).Incoming) != 0 {
		t.Fatal("expired invitation visible")
	}
	send(0, 429)
	skip(16 * 24 * time.Hour)
	send(1, 201)
	if len(privacyOf(t, targets[1]).Incoming) != 0 {
		t.Fatal("blocked request delivered")
	}
	yes := send(0, 201)
	decide(0, yes, "accept", "bands", 400)
	decide(0, yes, "accept", "pair", 200)
	out = privacyOf(t, sender).Outgoing
	if len(out) != 2 || out[0].Conv == 0 || out[0].Space != 0 {
		t.Fatal(out)
	}
	var body string
	if err := st.DB.QueryRow("SELECT body FROM messages WHERE conversation_id=? ORDER BY id LIMIT 1", out[0].Conv).Scan(&body); err != nil || body != "Jullie wilden koffie drinken.\n\nKennismaken?" {
		t.Fatal(err, body)
	}
}

func TestCoffeeVisibleLineupAndSharedStage(t *testing.T) {
	j := newSamenJam(t)
	var page struct{ People []scenePerson }
	want(t, j.sanne.do("GET", "/api/scene/events/"+itoa(j.ev.ID), nil, &page), 200)
	var player int64
	for _, p := range page.People {
		if p.Name == "Sanne" && p.Coffee != 0 {
			t.Fatal("inviting yourself")
		}
		if p.Name == "Piet" {
			player = p.Coffee
		}
	}
	if player == 0 {
		t.Fatalf("no named player: %+v", page)
	}
	path := "/api/contact/koffie"
	req := map[string]any{"jam": j.ev.ID, "player": player, "text": "Koffie?"}
	want(t, j.sanne.do("POST", path, req, nil), 201)
	want(t, j.piet.do("POST", path, req, nil), 404)
	want(t, j.mia.do("POST", path, req, nil), 404)
	j.day(1)
	j.page(j.sanne)
	pair := map[string]any{"jam": j.ev.ID, "together": j.ids["Anna"], "text": "Samen koffie?"}
	want(t, j.mia.do("POST", path, pair, nil), 404)
	want(t, j.sanne.do("POST", path, pair, nil), 201)
	j.day(18)
	want(t, j.piet.do("POST", path, pair, nil), 404)
}

func TestCoffeeMutualInterestOnly(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	other, _ := st.CreateWorkspace(ctx, "Vlaam")
	aged(t, st, ws)
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, other, "Carl")
	trusted(t, st, a, b, c)
	cardOn(t, c, "Carl")
	in := beschikbaar("basgitaar")
	in["commitments"] = []string{"jammen"}
	var post store.Post
	want(t, c.do("POST", "/api/prikbord", in, &post), 201)
	path := "/api/prikbord/" + itoa(post.ID)
	want(t, a.do("POST", path+"/interest", map[string]any{}, nil), 201)
	var own struct{ Interests []store.Interest }
	want(t, c.do("GET", path, nil, &own), 200)
	if len(own.Interests) != 1 {
		t.Fatal(own)
	}
	id := own.Interests[0].ID
	req := map[string]any{"mutual": id, "text": "Kennismaken?"}
	want(t, a.do("POST", "/api/contact/koffie", req, nil), 404)
	want(t, c.do("POST", path+"/interest/"+itoa(id), map[string]any{"mode": "bands"}, nil), 200)
	for viewer, wantID := range map[*client]int64{a: id, b: 0} {
		var v struct{ Post store.Post }
		want(t, viewer.do("GET", path, nil, &v), 200)
		if v.Post.Coffee != wantID {
			t.Fatalf("id = %d, want %d", v.Post.Coffee, wantID)
		}
	}
	want(t, b.do("POST", "/api/contact/koffie", req, nil), 404)
	want(t, c.do("POST", "/api/contact/koffie", req, nil), 201)
	want(t, a.do("POST", "/api/contact/koffie", req, nil), 201)
}

func TestCoffeeWithoutBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	trusted(t, st, a, b)
	cardOn(t, a, "Anna")
	cardOn(t, b, "Bas")
	setTierDB(t, st, a, store.TierAanhang)
	want(t, a.do("POST", "/api/band/leave", nil, nil), 200)
	var me struct {
		Can bool `json:"can_coffee"`
	}
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if !me.Can {
		t.Fatal("no coffee after departing")
	}
	var c store.Contact
	want(t, a.do("POST", "/api/contact/koffie", map[string]any{"card": cardID(t, b), "text": "Koffie?"}, &c), 201)
	var answer struct{ Conv, Space int64 }
	want(t, b.do("POST", "/api/contact/"+itoa(c.ID), map[string]string{"action": "accept", "mode": "pair"}, &answer), 200)
	if answer.Conv == 0 || answer.Space != 0 {
		t.Fatal(answer)
	}
	want(t, a.do("GET", "/api/convs/"+itoa(answer.Conv), nil, nil), 200)
}

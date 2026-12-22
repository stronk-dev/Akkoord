package server

import (
	"context"
	"testing"
)

// "What do I play" is answered once (P0-30): /api/me tells the person what
// their own Muzikantkaart says, saved and switched off included, so the grips
// of someone in no band follow it; a choice for this band can be dropped again.
func TestPlaysAnsweredOnce(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w, _ := st.CreateWorkspace(ctx, "De Wolven")
	a := joined(t, ts, st, w, "Anna")
	var me struct {
		Instrument      string   `json:"instrument"`
		CardInstruments []string `json:"card_instruments"`
	}
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if me.CardInstruments != nil {
		t.Fatalf("no card yet, card_instruments = %v", me.CardInstruments)
	}
	card := map[string]any{"on": false, "name": "Anna", "instruments": []string{"bas", "zang"}, "bands": []int64{}}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if len(me.CardInstruments) != 2 || me.CardInstruments[0] != "bas" {
		t.Fatalf("card off but saved: card_instruments = %v", me.CardInstruments)
	}
	// A choice for this band, then back to following what I play.
	want(t, a.do("PATCH", "/api/me", map[string]any{"instrument": "guitar7"}, nil), 200)
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if me.Instrument != "guitar7" {
		t.Fatalf("chosen = %q", me.Instrument)
	}
	want(t, a.do("PATCH", "/api/me", map[string]any{"instrument": ""}, nil), 200)
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if me.Instrument != "" {
		t.Fatalf("after following again = %q", me.Instrument)
	}
	// Only the person: another member never sees what is on a card that is off.
	b := joined(t, ts, st, w, "Bram")
	defer func() {
		// In no band the card stays the answer: Bram leaves, his card still feeds /api/me.
		want(t, b.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": false, "name": "Bram", "instruments": []string{"drums"}, "bands": []int64{}}, nil), 200)
		endMembership(t, st, b)
		var out struct {
			Tier            string   `json:"tier"`
			CardInstruments []string `json:"card_instruments"`
		}
		want(t, b.do("GET", "/api/me", nil, &out), 200)
		if out.Tier != "geen" || len(out.CardInstruments) != 1 || out.CardInstruments[0] != "drums" {
			t.Fatalf("no band: %+v", out)
		}
	}()
	var ms []map[string]any
	want(t, b.do("GET", "/api/members", nil, &ms), 200)
	for _, m := range ms {
		if _, ok := m["card_instruments"]; ok {
			t.Fatalf("card instruments in the member list: %v", m)
		}
	}
}

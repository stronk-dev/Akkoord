package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// "Which of my bands has this?" (GET /api/bands/resolve, UX §4an) is the
// account's question, asked by the gone page and by an old link without
// /b/{band}: a former member, someone waiting and someone in no band get the same honest
// answer as anyone else (the band where they may see it, or 404), never a
// refusal of their tier.
func TestResolveEveryTier(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	s := joined(t, ts, st, wolven, "Sanne")
	k := joined(t, ts, st, kraaien, "Kees")
	p := joined(t, ts, st, kraaien, "Puck")
	song, _ := mkSong(t, k, "[Couplet]\nC\nla la la\n")
	wsong, _ := mkSong(t, a, "[Couplet]\nG\nna na na\n")

	// Sanne also plays in Kraaien, then leaves Wolven: oud-lid there.
	want(t, joinWith(t, s, st, kraaien, "Sanne"), 200)
	w := "/api/b/" + slugOf(t, st, wolven)
	var d depDoc
	want(t, s.do("POST", w+"/departures", map[string]any{}, &d), 200)
	want(t, a.do("POST", w+"/departures/"+itoa(d.ID)+"/finish", map[string]any{"afscheid": false}, nil), 200)
	var me struct{ Tier string }
	want(t, s.do("GET", w+"/me", nil, &me), 200)
	if me.Tier != store.TierOudLid {
		t.Fatalf("Sanne in Wolven = %s", me.Tier)
	}
	// From her Wolven tab (the gone page there): the song is in Kraaien.
	var res struct{ Slug string }
	want(t, s.do("GET", w+"/bands/resolve?song="+itoa(song), nil, &res), 200)
	if res.Slug != slugOf(t, st, kraaien) {
		t.Fatalf("oud-lid resolve = %+v", res)
	}
	want(t, s.do("GET", w+"/bands/resolve?song=999999", nil, nil), 404)

	// Wim joined Wolven and waits for a second lid (wacht): the same answer.
	wim := joined(t, ts, st, wolven, "Wim")
	if _, err := st.DB.Exec(`UPDATE members SET tier='wacht' WHERE id = ?`, memberID(t, wim)); err != nil {
		t.Fatal(err)
	}
	if tier := meTier(t, wim); tier != store.TierWacht {
		t.Fatalf("Wim = %s", tier)
	}
	want(t, wim.do("GET", "/api/bands/resolve?song="+itoa(song), nil, nil), 404)
	want(t, wim.do("GET", "/api/bands/resolve?song=999999", nil, nil), 404)

	// Puck's last membership ends: in no band, the answer is "not in a band of yours".
	endMembership(t, st, p)
	if tier := meTier(t, p); tier != store.TierNone {
		t.Fatalf("Puck = %s", tier)
	}
	want(t, p.do("GET", "/api/bands/resolve?song="+itoa(song), nil, nil), 404)
	want(t, p.do("GET", "/api/bands/resolve?song="+itoa(wsong), nil, nil), 404)
}

package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A former member keeps their Gesprekken (UX §4q3), so the dots that say
// someone wrote to them stay too: their counts answer with their own
// 1-on-1s, never with the band's channels, topics or songs.
func TestOudLidCounts(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, wolven, "Anna")
	s := joined(t, ts, st, wolven, "Sanne")
	sID := meIn(t, s, "").ID

	// While they play together, Anna opens a Gesprek with Sanne.
	var open struct{ Conv int64 }
	want(t, a.do("POST", "/api/members/"+itoa(sID)+"/gesprek", nil, &open), 200)
	conv := open.Conv

	// Overdracht: Sanne becomes oud-lid.
	var d depDoc
	want(t, s.do("POST", "/api/departures", map[string]any{}, &d), 200)
	want(t, a.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", map[string]any{"afscheid": false}, nil), 200)
	if tier := meTier(t, s); tier != store.TierOudLid {
		t.Fatalf("Sanne = %s", tier)
	}

	// Afterwards the band talks on, and Anna writes Sanne directly.
	var chans []store.Conv
	want(t, a.do("GET", "/api/convs?kind=channel", nil, &chans), 200)
	band := map[int64]bool{}
	for _, c := range chans {
		band[c.ID] = true
		want(t, a.do("POST", "/api/convs/"+itoa(c.ID)+"/messages", map[string]any{"text": "Repetitie om acht"}, nil), 201)
	}
	song, _ := mkSong(t, a, "[Couplet]\nC\nla la la\n")
	var topic, onSong store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Setlijst", "text": "eerst"}, &topic), 201)
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Tempo", "song": song, "text": "sneller"}, &onSong), 201)
	band[topic.ID], band[onSong.ID] = true, true
	want(t, a.do("POST", "/api/convs/"+itoa(conv)+"/messages", map[string]any{"text": "Hoe gaat het nu?"}, nil), 201)

	var c store.Counts
	want(t, s.do("GET", "/api/convs/counts", nil, &c), 200)
	if c.Directs[conv] != 1 {
		t.Fatalf("directs = %+v", c.Directs)
	}
	for id := range c.Channels {
		if band[id] {
			t.Fatalf("a band channel counts for the oud-lid: %+v", c.Channels)
		}
	}
	if len(c.Songs) != 0 || c.Topics != 0 || len(c.Spaces) != 0 || len(c.Recs) != 0 || len(c.Sets) != 0 {
		t.Fatalf("band counts reach the oud-lid: %+v", c)
	}
	// Read: the dot goes.
	want(t, s.do("POST", "/api/convs/"+itoa(conv)+"/seen", nil, nil), 204)
	c = store.Counts{}
	want(t, s.do("GET", "/api/convs/counts", nil, &c), 200)
	if c.Directs[conv] != 0 {
		t.Fatalf("after reading: %+v", c.Directs)
	}
	// The band's talk itself stays closed.
	want(t, s.do("GET", "/api/convs", nil, nil), 403)
	want(t, s.do("GET", "/api/convs/"+itoa(topic.ID), nil, nil), 403)
	want(t, s.do("GET", "/api/notices", nil, nil), 403)

	// Someone only ever waiting has no Gesprekken, so no counts either.
	w := joined(t, ts, st, wolven, "Wim")
	setTierDB(t, st, w, store.TierWacht)
	neverLetIn(t, st, w)
	want(t, w.do("GET", "/api/convs/counts", nil, nil), 403)
}

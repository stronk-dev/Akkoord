package store

import (
	"testing"
	"time"
)

func TestSuggestLineup(t *testing.T) {
	songs := []LineupSong{{ID: 1, Title: "A", Votes: 1}, {ID: 2, Title: "B", Votes: 4}, {ID: 3, Title: "C", Votes: 2}, {ID: 4, Title: "D"}, {ID: 5, Title: "E"}}
	players := []LineupPlayer{
		{ID: 10, Name: "Gina", Instrument: "gitaar"},
		{ID: 11, Name: "Gert", Instrument: "Gitaar"},
		{ID: 12, Name: "Gwen", Instrument: "gitaar", Voted: []int64{3}},
		{ID: 20, Name: "Daan", Instrument: "drums"},
		{ID: 30, Name: "Zoë", Instrument: "zang"},
		{ID: 40, Name: "Nobody", Instrument: ""},
	}
	rows := SuggestLineup(songs, players)
	if len(rows) != 5 || rows[0].Song != 2 || rows[1].Song != 3 || rows[2].Song != 1 || rows[3].Song != 4 {
		t.Fatalf("order by votes, ties in pool order: %+v", rows)
	}
	// Instruments in band order: drums before gitaar before zang; no slot without an instrument.
	if got := rows[0].Slots; len(got) != 3 || got[0].Instrument != "drums" || got[1].Instrument != "gitaar" || got[2].Instrument != "zang" {
		t.Fatalf("slots: %+v", got)
	}
	plays := map[int64]int{}
	for i, r := range rows {
		for _, s := range r.Slots {
			if s.Instrument == "gitaar" {
				plays[s.Player]++
				// Nobody plays twice before everyone on the instrument played once.
				if i < 3 && plays[s.Player] > 1 {
					t.Fatalf("song %d: %s plays twice before the others played", i, s.Name)
				}
			}
		}
	}
	if plays[10] != 2 || plays[11] != 2 || plays[12] != 1 {
		t.Fatalf("fair spread over 5 songs: %v", plays)
	}
	// A voter gets the song they voted for among equals: Gwen voted for C (the second song).
	if rows[1].Slots[1].Player != 12 {
		t.Fatalf("C should go to its voter Gwen: %+v", rows[1].Slots)
	}
	// One drummer, one singer: they play every song.
	for _, r := range rows {
		if r.Slots[0].Player != 20 || r.Slots[2].Player != 30 {
			t.Fatalf("lone players play every song: %+v", r.Slots)
		}
	}
	if len(SuggestLineup(nil, players)) != 0 || len(SuggestLineup(songs, nil)[0].Slots) != 0 {
		t.Fatal("empty pool or no players")
	}
}

func TestSceneRules(t *testing.T) {
	// Visibility: hub only while bevestigd.
	cases := []struct {
		vis, state, tier string
		rsvp, want       bool
	}{
		{"band", "bevestigd", "lid", false, true},
		{"band", "bevestigd", "invaller", false, true},
		{"band", "bevestigd", "aanhang", false, false},
		{"band", "bevestigd", "", false, false},
		{"aanhang", "voorstel", "aanhang", false, false}, // aanhang see confirmed events only
		{"aanhang", "bevestigd", "aanhang", false, true},
		{"aanhang", "bevestigd", "", false, false},
		{"hub", "bevestigd", "", false, true},
		{"hub", "bevestigd", "aanhang", false, true},
		{"hub", "optie", "", false, false},
		{"hub", "optie", "aanhang", false, false},
		{"hub", "geschrapt", "", false, false},
		{"hub", "geschrapt", "", true, true}, // you keep seeing what you signed up for
		{"hub", "bevestigd", "wacht", false, false},
	}
	for _, c := range cases {
		if got := SceneVisible(c.vis, c.state, c.tier, c.rsvp); got != c.want {
			t.Errorf("SceneVisible(%s, %s, %q, %v) = %v", c.vis, c.state, c.tier, c.rsvp, got)
		}
	}
	if EffectiveVisibility("hub", "voorstel") != "aanhang" || EffectiveVisibility("hub", "bevestigd") != "hub" || EffectiveVisibility("band", "optie") != "band" {
		t.Error("effective visibility")
	}
	// Tier categories: aanhang publiek only; meespelen at a jam or open rehearsal, as lid or invaller.
	cat := []struct {
		kind, cat, tier string
		ok              bool
	}{
		{"jam", "meespelen", "lid", true}, {"open", "meespelen", "invaller", true}, {"jam", "meespelen", "aanhang", false},
		{"gig", "meespelen", "lid", false}, {"gig", "publiek", "aanhang", true}, {"jam", "publiek", "aanhang", true}, {"jam", "zingen", "lid", false},
	}
	for _, c := range cat {
		if got := CheckCategory(c.kind, c.cat, c.tier) == nil; got != c.ok {
			t.Errorf("CheckCategory(%s, %s, %s) = %v", c.kind, c.cat, c.tier, got)
		}
	}
	if !ShowAddress(true, "") || !ShowAddress(false, "going") || ShowAddress(false, "waitlist") || ShowAddress(false, "pending") || ShowAddress(false, "") {
		t.Error("address privacy")
	}
	day := time.Date(2027, 3, 14, 0, 0, 0, 0, time.Local)
	for _, c := range []struct {
		at   time.Time
		want bool
	}{{day.Add(-time.Minute), false}, {day.Add(20 * time.Hour), true}, {day.Add(29 * time.Hour), true}, {day.Add(31 * time.Hour), false}} {
		if JamWindow("2027-03-14", c.at) != c.want {
			t.Errorf("JamWindow at %v", c.at)
		}
	}
}

package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One way to propose a date (M26, band leader 25 Dec 2026: "Voorstel wordt
// prikken"): a lid's bare voorstel becomes Datum prikken with that one date,
// the answers already given stay; once per server the voorstel dates of
// before are turned over the same way. A voorstel with a note, one by an
// invaller, or one already past stays a voorstel; optie is untouched.
func TestProposalBecomesOneDateRound(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Noord")
	noor := joined(t, ts, st, ws, "Noor")
	sam := joined(t, ts, st, ws, "Sam")
	vera := joined(t, ts, st, ws, "Vera")
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, memberID(t, vera))
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format(time.DateOnly) }
	mk := func(c *client, d, state, note string) store.Event {
		var e store.Event
		want(t, c.do("POST", "/api/planner/events", map[string]any{"day": d, "part": "avond", "kind": "repetitie", "state": state, "start": "20:00", "place": "Zaal A", "note": note}, &e), 201)
		return e
	}
	prop := mk(noor, day(9), "voorstel", "")
	want(t, sam.do("PUT", "/api/planner/availability", map[string]any{"day": day(9), "part": "avond", "answer": "kan"}, nil), 204)

	// The planner's Datum prikken on the voorstel: one round, one date, its start and place.
	var r struct {
		ID      int64  `json:"id"`
		Title   string `json:"title"`
		Kind    string `json:"kind"`
		Start   string `json:"start"`
		Place   string `json:"place"`
		Link    string `json:"link"`
		Options []struct{ Day, Part string }
		Cells   []struct {
			Member int64
			Answer string
		}
	}
	want(t, noor.do("POST", "/api/planner/events/"+itoa(prop.ID)+"/prik", map[string]any{"rev": prop.Rev + 1, "title": "Repetitie"}, nil), 409)
	want(t, noor.do("POST", "/api/planner/events/"+itoa(prop.ID)+"/prik", map[string]any{"rev": prop.Rev, "title": "Repetitie"}, &r), 201)
	if len(r.Options) != 1 || r.Options[0].Day != day(9) || r.Options[0].Part != "avond" || r.Kind != "repetitie" || r.Start != "20:00" || r.Place != "Zaal A" || r.Link == "" {
		t.Fatalf("round: %+v", r)
	}
	kept := false
	for _, c := range r.Cells {
		kept = kept || (c.Member == memberID(t, sam) && c.Answer == "kan")
	}
	if !kept {
		t.Fatalf("Sam's kan is not in the round: %+v", r.Cells)
	}
	var e store.Event
	if code := noor.do("GET", "/api/planner/events/"+itoa(prop.ID), nil, &e); code != 404 {
		t.Fatalf("the voorstel stays: %d", code)
	}

	// What stays a voorstel: an optie, one with a note, an invaller's, Sam's as a non-lid route.
	opt := mk(noor, day(10), "optie", "")
	noted := mk(noor, day(11), "voorstel", "neem de nieuwe nummers mee")
	want(t, noor.do("POST", "/api/planner/events/"+itoa(opt.ID)+"/prik", map[string]any{"rev": opt.Rev, "title": "x"}, nil), 400)
	want(t, noor.do("POST", "/api/planner/events/"+itoa(noted.ID)+"/prik", map[string]any{"rev": noted.Rev, "title": "x"}, nil), 400)
	vprop := mk(vera, day(12), "voorstel", "")
	want(t, vera.do("POST", "/api/planner/events/"+itoa(vprop.ID)+"/prik", map[string]any{"rev": vprop.Rev, "title": "x"}, nil), 404)

	// Once per server: the bare voorstel dates of lids made before become rounds.
	old := mk(sam, day(14), "voorstel", "")
	past := mk(sam, day(15), "voorstel", "")
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, day(-3), past.ID)
	st.DB.Exec(`DELETE FROM server_settings WHERE key = 'm26_proposals_converted'`)
	n, err := st.ConvertProposals(ctx, proposalTitle)
	if err != nil || n != 1 {
		t.Fatalf("converted %d, %v", n, err)
	}
	if n, _ := st.ConvertProposals(ctx, proposalTitle); n != 0 {
		t.Fatalf("twice: %d", n)
	}
	var rounds []struct {
		Title   string
		Options []struct{ Day string }
	}
	want(t, sam.do("GET", "/api/planner/rounds", nil, &rounds), 200)
	found := false
	for _, x := range rounds {
		found = found || (len(x.Options) == 1 && x.Options[0].Day == day(14) && x.Title == proposalTitle("repetitie", day(14)))
	}
	if !found {
		t.Fatalf("Sam's voorstel is no round: %+v", rounds)
	}
	for _, id := range []int64{old.ID} {
		if code := sam.do("GET", "/api/planner/events/"+itoa(id), nil, nil); code != 404 {
			t.Fatalf("converted voorstel stays: %d", code)
		}
	}
	for _, id := range []int64{noted.ID, vprop.ID, past.ID, opt.ID} {
		if code := sam.do("GET", "/api/planner/events/"+itoa(id), nil, nil); code != 200 {
			t.Fatalf("event %d gone: %d", id, code)
		}
	}
}

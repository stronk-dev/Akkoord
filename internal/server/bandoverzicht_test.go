package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Band → Overzicht (UX §4ad): Klaar voor {dag}? from the set's song
// statuses, the players' answers and open crew tasks; Dit jaar as band
// totals; the lid-only figures for lids only; nothing for aanhang. The
// start page's Straks tile carries the same readiness for a gig this week.
func TestBandOverzicht(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Kade")
	anna := joined(t, ts, st, ws, "Anna")
	bram, joris := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, anna, anna, bram, "invaller", "Bram")
	inviteAs(t, anna, anna, joris, "aanhang", "Joris")
	slug := bandSlug(t, anna, "De Kade")

	type ov struct {
		Ready    *store.Readiness
		Year     store.BandYear
		Waiting  *int
		Releases *struct{ Live, Public int }
		Plan     *struct{ Label string }
	}
	get := func(c *client) (ov, string) {
		var raw json.RawMessage
		want(t, c.do("GET", "/api/band/overzicht", nil, &raw), 200)
		var v ov
		json.Unmarshal(raw, &v)
		return v, string(raw)
	}

	// Nothing planned yet: no readiness.
	if v, raw := get(anna); v.Ready != nil || v.Waiting == nil || v.Plan == nil {
		t.Fatalf("empty band: %s", raw)
	}

	a, _ := mkSong(t, anna, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	b, _ := mkSong(t, anna, "Title: Lantaarn\n\n[Couplet]\neen licht dat blijft branden\n")
	c, _ := mkSong(t, anna, "Title: Zomerregen\n\n[Couplet]\nwarme druppels op het dak\n")
	want(t, anna.do("PATCH", "/api/songs/"+itoa(a), map[string]string{"status": "klaar"}, nil), 200)
	want(t, anna.do("PATCH", "/api/songs/"+itoa(b), map[string]string{"status": "oefenen"}, nil), 200)
	var sl struct{ ID int64 }
	want(t, anna.do("POST", "/api/setlists", map[string]any{"name": "Winter", "items": []any{map[string]any{"song": a}, map[string]any{"song": b}, map[string]any{"song": c}}}, &sl), 201)

	reh := time.Now().AddDate(0, 0, 2).Format("2006-01-02")
	day := time.Now().AddDate(0, 0, 4).Format("2006-01-02")
	mkEvent(t, anna, reh, "avond", "repetitie")
	// A rehearsal only: the tile falls back to it.
	if v, raw := get(anna); v.Ready == nil || v.Ready.Event.Kind != "repetitie" || v.Ready.Songs != nil {
		t.Fatalf("rehearsal fallback: %s", raw)
	}
	var gig store.Event
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Café De Ruif", "setlist": sl.ID, "state": "bevestigd"}, &gig), 201)
	want(t, anna.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	want(t, bram.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "misschien"}, nil), 204)
	// Aanhang's answer does not count: only players.
	joris.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "niet"}, nil)
	st.DB.Exec(`INSERT INTO crew_jobs(workspace_id, event_id, role) VALUES(?, ?, 'merch')`, ws, gig.ID)

	v, raw := get(anna)
	r := v.Ready
	if r == nil || r.Event.ID != gig.ID || r.Event.SetlistName != "Winter" {
		t.Fatalf("the gig, not the rehearsal before it: %s", raw)
	}
	// Zomerregen was never set: on the set of a gig to come, it works itself out to Instuderen (oefenen).
	if s := r.Songs; s == nil || s.Total != 3 || s.Klaar != 1 || s.Oefenen != 2 || s.Uitzoeken != 0 || len(s.Open) != 2 || s.Open[0].Title != "Lantaarn" {
		t.Fatalf("songs: %s", raw)
	}
	if r.Avail != (store.ReadyAvail{Kan: 1, Misschien: 1}) {
		t.Fatalf("answers of the players only: %+v", r.Avail)
	}
	if strings.Join(r.CrewOpen, ",") != "merch" {
		t.Fatalf("crew: %s", raw)
	}
	if v.Year.Year != time.Now().Year() {
		t.Fatalf("year: %s", raw)
	}
	// Totals only: no member id or name anywhere in the answer.
	if strings.Contains(raw, "Anna") || strings.Contains(raw, "Bram") || strings.Contains(raw, `"member"`) {
		t.Fatalf("per-person data: %s", raw)
	}

	// The invaller sees the readiness, not the lid's figures.
	if v, raw := get(bram); v.Ready == nil || v.Waiting != nil || v.Plan != nil || v.Releases != nil {
		t.Fatalf("invaller: %s", raw)
	}
	// Aanhang: refused, both routes.
	want(t, joris.do("GET", "/api/band/overzicht", nil, nil), 403)
	want(t, joris.do("GET", "/api/band/klaar", nil, nil), 403)

	// The start page: Straks carries the readiness while the gig is the first commitment.
	st.DB.Exec(`DELETE FROM events WHERE kind = 'repetitie'`)
	s, sraw := startOf(t, anna, slug)
	var straks struct{ Ready *store.Readiness }
	for _, w := range s.Widgets {
		if w.ID == "straks" {
			json.Unmarshal(w.Data, &straks)
		}
	}
	if straks.Ready == nil || straks.Ready.Event.ID != gig.ID || straks.Ready.Songs.Klaar != 1 {
		t.Fatalf("start: Straks without readiness: %s", sraw)
	}
}

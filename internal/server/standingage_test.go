package server

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Old answers (M22, leader 25 Dec 2026: "Alleen vaste verouderen"): an
// answer given for a date never ages, whatever its age; only a standing
// weekly answer nobody confirmed for six weeks is asked again. Meanwhile its
// "kan" weighs as a maybe, the regelaar's line on Straks names who to ask
// and asks through the date's group link, and that link shows the old
// standing answer as a question instead of an answer.
func TestStandingAnswersAgeDatedOnesNever(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Noord")
	anna := joined(t, ts, st, ws, "Anna")
	bram := joined(t, ts, st, ws, "Bram")
	bramID := meID(bram)
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format(time.DateOnly) }

	// Bram's standing Thursday-like answer, and a rehearsal on that weekday; a gig with his dated kan.
	want(t, bram.do("PUT", "/api/planner/availability", map[string]any{"day": day(3), "part": "avond", "answer": "kan", "weekly": true}, nil), 204)
	reh := mkEvent(t, anna, day(3), "avond", "repetitie")
	gig := mkEvent(t, anna, day(5), "avond", "optreden")
	want(t, bram.do("PUT", "/api/planner/availability", map[string]any{"day": day(5), "part": "avond", "answer": "kan"}, nil), 204)
	want(t, anna.do("PUT", "/api/planner/availability", map[string]any{"day": day(3), "part": "avond", "answer": "kan"}, nil), 204)
	want(t, anna.do("PUT", "/api/planner/availability", map[string]any{"day": day(5), "part": "avond", "answer": "kan"}, nil), 204)
	if _, err := st.DB.Exec(`UPDATE events SET state = 'bevestigd'`); err != nil {
		t.Fatal(err)
	}
	// Everything seven weeks old.
	old := time.Now().Add(-49 * 24 * time.Hour).Unix()
	for _, q := range []string{`UPDATE availability SET updated_at = ?, confirmed_at = ?`, `UPDATE weekly_answers SET updated_at = ? WHERE ? > 0`} {
		if _, err := st.DB.Exec(q, old, old); err != nil {
			t.Fatal(err)
		}
	}
	ready := func(c *client, id int64) *store.Readiness {
		var out struct{ Ready *store.Readiness }
		want(t, c.do("GET", "/api/band/klaar?event="+itoa(id), nil, &out), 200)
		return out.Ready
	}
	// The gig: both dated kans still count as kan.
	if r := ready(anna, gig.ID); r.Avail.Kan != 2 || r.Avail.Misschien != 0 || len(r.Reask) != 0 {
		t.Fatalf("an old dated answer aged: %+v", r.Avail)
	}
	// The rehearsal: Bram's standing kan weighs as a maybe and is asked again.
	if r := ready(anna, reh.ID); r.Avail.Kan != 1 || r.Avail.Misschien != 1 || !slices.Equal(r.Reask, []string{"Bram"}) {
		t.Fatalf("the old standing answer: %+v reask %v", r.Avail, r.Reask)
	}
	// Bram's own count names only the standing answer.
	var mine struct {
		MyStale int `json:"my_stale"`
	}
	want(t, bram.do("GET", "/api/planner?from="+day(0)+"&to="+day(10), nil, &mine), 200)
	if mine.MyStale != 1 {
		t.Fatalf("my_stale = %d, want 1 (the dated one never ages)", mine.MyStale)
	}

	// Straks: the regelaar's line asks again (no Herinner: nobody owes a first answer).
	var start struct {
		Widgets []struct {
			ID   string `json:"id"`
			Data struct {
				Regel []startRegel `json:"regel"`
			} `json:"data"`
		} `json:"widgets"`
	}
	want(t, anna.do("GET", "/api/me/start", nil, &start), 200)
	var line *startRegel
	for _, w := range start.Widgets {
		for i, r := range w.Data.Regel {
			if r.Event == reh.ID {
				line = &w.Data.Regel[i]
			}
		}
	}
	if line == nil || !slices.Equal(line.Reask, []string{"Bram"}) || line.N != 0 || line.Remind || line.Confirm {
		t.Fatalf("the regelaar's line: %+v", line)
	}

	// The date's group link asks again: no answer lit for Bram, the old one named.
	var l struct{ Link string }
	want(t, anna.do("GET", "/api/planner/events/"+itoa(reh.ID)+"/link", nil, &l), 200)
	anon := newClient(t, ts.URL)
	_, _, page := prikGet(t, anon, l.Link)
	if !strings.Contains(page, "vast antwoord was kan, 7 weken geleden: klopt het nog?") || !strings.Contains(page, "1 van 2 ingevuld") {
		t.Fatalf("the group link does not ask the old standing answer again:\n%s", page)
	}
	bs := strconv.FormatInt(bramID, 10)
	i := strings.Index(page, `value="`+bs+":")
	v := page[i+7:]
	v = v[:strings.IndexByte(v, '"')]
	parts := strings.Split(v, ":")
	if len(parts) != 3 || parts[2] == "" {
		t.Fatalf("Bram's first choice clears instead of answering: %q", v)
	}
	// Bram answers kan from the group chat, signed in on his phone: counted again.
	c, _, _ := prikForm(t, bram, l.Link, url.Values{"cel": {parts[0] + ":" + parts[1] + ":kan"}}, false)
	if c >= 400 {
		t.Fatalf("Bram's tap: %d", c)
	}
	if r := ready(anna, reh.ID); r.Avail.Kan != 2 || len(r.Reask) != 0 {
		t.Fatalf("after Bram's tap: %+v reask %v", r.Avail, r.Reask)
	}

	// Klopt alles nog renews the standing answer itself, so the next rehearsal it fills is fresh too.
	if _, err := st.DB.Exec(`UPDATE weekly_answers SET updated_at = ?`, old); err != nil {
		t.Fatal(err)
	}
	next := mkEvent(t, anna, day(10), "avond", "repetitie")
	if r := ready(anna, next.ID); !slices.Equal(r.Reask, []string{"Bram"}) {
		t.Fatalf("a new rehearsal takes the old standing answer as old: %v", r.Reask)
	}
	want(t, bram.do("POST", "/api/planner/confirm", map[string]any{"today": day(0)}, nil), 200)
	if r := ready(anna, next.ID); len(r.Reask) != 0 {
		t.Fatalf("Klopt alles nog left it old: %v", r.Reask)
	}
}

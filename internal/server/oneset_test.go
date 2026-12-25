package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One set per gig (M18): linking a set another gig holds answers with the
// copy and says which set it copied; Kopie als nieuwe set (M19) makes a set
// with a new name; the band reads the migration's copies once in Sinds je
// laatste keer.
func TestOneSetPerGigAPI(t *testing.T) {
	b := newMomentBand(t)
	var set struct {
		ID int64 `json:"id"`
	}
	want(t, b.lars.do("POST", "/api/setlists", map[string]any{"name": "Zomerset", "items": []map[string]any{{"break": true}}}, &set), 201)
	var first, second store.Event
	want(t, b.lars.do("POST", "/api/planner/events", map[string]any{"day": "2090-06-05", "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": set.ID}, &first), 201)
	if first.Setlist != set.ID || first.SetCopied != 0 {
		t.Fatalf("first gig: %+v", first)
	}
	want(t, b.lars.do("POST", "/api/planner/events", map[string]any{"day": "2090-07-12", "part": "avond", "kind": "optreden", "state": "bevestigd"}, &second), 201)
	want(t, b.lars.do("PUT", "/api/planner/events/"+itoa(second.ID), map[string]any{"day": second.Day, "part": "avond", "kind": "optreden", "setlist": set.ID, "rev": second.Rev}, &second), 200)
	if second.Setlist == set.ID || second.SetCopied != set.ID {
		t.Fatalf("second gig: %+v", second)
	}
	var list []struct {
		ID     int64           `json:"id"`
		Events []store.SetGig `json:"events"`
	}
	want(t, b.lars.do("GET", "/api/setlists", nil, &list), 200)
	for _, l := range list {
		if len(l.Events) != 1 {
			t.Fatalf("each set belongs to one gig: %+v", list)
		}
	}
	var cp struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	}
	want(t, b.kees.do("POST", "/api/setlists/"+itoa(set.ID)+"/copy", map[string]string{"name": "Winterset"}, &cp), 201)
	if cp.ID == set.ID || cp.Name != "Winterset" {
		t.Fatalf("copy: %+v", cp)
	}
	want(t, b.kees.do("POST", "/api/setlists/999999/copy", map[string]string{}, nil), 404)

	// The migration's copies: one line, read with the rest.
	for _, ev := range []int64{first.ID, second.ID} {
		if _, err := b.st.DB.Exec(`INSERT INTO set_splits(workspace_id,setlist_id,event_id,from_set) VALUES(?,?,?,?)`, b.ws, cp.ID, ev, set.ID); err != nil {
			t.Fatal(err)
		}
	}
	var c store.Catchup
	want(t, b.kees.do("GET", "/api/catchup", nil, &c), 200)
	n := 0
	for _, it := range c.Items {
		if it.Kind == "setsplit" {
			n++
			if it.Count != 2 {
				t.Fatalf("setsplit: %+v", it)
			}
		}
	}
	if n != 1 {
		t.Fatalf("one quiet line: %+v", c.Items)
	}
	want(t, b.kees.do("POST", "/api/catchup", map[string]string{"receipt": c.Receipt}, nil), 200)
	want(t, b.kees.do("GET", "/api/catchup", nil, &c), 200)
	for _, it := range c.Items {
		if it.Kind == "setsplit" {
			t.Fatal("read once")
		}
	}
}

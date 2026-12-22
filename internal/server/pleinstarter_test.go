package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The first day's starter set: one tap opens instrument and topic pleinen with
// the chosen first moderator; a second tap makes no duplicates (any case),
// only instruments and topics, only for an admin.
func TestPleinStarterSet(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Saturnus")
	admin := joined(t, ts, st, ws, "Mira")
	reader := joined(t, ts, st, ws, "Sam")
	makeAdmin(t, st, admin)
	mod := memberID(t, admin)
	set := []map[string]string{
		{"title": "Gitaar", "kind": "instrument", "about": "Spullen en tips."},
		{"title": "Drums", "kind": "instrument"},
		{"title": "Oefenruimtes en studio's", "kind": "onderwerp"},
	}
	body := map[string]any{"moderator": mod, "pleinen": set}
	if code := reader.do("POST", "/api/admin/pleinen/starter", body, nil); code < 400 {
		t.Fatalf("a non-admin sets up the starter set = %d", code)
	}
	var res struct {
		Made    []store.Plein
		Skipped []string
	}
	want(t, admin.do("POST", "/api/admin/pleinen/starter", body, &res), 201)
	if len(res.Made) != 3 || len(res.Skipped) != 0 || res.Made[0].Kind != "instrument" || res.Made[2].Kind != "onderwerp" {
		t.Fatalf("made %+v", res)
	}
	for _, p := range res.Made {
		if len(p.Moderators) != 1 || p.Moderators[0].ID != mod {
			t.Fatalf("first moderator of %s = %+v", p.Title, p.Moderators)
		}
	}
	if got := listPleinen(t, reader); len(got) != 4 { // the Café and the three
		t.Fatalf("the reader sees %d pleinen", len(got))
	}
	// Again, with one title in another case and one new: only the new one opens.
	res.Made, res.Skipped = nil, nil
	want(t, admin.do("POST", "/api/admin/pleinen/starter", map[string]any{"moderator": mod, "pleinen": []map[string]string{
		{"title": "gitaar", "kind": "instrument"}, {"title": "Bas", "kind": "instrument"}}}, &res), 201)
	if len(res.Made) != 1 || res.Made[0].Title != "Bas" || len(res.Skipped) != 1 {
		t.Fatalf("second tap %+v", res)
	}
	for _, bad := range []map[string]any{
		{"moderator": mod, "pleinen": []map[string]string{{"title": "Jazz", "kind": "genre"}}},
		{"moderator": mod, "pleinen": []map[string]string{{"title": "Utrecht", "kind": "regio"}}},
		{"moderator": mod, "pleinen": []map[string]string{}},
		{"pleinen": set},
	} {
		if code := admin.do("POST", "/api/admin/pleinen/starter", bad, nil); code != 400 {
			t.Fatalf("%v = %d", bad, code)
		}
	}
	if got := listPleinen(t, reader); len(got) != 5 {
		t.Fatalf("after the refused sets the reader sees %d pleinen", len(got))
	}
}

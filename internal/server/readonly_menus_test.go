package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// S47: every write that a read-only band's menus no longer offer is one the
// server refuses with the bar's reason (grips and collecties, grip choices on a
// song, notes, ink, the work list, takes, media, members, line-up, Overleg's
// settings, the pleinen). The client hides them (bandgate.ts); this is the
// contract it relies on.
func TestReadonlyBandRefusesMenuWrites(t *testing.T) {
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 64<<20))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	var bme struct{ ID int64 }
	want(t, b.do("GET", "/api/me", nil, &bme), 200)
	var song struct {
		ID  int64 `json:"id"`
		Rev int64 `json:"rev"`
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Zon\n\n[Couplet]\nC\nla"}, &song), 201)
	grip := map[string]any{"n": "C", "b": 1, "f": []int{-1, 3, 2, 0, 1, 0}, "g": []int{0, 3, 2, 0, 1, 0}}
	var sheet struct {
		ID  int64 `json:"id"`
		Rev int64 `json:"rev"`
	}
	want(t, a.do("POST", "/api/sheets", map[string]any{"name": "Basis", "chords": []any{grip}, "personal": false}, &sheet), 201)
	var own struct{ ID int64 }
	want(t, a.do("POST", "/api/sheets", map[string]any{"name": "Mijn", "chords": []any{grip}, "personal": true}, &own), 201)

	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonAdmin, Note: "Even op slot"}); err != nil {
		t.Fatal(err)
	}
	s, sh, o, bm := itoa(song.ID), itoa(sheet.ID), itoa(own.ID), itoa(bme.ID)
	for _, c := range []struct {
		method, path string
		body         any
	}{
		// Grepen: a band and an own collectie, their share link and the copy for the band.
		{"POST", "/api/sheets", map[string]any{"name": "Nieuw", "chords": []any{grip}}},
		{"PUT", "/api/sheets/" + sh, map[string]any{"name": "Basis 2", "chords": []any{grip}, "rev": sheet.Rev}},
		{"DELETE", "/api/sheets/" + sh + "?rev=" + itoa(sheet.Rev), nil},
		{"POST", "/api/sheets/" + sh + "/share", nil},
		{"POST", "/api/sheets/" + o + "/band", nil},
		// A song's grip choice (Greep kiezen, Vastzetten, a collectie's grips in a section) and its status.
		{"POST", "/api/songs/" + s + "/sheet", map[string]any{"name": "", "chords": []any{grip}}},
		{"PATCH", "/api/songs/" + s, map[string]any{"status": "klaar"}},
		{"POST", "/api/songs/" + s + "/copy", map[string]any{"band": 1}},
		// Notes in the margin, ink, the work list, Gespeeld.
		{"POST", "/api/margin/" + s, map[string]any{"text": "zachter"}},
		{"PUT", "/api/ink/" + s + "/private", map[string]any{"strokes": []any{}}},
		{"POST", "/api/practice/work", map[string]any{"song": song.ID}},
		{"POST", "/api/leerlijsten", map[string]any{"name": "Gig"}},
		{"POST", "/api/played", map[string]any{"day": "2026-12-20", "items": []any{}}},
		// Takes and media.
		{"PUT", "/api/recordings/1/master", map[string]any{"master": true}},
		{"POST", "/api/recordings/1/recut", map[string]any{}},
		{"PUT", "/api/recordings/refs", map[string]any{"song": song.ID, "recording": 1}},
		{"PUT", "/api/recordings/takes", map[string]any{"recording": 1}},
		{"PUT", "/api/recordings/judge", map[string]any{"recording": 1}},
		{"POST", "/api/recordings/1/parts", nil},
		{"PUT", "/api/recordings/archive", map[string]any{"day": "2026-12-12"}},
		{"POST", "/api/media/share", map[string]any{"ids": []int{1}}},
		{"DELETE", "/api/media/1", nil},
		// Members and line-up: tier, removal, departure, memoriam, seat claim, a one-on-one.
		{"PUT", "/api/members/" + bm + "/tier", map[string]any{"tier": "invaller"}},
		{"DELETE", "/api/members/" + bm, nil},
		{"POST", "/api/departures", map[string]any{"member": bme.ID}},
		{"POST", "/api/memoriam", map[string]any{"member": bme.ID}},
		{"POST", "/api/members/" + bm + "/gesprek", nil},
		{"PATCH", "/api/band", map[string]any{"name": "Wolven 2"}},
		// Overleg's settings and the pleinen.
		{"PUT", "/api/convs/1/muted", map[string]any{"level": "all"}},
		{"POST", "/api/threads/1/vote", map[string]any{"v": "ja"}},
		{"POST", "/api/pleinen/1/join", nil},
	} {
		var out map[string]any
		code := a.do(c.method, c.path, c.body, &out)
		if code != 403 || out["readonly"] != true || out["reason"] != store.ReasonAdmin {
			t.Errorf("%s %s on a read-only band: %d %v", c.method, c.path, code, out)
		}
	}
	// The collectie is still there, unchanged: reading works.
	var got []struct {
		ID   int64
		Name string
	}
	want(t, a.do("GET", "/api/sheets", nil, &got), 200)
	if len(got) != 2 {
		t.Fatalf("collecties after the refusals: %v", got)
	}
}

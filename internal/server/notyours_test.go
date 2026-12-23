package server

import (
	"context"
	"strings"
	"testing"
)

// One answer for an id that is gone, never existed or is another band's
// (UX §4an): 404. A no-op is never answered as success, so a member with two
// bands open learns that the object is not in this band.
func TestNotThisBandsIDAnswers404(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Een")
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, w1, "Anna") // band 1's lid, the owner of the objects
	b := joined(t, ts, st, w2, "Bram") // a lid of band 2 only

	var sd struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Couplet]\nAm\nla la\n"}, &sd), 201)
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Set", "items": []any{}}, &sl), 201)
	var sh struct{ ID int64 }
	want(t, a.do("POST", "/api/sheets", map[string]any{"name": "Band", "chords": []any{}, "personal": false}, &sh), 201)
	var me struct{ ID int64 }
	a.do("GET", "/api/me", nil, &me)
	if sd.ID == 0 || sl.ID == 0 || sh.ID == 0 || me.ID == 0 {
		t.Fatalf("setup ids %d %d %d %d", sd.ID, sl.ID, sh.ID, me.ID)
	}

	// Band 2's lid with band 1's ids: 404, and band 1 keeps everything.
	for _, q := range [][2]string{
		{"DELETE", "/api/songs/" + itoa(sd.ID)},
		{"DELETE", "/api/setlists/" + itoa(sl.ID)},
		{"DELETE", "/api/sheets/" + itoa(sh.ID)},
		{"DELETE", "/api/leerlijsten/" + itoa(me.ID)},
		{"POST", "/api/setlists/" + itoa(sl.ID) + "/seen"},
		{"GET", "/api/songs/" + itoa(sd.ID) + "/files"},
	} {
		if code := b.do(q[0], q[1], nil, nil); code != 404 {
			t.Errorf("band 2: %s %s = %d, want 404", q[0], q[1], code)
		}
	}
	for _, p := range []string{"/api/songs/" + itoa(sd.ID), "/api/setlists/" + itoa(sl.ID), "/api/sheets/" + itoa(sh.ID)} {
		want(t, a.do("GET", p, nil, nil), 200)
	}

	// Ids that never existed, in the own band.
	for _, q := range [][2]string{
		{"GET", "/api/planner/events/999999/venue"},
		{"GET", "/api/songs/999999/files"},
		{"POST", "/api/setlists/999999/seen"},
		{"DELETE", "/api/songs/999999"},
		{"DELETE", "/api/setlists/999999"},
		{"DELETE", "/api/sheets/999999"},
		{"DELETE", "/api/leerlijsten/999999"},
		{"DELETE", "/api/leerlijsten/" + itoa(me.ID)}, // a member without a list
	} {
		if code := a.do(q[0], q[1], nil, nil); code != 404 {
			t.Errorf("missing: %s %s = %d, want 404", q[0], q[1], code)
		}
	}

	// The own objects still answer as before: an existing event without the
	// venue pilot is "not enabled", a song without files an empty list.
	var ev struct{ ID int64 }
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-10", "part": "avond", "kind": "repetitie"}, &ev), 201)
	var v struct{ Enabled bool }
	want(t, a.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/venue", nil, &v), 200)
	if v.Enabled {
		t.Fatal("venue enabled without the pilot")
	}
	if code := b.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/venue", nil, nil); code != 404 {
		t.Errorf("band 2: venue of band 1's event = %d, want 404", code)
	}
	var files []any
	want(t, a.do("GET", "/api/songs/"+itoa(sd.ID)+"/files", nil, &files), 200)
	if files == nil || len(files) != 0 {
		t.Fatalf("files = %v", files)
	}
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/seen", nil, nil), 204)
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/seen", nil, nil), 204) // the first time stays

	// Deleting: 204 once, then 404 (the client treats that as already gone).
	for _, p := range []string{"/api/songs/" + itoa(sd.ID), "/api/setlists/" + itoa(sl.ID), "/api/sheets/" + itoa(sh.ID)} {
		want(t, a.do("DELETE", p, nil, nil), 204)
		want(t, a.do("DELETE", p, nil, nil), 404)
	}
}

// The organiser's stop link with a token that does not exist answers the
// expired page with 404, as the member unsubscribe does (mail_http.go).
func TestOrganiserStopUnknownToken(t *testing.T) {
	ts, _ := setup(t)
	c := newClient(t, ts.URL)
	status, body := c.page("/m/avond-stop/bestaat-niet")
	want(t, status, 404)
	if !strings.Contains(body, "werkt niet meer") {
		t.Fatalf("GET page = %s", body)
	}
	status, body = c.form("/m/avond-stop/bestaat-niet", nil, nil)
	want(t, status, 404)
	if strings.Contains(body, "Afgemeld") {
		t.Fatalf("POST page = %s", body)
	}
}

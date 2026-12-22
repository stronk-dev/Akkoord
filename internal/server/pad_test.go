package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The kladblok of an evening: lines for Alleen ik reach nobody else (not
// their text, not their count, not a search hit), band lines reach lid and
// invaller and never aanhang or another band, only the author edits, a
// resent line is stored once, and a loose evening's lines follow it onto
// the appointment made from it.
func TestPad(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	other, _ := st.CreateWorkspace(ctx, "Overkant")
	a, b := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram")
	x := joined(t, ts, st, other, "Else")
	sub, fan := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, a, sub, "invaller", "Vera")
	inviteAs(t, a, a, fan, "aanhang", "Kim")

	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]string{"day": "2026-12-15", "part": "avond", "kind": "repetitie", "place": "De Ruif", "start": "20:00"}, &ev), 201)
	night := store.NightKey("2026-12-15", "avond", ev.ID)
	path := "/api/pad/night/" + night

	type page struct {
		Night store.PadNight
		Lines []store.PadLine
	}
	read := func(c *client, p string) page {
		t.Helper()
		var out page
		want(t, c.do("GET", p, nil, &out), 200)
		return out
	}

	// Today's appointments, for the device's choice of evening.
	var today struct{ Events []store.PadNight }
	want(t, b.do("GET", "/api/pad/today?day=2026-12-15", nil, &today), 200)
	if len(today.Events) != 1 || today.Events[0].Key != night || today.Events[0].Start != "20:00" || today.Events[0].Place != "De Ruif" {
		t.Fatalf("today = %+v", today)
	}
	want(t, b.do("GET", "/api/pad/today?day=gisteren", nil, nil), 400)

	var mine, band store.PadLine
	want(t, b.do("POST", path, map[string]any{"scope": "me", "body": "nieuwe snaren kopen", "at": 1765828260000, "client": "c1"}, &mine), 201)
	if !mine.Mine || mine.Scope != "me" || mine.Night != night || mine.At != 1765828260000 || mine.Author != "Bram" {
		t.Fatalf("own line = %+v", mine)
	}
	// The device's queue sends it again: stored once.
	var again store.PadLine
	want(t, b.do("POST", path, map[string]any{"scope": "me", "body": "nieuwe snaren kopen", "client": "c1"}, &again), 200)
	if again.ID != mine.ID {
		t.Fatalf("resent line stored twice: %+v", again)
	}
	want(t, a.do("POST", path, map[string]any{"scope": "band", "body": "volgende keer eerst Lichtjes"}, &band), 201)
	want(t, a.do("POST", path, map[string]any{"scope": "band", "body": "  "}, nil), 400)
	want(t, a.do("POST", path, map[string]any{"scope": "iedereen", "body": "x"}, nil), 400)
	want(t, a.do("POST", path, map[string]any{"scope": "band", "body": "x", "client": "../x"}, nil), 400)

	if p := read(b, path); len(p.Lines) != 2 || p.Night.Place != "De Ruif" || p.Lines[0].ID != mine.ID {
		t.Fatalf("author reads = %+v", p)
	}
	if p := read(a, path); len(p.Lines) != 1 || p.Lines[0].ID != band.ID || !p.Lines[0].Mine {
		t.Fatalf("a private line leaked to a bandmate: %+v", p)
	}
	if p := read(sub, path); len(p.Lines) != 1 || p.Lines[0].Mine {
		t.Fatalf("invaller reads band lines: %+v", p)
	}
	want(t, fan.do("GET", path, nil, nil), 403)
	want(t, fan.do("POST", path, map[string]any{"scope": "band", "body": "x"}, nil), 403)
	want(t, x.do("GET", path, nil, nil), 404)
	want(t, x.do("POST", path, map[string]any{"scope": "band", "body": "x"}, nil), 404)
	want(t, newClient(t, ts.URL).do("GET", path, nil, nil), 401)
	want(t, a.do("GET", "/api/pad/night/n2026-12-15_avond", nil, nil), 400)

	// Only the author changes a line.
	line := "/api/pad/lines/"
	want(t, a.do("PUT", line+itoa(mine.ID), map[string]any{"body": "x"}, nil), 404)
	want(t, b.do("PUT", line+itoa(band.ID), map[string]any{"body": "x"}, nil), 403)
	want(t, b.do("DELETE", line+itoa(band.ID), nil, nil), 403)
	var flipped store.PadLine
	want(t, b.do("PUT", line+itoa(mine.ID), map[string]any{"scope": "band"}, &flipped), 200)
	if flipped.Scope != "band" || flipped.Edited {
		t.Fatalf("to band = %+v", flipped)
	}
	if p := read(a, path); len(p.Lines) != 2 {
		t.Fatalf("band line not shared: %+v", p)
	}
	want(t, b.do("PUT", line+itoa(mine.ID), map[string]any{"scope": "me", "body": "nieuwe snaren, de A klinkt dof"}, &flipped), 200)
	if flipped.Scope != "me" || !flipped.Edited || flipped.Body != "nieuwe snaren, de A klinkt dof" {
		t.Fatalf("back to me = %+v", flipped)
	}
	want(t, b.do("PUT", line+itoa(mine.ID), map[string]any{"scope": "alle"}, nil), 400)

	// Geweest: the count and the search see only what the viewer may read.
	sessions := func(c *client, q string) store.NightIndexPage {
		t.Helper()
		var p store.NightIndexPage
		want(t, c.do("GET", "/api/sessions?today=2026-12-20&hour=12&offset=0&limit=20"+q, nil, &p), 200)
		return p
	}
	if p := sessions(b, ""); len(p.Past) != 1 || p.Past[0].Pad != 2 {
		t.Fatalf("author's count = %+v", p.Past)
	}
	if p := sessions(a, ""); len(p.Past) != 1 || p.Past[0].Pad != 1 {
		t.Fatalf("bandmate's count includes a private line: %+v", p.Past)
	}
	if p := sessions(b, "&q=snaren"); len(p.Past) != 1 {
		t.Fatalf("author cannot find own line: %+v", p.Past)
	}
	if p := sessions(a, "&q=snaren"); len(p.Past) != 0 {
		t.Fatalf("search hit on another member's private line: %+v", p.Past)
	}
	if p := sessions(a, "&q=lichtjes"); len(p.Past) != 1 {
		t.Fatalf("band line not searchable: %+v", p.Past)
	}

	// A jam outside the agenda: a loose evening, private to its only writer
	// until it is linked to an appointment; then every line goes along.
	loose := "/api/pad/night/n2026-12-16__0"
	var jam store.PadLine
	want(t, b.do("POST", loose, map[string]any{"scope": "me", "body": "drummer Kees: goed, nummer vragen"}, &jam), 201)
	want(t, b.do("POST", loose, map[string]any{"scope": "band", "body": "shuffle in E nog eens"}, nil), 201)
	if p := sessions(a, ""); len(p.Past) != 2 {
		t.Fatalf("loose evening with a band line = %+v", p.Past)
	}
	if p := sessions(a, "&q=kees"); len(p.Past) != 0 {
		t.Fatal("private jam line found by a bandmate")
	}
	var linked nightLocation
	want(t, b.do("POST", "/api/sessions/link", map[string]any{"key": "n2026-12-16__0", "part": "avond", "kind": "repetitie"}, &linked), 201)
	if linked.Event == 0 {
		t.Fatalf("link = %+v", linked)
	}
	if p := read(b, "/api/pad/night/"+linked.Key); len(p.Lines) != 2 || p.Night.Event != linked.Event {
		t.Fatalf("lines did not move with the evening: %+v", p)
	}
	if p := read(b, loose); len(p.Lines) != 0 {
		t.Fatalf("lines left behind: %+v", p)
	}

	// Doorsturen: a line onto the next rehearsal's agenda; it stays in the pad.
	var forwarded struct{ Event int64 }
	want(t, a.do("POST", line+itoa(band.ID)+"/agenda", map[string]any{"today": "2026-12-20"}, nil), 404)
	var next store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]string{"day": "2026-12-29", "part": "avond", "kind": "repetitie"}, &next), 201)
	want(t, a.do("POST", line+itoa(band.ID)+"/agenda", map[string]any{"today": "2026-12-20"}, &forwarded), 200)
	var agenda struct{ Items []struct{ Topic string } }
	want(t, a.do("GET", "/api/agenda/"+itoa(next.ID), nil, &agenda), 200)
	if forwarded.Event != next.ID || len(agenda.Items) != 1 || agenda.Items[0].Topic != "volgende keer eerst Lichtjes" {
		t.Fatalf("forwarded = %+v, agenda = %+v", forwarded, agenda)
	}
	want(t, a.do("POST", line+itoa(mine.ID)+"/agenda", map[string]any{"today": "2026-12-20"}, nil), 404) // another member's private line
	if p := read(a, path); len(p.Lines) != 1 {
		t.Fatalf("forwarding moved the line: %+v", p)
	}

	// Exports: the band gets band lines only; the author gets all their own.
	bandDoc, err := st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range bandDoc.Docs["kladblok"].([]map[string]any) {
		if r["body"] == "nieuwe snaren, de A klinkt dof" || r["body"] == "drummer Kees: goed, nummer vragen" {
			t.Fatalf("private line in the band export: %v", r)
		}
	}
	if n := len(bandDoc.Docs["kladblok"].([]map[string]any)); n != 2 {
		t.Fatalf("band export lines = %d", n)
	}
	var acct int64
	if err := st.DB.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id=?`, meID(b)).Scan(&acct); err != nil {
		t.Fatal(err)
	}
	my, err := st.MyData(ctx, acct)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(my.Docs["kladblok"].([]map[string]any)); n != 3 {
		t.Fatalf("own export lines = %d", n)
	}

	want(t, b.do("DELETE", line+itoa(jam.ID), nil, nil), 204)
	want(t, b.do("DELETE", line+itoa(jam.ID), nil, nil), 404)
}

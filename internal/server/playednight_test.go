package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// eventPlayed is the event's entry as member c sees it (nil: none).
func eventPlayed(t *testing.T, c *client, ev int64) *store.Played {
	t.Helper()
	var list []store.Played
	if code := c.do("GET", "/api/played?event="+itoa(ev), nil, &list); code != 200 {
		t.Fatalf("list by event = %d", code)
	}
	if len(list) > 1 {
		t.Fatalf("event has %d entries", len(list))
	}
	if len(list) == 0 {
		return nil
	}
	return &list[0]
}

// names: the entry's songs ("#id" for band songs, the title for a los nummer)
// and whether each is linked to a take.
func names(p *store.Played) []string {
	if p == nil {
		return nil
	}
	out := []string{}
	for _, it := range p.Items {
		n := it.Title
		if it.Take > 0 {
			n += "+take"
		}
		out = append(out, n)
	}
	return out
}

func eq(a []string, b ...string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// The played log of a planner event fills itself from the night's
// recordings: tagged songs in recorded order, linked to their takes; a titled
// unlinked segment as a los nummer; private rounds only once shared or
// published; a hand edit sticks until "Terug naar opname".
func TestPlayedFromRecording(t *testing.T) {
	f := newTakeFixture(t) // Anna's private round on 2026-12-12 (no part, no event), chapter 0 linked to "Een"
	a, b := f.a, f.b
	var twee struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Twee\n"}, &twee)
	var ev struct{ ID int64 }
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-12", "part": "avond", "kind": "optreden", "place": "Café de Zon"}, &ev); code != 201 && code != 200 {
		t.Fatalf("event = %d", code)
	}
	// Een (published below), an unlinked "Superstition", Twee, and an automatic "Nummer 4".
	f.edit["chapters"] = []any{
		map[string]any{"start": 0.2, "end": 0.8, "title": "", "song": f.song},
		map[string]any{"start": 1.0, "end": 1.5, "title": "Superstition", "omit": true},
		map[string]any{"start": 1.7, "end": 2.2, "title": "", "song": twee.ID, "omit": true},
		map[string]any{"start": 2.4, "end": 2.9, "title": "Nummer 4", "omit": true}}
	f.edit["skips"] = []any{}
	f.save(t)

	// A private round feeds nobody's log, not even its uploader's.
	if p := eventPlayed(t, a, ev.ID); p != nil {
		t.Fatalf("private round in the log: %+v", p)
	}
	// Publishing one song: its take (the band's) counts, the rest stays private.
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	p := eventPlayed(t, b, ev.ID)
	if p == nil || !p.Auto || p.Kind != "optreden" || p.Place != "Café de Zon" || p.Day != "2026-12-12" || !eq(names(p), "Een+take") || p.Items[0].Take != take || p.Recorded != 1 {
		t.Fatalf("after publishing one song: %+v", p)
	}
	// Sharing the whole source: every song in recorded order, the take linked.
	share(t, a, f.src.ID)
	p = eventPlayed(t, b, ev.ID)
	if !eq(names(p), "Een+take", "Superstition", "Twee") || p.Items[1].Song != 0 || p.Items[2].Song != twee.ID || !p.Auto {
		t.Fatalf("shared source: %v %+v", names(p), p)
	}
	// It shows up in the whole log and in stats' source (no confirmation step).
	var all []store.Played
	b.do("GET", "/api/played", nil, &all)
	if len(all) != 1 || all[0].ID != p.ID {
		t.Fatalf("log = %+v", all)
	}

	// Retagging recomputes: Twee unlinked (back to "Nummer"), Superstition moved last.
	a.do("GET", f.path, nil, &f.src)
	f.edit["chapters"] = []any{
		map[string]any{"start": 0.2, "end": 0.8, "title": "", "song": f.song},
		map[string]any{"start": 1.0, "end": 1.5, "title": "Nummer", "omit": true},
		map[string]any{"start": 1.7, "end": 2.2, "title": "Superstition", "omit": true}}
	f.save(t)
	if p = eventPlayed(t, b, ev.ID); !eq(names(p), "Een+take", "Superstition") || !p.Auto {
		t.Fatalf("after retagging: %v", names(p))
	}

	// Night matching (S96 Q1): the recording without part or event joined
	// the day's only afspraak when it was planned; a second afspraak that day
	// does not take it away (Loshalen would), and gets nothing of it.
	var mid struct{ ID int64 }
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-12", "part": "middag", "kind": "repetitie"}, &mid)
	if p := eventPlayed(t, b, mid.ID); p != nil {
		t.Fatalf("other part got the night: %+v", p)
	}
	if p := eventPlayed(t, b, ev.ID); !eq(names(p), "Een+take", "Superstition") {
		t.Fatalf("the joined recording left its evening: %v", names(p))
	}
	// Linking the recording to the event settles it.
	a.do("GET", f.path, nil, &f.src)
	f.edit["event"] = ev.ID
	f.save(t)
	if p = eventPlayed(t, b, ev.ID); !eq(names(p), "Een+take", "Superstition") {
		t.Fatalf("linked to the event: %v", names(p))
	}
	if p := eventPlayed(t, b, mid.ID); p != nil {
		t.Fatalf("middag event got it: %+v", p)
	}

	// One entry per event.
	if code := b.do("POST", "/api/played", map[string]any{"day": "2026-12-12", "kind": "optreden", "event": ev.ID, "items": []map[string]any{{"song": f.song}}}, nil); code != 409 {
		t.Fatalf("second entry for the event = %d", code)
	}

	// A hand edit sticks: remove Een, add a los nummer by title.
	path := "/api/played/" + itoa(p.ID)
	var hand store.Played
	if code := b.do("PUT", path, map[string]any{"day": p.Day, "kind": p.Kind, "place": p.Place, "event": ev.ID, "rev": p.Rev,
		"items": []map[string]any{{"title": "Superstition"}, {"title": "  Valerie "}}}, &hand); code != 200 || hand.Auto || !eq(names(&hand), "Superstition", "Valerie") {
		t.Fatalf("hand edit = %d %+v", code, hand)
	}
	a.do("GET", f.path, nil, &f.src)
	f.edit["chapters"] = append(f.edit["chapters"].([]any), map[string]any{"start": 2.4, "end": 2.9, "title": "", "song": twee.ID, "omit": true})
	f.save(t)
	if p = eventPlayed(t, b, ev.ID); p.Auto || !eq(names(p), "Superstition", "Valerie") || p.Recorded != 3 {
		t.Fatalf("hand edit overwritten: %v %+v", names(p), p)
	}
	// "Terug naar opname".
	var back store.Played
	if code := b.do("POST", path+"/reset", nil, &back); code != 200 || !back.Auto || !eq(names(&back), "Een+take", "Superstition", "Twee") {
		t.Fatalf("reset = %d %v", code, names(&back))
	}
	// A note alone (same songs, case aside) is not a hand edit of the songs.
	var noted store.Played
	b.do("PUT", path, map[string]any{"day": back.Day, "kind": back.Kind, "place": back.Place, "note": "geluid was goed", "event": ev.ID, "rev": back.Rev,
		"items": []map[string]any{{"song": f.song}, {"title": "superstition"}, {"song": twee.ID}}}, &noted)
	if !noted.Auto || noted.Note != "geluid was goed" {
		t.Fatalf("note only: %+v", noted)
	}

	// Observing a specific play must freeze the list. Only an explicit,
	// current reset can drop it and resume following the recording.
	noted.Items[0].Performance = store.Performance{Note: "Scherpe inzet", Segue: "stop"}
	var annotated store.Played
	want(t, b.do("PUT", path, map[string]any{"day": noted.Day, "kind": noted.Kind, "place": noted.Place,
		"note": noted.Note, "event": ev.ID, "rev": noted.Rev, "items": noted.Items, "reviewed_performance": true}, &annotated), 200)
	if annotated.Auto || annotated.Items[0].Performance != noted.Items[0].Performance {
		t.Fatalf("details did not freeze order: %+v", annotated)
	}
	want(t, b.do("POST", path+"/reset", nil, nil), 409)
	want(t, b.do("POST", path+"/reset?rev="+itoa(noted.Rev), nil, nil), 409)
	var reset store.Played
	want(t, b.do("POST", path+"/reset?rev="+itoa(annotated.Rev), nil, &reset), 200)
	if !reset.Auto || reset.Items[0].Performance != (store.Performance{}) || reset.Note != noted.Note {
		t.Fatalf("reset annotations: %+v", reset)
	}

	// "Maak er een liedje van": a band song (uitzoeken), the entry relinked,
	// still from the recording (the segment's title now matches the song).
	var adopted struct {
		Song  int64
		Entry store.Played
	}
	if code := b.do("POST", path+"/adopt", map[string]any{"title": "Superstition"}, &adopted); code != 200 || adopted.Song == 0 ||
		adopted.Entry.Items[1].Song != adopted.Song || !adopted.Entry.Auto {
		t.Fatalf("adopt = %d %+v", code, adopted)
	}
	var song struct {
		Title, Status string
	}
	b.do("GET", "/api/songs/"+itoa(adopted.Song), nil, &song)
	// Made a song from a gig's log: played at a gig, so its status works itself out to Klaar.
	if song.Title != "Superstition" || song.Status != "klaar" {
		t.Fatalf("new song = %+v", song)
	}
	if p = eventPlayed(t, b, ev.ID); !p.Auto || p.Items[1].Song != adopted.Song || p.Items[1].Title != "Superstition" {
		t.Fatalf("after adopt: %+v", p)
	}
	if code := b.do("POST", path+"/adopt", map[string]any{"title": "Bestaat niet"}, nil); code != 400 {
		t.Fatalf("adopt unknown title = %d", code)
	}

	// Verwijderen while the recording holds songs: the night stays out of the
	// log (an empty entry for the event), until "Terug naar opname".
	if code := b.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	b.do("GET", "/api/played", nil, &all)
	if len(all) != 0 {
		t.Fatalf("deleted night still logged: %+v", all)
	}
	if p = eventPlayed(t, b, ev.ID); p == nil || p.Auto || len(p.Items) != 0 || p.Recorded != 3 {
		t.Fatalf("deleted night: %+v", p)
	}
	if code := b.do("POST", path+"/reset", nil, &back); code != 200 || len(back.Items) != 3 {
		t.Fatalf("reset after delete = %d %+v", code, back)
	}

	// Taking the source and its take back into the own round: nothing
	// recorded is left, so the entry goes.
	if code := a.do("POST", f.path+"/share", map[string]any{"band": false}, nil); code != 200 {
		t.Fatalf("unshare = %d", code)
	}
	// S96: the published take keeps its source's evening and stays the
	// band's, so the evening keeps that one song until it goes too.
	if p = eventPlayed(t, b, ev.ID); !eq(names(p), "Een+take") {
		t.Fatalf("the band's take left its evening: %v", names(p))
	}
	if code := a.do("POST", "/api/recordings/"+itoa(take)+"/share", map[string]any{"band": false}, nil); code != 200 {
		t.Fatalf("unshare take = %d", code)
	}
	if p = eventPlayed(t, b, ev.ID); p != nil {
		t.Fatalf("private again, still logged: %v", names(p))
	}
	if code := b.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("entry after its recording went = %d", code)
	}

	// Another band sees nothing.
	ws2, _ := f.st.CreateWorkspace(context.Background(), "Two")
	x := joined(t, f.ts, f.st, ws2, "X")
	if p := eventPlayed(t, x, ev.ID); p != nil {
		t.Fatalf("other band: %+v", p)
	}
}

// Toegift is gone: the field is neither stored nor sent.
func TestPlayedNoEncore(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	var s songRef
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n"}, &s)
	var raw []map[string]any
	a.do("POST", "/api/played", map[string]any{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": s.ID, "encore": true}, {"title": "Los"}}}, nil)
	a.do("GET", "/api/played", nil, &raw)
	if len(raw) != 1 {
		t.Fatalf("log = %+v", raw)
	}
	for _, it := range raw[0]["items"].([]any) {
		if _, ok := it.(map[string]any)["encore"]; ok {
			t.Fatalf("encore still sent: %+v", it)
		}
	}
	if it := raw[0]["items"].([]any)[1].(map[string]any); it["song"] != float64(0) || it["title"] != "Los" {
		t.Fatalf("los nummer = %+v", it)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM pragma_table_info('played_songs') WHERE name = 'encore'`).Scan(&n)
	if n != 0 {
		t.Fatal("encore column still there")
	}
}

// Only a confirmed plan gets its night from the recording: never a
// voorstel, an optie or a geschrapt event (event states, migration
// 0026_event_states).
func TestPlayedOnlyConfirmedEvents(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	var ev struct{ ID int64 }
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-12", "part": "avond", "kind": "repetitie"}, &ev)
	recWithSong(t, a) // shared, 2026-12-12 without part: "Een" and an unlinked "Twee"
	for _, state := range []string{"voorstel", "optie", "geschrapt"} {
		st.DB.ExecContext(ctx, `UPDATE events SET state = ? WHERE id = ?`, state, ev.ID)
		if p := eventPlayed(t, a, ev.ID); p != nil {
			t.Fatalf("%s event got a played entry: %+v", state, p)
		}
	}
	st.DB.ExecContext(ctx, `UPDATE events SET state = 'bevestigd' WHERE id = ?`, ev.ID)
	if p := eventPlayed(t, a, ev.ID); !eq(names(p), "Een", "Twee") || p.Kind != "repetitie" {
		t.Fatalf("confirmed: %v", names(p))
	}
	// Cancelled afterwards: the derived entry goes.
	st.DB.ExecContext(ctx, `UPDATE events SET state = 'geschrapt' WHERE id = ?`, ev.ID)
	if p := eventPlayed(t, a, ev.ID); p != nil {
		t.Fatalf("cancelled event kept its entry: %+v", p)
	}
}

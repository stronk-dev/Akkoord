package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestJamSeries(t *testing.T) {
	ts, st := setup(t)
	a, _ := st.CreateWorkspace(context.Background(), "De Maan")
	b, _ := st.CreateWorkspace(context.Background(), "De Zon")
	host := joined(t, ts, st, a, "Iris")
	guest := joined(t, ts, st, b, "Bo")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	var first store.Event
	if code := host.do("POST", "/api/planner/events", map[string]any{"kind": "optreden", "part": "avond", "day": "2030-12-12", "start": "20:00", "place": "Plein", "note": "one night"}, &first); code != 201 {
		t.Fatal(code)
	}
	path := "/api/scene/events/" + itoa(first.ID)
	data := map[string]any{"visibility": "hub", "kind": "jam", "instruments": map[string]int{"bas": 1}, "address": "Kade 7", "monthly_count": 3, "share_lyrics": true}
	put := func(who *client, want int) {
		t.Helper()
		if code := who.do("PUT", path, data, nil); code != want {
			t.Fatalf("save = %d, want %d", code, want)
		}
	}
	put(guest, 404)
	put(host, 400)
	data["rev"], data["scene_rev"] = first.Rev, 0
	data["monthly_count"] = 13
	put(host, 400)
	// A previously public evening may outlive the server's public agenda
	// setting. Only an explicit publication can list the new dates.
	delete(data, "monthly_count")
	put(host, 200)
	if _, err := st.DB.Exec("UPDATE social_events SET public=1 WHERE event_id=?", first.ID); err != nil {
		t.Fatal(err)
	}
	prev, _, _ := sceneOf(t, host, first.ID)
	data["scene_rev"] = prev.Event.SceneRev
	data["monthly_count"] = 3
	put(host, 200)
	put(host, 409)
	p, _, _ := sceneOf(t, host, first.ID)
	data["scene_rev"] = p.Event.SceneRev
	put(host, 409)
	rows, err := st.DB.Query("SELECT id,day,place,note FROM events WHERE series_id IS NOT NULL ORDER BY day")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var ids []int64
	for _, want := range []string{"2030-12-12", "2031-01-09", "2031-02-13"} {
		var day, place, note string
		var id int64
		if !rows.Next() || rows.Scan(&id, &day, &place, &note) != nil || day != want || place != "Plein" || id != first.ID && note != "" {
			t.Fatalf("date %q, place %q, note %q, want %s", day, place, note, want)
		}
		ids = append(ids, id)
	}
	if rows.Next() || rows.Err() != nil {
		t.Fatalf("extra date or read error %v", rows.Err())
	}
	for _, id := range ids {
		p, code, _ := sceneOf(t, guest, id)
		if code != 200 || p.Event.Address != "" || p.Mine != nil || p.Event.Start != "20:00" || p.Event.Series == nil || p.Event.Series.Ordinal != 2 || p.Event.Series.Weekday != 4 || p.Event.Kind != "jam" || (id != first.ID && (p.Event.ShareLyrics || p.Event.Public)) {
			t.Fatalf("before signup %d: %+v", code, p)
		}
		var answer store.RSVP
		if code := guest.do("PUT", "/api/scene/events/"+itoa(id)+"/rsvp", map[string]any{"category": "meespelen", "instrument": "bas", "rules": true}, &answer); code != 200 || answer.Status != "going" {
			t.Fatalf("rsvp %d %+v", code, answer)
		}
	}
	if code := guest.do("DELETE", path+"/rsvp", nil, nil); code != 204 {
		t.Fatal(code)
	}
	other, _, _ := sceneOf(t, guest, ids[1])
	if other.Mine == nil || other.Event.Address != "Kade 7" {
		t.Fatal("cancelling another date lost signup")
	}
	delete(data, "monthly_count")
	data["day"] = "2030-12-13"
	put(host, 200)
	other, _, _ = sceneOf(t, guest, ids[1])
	if other.Event.Day != "2031-01-09" {
		t.Fatal("moved another date")
	}
}

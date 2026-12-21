package server

import (
	"context"
	"testing"
	"time"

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
	data["level"] = "invalid"
	put(host, 400)
	data["level"] = "beginners"
	put(host, 200)
	if _, err := st.DB.Exec("UPDATE social_events SET public=1 WHERE event_id=?", first.ID); err != nil {
		t.Fatal(err)
	}
	prev, _, _ := sceneOf(t, host, first.ID)
	delete(data, "level") // older clients leave the level intact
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
		if p.Event.Level != "beginners" {
			t.Fatalf("level = %q", p.Event.Level)
		}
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

func TestFollowJamSeries(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	a, _ := st.CreateWorkspace(ctx, "De Maan")
	b, _ := st.CreateWorkspace(ctx, "De Zon")
	host, guest := joined(t, ts, st, a, "Iris"), joined(t, ts, st, b, "Bo")
	now := time.Now()
	var ev store.Event
	if code := host.do("POST", "/api/planner/events", map[string]any{"kind": "optreden", "part": "avond", "day": now.Format(time.DateOnly)}, &ev); code != 201 {
		t.Fatal(code)
	}
	path := "/api/scene/events/" + itoa(ev.ID)
	if code := host.do("PUT", path, map[string]any{"visibility": "hub", "kind": "jam", "instruments": map[string]int{"bas": 1}, "monthly_count": 3, "rev": ev.Rev, "scene_rev": 0}, nil); code != 200 {
		t.Fatal(code)
	}
	follow := func(c *client, on bool, want int) {
		t.Helper()
		if code := c.do("PUT", path+"/series-follow", map[string]bool{"on": on}, nil); code != want {
			t.Fatalf("follow: %d, want %d", code, want)
		}
	}
	check := func(want int) {
		t.Helper()
		var counts struct{ Notices int }
		var ns []store.BandNotice
		if guest.do("GET", "/api/convs/counts", nil, &counts) != 200 || guest.do("GET", "/api/notices", nil, &ns) != 200 || counts.Notices != want || len(ns) != want || want == 1 && (ns[0].Kind != "scene-event" || ns[0].What != "series" || ns[0].Event != ev.ID) {
			t.Fatalf("want %d prompts, unread %d: %+v", want, counts.Notices, ns)
		}
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	follow(host, true, 403)
	check(0)
	follow(guest, true, 200)
	follow(guest, true, 200)
	var agenda struct{ Items []store.AgendaItem }
	if guest.do("GET", "/api/scene/agenda", nil, &agenda) != 200 || len(agenda.Items) != 3 {
		t.Fatalf("agenda: %+v", agenda)
	}
	for _, item := range agenda.Items {
		if item.Series == nil || !item.Series.Following || item.Followed || item.Mine != "" {
			t.Fatalf("series only: %+v", item)
		}
	}
	if p, _, _ := sceneOf(t, host, ev.ID); p.Event.Series.Following {
		t.Fatal("host saw a private follow")
	}
	if p, _, _ := sceneOf(t, guest, agenda.Items[1].ID); !p.Event.Series.Following {
		t.Fatal("missing on the next date")
	}
	var acct int64
	if err := st.DB.QueryRow("SELECT account_id FROM event_series_follows").Scan(&acct); err != nil {
		t.Fatal(err)
	}
	if err := st.MaybeSeries(ctx, acct, now.AddDate(0, 0, -7)); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE what='series'").Scan(&n); err != nil || n != 0 {
		t.Fatal("prompt in an empty week", err)
	}
	// Also following the band should not announce these dates twice.
	if guest.do("PUT", "/api/scene/follow/"+itoa(a), map[string]bool{"on": true}, nil) != 200 {
		t.Fatal("follow band")
	}
	exec("UPDATE scene_digests SET last_at=last_at-8*24*3600*1000")
	check(1)
	check(1)
	follow(guest, false, 200)
	check(0)
	follow(guest, true, 200)
	check(1)
	exec("UPDATE accounts SET frozen_until=? WHERE id=?", now.Unix()+3600, acct)
	check(0)
	exec("UPDATE accounts SET frozen_until=NULL WHERE id=?", acct)
	exec("INSERT INTO person_blocks(account_id, blocked_member, blocked_account, created_at) SELECT ?,id,account_id,? FROM members WHERE workspace_id=?", acct, now.Unix(), a)
	check(0)
	exec("DELETE FROM person_blocks WHERE account_id=?", acct)
	check(1)
	exec("UPDATE social_events SET visibility='band' WHERE event_id=?", ev.ID)
	check(0)
	follow(guest, true, 404)
	exec("UPDATE social_events SET visibility='hub' WHERE event_id=?", ev.ID)
	exec("UPDATE events SET state='geschrapt' WHERE id=?", ev.ID)
	check(0)
	exec("UPDATE events SET state='bevestigd' WHERE id=?", ev.ID)
	if guest.do("PUT", path+"/rsvp", map[string]any{"category": "publiek"}, nil) != 200 {
		t.Fatal("rsvp")
	}
	check(0)
	exec("UPDATE event_rsvps SET status='removed' WHERE event_id=?", ev.ID)
	check(0)
	next, _ := time.ParseInLocation(time.DateOnly, agenda.Items[1].Day, time.Local)
	if err := st.MaybeSeries(ctx, acct, next); err != nil {
		t.Fatal(err)
	}
	if err := st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE what='series'").Scan(&n); err != nil || n != 2 {
		t.Fatal("one per week with a date", n, err)
	}
	exec("DELETE FROM events WHERE series_id IS NOT NULL")
	if err := st.DB.QueryRow("SELECT count(*) FROM event_series_follows").Scan(&n); err != nil || n != 0 {
		t.Fatal("follow outlived series", err)
	}
}

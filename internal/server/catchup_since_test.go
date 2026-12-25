package server

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Sinds je laatste keer (W31, A1 3D): the catch-up on Vandaag is one union
// per member: songs changed since I last played them (base and head
// revision, so the lines can be marked), open remarks for my part, new takes
// and the dates that wait for my answer. Only what the viewer may see.
func TestCatchupSinceLastTime(t *testing.T) {
	b := newMomentBand(t)
	lars, kees, jeroen := b.lars, b.kees, b.jeroen
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := b.st.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	get := func(u *client) store.Catchup {
		t.Helper()
		var out store.Catchup
		want(t, u.do("GET", "/api/catchup", nil, &out), 200)
		return out
	}
	of := func(c store.Catchup, kind string) []store.BandChange {
		var out []store.BandChange
		for _, it := range c.Items {
			if it.Kind == kind {
				out = append(out, it)
			}
		}
		return out
	}
	day := func(d int) string { return time.Now().AddDate(0, 0, d).Format("2006-01-02") }

	zout, base := mkSong(t, lars, "Title: Zout\n\n[Vers]\nC        G\nzout op je huid\n")
	peper, peperBase := mkSong(t, lars, "Title: Peper\n\n[Vers]\nAm\nheet\n")
	// Both songs were written a while ago.
	exec(`UPDATE revisions SET created_at = unixepoch() - 20*86400`)
	// Kees plays drums, Jeroen bas (newMomentBand's roles fill the Bezetting).
	// Kees practised Zout ten days ago; Jeroen never played it.
	exec(`INSERT INTO practice_log(workspace_id, member_id, song_id, at) VALUES (?, ?, ?, unixepoch() - 10*86400)`, b.ws, b.ids["Kees"], zout)
	// Peper was on the set of a rehearsal three days ago: Kees came, Jeroen could not.
	set := exec(`INSERT INTO setlists(workspace_id, name, body_json) VALUES (?, 'Repetitieset', ?)`, b.ws, fmt.Sprintf(`{"items":[{"song":%d}]}`, peper))
	exec(`INSERT INTO events(workspace_id, day, part, kind, place, setlist_id) VALUES (?, ?, 'avond', 'repetitie', 'Hal', ?)`, b.ws, day(-3), set)
	exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer) VALUES (?, ?, ?, 'avond', 'kan'), (?, ?, ?, 'avond', 'niet')`, b.ws, b.ids["Kees"], day(-3), b.ws, b.ids["Jeroen"], day(-3))
	exec(`INSERT INTO practice_log(workspace_id, member_id, song_id, at) VALUES (?, ?, ?, unixepoch() - 15*86400)`, b.ws, b.ids["Jeroen"], peper)
	// Everyone has read what was new before.
	for _, u := range []*client{lars, kees, jeroen} {
		if c := get(u); c.Receipt != "" {
			want(t, u.do("POST", "/api/catchup", map[string]string{"receipt": c.Receipt}, nil), 200)
		}
	}
	exec(`UPDATE members SET catchup_at = (unixepoch() - 30*86400) * 1000 WHERE workspace_id = ?`, b.ws)

	// Peper changed five days ago (before the rehearsal Kees came to), Zout today.
	var saved struct{ Rev int64 }
	want(t, lars.do("PUT", "/api/songs/"+itoa(peper), map[string]any{"body": "Title: Peper\n\n[Vers]\nAm   E\nheet\n", "base": peperBase}, &saved), 200)
	peperHead := saved.Rev
	exec(`UPDATE revisions SET created_at = unixepoch() - 5*86400 WHERE id = ?`, peperHead)
	want(t, lars.do("PUT", "/api/songs/"+itoa(zout), map[string]any{"body": "Title: Zout\n\n[Vers]\nC        F\nzout op je huid\n", "base": base}, &saved), 200)
	zoutHead := saved.Rev

	k := get(kees)
	songs := of(k, "song")
	if len(songs) != 1 || songs[0].Song != zout || songs[0].Base != base || songs[0].Head != zoutHead || songs[0].By != "Lars" || songs[0].Title != "Zout" {
		t.Fatalf("Kees: only Zout changed since he last played it (Peper changed before the rehearsal he came to): %+v", songs)
	}
	j := get(jeroen)
	if s := of(j, "song"); len(s) != 1 || s[0].Song != peper || s[0].Base != peperBase || s[0].Head != peperHead {
		t.Fatalf("Jeroen: Peper changed since he practised it, he missed the rehearsal; Zout he never played: %+v", s)
	}
	if s := of(get(lars), "song"); len(s) != 0 {
		t.Fatalf("Lars changed them himself: %+v", s)
	}

	// A remark for the drums reaches the drummer only; Klaar takes it away.
	var rm store.Message
	want(t, lars.do("POST", "/api/songs/"+itoa(zout)+"/comments", map[string]any{"text": "Stop na het refrein", "role": "Drums"}, &rm), 201)
	want(t, lars.do("POST", "/api/songs/"+itoa(zout)+"/comments", map[string]any{"text": "Hele band: zachter", "role": ""}, nil), 201)
	k = get(kees)
	if r := of(k, "remark"); len(r) != 1 || r[0].Song != zout || r[0].Label != "Drums" || r[0].Title != "Stop na het refrein" || r[0].By != "Lars" || r[0].Message != rm.ID {
		t.Fatalf("Kees: the open remark for his part: %+v", r)
	}
	for _, it := range of(k, "topic") {
		if it.Thread == of(k, "remark")[0].Thread {
			t.Fatalf("the topic the remark opened is listed twice: %+v", it)
		}
	}
	if r := of(get(jeroen), "remark"); len(r) != 0 {
		t.Fatalf("Jeroen plays no drums: %+v", r)
	}
	if r := of(get(lars), "remark"); len(r) != 0 {
		t.Fatalf("Lars wrote it: %+v", r)
	}
	want(t, lars.do("POST", fmt.Sprintf("/api/comments/%d/done", rm.ID), map[string]bool{"done": true}, nil), 200)
	if r := of(get(kees), "remark"); len(r) != 0 {
		t.Fatalf("a remark that is Klaar is not open: %+v", r)
	}
	want(t, lars.do("POST", fmt.Sprintf("/api/comments/%d/done", rm.ID), map[string]bool{"done": false}, nil), 200)

	// A date that waits for Kees's answer; answered, it goes.
	exec(`INSERT INTO events(workspace_id, day, part, kind, place, state) VALUES (?, ?, 'avond', 'repetitie', 'Hal', 'voorstel')`, b.ws, day(4))
	k = get(kees)
	if len(k.Waiting) != 1 || k.Waiting[0].Day != day(4) {
		t.Fatalf("Kees: the date that waits for him: %+v", k.Waiting)
	}

	// Gezien: songs and remarks are read; the date still waits.
	*b.clock = time.Now().Add(time.Second)
	want(t, kees.do("POST", "/api/catchup", map[string]string{"receipt": k.Receipt}, nil), 200)
	k = get(kees)
	if len(of(k, "song")) != 0 || len(of(k, "remark")) != 0 || len(k.Waiting) != 1 {
		t.Fatalf("after Gezien: %+v", k)
	}
	exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer) VALUES (?, ?, ?, 'avond', 'kan')`, b.ws, b.ids["Kees"], day(4))
	if k = get(kees); len(k.Waiting) != 0 {
		t.Fatalf("answered: %+v", k.Waiting)
	}
}

// New takes reach the bell as one notice per night (W31): never pushed or
// mailed (the passive member gets no extra channel), never for the uploader,
// and only while the take may be seen.
func TestTakeNotice(t *testing.T) {
	b := newMomentBand(t)
	ctx := context.Background()
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := b.st.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	song, _ := mkSong(t, b.lars, "Title: Zout\n\n[Vers]\nC\n")
	lars := b.ids["Lars"]
	src := exec(`INSERT INTO recordings(workspace_id, day, part, kind, uploaded_by, size, state, visibility, chapters_json)
 VALUES (?, '2030-07-12', 'avond', 'session', ?, 1, 'published', 'private', ?)`, b.ws, lars, fmt.Sprintf(`[{"start":0,"end":60,"song":%d,"id":"a"},{"start":60,"end":120,"song":%d,"id":"b"}]`, song, song))
	take := func(ch string) int64 {
		return exec(`INSERT INTO recordings(workspace_id, day, part, kind, uploaded_by, size, received, state, visibility, chapters_json, source_id, source_chapter, source_rev)
 VALUES (?, '2030-07-12', 'avond', 'session', ?, 1, 1, 'published', 'private', ?, ?, ?, 1)`, b.ws, lars, fmt.Sprintf(`[{"start":0,"end":60,"song":%d,"id":"%s"}]`, song, ch), src, ch)
	}
	t1, t2 := take("a"), take("b")
	notices := func(u *client) []store.Notice {
		var ns []store.Notice
		want(t, u.do("GET", "/api/notices", nil, &ns), 200)
		var out []store.Notice
		for _, n := range ns {
			if n.Kind == "take" {
				out = append(out, n)
			}
		}
		return out
	}
	if err := b.st.ChangeAudience(ctx, b.ws, t1, true, 0); err != nil {
		t.Fatal(err)
	}
	if err := b.st.ChangeAudience(ctx, b.ws, t2, true, 0); err != nil {
		t.Fatal(err)
	}
	k := notices(b.kees)
	if len(k) != 1 || k[0].Recording != t2 || k[0].By != "Lars" || k[0].Count != 2 || k[0].Path == "" {
		t.Fatalf("Kees: one notice for the night, at its newest take, counting both: %+v", k)
	}
	if n := notices(b.lars); len(n) != 0 {
		t.Fatalf("the uploader: %+v", n)
	}
	// The bell only: no push, no mail.
	var l noticeLanguage
	if a := l.alertOf(store.BandNotice{Notice: k[0]}); a != nil {
		t.Fatalf("a take notice must not be pushed or mailed: %+v", a)
	}
	// Private again: the notice goes with it.
	if err := b.st.ChangeAudience(ctx, b.ws, t1, false, 0); err != nil {
		t.Fatal(err)
	}
	if err := b.st.ChangeAudience(ctx, b.ws, t2, false, 0); err != nil {
		t.Fatal(err)
	}
	if n := notices(b.kees); len(n) != 0 {
		t.Fatalf("a take nobody may hear: %+v", n)
	}
}

// Sinds je laatste keer counts a rehearsal programme as the songs of the
// date when the date has no set (M23, leader 25 Dec "Programma telt mee"):
// Kees practised Peper long ago, it changed, then he came to a rehearsal
// whose programme held it, so it is no news to him; Jeroen missed it.
func TestCatchupProgrammeCounts(t *testing.T) {
	b := newMomentBand(t)
	lars, kees, jeroen := b.lars, b.kees, b.jeroen
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := b.st.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	songs := func(u *client) []store.BandChange {
		t.Helper()
		var c store.Catchup
		want(t, u.do("GET", "/api/catchup", nil, &c), 200)
		var out []store.BandChange
		for _, it := range c.Items {
			if it.Kind == "song" {
				out = append(out, it)
			}
		}
		return out
	}
	day := func(d int) string { return time.Now().AddDate(0, 0, d).Format("2006-01-02") }
	peper, peperBase := mkSong(t, lars, "Title: Peper\n\n[Vers]\nAm\nheet\n")
	exec(`UPDATE revisions SET created_at = unixepoch() - 20*86400`)
	for _, who := range []string{"Kees", "Jeroen"} {
		exec(`INSERT INTO practice_log(workspace_id, member_id, song_id, at) VALUES (?, ?, ?, unixepoch() - 15*86400)`, b.ws, b.ids[who], peper)
	}
	ev := exec(`INSERT INTO events(workspace_id, day, part, kind, place, state) VALUES (?, ?, 'avond', 'repetitie', 'Hal', 'bevestigd')`, b.ws, day(-3))
	exec(`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES (?, ?, ?)`, ev, b.ws, fmt.Sprintf(`{"items":[{"id":"a","topic":"Merch"},{"id":"b","song":%d,"section":"Vers"}]}`, peper))
	exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer) VALUES (?, ?, ?, 'avond', 'kan'), (?, ?, ?, 'avond', 'niet')`, b.ws, b.ids["Kees"], day(-3), b.ws, b.ids["Jeroen"], day(-3))
	exec(`UPDATE members SET catchup_at = (unixepoch() - 30*86400) * 1000 WHERE workspace_id = ?`, b.ws)
	var saved struct{ Rev int64 }
	want(t, lars.do("PUT", "/api/songs/"+itoa(peper), map[string]any{"body": "Title: Peper\n\n[Vers]\nAm   E\nheet\n", "base": peperBase}, &saved), 200)
	exec(`UPDATE revisions SET created_at = unixepoch() - 5*86400 WHERE id = ?`, saved.Rev)
	if s := songs(kees); len(s) != 0 {
		t.Fatalf("Kees played Peper at the rehearsal after it changed (its programme): %+v", s)
	}
	if s := songs(jeroen); len(s) != 1 || s[0].Song != peper {
		t.Fatalf("Jeroen missed the rehearsal: %+v", s)
	}
}

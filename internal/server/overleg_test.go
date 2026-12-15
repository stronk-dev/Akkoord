package server

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type agendaRes struct {
	Event   store.Event
	Rev     int64
	Current string
	Items   []agendaItem
	Next    *store.Event
	Notes   []store.Comment
}

type conflictAgenda struct {
	Error   string
	Current agendaRes
}

func mkEvent(t *testing.T, c *client, day, part, kind string) store.Event {
	t.Helper()
	var e store.Event
	if code := c.do("POST", "/api/planner/events", map[string]any{"day": day, "part": part, "kind": kind}, &e); code != 201 {
		t.Fatalf("create event = %d", code)
	}
	return e
}

func mkSong(t *testing.T, c *client, body string) (int64, int64) {
	t.Helper()
	var d struct{ ID, Rev int64 }
	if code := c.do("POST", "/api/songs", map[string]string{"body": body}, &d); code != 201 {
		t.Fatalf("create song = %d", code)
	}
	return d.ID, d.Rev
}

func TestAgendaAndNotes(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	ev := mkEvent(t, a, "2026-12-20", "avond", "repetitie")
	later := mkEvent(t, a, "2027-01-03", "middag", "repetitie")
	mkEvent(t, a, "2026-12-27", "avond", "optreden") // not a rehearsal: never "next"
	gig := mkEvent(t, a, "2026-12-28", "avond", "optreden")
	song, rev := mkSong(t, a, "Title: Zon\n\n[Couplet]\nAm\nla la\n\n[Refrein]\nC G\nla la la\n")
	path := "/api/agenda/" + itoa(ev.ID)
	if res, err := http.Get(ts.URL + "/repetitie/" + itoa(ev.ID)); err != nil || res.StatusCode != 200 {
		t.Fatalf("GET /repetitie/{id}: %v", err)
	}

	var g agendaRes
	if code := b.do("GET", path, nil, &g); code != 200 || g.Rev != 0 || len(g.Items) != 0 || g.Event.ID != ev.ID {
		t.Fatalf("empty agenda = %d %+v", code, g)
	}
	if g.Next == nil || g.Next.ID != later.ID {
		t.Fatalf("next rehearsal = %+v, want %d", g.Next, later.ID)
	}
	items := []map[string]any{{"id": "a1", "song": song, "section": "Refrein", "minutes": 10}, {"id": "a2", "topic": "Nieuwe covers kiezen", "minutes": 15}}
	var s1 agendaRes
	if code := a.do("PUT", path, map[string]any{"rev": 0, "items": items, "current": "a1", "started": 123}, &s1); code != 200 || s1.Rev != 1 || len(s1.Items) != 2 || s1.Current != "a1" {
		t.Fatalf("first save = %d %+v", code, s1)
	}
	// B saved on the old rev (0): conflict with the current agenda.
	var cf conflictAgenda
	if code := b.do("PUT", path, map[string]any{"rev": 0, "items": items[:1]}, &cf); code != 409 || cf.Current.Rev != 1 || len(cf.Current.Items) != 2 {
		t.Fatalf("stale save = %d %+v", code, cf)
	}
	items[0]["done"] = true
	if code := b.do("PUT", path, map[string]any{"rev": 1, "items": items, "current": "gone"}, &s1); code != 200 || s1.Rev != 2 || !s1.Items[0].Done || s1.Current != "" {
		t.Fatalf("save on rev 1 = %d %+v", code, s1)
	}
	for name, body := range map[string]map[string]any{
		"empty item": {"rev": 2, "items": []map[string]any{{"id": "z"}}},
		"dup ids":    {"rev": 2, "items": []map[string]any{{"id": "z", "topic": "x"}, {"id": "z", "topic": "y"}}},
		"bad id":     {"rev": 2, "items": []map[string]any{{"id": "a b", "topic": "x"}}},
		"minutes":    {"rev": 2, "items": []map[string]any{{"id": "z", "topic": "x", "minutes": 999}}},
	} {
		if code := a.do("PUT", path, body, nil); code != 400 {
			t.Fatalf("%s = %d, want 400", name, code)
		}
	}
	if code := a.do("PUT", "/api/agenda/"+itoa(gig.ID), map[string]any{"rev": 0, "items": items}, nil); code != 400 {
		t.Fatalf("agenda on a gig = %d, want 400", code)
	}
	// Other band: no access at all.
	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("other band GET = %d", code)
	}
	if code := x.do("PUT", path, map[string]any{"rev": 2, "items": items}, nil); code != 404 {
		t.Fatalf("other band PUT = %d", code)
	}
	if code := x.do("POST", path+"/notes", map[string]any{"item": "a2", "text": "hoi"}, nil); code != 404 {
		t.Fatalf("other band note = %d", code)
	}

	// Notes: a song item's note is in the agenda and in the song's thread.
	var n1, n2 store.Comment
	if code := b.do("POST", path+"/notes", map[string]any{"item": "a1", "song": song, "section": "Refrein", "text": "  bridge te snel\r\n"}, &n1); code != 201 || n1.Body != "bridge te snel" || n1.AuthorName != "Bas" || n1.EventDay != "2026-12-20" {
		t.Fatalf("note = %d %+v", code, n1)
	}
	if code := a.do("POST", path+"/notes", map[string]any{"item": "a2", "text": "Anna kiest er drie"}, &n2); code != 201 {
		t.Fatalf("topic note = %d", code)
	}
	if code := a.do("POST", path+"/notes", map[string]any{"item": "a2", "text": "   "}, nil); code != 400 {
		t.Fatalf("empty note = %d", code)
	}
	a.do("GET", path, nil, &g)
	if len(g.Notes) != 2 {
		t.Fatalf("agenda notes = %+v", g.Notes)
	}
	var thread []store.Comment
	a.do("GET", "/api/comments?song="+itoa(song), nil, &thread)
	if len(thread) != 1 || thread[0].ID != n1.ID || thread[0].Section != "Refrein" || thread[0].Event != ev.ID {
		t.Fatalf("song thread = %+v", thread)
	}

	// Promote: the client saved a revision with the note; the note records it.
	var saved struct{ Rev int64 }
	if code := a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": "Title: Zon\n\n[Couplet]\nAm\nla la\n\n[Refrein]\n> bridge te snel\nC G\nla la la\n", "base": rev}, &saved); code != 200 {
		t.Fatalf("song save = %d", code)
	}
	var pc store.Comment
	if code := a.do("POST", "/api/comments/"+itoa(n1.ID)+"/promoted", map[string]any{"rev": saved.Rev}, &pc); code != 200 || pc.Promoted != saved.Rev {
		t.Fatalf("promoted = %d %+v", code, pc)
	}
	other, _ := mkSong(t, a, "Title: Ander\n")
	var orev struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(other), nil, &orev)
	if code := a.do("POST", "/api/comments/"+itoa(n1.ID)+"/promoted", map[string]any{"rev": orev.Rev}, nil); code != 400 {
		t.Fatalf("promoted with another song's revision = %d", code)
	}
	if code := a.do("POST", "/api/comments/"+itoa(n2.ID)+"/promoted", map[string]any{"rev": saved.Rev}, nil); code != 400 {
		t.Fatalf("promoted topic note = %d", code)
	}

	// Deleting the rehearsal drops its agenda and topic notes; song notes stay in the thread.
	if code := a.do("DELETE", "/api/planner/events/"+itoa(ev.ID), nil, nil); code != 204 {
		t.Fatalf("delete event = %d", code)
	}
	thread = nil
	a.do("GET", "/api/comments?song="+itoa(song), nil, &thread)
	if len(thread) != 1 || thread[0].Event != 0 {
		t.Fatalf("thread after event delete = %+v", thread)
	}
	if _, err := st.Comment(ctx, ws1, n2.ID); err != store.ErrNotFound {
		t.Fatalf("topic note survived: %v", err)
	}
	if code := a.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("agenda of deleted event = %d", code)
	}
}

func TestThreads(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	song, _ := mkSong(t, a, "Title: Zon\n")
	sp := "/api/comments?song=" + itoa(song)

	var c store.Comment
	if code := a.do("POST", "/api/comments", map[string]any{"song": song, "section": "Brug", "text": "Zullen we de brug halveren?"}, &c); code != 201 || c.AuthorName != "Anna" || c.Section != "Brug" {
		t.Fatalf("comment = %d %+v", code, c)
	}
	if code := a.do("POST", "/api/comments", map[string]any{"song": song, "text": ""}, nil); code != 400 {
		t.Fatalf("empty comment = %d", code)
	}
	// Only the author edits or deletes.
	if code := b.do("PUT", "/api/comments/"+itoa(c.ID), map[string]any{"text": "gekaapt"}, nil); code != 403 {
		t.Fatalf("B edits A's = %d", code)
	}
	if code := b.do("DELETE", "/api/comments/"+itoa(c.ID), nil, nil); code != 403 {
		t.Fatalf("B deletes A's = %d", code)
	}
	var e store.Comment
	if code := a.do("PUT", "/api/comments/"+itoa(c.ID), map[string]any{"text": "Brug halveren?"}, &e); code != 200 || e.Body != "Brug halveren?" || e.EditedAt == 0 {
		t.Fatalf("edit own = %d %+v", code, e)
	}

	// Unread: B has one, A (the author) none; reading clears it.
	counts := func(c *client) map[string]store.Talk {
		var m map[string]store.Talk
		c.do("GET", "/api/comments/counts", nil, &m)
		return m
	}
	if got := counts(b)[itoa(song)]; got.Unread != 1 || got.Comments != 1 {
		t.Fatalf("B counts = %+v", got)
	}
	if got := counts(a)[itoa(song)]; got.Unread != 0 {
		t.Fatalf("A counts = %+v", got)
	}
	var list []store.Comment
	b.do("GET", sp+"&seen=1", nil, &list)
	if len(list) != 1 || counts(b)[itoa(song)].Unread != 0 {
		t.Fatalf("after read = %+v %+v", list, counts(b))
	}
	time.Sleep(2 * time.Millisecond)
	var c2 store.Comment
	b.do("POST", "/api/comments", map[string]any{"song": song, "text": "Ja!"}, &c2)
	if got := counts(a)[itoa(song)]; got.Unread != 1 || got.Comments != 2 {
		t.Fatalf("A after B's reply = %+v", got)
	}
	if code := b.do("DELETE", "/api/comments/"+itoa(c2.ID), nil, nil); code != 204 {
		t.Fatalf("delete own = %d", code)
	}

	// Other band: sees nothing, can't post on the song, can't touch comments.
	var xl []store.Comment
	if code := x.do("GET", sp, nil, &xl); code != 200 || len(xl) != 0 {
		t.Fatalf("other band thread = %d %+v", code, xl)
	}
	if code := x.do("POST", "/api/comments", map[string]any{"song": song, "text": "hoi"}, nil); code != 404 {
		t.Fatalf("other band comment = %d", code)
	}
	if code := x.do("PUT", "/api/comments/"+itoa(c.ID), map[string]any{"text": "hoi"}, nil); code != 404 {
		t.Fatalf("other band edit = %d", code)
	}
	if len(counts(x)) != 0 {
		t.Fatalf("other band counts = %+v", counts(x))
	}
}

func TestPolls(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	c := joined(t, ts, st, ws1, "Cor")
	x := joined(t, ts, st, ws2, "X")
	song, _ := mkSong(t, a, "Title: Zon\n")

	mk := func(body map[string]any) store.Poll {
		t.Helper()
		var p store.Poll
		if code := a.do("POST", "/api/polls", body, &p); code != 201 {
			t.Fatalf("create poll = %d", code)
		}
		return p
	}
	vote := func(cl *client, p store.Poll, choice int) (int, store.Poll) {
		var out store.Poll
		code := cl.do("POST", "/api/polls/"+itoa(p.ID)+"/vote", map[string]any{"choice": choice}, &out)
		return code, out
	}
	for name, body := range map[string]map[string]any{
		"one option":          {"question": "?", "quorum": "meerderheid", "options": []map[string]any{{"label": "Ja"}}},
		"bad quorum":          {"question": "?", "quorum": "half", "options": []map[string]any{{"label": "Ja"}, {"label": "Nee"}}},
		"status without song": {"question": "?", "quorum": "meerderheid", "options": []map[string]any{{"label": "Ja", "status": "oefenen"}, {"label": "Nee"}}},
		"unknown status":      {"song": song, "question": "?", "quorum": "meerderheid", "options": []map[string]any{{"label": "Ja", "status": "later"}, {"label": "Nee"}}},
	} {
		if code := a.do("POST", "/api/polls", body, nil); code != 400 {
			t.Fatalf("%s = %d, want 400", name, code)
		}
	}

	// Majority of 3 = 2 votes for one option.
	p := mk(map[string]any{"song": song, "question": "Dit nummer naar Oefenen?", "quorum": "meerderheid",
		"options": []map[string]any{{"label": "Ja", "status": "oefenen"}, {"label": "Nee"}}})
	if p.Members != 3 || p.ClosedAt != 0 || p.SongTitle != "Zon" {
		t.Fatalf("new poll = %+v", p)
	}
	if code, _ := vote(a, p, 5); code != 400 {
		t.Fatalf("vote for a missing option = %d", code)
	}
	vote(a, p, 0)
	code, got := vote(a, p, 1) // a second vote changes it, never counts twice
	if code != 200 || len(got.Votes) != 1 || got.Votes[0].Choice != 1 || got.ClosedAt != 0 {
		t.Fatalf("changed vote = %d %+v", code, got)
	}
	if _, got = vote(b, p, 0); got.ClosedAt != 0 {
		t.Fatalf("1-1 closed: %+v", got)
	}
	if code, _ := vote(x, p, 0); code != 404 {
		t.Fatalf("other band vote = %d", code)
	}
	if _, got = vote(c, p, 0); got.ClosedAt == 0 || got.ClosedBy != "quorum" || got.Result == nil || *got.Result != 0 {
		t.Fatalf("2 of 3 did not close: %+v", got)
	}
	if code, _ := vote(b, p, 1); code != 409 {
		t.Fatalf("vote on a closed poll = %d", code)
	}
	// Applying the status: the first client to report it wins.
	if code := b.do("POST", "/api/polls/"+itoa(p.ID)+"/applied", nil, nil); code != 200 {
		t.Fatalf("applied = %d", code)
	}
	if code := c.do("POST", "/api/polls/"+itoa(p.ID)+"/applied", nil, nil); code != 409 {
		t.Fatalf("applied twice = %d", code)
	}

	// Everyone: closes only when all three voted; a tie has no winner.
	all := mk(map[string]any{"question": "Welke take?", "quorum": "iedereen", "options": []map[string]any{{"label": "A"}, {"label": "B"}, {"label": "C"}}})
	vote(a, all, 0)
	if _, got = vote(b, all, 0); got.ClosedAt != 0 {
		t.Fatalf("everyone-poll closed early: %+v", got)
	}
	if _, got = vote(c, all, 1); got.ClosedAt == 0 || *got.Result != 0 {
		t.Fatalf("everyone-poll = %+v", got)
	}
	tie := mk(map[string]any{"question": "A of B?", "quorum": "iedereen", "options": []map[string]any{{"label": "A"}, {"label": "B"}}})
	vote(a, tie, 0)
	vote(b, tie, 1)
	// Cor leaves the band: now everyone (2) has voted, and it is a tie.
	cid := meID(c)
	if code := a.do("DELETE", "/api/members/"+itoa(cid), nil, nil); code != 204 {
		t.Fatalf("remove member = %d", code)
	}
	var open []store.Poll
	a.do("GET", "/api/polls?open=1", nil, &open)
	if len(open) != 0 {
		t.Fatalf("open after member left = %+v", open)
	}
	got, _ = st.Poll(ctx, ws1, tie.ID)
	if got.ClosedAt == 0 || got.Result != nil || got.Members != 2 {
		t.Fatalf("tie = %+v", got)
	}

	// Deadline passed: closes on the next look, plurality wins.
	dl := mk(map[string]any{"question": "Later?", "quorum": "iedereen", "deadline": time.Now().Add(time.Hour).Unix(), "options": []map[string]any{{"label": "Ja"}, {"label": "Nee"}}})
	vote(b, dl, 1)
	st.DB.Exec(`UPDATE polls SET deadline = ? WHERE id = ?`, time.Now().Add(-time.Minute).Unix(), dl.ID)
	var list []store.Poll
	b.do("GET", "/api/polls", nil, &list)
	for _, q := range list {
		if q.ID == dl.ID && (q.ClosedBy != "deadline" || *q.Result != 1) {
			t.Fatalf("deadline poll = %+v", q)
		}
	}
	// By hand; only the maker deletes; the other band sees none.
	hand := mk(map[string]any{"question": "Pizza?", "quorum": "meerderheid", "options": []map[string]any{{"label": "Ja"}, {"label": "Nee"}}})
	var hp store.Poll
	if code := b.do("POST", "/api/polls/"+itoa(hand.ID)+"/close", nil, &hp); code != 200 || hp.ClosedBy != "hand" || hp.Result != nil {
		t.Fatalf("close by hand = %d %+v", code, hp)
	}
	if code := b.do("DELETE", "/api/polls/"+itoa(hand.ID), nil, nil); code != 403 {
		t.Fatalf("B deletes A's poll = %d", code)
	}
	if code := a.do("DELETE", "/api/polls/"+itoa(hand.ID), nil, nil); code != 204 {
		t.Fatalf("A deletes own poll = %d", code)
	}
	var xl []store.Poll
	if x.do("GET", "/api/polls", nil, &xl); len(xl) != 0 {
		t.Fatalf("other band polls = %+v", xl)
	}
	var counts map[string]store.Talk
	a.do("GET", "/api/comments/counts", nil, &counts)
	if counts[itoa(song)].Polls != 0 {
		t.Fatalf("open polls on the song = %+v", counts)
	}
}

func TestPollOutcome(t *testing.T) {
	for _, c := range []struct {
		counts  []int
		members int
		quorum  string
		done    bool
		win     int
	}{
		{[]int{1, 0}, 3, "meerderheid", false, -1},
		{[]int{2, 0}, 3, "meerderheid", true, 0},
		{[]int{2, 2}, 4, "meerderheid", true, -1}, // everyone voted, no majority
		{[]int{2, 1}, 4, "meerderheid", false, -1},
		{[]int{0, 3}, 4, "meerderheid", true, 1},
		{[]int{2, 0}, 3, "iedereen", false, -1},
		{[]int{2, 1}, 3, "iedereen", true, 0},
		{[]int{1, 1, 1}, 3, "iedereen", true, -1},
		{[]int{0, 0}, 0, "iedereen", false, -1},
	} {
		done, win := store.PollOutcome(c.counts, c.members, c.quorum)
		if done != c.done || win != c.win {
			t.Errorf("%v of %d %s = %v %d, want %v %d", c.counts, c.members, c.quorum, done, win, c.done, c.win)
		}
	}
	for path, want := range map[string]string{"/api/agenda/3": "agenda", "/api/comments/4/promoted": "comments", "/api/polls/1/vote": "polls"} {
		if got := topicOf(path); got != want {
			t.Errorf("topicOf(%s) = %q", path, got)
		}
	}
}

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
	// The song item's notes are a thread on the song; the topic's a band thread titled after it.
	st1 := threadsOf(t, a, "?song="+itoa(song))
	if len(st1) != 1 || st1[0].Title != "Repetitienotities" || st1[0].Section != "Refrein" || st1[0].Event != ev.ID || st1[0].Item != "a1" || n1.Conv != st1[0].ID {
		t.Fatalf("song threads = %+v", st1)
	}
	if ms := messagesOf(t, a, st1[0].ID); len(ms) != 1 || ms[0].ID != n1.ID || ms[0].Section != "Refrein" || ms[0].Event != ev.ID {
		t.Fatalf("song thread messages = %+v", ms)
	}
	all := threadsOf(t, b, "")
	if len(all) != 2 || all[0].Title != "Nieuwe covers kiezen" || all[0].Song != 0 || all[0].Unread != 1 || all[1].Unread != 0 {
		t.Fatalf("band threads = %+v", all)
	}
	var n3 store.Comment
	if code := b.do("POST", path+"/notes", map[string]any{"item": "a2", "text": "Bas ook een"}, &n3); code != 201 || n3.Conv != n2.Conv {
		t.Fatalf("second topic note = %d %+v (thread %d)", code, n3, n2.Conv)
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
	if ms := messagesOf(t, a, st1[0].ID); len(ms) != 1 || ms[0].Event != 0 {
		t.Fatalf("song thread after event delete = %+v", ms)
	}
	if code := a.do("GET", "/api/threads/"+itoa(n2.Conv), nil, nil); code != 404 {
		t.Fatalf("topic thread after event delete = %d", code)
	}
	if _, err := st.Comment(ctx, store.Member{Workspace: store.Workspace{ID: ws1}}, n2.ID); err != store.ErrNotFound {
		t.Fatalf("topic note survived: %v", err)
	}
	if code := a.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("agenda of deleted event = %d", code)
	}
}

func threadsOf(t *testing.T, c *client, q string) []store.Thread {
	t.Helper()
	var ts []store.Thread
	if code := c.do("GET", "/api/threads"+q, nil, &ts); code != 200 {
		t.Fatalf("GET /api/threads%s = %d", q, code)
	}
	return ts
}

func messagesOf(t *testing.T, c *client, id int64) []store.Comment {
	t.Helper()
	var out struct {
		Thread   store.Thread
		Messages []store.Comment
	}
	if code := c.do("GET", "/api/threads/"+itoa(id), nil, &out); code != 200 {
		t.Fatalf("GET thread %d = %d", id, code)
	}
	return out.Messages
}

func mkThread(t *testing.T, c *client, body map[string]any) store.Thread {
	t.Helper()
	var th store.Thread
	if code := c.do("POST", "/api/threads", body, &th); code != 201 {
		t.Fatalf("create thread %v = %d", body, code)
	}
	return th
}

type talkRes struct {
	Songs  map[string]store.Talk
	Unread int
}

func TestThreads(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	song, _ := mkSong(t, a, "Title: Zon\n\n[Brug]\nC\nla\n")
	xsong, _ := mkSong(t, x, "Title: Elders\n")
	var setlist struct{ ID int64 }
	if code := a.do("POST", "/api/setlists", map[string]any{"name": "Zaterdag"}, &setlist); code != 201 {
		t.Fatalf("setlist = %d", code)
	}

	for name, body := range map[string]map[string]any{
		"no title":          {"text": "hoi"},
		"section, no song":  {"title": "Brug", "section": "Brug"},
		"bad kind":          {"title": "x", "kind": "poll"},
		"link on a topic":   {"title": "x", "link": "https://example.com"},
		"drop without song": {"title": "x", "kind": "drop"},
		"bad link":          {"title": "x", "kind": "add", "link": "javascript:alert(1)"},
	} {
		if code := a.do("POST", "/api/threads", body, nil); code != 400 {
			t.Fatalf("%s = %d, want 400", name, code)
		}
	}
	for name, body := range map[string]map[string]any{
		"other band's song":  {"title": "x", "song": xsong},
		"other band setlist": {"title": "x", "setlist": 9999},
		"unknown rehearsal":  {"title": "x", "event": 9999},
	} {
		if code := a.do("POST", "/api/threads", body, nil); code != 404 {
			t.Fatalf("%s = %d, want 404", name, code)
		}
	}

	// A band-wide thread, a song+section thread, a setlist thread.
	band := mkThread(t, a, map[string]any{"title": "Wie zingt het tweede couplet", "text": "Ik wil wel"})
	if band.Kind != "topic" || band.Messages != 1 || band.Creator != "Anna" || band.Unread != 0 || band.LastBody != "Ik wil wel" || band.LastBy != "Anna" || band.LastMember != band.CreatedBy {
		t.Fatalf("band thread = %+v", band)
	}
	time.Sleep(2 * time.Millisecond)
	brug := mkThread(t, a, map[string]any{"title": "Brug tempo", "song": song, "section": "Brug"})
	time.Sleep(2 * time.Millisecond)
	set := mkThread(t, b, map[string]any{"title": "Volgorde", "setlist": setlist.ID})
	if brug.SongTitle != "Zon" || brug.Section != "Brug" || set.SetlistName != "Zaterdag" {
		t.Fatalf("anchors = %+v %+v", brug, set)
	}

	// B: newest activity first; A's two threads are new (one has an unread message).
	got := threadsOf(t, b, "")
	if len(got) != 3 || got[0].ID != set.ID || got[1].ID != brug.ID || got[2].ID != band.ID {
		t.Fatalf("order = %+v", got)
	}
	if got[0].Unread != 0 || got[1].Unread != 1 || got[2].Unread != 1 {
		t.Fatalf("unread = %d %d %d", got[0].Unread, got[1].Unread, got[2].Unread)
	}
	if s := threadsOf(t, b, "?song="+itoa(song)); len(s) != 1 || s[0].ID != brug.ID {
		t.Fatalf("song threads = %+v", s)
	}
	var tc talkRes
	b.do("GET", "/api/threads/counts", nil, &tc)
	if c := tc.Songs[itoa(song)]; c.Threads != 1 || c.Unread != 1 || c.Comments != 0 || tc.Unread != 2 {
		t.Fatalf("B counts = %+v", tc)
	}
	// Reading clears it; a reply makes it unread for A and moves it to the top.
	b.do("GET", "/api/threads/"+itoa(band.ID)+"?seen=1", nil, nil)
	var c2 store.Comment
	if code := b.do("POST", "/api/threads/"+itoa(band.ID)+"/messages", map[string]any{"text": "  Ik ook\r\n"}, &c2); code != 201 || c2.Body != "Ik ook" || c2.Conv != band.ID {
		t.Fatalf("reply = %d %+v", code, c2)
	}
	if code := b.do("POST", "/api/threads/"+itoa(band.ID)+"/messages", map[string]any{"text": " "}, nil); code != 400 {
		t.Fatalf("empty reply = %d", code)
	}
	got = threadsOf(t, b, "")
	if got[0].ID != band.ID || got[0].Unread != 0 || got[0].Messages != 2 {
		t.Fatalf("B after reply = %+v", got[0])
	}
	if got := threadsOf(t, a, ""); got[0].ID != band.ID || got[0].Unread != 1 {
		t.Fatalf("A after B's reply = %+v", got[0])
	}
	// A message on a song thread carries the song and section (for promoting it).
	var sc store.Comment
	b.do("POST", "/api/threads/"+itoa(brug.ID)+"/messages", map[string]any{"text": "Halveren?"}, &sc)
	if sc.Song != song || sc.Section != "Brug" {
		t.Fatalf("song message = %+v", sc)
	}

	// Only the author edits or deletes a message.
	if code := a.do("PUT", "/api/comments/"+itoa(c2.ID), map[string]any{"text": "gekaapt"}, nil); code != 403 {
		t.Fatalf("A edits B's = %d", code)
	}
	if code := a.do("DELETE", "/api/comments/"+itoa(c2.ID), nil, nil); code != 403 {
		t.Fatalf("A deletes B's = %d", code)
	}
	var e store.Comment
	if code := b.do("PUT", "/api/comments/"+itoa(c2.ID), map[string]any{"text": "Ik ook!"}, &e); code != 200 || e.Body != "Ik ook!" || e.EditedAt == 0 {
		t.Fatalf("edit own = %d %+v", code, e)
	}
	// Anyone renames a thread; only its starter deletes it, and only while nobody else wrote.
	var rn store.Thread
	if code := b.do("PUT", "/api/threads/"+itoa(band.ID), map[string]any{"title": "Tweede couplet: wie zingt?"}, &rn); code != 200 || rn.Title != "Tweede couplet: wie zingt?" {
		t.Fatalf("rename = %d %+v", code, rn)
	}
	if code := b.do("DELETE", "/api/threads/"+itoa(band.ID), nil, nil); code != 403 {
		t.Fatalf("B deletes A's thread = %d", code)
	}
	if code := a.do("DELETE", "/api/threads/"+itoa(band.ID), nil, nil); code != 409 {
		t.Fatalf("delete with others' messages = %d", code)
	}
	if code := b.do("DELETE", "/api/threads/"+itoa(set.ID), nil, nil); code != 204 {
		t.Fatalf("delete own empty thread = %d", code)
	}

	// Other band: sees nothing, touches nothing.
	if xl := threadsOf(t, x, ""); len(xl) != 0 {
		t.Fatalf("other band threads = %+v", xl)
	}
	for _, r := range []struct{ method, path string }{
		{"GET", "/api/threads/" + itoa(band.ID)},
		{"POST", "/api/threads/" + itoa(band.ID) + "/messages"},
		{"PUT", "/api/threads/" + itoa(band.ID)},
		{"PUT", "/api/comments/" + itoa(c2.ID)},
	} {
		if code := x.do(r.method, r.path, map[string]any{"text": "hoi", "title": "hoi"}, nil); code != 404 {
			t.Fatalf("other band %s %s = %d", r.method, r.path, code)
		}
	}
	tc = talkRes{}
	x.do("GET", "/api/threads/counts", nil, &tc)
	if len(tc.Songs) != 0 || tc.Unread != 0 {
		t.Fatalf("other band counts = %+v", tc)
	}
}

func TestProposals(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	c := joined(t, ts, st, ws1, "Cor")
	x := joined(t, ts, st, ws2, "X")
	vote := func(cl *client, th store.Thread, choice string) (int, store.Thread) {
		var out store.Thread
		code := cl.do("POST", "/api/threads/"+itoa(th.ID)+"/vote", map[string]any{"choice": choice}, &out)
		return code, out
	}
	songTitles := func(q string) map[string]store.SongInfo {
		var ss []store.SongInfo
		a.do("GET", "/api/songs"+q, nil, &ss)
		out := map[string]store.SongInfo{}
		for _, s := range ss {
			out[s.Title] = s
		}
		return out
	}

	// Add a new song: 2 of 3 say ja → accepted; one click makes the song.
	add := mkThread(t, a, map[string]any{"kind": "add", "title": "Vlinder", "artist": "De Rups", "link": "https://example.com/vlinder", "text": "Lekker nummer"})
	if add.Kind != "add" || add.Members != 3 || add.Result != "open" || add.Link != "https://example.com/vlinder" || len(add.Votes) != 0 {
		t.Fatalf("add proposal = %+v", add)
	}
	if code, _ := vote(a, add, "misschien"); code != 400 {
		t.Fatalf("bad choice = %d", code)
	}
	if code, _ := vote(x, add, "ja"); code != 404 {
		t.Fatalf("other band vote = %d", code)
	}
	topic := mkThread(t, a, map[string]any{"title": "Gewoon praten"})
	if code, _ := vote(a, topic, "ja"); code != 400 {
		t.Fatalf("vote on a topic = %d", code)
	}
	if code := c.do("POST", "/api/threads/"+itoa(add.ID)+"/apply", nil, nil); code != 409 {
		t.Fatalf("apply before anyone voted = %d", code)
	}
	// Silence counts nothing (band leader's decision, 23 Dec 2026): the
	// standing is the votes given, so one nee rejects it for now…
	if _, got := vote(a, add, "nee"); got.Result != "verworpen" || got.ClosedAt != 0 {
		t.Fatalf("one nee of 3 = %+v", got)
	}
	code, got := vote(a, add, "ja") // a second vote changes it
	if code != 200 || len(got.Votes) != 1 || got.Votes[0].Choice != "ja" || got.Votes[0].Name != "Anna" || got.Result != "aangenomen" {
		t.Fatalf("changed vote = %d %+v", code, got)
	}
	// Who has not voted yet: the other lids, by name, for everyone in the band.
	if len(got.Waiting) != 2 || got.Waiting[0].Name != "Bas" || got.Waiting[1].Name != "Cor" {
		t.Fatalf("waiting = %+v", got.Waiting)
	}
	var listed []store.Thread
	c.do("GET", "/api/threads", nil, &listed)
	for _, l := range listed {
		if l.ID == add.ID && len(l.Waiting) != 2 {
			t.Fatalf("waiting in the list = %+v", l.Waiting)
		}
	}
	// …and the vote stays open for the others until someone carries it out.
	if _, got = vote(b, add, "nee"); got.Result != "open" || len(got.Waiting) != 1 {
		t.Fatalf("1 ja 1 nee of 3 = %+v", got)
	}
	if code := c.do("POST", "/api/threads/"+itoa(add.ID)+"/apply", nil, nil); code != 409 {
		t.Fatalf("apply on a tie = %d", code)
	}
	if _, got = vote(b, add, "ja"); got.Result != "aangenomen" || got.ClosedAt != 0 {
		t.Fatalf("2 of 3 ja = %+v", got)
	}
	// One Kiezen route: the proposal is a song on Suggestie from the start;
	// the vote alone does not move it.
	if v := songTitles("")["Vlinder"]; v.ID != add.Song || v.Status != "suggestie" {
		t.Fatalf("the vote applied itself, or no song on suggestie: %+v", v)
	}
	var ap store.Thread
	if code := c.do("POST", "/api/threads/"+itoa(add.ID)+"/apply", nil, &ap); code != 200 || ap.Outcome != "applied" || ap.Closer != "Cor" || ap.Song == 0 {
		t.Fatalf("apply = %d %+v", code, ap)
	}
	v := songTitles("")["Vlinder"]
	if v.ID != ap.Song || v.Status != "uitzoeken" || v.Artist != "De Rups" {
		t.Fatalf("new song = %+v", v)
	}
	var doc struct{ Body string }
	a.do("GET", "/api/songs/"+itoa(v.ID), nil, &doc)
	if doc.Body != "Title: Vlinder\nArtist: De Rups\nLink: https://example.com/vlinder\n" {
		t.Fatalf("new song body = %q", doc.Body)
	}
	if code := b.do("POST", "/api/threads/"+itoa(add.ID)+"/apply", nil, nil); code != 409 {
		t.Fatalf("apply twice = %d", code)
	}
	if code, _ := vote(c, add, "nee"); code != 409 {
		t.Fatalf("vote on a closed proposal = %d", code)
	}
	if ap.Waiting != nil {
		t.Fatalf("a closed proposal waits on nobody: %+v", ap.Waiting)
	}

	// A song put on Suggestie by a lid gets its proposal at once; a second
	// proposal for it is a conflict. Applying moves it to uitzoeken.
	sug, _ := mkSong(t, a, "Title: Maan\n")
	a.do("PATCH", "/api/songs/"+itoa(sug), map[string]any{"status": "suggestie"}, nil)
	if code := b.do("POST", "/api/threads", map[string]any{"kind": "add", "title": "Maan", "song": sug}, nil); code != 409 {
		t.Fatalf("a second proposal for a suggestie = %d", code)
	}
	ths := threadsOf(t, a, "?song="+itoa(sug))
	if len(ths) != 1 || ths[0].Kind != "add" || ths[0].ClosedAt != 0 {
		t.Fatalf("the suggestie's proposal = %+v", ths)
	}
	add2 := ths[0]
	vote(a, add2, "ja")
	vote(b, add2, "ja")
	if code := a.do("POST", "/api/threads/"+itoa(add2.ID)+"/apply", nil, nil); code != 200 || songTitles("")["Maan"].Status != "uitzoeken" {
		t.Fatalf("apply on an existing song = %d %+v", code, songTitles("")["Maan"])
	}

	// Drop: rejected (1 nee, the others silent) → can't apply, can close; a later one is accepted and archives.
	zon, _ := mkSong(t, a, "Title: Zon\n")
	drop := mkThread(t, a, map[string]any{"kind": "drop", "title": "Zon eruit?", "song": zon})
	if _, got = vote(b, drop, "nee"); got.Result != "verworpen" {
		t.Fatalf("1 nee of 3 = %+v", got)
	}
	if code := a.do("POST", "/api/threads/"+itoa(drop.ID)+"/apply", nil, nil); code != 409 {
		t.Fatalf("apply a rejected proposal = %d", code)
	}
	var cl store.Thread
	if code := a.do("POST", "/api/threads/"+itoa(drop.ID)+"/close", nil, &cl); code != 200 || cl.Outcome != "closed" {
		t.Fatalf("close = %d %+v", code, cl)
	}
	if code := a.do("POST", "/api/threads/"+itoa(topic.ID)+"/close", nil, nil); code != 400 {
		t.Fatalf("close a topic = %d", code)
	}
	drop2 := mkThread(t, b, map[string]any{"kind": "drop", "title": "Toch Zon eruit", "song": zon})
	var tc talkRes
	a.do("GET", "/api/threads/counts", nil, &tc)
	if tc.Songs[itoa(zon)].Proposals != 1 || tc.Songs[itoa(zon)].Threads != 2 {
		t.Fatalf("counts on the song = %+v", tc.Songs[itoa(zon)])
	}
	vote(a, drop2, "ja")
	vote(b, drop2, "neutraal")
	if _, got = vote(c, drop2, "ja"); got.Result != "aangenomen" {
		t.Fatalf("drop votes = %+v", got)
	}
	if code := c.do("POST", "/api/threads/"+itoa(drop2.ID)+"/apply", nil, nil); code != 200 {
		t.Fatalf("apply drop = %d", code)
	}
	if _, in := songTitles("")["Zon"]; in {
		t.Fatal("archived song still in the repertoire")
	}
	arch := songTitles("?archived=1")
	if arch["Zon"].Archived == 0 || len(arch) != 1 {
		t.Fatalf("archive = %+v", arch)
	}
	if code := a.do("GET", "/api/songs/"+itoa(zon), nil, nil); code != 200 {
		t.Fatalf("archived song by id = %d", code)
	}
	if th := threadsOf(t, a, "?song="+itoa(zon)); len(th) != 2 || !th[0].SongArchived {
		t.Fatalf("threads of an archived song = %+v", th)
	}
	if code := a.do("POST", "/api/threads", map[string]any{"kind": "drop", "title": "Nog eens", "song": zon}, nil); code != 409 {
		t.Fatalf("drop an archived song = %d", code)
	}
	// Anyone brings it back.
	if code := c.do("PUT", "/api/songs/"+itoa(zon)+"/archived", map[string]any{"archived": false}, nil); code != 200 || songTitles("")["Zon"].ID != zon {
		t.Fatalf("restore = %d", code)
	}
	if code := x.do("PUT", "/api/songs/"+itoa(zon)+"/archived", map[string]any{"archived": true}, nil); code != 404 {
		t.Fatalf("other band archives = %d", code)
	}

	// A member leaves: their vote no longer counts, and fewer members can vote.
	open := mkThread(t, a, map[string]any{"kind": "add", "title": "Ster"})
	vote(a, open, "ja")
	vote(c, open, "nee")
	if code := a.do("DELETE", "/api/members/"+itoa(meID(c)), nil, nil); code != 204 {
		t.Fatalf("remove member = %d", code)
	}
	if th := threadsOf(t, a, ""); th[0].ID != open.ID || th[0].Members != 2 || len(th[0].Votes) != 1 || th[0].Result != "aangenomen" {
		t.Fatalf("after a member left = %+v", th[0])
	}
}

func TestProposalResult(t *testing.T) {
	for _, c := range []struct {
		ja, nee, neutraal, members int
		want                       string
	}{
		// Silence counts nothing: only the votes given decide the standing.
		{0, 0, 0, 3, "open"},
		{1, 0, 0, 3, "aangenomen"},
		{2, 0, 0, 3, "aangenomen"},
		{2, 1, 0, 4, "aangenomen"},
		{2, 1, 1, 4, "aangenomen"},
		{1, 0, 3, 4, "aangenomen"}, // nobody objects, one wants it
		{0, 1, 0, 5, "verworpen"},
		{1, 1, 0, 4, "open"},       // a tie waits for the others
		{0, 0, 1, 3, "open"},       // only maakt niet uit so far
		{2, 2, 0, 4, "verworpen"},  // everyone voted: a tie does not carry
		{0, 0, 3, 3, "verworpen"},  // everyone voted, nobody wants it
		{0, 2, 0, 3, "verworpen"},
		{0, 0, 0, 0, "verworpen"},
	} {
		if got := store.ProposalResult(c.ja, c.nee, c.neutraal, c.members); got != c.want {
			t.Errorf("%d ja %d nee %d neutraal of %d = %s, want %s", c.ja, c.nee, c.neutraal, c.members, got, c.want)
		}
	}
}

// Conversation paths are not announced to the poster's whole band by the
// middleware: their handlers ping the conversation's audience (talk.go).
func TestOverlegTopics(t *testing.T) {
	for path, want := range map[string]string{"/api/agenda/3": "agenda", "/api/comments/4/promoted": "", "/api/threads/1/vote": "", "/api/convs/1/messages": "",
		"/api/messages/2/reactions": "", "/api/spaces/1/leave": "", "/api/polls/1/vote": ""} {
		if got := topicOf(path); got != want {
			t.Errorf("topicOf(%s) = %q", path, got)
		}
	}
}

// Open agenda items move only to the next confirmed rehearsal; items carried
// to a rehearsal that is cancelled later count as open again.
func TestAgendaCarryTarget(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	slug := slugOf(t, st, ws)
	a := joined(t, ts, st, ws, "Lars")

	ev := mkEvent(t, a, "2027-02-02", "avond", "repetitie")
	var proposed, option store.Event
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2027-02-09", "part": "avond", "kind": "repetitie", "state": "voorstel"}, &proposed); code != 201 {
		t.Fatalf("proposed = %d", code)
	}
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2027-02-12", "part": "avond", "kind": "repetitie", "state": "optie"}, &option); code != 201 {
		t.Fatalf("option = %d", code)
	}
	path := "/api/agenda/" + itoa(ev.ID)
	var g struct {
		agendaRes
		Pending  *store.Event
		Returned []int64
	}
	if code := a.do("GET", path, nil, &g); code != 200 || g.Next != nil || g.Pending == nil || g.Pending.ID != proposed.ID {
		t.Fatalf("only proposed rehearsals: %d next=%+v pending=%+v", code, g.Next, g.Pending)
	}

	confirmed := mkEvent(t, a, "2027-02-16", "avond", "repetitie")
	cancelled := mkEvent(t, a, "2027-02-05", "avond", "repetitie")
	if code := setState(t, a, slug, &cancelled, "geschrapt"); code != 200 {
		t.Fatalf("cancel = %d", code)
	}
	if code := a.do("GET", path, nil, &g); code != 200 || g.Next == nil || g.Next.ID != confirmed.ID || g.Pending == nil || g.Pending.ID != proposed.ID {
		t.Fatalf("next confirmed: next=%+v pending=%+v", g.Next, g.Pending)
	}

	// Items carried to the confirmed one, which is cancelled later: returned.
	items := []map[string]any{{"id": "a1", "topic": "Setlijst", "moved": confirmed.ID}, {"id": "a2", "topic": "Kabels", "done": true}}
	if code := a.do("PUT", path, map[string]any{"rev": 0, "items": items}, &g); code != 200 || len(g.Returned) != 0 {
		t.Fatalf("save = %d returned=%v", code, g.Returned)
	}
	if code := a.do("POST", path+"/notes", map[string]any{"item": "a1", "text": "eerst kiezen"}, nil); code != 201 {
		t.Fatalf("source note = %d", code)
	}
	cpath := "/api/agenda/" + itoa(confirmed.ID)
	if code := a.do("PUT", cpath, map[string]any{"rev": 0, "items": []map[string]any{{"id": "c1", "topic": "Setlijst", "from": ev.ID}}}, nil); code != 200 {
		t.Fatalf("target agenda = %d", code)
	}
	if code := a.do("POST", cpath+"/notes", map[string]any{"item": "c1", "text": "bij de geschrapte"}, nil); code != 201 {
		t.Fatalf("target note = %d", code)
	}
	if code := setState(t, a, slug, &confirmed, "geschrapt"); code != 200 {
		t.Fatalf("cancel confirmed = %d", code)
	}
	if code := a.do("GET", path, nil, &g); code != 200 || len(g.Returned) != 1 || g.Returned[0] != confirmed.ID || g.Next != nil {
		t.Fatalf("after cancelling the target: returned=%v next=%+v", g.Returned, g.Next)
	}
	later := mkEvent(t, a, "2027-02-23", "avond", "repetitie")
	if code := a.do("GET", path, nil, &g); code != 200 || g.Next == nil || g.Next.ID != later.ID {
		t.Fatalf("items move on to %d, next=%+v", later.ID, g.Next)
	}

	// The next confirmed rehearsal lists the returned item with its notes:
	// the one at the cancelled rehearsal first, then the source's.
	type bounced struct {
		Source store.Event
		Items  []agendaItem
		Notes  map[string][]store.Comment
	}
	var lg struct {
		agendaRes
		Bounced []bounced
	}
	if code := a.do("GET", "/api/agenda/"+itoa(later.ID), nil, &lg); code != 200 || len(lg.Bounced) != 1 {
		t.Fatalf("bounced on the next confirmed = %d %+v", code, lg.Bounced)
	}
	b := lg.Bounced[0]
	if b.Source.ID != ev.ID || len(b.Items) != 1 || b.Items[0].ID != "a1" || b.Items[0].Topic != "Setlijst" {
		t.Fatalf("bounced group = %+v", b)
	}
	if ns := b.Notes["a1"]; len(ns) != 2 || ns[0].Body != "bij de geschrapte" || ns[1].Body != "eerst kiezen" {
		t.Fatalf("bounced notes = %+v", ns)
	}
	// Not on a proposal, nor on the source itself.
	if code := a.do("GET", "/api/agenda/"+itoa(proposed.ID), nil, &lg); code != 200 || len(lg.Bounced) != 0 {
		t.Fatalf("bounced on a proposal = %+v", lg.Bounced)
	}
	// Taken over on the next agenda: no longer listed apart.
	if code := a.do("PUT", "/api/agenda/"+itoa(later.ID), map[string]any{"rev": 0, "items": []map[string]any{{"id": "n1", "topic": "setlijst ", "from": ev.ID}}}, &lg); code != 200 || len(lg.Bounced) != 0 {
		t.Fatalf("after taking it over = %d %+v", code, lg.Bounced)
	}
}

// A carried-over item brings the notes written under it at the rehearsals
// it came from (U97b), following the chain back, and the agenda names the
// last rehearsal's counts for the "vorige keer" line. Only live notes of the
// same band travel; a forged From that points at another band finds nothing.
func TestCarriedNotes(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	fan := joined(t, ts, st, ws1, "Fan")
	setTierDB(t, st, fan, store.TierAanhang)
	sub := joined(t, ts, st, ws1, "Sub")
	setTierDB(t, st, sub, store.TierInvaller)
	x := joined(t, ts, st, ws2, "X")

	song, _ := mkSong(t, a, "Title: Zon\n\n[Brug]\nAm\nla la\n")
	r1 := mkEvent(t, a, "2026-12-03", "avond", "repetitie")
	r2 := mkEvent(t, a, "2026-12-10", "avond", "repetitie")
	r3 := mkEvent(t, a, "2026-12-17", "avond", "repetitie")
	put := func(c *client, ev store.Event, rev int64, items []map[string]any) agendaRes {
		t.Helper()
		var g agendaRes
		if code := c.do("PUT", "/api/agenda/"+itoa(ev.ID), map[string]any{"rev": rev, "items": items}, &g); code != 200 {
			t.Fatalf("save agenda %d = %d", ev.ID, code)
		}
		return g
	}
	note := func(c *client, ev store.Event, item string, song int64, text string) store.Comment {
		t.Helper()
		var n store.Comment
		if code := c.do("POST", "/api/agenda/"+itoa(ev.ID)+"/notes", map[string]any{"item": item, "song": song, "section": "Brug", "text": text}, &n); code != 201 {
			t.Fatalf("note = %d", code)
		}
		return n
	}
	type carried struct {
		Carried map[string][]store.Comment
		Prev    *store.PrevAgenda
	}
	get := func(c *client, ev store.Event) (int, carried) {
		var g carried
		return c.do("GET", "/api/agenda/"+itoa(ev.ID), nil, &g), g
	}

	// The first rehearsal: two members write under the song item, one under
	// a topic; one item is done. Then the open ones go to the next rehearsal.
	put(a, r1, 0, []map[string]any{{"id": "s1", "song": song, "section": "Brug"}, {"id": "t1", "topic": "Setlijst"}, {"id": "d1", "topic": "Koffie", "done": true}})
	note(a, r1, "s1", song, "brug te snel")
	gone := note(b, r1, "s1", song, "weg ermee")
	note(b, r1, "s1", song, "wissel F#m te laat")
	note(a, r1, "t1", 0, "drie nummers kiezen")
	note(a, r1, "d1", 0, "zwart")
	if code := b.do("DELETE", "/api/comments/"+itoa(gone.ID), nil, nil); code != 200 && code != 204 {
		t.Fatalf("delete note = %d", code)
	}
	put(a, r1, 1, []map[string]any{{"id": "s1", "song": song, "section": "Brug", "moved": r2.ID}, {"id": "t1", "topic": "Setlijst", "moved": r2.ID}, {"id": "d1", "topic": "Koffie", "done": true}})
	put(b, r2, 0, []map[string]any{{"id": "s2", "song": song, "section": "Brug", "from": r1.ID}, {"id": "t2", "topic": "setlijst ", "from": r1.ID}, {"id": "n2", "topic": "Nieuw"}})

	code, g := get(b, r2)
	if code != 200 {
		t.Fatalf("GET next agenda = %d", code)
	}
	s2 := g.Carried["s2"]
	if len(s2) != 2 || s2[0].Body != "brug te snel" || s2[0].AuthorName != "Anna" || s2[1].Body != "wissel F#m te laat" || s2[1].AuthorName != "Bas" || s2[0].EventDay != "2026-12-03" || s2[0].CreatedAt == 0 {
		t.Fatalf("carried song notes = %+v", s2)
	}
	if t2 := g.Carried["t2"]; len(t2) != 1 || t2[0].Body != "drie nummers kiezen" {
		t.Fatalf("carried topic notes = %+v", t2)
	}
	if len(g.Carried["n2"]) != 0 || len(g.Carried) != 2 {
		t.Fatalf("only carried items bring notes: %+v", g.Carried)
	}
	if g.Prev == nil || g.Prev.Event.ID != r1.ID || g.Prev.Items != 3 || g.Prev.Done != 1 || g.Prev.Moved != 2 || g.Prev.Notes != 4 {
		t.Fatalf("vorige keer = %+v", g.Prev)
	}
	// A save answers with the same (the client keeps the save's answer).
	var saved struct{ Carried map[string][]store.Comment }
	b.do("PUT", "/api/agenda/"+itoa(r2.ID), map[string]any{"rev": 1, "current": "s2", "items": []map[string]any{{"id": "s2", "song": song, "section": "Brug", "from": r1.ID}, {"id": "t2", "topic": "setlijst ", "from": r1.ID}, {"id": "n2", "topic": "Nieuw"}}}, &saved)
	if len(saved.Carried["s2"]) != 2 {
		t.Fatalf("save answer carries the notes too: %+v", saved.Carried)
	}

	// Carried again: the third rehearsal shows both earlier rehearsals' notes, the latest first.
	note(b, r2, "s2", song, "al beter")
	put(b, r2, 2, []map[string]any{{"id": "s2", "song": song, "section": "Brug", "from": r1.ID, "moved": r3.ID}, {"id": "t2", "topic": "setlijst ", "from": r1.ID, "done": true}, {"id": "n2", "topic": "Nieuw"}})
	put(a, r3, 0, []map[string]any{{"id": "s3", "song": song, "section": "Brug", "from": r2.ID}})
	_, g = get(a, r3)
	if s3 := g.Carried["s3"]; len(s3) != 3 || s3[0].Body != "al beter" || s3[0].EventDay != "2026-12-10" || s3[2].EventDay != "2026-12-03" {
		t.Fatalf("chain = %+v", s3)
	}
	if g.Prev == nil || g.Prev.Event.ID != r2.ID {
		t.Fatalf("vorige keer is the last rehearsal with an agenda: %+v", g.Prev)
	}

	// Visibility: an invaller reads the band's agenda and its song threads, so the notes too;
	// aanhang never reads the agenda; another band neither.
	if code, g := get(sub, r3); code != 200 || len(g.Carried["s3"]) != 3 {
		t.Fatalf("invaller GET = %d %+v", code, g.Carried)
	}
	if code, _ := get(fan, r3); code != 403 {
		t.Fatalf("aanhang GET = %d, want 403", code)
	}
	if code, _ := get(x, r3); code != 404 {
		t.Fatalf("other band GET = %d, want 404", code)
	}
	// A forged From to another band's rehearsal brings nothing of theirs.
	o1 := mkEvent(t, x, "2026-12-01", "avond", "repetitie")
	put(x, o1, 0, []map[string]any{{"id": "s1", "topic": "Geheim", "moved": r3.ID}})
	note(x, o1, "s1", 0, "alleen voor Two")
	put(a, r3, 1, []map[string]any{{"id": "s3", "song": song, "section": "Brug", "from": r2.ID}, {"id": "s1", "topic": "Geheim", "from": o1.ID}})
	_, g = get(a, r3)
	if len(g.Carried["s1"]) != 0 {
		t.Fatalf("notes leaked across bands: %+v", g.Carried["s1"])
	}
	// A first rehearsal has no "vorige keer".
	if _, g = get(a, r1); g.Prev != nil {
		t.Fatalf("first rehearsal has a prev: %+v", g.Prev)
	}
}

// A rehearsal note is written in the one composer (W37): an @mention tells the
// member named, the notice lands on the rehearsal's agenda, and nobody else
// (no reply, no follower notice) hears of a note.
func TestNoteMentionTells(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	c := joined(t, ts, st, ws1, "Cor")
	ev := mkEvent(t, a, "2026-12-20", "avond", "repetitie")
	path := "/api/agenda/" + itoa(ev.ID)
	var g agendaRes
	want(t, a.do("PUT", path, map[string]any{"rev": 0, "items": []map[string]any{{"id": "a1", "topic": "Inzingen"}}}, &g), 200)
	want(t, a.do("POST", path+"/notes", map[string]any{"item": "a1", "text": "Neem de capo mee @Bas"}, nil), 201)
	type notice struct {
		Kind string `json:"kind"`
		Path string `json:"path"`
	}
	var ns []notice
	want(t, b.do("GET", "/api/notices", nil, &ns), 200)
	var got []notice
	for _, n := range ns {
		if n.Kind == "mention" {
			got = append(got, n)
		}
	}
	if len(got) != 1 || got[0].Path != "/repetitie/"+itoa(ev.ID) {
		t.Fatalf("Bas's mention = %+v, want one landing on /repetitie/%d", got, ev.ID)
	}
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	for _, n := range ns {
		if n.Kind == "mention" || n.Kind == "reply" {
			t.Fatalf("Cor was told of a note that does not name him: %+v", n)
		}
	}
}

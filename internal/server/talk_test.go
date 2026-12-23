package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type convRes struct {
	Conv     store.Conv
	Messages []msgRes
	More     bool
}

type msgRes struct {
	ID        int64
	Conv      int64
	Body      string
	Author    int64
	Band      string
	Parent    int64
	At        *float64
	End       *float64
	Deleted   bool
	Quote     *store.Quote
	Reactions []store.Reaction
	Card      map[string]any
	UpdatedAt int64 `json:"updated_at"`
}

func channel(t *testing.T, c *client, title string) store.Conv {
	t.Helper()
	var cs []store.Conv
	if code := c.do("GET", "/api/convs?kind=channel", nil, &cs); code != 200 {
		t.Fatalf("list channels = %d", code)
	}
	for _, x := range cs {
		if x.Title == title {
			return x
		}
	}
	t.Fatalf("no channel %q in %+v", title, cs)
	return store.Conv{}
}

func post(t *testing.T, c *client, conv int64, body map[string]any) (int, msgRes) {
	t.Helper()
	var m msgRes
	code := c.do("POST", "/api/convs/"+itoa(conv)+"/messages", body, &m)
	return code, m
}

func TestChannelsMessagesReactionsMentions(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws1, "Anna de Vries")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "Xander")

	// Default channels: Algemeen, Kroeg (band), Aanhang (band + aanhang).
	alg, kroeg, aanhang := channel(t, a, "Algemeen"), channel(t, a, "Kroeg"), channel(t, a, "Aanhang")
	if alg.Scope != store.ScopeBand || kroeg.Scope != store.ScopeBand || aanhang.Scope != store.ScopeAanhang {
		t.Fatalf("scopes = %s %s %s", alg.Scope, kroeg.Scope, aanhang.Scope)
	}
	// Another band never sees them, by id or by listing.
	if code := x.do("GET", "/api/convs/"+itoa(alg.ID), nil, nil); code != 404 {
		t.Fatalf("other band reads channel = %d", code)
	}
	if code, _ := post(t, x, alg.ID, map[string]any{"text": "hoi"}); code != 404 {
		t.Fatalf("other band posts = %d", code)
	}

	// A message mentioning B, a reply, reactions, edit and delete own only.
	code, m1 := post(t, a, kroeg.ID, map[string]any{"text": "@Bas zie je https://example.com/x?"})
	if code != 201 || m1.Body != "@Bas zie je https://example.com/x?" {
		t.Fatalf("post = %d %+v", code, m1)
	}
	var ns []store.Notice
	b.do("GET", "/api/notices", nil, &ns)
	if len(ns) != 1 || ns[0].Kind != "mention" || ns[0].Conv != kroeg.ID || ns[0].By != "Anna de Vries" {
		t.Fatalf("B's notices = %+v", ns)
	}
	code, r1 := post(t, b, kroeg.ID, map[string]any{"text": "Ja @anna de vries!", "parent": m1.ID})
	if code != 201 || r1.Parent != m1.ID || r1.Quote == nil || r1.Quote.Author != "Anna de Vries" {
		t.Fatalf("reply = %d %+v", code, r1)
	}
	// A reply to a reply hangs under the root (one level).
	_, r2 := post(t, a, kroeg.ID, map[string]any{"text": "mooi", "parent": r1.ID})
	if r2.Parent != m1.ID {
		t.Fatalf("reply to reply parent = %d, want %d", r2.Parent, m1.ID)
	}
	a.do("GET", "/api/notices", nil, &ns)
	kinds := []string{}
	for _, n := range ns {
		kinds = append(kinds, n.Kind)
	}
	if strings.Join(kinds, ",") != "mention" { // B's reply both mentions and answers: one notice
		t.Fatalf("A's notices = %v", kinds)
	}
	// Replying in another conversation's message is refused.
	if code, _ := post(t, a, alg.ID, map[string]any{"text": "x", "parent": m1.ID}); code != 400 {
		t.Fatalf("cross-conversation parent = %d", code)
	}
	var re msgRes
	if code := b.do("POST", "/api/messages/"+itoa(m1.ID)+"/reactions", map[string]any{"key": "👍", "on": true}, &re); code != 200 || len(re.Reactions) != 1 || re.Reactions[0].Who[0] != "Bas" {
		t.Fatalf("react = %d %+v", code, re)
	}
	if code := b.do("POST", "/api/messages/"+itoa(m1.ID)+"/reactions", map[string]any{"key": "<img>", "on": true}, nil); code != 400 {
		t.Fatalf("unknown reaction = %d", code)
	}
	if code := x.do("POST", "/api/messages/"+itoa(m1.ID)+"/reactions", map[string]any{"key": "❤️", "on": true}, nil); code != 404 {
		t.Fatalf("other band reacts = %d", code)
	}
	if code := b.do("PUT", "/api/messages/"+itoa(m1.ID), map[string]any{"text": "kaapt"}, nil); code != 403 {
		t.Fatalf("edit someone else's = %d", code)
	}
	if code := a.do("DELETE", "/api/messages/"+itoa(r2.ID), nil, nil); code != 204 {
		t.Fatalf("delete own = %d", code)
	}
	var page convRes
	b.do("GET", "/api/convs/"+itoa(kroeg.ID), nil, &page)
	if len(page.Messages) != 2 {
		t.Fatalf("after delete: %+v", page.Messages)
	}
	// Live sync: everything changed since a moment, the deletion included.
	var ch struct{ Messages []msgRes }
	b.do("GET", "/api/convs/"+itoa(kroeg.ID)+"/messages?changed="+itoa(r1.UpdatedAt), nil, &ch)
	if n := len(ch.Messages); n == 0 || ch.Messages[n-1].ID != r2.ID || !ch.Messages[n-1].Deleted || ch.Messages[n-1].Body != "" {
		t.Fatalf("changed = %+v", ch.Messages)
	}

	// Unread counts per channel; reading clears them and the notices.
	post(t, a, kroeg.ID, map[string]any{"text": "nog een"})
	var cnt store.Counts
	b.do("GET", "/api/convs/counts", nil, &cnt)
	if cnt.Channels[kroeg.ID] == 0 || cnt.Notices != 1 {
		t.Fatalf("B's counts = %+v", cnt)
	}
	b.do("GET", "/api/convs/"+itoa(kroeg.ID)+"?seen=1", nil, nil)
	b.do("GET", "/api/convs/counts", nil, &cnt)
	if cnt.Channels[kroeg.ID] != 0 || cnt.Notices != 0 {
		t.Fatalf("after reading: %+v", cnt)
	}

	// New channels: rename, archive (no posting while archived).
	var nc store.Conv
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Gear"}, &nc); code != 201 || nc.Kind != "channel" {
		t.Fatalf("new channel = %d %+v", code, nc)
	}
	if code := b.do("PUT", "/api/convs/"+itoa(nc.ID), map[string]any{"title": "Gear & geluid"}, &nc); code != 200 || nc.Title != "Gear & geluid" {
		t.Fatalf("rename = %d %+v", code, nc)
	}
	if code := b.do("PUT", "/api/convs/"+itoa(nc.ID)+"/archived", map[string]any{"archived": true}, &nc); code != 200 || nc.Archived == 0 {
		t.Fatalf("archive = %d %+v", code, nc)
	}
	if code, _ := post(t, a, nc.ID, map[string]any{"text": "nog iemand?"}); code != 409 {
		t.Fatalf("post in archived = %d", code)
	}
	if code := x.do("PUT", "/api/convs/"+itoa(nc.ID), map[string]any{"title": "van ons"}, nil); code != 404 {
		t.Fatalf("other band renames = %d", code)
	}

	// Private conversation: only the people in it.
	c3 := joined(t, ts, st, ws1, "Cor")
	var pc store.Conv
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Verrassing voor Cor", "people": []int64{memberID(t, b)}}, &pc); code != 201 || pc.Scope != store.ScopePrivate {
		t.Fatalf("private = %d %+v", code, pc)
	}
	if code := c3.do("GET", "/api/convs/"+itoa(pc.ID), nil, nil); code != 404 {
		t.Fatalf("outsider reads private = %d", code)
	}
	if code := b.do("GET", "/api/convs/"+itoa(pc.ID), nil, nil); code != 200 {
		t.Fatalf("member of private = %d", code)
	}
	var people []store.Person
	a.do("GET", "/api/convs/"+itoa(pc.ID)+"/people", nil, &people)
	if len(people) != 2 {
		t.Fatalf("people of private = %+v", people)
	}
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "x", "people": []int64{memberID(t, x)}}, nil); code != 404 {
		t.Fatalf("private with another band's member = %d", code)
	}
}

func memberID(t *testing.T, c *client) int64 {
	t.Helper()
	var me struct{ ID int64 }
	c.do("GET", "/api/me", nil, &me)
	return me.ID
}

func TestMessagePaging(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	a := joined(t, ts, st, ws, "Anna")
	alg := channel(t, a, "Algemeen")
	m := store.Member{ID: memberID(t, a), DisplayName: "Anna", Workspace: store.Workspace{ID: ws}}
	for i := range 125 { // straight into the store: the HTTP route is rate limited
		if _, err := st.AddMessage(ctx, m, store.Message{Conv: alg.ID, Body: "bericht " + itoa(int64(i))}); err != nil {
			t.Fatal(err)
		}
	}
	var p convRes
	a.do("GET", "/api/convs/"+itoa(alg.ID), nil, &p)
	if len(p.Messages) != 50 || !p.More || p.Messages[49].Body != "bericht 124" || p.Messages[0].Body != "bericht 75" {
		t.Fatalf("first page: %d more=%v %q..%q", len(p.Messages), p.More, p.Messages[0].Body, p.Messages[len(p.Messages)-1].Body)
	}
	var got []string
	before := p.Messages[0].ID
	for pages := 0; ; pages++ {
		var q store.Page
		if code := a.do("GET", "/api/convs/"+itoa(alg.ID)+"/messages?limit=50&before="+itoa(before), nil, &q); code != 200 {
			t.Fatalf("page = %d", code)
		}
		older := []string{}
		for _, x := range q.Messages {
			older = append(older, x.Body)
		}
		got = append(older, got...)
		if !q.More {
			if pages != 1 || len(q.Messages) != 25 {
				t.Fatalf("last page after %d pages has %d", pages, len(q.Messages))
			}
			break
		}
		before = q.Messages[0].ID
	}
	if len(got) != 75 || got[0] != "bericht 0" || got[74] != "bericht 74" {
		t.Fatalf("older pages: %d %q", len(got), got[:3])
	}
	if code := a.do("GET", "/api/convs/"+itoa(alg.ID)+"/messages?limit=500", nil, nil); code != 400 {
		t.Fatalf("limit too big = %d", code)
	}
	// Posting is rate limited per member.
	limited := false
	for range 30 {
		if code, _ := post(t, a, alg.ID, map[string]any{"text": "spam"}); code == 429 {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("no rate limit on posting")
	}
}

func TestCardsFollowDataAndVisibility(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "Xander")
	rec, song := recWithSong(t, a)
	alg := channel(t, a, "Algemeen")
	_, other := mkSong(t, x, "Title: Van hen\n")
	_ = other

	code, m := post(t, a, alg.ID, map[string]any{"text": "luister", "card": map[string]any{"kind": "recording", "id": rec.ID, "chapter": rec.Chapters[0].ID}})
	if code != 201 || m.Card["title"] != "Repetitie" || m.Card["chapter"].(map[string]any)["title"] != "Een" {
		t.Fatalf("recording card = %d %+v", code, m.Card)
	}
	_, ms := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "song", "id": song}})
	if ms.Card["title"] != "Een" || ms.Card["href"] != "/liedjes/"+itoa(song) {
		t.Fatalf("song card = %+v", ms.Card)
	}
	// Live: renaming the song changes the card.
	var d struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(song), nil, &d)
	a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": "Title: Eén nieuw\n", "base": d.Rev}, nil)
	var p convRes
	b.do("GET", "/api/convs/"+itoa(alg.ID), nil, &p)
	if p.Messages[1].Card["title"] != "Eén nieuw" {
		t.Fatalf("card did not follow the song: %+v", p.Messages[1].Card)
	}
	// Another band's song, or a made-up chapter, cannot be carded.
	var xs []struct{ ID int64 }
	x.do("GET", "/api/songs", nil, &xs)
	if code, _ := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "song", "id": xs[0].ID}}); code != 400 {
		t.Fatalf("card of another band's song = %d", code)
	}
	if code, _ := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "recording", "id": rec.ID, "chapter": "nope"}}); code != 400 {
		t.Fatalf("card of unknown chapter = %d", code)
	}
	// An upload in progress is the uploader's only: B cannot card it, and a
	// card of it (made by its uploader) shows B nothing about it.
	var up recDoc
	b.do("POST", "/api/recordings", map[string]any{"name": "Geheim", "day": "2026-12-13", "size": 1000}, &up)
	if code, _ := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "recording", "id": up.ID}}); code != 400 {
		t.Fatalf("card of someone else's upload = %d", code)
	}
	m2 := store.Member{ID: memberID(t, b), Workspace: store.Workspace{ID: ws1}}
	raw, _ := json.Marshal(map[string]any{"kind": "recording", "id": up.ID})
	if _, err := st.AddMessage(ctx, m2, store.Message{Conv: alg.ID, Body: "kijk", Card: raw}); err != nil {
		t.Fatal(err)
	}
	a.do("GET", "/api/convs/"+itoa(alg.ID), nil, &p)
	last := p.Messages[len(p.Messages)-1]
	if last.Card["gone"] != true || last.Card["title"] != nil {
		t.Fatalf("invisible recording leaked through a card: %+v", last.Card)
	}
	// The recording's own conversation (comments with a time) follows its
	// visibility: A cannot open B's upload's discussion.
	if code := a.do("POST", "/api/recordings/"+itoa(up.ID)+"/conv", nil, nil); code != 404 {
		t.Fatalf("discussion of invisible recording = %d", code)
	}
	var rc store.Conv
	if code := b.do("POST", "/api/recordings/"+itoa(rec.ID)+"/conv", nil, &rc); code != 200 || rc.Recording != rec.ID {
		t.Fatalf("recording conv = %d %+v", code, rc)
	}
	if code, tm := post(t, b, rc.ID, map[string]any{"text": "hier", "at": 31.5}); code != 201 || tm.At == nil || *tm.At != 31.5 {
		t.Fatalf("timed message = %d %+v", code, tm)
	}
	if code, _ := post(t, b, rc.ID, map[string]any{"text": "te laat", "at": 9999}); code != 400 {
		t.Fatalf("time past the end = %d", code)
	}
	if code, _ := post(t, b, alg.ID, map[string]any{"text": "geen opname", "at": 3}); code != 400 {
		t.Fatalf("time without a recording = %d", code)
	}
	var cms []store.RecComment
	a.do("GET", "/api/recordings/"+itoa(rec.ID)+"/comments", nil, &cms)
	if len(cms) != 1 || cms[0].At != 31.5 {
		t.Fatalf("old comments endpoint over the conversation = %+v", cms)
	}
	// A range on the take's lane (S82, "deze 2e stem hier"): at and end in seconds, the end
	// after the start; a reply sits at its comment's range.
	code, rg := post(t, b, rc.ID, map[string]any{"text": "deze 2e stem hier", "at": 48, "end": 64.25})
	if code != 201 || rg.At == nil || *rg.At != 48 || rg.End == nil || *rg.End != 64.25 {
		t.Fatalf("range = %d %+v", code, rg)
	}
	if code, rr := post(t, b, rc.ID, map[string]any{"text": "een terts lager", "parent": rg.ID}); code != 201 || rr.End == nil || *rr.End != 64.25 || *rr.At != 48 {
		t.Fatalf("reply to a range = %d %+v", code, rr)
	}
	if code, _ := post(t, b, rc.ID, map[string]any{"text": "achterstevoren", "at": 30, "end": 20}); code != 400 {
		t.Fatalf("end before the start = %d", code)
	}
	if code, _ := post(t, b, rc.ID, map[string]any{"text": "alleen een eind", "end": 20}); code != 400 {
		t.Fatalf("end without a start = %d", code)
	}
	if code := x.do("POST", "/api/recordings/"+itoa(rec.ID)+"/conv", nil, nil); code != 404 {
		t.Fatalf("other band opens recording discussion = %d", code)
	}
}

// space makes a space for a's band and brings x's band in through an invite.
func space(t *testing.T, a, x *client) store.Space {
	t.Helper()
	var sp store.Space
	if code := a.do("POST", "/api/spaces", map[string]any{"name": "Samen"}, &sp); code != 201 {
		t.Fatalf("space = %d", code)
	}
	var inv struct{ Token, Path string }
	if code := a.do("POST", "/api/spaces/"+itoa(sp.ID)+"/invites", nil, &inv); code != 201 || !strings.HasPrefix(inv.Path, "/ruimte/") {
		t.Fatalf("invite = %d %+v", code, inv)
	}
	var in store.SpaceInvite
	if code := x.do("GET", "/api/space-invites/"+inv.Token, nil, &in); code != 200 || in.Name != "Samen" || len(in.Bands) != 1 {
		t.Fatalf("lookup = %d %+v", code, in)
	}
	if code := x.do("POST", "/api/space-invites/"+inv.Token, nil, &sp); code != 200 || len(sp.Bands) != 2 || sp.Bands[1].AcceptedBy != "Xander" {
		t.Fatalf("accept = %d %+v", code, sp)
	}
	if code := x.do("POST", "/api/space-invites/"+inv.Token, nil, nil); code != 404 && code != 409 {
		t.Fatalf("second use = %d", code)
	}
	return sp
}

func TestSpacePrivacy(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	ws3, _ := st.CreateWorkspace(ctx, "Drie")
	a := joined(t, ts, st, ws1, "Anna")
	x := joined(t, ts, st, ws2, "Xander")
	z := joined(t, ts, st, ws3, "Zoë")
	const lyrics = "Title: Geheim lied\nArtist: Wij\nKey: Am\n\n[Couplet]\nAm        G\nmijn hart klopt voor de zee\n\n[Refrein]\nF   C\noh oh oh zeewater\n"
	song, _ := mkSong(t, a, lyrics)
	rec, _ := recWithSong(t, a)
	ev := mkEvent(t, a, "2026-12-30", "avond", "optreden")
	a.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"day": ev.Day, "part": ev.Part, "kind": ev.Kind, "place": "Paradiso", "note": "gage 300", "rev": ev.Rev}, nil)

	// Without a share, nothing crosses: not the song, its threads, the recording or its audio.
	for _, p := range []string{"/api/songs/" + itoa(song), "/api/threads?song=" + itoa(song), "/api/recordings/" + itoa(rec.ID), "/api/recordings/" + itoa(rec.ID) + "/audio",
		"/api/recordings/" + itoa(rec.ID) + "/comments", "/api/planner/events/" + itoa(ev.ID)} {
		code, body, _ := x.raw("GET", p, nil, nil)
		if (code != 404 && code != 405 && !(code == 200 && string(body) == "[]\n")) || strings.Contains(string(body), "zee") || strings.Contains(string(body), "Geheim") {
			t.Fatalf("X reads %s without a share: %d %s", p, code, body)
		}
	}

	sp := space(t, a, x)
	var chans []store.Conv
	x.do("GET", "/api/convs?space="+itoa(sp.ID), nil, &chans)
	if len(chans) != 1 || chans[0].Title != "Algemeen" || chans[0].Scope != store.ScopeSpace {
		t.Fatalf("space channels = %+v", chans)
	}
	sc := chans[0].ID
	// A third band outside the space sees none of it.
	for _, p := range []string{"/api/convs/" + itoa(sc), "/api/spaces/" + itoa(sp.ID), "/api/convs?space=" + itoa(sp.ID)} {
		if code := z.do("GET", p, nil, nil); code != 404 {
			t.Fatalf("outsider reads %s = %d", p, code)
		}
	}
	// The space conversation never lists among a band's own conversations.
	var own []store.Conv
	x.do("GET", "/api/convs", nil, &own)
	for _, c := range own {
		if c.Scope == store.ScopeSpace {
			t.Fatalf("space conversation in band list: %+v", c)
		}
	}

	// A posts the song, the recording and the event as cards.
	_, sm := post(t, a, sc, map[string]any{"text": "ons nieuwe nummer", "card": map[string]any{"kind": "song", "id": song}})
	// Only a published take crosses into a space; a whole session does not.
	if code, _ := post(t, a, sc, map[string]any{"card": map[string]any{"kind": "recording", "id": rec.ID}}); code != 400 {
		t.Fatalf("space share of a session = %d, want 400", code)
	}
	if _, err := st.DB.ExecContext(ctx, `UPDATE recordings SET source_rev = 1 WHERE id = ?`, rec.ID); err != nil { // now a take
		t.Fatal(err)
	}
	post(t, a, sc, map[string]any{"card": map[string]any{"kind": "recording", "id": rec.ID}})
	_, em := post(t, a, sc, map[string]any{"text": "kom je?", "card": map[string]any{"kind": "event", "id": ev.ID}})
	// The space channel has its own dot for X (keyed by the channel), and reading clears it.
	var xc struct{ Channels map[string]int }
	x.do("GET", "/api/convs/counts", nil, &xc)
	if xc.Channels[itoa(sc)] == 0 {
		t.Fatalf("space channel has no dot: %+v", xc)
	}
	x.do("POST", "/api/convs/"+itoa(sc)+"/seen", nil, nil)
	xc.Channels = nil
	x.do("GET", "/api/convs/counts", nil, &xc)
	if xc.Channels[itoa(sc)] != 0 {
		t.Fatalf("space channel dot after reading: %+v", xc)
	}
	if sm.Card["item"] == nil || sm.Card["id"] != nil {
		t.Fatalf("space song card refers to the band row: %+v", sm.Card)
	}
	var page convRes
	x.do("GET", "/api/convs/"+itoa(sc), nil, &page)
	raw, _ := json.Marshal(page)
	if strings.Contains(string(raw), "zee") || strings.Contains(string(raw), "hart") || strings.Contains(string(raw), "gage") {
		t.Fatalf("lyrics or band notes in the space conversation: %s", raw)
	}
	if page.Messages[0].Band != "Een" {
		t.Fatalf("author's band not shown: %+v", page.Messages[0])
	}
	card := page.Messages[0].Card
	if card["title"] != "Geheim lied" || card["key"] != "Am" || card["href"] != nil {
		t.Fatalf("X's song card = %+v", card)
	}
	// The song view: scat, chords, structure; never the words.
	code, body, _ := x.raw("GET", card["view"].(string), nil, nil)
	var scatted struct{ Kind, Body, Title string }
	json.Unmarshal(body, &scatted)
	if code != 200 || scatted.Kind != "scat" || !strings.Contains(scatted.Body, "[Refrein]") || !strings.Contains(scatted.Body, "Am") ||
		strings.Contains(string(body), "zee") || strings.Contains(string(body), "hart") || strings.Contains(string(body), "water") {
		t.Fatalf("shared song view = %d %s", code, body)
	}
	// Event: date, time, place, what; no notes, no RSVP for the other band.
	ec := page.Messages[2].Card
	if ec["place"] != "Paradiso" || ec["day"] != "2026-12-30" || ec["rsvp"] != nil || ec["note"] != nil || ec["id"] != nil {
		t.Fatalf("X's event card = %+v", ec)
	}
	var ap convRes
	a.do("GET", "/api/convs/"+itoa(sc), nil, &ap)
	if ap.Messages[2].Card["rsvp"] != true {
		t.Fatalf("owning band's event card has no RSVP: %+v", ap.Messages[2].Card)
	}
	_ = em
	// Recording: streamable by space members through the share only.
	audio := page.Messages[1].Card["audio"].(string)
	if code, b, h := x.raw("GET", audio, nil, map[string]string{"Range": "bytes=0-9"}); code != 206 || len(b) != 10 || h.Get("Cache-Control") != "private, no-store" {
		t.Fatalf("shared audio = %d %d %v", code, len(b), h)
	}
	if code, _, _ := x.raw("GET", "/api/recordings/"+itoa(rec.ID)+"/audio", nil, nil); code != 404 {
		t.Fatalf("band audio endpoint opened up = %d", code)
	}
	if code, _, _ := z.raw("GET", audio, nil, nil); code != 404 {
		t.Fatalf("outsider streams shared audio = %d", code)
	}
	// X cannot share into the space an item of A's band, nor fake an item id.
	if code, _ := post(t, x, sc, map[string]any{"card": map[string]any{"kind": "song", "id": song}}); code != 400 {
		t.Fatalf("X cards A's song = %d", code)
	}
	if code, _, _ := x.raw("GET", "/api/spaces/"+itoa(sp.ID)+"/items/999/audio", nil, nil); code != 404 {
		t.Fatalf("made-up item = %d", code)
	}
	// Mentions across bands work; X's avatar is not offered to A.
	_, xm := post(t, x, sc, map[string]any{"text": "@Anna leuk!"})
	var ns []store.Notice
	a.do("GET", "/api/notices", nil, &ns)
	if len(ns) == 0 || ns[0].Kind != "mention" || ns[0].Message != xm.ID || ns[0].Band != "Twee" {
		t.Fatalf("A's notices = %+v", ns)
	}
	// Unsharing: A takes the recording back; the card says so, the audio stops.
	if code := x.do("DELETE", audio[:strings.LastIndex(audio, "/audio")], nil, nil); code != 403 {
		t.Fatalf("X unshares A's item = %d", code)
	}
	if code := a.do("DELETE", audio[:strings.LastIndex(audio, "/audio")], nil, nil); code != 204 {
		t.Fatalf("A unshares = %d", code)
	}
	if code, _, _ := x.raw("GET", audio, nil, nil); code != 404 {
		t.Fatalf("audio after unshare = %d", code)
	}
	page = convRes{}
	x.do("GET", "/api/convs/"+itoa(sc), nil, &page)
	if page.Messages[1].Card["gone"] != true || page.Messages[1].Card["title"] != nil {
		t.Fatalf("card after unshare = %+v", page.Messages[1].Card)
	}
	// Discuss an item in the space: a separate conversation, not the band's own.
	var ic store.Conv
	songItem := int64(sm.Card["item"].(float64))
	if code := x.do("POST", "/api/spaces/"+itoa(sp.ID)+"/items/"+itoa(songItem)+"/conv", nil, &ic); code != 200 || ic.Scope != store.ScopeSpace || ic.Song != 0 {
		t.Fatalf("item conversation = %d %+v", code, ic)
	}
	var bandThreads []store.Conv
	a.do("GET", "/api/threads?song="+itoa(song), nil, &bandThreads)
	if len(bandThreads) != 0 {
		t.Fatalf("space discussion merged into the band's: %+v", bandThreads)
	}
	// Leaving: X's band leaves; it reads nothing more.
	if code := x.do("POST", "/api/spaces/"+itoa(sp.ID)+"/leave", nil, nil); code != 204 {
		t.Fatalf("leave = %d", code)
	}
	if code := x.do("GET", "/api/convs/"+itoa(sc), nil, nil); code != 404 {
		t.Fatalf("after leaving = %d", code)
	}
	if code, _, _ := x.raw("GET", card["view"].(string), nil, nil); code != 404 {
		t.Fatalf("shared song after leaving = %d", code)
	}
	x.do("GET", "/api/notices", nil, &ns)
	for _, n := range ns {
		if n.Space == sp.ID {
			t.Fatalf("notice of a left space: %+v", n)
		}
	}
}

func TestDirectoryConnectionsBlocks(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	ws3, _ := st.CreateWorkspace(ctx, "Drie")
	a := joined(t, ts, st, ws1, "Anna")
	x := joined(t, ts, st, ws2, "Xander")
	z := joined(t, ts, st, ws3, "Zoë")

	// Off by default: nobody is listed.
	var dir []store.Profile
	a.do("GET", "/api/directory", nil, &dir)
	if len(dir) != 0 {
		t.Fatalf("directory before opting in = %+v", dir)
	}
	if code := a.do("POST", "/api/connections", map[string]any{"band": ws2}, nil); code != 404 {
		t.Fatalf("request to an unlisted band = %d", code)
	}
	var p store.Profile
	if code := x.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht", "style": "Funk", "about": "Wij spelen <b>hard</b>"}, &p); code != 200 || !p.Listed {
		t.Fatalf("profile = %d %+v", code, p)
	}
	// Your own band's card: how others see it, not "does not exist".
	var own store.Profile
	if code := x.do("GET", "/api/directory/"+itoa(ws2), nil, &own); code != 200 || own.State != "own" || own.Name != "Twee" || own.City != "Utrecht" {
		t.Fatalf("own band card = %d %+v", code, own)
	}
	a.do("GET", "/api/directory", nil, &dir)
	if len(dir) != 1 || dir[0].Name != "Twee" || dir[0].City != "Utrecht" || dir[0].State != "none" {
		t.Fatalf("directory = %+v", dir)
	}
	var c store.Connection
	if code := a.do("POST", "/api/connections", map[string]any{"band": ws2, "note": "Samen jammen?"}, &c); code != 201 || c.State != "pending" {
		t.Fatalf("request = %d %+v", code, c)
	}
	if code := a.do("POST", "/api/connections", map[string]any{"band": ws2}, nil); code != 409 {
		t.Fatalf("second request = %d", code)
	}
	if code := a.do("POST", "/api/connections/"+itoa(c.ID), map[string]any{"accept": true}, nil); code != 403 {
		t.Fatalf("asking band accepts its own request = %d", code)
	}
	if code := z.do("POST", "/api/connections/"+itoa(c.ID), map[string]any{"accept": true}, nil); code != 404 {
		t.Fatalf("third band decides = %d", code)
	}
	var ns []store.Notice
	x.do("GET", "/api/notices", nil, &ns)
	if len(ns) != 1 || ns[0].Kind != "connect" || ns[0].Band != "Een" {
		t.Fatalf("X's notices = %+v", ns)
	}
	if code := x.do("POST", "/api/connections/"+itoa(c.ID), map[string]any{"accept": true}, &c); code != 200 || c.State != "accepted" || c.Space == 0 || c.DecidedBy != "Xander" {
		t.Fatalf("accept = %d %+v", code, c)
	}
	var sps []store.Space
	a.do("GET", "/api/spaces", nil, &sps)
	if len(sps) != 1 || len(sps[0].Bands) != 2 || sps[0].Name != "Een & Twee" {
		t.Fatalf("spaces = %+v", sps)
	}
	a.do("GET", "/api/directory", nil, &dir)
	if dir[0].State != "connected" {
		t.Fatalf("directory state = %+v", dir)
	}

	// Blocking: Z blocked by X cannot see or ask X; A's band blocks X and leaves the shared space.
	z.do("PUT", "/api/directory/profile", map[string]any{"listed": true}, nil)
	if code := x.do("POST", "/api/blocks", map[string]any{"band": ws3}, nil); code != 204 {
		t.Fatalf("block = %d", code)
	}
	z.do("GET", "/api/directory", nil, &dir)
	for _, d := range dir {
		if d.Band == ws2 {
			t.Fatalf("blocked band still listed: %+v", dir)
		}
	}
	if code := z.do("POST", "/api/connections", map[string]any{"band": ws2}, nil); code != 404 {
		t.Fatalf("blocked band asks = %d", code)
	}
	if code := a.do("POST", "/api/blocks", map[string]any{"band": ws2}, nil); code != 204 {
		t.Fatalf("A blocks X = %d", code)
	}
	a.do("GET", "/api/spaces", nil, &sps)
	if len(sps) != 0 {
		t.Fatalf("still in a space with a blocked band: %+v", sps)
	}
	if code := a.do("POST", "/api/blocks", map[string]any{"band": 9999}, nil); code != 404 {
		t.Fatalf("blocking an unknown band = %d", code)
	}
	var bl []store.Blocked
	a.do("GET", "/api/blocks", nil, &bl)
	if len(bl) != 1 || bl[0].Name != "Twee" {
		t.Fatalf("blocks = %+v", bl)
	}
	// A space invite from a blocked band shows nothing.
	var sp store.Space
	x.do("POST", "/api/spaces", map[string]any{"name": "Nog eens"}, &sp)
	var inv struct{ Token string }
	x.do("POST", "/api/spaces/"+itoa(sp.ID)+"/invites", nil, &inv)
	if code := a.do("GET", "/api/space-invites/"+inv.Token, nil, nil); code != 404 {
		t.Fatalf("invite from a blocked band = %d", code)
	}
}

func TestAudienceTiers(t *testing.T) {
	// The audience rule per scope and tier (tiers_test.go covers the members themselves).
	for _, c := range []struct {
		scope, tier string
		want        bool
	}{
		{store.ScopeBand, store.TierInvaller, true}, {store.ScopeBand, store.TierAanhang, false},
		{store.ScopeInternal, store.TierInvaller, false}, {store.ScopeInternal, store.TierLid, true},
		{store.ScopeAanhang, store.TierAanhang, true}, {store.ScopeSpace, store.TierAanhang, false},
		{store.ScopeAanhang, store.TierWacht, false}, {store.ScopeBand, store.TierWacht, false},
	} {
		if got := store.TierSees(c.scope, c.tier); got != c.want {
			t.Errorf("%s admits %s = %v", c.scope, c.tier, got)
		}
	}
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	song, _ := mkSong(t, a, "Title: X\n")
	// Song conversations are never aanhang (songs carry lyrics); proposals are internal.
	var c store.Conv
	a.do("POST", "/api/convs", map[string]any{"title": "Intro", "song": song, "audience": "aanhang"}, &c)
	if c.Scope != store.ScopeBand {
		t.Fatalf("song topic audience = %s", c.Scope)
	}
	var d store.Conv
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "drop", "title": "Eruit?", "song": song}, &d); code != 201 || d.Scope != store.ScopeInternal {
		t.Fatalf("proposal = %d, audience %s", code, d.Scope)
	}
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "x", "audience": "everyone"}, nil); code != 400 {
		t.Fatalf("unknown audience = %d", code)
	}
}

func TestMentions(t *testing.T) {
	ps := []store.Person{{ID: 1, Name: "Anna"}, {ID: 2, Name: "Anna de Vries"}, {ID: 3, Name: "Bas"}, {ID: 4, Name: "Éva"}}
	for body, want := range map[string]string{
		"@Anna de Vries kom je?":  "[2]",
		"@anna en @BAS":           "[1 3]",
		"mail anna@bas.nl":        "[]",
		"@Bassist":                "[]",
		"@éva! en nog eens @Éva.": "[4]",
		"(@Bas)":                  "[3]",
	} {
		got := store.Mentions(body, ps)
		if s := strings.ReplaceAll(strings.Trim(strings.Join(strings.Fields(strings.Trim(itoaList(got), "[]")), " "), " "), "  ", " "); "["+s+"]" != want {
			t.Errorf("Mentions(%q) = %v, want %s", body, got, want)
		}
	}
}

func itoaList(v []int64) string {
	s := make([]string, len(v))
	for i, x := range v {
		s[i] = itoa(x)
	}
	return "[" + strings.Join(s, " ") + "]"
}

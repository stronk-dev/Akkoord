package server

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"
)

type postPage struct {
	Post    postView
	Replies []replyView
}

func (f *releaseFixture) post(t *testing.T, body map[string]any) postView {
	t.Helper()
	var p postView
	want(t, f.a.do("POST", "/api/band/posts", body, &p), 201)
	return p
}

// counts: no number of replies, readers or followers in a channel's JSON.
var countKey = regexp.MustCompile(`"(messages|unread|replies_count|count|followers|readers|views|plays)":`)

// A lid posts on the band's channel; the audience decides who sees it (the
// release rule), as the band it names no member, it never lands in the
// band's Overleg, and no count leaves the server.
func TestChannelPosts(t *testing.T) {
	f := newReleaseFixture(t)
	a := f.a
	var first postView
	if code := f.b.do("POST", "/api/band/posts", map[string]any{"body": "x"}, &first); code != 201 {
		t.Fatalf("a second lid posts = %d", code) // lids post; invallers and aanhang never (lidOnly)
	}
	want(t, a.do("DELETE", "/api/band/posts/"+itoa(first.ID), nil, nil), 204)
	if code := f.fan.do("POST", "/api/band/posts", map[string]any{"body": "x"}, nil); code != 403 {
		t.Fatalf("aanhang posts = %d, want 403", code)
	}
	if code := a.do("POST", "/api/band/posts", map[string]any{"body": strings.Repeat("a", 2001)}, nil); code != 400 {
		t.Fatalf("a post of 2001 characters = %d", code)
	}
	if code := a.do("POST", "/api/band/posts", map[string]any{"body": "x", "audience": "iedereen"}, nil); code != 400 {
		t.Fatalf("an unknown audience = %d", code)
	}

	fans := f.post(t, map[string]any{"body": "Zaterdag oefenen we open, neem je vrienden mee.", "audience": "aanhang", "as_band": true})
	if fans.Author != "One" || !fans.AsBand || !fans.Lid || fans.Replies != "on" || fans.Page == "" {
		t.Fatalf("post as the band = %+v", fans)
	}
	scene := f.post(t, map[string]any{"body": "Nieuwe drummer gezocht.", "audience": "scene"})
	if scene.Author != "Anna · One" {
		t.Fatalf("a post by a lid reads %q", scene.Author)
	}

	path := func(p postView) string { return "/api/posts/" + itoa(p.ID) }
	for name, c := range map[string]*client{"lid": f.b, "aanhang": f.fan} {
		if got := c.do("GET", path(fans), nil, nil); got != 200 {
			t.Errorf("%s on an aanhang post = %d", name, got)
		}
	}
	for name, c := range map[string]*client{"other band": f.other, "blocked band": f.banned, "blocked person": f.personal} {
		if got := c.do("GET", path(fans), nil, nil); got != 404 {
			t.Errorf("%s on an aanhang post = %d, want 404", name, got)
		}
	}
	if got := f.other.do("GET", path(scene), nil, nil); got != 200 {
		t.Errorf("another band on a scene post = %d", got)
	}
	for name, c := range map[string]*client{"blocked band": f.banned, "blocked person": f.personal} {
		if got := c.do("GET", path(scene), nil, nil); got != 404 {
			t.Errorf("%s on a scene post = %d, want 404", name, got)
		}
	}
	if got := f.out.do("GET", path(scene), nil, nil); got == 200 {
		t.Errorf("signed out on a post = %d", got)
	}

	// The channel lists what the viewer may see, newest first; a post as
	// the band names no member, not even in the conversation's own JSON.
	var ch struct {
		Posts   []postView
		MayPost bool `json:"may_post"`
	}
	want(t, f.other.do("GET", "/api/directory/"+itoa(f.ws)+"/channel", nil, &ch), 200)
	if len(ch.Posts) != 1 || ch.Posts[0].ID != scene.ID || ch.MayPost {
		t.Fatalf("other band's channel = %+v", ch)
	}
	want(t, a.do("GET", "/api/directory/"+itoa(f.ws)+"/channel", nil, &ch), 200)
	if len(ch.Posts) != 2 || ch.Posts[0].ID != scene.ID || !ch.MayPost {
		t.Fatalf("own channel = %+v", ch)
	}
	var conv map[string]any
	want(t, f.fan.do("GET", "/api/convs/"+itoa(fans.ID), nil, &conv), 200)
	if b, _ := json.Marshal(conv); strings.Contains(string(b), "Anna") {
		t.Fatalf("a post as the band leaks: %s", b)
	}

	// Not in Overleg: no thread, no unread dot.
	var threads []map[string]any
	want(t, f.b.do("GET", "/api/threads", nil, &threads), 200)
	for _, th := range threads {
		if th["scope"] == "kanaal" {
			t.Fatalf("a post in Overleg: %v", th)
		}
	}
	var counts struct{ Unread int }
	want(t, f.b.do("GET", "/api/convs/counts", nil, &counts), 200)
	if counts.Unread != 0 {
		t.Fatalf("a post counts as unread in Overleg: %d", counts.Unread)
	}

	// Edit and delete are the band's; the post's message is not edited or
	// deleted through the message routes.
	want(t, f.b.do("PUT", "/api/band/posts/"+itoa(scene.ID), map[string]any{"body": "Nieuwe drummer gezocht, regio Utrecht."}, nil), 200)
	if code := a.do("PUT", "/api/messages/"+itoa(scene.Message), map[string]any{"text": "anders"}, nil); code != 400 {
		t.Fatalf("editing the post as a message = %d", code)
	}
	if code := a.do("DELETE", "/api/messages/"+itoa(scene.Message), nil, nil); code != 400 {
		t.Fatalf("deleting the post as a message = %d", code)
	}
	if code := f.other.do("PUT", "/api/band/posts/"+itoa(scene.ID), map[string]any{"body": "x"}, nil); code != 404 {
		t.Fatalf("another band edits the post = %d", code)
	}
	var page postPage
	want(t, f.other.do("GET", path(scene), nil, &page), 200)
	if page.Post.Body != "Nieuwe drummer gezocht, regio Utrecht." || page.Post.Edited == 0 || page.Post.Lid {
		t.Fatalf("edited post = %+v", page.Post)
	}
	if b, _ := json.Marshal(page); countKey.Match(b) {
		t.Fatalf("a count on a post page: %s", b)
	}
	want(t, a.do("DELETE", "/api/band/posts/"+itoa(fans.ID), nil, nil), 204)
	if got := f.fan.do("GET", path(fans), nil, nil); got != 404 {
		t.Fatalf("a deleted post = %d", got)
	}
	var log struct{ Log []map[string]any }
	want(t, a.do("GET", "/api/band/posts/log", nil, &log), 200)
	if len(log.Log) != 2 || log.Log[0]["action"] != "verwijderd" || !strings.Contains(log.Log[0]["snapshot"].(string), "open") {
		t.Fatalf("channel log = %v", log.Log)
	}
}

// A release announces itself with a post; the post goes with the release,
// and never quotes the song.
func TestChannelReleasePost(t *testing.T) {
	f := newReleaseFixture(t)
	a := f.a
	var song struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(f.song), nil, &song)
	want(t, a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"body": "Title: Een\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n", "base": song.Rev}, nil), 200)
	var refused map[string]any
	if code := a.do("POST", "/api/band/releases", map[string]any{"recording": f.take, "audience": "scene", "post": "zing de geheime regel van de nacht"}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("an announcing post with a lyric line = %d %v", code, refused)
	}
	code, rel := f.release(map[string]any{"recording": f.take, "audience": "scene", "title": "Nachtbus", "post": ""})
	page, _ := rel["post"].(string)
	if code != 201 || page == "" {
		t.Fatalf("release with a post = %d %v", code, rel)
	}
	id := page[strings.LastIndex(page, "/")+1:]
	var p postPage
	want(t, f.other.do("GET", "/api/posts/"+id, nil, &p), 200)
	if p.Post.Release == nil || p.Post.Release.Title != "Nachtbus" || p.Post.Author != "One" || !strings.Contains(p.Post.Body, "Nachtbus") {
		t.Fatalf("announcing post = %+v", p.Post)
	}
	if code := a.do("PUT", "/api/band/posts/"+id, map[string]any{"body": "Luister: " + lyricLine}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("an edit with a lyric line = %d %v", code, refused)
	}
	want(t, a.do("PUT", "/api/band/releases/"+relID(rel), map[string]any{"state": "withdrawn"}, nil), 200)
	if got := f.other.do("GET", "/api/posts/"+id, nil, nil); got != 404 {
		t.Fatalf("the post of a withdrawn release = %d", got)
	}
}

// Any signed-in account the post reaches replies at once, also on
// probation (its links wait); replies off refuses new ones; a lid's hide
// shows "Verborgen door de band" to others and the text to its author; the
// band can block the replier; Melden on a reply snapshots the earlier ones.
func TestChannelReplies(t *testing.T) {
	f := newReleaseFixture(t)
	a := f.a
	p := f.post(t, map[string]any{"body": "Wie komt er zaterdag?", "audience": "scene", "as_band": true})
	conv := "/api/convs/" + itoa(p.ID) + "/messages"
	reply := func(c *client, text string) (int, map[string]any) {
		var out map[string]any
		code := c.do("POST", conv, map[string]any{"text": text}, &out)
		return code, out
	}

	// Olga (another band, a new account on probation) replies at once.
	code, r1 := reply(f.other, "Ik kom met twee vrienden.")
	if code != 201 {
		t.Fatalf("a reply from another band = %d %v", code, r1)
	}
	// A reply keeps the band it was written from and the person's account
	// and name (route C), like the post itself.
	var ws, acct int64
	var label string
	f.st.DB.QueryRow(`SELECT coalesce(workspace_id, 0), coalesce(author_account, 0), author_label FROM messages WHERE id = ?`, int64(r1["id"].(float64))).Scan(&ws, &acct, &label)
	if ws == 0 || ws == f.ws || acct != account(f.other) || label != "Olga" {
		t.Fatalf("reply context: band %d, account %d, label %q", ws, acct, label)
	}
	f.st.DB.QueryRow(`SELECT coalesce(workspace_id, 0), author_label FROM messages WHERE id = ?`, p.Message).Scan(&ws, &label)
	if ws != f.ws || label == "" {
		t.Fatalf("post context: band %d, label %q", ws, label)
	}
	if code, _ := reply(f.other, "Kijk op www.voorbeeld.nl"); code != 403 {
		t.Fatalf("a link on probation = %d, want 403", code)
	}
	if code, _ := reply(f.other, strings.Repeat("a", 501)); code != 400 {
		t.Fatalf("a reply of 501 characters = %d", code)
	}
	if code, _ := reply(f.other, "@iedereen kom!"); code != 400 {
		t.Fatalf("@iedereen on a channel = %d", code)
	}
	if code := f.other.do("POST", conv, map[string]any{"text": "kaart", "card": map[string]any{"kind": "song", "id": f.song}}, nil); code != 400 {
		t.Fatalf("a card on a channel = %d", code)
	}
	if code := f.other.do("POST", "/api/messages/"+itoa(p.Message)+"/reactions", map[string]any{"key": "👍", "on": true}, nil); code != 400 {
		t.Fatalf("a reaction on a channel = %d", code)
	}
	code, r2 := reply(f.fan, "Ik ook!")
	if code != 201 {
		t.Fatalf("a reply from the aanhang = %d", code)
	}
	if code, _ := reply(f.personal, "hoi"); code != 404 {
		t.Fatalf("a reply from someone a lid blocked = %d, want 404", code)
	}

	// The lids hear of it in the bell, once per post per hour; the writer not.
	var notices []map[string]any
	want(t, f.b.do("GET", "/api/notices", nil, &notices), 200)
	n := 0
	for _, x := range notices {
		if x["kind"] == "reply" && x["conv"] == float64(p.ID) {
			n++
			if x["page"] != p.Page || x["conv_title"] != "het kanaal" {
				t.Fatalf("reply notice = %v", x)
			}
		}
	}
	if n != 1 {
		t.Fatalf("lid got %d reply notices, want 1: %v", n, notices)
	}

	// The labels: a player of another band as "Naam · Band", aanhang as the person.
	var page postPage
	want(t, f.other.do("GET", "/api/posts/"+itoa(p.ID), nil, &page), 200)
	if len(page.Replies) != 2 || page.Replies[0].Author != "Olga · Two" || page.Replies[1].Author != "Fan" || !page.Replies[0].Mine || !page.Post.MayReply {
		t.Fatalf("replies = %+v", page.Replies)
	}

	// Hide: others see the stub, the author the text and the reason.
	hide := "/api/posts/" + itoa(p.ID) + "/replies/" + itoa(int64(r1["id"].(float64))) + "/hide"
	if code := f.other.do("POST", hide, map[string]any{"reason": "x"}, nil); code != 403 && code != 404 {
		t.Fatalf("someone else hides = %d", code)
	}
	want(t, f.b.do("POST", hide, map[string]any{"reason": "Niet aardig"}, nil), 204)
	want(t, f.fan.do("GET", "/api/posts/"+itoa(p.ID), nil, &page), 200)
	if !page.Replies[0].Hidden || page.Replies[0].Body != "" || page.Replies[0].Reason != "" {
		t.Fatalf("hidden reply for others = %+v", page.Replies[0])
	}
	want(t, f.other.do("GET", "/api/posts/"+itoa(p.ID), nil, &page), 200)
	if !page.Replies[0].Hidden || page.Replies[0].Body != "Ik kom met twee vrienden." || page.Replies[0].Reason != "Niet aardig" {
		t.Fatalf("hidden reply for its author = %+v", page.Replies[0])
	}
	if code := f.b.do("POST", "/api/posts/"+itoa(p.ID)+"/replies/"+itoa(p.Message)+"/hide", map[string]any{}, nil); code != 404 {
		t.Fatalf("hiding the post itself = %d", code)
	}

	// Melden on a reply: the snapshot carries the earlier reply the reporter picked.
	r2id := int64(r2["id"].(float64))
	var rep struct{ ID int64 }
	want(t, a.do("POST", "/api/reports", map[string]any{"kind": "message", "id": r2id, "category": "spam", "context": []int64{int64(r1["id"].(float64))}}, &rep), 201)
	var snap string
	f.st.DB.QueryRow(`SELECT snapshot_json FROM reports WHERE id = ?`, rep.ID).Scan(&snap)
	if !strings.Contains(snap, "Ik ook!") || !strings.Contains(snap, "twee vrienden") {
		t.Fatalf("report snapshot = %s", snap)
	}

	// Replies to the aanhang only, then off: one tap, logged.
	want(t, a.do("PUT", "/api/band/posts/"+itoa(p.ID), map[string]any{"replies": "aanhang"}, nil), 200)
	if code, out := reply(f.other, "Nog een vraag"); code != 403 || out["replies_off"] != true {
		t.Fatalf("another band with replies for aanhang = %d %v", code, out)
	}
	if code, _ := reply(f.fan, "Nog eentje"); code != 201 {
		t.Fatalf("aanhang with replies for aanhang = %d", code)
	}
	want(t, a.do("PUT", "/api/band/posts/"+itoa(p.ID), map[string]any{"replies": "off"}, nil), 200)
	if code, _ := reply(f.fan, "En nu?"); code != 403 {
		t.Fatalf("aanhang with replies off = %d", code)
	}
	if code, _ := reply(f.b, "De band antwoordt nog wel."); code != 201 {
		t.Fatalf("a lid with replies off = %d", code)
	}
	want(t, f.other.do("GET", "/api/posts/"+itoa(p.ID), nil, &page), 200)
	if page.Post.MayReply || page.Post.Replies != "off" {
		t.Fatalf("replies off for others = %+v", page.Post)
	}
	var log struct{ Log []map[string]any }
	want(t, a.do("GET", "/api/band/posts/log", nil, &log), 200)
	acts := []string{}
	for _, e := range log.Log {
		acts = append(acts, e["action"].(string))
	}
	if strings.Join(acts, ",") != "reacties-off,reacties-aanhang,verborgen" {
		t.Fatalf("channel log = %v", acts)
	}

	// Blokkeren: the band's lid can block a replier from another band; the
	// blocked person then no longer sees the post.
	var olga struct{ ID int64 }
	f.other.do("GET", "/api/me", nil, &olga)
	want(t, a.do("POST", "/api/person-blocks", map[string]any{"member": olga.ID}, nil), 201)
	if got := f.other.do("GET", "/api/posts/"+itoa(p.ID), nil, nil); got != 404 {
		t.Fatalf("a blocked replier still sees the post = %d", got)
	}
}

// Every post that leaves the band is checked against all of the band's
// songs: one for everyone signed in like a public one, and a release's post
// and note also against songs the take does not link. A post for the
// aanhang alone stays unchecked (they are inside the band's circle).
func TestPostLyricsGuardCoversAllSongs(t *testing.T) {
	f := newReleaseFixture(t)
	a := f.a
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Ander liedje\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n"}, nil), 201)
	var refused map[string]any
	for _, aud := range []string{"scene", "public"} {
		refused = nil
		if code := a.do("POST", "/api/band/posts", map[string]any{"body": "Nieuw nummer: " + lyricLine, "audience": aud}, &refused); code != 400 || refused["lyrics"] != true {
			t.Fatalf("a %s post with a lyric line = %d %v", aud, code, refused)
		}
	}
	refused = nil
	if code := a.do("POST", "/api/band/releases", map[string]any{"recording": f.take, "audience": "scene",
		"note": "Live: " + lyricLine}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("a release note quoting another song of the band = %d %v", code, refused)
	}
	refused = nil
	if code := a.do("POST", "/api/band/releases", map[string]any{"recording": f.take, "audience": "scene",
		"post": "Luister: " + lyricLine}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("a release post quoting another song of the band = %d %v", code, refused)
	}
	p := f.post(t, map[string]any{"body": "Zaterdag spelen we weer.", "audience": "scene"})
	refused = nil
	if code := a.do("PUT", "/api/band/posts/"+itoa(p.ID), map[string]any{"body": lyricLine}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("an edit of a scene post with a lyric line = %d %v", code, refused)
	}
}

package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A take row says how many remarks the take has (G25 B3): only what the
// viewer would read on the take page. Replies, deleted and moderated remarks
// and remarks by someone the viewer blocked do not count, and a private
// round's remarks never reach a bandmate who cannot see the round.
func TestTakeCommentCounts(t *testing.T) {
	f := newTakeFixture(t)
	listCount := func(c *client, rec int64) (int, bool) {
		t.Helper()
		var rs []struct {
			ID       int64
			Comments int
		}
		want(t, c.do("GET", "/api/recordings", nil, &rs), 200)
		for _, r := range rs {
			if r.ID == rec {
				return r.Comments, true
			}
		}
		return 0, false
	}
	practice := func(c *client) []store.PracticeTake {
		t.Helper()
		var res struct{ Takes []store.PracticeTake }
		want(t, c.do("GET", "/api/songs/"+itoa(f.song)+"/tracks?practice=1", nil, &res), 200)
		return res.Takes
	}
	comment := func(c *client, rec int64, body map[string]any) int64 {
		t.Helper()
		var cm struct{ ID int64 }
		want(t, c.do("POST", "/api/recordings/"+itoa(rec)+"/comments", body, &cm), 201)
		return cm.ID
	}
	// The private round (Anna's, Cor helps): a remark in Een (0.2–1), one in
	// Geheim, a reply, a deleted one, and a general remark.
	first := comment(f.a, f.src.ID, map[string]any{"at": 0.5, "body": "hier te snel"})
	comment(f.c, f.src.ID, map[string]any{"at": 1.5, "body": "mooi"})
	comment(f.c, f.src.ID, map[string]any{"parent": first, "body": "klopt"})
	gone := comment(f.a, f.src.ID, map[string]any{"at": 0.6, "body": "weg"})
	want(t, f.a.do("DELETE", "/api/recordings/"+itoa(f.src.ID)+"/comments/"+itoa(gone), nil, nil), 204)
	var conv struct{ ID int64 }
	want(t, f.a.do("POST", f.path+"/conv", nil, &conv), 200)
	want(t, f.a.do("POST", "/api/convs/"+itoa(conv.ID)+"/messages", map[string]any{"text": "algemeen"}, nil), 201)

	for _, c := range []*client{f.a, f.c} {
		if n, ok := listCount(c, f.src.ID); !ok || n != 3 {
			t.Fatalf("round: want 3 remarks, got %d (listed %v)", n, ok)
		}
	}
	if _, ok := listCount(f.b, f.src.ID); ok {
		t.Fatal("a bandmate sees the private round")
	}
	// Een is a chapter of the whole recording: its own timed remark only.
	if ts := practice(f.a); len(ts) != 1 || ts[0].Comments != 1 {
		t.Fatalf("chapter count: %+v", ts)
	}
	if ts := practice(f.b); len(ts) != 0 {
		t.Fatalf("bandmate sees the round's chapter: %+v", ts)
	}

	// Published: the take is the band's, its own conversation.
	f.publish(t)
	published := practice(f.b)
	if len(published) != 1 || published[0].Kind != "take" {
		t.Fatalf("publish: %+v", published)
	}
	take := published[0].Recording
	remark := comment(f.c, take, map[string]any{"at": 0.3, "body": "deze 2e stem hier"})
	comment(f.a, take, map[string]any{"at": 0.4, "body": "ja"})
	if n, _ := listCount(f.b, take); n != 2 {
		t.Fatalf("take: want 2, got %d", n)
	}
	if ts := practice(f.b); len(ts) != 1 || ts[0].Comments != 2 {
		t.Fatalf("take in the dock: %+v", ts)
	}
	// Bas blocks Cor: Cor's remark is a stub for him, so it does not count.
	ctx := context.Background()
	bas, cor := meID(f.b), meID(f.c)
	if _, err := f.st.DB.Exec(`INSERT INTO person_blocks(account_id, blocked_member, created_at) VALUES (?, ?, unixepoch())`, f.st.MemberAccount(ctx, bas), cor); err != nil {
		t.Fatal(err)
	}
	if n, _ := listCount(f.b, take); n != 1 {
		t.Fatalf("blocked author counted: %d", n)
	}
	if n, _ := listCount(f.a, take); n != 2 {
		t.Fatalf("another member's block changed Anna's count: %d", n)
	}
	// Hidden by a moderator: nobody counts it.
	if _, err := f.st.DB.Exec(`UPDATE messages SET mod_hidden = 1 WHERE id = ?`, remark); err != nil {
		t.Fatal(err)
	}
	if n, _ := listCount(f.a, take); n != 1 {
		t.Fatalf("moderated remark counted: %d", n)
	}
}

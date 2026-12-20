package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestTopics(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Bogen")
	a := joined(t, ts, st, ws, "Mira")
	b := joined(t, ts, st, ws, "Rik")
	guest := joined(t, ts, st, ws, "Els")
	setTierDB(t, st, guest, store.TierAanhang)
	makeAdmin(t, st, a)
	p := seedPlein(t, a, "Gitaar", "onderwerp", "", "muzikanten")
	base := "/api/pleinen/" + itoa(p.ID) + "/topics"
	var out struct{ ID int64 }
	start := func(c *client, reg, text string, status int) {
		t.Helper()
		want(t, c.do("POST", base, map[string]string{"title": "Zessnarig", "text": text, "region": reg}, &out), status)
	}
	start(b, "unknown", "Vraag", 400)
	start(b, "", "https://example.org", 403)
	start(b, "utrecht", "Vraag", 201)
	id := out.ID
	topic := "/api/topics/" + itoa(id)
	for _, path := range []string{base, topic} {
		if code, body := raw(t, guest, path); code == 200 || strings.Contains(body, "Zessnarig") {
			t.Fatal("topic exposed", path, code)
		}
	}
	checkFollow := func(c *client, on bool) {
		t.Helper()
		var page struct{ Topic store.Topic }
		want(t, c.do("GET", topic, nil, &page), 200)
		if page.Topic.Region != "utrecht" || page.Topic.Following != on || page.Topic.Starter != "Rik" {
			t.Fatalf("topic %+v", page.Topic)
		}
	}
	checkFollow(b, true)
	checkFollow(a, false)
	if code, body := raw(t, a, "/api/search?q=Zessnarig"); code != 200 || !strings.Contains(body, "/scene/onderwerp/"+itoa(id)) {
		t.Fatalf("search %d %s", code, body)
	}
	var first int64
	if err := st.DB.QueryRow("SELECT id FROM messages WHERE conversation_id=?", id).Scan(&first); err != nil {
		t.Fatal(err)
	}
	reply := func(parent int64) int64 {
		t.Helper()
		code, m, why := pleinPost(t, a, id, map[string]any{"text": "Antwoord", "parent": parent})
		if code != 201 {
			t.Fatalf("reply %d: %v", code, why)
		}
		return m.ID
	}
	second := reply(first)
	checkFollow(a, true)
	want(t, a.do("PUT", topic+"/follow", map[string]bool{"on": false}, nil), 200)
	third := reply(second)
	checkFollow(a, false)
	var parent int64
	if err := st.DB.QueryRow("SELECT parent_id FROM messages WHERE id=?", third).Scan(&parent); err != nil || parent != second {
		t.Fatal(parent, err)
	}
	// The question and its quote must both respect a personal block.
	member := meIn(t, b, "").ID
	checkQuestion := func(visible bool) {
		t.Helper()
		code, body := raw(t, a, "/api/convs/"+itoa(id))
		if code != 200 || !strings.Contains(body, "Antwoord") || strings.Contains(body, "Vraag") != visible {
			t.Fatalf("question visible=%v, status %d: %s", visible, code, body)
		}
	}
	checkQuestion(true)
	want(t, a.do("POST", "/api/person-blocks", map[string]int64{"member": member}, nil), 201)
	checkQuestion(false)
	want(t, a.do("DELETE", "/api/person-blocks/"+itoa(member), nil, nil), 204)
	checkQuestion(true)
	// A moderator hiding the question also removes its text from the inline quote.
	want(t, a.do("POST", "/api/pleinen/"+itoa(p.ID)+"/messages/"+itoa(first)+"/hide", map[string]string{"reason": "Dubbel"}, nil), 204)
	checkQuestion(false)
	// The delay applies across the whole plein, including a different thread.
	want(t, a.do("PUT", "/api/pleinen/"+itoa(p.ID)+"/slow", map[string]int{"secs": 30}, nil), 200)
	slow, _, _ := pleinPost(t, b, p.Conv, map[string]any{"text": "Algemeen"})
	want(t, slow, 429)
	want(t, a.do("PUT", "/api/pleinen/"+itoa(p.ID)+"/slow", map[string]int{"secs": 0}, nil), 200)
	if _, err := st.DB.Exec("UPDATE conversations SET archived_at=created_at WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	code, _, _ := pleinPost(t, a, id, map[string]any{"text": "Gesloten"})
	want(t, code, 409)
	start(b, "", "Nog een vraag", 201)
	start(b, "", "Derde", 429)
	for i := 0; i < 5; i++ {
		start(a, "", "Vraag", 201)
	}
	start(a, "", "Zesde", 429)
}

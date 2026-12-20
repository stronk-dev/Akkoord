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

func TestTopicModeration(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Bogen")
	a, b, r, g := joined(t, ts, st, ws, "Mira"), joined(t, ts, st, ws, "Rik"), joined(t, ts, st, ws, "Nina"), joined(t, ts, st, ws, "Els")
	setTierDB(t, st, g, store.TierAanhang)
	makeAdmin(t, st, a)
	p := seedPlein(t, a, "Gitaar", "onderwerp", "", "muzikanten")
	q := seedPlein(t, a, "Snaren", "onderwerp", "", "muzikanten")
	base := "/api/pleinen/" + itoa(p.ID)
	grant := func(id int64) {
		t.Helper()
		want(t, a.do("PUT", "/api/pleinen/"+itoa(id)+"/moderators", map[string]any{"members": []int64{memberID(t, b)}}, nil), 200)
	}
	grant(p.ID)
	start := func(c *client) int64 {
		t.Helper()
		var x struct{ ID int64 }
		want(t, c.do("POST", base+"/topics", map[string]string{"title": "Zessnarig", "text": "Geheime vraag"}, &x), 201)
		return x.ID
	}
	id := start(r)
	path := "/api/topics/" + itoa(id)
	ch := store.TopicChange{Plein: p.ID, Title: "Zessnarig", Action: "lock", Reason: "Al beantwoord"}
	put := func(c *client, status int) { t.Helper(); want(t, c.do("PUT", path+"/moderation", ch, nil), status) }
	put(r, 403)
	ch.Reason = " "
	put(b, 400)
	ch.Reason = "Al beantwoord"
	put(b, 204)
	put(b, 409)
	ch.Locked = true
	code, _, _ := pleinPost(t, r, id, map[string]any{"text": "Toch nog"})
	want(t, code, 409)
	ch.Action = "rename"
	ch.Rename = "Akoestische gitaar"
	put(b, 204)
	ch.Title = ch.Rename
	ch.Action = "pin"
	put(b, 204)
	ch.Pinned = true
	ch.Action = "move"
	ch.Target = q.ID
	put(b, 403)
	grant(q.ID)
	put(b, 204)
	var page struct {
		Topic store.Topic
		Plein int64
	}
	want(t, r.do("GET", path, nil, &page), 200)
	topic := page.Topic
	if page.Plein != q.ID || topic.Pinned || !topic.Following || !topic.Locked || topic.LockedBy != "Rik" || topic.LockReason != "Al beantwoord" || topic.Title != ch.Title {
		t.Fatalf("after move %+v", page)
	}
	if code, body := raw(t, r, "/api/convs/"+itoa(id)); code != 200 || !strings.Contains(body, "Geheime vraag") {
		t.Fatalf("moved conversation %d %s", code, body)
	}
	put(b, 409)
	ch.Plein, ch.Action, ch.Pinned = q.ID, "unlock", false
	put(b, 204)
	code, msg, _ := pleinPost(t, r, id, map[string]any{"text": "Privébericht"})
	want(t, code, 201)
	dest := "/api/pleinen/" + itoa(q.ID)
	hide := dest + "/messages/" + itoa(msg.ID) + "/hide"
	want(t, b.do("POST", hide, map[string]any{"reason": "Oude privéreden"}, nil), 204)
	want(t, b.do("POST", hide, map[string]any{"reason": "Geen reclame", "publish_reason": true}, nil), 204)
	for _, c := range []*client{a, r} {
		code, body := raw(t, c, "/api/convs/"+itoa(id))
		if code != 200 || strings.Contains(body, `"hidden_by":"Rik"`) != (c == r) || strings.Contains(body, "Privébericht") != (c == r) {
			t.Fatalf("hidden %d %s", code, body)
		}
	}
	if _, err := st.DB.Exec("INSERT INTO plein_log(plein_id,at,actor_name,action,reason,snapshot) VALUES(?,1,'Melder','geweigerd','Geheim','Tekst')", q.ID); err != nil {
		t.Fatal(err)
	}
	for _, url := range []string{base + "/moderation", dest + "/moderation"} {
		if code, _ := raw(t, g, url); code == 200 {
			t.Fatal("fan saw log")
		}
		code, body := raw(t, r, url)
		if code != 200 || !strings.Contains(body, `"topic":`+itoa(id)) || !strings.Contains(body, "verplaatst") || !strings.Contains(body, "Rik") {
			t.Fatalf("log %d %s", code, body)
		}
		for _, word := range []string{"snapshot", "Geheim", "Melder", "Privébericht", "privéreden", "actor_account", "message_id"} {
			if strings.Contains(body, word) {
				t.Fatalf("reader log leaks %s: %s", word, body)
			}
		}
		if url == dest+"/moderation" && !strings.Contains(body, "Geen reclame") {
			t.Fatal(body)
		}
	}
	for i := 0; i < 4; i++ {
		path = "/api/topics/" + itoa(start(a))
		ch = store.TopicChange{Plein: p.ID, Title: "Zessnarig", Action: "pin", Reason: "Naslag"}
		if i < 3 {
			put(b, 204)
		} else {
			put(b, 409)
		}
	}
	// Import locks have no matching moderation entry. They cannot be lifted.
	if _, err := st.DB.Exec("UPDATE conversations SET archived_at=1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	path = "/api/topics/" + itoa(id)
	ch = store.TopicChange{Plein: q.ID, Title: "Akoestische gitaar", Locked: true, Action: "unlock", Reason: "Archief"}
	put(a, 403)
	var cafe, rules int64
	if err := st.DB.QueryRow("SELECT plein_id,rules FROM cafe").Scan(&cafe, &rules); err != nil {
		t.Fatal(err)
	}
	path = "/api/topics/" + itoa(rules)
	ch = store.TopicChange{Plein: cafe, Title: "Huisregels", Locked: true, Pinned: true, Action: "unlock", Reason: "Test"}
	put(a, 403)
}

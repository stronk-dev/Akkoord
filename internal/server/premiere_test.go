package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestReleasePremiere(t *testing.T) {
	type obj = map[string]any
	f := newReleaseFixture(t)
	ctx := context.Background()
	s := &server{st: f.st, hub: newHub()}
	want(t, f.fan.do("PUT", "/api/scene/follow/"+itoa(f.ws), obj{"on": true}, nil), 200)
	if _, err := f.st.DB.Exec("UPDATE recordings SET duration=180 WHERE id=?", f.take); err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(time.Hour).UnixMilli()
	code, _ := f.release(obj{"recording": f.take, "premiere": true})
	want(t, code, 400)
	code, r := f.release(obj{"recording": f.take, "premiere": true, "title": "Wolken", "release_at": when, "audience": "aanhang"})
	want(t, code, 201)
	id := relID(r)
	page := "/api/releases/" + id
	chat := page + "/chat"
	var v releaseView
	want(t, f.b.do("GET", page, nil, &v), 200)
	if !v.Premiere || v.PremiereStart != when || v.PremiereUntil != 0 || v.ServerNow == 0 || s.st.PremiereDue(ctx, v.ServerNow) {
		t.Fatalf("before launch %+v", v)
	}
	for _, url := range []string{page, page + "/audio", chat} {
		want(t, f.fan.do("GET", url, nil, nil), 404)
	}
	want(t, f.a.do("GET", chat, nil, nil), 404)
	start := time.Now().Add(-30 * time.Second).UnixMilli()
	if _, err := f.st.DB.Exec("UPDATE releases SET release_at=? WHERE id=?", start, id); err != nil {
		t.Fatal(err)
	}
	if !s.st.PremiereDue(ctx, time.Now().UnixMilli()) {
		t.Fatal("missing clock tick")
	}
	s.publishScheduled(ctx)
	s.publishScheduled(ctx)
	if s.st.PremiereDue(ctx, time.Now().UnixMilli()) {
		t.Fatal("duplicate clock tick")
	}
	var live releaseView
	want(t, f.fan.do("GET", page, nil, &live), 200)
	if !live.Premiere || live.PremiereStart != start || live.PremiereUntil != start+180000 || live.ServerNow < start+30000 || live.Mine {
		t.Fatalf("late arrival %+v", live)
	}
	var notices []alertNotice
	want(t, f.fan.do("GET", "/api/notices", nil, &notices), 200)
	found := 0
	for _, n := range notices {
		if n.Kind != "scene-live" {
			continue
		}
		found++
		a := alertOf(n.BandNotice)
		if n.Page != live.Page || a == nil || a.Path != live.Page || a.Kind != "volgen" || strings.Contains(a.Body, "Wolken") {
			t.Fatalf("notice %+v %+v", n, a)
		}
	}
	if found != 1 {
		t.Fatalf("launch notices %+v", notices)
	}
	for _, who := range []*client{f.other, f.banned} {
		want(t, who.do("GET", chat, nil, nil), 404)
		want(t, who.do("POST", chat, obj{"action": "post", "body": "Hoi"}, nil), 404)
	}
	if code, _, _ := f.out.raw("GET", chat, nil, nil); code < 400 {
		t.Fatal("chat without session")
	}
	var messages store.LiveChat
	post := obj{"action": "post", "body": "Wat een intro!"}
	want(t, f.fan.do("POST", chat, post, &messages), 200)
	if messages.Public || messages.Manager || len(messages.Messages) != 1 {
		t.Fatalf("chat %+v", messages)
	}
	var host store.LiveChat
	want(t, f.b.do("GET", chat, nil, &host), 200)
	if !host.Manager || len(host.Messages) != 1 {
		t.Fatalf("manager %+v", host)
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"premiere": false}, nil), 400)
	release, err := s.st.ReleaseByID(ctx, live.ID)
	if err != nil {
		t.Fatal(err)
	}
	room, err := s.chatRoom(ctx, "release", live.ID, release.PremiereHost)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.DB.Exec("UPDATE releases SET premiere_until=? WHERE id=?", time.Now().Add(-time.Second).UnixMilli(), id); err != nil {
		t.Fatal(err)
	}
	if err := s.st.ChangeLiveChat(ctx, room, release.PremiereHost, "Mira", store.LiveChatAction{Action: "post", Body: "Te laat"}); err != store.ErrNotFound {
		t.Fatalf("in-flight post at end: %v", err)
	}
	var ended releaseView
	want(t, f.fan.do("GET", page, nil, &ended), 200)
	if ended.Premiere || ended.PremiereStart != 0 || ended.Audio == "" {
		t.Fatalf("afterwards %+v", ended)
	}
	var history store.LiveChat
	want(t, f.fan.do("GET", chat, nil, &history), 200)
	if !history.Closed || len(history.Messages) != 1 {
		t.Fatalf("retention %+v", history)
	}
	want(t, f.fan.do("POST", chat, post, nil), 403)
	if ns := followNotices(t, f.fan); len(ns) != 1 || ns[0].Page != live.Page {
		t.Fatalf("ended notice %+v", ns)
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"state": "withdrawn"}, nil), 200)
	want(t, f.fan.do("GET", chat, nil, nil), 404)
	if len(followNotices(t, f.fan)) != 0 {
		t.Fatal("withdrawn notice")
	}
}

func TestMusicianPremiereWithoutBand(t *testing.T) {
	type obj = map[string]any
	f := newReleaseFixture(t)
	endMembership(t, f.st, f.a)
	endMembership(t, f.st, f.other)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"name": "Kompas", "on": true, "instruments": []string{"zang"}}, nil), 200)
	want(t, f.other.do("PUT", "/api/muzikanten/"+itoa(cardID(t, f.a))+"/follow", obj{"on": true}, nil), 200)
	rec := cardUpload(t, f.a, "Buiten", fakeMP3(750))
	cardRecReady(t, f.a, rec.ID)
	if _, err := f.st.DB.Exec("UPDATE card_recordings SET duration=180 WHERE id=?", rec.ID); err != nil {
		t.Fatal(err)
	}
	var x releaseView
	want(t, f.a.do("POST", "/api/me/releases", obj{"recording": rec.ID, "own_work": true, "premiere": true, "release_at": time.Now().Add(time.Hour).UnixMilli()}, &x), 201)
	page := "/api/releases/" + itoa(x.ID)
	want(t, f.other.do("GET", page+"/chat", nil, nil), 404)
	if _, err := f.st.DB.Exec("UPDATE releases SET release_at=? WHERE id=?", time.Now().Add(-time.Second).UnixMilli(), x.ID); err != nil {
		t.Fatal(err)
	}
	s := &server{st: f.st, hub: newHub()}
	s.publishScheduled(context.Background())
	var host store.LiveChat
	want(t, f.a.do("GET", page+"/chat", nil, &host), 200)
	if !host.Manager || host.Public {
		t.Fatalf("owner %+v", host)
	}
	want(t, f.other.do("POST", page+"/chat", obj{"action": "post", "body": "Mooi!"}, nil), 200)
	var notices []alertNotice
	want(t, f.other.do("GET", "/api/notices", nil, &notices), 200)
	found := false
	for _, n := range notices {
		if n.Kind == "scene-live" && n.Page == x.Page && n.FollowCard == x.Card {
			found = true
		}
	}
	if !found {
		t.Fatalf("musician notice %+v, view %+v", notices, x)
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": false}, nil), 200)
	want(t, f.other.do("GET", page+"/chat", nil, nil), 404)
}

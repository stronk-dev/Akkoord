package server

import (
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestReleaseVideoPremiere(t *testing.T) {
	f, v := releaseVideoFixture(t, false)
	ctx := t.Context()
	slug := publicSlug(t, f.host)
	setVideoTarget(t, f.s, f.ws, "frameworks", true)
	const path = "/api/band/releases"
	when := time.Now().Add(2 * time.Hour).UnixMilli()
	var plan releaseView
	req := map[string]any{"title": "Zandweg", "audience": "public", "media_id": v.ID, "own_work": true, "rights": true, "premiere": true}
	want(t, f.host.do("POST", path, req, nil), 400)
	req["release_at"] = when
	want(t, f.host.do("POST", path, req, &plan), 201)
	id := itoa(plan.ID)
	if !plan.Premiere || plan.PremiereStart != when || plan.PremiereUntil != 0 || plan.Public != "" {
		t.Fatal(plan)
	}
	public := "/p/" + slug + "/r/" + id
	api := "/api/releases/" + id
	for i := 0; i < 4; i++ {
		f.s.fwTick(ctx)
	}
	key := f.st.ReleaseVideoKey(ctx, plan.ID)
	if key == "" {
		t.Fatal("the scheduled video is not prepared")
	}
	if _, err := f.st.PublicFWVideo(ctx, v.ID); err != nil {
		t.Fatal("delivery copy not prepared", err)
	}
	watch := "/kijken/" + key
	for _, url := range []string{api, plan.Video, api + "/play", api + "/chat", public, watch, "/api" + watch} {
		code, _, _ := f.visitor.raw("GET", url, nil, nil)
		want(t, code, 404)
	}
	want(t, f.visitor.do("POST", "/api"+watch+"/play", nil, nil), 404)
	want(t, f.host.do("GET", api+"/chat", nil, nil), 404)
	start := time.Now().Add(-1 * time.Second).UnixMilli()
	f.exec("UPDATE releases SET release_at=? WHERE id=?", start, plan.ID)
	f.s.publishScheduled(ctx)
	var shown releaseView
	want(t, f.visitor.do("GET", api, nil, &shown), 200)
	if !shown.Premiere || shown.PremiereStart != start || shown.PremiereUntil != start+int64(v.Duration*1000) || shown.ServerNow < start+1000 || shown.Video == "" || shown.MediaID != 0 {
		t.Fatal("wrong playout", shown)
	}
	var signed videoGrant
	want(t, f.visitor.do("GET", api+"/play", nil, &signed), 200)
	if signed.Via != "frameworks" || signed.Token == "" {
		t.Fatal("member grant missing", signed.Via)
	}
	var room store.LiveChat
	want(t, f.visitor.do("POST", api+"/chat", map[string]any{"action": "post", "body": "Mooi refrein"}, &room), 200)
	if !room.Public || room.Manager || len(room.Messages) != 1 {
		t.Fatal("not a fresh release room", room)
	}
	want(t, f.member.do("GET", api+"/chat", nil, &room), 200)
	if !room.Manager {
		t.Fatal("missing moderator")
	}
	code, body, _ := pubGet(t, f.ts.URL+public, nil)
	if code != 200 || !strings.Contains(body, watch) || !strings.Contains(body, "Nu in première") || !strings.Contains(body, "#t=") || strings.Contains(body, "/api/media") || strings.Contains(body, "Mooi refrein") {
		t.Fatalf("public release: %d %v", code, body)
	}
	code, body, _ = pubGet(t, f.ts.URL+watch, nil)
	if code != 200 || !strings.Contains(body, `data-start="`+itoa(start)+`"`) || !strings.Contains(body, "Meekijken") || strings.Contains(body, "/chat") {
		t.Fatalf("public watch: %d %v", code, body)
	}
	var grant publicLiveGrant
	want(t, f.visitor.do("POST", "/api"+watch+"/play", nil, &grant), 200)
	if !strings.Contains(grant.URL, "fwjwt=") || strings.Contains(grant.URL, signed.Token) {
		t.Fatal("no separate viewer token")
	}
	f.exec("UPDATE releases SET mod_hidden=1 WHERE id=?", plan.ID)
	for _, url := range []string{api, api + "/chat", api + "/play", plan.Audio, plan.Video, public, watch} {
		code, _, _ = f.visitor.raw("GET", url, nil, nil)
		want(t, code, 404)
	}
	want(t, f.visitor.do("POST", "/api"+watch+"/play", nil, nil), 404)
}

func TestMusicianVideoPremiere(t *testing.T) {
	f, v := releaseVideoFixture(t, true)
	ctx := t.Context()
	when := time.Now().Add(time.Hour).UnixMilli()
	var plan releaseView
	want(t, f.host.do("POST", "/api/me/releases", map[string]any{"media_id": v.ID, "title": "Wolken", "premiere": true, "release_at": when, "audience": "scene"}, &plan), 201)
	api := "/api/releases/" + itoa(plan.ID)
	want(t, f.member.do("GET", api+"/chat", nil, nil), 404)
	f.exec("UPDATE releases SET release_at=? WHERE id=?", time.Now().Add(-time.Second).UnixMilli(), plan.ID)
	f.s.publishScheduled(ctx)
	var out releaseView
	want(t, f.visitor.do("GET", api, nil, &out), 200)
	if !out.Premiere || out.Video == "" || out.Audio == "" || out.Public != "" || out.PremiereUntil <= out.ServerNow {
		t.Fatal(out)
	}
	var grant videoGrant
	want(t, f.visitor.do("GET", api+"/play", nil, &grant), 200)
	if grant.Via != "akkoord" {
		t.Fatal(grant.Via)
	}
	var room store.LiveChat
	want(t, f.host.do("GET", api+"/chat", nil, &room), 200)
	if !room.Manager || room.Public || room.Closed {
		t.Fatal(room)
	}
	f.exec("UPDATE releases SET premiere_until=? WHERE id=?", time.Now().Add(-time.Second).UnixMilli(), plan.ID)
	var ordinary releaseView
	want(t, f.visitor.do("GET", api, nil, &ordinary), 200)
	if ordinary.Premiere || ordinary.Video != out.Video {
		t.Fatal("did not return to normal video")
	}
	want(t, f.host.do("GET", api+"/chat", nil, &room), 200)
	if !room.Closed {
		t.Fatal("chat still active")
	}
}

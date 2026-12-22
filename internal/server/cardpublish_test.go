package server

import (
	"context"
	"html"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestMusicianPagePublishing(t *testing.T) {
	f := newReleaseFixture(t)
	establishPublisher(t, f)
	type obj = map[string]any
	rec := cardUpload(t, f.a, "Private file name", fakeMP3(1000))
	cardRecReady(t, f.a, rec.ID)
	on := obj{"on": true}
	card := obj{"on": true, "name": "Avondlicht", "instruments": []string{"zang"}, "availability": "Alleen op woensdag", "bands": []int64{}}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	id := cardID(t, f.a)
	path := "/api/muzikanten/" + itoa(id)
	want(t, f.other.do("PUT", path+"/follow", on, nil), 200)
	pub := obj{"recording": rec.ID, "title": "Golfslag", "audience": "public", "rights": true, "own_work": true, "download": true, "post": "Mijn nieuwe lied"}
	want(t, f.a.do("POST", "/api/me/releases", pub, nil), 400)
	var settings struct {
		URL string `json:"public_url"`
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", on, &settings), 200)
	if !strings.HasPrefix(settings.URL, "/muzikant/") {
		t.Fatal(settings)
	}
	want(t, f.a.do("POST", "/api/songs", obj{"body": "Title: Ander liedje\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n"}, nil), 201)
	for _, key := range []string{"title", "note", "post"} {
		saved := pub[key]
		pub[key] = lyricLine
		var refused obj
		if code := f.a.do("POST", "/api/me/releases", pub, &refused); code != 400 || refused["lyrics"] != true {
			t.Fatalf("unprotected %s: %d %#v", key, code, refused)
		}
		pub[key] = saved
	}
	want(t, f.a.do("POST", "/api/me/posts", obj{"body": lyricLine, "audience": "public"}, nil), 400)
	pub["own_work"] = false
	want(t, f.a.do("POST", "/api/me/releases", pub, nil), 400)
	pub["own_work"] = true
	var release releaseView
	want(t, f.a.do("POST", "/api/me/releases", pub, &release), 201)
	if release.Card != id || release.Band != 0 || !release.Mine || release.Post == "" || release.Public != settings.URL+"/r/"+itoa(release.ID) {
		t.Fatalf("release %#v", release)
	}
	want(t, f.a.do("POST", "/api/me/releases", pub, nil), 409)
	if notices := followNotices(t, f.other); len(notices) != 1 || notices[0].Page != release.Page {
		t.Fatalf("follower notices: %+v", notices)
	}
	api := "/api/releases/" + itoa(release.ID)
	mine := "/api/me/releases/" + itoa(release.ID)
	want(t, f.other.do("PUT", mine, obj{"state": "withdrawn"}, nil), 404)
	want(t, f.other.do("PUT", mine+"/cover", obj{"cover": "none"}, nil), 404)
	want(t, f.personal.do("GET", api, nil, nil), 404)
	var other releaseView
	want(t, f.other.do("GET", api, nil, &other), 200)
	if other.Mine || other.Recording != 0 || other.TakeName != "" || other.Followed == nil || !*other.Followed {
		t.Fatal(other)
	}
	want(t, f.other.do("GET", other.Audio, nil, nil), 200)
	want(t, f.other.do("GET", other.Download, nil, nil), 200)
	var nums struct{ Followers int }
	want(t, f.a.do("GET", "/api/me/numbers", nil, &nums), 200)
	if nums.Followers != 1 {
		t.Fatal(nums)
	}
	var v struct {
		Posts    []postView `json:"channel_posts"`
		Releases []releaseView
	}
	want(t, f.other.do("GET", path, nil, &v), 200)
	if len(v.Posts) != 1 || len(v.Releases) != 1 || v.Posts[0].MayReply || v.Posts[0].Author != "Avondlicht" {
		t.Fatalf("card %#v", v)
	}
	var channel struct {
		Posts    []postView
		Releases []releaseView
	}
	want(t, f.fan.do("GET", path, nil, nil), 403)
	var fan map[string]any
	want(t, f.fan.do("GET", path+"/channel", nil, &fan), 200)
	if fan["card"] != nil || fan["contact"] != nil || fan["releases"] == nil {
		t.Fatalf("channel got profile data: %+v", fan)
	}
	want(t, f.other.do("GET", path+"/channel", nil, &channel), 200)
	if len(channel.Posts) != 1 || len(channel.Releases) != 1 {
		t.Fatal(channel)
	}
	pid := itoa(v.Posts[0].ID)
	replies := "/api/convs/" + pid + "/messages"
	msg := obj{"text": "Privéreactie"}
	want(t, f.other.do("POST", replies, msg, nil), 403)
	want(t, f.other.do("PUT", "/api/me/posts/"+pid, obj{"replies": "on"}, nil), 404)
	want(t, f.a.do("PUT", "/api/me/posts/"+pid, obj{"replies": "on"}, nil), 200)
	want(t, f.other.do("POST", replies, msg, nil), 201)
	var scenePost postView
	want(t, f.a.do("POST", "/api/me/posts", obj{"body": "Alleen voor de scene"}, &scenePost), 201)
	if scenePost.Public != "" || scenePost.Audience != "scene" || scenePost.Replies != "off" {
		t.Fatal(scenePost)
	}
	get := func(path string, expected int) string {
		t.Helper()
		code, b, h := pubGet(t, f.ts.URL+path, nil)
		if code != expected {
			t.Fatalf("GET %s %d expected %d", path, code, expected)
		}
		if code == 200 && strings.Contains(h.Get("Content-Type"), "text/html") && !strings.Contains(h.Get("X-Robots-Tag"), "noindex") {
			t.Fatalf("indexable %v", h)
		}
		return string(b)
	}
	feed := settings.URL + "/feed.rss"
	post := settings.URL + "/bericht/" + pid
	for _, p := range []string{settings.URL, post, release.Public, release.Public + "/embed", feed} {
		page := get(p, 200)
		for _, s := range []string{"woensdag", "Private file name", "Privéreactie", "Alleen voor de scene", "followers", "plays", "Olga", "<script"} {
			// The fixed player and listen report (E83) on the page; the
			// listen report alone in the embed.
			if s == "<script" && (p == release.Public && strings.Count(page, s) == 2 || p == release.Public+"/embed" && strings.Count(page, s) == 1) &&
				strings.Contains(page, releaseListenJS[:60]) && !strings.Contains(page, "<script src") {
				continue
			}
			if strings.Contains(page, s) {
				t.Fatalf("%s leaked %s", p, s)
			}
		}
		if !strings.Contains(page, "Golfslag") {
			t.Fatalf("missing release in %s", p)
		}
	}
	get(settings.URL+"/photo", 404)
	get("/melden?u="+settings.URL, 200)
	get(settings.URL+"/bericht/"+itoa(scenePost.ID), 404)
	get(release.Public+"/audio", 404)
	urls := regexp.MustCompile(`(?:src|href)="([^"]+/(?:audio|download)\?[^"]+)"`).FindAllStringSubmatch(get(release.Public, 200), -1)
	if len(urls) != 2 {
		t.Fatal(urls)
	}
	audio := html.UnescapeString(urls[0][1])
	for _, u := range urls {
		get(html.UnescapeString(u[1]), 200)
	}
	if err := f.st.SetMusicianPages(context.Background(), store.Actor{}, false); err != nil {
		t.Fatal(err)
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", on, nil), 403)
	for _, p := range []string{settings.URL, feed, post, release.Public, audio} {
		get(p, 404)
	}
	want(t, f.other.do("GET", api, nil, nil), 200)
	if err := f.st.SetMusicianPages(context.Background(), store.Actor{}, true); err != nil {
		t.Fatal(err)
	}
	get(audio, 200)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": false}, nil), 200)
	get(audio, 404)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", on, nil), 200)
	get(audio, 200)
	// Removing an account removes its channel, but replies elsewhere remain.
	own := cardUpload(t, f.c, "Nog een lied", fakeMP3(900))
	cardRecReady(t, f.c, own.ID)
	card["name"] = "Vlinder"
	want(t, f.c.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	var cc struct {
		URL string `json:"public_url"`
	}
	want(t, f.c.do("PUT", "/api/me/muzikantkaart/public", on, &cc), 200)
	pub["recording"] = own.ID
	// Openbaar waits for the end of the probation period.
	if _, err := f.st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(f.c)); err != nil {
		t.Fatal(err)
	}
	var single releaseView
	want(t, f.c.do("POST", "/api/me/releases", pub, &single), 201)
	get(single.Public, 200)
	want(t, f.c.do("POST", replies, obj{"text": "Blijft staan"}, nil), 201)
	want(t, f.c.do("POST", "/api/account/delete", obj{"confirm": "verwijderen"}, nil), 200)
	get(single.Public, 404)
	get(cc.URL, 404)
	var thread struct{ Replies []replyView }
	want(t, f.a.do("GET", "/api/posts/"+pid, nil, &thread), 200)
	if len(thread.Replies) != 2 || thread.Replies[1].Body != "Blijft staan" {
		t.Fatalf("other channel: %#v", thread)
	}
	want(t, f.a.do("DELETE", "/api/me/opnames/"+itoa(rec.ID), nil, nil), 204)
	get(audio, 404)
	get(post, 404)
	want(t, f.other.do("GET", api, nil, nil), 404)
	want(t, f.a.do("DELETE", "/api/me/muzikantkaart", nil, nil), 204)
	get(settings.URL, 404)
	want(t, f.other.do("GET", "/api/posts/"+itoa(scenePost.ID), nil, nil), 404)
}

func TestCardChannelWithoutBand(t *testing.T) {
	f := newReleaseFixture(t)
	endMembership(t, f.st, f.a)
	endMembership(t, f.st, f.other)
	type obj = map[string]any
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"name": "Maan", "on": true, "instruments": []string{"zang"}}, nil), 200)
	rec := cardUpload(t, f.a, "Buiten", fakeMP3(750))
	cardRecReady(t, f.a, rec.ID)
	var release releaseView
	want(t, f.a.do("POST", "/api/me/releases", obj{"recording": rec.ID, "own_work": true}, &release), 201)
	want(t, f.other.do("GET", release.Audio, nil, nil), 200)
	var post postView
	want(t, f.a.do("POST", "/api/me/posts", obj{"body": "Eerste lied", "replies": "on"}, &post), 201)
	var reply store.Message
	want(t, f.other.do("POST", "/api/convs/"+itoa(post.ID)+"/messages", obj{"text": "Mooi!"}, &reply), 201)
	var notices []alertNotice
	want(t, f.a.do("GET", "/api/notices", nil, &notices), 200)
	found := false
	for _, n := range notices {
		if n.Kind == "reply" && n.Page == post.Page {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing reply to %s in %+v", post.Page, notices)
	}
	hide := "/api/me/posts/" + itoa(post.ID) + "/replies/" + itoa(reply.ID) + "/hide"
	want(t, f.other.do("POST", hide, obj{"hide": true}, nil), 404)
	want(t, f.a.do("POST", hide, obj{"hide": true}, nil), 204)
	for _, viewer := range []*client{f.a, f.other} {
		var entries struct{ Log []store.ChannelLogEntry }
		want(t, viewer.do("GET", "/api/me/posts/log", nil, &entries), 200)
		if viewer == f.a && (len(entries.Log) != 1 || entries.Log[0].Snapshot != "Mooi!") || viewer == f.other && len(entries.Log) != 0 {
			t.Fatal(entries)
		}
	}
	want(t, f.other.do("DELETE", "/api/messages/"+itoa(reply.ID), nil, nil), 204)
	want(t, f.a.do("PUT", "/api/me/releases/"+itoa(release.ID), obj{"state": "withdrawn"}, nil), 204)
	want(t, f.other.do("GET", release.Audio, nil, nil), 404)
}

package server

import (
	"regexp"
	"strings"
	"testing"
)

// The press-kit clip plays its public source as-is (M63, band leader 25 Dec
// 2026: "waarom uberhaupt max 30s? … gewoon as-is? either video or audio or
// both??"): from the chosen second to the end, no 30 s cap, no cut, no
// copy. Audio plays as audio; a public replay and a video release play as
// video through the watch page (public video only via Frameworks), from the
// same second; a video release keeps its sound as the audio fallback.

// clipBlock: the clip's block of a page, "" without one.
func clipBlock(page, id string) string {
	m := regexp.MustCompile(`(?s)id="` + id + `".*?</(section|div)>`).FindString(page)
	return m
}

func TestPressKitClipAsIs(t *testing.T) {
	f := newPublicFixture(t)
	a, base := f.a, f.ts.URL
	var doc struct {
		Clips []struct {
			Kind  string `json:"kind"`
			ID    int64  `json:"id"`
			Video bool   `json:"video"`
		} `json:"clips"`
		ClipLen *int `json:"clip_len"`
	}
	want(t, a.do("GET", "/api/band/presskit", nil, &doc), 200)
	if len(doc.Clips) != 1 || doc.Clips[0].Video || doc.ClipLen != nil {
		t.Fatalf("choices = %+v, clip_len %v", doc.Clips, doc.ClipLen)
	}
	want(t, a.do("PUT", "/api/band/presskit", map[string]any{"on": true, "tracks": true, "clip_kind": "release", "clip_id": doc.Clips[0].ID, "clip_start": 2}, nil), 200)
	for _, p := range [][2]string{{"/p/" + f.slug + "/perskit", "kitClip"}, {"/p/" + f.slug, "pubClip"}} {
		code, page, _ := pubGet(t, base+p[0], nil)
		b := clipBlock(page, p[1])
		if code != 200 || !strings.Contains(b, `/audio?`) || !regexp.MustCompile(`#t=2"`).MatchString(b) || strings.Contains(b, "#t=2,") || !strings.Contains(b, "vanaf 0:02") {
			t.Fatalf("%s: the clip does not play from 0:02 to the end:\n%s", p[0], b)
		}
	}
}

// A public replay as the clip: it plays as video on the watch page from the
// chosen second; withdrawn, it leaves both pages and the editor says why.
func TestPressKitClipReplay(t *testing.T) {
	f, p, _ := publicJam(t)
	ctx := t.Context()
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx) // final DVR status
	rows := f.s.publicLiveRows(ctx, f.ws, 0)
	if len(rows) != 1 || !rows[0].Replay {
		t.Fatalf("no public replay: %+v", rows)
	}
	watch := rows[0].Href() // the link the band page gives the replay
	slug := publicSlug(t, f.host)
	type choice struct {
		Kind  string `json:"kind"`
		ID    int64  `json:"id"`
		Title string `json:"title"`
		Video bool   `json:"video"`
	}
	var doc struct {
		Clips  []choice `json:"clips"`
		ClipOK bool     `json:"clip_ok"`
	}
	want(t, f.host.do("GET", "/api/band/presskit", nil, &doc), 200)
	var replay *choice
	for i, c := range doc.Clips {
		if c.Kind == "replay" {
			replay = &doc.Clips[i]
		}
	}
	if replay == nil || replay.ID != p.ID || !replay.Video || replay.Title != "De Poolster" {
		t.Fatalf("no public replay among the choices: %+v", doc.Clips)
	}
	want(t, f.host.do("PUT", "/api/band/presskit", map[string]any{"on": true, "live": true, "clip_kind": "replay", "clip_id": p.ID, "clip_start": 75}, nil), 200)
	for _, pg := range [][2]string{{"/p/" + slug + "/perskit", "kitClip"}, {"/p/" + slug, "pubClip"}} {
		code, page, _ := pubGet(t, f.ts.URL+pg[0], nil)
		b := clipBlock(page, pg[1])
		if code != 200 || !strings.Contains(b, watch+`?t=75"`) || strings.Contains(b, "<audio") || !strings.Contains(b, "vanaf 1:15") || strings.Contains(b, "fwjwt") {
			t.Fatalf("%s: the replay clip is not a video from 1:15:\n%s", pg[0], b)
		}
	}
	// Withdrawn: gone from both pages, the editor says why.
	want(t, f.host.do("DELETE", p.path()+"/replay", nil, nil), 204)
	for _, pg := range [][2]string{{"/p/" + slug + "/perskit", "kitClip"}, {"/p/" + slug, "pubClip"}} {
		if _, page, _ := pubGet(t, f.ts.URL+pg[0], nil); clipBlock(page, pg[1]) != "" {
			t.Fatalf("%s still plays a withdrawn replay", pg[0])
		}
	}
	want(t, f.host.do("GET", "/api/band/presskit", nil, &doc), 200)
	if doc.ClipOK {
		t.Fatal("the editor calls a withdrawn replay fine")
	}
}

// A video release as the clip plays as video from the chosen second, with
// its sound as the fallback where the watch page cannot play.
func TestPressKitClipVideoRelease(t *testing.T) {
	f, v := releaseVideoFixture(t, false)
	slug := publicSlug(t, f.host)
	var saved releaseView
	want(t, f.host.do("POST", "/api/band/releases", map[string]any{"media_id": v.ID, "title": "Schuim", "audience": "public", "own_work": true, "rights": true}, &saved), 201)
	setVideoTarget(t, f.s, f.ws, "frameworks", false)
	for i := 0; i < 4; i++ {
		f.s.fwTick(t.Context())
	}
	key := f.st.ReleaseVideoKey(t.Context(), saved.ID)
	if key == "" {
		t.Fatal("no public video key")
	}
	var doc struct {
		Clips []struct {
			Kind  string `json:"kind"`
			ID    int64  `json:"id"`
			Video bool   `json:"video"`
		} `json:"clips"`
	}
	want(t, f.host.do("GET", "/api/band/presskit", nil, &doc), 200)
	if len(doc.Clips) == 0 || doc.Clips[0].Kind != "release" || doc.Clips[0].ID != saved.ID || !doc.Clips[0].Video {
		t.Fatalf("choices = %+v", doc.Clips)
	}
	want(t, f.host.do("PUT", "/api/band/presskit", map[string]any{"on": true, "tracks": true, "clip_kind": "release", "clip_id": saved.ID, "clip_start": 3}, nil), 200)
	code, page, _ := pubGet(t, f.ts.URL+"/p/"+slug+"/perskit", nil)
	b := clipBlock(page, "kitClip")
	if code != 200 || !strings.Contains(b, `/kijken/`+key+`?t=3"`) || !strings.Contains(b, "<audio") || !regexp.MustCompile(`#t=3"`).MatchString(b) {
		t.Fatalf("the video release clip lacks its video or its sound from 0:03:\n%s\n%v", b, doc.Clips)
	}
}

package server

import (
	"image/jpeg"
	"regexp"
	"strings"
	"testing"
)

func TestReleasePreview(t *testing.T) {
	f := newPublicFixture(t)
	code, page, h := pubGet(t, f.ts.URL+f.pub, nil)
	if code != 200 || strings.Contains(page, "<textarea") || !strings.Contains(page, "summary_large_image") || !strings.Contains(page, `id="listen"`) ||
		!strings.Contains(h.Get("Content-Security-Policy"), "script-src 'sha256-") || strings.Contains(page, "data-follow-path=") {
		t.Fatal(code, h, page)
	}
	img := regexp.MustCompile(`property="og:image" content="([^"]+)"`).FindStringSubmatch(page)
	if len(img) != 2 || !strings.Contains(img[1], f.pub+"/og.jpg") {
		t.Fatal(img)
	}
	code, data, response := pubGet(t, img[1], nil)
	cfg, err := jpeg.DecodeConfig(strings.NewReader(data))
	if code != 200 || response.Get("Content-Type") != "image/jpeg" || err != nil || cfg.Width != 1200 || cfg.Height != 630 {
		t.Fatalf("invalid preview %d %v %v", code, cfg, err)
	}
	if code, again, _ := pubGet(t, img[1], nil); code != 200 || again != data {
		t.Fatal("unstable preview")
	}
	code, inside, _ := f.other.raw("GET", f.pub, nil, nil)
	if code != 200 || !strings.Contains(string(inside), `data-follow-path="/api/scene/follow/`) {
		t.Fatal("signed-in follow missing")
	}
	cache := &f.jobs.s.previewCards
	count := func() int { cache.Lock(); defer cache.Unlock(); return len(cache.items) }
	if count() != 1 {
		t.Fatal("missing cached artwork")
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+f.id, map[string]any{"state": "withdrawn"}, nil), 200)
	if count() != 0 {
		t.Fatal("artwork retained after withdrawal")
	}
	code, _, _ = pubGet(t, img[1], nil)
	want(t, code, 404)
}

func TestReleasePreviewVideo(t *testing.T) {
	f, v := releaseVideoFixture(t, false)
	var saved releaseView
	want(t, f.host.do("POST", "/api/band/releases", map[string]any{"media_id": v.ID, "title": "Schuim", "audience": "scene", "own_work": false}, &saved), 201)
	var link testPreview
	path := "/api/band/releases/secret-links/" + itoa(saved.ID)
	want(t, f.member.do("POST", path, map[string]any{}, nil), 404)
	want(t, f.host.do("POST", path, map[string]any{"days": 2, "plays": 2}, &link), 201)
	audio := previewURL(t, f.ts.URL, link.Path)
	code, page, _ := pubGet(t, f.ts.URL+link.Path, nil)
	if code != 200 || !strings.Contains(page, "Alleen geluid") || strings.Contains(page, "/kijken/") || strings.Contains(page, "<video") {
		t.Fatal("video playback escaped", page)
	}
	code, b, h := pubGet(t, audio, map[string]string{"Range": "bytes=0-31"})
	if code != 206 || len(b) != 32 || h.Get("Content-Type") != "audio/mp4" {
		t.Fatal(code, len(b), h)
	}
	want(t, f.host.do("DELETE", path+"/"+itoa(link.Link.ID), nil, nil), 204)
	code, _, _ = pubGet(t, audio, nil)
	want(t, code, 404)
}

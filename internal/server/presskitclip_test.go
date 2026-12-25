package server

import (
	"net/http"
	"strings"
	"testing"
)

// The press kit's clip (W75, leader's decision 24 Dec 2026 on E98): a lid
// picks one short clip, from one of the band's public releases or a take
// marked Openbaar on the public page. The kit and the public band page play
// it through the source's own public route, from the chosen second to the
// end (M63: as-is, no cap); never song text. Only a lid picks or removes it.
// When the source stops being public the clip disappears at once, from both
// pages, and the editor says why.
func TestPressKitClip(t *testing.T) {
	f := newPublicFixture(t)
	a, base := f.a, f.ts.URL
	kit, page := base+"/p/"+f.slug+"/perskit", base+"/p/"+f.slug
	take := itoa(f.take)

	type clipOpt struct {
		Kind  string `json:"kind"`
		ID    int64  `json:"id"`
		Title string `json:"title"`
	}
	var doc struct {
		Kit struct {
			ClipKind  string `json:"clip_kind"`
			ClipID    int64  `json:"clip_id"`
			ClipStart int    `json:"clip_start"`
		} `json:"kit"`
		Clips  []clipOpt `json:"clips"`
		ClipOK bool      `json:"clip_ok"`
	}
	get := func() {
		t.Helper()
		doc.Clips, doc.ClipOK = nil, false
		doc.Kit.ClipKind, doc.Kit.ClipID, doc.Kit.ClipStart = "", 0, 0
		want(t, a.do("GET", "/api/band/presskit", nil, &doc), 200)
	}
	save := func(c *client, body map[string]any) int {
		t.Helper()
		full := map[string]any{"on": true, "tracks": true}
		for k, v := range body {
			full[k] = v
		}
		return c.do("PUT", "/api/band/presskit", full, nil)
	}
	shows := func(url, id, src string) bool {
		t.Helper()
		code, body, _ := pubGet(t, url, nil)
		if code != 200 {
			t.Fatalf("GET %s = %d", url, code)
		}
		if strings.Contains(body, lyricLine) || strings.Contains(body, chordLine) {
			t.Fatalf("%s carries song text", url)
		}
		return strings.Contains(body, `id="`+id+`"`) && strings.Contains(body, src)
	}

	// Without a clip the kit stays as it was: no clip block on either page.
	want(t, save(a, nil), 200)
	if shows(kit, "kitClip", "") || shows(page, "pubClip", "") {
		t.Fatal("a clip block without a clip")
	}

	// The choices: the public release; the take only once it is Openbaar.
	get()
	if len(doc.Clips) != 1 || doc.Clips[0].Kind != "release" || itoa(doc.Clips[0].ID) != f.id || doc.Clips[0].Title != "Nachtbus" {
		t.Fatalf("clip choices = %+v", doc.Clips)
	}
	rel := doc.Clips[0].ID
	if code := save(a, map[string]any{"clip_kind": "take", "clip_id": f.take}); code != http.StatusUnprocessableEntity {
		t.Errorf("a clip from a take that is not public = %d", code)
	}
	if code := save(a, map[string]any{"clip_kind": "video", "clip_id": 1}); code != http.StatusBadRequest {
		t.Errorf("a clip of an unknown kind = %d", code)
	}

	// Only a lid picks it.
	if code := save(f.fan, map[string]any{"clip_kind": "release", "clip_id": rel}); code != http.StatusForbidden && code != http.StatusNotFound {
		t.Errorf("aanhang picks a clip = %d", code)
	}

	// A lid picks the release: both pages play it through its signed route, from the chosen second.
	want(t, save(a, map[string]any{"clip_kind": "release", "clip_id": rel, "clip_start": 0}), 200)
	get()
	if doc.Kit.ClipKind != "release" || itoa(doc.Kit.ClipID) != f.id || !doc.ClipOK {
		t.Fatalf("saved clip = %+v ok=%v", doc.Kit, doc.ClipOK)
	}
	relSrc := "/p/" + f.slug + "/r/" + f.id + "/audio?"
	if !shows(kit, "kitClip", relSrc) || !shows(kit, "kitClip", `#t=0"`) {
		t.Error("the kit lacks the release clip")
	}
	if !shows(page, "pubClip", relSrc) {
		t.Error("the public page lacks the release clip")
	}
	// Switching another part keeps the clip.
	want(t, save(a, map[string]any{"clip_kind": "release", "clip_id": rel, "bio": true}), 200)
	if !shows(kit, "kitClip", relSrc) {
		t.Error("ticking a part lost the clip")
	}

	// The take, once Openbaar.
	want(t, a.do("PUT", "/api/band/page/takes/"+take, map[string]any{"public": true, "own_work": true}, nil), 204)
	get()
	if len(doc.Clips) != 2 {
		t.Fatalf("clip choices with a public take = %+v", doc.Clips)
	}
	want(t, save(a, map[string]any{"clip_kind": "take", "clip_id": f.take}), 200)
	takeSrc := "/p/" + f.slug + "/take/" + take + "?"
	if !shows(kit, "kitClip", takeSrc) || !shows(page, "pubClip", takeSrc) {
		t.Error("the take clip is missing")
	}
	// The take no longer public: the clip disappears at once, the editor says why.
	want(t, a.do("PUT", "/api/band/page/takes/"+take, map[string]any{"public": false}, nil), 204)
	if shows(kit, "kitClip", "") || shows(page, "pubClip", "") {
		t.Error("the clip of a take that is no longer public still shows")
	}
	get()
	if doc.ClipOK || doc.Kit.ClipKind != "take" {
		t.Errorf("editor after the take went private: %+v ok=%v", doc.Kit, doc.ClipOK)
	}
	// Ticking another part still saves while the stored source is private.
	want(t, save(a, map[string]any{"clip_kind": "take", "clip_id": f.take, "contact": true}), 200)

	// Back to the release, then it is withdrawn: gone from both pages.
	want(t, save(a, map[string]any{"clip_kind": "release", "clip_id": rel}), 200)
	if !shows(kit, "kitClip", relSrc) {
		t.Fatal("release clip missing before the withdrawal")
	}
	// The kit switched off: the public page no longer plays the kit's clip.
	want(t, a.do("PUT", "/api/band/presskit", map[string]any{"on": false, "clip_kind": "release", "clip_id": rel}, nil), 200)
	if shows(page, "pubClip", "") {
		t.Error("the public page plays the clip of a kit that is off")
	}
	want(t, save(a, map[string]any{"clip_kind": "release", "clip_id": rel}), 200)
	want(t, a.do("PUT", "/api/band/releases/"+f.id, map[string]any{"state": "withdrawn"}, nil), 200)
	if shows(kit, "kitClip", "") || shows(page, "pubClip", "") {
		t.Error("the clip of a withdrawn release still shows")
	}
	get()
	if doc.ClipOK {
		t.Error("the editor calls a withdrawn release's clip fine")
	}

	// Removing it: no clip.
	want(t, save(a, map[string]any{"clip_kind": ""}), 200)
	get()
	if doc.Kit.ClipKind != "" || doc.Kit.ClipID != 0 {
		t.Errorf("removed clip = %+v", doc.Kit)
	}
}

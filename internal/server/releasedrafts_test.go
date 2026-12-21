package server

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// A follower may hear an explicitly extended release. Neither the old
// audience nor the visibility of the source recording changes.
func TestReleaseFollowerAudience(t *testing.T) {
	f := newReleaseFixture(t)
	follow := "/api/scene/follow/" + itoa(f.ws)
	for _, c := range []*client{f.fan, f.other, f.banned, f.personal, f.c} {
		want(t, c.do("PUT", follow, map[string]bool{"on": true}, nil), 200)
	}
	counts := "/api/band/releases/audience?audience=aanhang&own_work=1"
	var summary map[string]int
	want(t, f.a.do("GET", counts, nil, &summary), 200)
	if len(summary) != 2 || summary["aanhang"] != 1 || summary["followers"] != 0 {
		t.Fatal(summary)
	}
	want(t, f.b.do("GET", counts+"&include_followers=1", nil, &summary), 200)
	if len(summary) != 2 || summary["aanhang"] != 1 || summary["followers"] != 1 {
		t.Fatal(summary)
	}
	want(t, f.fan.do("GET", counts, nil, nil), 403)
	code, old := f.release(map[string]any{"recording": f.take, "audience": "aanhang"})
	want(t, code, 201)
	want(t, f.other.do("GET", "/api/releases/"+relID(old), nil, nil), 404)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(old), map[string]string{"state": "withdrawn"}, nil), 200)
	code, rel := f.release(map[string]any{"recording": f.take, "audience": "aanhang", "include_followers": true})
	want(t, code, 201)
	path := "/api/releases/" + relID(rel)
	want(t, f.other.do("GET", path, nil, nil), 200)
	want(t, f.other.do("GET", "/api/recordings/"+itoa(f.take), nil, nil), 404)
	for _, c := range []*client{f.banned, f.personal, f.out} {
		if got := c.do("GET", path, nil, nil); got != 404 && got != 401 {
			t.Fatalf("ineligible viewer: %d", got)
		}
	}
	want(t, f.other.do("PUT", follow, map[string]bool{"on": false}, nil), 200)
	want(t, f.other.do("GET", path, nil, nil), 404)
}

func TestReleaseDraftHandoff(t *testing.T) {
	f := newReleaseFixture(t)
	const path = "/api/band/releases/drafts"
	type draft struct {
		ID      int64
		By      string `json:"created_by"`
		Updated int64  `json:"updated_at"`
		Fields  map[string]any
	}
	fields := map[string]any{"title": "Zomerwind", "audience": "scene", "note": "Samen opgenomen.", "lyrics": "unused", "rights": true}
	body := map[string]any{"source_kind": "take", "source_id": f.take, "fields": fields}
	var first draft
	want(t, f.a.do("POST", path, body, &first), 201)
	var list []draft
	want(t, f.b.do("GET", path, nil, &list), 200)
	if len(list) != 1 || list[0].ID != first.ID || first.ID <= 0 || first.Updated <= 0 || list[0].By == "" || list[0].Fields["title"] != "Zomerwind" || list[0].Fields["lyrics"] != nil || list[0].Fields["rights"] != nil {
		t.Fatalf("unexpected handoff: %+v", list)
	}
	want(t, f.fan.do("GET", path, nil, nil), 403)
	want(t, f.other.do("GET", path, nil, &list), 200)
	if len(list) != 0 {
		t.Fatal("draft visible outside the band")
	}
	edit := path + "/" + itoa(first.ID)
	body["updated_at"] = first.Updated
	fields["title"] = "Zomeravond"
	var revised draft
	want(t, f.b.do("PUT", edit+"/edit", body, &revised), 200)
	if revised.Updated <= first.Updated || revised.Fields["title"] != "Zomeravond" {
		t.Fatal(revised)
	}
	want(t, f.a.do("PUT", edit+"/edit", body, nil), 409)
	want(t, f.a.do("DELETE", edit+"?updated_at="+itoa(first.Updated), nil, nil), 409)
	release := map[string]any{"recording": f.take, "audience": "scene", "draft_id": first.ID, "draft_updated_at": first.Updated}
	want(t, f.a.do("POST", "/api/band/releases", release, nil), 409)
	release["draft_updated_at"] = revised.Updated
	want(t, f.b.do("POST", "/api/band/releases", release, nil), 201)
	want(t, f.a.do("GET", path, nil, &list), 200)
	if len(list) != 0 {
		t.Fatal("published draft remained")
	}
}

func TestReleaseDraftPrivacyAndExpiry(t *testing.T) {
	f := newReleaseFixture(t)
	const path = "/api/band/releases/drafts"
	fields := map[string]any{"title": "Zomerwind", "note": "Liedje voor de nieuwe EP."}
	body := map[string]any{"source_kind": "take", "source_id": f.src.ID, "fields": fields}
	want(t, f.a.do("POST", path, body, nil), 404)
	body["source_id"] = f.take
	var song struct{ Rev int64 }
	want(t, f.a.do("GET", "/api/songs/"+itoa(f.song), nil, &song), 200)
	want(t, f.a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"base": song.Rev, "body": "Title: Een\n\n[Couplet]\nC     G\n" + lyricLine + "\n"}, nil), 200)
	fields["note"] = lyricLine
	want(t, f.a.do("POST", path, body, nil), 400)
	fields["note"] = "Volgende single"
	var x struct {
		ID      int64
		Updated int64 `json:"updated_at"`
	}
	want(t, f.a.do("POST", path, body, &x), 201)
	want(t, f.b.do("DELETE", path+"/"+itoa(x.ID)+"?updated_at="+itoa(x.Updated), nil, nil), 204)
	want(t, f.a.do("POST", path, body, &x), 201)
	if _, err := f.st.DB.Exec("UPDATE release_drafts SET updated_at=? WHERE id=?", time.Now().AddDate(0, 0, -31).UnixMilli(), x.ID); err != nil {
		t.Fatal(err)
	}
	var result json.RawMessage
	want(t, f.a.do("GET", path, nil, &result), 200)
	if strings.TrimSpace(string(result)) != "[]" {
		t.Fatal("expired draft visible")
	}
}

func TestReleasePersonalDraft(t *testing.T) {
	f := newReleaseFixture(t)
	rec := cardUpload(t, f.a, "Afroloefening", fakeMP3(1000))
	cardRecReady(t, f.a, rec.ID)
	cardOn(t, f.a, "Mira")
	path := "/api/me/releases/drafts"
	body := map[string]any{"source_kind": "recording", "source_id": rec.ID, "fields": map[string]any{"title": "Zon", "audience": "scene"}}
	var d struct {
		ID      int64
		Updated int64 `json:"updated_at"`
	}
	want(t, f.a.do("POST", path, body, &d), 201)
	want(t, f.b.do("POST", path, body, nil), 404)
	var results []map[string]any
	for _, p := range []string{path, "/api/band/releases/drafts"} {
		want(t, f.b.do("GET", p, nil, &results), 200)
		if len(results) > 0 {
			t.Fatal("personal draft disclosed")
		}
	}
	want(t, f.a.do("POST", "/api/me/releases", map[string]any{"recording": rec.ID, "title": "Zon", "own_work": true, "draft_id": d.ID, "draft_updated_at": d.Updated}, nil), 201)
	want(t, f.a.do("GET", path, nil, &results), 200)
	if len(results) > 0 {
		t.Fatal("personal draft not removed on release")
	}
}

// An interrupted response to /complete leaves the recording privately
// ready for its uploader to verify and finish sharing. No other lid
// receives that private recording id in the shared draft.
func TestReleaseDraftInterruptedMaster(t *testing.T) {
	f := newReleaseFixture(t)
	master := upTrack(t, f.a, map[string]any{"name": "Geluid", "kind": "home", "origin": "studio", "release_master": true})
	f.jobs.waitIdle()
	const path = "/api/band/releases/drafts"
	body := map[string]any{"source_kind": "file", "source_id": 0, "upload_id": master.ID, "fields": map[string]string{"title": "Geluid"}}
	want(t, f.a.do("POST", path, body, nil), 201)
	want(t, f.b.do("POST", path, body, nil), 404)
	for c, id := range map[*client]int64{f.a: master.ID, f.b: 0} {
		var out []struct {
			Upload int64 `json:"upload_id"`
		}
		want(t, c.do("GET", path, nil, &out), 200)
		if len(out) != 1 || out[0].Upload != id {
			t.Fatal("upload owner", out)
		}
	}
}

func TestReleaseDraftWithoutBand(t *testing.T) {
	f := newReleaseFixture(t)
	c := f.fan
	want(t, c.do("POST", "/api/band/leave", nil, nil), 200)
	const path = "/api/me/releases/drafts"
	body := map[string]any{"source_kind": "file", "source_id": 0, "fields": map[string]string{"title": "Geluid"}}
	var d struct {
		ID      int64
		Updated int64 `json:"updated_at"`
	}
	want(t, c.do("GET", "/api/me/releases/audience?audience=scene&own_work=1", nil, nil), 200)
	want(t, c.do("POST", path, body, &d), 201)
	want(t, c.do("GET", path, nil, nil), 200)
	body["updated_at"] = d.Updated
	edit := path + "/" + itoa(d.ID)
	want(t, c.do("PUT", edit+"/edit", body, &d), 200)
	want(t, c.do("DELETE", edit+"?updated_at="+itoa(d.Updated), nil, nil), 204)
}

package server

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func pngBytes(t *testing.T) []byte {
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// raw sends body as-is (not JSON) and returns the response.
func (c *client) rawT(method, path, ctype string, body []byte, hdr map[string]string) *http.Response {
	c.t.Helper()
	req, _ := http.NewRequest(method, c.url+path, bytes.NewReader(body))
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	req.Header.Set("X-Akkoord", "1")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	return res
}

func TestAvatar(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	aid, bid := meID(a), meID(b)
	path := "/api/members/" + itoa(aid) + "/avatar"
	img := pngBytes(t)

	// Own profile only.
	if res := b.rawT("PUT", path, "image/png", img, nil); res.StatusCode != 403 {
		t.Fatalf("upload for someone else = %d", res.StatusCode)
	}
	// Type and size limits (the type is sniffed, not taken from the header).
	if res := a.rawT("PUT", path, "image/png", []byte("<html>not an image</html>"), nil); res.StatusCode != 415 {
		t.Fatalf("non-image = %d", res.StatusCode)
	}
	gif := []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")
	if res := a.rawT("PUT", path, "image/png", gif, nil); res.StatusCode != 415 {
		t.Fatalf("gif = %d", res.StatusCode)
	}
	big := append(append([]byte{}, img...), make([]byte, maxAvatar)...)
	if res := a.rawT("PUT", path, "image/png", big, nil); res.StatusCode != 413 {
		t.Fatalf("too large = %d", res.StatusCode)
	}
	if res := a.rawT("PUT", path, "image/png", img, map[string]string{"X-Akkoord": ""}); res.StatusCode != 403 {
		t.Fatalf("upload without CSRF header = %d", res.StatusCode)
	}

	res := a.rawT("PUT", path, "image/png", img, nil)
	if res.StatusCode != 200 {
		t.Fatalf("upload = %d", res.StatusCode)
	}
	res.Body.Close()
	var me store.Member
	a.do("GET", "/api/me", nil, &me)
	if me.Avatar == 0 {
		t.Fatalf("me has no avatar version: %+v", me)
	}
	v := itoa(me.Avatar)

	// A bandmate sees it, listed with its version; another band does not.
	var ms []store.Member
	b.do("GET", "/api/members", nil, &ms)
	if len(ms) != 2 || ms[0].ID != aid || ms[0].Avatar != me.Avatar || ms[1].Avatar != 0 {
		t.Fatalf("members: %+v", ms)
	}
	res = b.rawT("GET", path+"?v="+v, "", nil, nil)
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !bytes.Equal(got, img) || res.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("get avatar = %d %q", res.StatusCode, res.Header.Get("Content-Type"))
	}
	if cc := res.Header.Get("Cache-Control"); !strings.Contains(cc, "immutable") || !strings.Contains(cc, "private") {
		t.Fatalf("versioned avatar cache = %q", cc)
	}
	res = b.rawT("GET", path, "", nil, nil)
	res.Body.Close()
	if cc := res.Header.Get("Cache-Control"); res.StatusCode != 200 || strings.Contains(cc, "immutable") || res.Header.Get("ETag") != `"`+v+`"` {
		t.Fatalf("unversioned avatar = %d %q %q", res.StatusCode, cc, res.Header.Get("ETag"))
	}
	res = b.rawT("GET", path, "", nil, map[string]string{"If-None-Match": `"` + v + `"`})
	res.Body.Close()
	if res.StatusCode != 304 {
		t.Fatalf("revalidate = %d", res.StatusCode)
	}
	if res := x.rawT("GET", path, "", nil, nil); res.StatusCode != 404 {
		t.Fatalf("other band = %d", res.StatusCode)
	}
	if res := newClient(t, ts.URL).rawT("GET", path, "", nil, nil); res.StatusCode != 401 {
		t.Fatalf("anonymous = %d", res.StatusCode)
	}
	if res := b.rawT("GET", "/api/members/"+itoa(bid)+"/avatar", "", nil, nil); res.StatusCode != 404 {
		t.Fatalf("no avatar = %d", res.StatusCode)
	}
	var p plan
	b.do("GET", dec, nil, &p)
	if p.Members[0].Avatar != me.Avatar {
		t.Fatalf("planner members lack avatar: %+v", p.Members)
	}

	// A new upload gets a new version.
	res = a.rawT("PUT", path, "image/png", img, nil)
	var up struct{ Avatar int64 }
	readBody(t, res, &up)
	if up.Avatar <= me.Avatar {
		t.Fatalf("new version %d not after %d", up.Avatar, me.Avatar)
	}

	// Others cannot remove it; the owner can.
	if res := b.rawT("DELETE", path, "", nil, nil); res.StatusCode != 403 {
		t.Fatalf("delete someone else's = %d", res.StatusCode)
	}
	if res := a.rawT("DELETE", path, "", nil, nil); res.StatusCode != 204 {
		t.Fatalf("delete = %d", res.StatusCode)
	}
	if res := b.rawT("GET", path, "", nil, nil); res.StatusCode != 404 {
		t.Fatalf("deleted avatar = %d", res.StatusCode)
	}
	me = store.Member{}
	a.do("GET", "/api/me", nil, &me)
	if me.Avatar != 0 {
		t.Fatalf("avatar still listed: %+v", me)
	}
}

func TestProfileRolesAndMergeAvatar(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	a2 := joined(t, ts, st, ws, "Anna 2")
	b := joined(t, ts, st, ws, "Bas")
	aid, a2id, bid := meID(a), meID(a2), meID(b)
	img := pngBytes(t)

	// Roles show up in /api/me and /api/members.
	a.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang", "gitaar"}}, nil)
	var me store.Member
	a.do("GET", "/api/me", nil, &me)
	if strings.Join(me.Roles, ",") != "gitaar,zang" {
		t.Fatalf("me roles: %+v", me)
	}

	// Merge: the avatar of the duplicate moves over when the survivor has none ...
	a2.rawT("PUT", "/api/members/"+itoa(a2id)+"/avatar", "image/png", img, nil).Body.Close()
	var proof struct{ Proof string }
	a2.do("POST", "/api/account/merge-proof", map[string]any{"into": aid}, &proof)
	if code := a.do("POST", "/api/members/"+itoa(a2id)+"/merge", map[string]any{"into": aid, "proof": proof.Proof}, nil); code != 204 {
		t.Fatalf("merge = %d", code)
	}
	a.do("GET", "/api/me", nil, &me)
	if me.Avatar == 0 {
		t.Fatal("avatar not carried over by merge")
	}
	if res := b.rawT("GET", "/api/members/"+itoa(aid)+"/avatar", "", nil, nil); res.StatusCode != 200 {
		t.Fatalf("merged avatar = %d", res.StatusCode)
	}
	// ... and the survivor's own avatar wins over the duplicate's.
	a3 := joined(t, ts, st, ws, "Anna 3")
	a3id := meID(a3)
	other := append(append([]byte{}, img...), 0) // a different image
	a3.rawT("PUT", "/api/members/"+itoa(a3id)+"/avatar", "image/png", other, nil).Body.Close()
	before := me.Avatar
	var proof3 struct{ Proof string }
	a3.do("POST", "/api/account/merge-proof", map[string]any{"into": aid}, &proof3)
	if code := a.do("POST", "/api/members/"+itoa(a3id)+"/merge", map[string]any{"into": aid, "proof": proof3.Proof}, nil); code != 204 {
		t.Fatalf("second merge = %d", code)
	}
	res := b.rawT("GET", "/api/members/"+itoa(aid)+"/avatar", "", nil, nil)
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if !bytes.Equal(got, img) {
		t.Fatal("survivor's avatar replaced by the duplicate's")
	}
	a.do("GET", "/api/me", nil, &me)
	if me.Avatar != before {
		t.Fatalf("survivor's avatar version changed: %d -> %d", before, me.Avatar)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM member_avatars WHERE member_id IN (?, ?)`, a2id, a3id).Scan(&n)
	if n != 0 {
		t.Fatal("merged members' avatars left behind")
	}

	// Removing a member drops their avatar.
	b.rawT("PUT", "/api/members/"+itoa(bid)+"/avatar", "image/png", img, nil).Body.Close()
	a.do("DELETE", "/api/members/"+itoa(bid), nil, nil)
	st.DB.QueryRow(`SELECT count(*) FROM member_avatars WHERE member_id = ?`, bid).Scan(&n)
	if n != 0 {
		t.Fatal("removed member's avatar kept")
	}
}

func TestConfirmAllIsRemembered(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	var p struct {
		MyConfirmed int64 `json:"my_confirmed"`
	}
	a.do("GET", dec, nil, &p)
	if p.MyConfirmed != 0 {
		t.Fatalf("never confirmed, got %d", p.MyConfirmed)
	}
	a.do("POST", "/api/planner/confirm", map[string]string{"today": "2026-12-01", "month": "2026-12"}, nil)
	a.do("GET", dec, nil, &p)
	if p.MyConfirmed != 0 {
		t.Fatal("a month-only confirm counts as confirming everything")
	}
	a.do("POST", "/api/planner/confirm", map[string]string{"today": "2026-12-01"}, nil)
	a.do("GET", dec, nil, &p)
	if p.MyConfirmed == 0 {
		t.Fatal("confirming everything not remembered")
	}
}

func readBody(t *testing.T, res *http.Response, out any) {
	t.Helper()
	defer res.Body.Close()
	if err := json.NewDecoder(res.Body).Decode(out); err != nil {
		t.Fatal(err)
	}
}

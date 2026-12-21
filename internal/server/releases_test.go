package server

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// releaseFixture: band One (Anna and Bas lids, Cor) with a published take,
// an aanhang member of One, a signed-in musician of another band, one of a
// band One blocked, one a lid of One blocked, and a visitor without an account.
type releaseFixture struct {
	*takeFixture
	take                         int64
	fan, other, banned, personal *client
	out                          *client
	ws                           int64
}

func newReleaseFixture(t *testing.T) *releaseFixture {
	t.Helper()
	f := &releaseFixture{takeFixture: newTakeFixture(t)}
	f.publish(t)
	f.take = f.takes(t)[f.src.Chapters[0].ID].Take
	if f.take == 0 {
		t.Fatal("no take")
	}
	ctx := context.Background()
	var me struct {
		Workspace struct{ ID int64 } `json:"workspace"`
	}
	f.a.do("GET", "/api/me", nil, &me)
	f.ws = me.Workspace.ID
	f.fan = newClient(t, f.ts.URL)
	if got := inviteAs(t, f.a, f.b, f.fan, "aanhang", "Fan"); got != "aanhang" {
		t.Fatalf("fan tier = %q", got)
	}
	ws2, _ := f.st.CreateWorkspace(ctx, "Two")
	ws3, _ := f.st.CreateWorkspace(ctx, "Three")
	ws4, _ := f.st.CreateWorkspace(ctx, "Four")
	f.other = joined(t, f.ts, f.st, ws2, "Olga")
	f.banned = joined(t, f.ts, f.st, ws3, "Xan")
	f.personal = joined(t, f.ts, f.st, ws4, "Piet")
	want(t, f.banned.do("PUT", "/api/directory/profile", map[string]any{"listed": true}, nil), 200)
	want(t, f.a.do("POST", "/api/blocks", map[string]any{"band": ws3}, nil), 204)
	// Anna met Piet somewhere and blocked him (the block's own rules are trust.go's).
	acct := func(c *client) (int64, int64) {
		var me struct{ ID, Account int64 }
		c.do("GET", "/api/me", nil, &me)
		return me.ID, me.Account
	}
	_, anna := acct(f.a)
	piet, pietAcct := acct(f.personal)
	if _, err := f.st.DB.Exec(`INSERT INTO person_blocks(account_id, blocked_member, blocked_account, name, created_at) VALUES (?,?,?,?,1)`, anna, piet, pietAcct, "Piet · Four"); err != nil {
		t.Fatal(err)
	}
	f.out = newClient(t, f.ts.URL)
	return f
}

// release makes a release as Anna and returns it (status checked by the caller).
func (f *releaseFixture) release(body map[string]any) (int, map[string]any) {
	var out map[string]any
	code := f.a.do("POST", "/api/band/releases", body, &out)
	return code, out
}

func relID(v map[string]any) string {
	n, _ := v["id"].(float64)
	return itoa(int64(n))
}

func TestReleasePreservesTakeAudience(t *testing.T) {
	f := newReleaseFixture(t)
	path := "/api/recordings/" + itoa(f.take)
	check := func(action string, shared bool) {
		t.Helper()
		var v recView
		want(t, f.a.do("GET", path, nil, &v), 200)
		if v.ForAanhang != shared || v.Hub || v.BandPage != "" {
			t.Fatalf("%s changed the recording audience: %v, %v, %q", action, v.ForAanhang, v.Hub, v.BandPage)
		}
	}
	for _, scheduled := range []bool{false, true} {
		opts := map[string]any{"recording": f.take, "audience": "aanhang"}
		if scheduled {
			want(t, f.a.do("PUT", path+"/aanhang", map[string]bool{"on": true}, nil), 200)
			opts["release_at"] = time.Now().Add(24 * time.Hour).UnixMilli()
		}
		check("before release", scheduled)
		code, rel := f.release(opts)
		want(t, code, 201)
		check("create or schedule", scheduled)
		release := "/api/band/releases/" + relID(rel)
		want(t, f.a.do("PUT", release, map[string]string{"title": "Herfst"}, nil), 200)
		check("edit", scheduled)
		want(t, f.a.do("PUT", release, map[string]string{"state": "withdrawn"}, nil), 200)
		check("withdraw", scheduled)
	}
}

// Who sees what (DESIGN §7.0.5): lids, invallers and aanhang of the band see
// an aanhang release; anyone else signed in only a scene release; a blocked
// band, a person a lid blocked and a visitor without an account never; a
// withdrawn release or one whose take left the band is a 404 for everyone.
// Only lids release.
func TestReleaseVisibility(t *testing.T) {
	f := newReleaseFixture(t)
	a, b := f.a, f.b
	code, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "note": "Opgenomen in de oefenruimte.", "audience": "aanhang"})
	if code != 201 || rel["title"] != "Nachtbus" || rel["audience"] != "aanhang" || rel["mine"] != true {
		t.Fatalf("release = %d %v", code, rel)
	}
	id := relID(rel)
	page := "/api/releases/" + id
	var tv struct{ Release int64 }
	a.do("GET", "/api/recordings/"+itoa(f.take), nil, &tv)
	if itoa(tv.Release) != id {
		t.Fatalf("the take's view names release %d, want %s", tv.Release, id)
	}
	code, again := f.release(map[string]any{"recording": f.take, "audience": "scene"})
	if code != 409 || again["release"] == nil {
		t.Fatalf("a second live release of one take = %d %v", code, again)
	}
	if code := a.do("POST", "/api/band/releases", map[string]any{"recording": f.src.ID, "audience": "aanhang"}, nil); code != 404 {
		t.Fatalf("the private source recording = %d, want 404", code)
	}

	if code, html, _ := a.raw("GET", "/scene/bands/"+itoa(f.ws)+"/r/"+id, nil, nil); code != 200 || !bytes.Contains(html, []byte("<html")) {
		t.Fatalf("the release page's app path = %d", code)
	}
	seeing := func(c *client) int { return c.do("GET", page, nil, nil) }
	for name, c := range map[string]*client{"lid": a, "second lid": b, "aanhang": f.fan} {
		if got := seeing(c); got != 200 {
			t.Errorf("%s on an aanhang release = %d, want 200", name, got)
		}
	}
	for name, c := range map[string]*client{"other band": f.other, "blocked band": f.banned, "blocked person": f.personal} {
		if got := seeing(c); got != 404 {
			t.Errorf("%s on an aanhang release = %d, want 404", name, got)
		}
	}
	if got := seeing(f.out); got == 200 {
		t.Errorf("signed out on an aanhang release = %d", got)
	}

	// The aanhang reach it on the band's channel; the outsider does not.
	var ch struct {
		Name     string
		Releases []releaseView
	}
	want(t, f.fan.do("GET", "/api/directory/"+itoa(f.ws)+"/channel", nil, &ch), 200)
	if ch.Name != "One" || len(ch.Releases) != 1 || ch.Releases[0].Audio == "" || ch.Releases[0].Mine {
		t.Fatalf("fan channel = %+v", ch)
	}

	// Scene: everyone signed in, but not the blocked.
	want(t, a.do("PUT", "/api/band/releases/"+id, map[string]any{"audience": "scene"}, nil), 200)
	for name, c := range map[string]*client{"other band": f.other, "aanhang": f.fan} {
		if got := seeing(c); got != 200 {
			t.Errorf("%s on a scene release = %d, want 200", name, got)
		}
	}
	for name, c := range map[string]*client{"blocked band": f.banned, "blocked person": f.personal} {
		if got := seeing(c); got != 404 {
			t.Errorf("%s on a scene release = %d, want 404", name, got)
		}
		var bc struct{ Releases []releaseView }
		c.do("GET", "/api/directory/"+itoa(f.ws)+"/channel", nil, &bc)
		if len(bc.Releases) != 0 {
			t.Errorf("%s sees the channel's releases", name)
		}
	}
	if got := seeing(f.out); got == 200 {
		t.Errorf("signed out on a scene release = %d", got)
	}
	code, audio, _ := f.other.raw("GET", page+"/audio", nil, map[string]string{"Range": "bytes=0-9"})
	if code != 206 || len(audio) != 10 {
		t.Fatalf("audio for the other band = %d (%d bytes)", code, len(audio))
	}

	// Nothing of the band but its name and what the lid wrote; no numbers.
	_, body, _ := f.other.raw("GET", page, nil, nil)
	for _, never := range []string{"Anna", "Bas", "Cor", "Repetitie", "Geheim", "plays", "followers", "count", "recording", "take_name"} {
		if bytes.Contains(body, []byte(never)) {
			t.Errorf("release page for an outsider contains %q: %s", never, body)
		}
	}
	if code := f.other.do("GET", page+"/download", nil, nil); code != 404 {
		t.Errorf("download while off = %d", code)
	}

	// Only lids release and edit.
	want(t, a.do("PUT", "/api/members/"+itoa(memberID(t, f.c))+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	if got := seeing(f.c); got != 200 {
		t.Errorf("invaller on the release = %d", got)
	}
	for name, c := range map[string]*client{"invaller": f.c, "aanhang": f.fan, "other band": f.other} {
		if code := c.do("POST", "/api/band/releases", map[string]any{"recording": f.take, "audience": "scene"}, nil); code != 403 && (c != f.other || code != 404) {
			t.Errorf("%s releasing = %d, want 403", name, code)
		}
		if code := c.do("PUT", "/api/band/releases/"+id, map[string]any{"title": "x"}, nil); code != 403 && code != 404 {
			t.Errorf("%s editing = %d", name, code)
		}
	}

	// Withdrawing removes the page for everyone; the band keeps the row.
	want(t, a.do("PUT", "/api/band/releases/"+id, map[string]any{"state": "withdrawn"}, nil), 200)
	for name, c := range map[string]*client{"lid": a, "other band": f.other, "aanhang": f.fan} {
		if got := seeing(c); got != 404 {
			t.Errorf("%s on a withdrawn release = %d, want 404", name, got)
		}
	}
	var list struct{ Releases []releaseView }
	want(t, a.do("GET", "/api/band/releases", nil, &list), 200)
	if len(list.Releases) != 1 || list.Releases[0].State != "withdrawn" {
		t.Fatalf("band list = %+v", list)
	}

	// The take follows: out of the band, its new release is withdrawn.
	code, rel = f.release(map[string]any{"recording": f.take, "audience": "scene"})
	if code != 201 {
		t.Fatalf("release again = %d", code)
	}
	want(t, a.do("POST", "/api/recordings/"+itoa(f.take)+"/share", map[string]any{"band": false}, nil), 200)
	if got := seeing(f.other); got == 200 {
		t.Errorf("a release of a take out of the band = %d", got)
	}
	if got := a.do("GET", "/api/releases/"+relID(rel), nil, nil); got != 404 {
		t.Errorf("lid on a release of a take out of the band = %d", got)
	}
}

// A note that quotes a line of the take's song (four words or more, case
// and punctuation folded) is refused, on a new release and on an edit.
func TestReleaseLyricsGuard(t *testing.T) {
	f := newReleaseFixture(t)
	a := f.a
	var song struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(f.song), nil, &song)
	body := "Title: Een\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n"
	want(t, a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"body": body, "base": song.Rev}, nil), 200)

	var refused map[string]any
	if code := a.do("POST", "/api/band/releases", map[string]any{"recording": f.take, "audience": "scene",
		"note": "Live opgenomen. ZING de geheime regel, van de nacht!"}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("a note with a lyric line = %d %v", code, refused)
	}
	code, rel := f.release(map[string]any{"recording": f.take, "audience": "scene", "note": "Over de nacht, opgenomen in december."})
	if code != 201 {
		t.Fatalf("a note without lyrics = %d %v", code, rel)
	}
	if code := a.do("PUT", "/api/band/releases/"+relID(rel), map[string]any{"note": "zing de geheime regel van de nacht"}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("an edit with a lyric line = %d %v", code, refused)
	}
	var page releaseView
	want(t, f.other.do("GET", "/api/releases/"+relID(rel), nil, &page), 200)
	b, _ := json.Marshal(page)
	if strings.Contains(strings.ToLower(string(b)), "geheime regel") || strings.Contains(string(b), "Am      F") {
		t.Fatalf("song text on the page: %s", b)
	}
}

// Covers: public and download only for eigen werk; with the operator switch
// off a cover reaches at most the band's own aanhang; the cover image is
// re-encoded; Melden has auteursrecht.
func TestReleaseCovers(t *testing.T) {
	f := newReleaseFixture(t)
	a := f.a
	var refused map[string]any
	for _, body := range []map[string]any{
		{"recording": f.take, "audience": "public"},
		{"recording": f.take, "audience": "scene", "download": true},
	} {
		if code := a.do("POST", "/api/band/releases", body, &refused); code != 400 || refused["own_work"] != true {
			t.Fatalf("%v on a cover = %d %v", body, code, refused)
		}
	}
	code, rel := f.release(map[string]any{"recording": f.take, "audience": "scene", "title": "Cover"})
	if code != 201 || rel["own_work"] != nil {
		t.Fatalf("a scene cover = %d %v", code, rel)
	}
	id := relID(rel)
	want(t, f.other.do("GET", "/api/releases/"+id, nil, nil), 200)

	// The operator switches covers off: the scene cover becomes an aanhang release.
	if _, err := f.st.SetReleaseCovers(context.Background(), store.CLI, false); err != nil {
		t.Fatal(err)
	}
	want(t, f.other.do("GET", "/api/releases/"+id, nil, nil), 404)
	want(t, f.fan.do("GET", "/api/releases/"+id, nil, nil), 200)
	// Every lid hears it in the bell, with the release page; the aanhang does not.
	for _, c := range []*client{a, f.b} {
		var ns []store.Notice
		c.do("GET", "/api/notices", nil, &ns)
		var got *store.Notice
		for i := range ns {
			if ns[i].Kind == "release" {
				got = &ns[i]
			}
		}
		if got == nil || got.Subject != "Cover" || got.What != "aanhang" || got.Page != "/scene/bands/"+itoa(f.ws)+"/r/"+id {
			t.Fatalf("the lids' notice = %+v", got)
		}
	}
	var fanNs []store.Notice
	f.fan.do("GET", "/api/notices", nil, &fanNs)
	for _, n := range fanNs {
		if n.Kind == "release" {
			t.Fatalf("the aanhang got %+v", n)
		}
	}
	var list struct{ Releases []releaseView }
	a.do("GET", "/api/band/releases", nil, &list)
	if len(list.Releases) != 1 || list.Releases[0].Chosen != "aanhang" {
		t.Fatalf("after the switch = %+v", list.Releases)
	}
	if code := a.do("PUT", "/api/band/releases/"+id, map[string]any{"audience": "scene"}, &refused); code != 400 || refused["covers"] != true {
		t.Fatalf("a cover to the scene with the switch off = %d %v", code, refused)
	}

	// Eigen werk: the scene, a download, and (later) the public page.
	var ok releaseView
	if code := a.do("PUT", "/api/band/releases/"+id, map[string]any{"own_work": true, "audience": "scene", "download": true}, &ok); code != 200 || !ok.OwnWork || ok.Audience != "scene" {
		t.Fatalf("own work to the scene = %d %+v", code, ok)
	}
	code, file, h := f.other.raw("GET", "/api/releases/"+id+"/download", nil, nil)
	if code != 200 || len(file) == 0 || !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") {
		t.Fatalf("download = %d %v", code, h)
	}
	// Unticking eigen werk: no download, and with the switch off back to the aanhang.
	want(t, a.do("PUT", "/api/band/releases/"+id, map[string]any{"own_work": false, "download": false, "audience": "aanhang"}, nil), 200)
	want(t, f.other.do("GET", "/api/releases/"+id+"/download", nil, nil), 404)
	if _, err := f.st.SetReleaseCovers(context.Background(), store.CLI, true); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("PUT", "/api/band/releases/"+id, map[string]any{"audience": "scene"}, nil), 200)

	// The cover image: re-encoded to a square JPEG.
	img := image.NewRGBA(image.Rect(0, 0, 300, 200))
	for x := 0; x < 300; x++ {
		img.Set(x, x%200, color.RGBA{200, 30, 30, 255})
	}
	var pb bytes.Buffer
	png.Encode(&pb, img)
	res := a.rawT("PUT", "/api/band/releases/"+id+"/cover", "image/png", pb.Bytes(), nil)
	res.Body.Close()
	want(t, res.StatusCode, 200)
	if res := a.rawT("PUT", "/api/band/releases/"+id+"/cover", "image/png", []byte("<svg/>"), nil); res.StatusCode != 415 {
		t.Fatalf("not an image = %d", res.StatusCode)
	}
	var page releaseView
	want(t, f.other.do("GET", "/api/releases/"+id, nil, &page), 200)
	if page.Cover != "image" || page.CoverURL == "" {
		t.Fatalf("cover = %+v", page)
	}
	code, jpg, h := f.other.raw("GET", page.CoverURL, nil, nil)
	if code != 200 || h.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("cover image = %d %v", code, h)
	}
	if cfg, _, err := image.DecodeConfig(bytes.NewReader(jpg)); err != nil || cfg.Width != 200 || cfg.Height != 200 {
		t.Fatalf("cover is %v %v", cfg, err)
	}
	want(t, f.banned.do("GET", page.CoverURL, nil, nil), 404)

	// Melden: auteursrecht, only on what the reporter sees.
	want(t, f.other.do("POST", "/api/reports", map[string]any{"kind": "release", "id": page.ID, "category": "auteursrecht"}, nil), 201)
	if code := f.banned.do("POST", "/api/reports", map[string]any{"kind": "release", "id": page.ID, "category": "auteursrecht"}, nil); code != 404 {
		t.Fatalf("reporting an unseen release = %d", code)
	}
	// The band export lists it.
	code, zip, _ := a.raw("GET", "/api/band/export", nil, nil)
	if code != 200 || !bytes.Contains(zip, []byte("uitgaven.json")) {
		t.Fatalf("export = %d, uitgaven.json missing", code)
	}
}

// The visibility table itself.
func TestReleaseVisibleTable(t *testing.T) {
	for _, c := range []struct {
		tier    string
		blocked bool
		aud     string
		want    bool
	}{
		{"lid", false, "aanhang", true}, {"invaller", true, "aanhang", true},
		{"aanhang", false, "aanhang", true}, {"aanhang", false, "scene", true}, {"aanhang", true, "scene", false},
		{"", false, "aanhang", false}, {"", false, "scene", true}, {"", false, "public", true}, {"", true, "public", false},
		{"oud-lid", false, "aanhang", false}, {"oud-lid", false, "scene", true}, {"wacht", false, "scene", false},
	} {
		if got := store.ReleaseVisible(c.tier, c.blocked, c.aud); got != c.want {
			t.Errorf("ReleaseVisible(%q, %v, %q) = %v", c.tier, c.blocked, c.aud, got)
		}
	}
	for _, c := range []struct {
		aud       string
		own, on   bool
		effective string
	}{
		{"public", true, true, "public"}, {"public", false, true, "scene"}, {"scene", false, true, "scene"},
		{"scene", false, false, "aanhang"}, {"public", false, false, "aanhang"}, {"scene", true, false, "scene"},
	} {
		if got := store.EffectiveAudience(c.aud, c.own, c.on); got != c.effective {
			t.Errorf("EffectiveAudience(%q, %v, %v) = %q", c.aud, c.own, c.on, got)
		}
	}
}

// The cover upload of someone in two bands lands in the band of the tab
// that sent it: the band in the path, the member in X-Akkoord-Owner.
func TestReleaseCoverOwner(t *testing.T) {
	f := newReleaseFixture(t)
	ctx := context.Background()
	ws2, _ := f.st.CreateWorkspace(ctx, "Tweede")
	if code := joinWith(t, f.a, f.st, ws2, "Anna"); code != 200 {
		t.Fatalf("join = %d", code)
	}
	s1, s2 := slugOf(t, f.st, f.ws), slugOf(t, f.st, ws2)
	a1, a2 := meIDin(f.a, s1), meIDin(f.a, s2)
	own := func(ws, m int64) map[string]string {
		return map[string]string{"X-Akkoord-Owner": itoa(ws) + "." + itoa(m)}
	}
	var rel releaseView
	if code := f.a.do("POST", "/api/b/"+s1+"/band/releases", map[string]any{"recording": f.take}, &rel); code != 201 {
		t.Fatalf("release = %d", code)
	}
	img := image.NewRGBA(image.Rect(0, 0, 64, 64))
	var pb bytes.Buffer
	png.Encode(&pb, img)
	cover := func(slug string, hdr map[string]string) int {
		res := f.a.rawT("PUT", "/api/b/"+slug+"/band/releases/"+itoa(rel.ID)+"/cover", "image/png", pb.Bytes(), hdr)
		res.Body.Close()
		return res.StatusCode
	}
	// A tab of the other band naming this band's path: refused, nothing stored.
	want(t, cover(s1, own(ws2, a2)), 401)
	// The other band's own path: not its release.
	want(t, cover(s2, own(ws2, a2)), 404)
	var x releaseView
	f.a.do("GET", "/api/b/"+s1+"/releases/"+itoa(rel.ID), nil, &x)
	if x.Cover == "image" {
		t.Fatalf("a refused upload stored a cover: %+v", x)
	}
	// The release's own band and member: stored there.
	want(t, cover(s1, own(f.ws, a1)), 200)
	f.a.do("GET", "/api/b/"+s1+"/releases/"+itoa(rel.ID), nil, &x)
	if x.Cover != "image" {
		t.Fatalf("cover = %+v", x)
	}
}

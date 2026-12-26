package server

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

type photoPage struct {
	Night    string
	Key      string
	Rev      int64
	CanPick  bool `json:"can_pick"`
	Refused  string
	URL      string
	Eligible []int64
	Photos   []struct {
		ID        int64
		Pos       int
		Basis     string
		State     string
		OffByID   int64  `json:"off_by_id"`
		AskLabel  string `json:"ask_label"`
		AskAnswer string `json:"ask_answer"`
		Request   int64
		ReqCount  int `json:"request_count"`
	}
}

func photoState(p photoPage, id int64) string {
	for _, x := range p.Photos {
		if x.ID == id {
			return x.State
		}
	}
	return ""
}

func photoReqToken(st *store.Store, age time.Duration) string {
	issued := time.Now().Add(-age).Unix()
	m := hmac.New(sha256.New, st.RequestSecret(context.Background()))
	fmt.Fprintf(m, "fotoverzoek.%d", issued)
	return strconv.FormatInt(issued, 10) + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

func postForm(t *testing.T, u string, form url.Values) (int, string, string) {
	t.Helper()
	res, err := noticeClient().PostForm(u, form)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(b)
}

func noticeKinds(c *client) []store.Notice {
	var ns []store.Notice
	c.do("GET", "/api/notices", nil, &ns)
	var out []store.Notice
	for _, n := range ns {
		if n.Kind == "fotos" {
			out = append(out, n)
		}
	}
	return out
}

// Photos of the night on the public band page (DESIGN §6.6): a lid picks
// shared, clean photos after one tick; the band gets a bell notice; the
// night's page, its images (re-encoded, never the original) and the block on
// /p/{slug}; a member takes one down with a lock only they lift; a consent
// link answers only by a form; "Sta jij hierop?" only notifies the band, one
// notice per photo per 30 days; a lid decides; nothing expires.
func photoSetup(t *testing.T) (*httptest.Server, *store.Store, *server) {
	t.Helper()
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	var srv *server
	h := New(conn, WithMedia(filepath.Join(t.TempDir(), "media"), 64<<20, 0, ""), func(s *server) { srv = s })
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.(Handler).Close() })
	return ts, &store.Store{DB: conn}, srv
}

func TestPublicPhotos(t *testing.T) {
	ts, st, srv := photoSetup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	vera := newClient(t, ts.URL)
	if tier := inviteAs(t, noor, bram, vera, "invaller", "Vera"); tier != "invaller" {
		t.Fatalf("tier = %q", tier)
	}
	night := "n2026-12-12_avond_0"
	var ids []int64
	for i := 0; i < 4; i++ {
		it := upload(t, noor, night, "foto"+strconv.Itoa(i), photoJPEG(t, 320+i, 200, 1), nil)
		ids = append(ids, it.ID)
	}
	tray := upload(t, noor, night, "tray", photoJPEG(t, 330, 200, 1), nil)
	want(t, noor.do("POST", "/api/media/share", map[string]any{"ids": ids}, nil), 200)
	api := "/api/media/pagina?night=" + night

	// The page is off: the picker says why and the server refuses.
	var p photoPage
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	if p.CanPick || p.Refused != "page" || len(p.Eligible) != 4 {
		t.Fatalf("page off: %+v", p)
	}
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "bio": true, "gigs": true}}, &page), 200)
	slug := page.Public.Slug
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	if p.CanPick || p.Refused != "probation" {
		t.Fatalf("a new account is in probation: %+v", p)
	}
	items := []map[string]any{{"id": ids[0], "basis": "band"}, {"id": ids[1], "basis": "band"}, {"id": ids[2], "basis": "known"}}
	want(t, noor.do("PUT", api, map[string]any{"items": items, "rights": true, "rev": 0}, nil), 403)
	for _, c := range []*client{noor, bram} {
		if _, err := st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(c)); err != nil {
			t.Fatal(err)
		}
	}
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	if !p.CanPick || p.Refused != "" {
		t.Fatalf("a lid may pick: %+v", p)
	}

	// 2. Without the tick: 400. An invaller cannot pick. A tray photo is refused.
	code, body, _ := noor.raw("PUT", api, photoJSON(map[string]any{"items": items, "rev": 0}), nil)
	if code != 400 || !strings.Contains(string(body), "rights") {
		t.Fatalf("no tick = %d %s", code, body)
	}
	want(t, vera.do("PUT", api, map[string]any{"items": items, "rights": true, "rev": 0}, nil), 403)
	code, body, _ = noor.raw("PUT", api, photoJSON(map[string]any{"items": []map[string]any{{"id": tray.ID, "basis": "band"}}, "rights": true, "rev": 0}), nil)
	if code != 400 || !strings.Contains(string(body), "not_public") {
		t.Fatalf("tray photo = %d %s", code, body)
	}
	// 10. A caption quoting the band's song is refused.
	want(t, noor.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Couplet]\nC\n" + lyricLine + "\n"}, nil), 201)
	code, body, _ = noor.raw("PUT", api, photoJSON(map[string]any{"items": items, "rights": true, "rev": 0, "caption": lyricLine}), nil)
	if code != 400 || !strings.Contains(string(body), "lyrics") {
		t.Fatalf("lyrics caption = %d %s", code, body)
	}
	tooMany := []map[string]any{}
	for i := 0; i < 13; i++ {
		tooMany = append(tooMany, map[string]any{"id": ids[0] + int64(i), "basis": "band"})
	}
	code, body, _ = noor.raw("PUT", api, photoJSON(map[string]any{"items": tooMany, "rights": true, "rev": 0}), nil)
	if code != 400 || !strings.Contains(string(body), "limit") {
		t.Fatalf("13 photos = %d %s", code, body)
	}

	// 1. Three photos go public: the band is told in the bell, once.
	want(t, noor.do("PUT", api, map[string]any{"items": items, "rights": true, "rev": 0, "caption": "Volle zaal"}, &p), 200)
	if p.URL == "" || p.Key == "" || len(p.Photos) != 3 || photoState(p, ids[2]) != "on" {
		t.Fatalf("published: %+v", p)
	}
	want(t, noor.do("PUT", api, map[string]any{"items": items, "rights": true, "rev": 0}, nil), 409)
	if ns := noticeKinds(bram); len(ns) != 1 || ns[0].What != "pub" || ns[0].Count != 3 || ns[0].Night != night || ns[0].By != "Noor" {
		t.Fatalf("Bram's notice: %+v", ns)
	}
	if ns := noticeKinds(vera); len(ns) != 1 {
		t.Fatalf("Vera's notice: %+v", ns)
	}
	if ns := noticeKinds(noor); len(ns) != 0 {
		t.Fatalf("Noor told herself: %+v", ns)
	}

	// The night's page, its images, the block on the band page.
	code, html, h := pubGet(t, ts.URL+p.URL, nil)
	if code != 200 || strings.Count(html, `data-weg`) != 3 || !strings.Contains(html, "Volle zaal") || !strings.Contains(html, `og:image" content="`+ts.URL+p.URL+"/1.p.jpg") ||
		strings.Contains(html, "<script") || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") || strings.Contains(html, "Noor") {
		t.Fatalf("night page %d: %s", code, html)
	}
	code, img, h := pubGet(t, ts.URL+p.URL+"/1.jpg", nil)
	if code != 200 || h.Get("Content-Type") != "image/jpeg" || h.Get("Cache-Control") != "private, max-age=300" || h.Get("X-Robots-Tag") != "noindex" {
		t.Fatalf("image %d %v", code, h)
	}
	if bytes.Contains([]byte(img), []byte("Exif")) || bytes.Contains([]byte(img), []byte("GPS")) || bytes.Contains([]byte(img), []byte("Utrecht")) {
		t.Fatal("metadata in a public image")
	}
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/1.t.jpg", nil); code != 200 {
		t.Fatal("thumbnail")
	}
	if code, prev, h := pubGet(t, ts.URL+p.URL+"/1.p.jpg", nil); code != 200 || h.Get("Content-Type") != "image/jpeg" || len(prev) < 100 || strings.Contains(prev, "Exif") {
		t.Fatalf("link preview %d", code)
	}
	for _, bad := range []string{"/4.jpg", "/1.o.jpg", "/01.jpg", "/1", "/1.t.p.jpg"} {
		if code, _, _ := pubGet(t, ts.URL+p.URL+bad, nil); code != 404 {
			t.Errorf("GET %s = %d", bad, code)
		}
	}
	code, band, _ := pubGet(t, ts.URL+"/p/"+slug, nil)
	if code != 200 || !strings.Contains(band, `id="fotos"`) || !strings.Contains(band, p.URL) || !strings.Contains(band, "Alle 3 foto") {
		t.Fatalf("band page block: %s", band)
	}

	// The block's own switch.
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "photos": false}}, nil), 200)
	if code, _, _ := pubGet(t, ts.URL+p.URL, nil); code != 404 {
		t.Fatal("block off: the night page stays")
	}
	_, band, _ = pubGet(t, ts.URL+"/p/"+slug, nil)
	if strings.Contains(band, `id="fotos"`) {
		t.Fatal("block off: still on the band page")
	}
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "photos": true}}, nil), 200)
	// An older client that does not know the block keeps the band's choice.
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true}}, nil), 200)
	if code, _, _ := pubGet(t, ts.URL+p.URL, nil); code != 200 {
		t.Fatal("an older client switched the block off")
	}

	// 4. Bram takes photo 2 down: 404 at once; only he puts it back; Noor is told.
	want(t, bram.do("DELETE", "/api/media/pagina/foto/"+itoa(ids[1]), nil, nil), 204)
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/2.jpg", nil); code != 404 {
		t.Fatal("taken down: still served")
	}
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	if photoState(p, ids[1]) != "off" {
		t.Fatalf("state after take down: %+v", p.Photos)
	}
	want(t, noor.do("PUT", "/api/media/pagina/foto/"+itoa(ids[1]), nil, nil), 403)
	code, body, _ = noor.raw("PUT", api, photoJSON(map[string]any{"items": items, "rights": true, "rev": p.Rev}), nil)
	if code != 400 || !strings.Contains(string(body), "locked") {
		t.Fatalf("Noor re-picks a locked photo = %d %s", code, body)
	}
	if ns := noticeKinds(noor); len(ns) != 1 || ns[0].What != "weg" || ns[0].By != "Bram" {
		t.Fatalf("Noor's notice: %+v", ns)
	}
	want(t, bram.do("PUT", "/api/media/pagina/foto/"+itoa(ids[1]), nil, nil), 204)
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/2.jpg", nil); code != 200 {
		t.Fatal("put back: not served")
	}
	// The invaller takes one down too.
	want(t, vera.do("DELETE", "/api/media/pagina/foto/"+itoa(ids[2]), nil, nil), 204)
	want(t, vera.do("PUT", "/api/media/pagina/foto/"+itoa(ids[2]), nil, nil), 204)

	// 5. A consent link: GET answers nothing; Ja puts it live; afterwards only a request.
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	items = append(items, map[string]any{"id": ids[3], "basis": "link"})
	want(t, noor.do("PUT", api, map[string]any{"items": items, "rights": true, "rev": p.Rev}, &p), 200)
	if photoState(p, ids[3]) != "wait" {
		t.Fatalf("link photo state: %+v", p.Photos)
	}
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/4.jpg", nil); code != 404 {
		t.Fatal("a waiting photo is served")
	}
	var ask struct{ URL string }
	want(t, noor.do("POST", "/api/media/pagina/vraag", map[string]any{"night": night, "label": "Sanne", "ids": []int64{ids[3]}}, &ask), 201)
	link := ask.URL
	if !strings.HasPrefix(link, ts.URL+"/toestemming/") {
		t.Fatalf("link = %s", link)
	}
	code, html, h = pubGet(t, link, nil)
	if code != 200 || !strings.Contains(html, `id="consentYesBtn"`) || strings.Contains(html, "og:image") || h.Get("Cache-Control") != "no-store" || !strings.Contains(html, "Noor van De Wolven") {
		t.Fatalf("consent page %d: %s", code, html)
	}
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	if photoState(p, ids[3]) != "wait" {
		t.Fatal("opening the link answered")
	}
	if code, _, _ := pubGet(t, link+"/1.jpg", nil); code != 200 {
		t.Fatal("the link's photo")
	}
	tok := regexp.MustCompile(`name="t" value="([^"]+)"`).FindStringSubmatch(html)[1]
	if code, _, _ := postForm(t, link, url.Values{"a": {"yes"}, "t": {"forged.x"}}); code != 400 {
		t.Fatal("forged token")
	}
	code, _, html = postForm(t, link, url.Values{"a": {"yes"}, "t": {tok}})
	if code != 200 || !strings.Contains(html, `id="consentYes"`) || !strings.Contains(html, `id="consentReqBtn"`) {
		t.Fatalf("yes %d: %s", code, html)
	}
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/4.jpg", nil); code != 200 {
		t.Fatal("yes: not public")
	}
	if ns := noticeKinds(noor); len(ns) != 3 || ns[0].What != "ja" || ns[0].Subject != "Sanne" {
		t.Fatalf("Noor's yes notice: %+v", ns)
	}
	if code, _, _ := postForm(t, link, url.Values{"a": {"no"}, "t": {tok}}); code != 409 {
		t.Fatal("a yes turned into a no by the link")
	}
	code, _, html = postForm(t, link, url.Values{"a": {"request"}, "t": {tok}})
	if code != 200 || !strings.Contains(html, `id="consentAsked"`) {
		t.Fatalf("request %d: %s", code, html)
	}
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/4.jpg", nil); code != 200 {
		t.Fatal("a request from the link took the photo down")
	}
	if ns := noticeKinds(bram); ns[0].What != "req" {
		t.Fatalf("Bram's request notice: %+v", ns)
	}

	// 6. A link without an answer for 14 days: no answer, never public.
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	items[3] = map[string]any{"id": ids[3], "basis": "link"}
	other := upload(t, noor, night, "later", photoJPEG(t, 340, 200, 1), nil)
	want(t, noor.do("POST", "/api/media/share", map[string]any{"ids": []int64{other.ID}}, nil), 200)
	items = append(items, map[string]any{"id": other.ID, "basis": "link"})
	want(t, noor.do("PUT", api, map[string]any{"items": items, "rights": true, "rev": p.Rev}, &p), 200)
	want(t, noor.do("POST", "/api/media/pagina/vraag", map[string]any{"night": night, "label": "Kees", "ids": []int64{other.ID}}, &ask), 201)
	srv.st.Now = func() time.Time { return time.Now().Add(15 * 24 * time.Hour) }
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	for _, x := range p.Photos {
		if x.ID == other.ID && (x.State != "none" || x.AskAnswer != "expired") {
			t.Fatalf("no answer: %+v", x)
		}
	}
	code, html, _ = pubGet(t, ask.URL, nil)
	if code != 200 || !strings.Contains(html, `id="consentExpired"`) || strings.Contains(html, "consentYesBtn") {
		t.Fatalf("expired link: %s", html)
	}
	if code, _, _ := pubGet(t, ask.URL+"/1.jpg", nil); code != 404 {
		t.Fatal("an expired link still shows its photo")
	}

	// 7. Sta jij hierop? without an account: the photo stays, the band is told once.
	srv.st.Now = nil
	verzoek := ts.URL + p.URL + "/1/verzoek"
	if code, html, _ := pubGet(t, verzoek, nil); code != 200 || !strings.Contains(html, `id="reqForm"`) {
		t.Fatal("request form")
	}
	if code, _, _ := postForm(t, verzoek, url.Values{"t": {photoReqToken(st, time.Second)}}); code != 400 {
		t.Fatal("too fast")
	}
	code, loc, _ := postForm(t, verzoek, url.Values{"t": {photoReqToken(st, 10*time.Minute)}, "message": {"Ik sta vooraan"}, "contact": {"06-55501234"}})
	if code != 303 || !strings.Contains(loc, "verzoek=verstuurd") {
		t.Fatalf("request = %d %s", code, loc)
	}
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/1.jpg", nil); code != 200 {
		t.Fatal("a request took the photo down")
	}
	ns := noticeKinds(bram)
	if ns[0].What != "req" || ns[0].Excerpt != "Ik sta vooraan" {
		t.Fatalf("request notice: %+v", ns[0])
	}
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	var req int64
	for _, x := range p.Photos {
		if x.ID == ids[0] {
			req = x.Request
		}
	}
	if req == 0 {
		t.Fatal("no open request in the album")
	}
	want(t, vera.do("PUT", "/api/media/pagina/verzoek/"+itoa(req), map[string]string{"decision": "staan"}, nil), 403)
	want(t, bram.do("PUT", "/api/media/pagina/verzoek/"+itoa(req), map[string]string{"decision": "staan"}, nil), 204)
	before := len(noticeKinds(bram))
	code, _, _ = postForm(t, verzoek, url.Values{"t": {photoReqToken(st, 20*time.Minute)}})
	if code != 303 {
		t.Fatalf("second request = %d", code)
	}
	if len(noticeKinds(bram)) != before {
		t.Fatal("a second request within 30 days made a new notice")
	}
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	for _, x := range p.Photos {
		if x.ID == ids[0] && (x.Request != 0 || x.ReqCount != 2) {
			t.Fatalf("after Laten staan: %+v", x)
		}
	}
	// The fourth from one client a day: 429.
	if code, _, _ := postForm(t, verzoek, url.Values{"t": {photoReqToken(st, 30*time.Minute)}}); code != 429 {
		t.Fatalf("fourth request = %d", code)
	}
	// Weghalen on a new request: 404 at once.
	if _, _, err := st.AddPhotoRequest(ctx, ws, ids[2], "page", "", ""); err != nil {
		t.Fatal(err)
	}
	p = photoPage{}
	want(t, noor.do("GET", api, nil, &p), 200)
	for _, x := range p.Photos {
		if x.ID == ids[2] {
			req = x.Request
		}
	}
	want(t, noor.do("PUT", "/api/media/pagina/verzoek/"+itoa(req), map[string]string{"decision": "weg"}, nil), 204)
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/3.jpg", nil); code != 404 {
		t.Fatal("Weghalen: still served")
	}

	// 8. Two years later: still public via its link; a deleted photo is gone at once.
	srv.st.Now = func() time.Time { return time.Now().Add(2 * 365 * 24 * time.Hour) }
	if code, _, _ := pubGet(t, ts.URL+p.URL, nil); code != 200 {
		t.Fatal("no expiry: the night went")
	}
	srv.st.Now = nil
	want(t, noor.do("DELETE", "/api/media/"+itoa(ids[0]), nil, nil), 204)
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/1.jpg", nil); code != 404 {
		t.Fatal("deleted photo still served")
	}
	// The page off: everything 404.
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": false}}, nil), 200)
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/2.jpg", nil); code != 404 {
		t.Fatal("page off: image served")
	}
}

// The night's key and photos follow a photo when its planner event goes.
func TestPublicPhotosEventGone(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	res, err := st.DB.Exec(`INSERT INTO events(workspace_id, day, part, kind, state, created_at, updated_at) VALUES (?, '2026-12-12', 'avond', 'optreden', 'bevestigd', 0, 0)`, ws)
	if err != nil {
		t.Fatal(err)
	}
	ev, _ := res.LastInsertId()
	night := store.NightKey("2026-12-12", "avond", ev)
	it := upload(t, noor, night, "a", photoJPEG(t, 320, 200, 1), nil)
	want(t, noor.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil), 200)
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(noor))
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true}}, nil), 200)
	var p photoPage
	code, body, _ := noor.raw("PUT", "/api/media/pagina?night="+night, photoJSON(map[string]any{"items": []map[string]any{{"id": it.ID, "basis": "band"}}, "rights": true, "rev": 0}), nil)
	if code != 200 {
		t.Fatalf("publish = %d %s", code, body)
	}
	json.Unmarshal(body, &p)
	if _, err := st.DB.Exec(`DELETE FROM events WHERE id=?`, ev); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := pubGet(t, ts.URL+p.URL+"/1.jpg", nil); code != 200 {
		t.Fatal("the night's page lost its photo with the event")
	}
}

func photoJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// The band page shows the newest three nights; an older one moves under
// Eerdere avonden and keeps its own page.
func TestPublicPhotosEarlierNights(t *testing.T) {
	ts, st, _ := photoSetup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(noor))
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, noor.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true}}, &page), 200)
	urls := []string{}
	for i, day := range []string{"2026-09-05", "2026-10-10", "2026-11-14", "2026-12-12"} {
		night := store.NightKey(day, "avond", 0)
		it := upload(t, noor, night, "n"+strconv.Itoa(i), photoJPEG(t, 320+i, 200, 1), nil)
		want(t, noor.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil), 200)
		var p photoPage
		want(t, noor.do("PUT", "/api/media/pagina?night="+night, map[string]any{"items": []map[string]any{{"id": it.ID, "basis": "band"}}, "rights": true, "rev": 0}, &p), 200)
		urls = append(urls, p.URL)
	}
	_, html, _ := pubGet(t, ts.URL+"/p/"+page.Public.Slug, nil)
	earlier := html[strings.Index(html, `id="fotosEarlier"`):]
	if strings.Count(html, `class="night"`) != 3 || !strings.Contains(earlier, urls[0]) || strings.Contains(earlier, urls[3]) {
		t.Fatalf("newest three and Eerdere avonden: %s", html)
	}
	if code, _, _ := pubGet(t, ts.URL+urls[0], nil); code != 200 {
		t.Fatal("an older night lost its page")
	}
}

// Acceptance 9: a public replay of the night shows a strip of the night's
// public photos, linking to its page; it follows a takedown and the block's
// switch, and the watch page stays without script.
func TestPublicPhotosReplayStrip(t *testing.T) {
	f, p, key := publicJam(t)
	ctx := t.Context()
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	var day, part string
	if err := f.st.DB.QueryRow("SELECT day, part FROM events WHERE id=?", f.event).Scan(&day, &part); err != nil {
		t.Fatal(err)
	}
	night := store.NightKey(day, part, f.event)
	var ids []int64
	for i := 0; i < 2; i++ {
		it := upload(t, f.host, night, "r"+strconv.Itoa(i), photoJPEG(t, 320+i, 200, 1), nil)
		ids = append(ids, it.ID)
	}
	want(t, f.host.do("POST", "/api/media/share", map[string]any{"ids": ids}, nil), 200)
	watch := f.ts.URL + "/kijken/" + key
	strip := func() string {
		t.Helper()
		code, html, _ := pubGet(t, watch, nil)
		// The watch page's only script is its own player bundle; the strip adds none.
		if code != 200 || strings.Count(html, "<script") != 1 || !regexp.MustCompile(`<script defer src="/assets/watch[^"]*\.js"></script>`).MatchString(html) {
			t.Fatalf("watch page %d: %s", code, html)
		}
		i := strings.Index(html, `id="replayPhotos"`)
		if i < 0 {
			return ""
		}
		s := html[i:min(len(html), i+strings.Index(html[i:], "</section>"))]
		if strings.Contains(s, "<script") || strings.Contains(s, " on") && regexp.MustCompile(` on[a-z]+=`).MatchString(s) {
			t.Fatalf("script in the strip: %s", s)
		}
		return s
	}
	if s := strip(); s != "" {
		t.Fatalf("a strip before any photo is public: %s", s)
	}
	var pg photoPage
	want(t, f.host.do("PUT", "/api/media/pagina?night="+night, map[string]any{"items": []map[string]any{{"id": ids[0], "basis": "band"}, {"id": ids[1], "basis": "band"}}, "rights": true, "rev": 0}, &pg), 200)
	s := strip()
	if strings.Count(s, "<img") != 2 || !strings.Contains(s, `href="`+pg.URL+`"`) || !strings.Contains(s, pg.URL+"/1.t.jpg") {
		t.Fatalf("strip with two photos: %s", s)
	}
	want(t, f.member.do("DELETE", "/api/media/pagina/foto/"+itoa(ids[0]), nil, nil), 204)
	if s := strip(); strings.Count(s, "<img") != 1 || strings.Contains(s, pg.URL+"/1.t.jpg") {
		t.Fatalf("taken down, still in the strip: %s", s)
	}
	want(t, f.member.do("DELETE", "/api/media/pagina/foto/"+itoa(ids[1]), nil, nil), 204)
	if s := strip(); s != "" {
		t.Fatalf("every photo down, strip stays: %s", s)
	}
	want(t, f.member.do("PUT", "/api/media/pagina/foto/"+itoa(ids[1]), nil, nil), 204)
	if strip() == "" {
		t.Fatal("put back, no strip")
	}
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "gigs": true, "takes": true, "photos": false}}, nil), 200)
	if s := strip(); s != "" {
		t.Fatalf("block off, strip stays: %s", s)
	}
}

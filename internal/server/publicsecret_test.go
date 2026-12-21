package server

import (
	"encoding/json"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type testPreview struct {
	Path string
	Link store.ReleaseSecret
}

func previewURL(t *testing.T, base, path string) string {
	t.Helper()
	code, body, h := pubGet(t, base+path, nil)
	if code != 200 || !strings.Contains(h.Get("Content-Security-Policy"), "frame-ancestors 'none'") || !strings.Contains(h.Get("X-Robots-Tag"), "noindex") || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatalf("private page %d %v", code, h)
	}
	for _, leak := range []string{"<script", "/download", "/feed", "/embed", "/api/", lyricLine, chordLine, "Repetitie", "Notitie voor de band", "Anna"} {
		if strings.Contains(body, leak) {
			t.Fatalf("preview contains %s", leak)
		}
	}
	m := regexp.MustCompile(`src="(/geheim/[^"]+/audio/[^"]+)"`).FindStringSubmatch(body)
	if len(m) != 2 {
		t.Fatal("missing player")
	}
	return base + m[1]
}

func TestSecretCover(t *testing.T) {
	f := newReleaseFixture(t)
	code, x := f.release(map[string]any{"recording": f.take, "audience": "aanhang", "title": "Avond", "note": "Notitie voor de band", "own_work": false})
	want(t, code, 201)
	path := "/api/band/releases/secret-links/" + relID(x)
	want(t, f.fan.do("POST", path, map[string]int{}, nil), 403)
	want(t, f.other.do("GET", path, nil, nil), 404)
	want(t, f.a.do("POST", "/api/me/releases/secret-links/"+relID(x), map[string]int{}, nil), 404)
	var me struct{ Account int64 }
	f.a.do("GET", "/api/me", nil, &me)
	if _, err := f.st.DB.Exec("UPDATE accounts SET probation_off=NULL,admin_at=NULL,created_at=unixepoch() WHERE id=?", me.Account); err != nil {
		t.Fatal(err)
	}
	want(t, f.a.do("POST", path, map[string]int{}, nil), 403)
	makeAdmin(t, f.st, f.a)
	want(t, f.a.do("POST", path, map[string]int{"days": 91}, nil), 400)
	var p testPreview
	want(t, f.a.do("POST", path, map[string]int{}, &p), 201)
	if p.Link.Left != 20 || p.Link.Expires-p.Link.Created != 14*86400 {
		t.Fatal(p.Link)
	}
	var history json.RawMessage
	want(t, f.b.do("GET", path, nil, &history), 200)
	if strings.Contains(string(history), strings.TrimPrefix(p.Path, "/geheim/")) {
		t.Fatal("the token was reissued")
	}
	media := previewURL(t, f.ts.URL, p.Path)
	probe, body, _ := pubGet(t, media, map[string]string{"Range": "bytes=0-1", "If-Range": "old"})
	want(t, probe, 206)
	if len(body) != 2 {
		t.Fatal("probe received full audio")
	}
	for i := range 20 {
		got, _, h := pubGet(t, media, map[string]string{"Range": "bytes=0-20"})
		if got != 206 || h.Get("Content-Disposition") != "inline" {
			t.Fatal(i, got, h)
		}
	}
	got, _, _ := pubGet(t, media, map[string]string{"Range": "bytes=1-2"})
	want(t, got, 206)
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
	got, expired, _ := pubGet(t, f.ts.URL+p.Path, nil)
	if got != 410 || !strings.Contains(expired, "verlopen") || strings.Contains(expired, "Avond") {
		t.Fatal("depleted page")
	}
	for _, tail := range []string{"/download", "/embed", "/feed.rss"} {
		got, _, _ = pubGet(t, f.ts.URL+p.Path+tail, nil)
		want(t, got, 404)
	}
	var next testPreview
	want(t, f.a.do("POST", path, map[string]int{"days": 1, "plays": 2}, &next), 201)
	media = previewURL(t, f.ts.URL, next.Path)
	want(t, f.other.do("DELETE", path+"/"+itoa(next.Link.ID), nil, nil), 404)
	want(t, f.b.do("DELETE", path+"/"+itoa(next.Link.ID), nil, nil), 204)
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
	want(t, f.a.do("POST", path, map[string]int{}, &next), 201)
	media = previewURL(t, f.ts.URL, next.Path)
	if _, err := f.st.DB.Exec("UPDATE release_links_secret SET expires_at=unixepoch()-1 WHERE id=?", next.Link.ID); err != nil {
		t.Fatal(err)
	}
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
	want(t, f.a.do("POST", path, map[string]int{}, &next), 201)
	media = previewURL(t, f.ts.URL, next.Path)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(x), map[string]string{"state": "withdrawn"}, nil), 200)
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
}

func TestSecretModeration(t *testing.T) {
	f := newPublicFixture(t)
	ctx := t.Context()
	makeAdmin(t, f.st, f.a)
	path := "/api/band/releases/secret-links/" + f.id
	var p testPreview
	want(t, f.a.do("POST", path, map[string]int{}, &p), 201)
	caps := map[string]any{"base": f.st.SecretCaps(ctx), "days": 2, "plays": 1}
	want(t, f.other.do("PUT", "/api/admin/secret-links", caps, nil), 404)
	want(t, f.a.do("PUT", "/api/admin/secret-links", caps, nil), 204)
	want(t, f.a.do("PUT", "/api/admin/secret-links", caps, nil), 409)
	want(t, f.a.do("POST", path, map[string]int{"plays": 2}, nil), 400)
	rid, _ := strconv.ParseInt(f.id, 10, 64)
	links, err := f.st.ReleaseSecrets(ctx, rid)
	if err != nil || len(links) != 1 || links[0].Expires-links[0].Created != 2*86400 || links[0].Left != 1 {
		t.Fatal(links, err)
	}
	base := f.ts.URL
	media := previewURL(t, base, p.Path)
	var wins atomic.Int32
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Go(func() {
			if f.st.StartSecretStream(ctx, p.Link.ID, itoa(int64(i)), 60, false) == nil {
				wins.Add(1)
			}
		})
	}
	wg.Wait()
	if wins.Load() != 1 {
		t.Fatal(wins.Load())
	}
	got, _, _ := pubGet(t, media, nil)
	want(t, got, 404)
	want(t, f.a.do("POST", path, map[string]int{}, &p), 201)
	media = previewURL(t, base, p.Path)
	_, body, _ := pubGet(t, base+p.Path, nil)
	m := regexp.MustCompile(`href="/melden\?u=(/geheim/melding/[^"]+)"`).FindStringSubmatch(body)
	if len(m) != 2 {
		t.Fatal("missing report reference")
	}
	form := url.Values{"token": {noticeFormToken(f.st.RequestSecret(ctx), time.Now().Add(-10*time.Second).Unix())}, "u": {m[1]}, "category": {"anders"}, "explanation": {"Geen toestemming."}, "name": {"Mila Voorbeeld"}, "contact": {"mila@example.org"}, "good_faith": {"1"}}
	got, loc, _ := postNotice(t, base, form)
	want(t, got, 303)
	n, err := f.st.PublicNoticeByCode(ctx, strings.TrimPrefix(loc, "/melden/"))
	if err != nil || n.TargetKind != "secret_link" || n.TargetID != p.Link.ID {
		t.Fatal(n, err)
	}
	report, _ := f.st.ReportByID(ctx, n.Report)
	snap, _ := json.Marshal(report)
	if report.Kind != "secret_link" || strings.Contains(string(snap), strings.TrimPrefix(p.Path, "/geheim/")) {
		t.Fatal("invalid moderation target")
	}
	if _, err = f.st.ModAction(ctx, store.CLI, n.Report, store.ModHide, 0, ""); err != nil {
		t.Fatal(err)
	}
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
	want(t, f.a.do("POST", path, map[string]int{}, &p), 201)
	media = previewURL(t, base, p.Path)
	if _, err = f.st.DB.Exec("UPDATE releases SET mod_hidden=1 WHERE id=?", f.id); err != nil {
		t.Fatal(err)
	}
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
}

func TestSecretMusician(t *testing.T) {
	f := newReleaseFixture(t)
	makeAdmin(t, f.st, f.a)
	endMembership(t, f.st, f.a)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", map[string]any{"name": "Maan", "on": true, "instruments": []string{"zang"}}, nil), 200)
	rec := cardUpload(t, f.a, "Buiten", fakeMP3(750))
	cardRecReady(t, f.a, rec.ID)
	var x releaseView
	want(t, f.a.do("POST", "/api/me/releases", map[string]any{"recording": rec.ID, "own_work": true}, &x), 201)
	path := "/api/me/releases/secret-links/" + itoa(x.ID)
	var p testPreview
	want(t, f.other.do("POST", path, map[string]int{}, nil), 404)
	want(t, f.a.do("POST", path, map[string]int{}, &p), 201)
	media := previewURL(t, f.ts.URL, p.Path)
	got, _, _ := pubGet(t, media, nil)
	want(t, got, 200)
	if _, err := f.st.DB.Exec("UPDATE musician_cards SET shown=0 WHERE id=?", x.Card); err != nil {
		t.Fatal(err)
	}
	got, _, _ = pubGet(t, media, nil)
	want(t, got, 404)
}

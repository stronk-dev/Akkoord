package server

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
	"github.com/stronk-dev/akkoord/web"
)

func get(t *testing.T, url string) (int, string, string) {
	t.Helper()
	r, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	return r.StatusCode, r.Header.Get("Content-Type"), string(b)
}

// The version reaches /healthz and /api/status; the page carries the build
// that /api/status reports (the reload bar compares them).
func TestAboutVersion(t *testing.T) {
	old := version.Version
	version.Version = "2026.12.16-abc1234"
	t.Cleanup(func() { version.Version = old })
	ts, _ := setup(t)
	if code, _, body := get(t, ts.URL+"/healthz"); code != 200 || body != "ok 2026.12.16-abc1234\n" {
		t.Fatalf("healthz %d %q", code, body)
	}
	c := newClient(t, ts.URL)
	var st struct {
		Version, Build, News string
		Notice               *store.Broadcast
	}
	want(t, c.do("GET", "/api/status", nil, &st), 200)
	if st.Version != "2026.12.16-abc1234" || st.Notice != nil || st.News == "" {
		t.Fatalf("status %+v", st)
	}
	_, _, page := get(t, ts.URL+"/over")
	m := regexp.MustCompile(`<meta name="akkoord-build" content="([0-9a-f]+)">`).FindStringSubmatch(page)
	if m == nil || m[1] != st.Build {
		t.Fatalf("page build %v, status build %q", m, st.Build)
	}
}

// Over Akkoord, Onze afspraken, Wat is nieuw and the licences work signed out.
func TestAboutPublic(t *testing.T) {
	ts, _ := setup(t)
	for _, p := range []string{"/afspraken", "/over", "/nieuw"} {
		if code, ct, body := get(t, ts.URL+p); code != 200 || !strings.HasPrefix(ct, "text/html") || !strings.Contains(body, `id="vOver"`) {
			t.Fatalf("%s: %d %s", p, code, ct)
		}
	}
	code, ct, body := get(t, ts.URL+"/licenties")
	if code != 200 || ct != "text/plain; charset=utf-8" || !strings.Contains(body, "modernc.org/sqlite") || !strings.Contains(body, "Copyright 2009 The Go Authors") || !strings.Contains(body, "Natural Earth") {
		t.Fatalf("licenties: %d %s", code, ct)
	}
	c := newClient(t, ts.URL)
	var ab struct {
		LandingScat               []string `json:"landing_scat"`
		Version, Source, Shutdown string
		Operator                  any
		Support                   []store.SupportLink
	}
	want(t, c.do("GET", "/api/about", nil, &ab), 200)
	if len(ab.LandingScat) != 2 || len(strings.Fields(ab.LandingScat[0])) != 6 || len(strings.Fields(ab.LandingScat[1])) != 4 || strings.Contains(strings.Join(ab.LandingScat, " "), "na") {
		t.Fatalf("unexpected demo rhythm: %v", ab.LandingScat)
	}
	if ab.Operator != nil || len(ab.Support) != 2 || ab.Shutdown != store.DefaultShutdown || ab.Source != version.Source {
		t.Fatalf("about %+v", ab)
	}
	var log []map[string]any
	want(t, c.do("GET", "/api/changelog", nil, &log), 200)
	if len(log) == 0 {
		t.Fatal("empty changelog")
	}
}

// Only admins read or change the operator settings and the notice.
func TestAboutAdminOnly(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	out := newClient(t, ts.URL)
	makeAdmin(t, st, a)
	body := map[string]any{"operator_name": "Marco", "operator_contact": "Vraag het in Overleg", "support_mode": "hidden", "shutdown_terms": "Eigen afspraak.\n- 6 maanden"}
	for _, c := range []*client{b, out} {
		want(t, c.do("GET", "/api/admin/about", nil, nil), 404)
		want(t, c.do("PUT", "/api/admin/about", body, nil), 404)
		want(t, c.do("PUT", "/api/admin/notice", map[string]any{"message": "x"}, nil), 404)
	}
	want(t, a.do("PUT", "/api/admin/about", body, nil), 204)
	var ab struct {
		Operator map[string]string
		Support  []store.SupportLink
		Shutdown string
	}
	want(t, out.do("GET", "/api/about", nil, &ab), 200)
	if ab.Operator["name"] != "Marco" || ab.Operator["contact"] != "Vraag het in Overleg" || len(ab.Support) != 0 || ab.Shutdown != "Eigen afspraak.\n- 6 maanden" {
		t.Fatalf("about %+v", ab)
	}
	// Custom links: http(s) only; the default terms text stays the default.
	bad := map[string]any{"support_mode": "custom", "support_links": []store.SupportLink{{Label: "Kas", URL: "javascript:alert(1)"}}}
	want(t, a.do("PUT", "/api/admin/about", bad, nil), 400)
	good := map[string]any{"support_mode": "custom", "support_links": []store.SupportLink{{Label: "Onze kas", URL: "https://example.org/kas"}}, "shutdown_terms": store.DefaultShutdown}
	want(t, a.do("PUT", "/api/admin/about", good, nil), 204)
	want(t, out.do("GET", "/api/about", nil, &ab), 200)
	if len(ab.Support) != 1 || ab.Support[0].URL != "https://example.org/kas" || ab.Operator != nil || ab.Shutdown != store.DefaultShutdown {
		t.Fatalf("about %+v", ab)
	}
	if st.Setting(ctx, "shutdown_terms") != "" {
		t.Fatal("the unchanged default was stored as custom text")
	}
	// A stale sign-in is asked to confirm first.
	staleAll(t, st)
	want(t, a.do("PUT", "/api/admin/about", body, nil), 403)
}

// The broadcast: set by an admin (or the CLI), shown to everyone, with an
// optional end; cleared with an empty message.
func TestAboutBroadcast(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	out := newClient(t, ts.URL)
	status := func() *store.Broadcast {
		var s struct{ Notice *store.Broadcast }
		want(t, out.do("GET", "/api/status", nil, &s), 200)
		return s.Notice
	}
	until := time.Now().Add(time.Hour).Unix()
	want(t, a.do("PUT", "/api/admin/notice", map[string]any{"message": "Zondag onderhoud", "until": until}, nil), 204)
	if n := status(); n == nil || n.Message != "Zondag onderhoud" || n.Until != until {
		t.Fatalf("notice %+v", n)
	}
	want(t, a.do("PUT", "/api/admin/notice", map[string]any{"message": "Te laat", "until": time.Now().Add(-time.Minute).Unix()}, nil), 400)
	want(t, a.do("PUT", "/api/admin/notice", map[string]any{"message": ""}, nil), 204)
	if n := status(); n != nil {
		t.Fatalf("cleared, still %+v", n)
	}
	// The CLI path (deploy.sh): an ended message is no message.
	if err := st.SetNotice(ctx, store.CLI, "Akkoord wordt bijgewerkt", time.Now().Add(2*time.Second).Unix()); err != nil {
		t.Fatal(err)
	}
	if n := status(); n == nil || n.Message != "Akkoord wordt bijgewerkt" {
		t.Fatalf("CLI notice %+v", n)
	}
	st.DB.Exec(`UPDATE server_settings SET value = ? WHERE key = 'notice_until'`, time.Now().Add(-time.Second).Unix())
	if n := status(); n != nil {
		t.Fatalf("expired, still %+v", n)
	}
	log, _ := st.AdminLog(ctx, 10)
	acts := map[string]bool{}
	for _, e := range log {
		acts[e.Action] = true
	}
	if !acts["notice"] || !acts["notice_clear"] {
		t.Fatalf("audit log %v", acts)
	}
}

// web/changelog.json: newest first, unique ids, Dutch items for bands.
func TestChangelog(t *testing.T) {
	b, err := fs.ReadFile(web.Files, "changelog.json")
	if err != nil {
		t.Fatal(err)
	}
	var v []struct {
		ID, Date, Title string
		Items           []string
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	date := regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	for i, e := range v {
		if e.ID == "" || seen[e.ID] || !date.MatchString(e.Date) || e.Title == "" || len(e.Items) == 0 {
			t.Fatalf("entry %d: %+v", i, e)
		}
		if i > 0 && e.Date > v[i-1].Date {
			t.Fatalf("entry %d (%s) is newer than the one above it", i, e.ID)
		}
		seen[e.ID] = true
	}
	if news() != v[0].ID {
		t.Fatal("news() is not the first entry")
	}
}

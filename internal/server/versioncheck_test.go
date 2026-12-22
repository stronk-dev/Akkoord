package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// tagHost records every request the version check makes and answers like
// the fixed host (or fails when down is set).
type tagHost struct {
	mu   sync.Mutex
	reqs []*http.Request
	tags string
	down bool
}

func (h *tagHost) RoundTrip(r *http.Request) (*http.Response, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.reqs = append(h.reqs, r)
	if h.down {
		return nil, &netcheck.HostError{Host: r.URL.Hostname(), Err: syscall.ECONNREFUSED}
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader([]byte(h.tags))), Request: r}, nil
}

func (h *tagHost) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.reqs)
}

// The version check is off by default and then requests nothing at all;
// switched on it asks only the fixed host, with a fixed URL and nothing
// about this server, keeps the newest release tag and tells the admins
// once of a newer one. Off forgets the outcome.
func TestVersionCheck(t *testing.T) {
	old := version.Version
	version.Version = "v2026.12.20"
	t.Cleanup(func() { version.Version = old })
	host := &tagHost{tags: `[{"name":"v2026.12.22"},{"name":"v2026.12.22.2"},{"name":"v2026.12.9"},{"name":"nightly"},{"name":"v2026.12.20"}]`}
	var srv *server
	ts, st := setupWith(t, func(s *server) { srv = s; s.versionCheck.http = &http.Client{Transport: host} })
	ctx := context.Background()
	clock := time.Now()
	srv.st.Now = func() time.Time { return clock }
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	bas := joined(t, ts, st, ws, "Bas")
	const route = "/api/admin/version-check"

	// Off: no sweep, tick, health read or tap sends a request.
	var v struct {
		On, Newer, Stale bool
		Newest, Cause    string
		Host, Running    string
		Tried, OK, Now   int64
		EveryHours       int    `json:"every_hours"`
		CauseHost        string `json:"cause_host"`
	}
	want(t, noor.do("GET", route, nil, &v), 200)
	if v.On || v.Host != "api.github.com" || v.Newest != "" {
		t.Fatalf("default: %+v", v)
	}
	srv.versionDue(ctx)
	clock = clock.Add(48 * time.Hour)
	srv.versionDue(ctx)
	srv.opsSweep(ctx)
	want(t, noor.do("GET", "/api/admin/health", nil, nil), 200)
	want(t, noor.do("POST", route, map[string]any{}, nil), 409)
	want(t, bas.do("PUT", route, map[string]any{"on": true}, nil), 404)
	want(t, newClient(t, ts.URL).do("GET", route, nil, nil), 404)
	if host.count() != 0 {
		t.Fatalf("%d requests while off", host.count())
	}

	// On: one request at once, to the fixed host only, saying nothing.
	want(t, noor.do("PUT", route, map[string]any{"on": true}, &v), 200)
	if host.count() != 1 {
		t.Fatalf("%d requests after switching on", host.count())
	}
	r := host.reqs[0]
	if r.Method != "GET" || r.URL.String() != versionCheckURL || r.URL.Hostname() != "api.github.com" || r.Body != nil && r.Body != http.NoBody {
		t.Fatalf("request %s %s", r.Method, r.URL)
	}
	for k := range r.Header {
		if k != "User-Agent" && k != "Accept" {
			t.Errorf("header %s sent", k)
		}
	}
	if r.Header.Get("User-Agent") != "Akkoord" || strings.Contains(r.URL.String()+r.Header.Get("User-Agent"), "2026.12.20") || strings.Contains(r.URL.String(), "Wolven") {
		t.Fatalf("the request names this server: %s %v", r.URL, r.Header)
	}
	if !v.On || v.Newest != "v2026.12.22.2" || !v.Newer || v.Cause != "" || v.Running != "v2026.12.20" || v.Stale || v.EveryHours != 24 {
		t.Fatalf("after the check: %+v", v)
	}

	// The admins hear of it once; members never.
	srv.opsSweep(ctx)
	srv.opsSweep(ctx)
	if n := unreadOps(opsNotices(t, noor), "version"); n != 1 {
		t.Fatalf("admin notices %d", n)
	}
	if n := len(opsNotices(t, bas)); n != 0 {
		t.Fatalf("member got %d server notices", n)
	}
	var ov struct {
		Attention struct {
			NewVersion string `json:"new_version"`
		}
	}
	want(t, noor.do("GET", "/api/admin", nil, &ov), 200)
	if ov.Attention.NewVersion != "v2026.12.22.2" {
		t.Fatalf("Overzicht: %+v", ov)
	}

	// Nu kijken at most once a minute; the daily tick after a day.
	want(t, noor.do("POST", route, map[string]any{}, nil), 200)
	clock = clock.Add(time.Hour)
	srv.versionDue(ctx)
	if host.count() != 1 {
		t.Fatalf("%d requests within the day", host.count())
	}
	want(t, noor.do("POST", route, map[string]any{}, nil), 200)
	if host.count() != 2 {
		t.Fatal("Nu kijken did not look")
	}
	// A failure keeps the last answer and says why; it turns stale with time.
	host.down = true
	clock = clock.Add(25 * time.Hour)
	srv.versionDue(ctx)
	clock = clock.Add(3 * 24 * time.Hour)
	want(t, noor.do("GET", route, nil, &v), 200)
	if host.count() != 3 || v.Cause != netcheck.Blocked || v.CauseHost != "api.github.com" || v.Newest != "v2026.12.22.2" || !v.Stale {
		t.Fatalf("after a failure: %d %+v", host.count(), v)
	}

	// Running the newest release: no notice condition.
	host.down = false
	version.Version = "v2026.12.22.2"
	want(t, noor.do("POST", route, map[string]any{}, &v), 200)
	if v.Newer || v.Stale {
		t.Fatalf("up to date: %+v", v)
	}
	if _, ok := srv.versionCondition(ctx); ok {
		t.Fatal("condition while up to date")
	}

	// Off: the outcome is forgotten and nothing is requested again.
	n := host.count()
	v.Newest, v.Tried, v.CauseHost = "", 0, ""
	want(t, noor.do("PUT", route, map[string]any{"on": false}, &v), 200)
	if v.On || v.Newest != "" || v.Tried != 0 {
		t.Fatalf("off: %+v", v)
	}
	clock = clock.Add(72 * time.Hour)
	srv.versionDue(ctx)
	if host.count() != n {
		t.Fatal("a request after switching off")
	}
	// The admin CLI's store call switches it too, and the audit log says so.
	if err := st.SetVersionCheck(ctx, store.CLI, true); err != nil {
		t.Fatal(err)
	}
	if !st.VersionCheckOn(ctx) {
		t.Fatal("not on")
	}
}

// The fake used by test instances answers the fixed URL only.
func TestFakeVersionCheck(t *testing.T) {
	var srv *server
	setupWith(t, WithFakeVersionCheck("v2099.01.01"), func(s *server) { srv = s })
	got, err := srv.newestTag(t.Context())
	if err != nil || got != "v2099.01.01" {
		t.Fatal(got, err)
	}
	if srv.checkRunning() == "v2000.01.01" {
		t.Fatal("running set without a release")
	}
	WithFakeVersionCheck("v2099.01.01,v2000.01.01")(srv)
	if srv.checkRunning() != "v2000.01.01" || !versionNewer(srv.checkRunning(), "v2099.01.01") {
		t.Fatal(srv.checkRunning())
	}
	WithFakeVersionCheck("fail")(srv)
	if _, err := srv.newestTag(t.Context()); err == nil {
		t.Fatal("fail answered")
	} else if c, h := netcheck.Classify(err); c != netcheck.Blocked || h != "api.github.com" {
		t.Fatal(c, h)
	}
}

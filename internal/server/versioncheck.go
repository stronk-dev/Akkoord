package server

// The optional version check (leader 22 Dec 2026, P0-12 d; README "no
// update checks" and AGENTS.md rule 5 name it as the one exception). Off
// unless an admin switches it on in Beheer → Bewaken or with `akkoord admin
// set version_check on`. Then, once a day and when an admin taps Nu kijken,
// the server asks one fixed host for the release tags of Akkoord and keeps
// the newest. The request is a plain GET of a fixed URL with a fixed
// User-Agent: no version, no channel, no address, no band or member data.
// A newer release than the running one reaches the admins once as a
// notice (opsnotices.go), Overzicht lists it and Bewaken says it.
//
//	GET  /api/admin/version-check          the switch and the last outcome
//	PUT  /api/admin/version-check {on}     switch; on looks at once
//	POST /api/admin/version-check          look now (at most once a minute)

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

const (
	// versionCheckHost is the one host the check contacts (netcheck.Hosts).
	versionCheckHost = "api.github.com"
	// versionCheckURL lists the repository's tags; release tags are
	// vYYYY.MM.DD[.N] (make release).
	versionCheckURL = "https://" + versionCheckHost + "/repos/stronk-dev/Akkoord/tags?per_page=100"
	// versionCheckAgent says nothing about this server (GitHub refuses a
	// request without a User-Agent).
	versionCheckAgent = "Akkoord"
	versionCheckEvery = 24 * time.Hour
	// versionCheckTap: Nu kijken asks the host at most once a minute.
	versionCheckTap = time.Minute
	// versionCheckStale: an answer older than this is shown with its date,
	// never as the current state.
	versionCheckStale = 3 * 24 * time.Hour
	versionCheckTick  = 10 * time.Minute
)

type versionChecker struct {
	mu   sync.Mutex // one request at a time
	http *http.Client
	// running stands in for the running version in the check only (test
	// instances run a development build, which is never behind).
	running string
}

func (s *server) checkRunning() string {
	if s.versionCheck.running != "" {
		return s.versionCheck.running
	}
	return appVersion()
}

// WithFakeVersionCheck answers the check in memory with newest among the
// release tags, or fails as a blocked host when newest is "fail" (test
// instances; no network). "NEWEST,RUNNING" also has the check compare with
// RUNNING instead of this development build.
func WithFakeVersionCheck(fake string) Option {
	newest, running, _ := strings.Cut(fake, ",")
	return func(s *server) {
		s.versionCheck.http = &http.Client{Transport: fakeTags(newest)}
		if version.IsRelease(running) {
			s.versionCheck.running = running
		}
	}
}

type fakeTags string

func (f fakeTags) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.String() != versionCheckURL || f == "fail" {
		return nil, &netcheck.HostError{Host: r.URL.Host, Err: syscall.ECONNREFUSED}
	}
	b, _ := json.Marshal([]map[string]string{{"name": string(f)}, {"name": "v2020.01.01"}, {"name": "not-a-release"}})
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(bytes.NewReader(b)), Request: r}, nil
}

func (s *server) versionHTTP() *http.Client {
	if s.versionCheck.http != nil {
		return s.versionCheck.http
	}
	return netcheck.Client(20 * time.Second)
}

// newestTag asks the fixed host once and returns the newest release tag.
func (s *server) newestTag(ctx context.Context) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, versionCheckURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", versionCheckAgent)
	req.Header.Set("Accept", "application/vnd.github+json")
	res, err := s.versionHTTP().Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", &netcheck.StatusError{Host: versionCheckHost, Code: res.StatusCode}
	}
	var tags []struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&tags); err != nil {
		return "", err
	}
	newest := ""
	for _, t := range tags {
		if version.IsRelease(t.Name) && (newest == "" || version.Older(newest, t.Name)) {
			newest = t.Name
		}
	}
	if newest == "" {
		return "", errors.New("no release tag in the answer")
	}
	return newest, nil
}

// checkVersion looks once and records the outcome (only while the check is
// on). It never runs while the switch is off.
func (s *server) checkVersion(ctx context.Context) {
	s.versionCheck.mu.Lock()
	defer s.versionCheck.mu.Unlock()
	if !s.st.VersionCheckOn(ctx) {
		return
	}
	newest, err := s.newestTag(ctx)
	cause, host := "", ""
	if err != nil {
		cause, host = netcheck.Classify(err)
		if host == "" {
			host = versionCheckHost
		}
		slog.Warn("version check", "cause", cause)
	}
	if err := s.st.RecordVersionCheck(ctx, s.now().Unix(), newest, cause, host); err != nil {
		slog.Error("version check", "err", err)
		return
	}
	s.opsKick()
}

// versionDue looks when the check is on and the last attempt is a day old.
func (s *server) versionDue(ctx context.Context) {
	st := s.st.VersionCheckState(ctx)
	if !st.On || s.now().Unix()-st.Tried < int64(versionCheckEvery/time.Second) {
		return
	}
	s.checkVersion(ctx)
}

func (s *server) watchVersion() {
	s.versionDue(contextBG())
	t := time.NewTicker(versionCheckTick)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			s.versionDue(contextBG())
		}
	}
}

// versionNewer: the newest tag is newer than the release this server runs
// or builds on. A development build is never "behind".
func versionNewer(running, newest string) bool {
	base := version.ReleaseOf(running)
	return base != "" && version.Older(base, newest)
}

// versionView is the check as Beheer shows it. now is the server's clock,
// so the browser's clock never decides what is stale.
func (s *server) versionView(ctx context.Context) map[string]any {
	st := s.st.VersionCheckState(ctx)
	now := s.now().Unix()
	running := s.checkRunning()
	out := map[string]any{"on": st.On, "host": versionCheckHost, "running": running, "now": now,
		"every_hours": int(versionCheckEvery / time.Hour)}
	if !st.On {
		return out
	}
	out["tried"], out["ok"], out["newest"], out["cause"] = st.Tried, st.OK, st.Newest, st.Cause
	if st.Cause != "" {
		out["cause_host"] = st.Host
	}
	out["newer"] = st.Newest != "" && versionNewer(running, st.Newest)
	out["stale"] = st.OK > 0 && now-st.OK > int64(versionCheckStale/time.Second)
	return out
}

// versionCondition: a newer release, as an operator condition, once per tag.
func (s *server) versionCondition(ctx context.Context) (store.OpsCondition, bool) {
	st := s.st.VersionCheckState(ctx)
	if !st.On || st.Newest == "" || !versionNewer(s.checkRunning(), st.Newest) {
		return store.OpsCondition{}, false
	}
	return store.OpsCondition{Key: "version:" + st.Newest, What: "version", Label: st.Newest}, true
}

func (s *server) adminVersionCheck(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	switch r.Method {
	case http.MethodPut:
		var req struct {
			On bool `json:"on"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if err := s.st.SetVersionCheck(ctx, s.actor(r), req.On); err != nil {
			serverErr(w, err)
			return
		}
		if req.On {
			s.checkVersion(ctx)
		}
		s.opsKick()
	case http.MethodPost:
		st := s.st.VersionCheckState(ctx)
		if !st.On {
			writeErr(w, http.StatusConflict, "the version check is off")
			return
		}
		if s.now().Unix()-st.Tried >= int64(versionCheckTap/time.Second) {
			s.checkVersion(ctx)
		}
	}
	writeJSON(w, http.StatusOK, s.versionView(ctx))
}

// newVersion is Overzicht's line: the newer tag, or "".
func (s *server) newVersion(ctx context.Context) string {
	if c, ok := s.versionCondition(ctx); ok {
		return c.Label
	}
	return ""
}

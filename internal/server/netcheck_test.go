package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/abuse"
	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/netcheck"
)

// The connection test is admin-only, probes exactly the fixed host list and
// reports a cause per host. The list matches the hosts the server may use.
func TestNetworkCheck(t *testing.T) {
	var hits atomic.Int32
	stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Method != "HEAD" || r.URL.Path != "/" || r.URL.RawQuery != "" || len(r.Cookies()) > 0 {
			t.Errorf("probe sent %s %s", r.Method, r.URL)
		}
	}))
	defer stub.Close()
	ts, st := setupWith(t, func(s *server) {
		s.probeClient = netcheck.Client(time.Second)
		s.probeBase = func(host string) string {
			if host == "zenodo.org" {
				return "http://127.0.0.1:1/" // nothing listens: refused
			}
			return stub.URL + "/"
		}
	})
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Ben")
	makeAdmin(t, st, a)
	const route = "/api/admin/network-check"
	want(t, b.do("POST", route, map[string]any{}, nil), 404)
	want(t, newClient(t, ts.URL).do("POST", route, map[string]any{}, nil), 404)
	if hits.Load() != 0 {
		t.Fatal("a non-admin started probes")
	}
	var out struct{ Results []netcheck.Result }
	want(t, a.do("POST", route, map[string]any{}, &out), 200)
	if len(out.Results) != len(netcheck.Hosts) || int(hits.Load()) != len(netcheck.Hosts)-1 {
		t.Fatal(len(out.Results), hits.Load())
	}
	for _, r := range out.Results {
		want := netcheck.OK
		if r.Host.Host == "zenodo.org" {
			want = netcheck.Blocked
		}
		if r.Cause != want || r.Text == "" {
			t.Errorf("%+v", r)
		}
	}

	// Every probed host is one the server may actually contact, and every
	// catalogue and lookup host is probed.
	probed := map[string]string{}
	for _, h := range netcheck.Hosts {
		probed[h.Host] = h.Group
	}
	for _, h := range catalogue.Hosts() {
		if probed[h] != "catalogue" {
			t.Errorf("catalogue host %s not probed", h)
		}
	}
	for h := range lookupIntervals {
		if probed[h] != "lookup" {
			t.Errorf("lookup host %s not probed", h)
		}
	}
	// Beheer decides by use whether a host matters on this server.
	for _, h := range netcheck.Hosts {
		ok := map[string][]string{"catalogue": {"musicbrainz", "chordonomicon", "choco"}, "lookup": {"always", "deezer", "spotify", "youtube"}, "push": {"push"}, "updates": {"version_check"}, "abuse": {"abuse_disposable", "abuse_tor"}}[h.Group]
		if !slices.Contains(ok, h.Use) {
			t.Errorf("%s: unknown use %q", h.Host, h.Use)
		}
	}
	for h, g := range probed {
		ok := false
		switch g {
		case "catalogue":
			ok = slices.Contains(catalogue.Hosts(), h)
		case "lookup":
			_, ok = lookupIntervals[h]
			ok = ok || h == coverRedirectHost // reached only by the cover redirect
		case "push":
			ok = pushHost(&url.URL{Scheme: "https", Host: h})
		case "updates":
			ok = h == versionCheckHost
		case "abuse": // the optional abuse lists (abuse.go)
			for _, src := range abuse.DisposableSources {
				ok = ok || strings.Contains(src.URL, "://"+h+"/")
			}
			ok = ok || strings.Contains(abuse.TorListURL, "://"+h+"/")
		}
		if !ok {
			t.Errorf("probed host %s (%s) is not on its fixed list", h, g)
		}
	}
}

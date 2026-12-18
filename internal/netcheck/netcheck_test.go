package netcheck

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Each way a host can be out of reach gets its own cause and sentence. A
// probe is a bare HEAD of the host root: no query, body or cookie.
func TestProbeCauses(t *testing.T) {
	ctx := t.Context()
	var seen []*http.Request
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r)
		w.WriteHeader(404)
	}))
	defer ok.Close()
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer down.Close()
	secure := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer secure.Close()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	refused := "http://" + l.Addr().String() + "/"
	l.Close()
	c := Client(2 * time.Second)
	h := Host{Host: "example.org", Group: "lookup", Label: "Voorbeeld"}
	for _, tc := range []struct {
		base, cause, text string
		client            *http.Client
	}{
		{ok.URL + "/", OK, "Bereikbaar (example.org antwoordde met 404)", c},
		{down.URL + "/", HTTP, "example.org antwoordde met foutcode 503", c},
		{secure.URL + "/", TLS, "Beveiligde verbinding met example.org mislukt", c},
		{refused, Blocked, "Deze server kan example.org niet bereiken (uitgaand verkeer geblokkeerd?)", c},
		{"https://akkoord-test.invalid/", DNS, "Kan example.org niet vinden (DNS)", &http.Client{Transport: &http.Transport{
			DialContext: (&net.Dialer{Resolver: &net.Resolver{PreferGo: true, Dial: func(context.Context, string, string) (net.Conn, error) {
				return nil, errors.New("no resolver")
			}}}).DialContext}}},
	} {
		r := Probe(ctx, tc.client, h, tc.base)
		if r.Cause != tc.cause || !strings.Contains(r.Text, tc.text) || r.Host.Host != "example.org" {
			t.Errorf("%s: %+v", tc.base, r)
		}
	}
	if len(seen) != 1 || seen[0].Method != "HEAD" || seen[0].URL.RawQuery != "" || seen[0].URL.Path != "/" ||
		seen[0].ContentLength > 0 || len(seen[0].Cookies()) > 0 || !strings.HasPrefix(seen[0].UserAgent(), "Akkoord/") {
		t.Fatalf("probe request: %+v", seen)
	}
}

func TestProbeAllAndHosts(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	got := ProbeAll(t.Context(), Client(time.Second), Hosts, func(string) string { return srv.URL + "/" })
	if len(got) != len(Hosts) {
		t.Fatal(len(got))
	}
	groups := map[string]int{}
	for i, r := range got {
		if r.Host != Hosts[i] || r.Cause != OK {
			t.Fatalf("%+v", r)
		}
		groups[r.Group]++
	}
	if groups["catalogue"] == 0 || groups["lookup"] == 0 || groups["push"] == 0 {
		t.Fatal(groups)
	}
	if Network(OK) || Network(HTTP) || !Network(DNS) || !Network(Blocked) || !Network(TLS) {
		t.Fatal("network causes")
	}
}

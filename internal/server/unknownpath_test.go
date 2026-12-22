package server

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

func fetchAccept(t *testing.T, method, url, accept string) (int, string, string) {
	t.Helper()
	rq, err := http.NewRequest(method, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	if accept != "" {
		rq.Header.Set("Accept", accept)
	}
	r, err := http.DefaultClient.Do(rq)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	return r.StatusCode, r.Header.Get("Content-Type"), string(b)
}

// A mistyped address outside a band opens the app, which shows its own
// not-found page with a way back (UX §4an), and still answers 404. An
// unknown API path stays a JSON 404 and a missing static file stays plain.
func TestUnknownPathGetsAppShell(t *testing.T) {
	ts, _ := setup(t)
	const browser = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
	for _, p := range []string{"/bestaat-niet", "/liedjes/12/extra/deel", "/ik/onbekend"} {
		code, ct, body := fetchAccept(t, "GET", ts.URL+p, browser)
		if code != http.StatusNotFound || !strings.HasPrefix(ct, "text/html") || !strings.Contains(body, `id="vGone"`) {
			t.Fatalf("%s: %d %q shell=%v", p, code, ct, strings.Contains(body, `id="vGone"`))
		}
	}
	// A known page is unchanged.
	if code, _, body := fetchAccept(t, "GET", ts.URL+"/vandaag", browser); code != 200 || !strings.Contains(body, `id="vGone"`) {
		t.Fatalf("/vandaag: %d", code)
	}
	code, ct, body := fetchAccept(t, "GET", ts.URL+"/api/bestaat-niet", browser)
	if code != http.StatusNotFound || strings.Contains(body, `id="vGone"`) {
		t.Fatalf("/api/bestaat-niet: %d %q %.80s", code, ct, body)
	}
	for _, p := range []string{"/bestaat-niet.js", "/bestaat-niet"} {
		code, _, body = fetchAccept(t, "GET", ts.URL+p, "*/*")
		if code != http.StatusNotFound || strings.Contains(body, `id="vGone"`) {
			t.Fatalf("%s as a static fetch: %d shell=%v", p, code, strings.Contains(body, `id="vGone"`))
		}
	}
	code, _, body = fetchAccept(t, "GET", ts.URL+"/assets/bestaat-niet.js", browser)
	if code != http.StatusNotFound || strings.Contains(body, `id="vGone"`) {
		t.Fatalf("/assets/bestaat-niet.js: %d", code)
	}
	// Only GET and HEAD: a POST to an unknown path is not a page.
	if code, _, body = fetchAccept(t, "POST", ts.URL+"/bestaat-niet", browser); code == 200 || strings.Contains(body, `id="vGone"`) {
		t.Fatalf("POST /bestaat-niet: %d", code)
	}
}

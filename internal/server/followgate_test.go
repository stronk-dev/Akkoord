package server

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"
)

// M50 (A2 ROB-2, the leader's "anubis of iets in die richting?"): the follow
// form's POST answers a gate page first, the one public page with a script
// (allowed by its hash only), which solves a proof of work bound to that
// band and address and posts it again; a solved challenge counts once.
// Without script, Versturen works after a short wait and its mail goes
// through the small public budget. The public pages keep no script.
func TestFollowGate(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(anna))
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, anna.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "bio": true}}, &page), 200)
	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "fans": true}, nil), 200)
	path := "/p/" + page.Public.Slug + "/volgen"
	follows := func() (n int) {
		e.st.DB.QueryRow(`SELECT count(*) FROM mail_follows WHERE workspace_id = ?`, ws).Scan(&n)
		return n
	}

	// The band page itself stays without script.
	_, body, h := pubGet(t, e.ts.URL+"/p/"+page.Public.Slug, nil)
	if strings.Contains(body, "<script") || strings.Contains(h.Get("Content-Security-Policy"), "script-src") {
		t.Fatal("the public band page carries a script")
	}

	// The first POST: the gate, nothing stored, nothing sent.
	n := len(e.box.all())
	code, _, gate := followSend(t, e.ts.URL, path, "fan@example.org", nil)
	if code != 200 || !strings.Contains(gate, `id="gateForm"`) || !strings.Contains(gate, `id="gateSlow"`) || follows() != 0 {
		t.Fatalf("gate = %d, follows %d:\n%s", code, follows(), gate)
	}
	// Its script runs only by its hash.
	csp := e.srvHeader(t, path)
	script := regexp.MustCompile(`(?s)<script>(.*)</script>`).FindStringSubmatch(gate)
	sum := sha256.Sum256([]byte(script[1]))
	if !strings.Contains(csp, "script-src 'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'") || strings.Contains(csp, "unsafe-inline'; script") || !strings.Contains(csp, "default-src 'none'") {
		t.Fatalf("gate CSP: %s", csp)
	}

	ch, bits := gateChallenge(t, gate)
	nonce := solveWork(ch, bits)
	// Too early (the minimum age), a wrong nonce, another address: the gate again.
	if code, _, p := followSend(t, e.ts.URL, path, "fan@example.org", url.Values{"challenge": {ch}, "nonce": {nonce}}); code != 200 || !strings.Contains(p, "gateForm") {
		t.Fatalf("a challenge solved before its minimum age passed: %d", code)
	}
	e.srv.st.Now = func() time.Time { return time.Now().Add(10 * time.Second) }
	t.Cleanup(func() { e.srv.st.Now = nil })
	if code, _, _ := followSend(t, e.ts.URL, path, "fan@example.org", url.Values{"challenge": {ch}, "nonce": {"x" + nonce}}); code != 200 {
		t.Fatalf("a wrong nonce passed: %d", code)
	}
	if code, _, _ := followSend(t, e.ts.URL, path, "ander@example.org", url.Values{"challenge": {ch}, "nonce": {nonce}}); code != 200 || follows() != 0 {
		t.Fatalf("a challenge for another address passed: %d", code)
	}
	// Solved: the follow goes, once.
	code, loc, _ := followSend(t, e.ts.URL, path, "fan@example.org", url.Values{"challenge": {ch}, "nonce": {nonce}})
	if code != 303 || !strings.Contains(loc, "verstuurd") || follows() != 1 {
		t.Fatalf("solved = %d %q, follows %d", code, loc, follows())
	}
	e.box.wait(t, n+1)
	var kind string
	e.st.DB.QueryRow(`SELECT kind FROM mail_sent WHERE kind LIKE 'follow%' ORDER BY id DESC LIMIT 1`).Scan(&kind)
	if kind != "follow_confirm" {
		t.Fatalf("a solved gate's mail kind = %q", kind)
	}
	if code, _, _ := followSend(t, e.ts.URL, path, "tweede@example.org", url.Values{"challenge": {ch}, "nonce": {nonce}}); code != 200 || follows() != 1 {
		t.Fatalf("a solved challenge counted twice: %d", code)
	}

	// Without script: Versturen, too early first, then after the wait.
	e.srv.st.Now = nil
	_, _, gate = followSend(t, e.ts.URL, path, "zonder@example.org", nil)
	ch, _ = gateChallenge(t, gate)
	code, _, p := followSend(t, e.ts.URL, path, "zonder@example.org", url.Values{"challenge": {ch}, "slow": {"1"}})
	if code != 200 || !strings.Contains(p, `id="gateWait"`) || !strings.Contains(p, ch) {
		t.Fatalf("Versturen before the wait: %d\n%s", code, p)
	}
	e.srv.st.Now = func() time.Time { return time.Now().Add(10 * time.Second) }
	code, loc, _ = followSend(t, e.ts.URL, path, "zonder@example.org", url.Values{"challenge": {ch}, "slow": {"1"}})
	if code != 303 || !strings.Contains(loc, "verstuurd") || follows() != 2 {
		t.Fatalf("Versturen after the wait = %d %q", code, loc)
	}
	e.box.wait(t, n+2)
	e.st.DB.QueryRow(`SELECT kind FROM mail_sent WHERE kind LIKE 'follow%' ORDER BY id DESC LIMIT 1`).Scan(&kind)
	if kind != "follow_slow" {
		t.Fatalf("the no-script mail kind = %q", kind)
	}
}

// srvHeader: the gate's CSP header of a fresh first POST.
func (e *mailEnvT) srvHeader(t *testing.T, path string) string {
	t.Helper()
	req, _ := newFormRequest(e.ts.URL+path, url.Values{"address": {"kop@example.org"}})
	res, err := e.ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.Header.Get("Content-Security-Policy")
}

func newFormRequest(u string, v url.Values) (*http.Request, error) {
	req, err := http.NewRequest("POST", u, strings.NewReader(v.Encode()))
	if err == nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Sec-Fetch-Site", "same-origin")
	}
	return req, err
}

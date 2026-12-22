package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Basis in Server inrichten: the server says what this request showed about
// the address, HTTPS and the proxy; the browser's upload and stream test is
// kept with its time; only admins may ask.
func TestAdminBasics(t *testing.T) {
	t.Setenv("AKKOORD_TRUSTED_PROXY", "127.0.0.1")
	ts, st := setupWith(t, WithPublicURL("https://akkoord.example/"))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)

	type view struct {
		PublicURL, Host, Proto, Peer, TrustedProxy string `json:",omitempty"`
		Secure, Forwarded, RealIP, Trusted         bool
		Chunk                                      int
		Last                                       *store.BasicsCheck
	}
	get := func(hdr map[string]string) view {
		t.Helper()
		code, body, _ := a.raw("GET", "/api/admin/basics", nil, hdr)
		want(t, code, 200)
		var raw map[string]any
		json.Unmarshal(body, &raw)
		var v view
		v.PublicURL, _ = raw["public_url"].(string)
		v.Host, _ = raw["host"].(string)
		v.Proto, _ = raw["proto"].(string)
		v.Peer, _ = raw["peer"].(string)
		v.TrustedProxy, _ = raw["trusted_proxy"].(string)
		v.Secure, _ = raw["secure"].(bool)
		v.Forwarded, _ = raw["forwarded"].(bool)
		v.RealIP, _ = raw["real_ip"].(bool)
		v.Trusted, _ = raw["trusted"].(bool)
		if n, ok := raw["chunk"].(float64); ok {
			v.Chunk = int(n)
		}
		if l, ok := raw["last"]; ok && l != nil {
			lb, _ := json.Marshal(l)
			v.Last = &store.BasicsCheck{}
			json.Unmarshal(lb, v.Last)
		}
		return v
	}

	// Straight to the port: no proxy headers, plain HTTP.
	direct := get(nil)
	if direct.PublicURL != "https://akkoord.example" || direct.Secure || direct.Forwarded || direct.RealIP || direct.Peer != "127.0.0.1" ||
		direct.TrustedProxy != "127.0.0.1" || !direct.Trusted || direct.Chunk != basicsChunk || direct.Last != nil {
		t.Fatalf("direct = %+v", direct)
	}
	// Through a proxy that sends the scheme and the visitor's address.
	proxied := get(map[string]string{"X-Forwarded-Proto": "https", "X-Real-IP": "203.0.113.7"})
	if !proxied.Secure || !proxied.Forwarded || !proxied.RealIP || proxied.Proto != "https" {
		t.Fatalf("proxied = %+v", proxied)
	}
	// A tunnel that sends only the scheme: no X-Real-IP, so one shared rate limit.
	tunnel := get(map[string]string{"X-Forwarded-Proto": "https", "X-Forwarded-For": "203.0.113.7"})
	if !tunnel.Secure || !tunnel.Forwarded || tunnel.RealIP {
		t.Fatalf("tunnel = %+v", tunnel)
	}

	// The stream: the first event arrives a gap before the second.
	basicsGap = 300 * time.Millisecond
	t.Cleanup(func() { basicsGap = 1500 * time.Millisecond })
	req, _ := http.NewRequest("GET", ts.URL+"/api/admin/basics/stream", nil)
	res, err := a.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.Header.Get("Content-Type") != "text/event-stream" || res.Header.Get("X-Accel-Buffering") != "no" {
		t.Fatalf("stream headers = %v", res.Header)
	}
	sc := bufio.NewScanner(res.Body)
	var at []time.Time
	for sc.Scan() {
		if strings.HasPrefix(sc.Text(), "event: ") {
			at = append(at, time.Now())
		}
	}
	res.Body.Close()
	if len(at) != 2 || at[1].Sub(at[0]) < 250*time.Millisecond {
		t.Fatalf("stream events at %v", at)
	}

	// The upload test: a whole chunk proves it; an empty retry after a
	// refused chunk keeps the proxy's status.
	code, body, _ := a.raw("POST", "/api/admin/basics/check?stream=1", bytes.Repeat([]byte{0}, basicsChunk), nil)
	want(t, code, 200)
	var c store.BasicsCheck
	json.Unmarshal(body, &c)
	if !c.Upload || !c.Stream || c.Status != 0 || c.At == 0 {
		t.Fatalf("check = %+v", c)
	}
	if l := get(nil).Last; l == nil || *l != c {
		t.Fatalf("last = %+v, want %+v", l, c)
	}
	code, body, _ = a.raw("POST", "/api/admin/basics/check?stream=0&status=413", nil, nil)
	want(t, code, 200)
	json.Unmarshal(body, &c)
	if c.Upload || c.Stream || c.Status != 413 {
		t.Fatalf("refused check = %+v", c)
	}
	// Not for members, and a change needs the CSRF header.
	for _, p := range []string{"/api/admin/basics", "/api/admin/basics/stream"} {
		want(t, b.do("GET", p, nil, nil), 404)
	}
	want(t, b.do("POST", "/api/admin/basics/check", nil, nil), 404)
	req, _ = http.NewRequest("POST", ts.URL+"/api/admin/basics/check", nil)
	res, _ = a.c.Do(req)
	res.Body.Close()
	if res.StatusCode < 400 {
		t.Fatalf("check without X-Akkoord = %d", res.StatusCode)
	}
}

// The overview says which infrastructure beyond one box is set up, so Beheer
// can keep the Machines tab and the Video card out of sight until then.
func TestAdminOverviewAdvanced(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	var ov struct{ Advanced map[string]bool }
	want(t, a.do("GET", "/api/admin", nil, &ov), 200)
	if ov.Advanced == nil || ov.Advanced["machines"] || ov.Advanced["video"] {
		t.Fatalf("one box: advanced = %v", ov.Advanced)
	}
	if _, err := st.DB.Exec(`INSERT INTO machines(id,name,created_at,offers_json) VALUES('kelder','Kelder',unixepoch(),'{}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE fw_connector SET endpoint='https://fw.example/graphql' WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("GET", "/api/admin", nil, &ov), 200)
	if !ov.Advanced["machines"] || !ov.Advanced["video"] {
		t.Fatalf("with a machine and a connection: advanced = %v", ov.Advanced)
	}
}

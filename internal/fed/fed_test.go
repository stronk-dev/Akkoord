package fed

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/x509"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
)

// ---------- RFC vectors ----------

// RFC 9421 Appendix B.1.4 (test-key-ed25519) and B.2.6 (signing a request
// using ed25519). Ed25519 is deterministic, so our signature base must give
// the RFC's exact signature.
const rfcEd25519Private = `-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF
-----END PRIVATE KEY-----`

const rfcEd25519Public = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=
-----END PUBLIC KEY-----`

func rfcKeys(t *testing.T) (ed25519.PrivateKey, ed25519.PublicKey) {
	t.Helper()
	b, _ := pem.Decode([]byte(rfcEd25519Private))
	k, err := x509.ParsePKCS8PrivateKey(b.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	p, _ := pem.Decode([]byte(rfcEd25519Public))
	pub, err := x509.ParsePKIXPublicKey(p.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	return k.(ed25519.PrivateKey), pub.(ed25519.PublicKey)
}

func rfcRequest() *http.Request {
	req, _ := http.NewRequest("POST", "https://example.com/foo?param=Value&Pet=dog", strings.NewReader(`{"hello": "world"}`))
	req.Header.Set("Host", "example.com")
	req.Header.Set("Date", "Tue, 20 Apr 2021 02:07:55 GMT")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Content-Digest", "sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:")
	req.Header.Set("Content-Length", "18")
	return req
}

func TestRFC9421Ed25519Vector(t *testing.T) {
	priv, pub := rfcKeys(t)
	if !bytes.Equal(priv.Public().(ed25519.PublicKey), pub) {
		t.Fatal("RFC key pair mismatch")
	}
	in, err := parseInner(`("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"`)
	if err != nil {
		t.Fatal(err)
	}
	base, err := clientMsg(rfcRequest()).base(in)
	if err != nil {
		t.Fatal(err)
	}
	wantBase := `"date": Tue, 20 Apr 2021 02:07:55 GMT
"@method": POST
"@path": /foo
"@authority": example.com
"content-type": application/json
"content-length": 18
"@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"`
	if string(base) != wantBase {
		t.Fatalf("signature base:\n%s\nwant:\n%s", base, wantBase)
	}
	const wantSig = "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw=="
	if got := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, base)); got != wantSig {
		t.Fatalf("signature %s, want %s", got, wantSig)
	}
	sigs, err := parseSignatures([]string{"sig-b26=:" + wantSig + ":"})
	if err != nil || !ed25519.Verify(pub, base, sigs["sig-b26"]) {
		t.Fatal("RFC signature does not verify")
	}
	// The serialization round-trips.
	if in.serialize() != `("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"` {
		t.Fatal(in.serialize())
	}
}

// RFC 9530 Appendix D example body: {"hello": "world"}.
func TestContentDigestRFC9530(t *testing.T) {
	body := []byte(`{"hello": "world"}`)
	const want = "sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:"
	if got := ContentDigest(body); got != want {
		t.Fatalf("digest %s, want %s", got, want)
	}
	if err := CheckDigest("sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:, "+want, body); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:", ContentDigest([]byte("x")), "sha-256=abc"} {
		if CheckDigest(bad, body) == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}

// ---------- our keys and signatures ----------

func openDB(t *testing.T) *sql.DB {
	t.Helper()
	conn, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

type clock struct{ off atomic.Int64 }

func (c *clock) now() time.Time      { return time.Now().Add(time.Duration(c.off.Load())) }
func (c *clock) add(d time.Duration) { c.off.Add(int64(d)) }
func staticKeys(pub map[string]ed25519.PublicKey) KeyLookup {
	return func(_ context.Context, host, id string) (ed25519.PublicKey, error) {
		if k, ok := pub[host+"#"+id]; ok {
			return k, nil
		}
		return nil, errors.New("unknown key")
	}
}

// echo verifies with v and answers 200 "host keyid" or 401 err.
func echo(v *Verifier) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, id, err := v.Verify(r)
		if err != nil {
			http.Error(w, err.Error(), 401)
			return
		}
		b, _ := io.ReadAll(r.Body)
		w.Write([]byte(host + " " + id + " " + string(b)))
	})
}

func TestKeysGenerateOnceAndRotate(t *testing.T) {
	ctx := context.Background()
	c := &clock{}
	k := &Keys{DB: openDB(t), Now: c.now}
	a, err := k.Current(ctx)
	if err != nil {
		t.Fatal(err)
	}
	b, err := k.Current(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if a.ID != b.ID || a.ID != KeyID(a.Public) || len(a.ID) != 16 {
		t.Fatalf("key not stable: %s %s", a.ID, b.ID)
	}
	c.add(time.Hour)
	n, err := k.Rotate(ctx)
	if err != nil {
		t.Fatal(err)
	}
	cur, err := k.Current(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if cur.ID != n.ID || n.ID == a.ID {
		t.Fatal("rotate did not switch the current key")
	}
	s, err := VerifySuccession(a.Public, n.Succession, n.SuccessionSig)
	if err != nil || s.Old != a.ID || s.New != n.ID {
		t.Fatalf("succession: %v %+v", err, s)
	}
	if _, err := VerifySuccession(n.Public, n.Succession, n.SuccessionSig); err == nil {
		t.Fatal("succession verified with the wrong key")
	}
	if _, err := VerifySuccession(a.Public, strings.Replace(n.Succession, n.ID, a.ID, 1), n.SuccessionSig); err == nil {
		t.Fatal("tampered succession verified")
	}
	pub, _ := k.Published(ctx)
	if len(pub) != 2 || pub[0].Private != nil || pub[1].Private != nil || pub[0].ID != n.ID || pub[1].ID != a.ID || pub[1].Retired.IsZero() {
		t.Fatalf("published: %+v", pub)
	}
	c.add(KeyGrace + time.Hour)
	if pub, _ = k.Published(ctx); len(pub) != 1 || pub[0].ID != n.ID {
		t.Fatalf("old key still published after the grace: %d", len(pub))
	}
}

func TestSignVerify(t *testing.T) {
	ctx := context.Background()
	c := &clock{}
	k := &Keys{DB: openDB(t), Now: c.now}
	key, err := k.Current(ctx)
	if err != nil {
		t.Fatal(err)
	}
	key.Host = "a.example"
	v := &Verifier{Keys: staticKeys(map[string]ed25519.PublicKey{"a.example#" + key.ID: key.Public}), Now: c.now}
	ts := httptest.NewServer(echo(v))
	defer ts.Close()
	do := func(req *http.Request) (int, string) {
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	signed := func(method, path, body string) *http.Request {
		req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader(body))
		if err := signAt(req, key, c.now()); err != nil {
			t.Fatal(err)
		}
		return req
	}

	// Round trip, GET and POST.
	if code, out := do(signed("GET", "/x?y=1", "")); code != 200 || out != "a.example "+key.ID+" " {
		t.Fatalf("GET: %d %s", code, out)
	}
	req := signed("POST", "/inbox", `{"t":"hi"}`)
	if !strings.Contains(req.Header.Get("Signature-Input"), `tag="akkoord-v1"`) || !strings.HasPrefix(req.Header.Get("Content-Digest"), "sha-256=:") {
		t.Fatal(req.Header)
	}
	replay := req.Clone(context.Background())
	replay.Body = io.NopCloser(strings.NewReader(`{"t":"hi"}`))
	if code, out := do(req); code != 200 || !strings.HasSuffix(out, `{"t":"hi"}`) {
		t.Fatalf("POST: %d %s", code, out)
	}
	// Replay of the same nonce.
	if code, out := do(replay); code != 401 || !strings.Contains(out, "nonce") {
		t.Fatalf("replay: %d %s", code, out)
	}

	// Tampering: body, method, path, host, date, signature, tag, no signature.
	tamper := map[string]func(*http.Request){
		"body": func(r *http.Request) { r.Body = io.NopCloser(strings.NewReader(`{"t":"ho"}`)); r.ContentLength = 10 },
		"digest+body": func(r *http.Request) {
			r.Body = io.NopCloser(strings.NewReader(`{"t":"ho"}`))
			r.ContentLength = 10
			r.Header.Set("Content-Digest", ContentDigest([]byte(`{"t":"ho"}`)))
		},
		"method":              func(r *http.Request) { r.Method = "PUT" },
		"duplicate-input":     func(r *http.Request) { r.Header.Add("Signature-Input", r.Header.Get("Signature-Input")) },
		"duplicate-signature": func(r *http.Request) { r.Header.Add("Signature", r.Header.Get("Signature")) },
		"path":                func(r *http.Request) { r.URL.Path = "/other" },
		"empty-query":         func(r *http.Request) { r.URL.ForceQuery = true },
		"query":               func(r *http.Request) { r.URL.RawQuery = "admin=1" },
		"host":                func(r *http.Request) { r.Host = "evil.example" },
		"date":                func(r *http.Request) { r.Header.Set("Date", c.now().Add(time.Minute).UTC().Format(http.TimeFormat)) },
		"signature": func(r *http.Request) {
			r.Header.Set("Signature", SigLabel+"=:"+base64.StdEncoding.EncodeToString(make([]byte, 64))+":")
		},
		"tag": func(r *http.Request) {
			r.Header.Set("Signature-Input", strings.Replace(r.Header.Get("Signature-Input"), "akkoord-v1", "other", 1))
		},
		"keyid": func(r *http.Request) {
			r.Header.Set("Signature-Input", strings.Replace(r.Header.Get("Signature-Input"), "a.example#", "b.example#", 1))
		},
		"uncovered": func(r *http.Request) {
			r.Header.Set("Signature-Input", strings.Replace(r.Header.Get("Signature-Input"), ` "content-digest"`, "", 1))
		},
		"unsigned": func(r *http.Request) { r.Header.Del("Signature"); r.Header.Del("Signature-Input") },
	}
	for name, f := range tamper {
		r := signed("POST", "/inbox", `{"t":"hi"}`)
		f(r)
		if code, out := do(r); code != 401 {
			t.Errorf("tampered %s: %d %s", name, code, out)
		}
	}

	// Clock skew: signed 6 minutes ago, or 6 minutes ahead.
	for _, d := range []time.Duration{-6 * time.Minute, 6 * time.Minute} {
		r, _ := http.NewRequest("GET", ts.URL+"/x", nil)
		if err := signAt(r, key, c.now().Add(d)); err != nil {
			t.Fatal(err)
		}
		if code, out := do(r); code != 401 || !strings.Contains(out, "time window") {
			t.Errorf("skew %v: %d %s", d, code, out)
		}
	}
	// Within the window: 4 minutes off is fine.
	r, _ := http.NewRequest("GET", ts.URL+"/x", nil)
	signAt(r, key, c.now().Add(-4*time.Minute))
	if code, out := do(r); code != 200 {
		t.Errorf("4 min skew: %d %s", code, out)
	}
}

// Key rotation over well-known: a request signed with the retired key
// verifies during the grace and fails after; the new key verifies.
func TestRotationOverWellKnown(t *testing.T) {
	ctx := context.Background()
	c := &clock{}
	conn := openDB(t)

	a := &Node{Keys: &Keys{DB: conn, Now: c.now}}
	wk := httptest.NewServer(http.HandlerFunc(a.ServeWellKnown))
	defer wk.Close()
	a.Origin = wk.URL
	host := HostOf(wk.URL)
	old, err := a.Signer(ctx)
	if err != nil {
		t.Fatal(err)
	}

	// The receiver resolves keys from the sender's document (fetched here
	// only from a fixed loopback endpoint to exercise Document.Key).
	lookup := func(ctx context.Context, h, id string) (ed25519.PublicKey, error) {
		res, err := http.Get(wk.URL + WellKnownPath)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		var d Document
		json.NewDecoder(res.Body).Decode(&d)
		return d.Key(id, c.now())
	}
	v := &Verifier{Keys: lookup, Now: c.now}
	ts := httptest.NewServer(echo(v))
	defer ts.Close()
	send := func(key *ServerKey) int {
		req, _ := http.NewRequest("GET", ts.URL+"/x", nil)
		signAt(req, key, c.now())
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if send(old) != 200 {
		t.Fatal("old key before rotation")
	}
	if _, err := a.Keys.Rotate(ctx); err != nil {
		t.Fatal(err)
	}
	nk, err := a.Signer(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if nk.Host != host || send(nk) != 200 || send(old) != 200 {
		t.Fatal("after rotation: new and (within grace) old key must verify")
	}
	c.add(KeyGrace + time.Hour)
	if send(old) != 401 || send(nk) != 200 {
		t.Fatal("after the grace: only the new key")
	}
}

func TestWellKnownOff(t *testing.T) {

	n := &Node{Keys: &Keys{DB: openDB(t)}, Operator: func(context.Context) Operator { return Operator{Name: "Marco", Contact: "beheer@example.org"} }}
	if _, err := n.Keys.Current(t.Context()); err != nil {
		t.Fatal(err)
	}
	get := func() (Document, map[string]any) {
		rec := httptest.NewRecorder()
		n.ServeWellKnown(rec, httptest.NewRequest("GET", WellKnownPath, nil))
		var d Document
		var raw map[string]any
		json.Unmarshal(rec.Body.Bytes(), &d)
		json.Unmarshal(rec.Body.Bytes(), &raw)
		return d, raw
	}
	d, raw := get()
	if d.Software != "akkoord" || d.Federation != "off" || d.Register || len(d.Keys) != 1 || d.Operator.Name != "Marco" ||
		d.Protocols[0] != "akkoord-fed/0" || raw["protocol_version"] == nil || raw["min_peer_protocol"] == nil || raw["version"] == nil {
		t.Fatalf("well-known: %s", mustJSON(raw))
	}
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func FuzzParseInputs(f *testing.F) {
	f.Add(`akkoord=("@method" "@target-uri");created=1;keyid="a#b";tag="akkoord-v1"`)
	f.Add(`sig1=("a\"b");x=-3, sig2=()`)
	f.Fuzz(func(t *testing.T, s string) {
		ins, err := parseInputs([]string{s})
		if err != nil {
			return
		}
		for _, in := range ins {
			again, err := parseInner(in.serialize())
			if err != nil || again.serialize() != in.serialize() {
				t.Fatalf("round trip %q: %v", s, err)
			}
		}
	})
}

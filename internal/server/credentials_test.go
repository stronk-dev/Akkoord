package server

import (
	"context"
	"encoding/base64"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"net/http/httptest"
	"net/url"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/webauthn"
)

const testOrigin = "https://akkoord.test"

func setupWith(t *testing.T, opts ...Option) (*httptest.Server, *store.Store) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn, opts...)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.(Handler).Close() })
	return ts, &store.Store{DB: conn}
}

var enc = base64.RawURLEncoding

type regOpts struct {
	Challenge string              `json:"challenge"`
	RP        struct{ ID string } `json:"rp"`
	User      struct{ ID string } `json:"user"`
}

// addPasskey registers fake f on c's account; returns the status.
func addPasskey(t *testing.T, c *client, f *webauthn.Fake, name string, mutate func(ch []byte) ([]byte, []byte)) int {
	t.Helper()
	var o regOpts
	if code := c.do("POST", "/api/passkeys/options", nil, &o); code != 200 {
		return code
	}
	ch, _ := enc.DecodeString(o.Challenge)
	var cd, att []byte
	if mutate != nil {
		cd, att = mutate(ch)
	} else {
		cd, att = f.Create(ch, "", "")
	}
	return c.do("POST", "/api/passkeys", map[string]string{"name": name, "clientDataJSON": enc.EncodeToString(cd), "attestationObject": enc.EncodeToString(att)}, nil)
}

func assertion(f *webauthn.Fake, ch []byte, handle []byte, origin string) map[string]string {
	a := f.Get(ch, origin, "")
	return map[string]string{"id": enc.EncodeToString(f.ID), "clientDataJSON": enc.EncodeToString(a.ClientDataJSON),
		"authenticatorData": enc.EncodeToString(a.AuthenticatorData), "signature": enc.EncodeToString(a.Signature), "userHandle": enc.EncodeToString(handle)}
}

func loginChallenge(t *testing.T, c *client) []byte {
	t.Helper()
	var o struct{ Challenge, RpId string }
	want(t, c.do("POST", "/api/passkey/options", nil, &o), 200)
	if o.RpId != "akkoord.test" {
		t.Fatalf("rp id %q", o.RpId)
	}
	ch, _ := enc.DecodeString(o.Challenge)
	return ch
}

func stale(t *testing.T, st *store.Store) {
	t.Helper()
	if _, err := st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch() - 3600`); err != nil {
		t.Fatal(err)
	}
}

func alertKinds(t *testing.T, c *client) []string {
	t.Helper()
	var as []store.Alert
	want(t, c.do("GET", "/api/account/alerts", nil, &as), 200)
	var out []string
	for _, a := range as {
		if !a.Mine {
			out = append(out, a.Kind)
		}
	}
	return out
}

func TestPasskeys(t *testing.T) {
	ts, st := setupWith(t, WithPublicURL(testOrigin+"/"))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	var link struct{ Token string }
	want(t, a.do("POST", "/api/devices", nil, &link), 200)
	other := newClient(t, ts.URL) // Anna's second device
	deviceJoin(t, other, link.Token)
	f := webauthn.NewFake("akkoord.test", testOrigin, webauthn.AlgES256)

	// Bad origin, wrong relying party, a replayed registration challenge: refused.
	want(t, addPasskey(t, a, f, "x", func(ch []byte) ([]byte, []byte) { return f.Create(ch, "https://evil.test", "") }), 400)
	want(t, addPasskey(t, a, f, "x", func(ch []byte) ([]byte, []byte) { return f.Create(ch, "", "evil.test") }), 400)
	var used []byte
	want(t, addPasskey(t, a, f, "Telefoon", func(ch []byte) ([]byte, []byte) { used = ch; return f.Create(ch, "", "") }), 200)
	cd, att := f.Create(used, "", "")
	want(t, a.do("POST", "/api/passkeys", map[string]string{"clientDataJSON": enc.EncodeToString(cd), "attestationObject": enc.EncodeToString(att)}, nil), 400)
	// The same authenticator twice: refused (exclude list ignored by a bad client).
	want(t, addPasskey(t, a, f, "dubbel", nil), 409)
	var acc store.Account
	want(t, a.do("GET", "/api/account", nil, &acc), 200)
	if len(acc.Passkeys) != 1 || acc.Passkeys[0].Name != "Telefoon" || acc.First {
		t.Fatalf("account %+v", acc)
	}
	// Anna's other device hears about it; the device that did it does not warn itself.
	if k := alertKinds(t, other); len(k) != 1 || k[0] != "passkey_added" {
		t.Fatalf("other device alerts %v", k)
	}
	if k := alertKinds(t, a); len(k) != 0 {
		t.Fatalf("own alerts %v", k)
	}

	var handle []byte
	st.DB.QueryRow(`SELECT webauthn_handle FROM accounts`).Scan(&handle)
	// Sign in on a new device with the passkey: the same account, all bands.
	n := newClient(t, ts.URL)
	ch := loginChallenge(t, n)
	good := assertion(f, ch, handle, "")
	var me store.Member
	want(t, n.do("POST", "/api/passkey/login", good, &me), 200)
	if me.ID != meID(a) {
		t.Fatalf("signed in as %d", me.ID)
	}
	// Replayed challenge (the same assertion again): refused.
	want(t, newClient(t, ts.URL).do("POST", "/api/passkey/login", good, nil), 401)
	// Bad origin and an old counter: refused.
	ch = loginChallenge(t, n)
	want(t, newClient(t, ts.URL).do("POST", "/api/passkey/login", assertion(f, ch, handle, "https://evil.test"), nil), 401)
	ch = loginChallenge(t, n)
	f.Count = 0 // a clone that says 1 while we saw 2
	want(t, newClient(t, ts.URL).do("POST", "/api/passkey/login", assertion(f, ch, handle, ""), nil), 401)
	f.Count = 10
	ch = loginChallenge(t, n)
	want(t, newClient(t, ts.URL).do("POST", "/api/passkey/login", assertion(f, ch, []byte("someone else"), ""), nil), 401)

	// Removing it needs a fresh session (or a passkey re-auth).
	var id int64
	st.DB.QueryRow(`SELECT id FROM passkeys`).Scan(&id)
	stale(t, st)
	var reauth struct{ Reauth bool }
	want(t, other.do("DELETE", "/api/passkeys/"+itoa(id), nil, &reauth), 403)
	if !reauth.Reauth {
		t.Fatal("expected a re-auth hint")
	}
	var ro struct {
		Challenge        string
		AllowCredentials []struct{ ID string }
	}
	want(t, other.do("POST", "/api/account/reauth/options", nil, &ro), 200)
	if len(ro.AllowCredentials) != 1 {
		t.Fatal("allow list")
	}
	rch, _ := enc.DecodeString(ro.Challenge)
	// A re-auth challenge cannot be used by another session.
	want(t, a.do("POST", "/api/account/reauth/passkey", assertion(f, rch, handle, ""), nil), 403)
	want(t, other.do("POST", "/api/account/reauth/options", nil, &ro), 200)
	rch, _ = enc.DecodeString(ro.Challenge)
	want(t, other.do("POST", "/api/account/reauth/passkey", assertion(f, rch, handle, ""), nil), 200)
	want(t, other.do("DELETE", "/api/passkeys/"+itoa(id), nil, nil), 200)
	if k := alertKinds(t, a); len(k) == 0 || k[0] != "passkey_removed" {
		t.Fatalf("alerts %v", k)
	}
	ch = loginChallenge(t, n)
	want(t, newClient(t, ts.URL).do("POST", "/api/passkey/login", assertion(f, ch, handle, ""), nil), 401)

	// EdDSA and RS256 authenticators work too.
	for _, alg := range []int{webauthn.AlgEdDSA, webauthn.AlgRS256} {
		g := webauthn.NewFake("akkoord.test", testOrigin, alg)
		want(t, addPasskey(t, other, g, "alg", nil), 200)
		ch = loginChallenge(t, n)
		want(t, newClient(t, ts.URL).do("POST", "/api/passkey/login", assertion(g, ch, handle, ""), nil), 200)
	}

	// Without -public-url there are no passkeys.
	ts2, st2 := setup(t)
	w2, _ := st2.CreateWorkspace(ctx, "B")
	c2 := joined(t, ts2, st2, w2, "Bo")
	want(t, c2.do("POST", "/api/passkeys/options", nil, nil), 404)
	var m struct{ Passkeys bool }
	want(t, c2.do("GET", "/api/auth/methods", nil, &m), 200)
	if m.Passkeys {
		t.Fatal("passkeys on without public url")
	}
}

func TestPasswords(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	w2, _ := st.CreateWorkspace(ctx, "Andere band")
	a := joined(t, ts, st, ws, "Anna")
	want(t, joinWith(t, a, st, w2, "Anna"), 200) // Anna is in two bands
	b := joined(t, ts, st, ws, "Bas")

	// Hashes: argon2id with stored parameters; verify; tampering fails.
	h := store.HashPassword("correct horse battery")
	if !strings.HasPrefix(h, "$argon2id$v=19$m=19456,t=2,p=1$") || !store.CheckPassword(h, "correct horse battery") || store.CheckPassword(h, "correct horse batterY") {
		t.Fatalf("hash %s", h)
	}
	if store.CheckPassword(strings.Replace(h, "t=2", "t=3", 1), "correct horse battery") {
		t.Fatal("parameters are part of the hash")
	}

	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "a", "password": "lang genoeg wachtwoord"}, nil), 400)
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "kort"}, nil), 400)
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "Anna.W", "password": "lang genoeg wachtwoord"}, nil), 200)
	// Usernames are unique on the server, whatever the case.
	var taken struct{ Taken bool }
	want(t, b.do("PUT", "/api/account/password", map[string]string{"username": "anna.w", "password": "nog een wachtwoord"}, &taken), 409)
	if !taken.Taken {
		t.Fatal("taken flag")
	}
	var hash string
	st.DB.QueryRow(`SELECT password_hash FROM accounts WHERE username_key = 'anna.w'`).Scan(&hash)
	if strings.Contains(hash, "genoeg") || !strings.HasPrefix(hash, "$argon2id$") {
		t.Fatal("stored in the clear")
	}

	// Sign in (any case), all bands; the wrong password is a 401.
	n := newClient(t, ts.URL)
	want(t, n.do("POST", "/api/login", map[string]string{"username": "ANNA.w", "password": "lang genoeg wachtwoord!"}, nil), 401)
	var me map[string]any
	want(t, n.do("POST", "/api/login", map[string]string{"username": "ANNA.w", "password": "lang genoeg wachtwoord"}, &me), 200)
	if int64(me["id"].(float64)) != meID(a) || len(me["bands"].([]any)) != 2 {
		t.Fatalf("me %v", me)
	}
	// A fixed session id is never reused: signing in replaces the cookie.
	old := n.c.Jar.Cookies(urlOf(n))[0].Value
	want(t, n.do("POST", "/api/login", map[string]string{"username": "anna.w", "password": "lang genoeg wachtwoord"}, nil), 200)
	if now := n.c.Jar.Cookies(urlOf(n))[0].Value; now == old {
		t.Fatal("session token reused")
	}
	var cnt int
	st.DB.QueryRow(`SELECT count(*) FROM sessions WHERE token_hash = ?`, store.HashToken(old)).Scan(&cnt)
	if cnt != 0 {
		t.Fatal("replaced session still valid")
	}

	// Changing it needs a fresh session: the current password re-authenticates.
	stale(t, st)
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna.w", "password": "een nieuw wachtwoord"}, nil), 403)
	want(t, a.do("POST", "/api/account/reauth", map[string]string{"password": "fout fout fout"}, nil), 403)
	want(t, a.do("POST", "/api/account/reauth", map[string]string{"password": "lang genoeg wachtwoord"}, nil), 200)
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna.w", "password": "een nieuw wachtwoord"}, nil), 200)
	if k := alertKinds(t, n); len(k) == 0 || k[0] != "password_changed" {
		t.Fatalf("alerts on the other device: %v", k)
	}
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "anna.w", "password": "lang genoeg wachtwoord"}, nil), 401)
	// The re-auth itself is rate limited (exponential backoff).
	stale(t, st)
	for range 5 {
		want(t, b.do("POST", "/api/account/reauth", map[string]string{"password": "nee nee nee nee"}, nil), 403)
	}
	want(t, b.do("POST", "/api/account/reauth", map[string]string{"password": "nee nee nee nee"}, nil), 429)

	// Removing it (fresh): the username is free again.
	want(t, a.do("POST", "/api/account/reauth", map[string]string{"password": "een nieuw wachtwoord"}, nil), 200)
	want(t, a.do("DELETE", "/api/account/password", nil, nil), 200)
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "anna.w", "password": "een nieuw wachtwoord"}, nil), 401)
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)
	want(t, b.do("PUT", "/api/account/password", map[string]string{"username": "anna.w", "password": "nog een wachtwoord"}, nil), 200)

	// Recovery wipes passwords (a thief may have set one).
	p := preview(t, b)
	want(t, b.do("POST", "/api/account/activate", p, nil), 204)
	want(t, newClient(t, ts.URL).do("POST", "/api/recover", p, nil), 200)
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "anna.w", "password": "nog een wachtwoord"}, nil), 401)
}

func TestPasswordBackoff(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 200)
	n := newClient(t, ts.URL)
	// Per username: after 5 failures, even the right password waits.
	for range 5 {
		want(t, n.do("POST", "/api/login", map[string]string{"username": "anna", "password": "verkeerd verkeerd"}, nil), 401)
	}
	var tm struct{ Wait int }
	want(t, n.do("POST", "/api/login", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, &tm), 429)
	if tm.Wait < 1 {
		t.Fatal("no wait given")
	}

	// Per IP (password spraying: one guess at many names): after 10 failures.
	var b backoff
	for range freePerIP - 1 {
		b.fail("ip:x", freePerIP)
	}
	if b.wait("ip:x") != 0 {
		t.Fatal("waits too early")
	}
	b.fail("ip:x", freePerIP)
	w1 := b.wait("ip:x")
	b.fail("ip:x", freePerIP)
	w2 := b.wait("ip:x")
	if w1 <= 0 || w2 <= w1 || w2 > 2*time.Second+time.Millisecond*50 {
		t.Fatalf("backoff %v %v", w1, w2)
	}
	for range 40 {
		b.fail("ip:x", freePerIP)
	}
	if w := b.wait("ip:x"); w > backoffMax || w < backoffMax-time.Second {
		t.Fatalf("cap %v", w)
	}
	b.ok("ip:x")
	if b.wait("ip:x") != 0 {
		t.Fatal("success clears")
	}
}

func urlOf(c *client) *url.URL { u, _ := url.Parse(c.url); return u }

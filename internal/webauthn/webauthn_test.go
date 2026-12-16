package webauthn

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"testing"
)

// testdata/chrome_es256.json was recorded from Chromium's CTAP2 virtual
// authenticator (internal, resident key, user verification) on
// http://localhost: one registration and two sign-ins.
type fixture struct {
	Origin   string `json:"origin"`
	RPID     string `json:"rpId"`
	Register struct {
		ID, Challenge, ClientDataJSON, AttestationObject string
	} `json:"register"`
	Logins []struct {
		ID, ClientDataJSON, AuthenticatorData, Signature, UserHandle, Challenge string
	} `json:"logins"`
}

func mustB64(t *testing.T, s string) []byte {
	t.Helper()
	b, err := B64(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestChromeFixture(t *testing.T) {
	raw, err := os.ReadFile("testdata/chrome_es256.json")
	if err != nil {
		t.Fatal(err)
	}
	var f fixture
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	rp := RP{ID: f.RPID, Origin: f.Origin}
	cred, err := rp.Register(mustB64(t, f.Register.ClientDataJSON), mustB64(t, f.Register.AttestationObject), mustB64(t, f.Register.Challenge))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(cred.ID, mustB64(t, f.Register.ID)) || cred.Alg != AlgES256 || !cred.UV {
		t.Fatalf("credential: %+v", cred)
	}
	// Wrong challenge, origin or relying party: refused.
	if _, err := rp.Register(mustB64(t, f.Register.ClientDataJSON), mustB64(t, f.Register.AttestationObject), []byte("other")); !errors.Is(err, ErrChallenge) {
		t.Fatalf("challenge: %v", err)
	}
	if _, err := (RP{ID: f.RPID, Origin: "https://evil.example"}).Register(mustB64(t, f.Register.ClientDataJSON), mustB64(t, f.Register.AttestationObject), mustB64(t, f.Register.Challenge)); !errors.Is(err, ErrOrigin) {
		t.Fatalf("origin: %v", err)
	}
	if _, err := (RP{ID: "example.com", Origin: f.Origin}).Register(mustB64(t, f.Register.ClientDataJSON), mustB64(t, f.Register.AttestationObject), mustB64(t, f.Register.Challenge)); !errors.Is(err, ErrRPID) {
		t.Fatalf("rp id: %v", err)
	}
	for i, l := range f.Logins {
		as := Assertion{ClientDataJSON: mustB64(t, l.ClientDataJSON), AuthenticatorData: mustB64(t, l.AuthenticatorData), Signature: mustB64(t, l.Signature)}
		n, uv, err := rp.Login(as, cred, mustB64(t, l.Challenge))
		if err != nil || !uv {
			t.Fatalf("login %d: %v uv=%v", i, err, uv)
		}
		if !bytes.Equal(mustB64(t, l.UserHandle), []byte{9, 8, 7, 6, 5, 4, 3, 2}) {
			t.Fatalf("user handle %q", l.UserHandle)
		}
		// Replaying the same assertion: the counter did not move.
		old := cred
		cred.SignCount = n
		if n != 0 {
			if _, _, err := rp.Login(as, cred, mustB64(t, l.Challenge)); !errors.Is(err, ErrCounter) {
				t.Fatalf("replay %d: %v", i, err)
			}
		}
		// A tampered signature fails.
		bad := as
		bad.Signature = append([]byte(nil), as.Signature...)
		bad.Signature[len(bad.Signature)-1] ^= 1
		if _, _, err := rp.Login(bad, old, mustB64(t, l.Challenge)); err == nil {
			t.Fatalf("tampered %d accepted", i)
		}
	}
}

func TestFakeAlgorithms(t *testing.T) {
	rp := RP{ID: "akkoord.test", Origin: "https://akkoord.test"}
	for _, alg := range Algs {
		f := NewFake(rp.ID, rp.Origin, alg)
		ch := make([]byte, 32)
		rand.Read(ch)
		cd, att := f.Create(ch, "", "")
		cred, err := rp.Register(cd, att, ch)
		if err != nil {
			t.Fatalf("alg %d register: %v", alg, err)
		}
		if cred.Alg != alg || !bytes.Equal(cred.ID, f.ID) {
			t.Fatalf("alg %d: %+v", alg, cred)
		}
		rand.Read(ch)
		n, _, err := rp.Login(f.Get(ch, "", ""), cred, ch)
		if err != nil || n != 2 {
			t.Fatalf("alg %d login: %v n=%d", alg, err, n)
		}
	}
}

func TestRefusals(t *testing.T) {
	rp := RP{ID: "akkoord.test", Origin: "https://akkoord.test"}
	f := NewFake(rp.ID, rp.Origin, AlgES256)
	ch := []byte("challenge-challenge-challenge-01")
	cd, att := f.Create(ch, "", "")
	cred, err := rp.Register(cd, att, ch)
	if err != nil {
		t.Fatal(err)
	}
	cred.SignCount = 1
	cases := []struct {
		name string
		as   Assertion
		ch   []byte
		want error
	}{
		{"bad origin", f.Get(ch, "https://akkoord.test.evil", ""), ch, ErrOrigin},
		{"bad rp id", f.Get(ch, "", "evil.test"), ch, ErrRPID},
		{"other challenge", f.Get(ch, "", ""), []byte("another"), ErrChallenge},
	}
	for _, c := range cases {
		if _, _, err := rp.Login(c.as, cred, c.ch); !errors.Is(err, c.want) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	// Counter regression: the authenticator says 3, we saw 10.
	cred.SignCount = 10
	if _, _, err := rp.Login(f.Get(ch, "", ""), cred, ch); !errors.Is(err, ErrCounter) {
		t.Errorf("counter: %v", err)
	}
	// A synced passkey that always says 0 is fine while we saw 0.
	z := NewFake(rp.ID, rp.Origin, AlgES256)
	z.Fixed = true
	cd, att = z.Create(ch, "", "")
	zc, err := rp.Register(cd, att, ch)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := rp.Login(z.Get(ch, "", ""), zc, ch); err != nil {
		t.Errorf("zero counter: %v", err)
	}
	// A create response used as a get (and the other way round).
	if _, err := rp.Register(f.Get(ch, "", "").ClientDataJSON, att, ch); !errors.Is(err, ErrType) {
		t.Errorf("type: %v", err)
	}
	// Required user verification.
	nv := NewFake(rp.ID, rp.Origin, AlgES256)
	nv.NoUV = true
	cd, att = nv.Create(ch, "", "")
	if _, err := (RP{ID: rp.ID, Origin: rp.Origin, RequireUV: true}).Register(cd, att, ch); !errors.Is(err, ErrVerified) {
		t.Errorf("uv: %v", err)
	}
	if c, err := rp.Register(cd, att, ch); err != nil || c.UV {
		t.Errorf("uv preferred: %v %+v", err, c)
	}
}

func TestCBORLimits(t *testing.T) {
	for _, b := range [][]byte{
		{},
		{0x5f},                         // indefinite bytes
		{0x9f, 0xff},                   // indefinite array
		{0x5a, 0xff, 0xff, 0xff, 0xff}, // length beyond input
		{0xa2, 0x01, 0x01, 0x01, 0x02}, // duplicate key
		{0xa1, 0x40, 0x01},             // byte-string key
		{0xf8, 0x20},                   // unknown simple value
	} {
		if _, _, err := decodeCBOR(b); err == nil {
			t.Errorf("% x accepted", b)
		}
	}
	deep := bytes.Repeat([]byte{0x81}, 20)
	if _, _, err := decodeCBOR(append(deep, 0)); err == nil {
		t.Error("deep nesting accepted")
	}
	if _, _, err := ParseKey([]byte{0xa1, 0x01, 0x02}); err == nil {
		t.Error("key without alg accepted")
	}
}

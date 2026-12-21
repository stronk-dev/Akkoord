package frameworks_test

import (
	"crypto/ecdsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"strings"
	"testing"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
)

func TestContract(t *testing.T) {
	for _, s := range []string{"http://example.test/graphql", "https://u:p@example.test", "https://example.test/?token=hidden", "/graphql"} {
		if _, err := fw.New(s, "abc", nil); err == nil {
			t.Fatal("accepted unsafe endpoint")
		}
	}
	f := fwfake.New()
	api, err := fw.New(fwfake.Endpoint, "abc", f)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	facts, err := api.Facts(ctx)
	if err != nil || !facts.Verified || facts.Tier != "Free" || facts.Cap != 30 {
		t.Fatal("tenant facts", err)
	}
	if err = api.Retention(ctx, "DVR", 30); err != nil {
		t.Fatal(err)
	}
	prefix := "ak-" + fw.RandomID() + "-"
	k, err := api.Create(ctx, prefix+"key-1")
	if err != nil {
		t.Fatal(err)
	}
	keys, err := api.Keys(ctx)
	if err != nil || len(keys) != 1 || keys[0].Kid != k.Key.Kid {
		t.Fatal("key listing", err)
	}
	for _, kind := range []string{"stream", "vod", "dvr"} {
		o := fw.Object{Kind: kind, Name: prefix + kind + "-1", ID: kind}
		f.Objects[kind] = o
		if err := api.Policy(ctx, o, []string{k.Key.Kid}, "https://example.test"); err != nil {
			t.Fatal(err)
		}
		if got, err := api.Poll(ctx, &o); err != nil || got != "ready" {
			t.Fatal(kind, got, err)
		}
	}
	f.Objects["foreign"] = fw.Object{Kind: "vod", ID: "foreign", Name: "not-" + prefix + "vod-22"}
	inv, err := api.Inventory(ctx, prefix)
	if err != nil || len(inv) != 3 {
		t.Fatal("prefix inventory", err, len(inv))
	}
	for _, o := range inv {
		if err := api.Delete(ctx, o); err != nil {
			t.Fatal(err)
		}
		if err := api.Delete(ctx, o); err != fw.Missing {
			t.Fatal("missing", err)
		}
	}
	if len(f.Objects) != 1 {
		t.Fatal("deleted unrelated item")
	}
	if err := api.Revoke(ctx, k.Key.ID); err != nil || len(f.Keys) != 0 {
		t.Fatal("revoke", err)
	}
	for code, want := range map[int]error{401: fw.Auth, 403: fw.Auth, 429: fw.Rate, 503: fw.Network} {
		f.Fail = code
		if _, err := api.Facts(ctx); err != want {
			t.Fatal(code, err)
		}
	}
}

func TestPlaybackGrant(t *testing.T) {
	api, _ := fw.New(fwfake.Endpoint, "abc", fwfake.New())
	k, err := api.Create(t.Context(), "ak-fake-key-1")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	token, err := k.Mint("ak-fake-vod-1", now)
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatal("JWS")
	}
	var head struct{ Alg, Kid string }
	var claims struct {
		Aud, Sub string
		Iat, Exp int64
	}
	dec := base64.RawURLEncoding.DecodeString
	b, _ := dec(parts[0])
	json.Unmarshal(b, &head)
	b, _ = dec(parts[1])
	json.Unmarshal(b, &claims)
	if head.Alg != "ES256" || head.Kid != k.Key.Kid || claims.Aud != "ak-fake-vod-1" || claims.Exp != now.Unix()+300 || claims.Iat != now.Unix() || len(claims.Sub) != 32 {
		t.Fatal("grant scope")
	}
	raw, _ := dec(parts[2])
	p, _ := pem.Decode([]byte(k.Private))
	key, _ := x509.ParsePKCS8PrivateKey(p.Bytes)
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if len(raw) != 64 || !ecdsa.Verify(&key.(*ecdsa.PrivateKey).PublicKey, hash[:], new(big.Int).SetBytes(raw[:32]), new(big.Int).SetBytes(raw[32:])) {
		t.Fatal("ES256 signature")
	}
}

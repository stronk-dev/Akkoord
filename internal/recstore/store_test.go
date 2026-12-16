package recstore

import (
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestSigning(t *testing.T) {
	c := Config{Endpoint: "https://example.invalid", Region: "eu-test-1", Bucket: "bucket", Access: "fixture", Secret: "unit-test"}
	r, _ := http.NewRequest("GET", c.Endpoint+"/bucket/akkoord/originals/one", nil)
	sign(r, c, time.Date(2026, 12, 16, 0, 0, 0, 0, time.UTC), hash(""))
	// Independently computed from the SigV4 canonical request using hashlib.
	const want = "AWS4-HMAC-SHA256 Credential=fixture/20261216/eu-test-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=ce37b4d7e2ddda1ab4a6dbb633c80e66c906dc20b54876c567245ff373bc1fe4"
	if r.Header.Get("Authorization") != want {
		t.Fatal("incorrect signature")
	}
	for _, bad := range []string{"http://example.invalid", "https://user@example.invalid", "https://example.invalid/?extra=v", "https://example.invalid/dir"} {
		c.Endpoint = bad
		if _, err := NewS3(c); err == nil {
			t.Errorf("invalid endpoint %s accepted", bad)
		}
	}
}
func TestLocal(t *testing.T) {
	ctx := t.Context()
	var l Storage = Local(t.TempDir())
	const k = "17.mp3"
	if err := l.Put(ctx, k, strings.NewReader("abc"), 3, hash("abc")); err != nil {
		t.Fatal(err)
	}
	if err := l.Put(ctx, k, strings.NewReader("wrong"), 30, ""); err == nil {
		t.Fatal("truncated overwrite")
	}
	if n, err := l.Stat(ctx, k); err != nil || n != 3 {
		t.Fatal(n, err)
	}
	if names, err := l.List(ctx); err != nil || !slices.Equal(names, []string{k}) {
		t.Fatal(names, err)
	}
	f, err := l.Get(ctx, k)
	if err != nil {
		t.Fatal(err)
	}
	f.Seek(-2, io.SeekEnd)
	b, err := io.ReadAll(f)
	f.Close()
	if err != nil || string(b) != "bc" {
		t.Fatal("wrong range")
	}
	if err := l.Delete(ctx, k); err != nil {
		t.Fatal(err)
	}
	if _, err := l.Get(ctx, "../no"); err == nil {
		t.Fatal("bad key")
	}
}

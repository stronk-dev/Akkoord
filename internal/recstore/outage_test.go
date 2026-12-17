package recstore

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func TestStorageStatus(t *testing.T) {
	for status, want := range map[int]error{401: ErrAccess, 403: ErrAccess, 404: os.ErrNotExist, 408: ErrUnavailable, 429: ErrUnavailable, 500: ErrUnavailable, 502: ErrUnavailable, 503: ErrUnavailable, 504: ErrUnavailable} {
		ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status) }))
		s, err := NewS3(Config{Endpoint: ts.URL, Bucket: "private", Region: "fixture", Access: "test", Secret: "secret-fixture"})
		if err != nil {
			t.Fatal(err)
		}
		_, err = s.Stat(t.Context(), "validobjectkeywithenoughbytes")
		ts.Close()
		if !errors.Is(err, want) {
			t.Fatalf("status %d: %v", status, err)
		}
	}
}

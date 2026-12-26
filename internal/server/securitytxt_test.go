package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// RFC 9116: Contact and Expires are required, Expires is RFC 3339 and should
// be less than a year ahead; served as text/plain at /.well-known/security.txt.
func TestSecurityTxt(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()

	res, err := http.Get(ts.URL + "/.well-known/security.txt")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/plain") {
		t.Fatalf("GET security.txt = %d %q", res.StatusCode, res.Header.Get("Content-Type"))
	}
	fields := map[string]string{}
	for _, line := range strings.Split(strings.TrimSpace(string(body)), "\n") {
		k, v, ok := strings.Cut(line, ": ")
		if !ok {
			t.Fatalf("not a field: %q", line)
		}
		fields[k] = v
	}
	if fields["Contact"] != "https://github.com/stronk-dev/Akkoord/security/advisories/new" {
		t.Errorf("Contact = %q", fields["Contact"])
	}
	if strings.Contains(string(body), "@") {
		t.Errorf("security.txt should publish no email address:\n%s", body)
	}
	exp, err := time.Parse(time.RFC3339, fields["Expires"])
	if err != nil {
		t.Fatalf("Expires %q: %v", fields["Expires"], err)
	}
	if want := buildTime.AddDate(1, 0, 0); !exp.Equal(want) {
		t.Errorf("Expires = %v, want a year after the build (%v)", exp, want)
	}
	if fields["Policy"] == "" {
		t.Error("no Policy")
	}

	// A fixed build date gives a fixed Expires, one year on.
	got := securityTxt(time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC))
	if !strings.Contains(got, "Expires: 2027-12-16T10:00:00Z\n") {
		t.Errorf("securityTxt(2026-12-16) =\n%s", got)
	}
}

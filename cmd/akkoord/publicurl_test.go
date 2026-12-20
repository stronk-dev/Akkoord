package main

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"
)

// AKKOORD_PUBLIC_URL is the name; AKKOORD_URL still works, with a warning.
func TestPublicURLEnv(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	for _, c := range []struct {
		name string
		vars map[string]string
		want string
		old  bool
	}{
		{"none", nil, "", false},
		{"new name", map[string]string{"AKKOORD_PUBLIC_URL": "https://a.example"}, "https://a.example", false},
		{"old name", map[string]string{"AKKOORD_URL": "https://b.example"}, "https://b.example", true},
		{"new wins", map[string]string{"AKKOORD_PUBLIC_URL": "https://a.example", "AKKOORD_URL": "https://b.example"}, "https://a.example", false},
	} {
		got, old := publicURLEnv(env(c.vars))
		if got != c.want || old != c.old {
			t.Errorf("%s: %q %v, want %q %v", c.name, got, old, c.want, c.old)
		}
	}

	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	defer slog.SetDefault(prev)
	warnOldPublicURL(true, true)
	if buf.Len() != 0 {
		t.Fatalf("warned although -public-url was given: %s", buf.String())
	}
	warnOldPublicURL(true, false)
	if !strings.Contains(buf.String(), "level=WARN") || !strings.Contains(buf.String(), "AKKOORD_PUBLIC_URL") {
		t.Fatalf("no warning: %s", buf.String())
	}
}

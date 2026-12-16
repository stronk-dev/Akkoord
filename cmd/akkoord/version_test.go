package main

import (
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/version"
)

// The version is set with -ldflags -X (Makefile, deploy.sh) and printed by
// `akkoord -version`; without it the binary says "dev".
func TestVersionLdflags(t *testing.T) {
	if version.Version != "dev" {
		t.Fatalf("default version %q, want dev", version.Version)
	}
	if testing.Short() {
		t.Skip("builds a binary")
	}
	bin := filepath.Join(t.TempDir(), "akkoord")
	build := exec.Command("go", "build", "-ldflags", "-X github.com/stronk-dev/akkoord/internal/version.Version=2026.12.16-test123", "-o", bin, ".")
	build.Env = append(build.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	out, err := exec.Command(bin, "-version").Output()
	if err != nil || strings.TrimSpace(string(out)) != "2026.12.16-test123" {
		t.Fatalf("-version: %q %v", out, err)
	}
}

// deploy/version.sh: a tag, or the commit date plus a short hash (dev outside git).
func TestVersionScript(t *testing.T) {
	out, err := exec.Command("../../deploy/version.sh").Output()
	if err != nil {
		t.Fatal(err)
	}
	v := strings.TrimSpace(string(out))
	if !regexp.MustCompile(`^(dev|\d{4}\.\d{2}\.\d{2}-[0-9a-f]{7,}(-dirty)?|v?[0-9][\w.\-]*)$`).MatchString(v) {
		t.Fatalf("version.sh: %q", v)
	}
}

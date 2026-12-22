package main

import (
	"flag"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// `akkoord -h` lists what an operator can set, never the stand-ins for tests.
func TestUsageHidesTestFlags(t *testing.T) {
	fs := flag.NewFlagSet("akkoord", flag.ContinueOnError)
	fs.String("public-url", "", "the address people use")
	fs.Bool("fake-parts", false, testOnly+": split fixtures")
	fs.String("fake-smtp-dir", "", testOnly+": write mail as files")
	var b strings.Builder
	operatorUsage(fs, &b)
	out := b.String()
	if !strings.Contains(out, "-public-url") || strings.Contains(out, "fake") {
		t.Fatalf("usage:\n%s", out)
	}
	if testing.Short() {
		t.Skip("builds a binary")
	}
	bin := filepath.Join(t.TempDir(), "akkoord")
	build := exec.Command("go", "build", "-o", bin, ".")
	build.Env = append(build.Environ(), "CGO_ENABLED=0")
	if o, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, o)
	}
	o, _ := exec.Command(bin, "-h").CombinedOutput()
	help := string(o)
	if !strings.Contains(help, "-public-url") || !strings.Contains(help, "-machines-listen") || strings.Contains(help, "-fake-") || strings.Contains(help, testOnly) {
		t.Fatalf("akkoord -h:\n%s", help)
	}
}

// Package e2e holds the browser tests (Node scripts); this Go test only keeps
// the change map (map.txt) in step with the scripts the runner knows.
package e2e

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestMapCoversEveryScript(t *testing.T) {
	src, err := os.ReadFile("runner.mjs")
	if err != nil {
		t.Fatal(err)
	}
	// The JOBS table: "  name: { est: …".
	jobs := map[string]bool{}
	for _, m := range regexp.MustCompile(`(?m)^\s+(\w+):\s+\{\s*est:`).FindAllStringSubmatch(string(src), -1) {
		jobs[m[1]] = true
	}
	if len(jobs) < 20 {
		t.Fatalf("found only %d jobs in runner.mjs; did the table's format change?", len(jobs))
	}
	raw, err := os.ReadFile("map.txt")
	if err != nil {
		t.Fatal(err)
	}
	named, globs := map[string]bool{}, map[string]bool{}
	for i, line := range strings.Split(string(raw), "\n") {
		if j := strings.IndexByte(line, '#'); j >= 0 {
			line = line[:j]
		}
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		if len(f) < 2 {
			t.Errorf("map.txt:%d: %q names no scripts (use NONE)", i+1, f[0])
			continue
		}
		globs[f[0]] = true
		for _, n := range f[1:] {
			switch n {
			case "ALL", "NONE", "SELF":
				continue
			}
			if !jobs[n] {
				t.Errorf("map.txt:%d: %q is not a script the runner knows", i+1, n)
			}
			named[n] = true
		}
	}
	for j := range jobs {
		if _, err := os.Stat(j + ".mjs"); err != nil {
			t.Errorf("runner.mjs job %q has no %s.mjs", j, j)
		}
		if !named[j] {
			t.Errorf("script %s.mjs appears in no map.txt line", j)
		}
	}
	// Every other .mjs is a helper or a separate pass with a line of its own.
	files, _ := filepath.Glob("*.mjs")
	for _, f := range files {
		n := strings.TrimSuffix(f, ".mjs")
		if !jobs[n] && !globs["test/e2e/"+f] {
			t.Errorf("%s is neither a runner job nor listed in map.txt", f)
		}
	}
}

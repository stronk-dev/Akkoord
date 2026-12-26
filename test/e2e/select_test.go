package e2e

import (
	"os/exec"
	"testing"
)

// TestSelectRules runs select.test.mjs: the rules that narrow make
// e2e-changed for shared files (runner.mjs, nl.json, new migrations,
// app.html, icons.ts). They are JavaScript because the runner is.
func TestSelectRules(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found")
	}
	out, err := exec.Command(node, "--test", "select.test.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("node --test select.test.mjs: %v\n%s", err, out)
	}
}

// TestCPULoad runs cpuload.test.mjs: the runner's sampler of its own cgroup
// and the host, printed beside each failed script and in the summary (Q32).
func TestCPULoad(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found")
	}
	out, err := exec.Command(node, "--test", "cpuload.test.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("node --test cpuload.test.mjs: %v\n%s", err, out)
	}
}

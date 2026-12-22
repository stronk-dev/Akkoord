package e2e

import (
	"os/exec"
	"testing"
)

// TestOutsideHelpers runs the unit tests of the outside-app helpers
// (buiten.test.mjs): preview tags and image sizes, the RFC 5545 lint,
// calendar entries, share lines and mail headers.
func TestOutsideHelpers(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found")
	}
	out, err := exec.Command(node, "--test", "buiten.test.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("node --test buiten.test.mjs: %v\n%s", err, out)
	}
}

package e2e

import (
	"os/exec"
	"testing"
)

// TestGalleryRelease runs the README gallery's change detection
// (pngdiff.test.mjs) and make release's decision to refresh the images
// (release.test.mjs). JavaScript like the gallery runner itself.
func TestGalleryRelease(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found")
	}
	out, err := exec.Command(node, "--test", "pngdiff.test.mjs", "release.test.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("node --test pngdiff.test.mjs release.test.mjs: %v\n%s", err, out)
	}
}

// TestImageTags runs the image workflow's tag step (imagetags.test.mjs):
// :latest moves only for the newest release tag.
func TestImageTags(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found")
	}
	out, err := exec.Command(node, "--test", "imagetags.test.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("node --test imagetags.test.mjs: %v\n%s", err, out)
	}
}

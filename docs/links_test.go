// Package docs holds no code: this test keeps the repo's front door (README
// and the guides next to it) pointing at files that exist.
package docs

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	mdLink  = regexp.MustCompile(`\]\(([^)\s]+)\)`)
	htmlRef = regexp.MustCompile(`(?:src|srcset|href)="([^"]+)"`)
)

func TestFrontDoorLinks(t *testing.T) {
	root := ".."
	files := []string{"README.md", "CONTRIBUTING.md", "SECURITY.md", "SELFHOST.md",
		"docs/CHANGELOG.md", "docs/README.md", ".github/PULL_REQUEST_TEMPLATE.md", ".github/CODE_OF_CONDUCT.md"}
	images := 0
	for _, f := range files {
		raw, err := os.ReadFile(filepath.Join(root, f))
		if err != nil {
			t.Errorf("%s: %v", f, err)
			continue
		}
		src := string(raw)
		var refs []string
		for _, re := range []*regexp.Regexp{mdLink, htmlRef} {
			for _, m := range re.FindAllStringSubmatch(src, -1) {
				refs = append(refs, m[1])
			}
		}
		for _, ref := range refs {
			if strings.Contains(ref, "://") || strings.HasPrefix(ref, "mailto:") || strings.HasPrefix(ref, "#") {
				continue
			}
			path, _, _ := strings.Cut(ref, "#")
			full := filepath.Join(root, filepath.Dir(f), filepath.FromSlash(path))
			if _, err := os.Stat(full); err != nil {
				t.Errorf("%s links to %q, which does not exist", f, ref)
			}
			if f == "README.md" && strings.HasSuffix(path, ".png") {
				images++
			}
		}
	}
	if images < 4 {
		t.Errorf("README shows %d screenshots; make screenshots writes them to docs/img", images)
	}
}

// Every screenshot make screenshots writes exists in all four variants.
func TestScreenshotsComplete(t *testing.T) {
	shots, _ := filepath.Glob(filepath.Join("img", "*.png"))
	have := map[string]bool{}
	for _, s := range shots {
		have[filepath.Base(s)] = true
	}
	for s := range have {
		name := strings.SplitN(s, "-", 2)[0]
		for _, v := range []string{"desktop-light", "desktop-dark", "phone-light", "phone-dark"} {
			if !have[name+"-"+v+".png"] {
				t.Errorf("%s exists but %s-%s.png does not", s, name, v)
			}
		}
	}
}

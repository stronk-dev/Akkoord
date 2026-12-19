package docs

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// journeyDef matches one journey in test/e2e/reach-journeys.mjs: every entry
// is built by the J(id, persona, freq, device, title, …) helper, and reach.mjs
// walks exactly the ids it returns.
var (
	journeyDef    = regexp.MustCompile("\\bJ\\(\\s*['\"`]([a-z0-9][a-z0-9-]*)['\"`]\\s*,")
	journeyHelper = regexp.MustCompile(`const J = \(id,`)
)

// The workflow map in UX.md ("The band's way of working") is the index of
// every journey: a journey added to the reach catalogue must be placed under
// a domain there, named in backticks. Ids in the map that the catalogue does
// not have yet (journeys still being built) are fine.
func TestWorkflowMapIndexesEveryJourney(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "test", "e2e", "reach-journeys.mjs"))
	if err != nil {
		t.Fatal(err)
	}
	if !journeyHelper.Match(src) {
		t.Fatal("reach-journeys.mjs no longer defines journeys with `const J = (id, …`; update journeyDef to match how journeys are built")
	}
	var ids []string
	seen := map[string]bool{}
	for _, m := range journeyDef.FindAllStringSubmatch(string(src), -1) {
		if !seen[m[1]] {
			seen[m[1]] = true
			ids = append(ids, m[1])
		}
	}
	if len(ids) < 100 {
		t.Fatalf("found only %d journeys in reach-journeys.mjs; the extraction is probably out of date", len(ids))
	}

	ux, err := os.ReadFile("UX.md")
	if err != nil {
		t.Fatal(err)
	}
	doc := string(ux)
	const heading = "## The band's way of working"
	start := strings.Index(doc, heading)
	if start < 0 {
		t.Fatalf("UX.md has no section %q", heading)
	}
	section := doc[start:]
	if end := strings.Index(section[len(heading):], "\n## "); end >= 0 {
		section = section[:len(heading)+end]
	}

	for _, id := range ids {
		if !strings.Contains(section, "`"+id+"`") {
			t.Errorf("journey %q (test/e2e/reach-journeys.mjs) is not in the workflow map of docs/UX.md; add it under its domain's **Measured by.**", id)
		}
	}
}

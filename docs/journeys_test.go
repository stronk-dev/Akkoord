package docs

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// reach builds both literal J calls and table-driven calls through .map.
// Reject unfamiliar calls instead of silently overlooking a new group.
var (
	journeyDef    = regexp.MustCompile("\\bJ\\(\\s*['\"`]([a-z0-9][a-z0-9-]*)['\"`]\\s*,")
	journeyTable  = regexp.MustCompile("(?m)^\\s*\\.\\.\\.\\[\\s*\\n((?:\\s*\\[['\"`][^\\n]+\\n)+)\\s*\\]\\.map\\(\\(\\[id,[^\\n]+=>\\s*J\\(id,")
	journeyRow    = regexp.MustCompile("(?m)^\\s*\\[['\"`]([a-z0-9-]+)['\"`],")
	journeyCall   = regexp.MustCompile(`\bJ\(`)
	domainHeading = regexp.MustCompile(`^### (\d+)\. `)
	stepRow       = regexp.MustCompile(`^\| (\d+)\. ([^|]+) \|`)
	measuredStep  = regexp.MustCompile(`^- \*\*((\d+)\.\d+) (.+)\*\* · `)
	journeyID     = regexp.MustCompile("`([a-z0-9-]+)`")
)

func reachIDs(t *testing.T) map[string]bool {
	t.Helper()
	src, err := os.ReadFile("../test/e2e/reach-journeys.mjs")
	if err != nil {
		t.Fatal(err)
	}
	singles := journeyDef.FindAllSubmatch(src, -1)
	tables := journeyTable.FindAllSubmatch(src, -1)
	if n := len(journeyCall.FindAll(src, -1)); n < 100 || n != len(singles)+len(tables) {
		t.Fatalf("reach catalogue has %d J calls, recognized %d literal calls and %d groups", n, len(singles), len(tables))
	}
	for _, m := range tables {
		singles = append(singles, journeyRow.FindAllSubmatch(m[1], -1)...)
	}
	ids := map[string]bool{}
	for _, m := range singles {
		id := string(m[1])
		if ids[id] {
			t.Errorf("duplicate journey %q in reach catalogue", id)
		}
		ids[id] = true
	}
	return ids
}

// The index is independent of the order of journeys in the executable
// catalogue. A journey may measure several steps. Check every association,
// not just the first occurrence of an ID somewhere in the document.
func TestWorkflowMapIndexesEveryJourney(t *testing.T) {
	ids := reachIDs(t)
	index, err := os.ReadFile("testdata/journey_steps.tsv")
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]string{}
	expected := map[string]map[string]bool{}
	for _, line := range strings.Split(strings.TrimSpace(string(index)), "\n") {
		if strings.HasPrefix(line, "#") {
			continue
		}
		f := strings.Split(line, "\t")
		if len(f) != 3 || names[f[0]] != "" || f[2] == "" {
			t.Fatalf("invalid or duplicate step in journey_steps.tsv: %q", line)
		}
		key := f[0]
		names[key] = f[1]
		expected[key] = map[string]bool{}
		for _, id := range strings.Fields(f[2]) {
			if _, ok := ids[id]; !ok || expected[key][id] {
				t.Errorf("journey_steps.tsv: unknown or repeated journey %q in %s", id, key)
			}
			ids[id] = false
			expected[key][id] = true
		}
	}
	for id, missing := range ids {
		if missing {
			t.Errorf("assign reach journey %q to its step in journey_steps.tsv and UX.md", id)
		}
	}
	ux, err := os.ReadFile("UX.md")
	if err != nil {
		t.Fatal(err)
	}
	_, section, ok := strings.Cut(string(ux), "## The band's way of working")
	if !ok {
		t.Fatal("missing workflow map in UX.md")
	}
	section, _, _ = strings.Cut(section, "\n## ")
	domain, step := "", ""
	rows := map[string]bool{}
	for i, line := range strings.Split(section, "\n") {
		switch {
		case strings.HasPrefix(line, "### "):
			domain, step = "", ""
			if m := domainHeading.FindStringSubmatch(line); m != nil {
				domain = m[1]
			}
		case domain == "":
			continue
		case stepRow.MatchString(line):
			m := stepRow.FindStringSubmatch(line)
			key := domain + "." + m[1]
			if rows[key] || names[key] != m[2] {
				t.Errorf("workflow map row %s (%s) does not match journey_steps.tsv", key, m[2])
			}
			rows[key] = true
		case line == "**Measured by.**":
			step = ""
		case measuredStep.MatchString(line):
			m := measuredStep.FindStringSubmatch(line)
			step = m[1]
			if domain != m[2] || !rows[step] || names[step] != m[3] {
				t.Errorf("workflow map line %d: %s (%s) does not match the step table in domain %s", i+1, step, m[3], domain)
			}
		case !strings.HasPrefix(line, "  "):
			step = ""
		}
		if step == "" {
			continue
		}
		for _, m := range journeyID.FindAllStringSubmatch(line, -1) {
			if !expected[step][m[1]] {
				t.Errorf("UX.md: unexpected or duplicate journey %q under step %s", m[1], step)
			}
			delete(expected[step], m[1])
		}
	}
	for step, group := range expected {
		if !rows[step] {
			t.Errorf("UX.md: missing row for step %s", step)
		}
		for id := range group {
			t.Errorf("UX.md: missing journey %q under step %s %s", id, step, names[step])
		}
	}
}

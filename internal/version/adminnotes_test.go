package version

import (
	"os"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"
)

// The notes in this checkout are embedded, parse, carry a Dutch text in
// every released version and only known markers, and stay short.
func TestAdminNotesEmbedded(t *testing.T) {
	src, err := os.ReadFile("adminnotes.md")
	if err != nil {
		t.Fatal(err)
	}
	if AdminNotesFile != string(src) {
		t.Fatal("the binary does not embed adminnotes.md")
	}
	notes, err := ParseAdminNotes(AdminNotesFile)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) == 0 || notes[0].Version != "" {
		t.Fatalf("the file must start with '## %s'", Unreleased)
	}
	seen := map[string]bool{}
	for i, n := range notes {
		if i > 0 && n.Version == "" {
			t.Errorf("a second '## %s' section", Unreleased)
		}
		if n.Version != "" {
			if n.Text["nl"] == "" || n.Date == "" {
				t.Errorf("%s: a released note needs its date and a Dutch text", n.Version)
			}
			if seen[n.Version] {
				t.Errorf("%s twice", n.Version)
			}
			seen[n.Version] = true
			if i > 1 && notes[i-1].Version != "" && !before(n.Version, notes[i-1].Version) {
				t.Errorf("%s is not older than %s above it", n.Version, notes[i-1].Version)
			}
		}
		for lang, text := range n.Text {
			if strings.TrimSpace(text) == "" || utf8.RuneCountInString(text) > MaxNoteRunes {
				t.Errorf("%s %s: empty or longer than %d characters", n.Version, lang, MaxNoteRunes)
			}
		}
	}
	// Every release in the developer changelog since the first admin note
	// has one, and every admin note names a release there.
	cl, err := os.ReadFile("../../docs/CHANGELOG.md")
	if err != nil {
		t.Fatal(err)
	}
	var released []string
	for _, m := range regexp.MustCompile(`(?m)^## (v\S+)`).FindAllStringSubmatch(string(cl), -1) {
		released = append(released, m[1])
	}
	oldest := ""
	for v := range seen {
		if oldest == "" || before(v, oldest) {
			oldest = v
		}
	}
	inLog := map[string]bool{}
	for _, v := range released {
		inLog[v] = true
		if oldest != "" && !before(v, oldest) && !seen[v] {
			t.Errorf("release %s has no admin note", v)
		}
	}
	for v := range seen {
		if !inLog[v] {
			t.Errorf("admin note %s names no release in docs/CHANGELOG.md", v)
		}
	}
}

const sample = `# Admin notes

Explanation.

## Onuitgebracht

nl: Komt nog.

## v2026.12.20.2 (2026-12-20)

markers: action, security
nl: Maak eerst een back-up,
dan bijwerken.
en: Back up first.

## v2026.12.20 (2026-12-20)

markers: security
nl: Beveiligingsfix.

## v2026.12.18 (2026-12-18)

nl: Niets te doen.
`

func TestParseAdminNotes(t *testing.T) {
	notes, err := ParseAdminNotes(sample)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 4 {
		t.Fatalf("%d notes", len(notes))
	}
	n := notes[1]
	if n.Version != "v2026.12.20.2" || n.Date != "2026-12-20" || !n.Action || !n.Security ||
		n.Text["nl"] != "Maak eerst een back-up, dan bijwerken." || n.Text["en"] != "Back up first." {
		t.Fatalf("%+v", n)
	}
	if notes[2].Action || !notes[2].Security || notes[3].Action || notes[3].Security {
		t.Fatalf("markers %+v %+v", notes[2], notes[3])
	}
	for _, bad := range []string{
		"## v1.2.3\nnl: x\n",
		"## Onuitgebracht (2026-12-20)\nnl: x\n",
		"## Onuitgebracht\nmarkers: urgent\nnl: x\n",
		"## Onuitgebracht\nnl: x\nnl: y\n",
		"## Onuitgebracht\nzz: x\n",
		"## Onuitgebracht\n\nhello\n",
	} {
		if _, err := ParseAdminNotes(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestNotesFor(t *testing.T) {
	notes, _ := ParseAdminNotes(sample)
	versions := func(list []AdminNote) string {
		var s []string
		for _, n := range list {
			s = append(s, n.Version)
		}
		return strings.Join(s, " ")
	}
	for _, c := range []struct{ v, own, earlier string }{
		{"v2026.12.20.2", "v2026.12.20.2", "v2026.12.20 v2026.12.18"},
		{"v2026.12.20", "v2026.12.20", "v2026.12.18"},
		{"v2026.12.19", "", "v2026.12.18"},                                      // a release without a note
		{"v2026.12.20-3-gabc1234", "next", "v2026.12.20 v2026.12.18"},           // between releases
		{"v2026.12.20-3-gabc1234-dirty", "next", "v2026.12.20 v2026.12.18"},     // uncommitted changes
		{"dev", "next", "v2026.12.20.2 v2026.12.20 v2026.12.18"},                // a plain go build
		{"2026.12.21-3faf1e5", "next", "v2026.12.20.2 v2026.12.20 v2026.12.18"}, // no tag at all
	} {
		own, earlier := NotesFor(c.v, notes)
		got := ""
		if own != nil {
			got = own.Version
			if got == "" {
				got = "next"
			}
		}
		if got != c.own || versions(earlier) != c.earlier {
			t.Errorf("%s: own %q earlier %q, want %q %q", c.v, got, versions(earlier), c.own, c.earlier)
		}
	}
	if own, _ := NotesFor("dev", notes[1:]); own != nil {
		t.Error("a build with nothing unreleased shows no note")
	}
	if !before("v2026.12.16.9", "v2026.12.16.10") || !before("v2026.12.16", "v2026.12.16.2") || before("v2026.12.17", "v2026.12.16.5") {
		t.Error("release order")
	}
}

func TestReleaseNotesSince(t *testing.T) {
	if !Newer("v2031.01.02", "v2031.01.01") || Newer("v2031.01.01", "v2031.01.01") || !Newer("v2031.01.01.10", "v2031.01.01.9") || Newer("dev", "v2031.01.01") {
		t.Fatal("Newer orders release tags")
	}
	r := ReleaseNotes{Version: "v2031.01.03", Notes: []AdminNote{
		{Version: "v2031.01.03", Text: map[string]string{"nl": "drie"}},
		{Version: "v2031.01.02", Action: true, Text: map[string]string{"nl": "twee"}},
		{Version: "v2031.01.01", Text: map[string]string{"nl": "een"}},
	}}
	got := func(running string) (vs []string) {
		for _, n := range r.Since(running) {
			vs = append(vs, n.Version)
		}
		return
	}
	if v := got("v2031.01.01"); len(v) != 2 || v[0] != "v2031.01.03" || v[1] != "v2031.01.02" {
		t.Fatalf("an admin who skips a version reads both notes, newest first: %v", v)
	}
	if v := got("v2031.01.02"); len(v) != 1 || v[0] != "v2031.01.03" {
		t.Fatalf("one step: one note: %v", v)
	}
	if v := got("dev"); len(v) != 1 || v[0] != "v2031.01.03" {
		t.Fatalf("from a build that is not a release: the offered note only: %v", v)
	}
	if v := got("v2031.01.03"); len(v) != 0 {
		t.Fatalf("nothing for the running version itself: %v", v)
	}
}

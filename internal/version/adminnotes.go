package version

import (
	_ "embed"
	"fmt"
	"regexp"
	"strings"
)

// AdminNotesFile is the source of the admin notes, one per release tag,
// written for the people who run a server (SELFHOST.md "Admin notes"). It is
// embedded, so every binary carries the notes of its own and all earlier
// versions. make release refuses a version without a Dutch note and turns
// the "## Onuitgebracht" section into the tag's own.
//
//go:embed adminnotes.md
var AdminNotesFile string

// Unreleased is the heading of the note that collects for the next release.
const Unreleased = "Onuitgebracht"

// NoteLanguages are the languages a note may be written in. Dutch is
// required; the others fall back like the app's messages (English, then
// Dutch).
var NoteLanguages = []string{"nl", "en", "de", "fr"}

// MaxNoteRunes caps the length of a note in one language.
const MaxNoteRunes = 600

// AdminNote is one version's note for the admins. Action marks *Actie
// nodig* (the admin has to do something before or after updating), Security
// marks *Beveiliging* (the version fixes a security problem).
type AdminNote struct {
	Version  string            `json:"version,omitempty"` // "" for the note not yet released
	Date     string            `json:"date,omitempty"`    // YYYY-MM-DD of the release
	Action   bool              `json:"action,omitempty"`
	Security bool              `json:"security,omitempty"`
	Text     map[string]string `json:"text"`
}

var (
	releaseTag  = regexp.MustCompile(`^v\d{4}\.\d{2}\.\d{2}(\.\d+)?$`)
	noteHeading = regexp.MustCompile(`^## (\S+)(?: \((\d{4}-\d{2}-\d{2})\))?$`)
	noteLine    = regexp.MustCompile(`^([a-z]+):\s*(.*)$`)
	// A build between releases: git describe's "<tag>-<n>-g<hash>".
	betweenBuild = regexp.MustCompile(`^(v\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)-\d+-g[0-9a-f]+(?:-dirty)?$`)
)

// IsRelease reports whether v is a release tag (vYYYY.MM.DD or
// vYYYY.MM.DD.N), as make release names them.
func IsRelease(v string) bool { return releaseTag.MatchString(v) }

// ParseAdminNotes reads the admin notes file. Everything before the first
// "## " heading explains the format to the writer. Each section is headed
// "## Onuitgebracht" or "## <tag> (<date>)" and holds the lines
// "markers: action, security" (optional) and "nl: …", "en: …", "de: …",
// "fr: …"; a line that starts with neither continues the one before.
func ParseAdminNotes(src string) ([]AdminNote, error) {
	var notes []AdminNote
	var cur *AdminNote
	last := ""
	for i, line := range strings.Split(src, "\n") {
		line = strings.TrimRight(line, " \t\r")
		if strings.HasPrefix(line, "## ") {
			m := noteHeading.FindStringSubmatch(line)
			if m == nil || (m[1] != Unreleased && !IsRelease(m[1])) || (m[1] == Unreleased && m[2] != "") {
				return nil, fmt.Errorf("line %d: %q is not '## Onuitgebracht' or '## vYYYY.MM.DD (YYYY-MM-DD)'", i+1, line)
			}
			v := m[1]
			if v == Unreleased {
				v = ""
			}
			notes = append(notes, AdminNote{Version: v, Date: m[2], Text: map[string]string{}})
			cur, last = &notes[len(notes)-1], ""
			continue
		}
		if cur == nil {
			continue
		}
		if strings.TrimSpace(line) == "" {
			last = ""
			continue
		}
		if m := noteLine.FindStringSubmatch(line); m != nil && m[1] == "markers" {
			for _, k := range strings.FieldsFunc(m[2], func(r rune) bool { return r == ',' || r == ' ' }) {
				switch k {
				case "action":
					cur.Action = true
				case "security":
					cur.Security = true
				default:
					return nil, fmt.Errorf("line %d: unknown marker %q (action, security)", i+1, k)
				}
			}
			last = ""
			continue
		} else if m != nil && known(m[1]) {
			if _, dup := cur.Text[m[1]]; dup {
				return nil, fmt.Errorf("line %d: a second %s: line", i+1, m[1])
			}
			cur.Text[m[1]], last = m[2], m[1]
			continue
		}
		if last == "" {
			return nil, fmt.Errorf("line %d: expected 'markers:' or a language (%s)", i+1, strings.Join(NoteLanguages, ", "))
		}
		cur.Text[last] += " " + strings.TrimSpace(line)
	}
	return notes, nil
}

func known(lang string) bool {
	for _, x := range NoteLanguages {
		if x == lang {
			return true
		}
	}
	return false
}

// MaxEarlierNotes caps the earlier notes a server lists in Beheer.
const MaxEarlierNotes = 24

// NotesFor picks, for the running version v, its own note and the earlier
// ones (newest first, at most MaxEarlierNotes). A release shows the note of
// its tag. A build between releases or a development build shows the note
// its source collects for the next release, when one is written. own is nil
// when nothing was written for v (releases from before the notes existed).
func NotesFor(v string, notes []AdminNote) (own *AdminNote, earlier []AdminNote) {
	ceiling := ""
	switch {
	case IsRelease(v):
		ceiling = v
		for i := range notes {
			if notes[i].Version == v {
				own = &notes[i]
			}
		}
	default:
		for i := range notes {
			if notes[i].Version == "" && notes[i].Text["nl"] != "" {
				own = &notes[i]
			}
		}
		if m := betweenBuild.FindStringSubmatch(v); m != nil {
			ceiling = m[1]
		}
	}
	for _, n := range notes {
		if n.Version == "" || n.Version == v || len(earlier) == MaxEarlierNotes {
			continue
		}
		if ceiling != "" && !before(n.Version, ceiling) && n.Version != ceiling {
			continue
		}
		earlier = append(earlier, n)
	}
	return own, earlier
}

// before reports whether release tag a is older than release tag b
// (v2026.12.16.9 before v2026.12.16.10).
func before(a, b string) bool {
	ka, kb := releaseKey(a), releaseKey(b)
	for i := range ka {
		if ka[i] != kb[i] {
			return ka[i] < kb[i]
		}
	}
	return false
}

func releaseKey(v string) [4]int {
	var k [4]int
	k[3] = 1
	for i, part := range strings.Split(strings.TrimPrefix(v, "v"), ".") {
		if i < 4 {
			n := 0
			fmt.Sscanf(part, "%d", &n)
			k[i] = n
		}
	}
	return k
}

// Newer reports whether release tag a is newer than release tag b. Both must
// be release tags (IsRelease).
func Newer(a, b string) bool { return IsRelease(a) && IsRelease(b) && before(b, a) }

// ReleaseNotes is what a release says about itself for an update offer: its
// version and its admin notes, its own first and then the earlier ones
// (newest first). `akkoord -admin-note` prints it; the verified bundle carries
// it as admin.json and the Compose helper reads it from a pulled image.
type ReleaseNotes struct {
	Version string      `json:"version"`
	Notes   []AdminNote `json:"notes"`
}

// NotesOf returns the release notes of version v from the embedded file.
func NotesOf(v string) (ReleaseNotes, error) {
	notes, err := ParseAdminNotes(AdminNotesFile)
	if err != nil {
		return ReleaseNotes{}, err
	}
	r := ReleaseNotes{Version: v, Notes: []AdminNote{}}
	own, earlier := NotesFor(v, notes)
	if own != nil && own.Version != "" {
		r.Notes = append(r.Notes, *own)
	}
	r.Notes = append(r.Notes, earlier...)
	return r, nil
}

// Since keeps the notes of the versions after running up to and including
// the offered one: what an admin who updates from running should read. A
// running version that is not a release keeps only the offered version's
// own note.
func (r ReleaseNotes) Since(running string) []AdminNote {
	out := []AdminNote{}
	for _, n := range r.Notes {
		if !IsRelease(n.Version) || Newer(n.Version, r.Version) {
			continue
		}
		if IsRelease(running) && !Newer(n.Version, running) {
			continue
		}
		if !IsRelease(running) && n.Version != r.Version {
			continue
		}
		out = append(out, n)
	}
	return out
}

// Older reports whether release tag a is older than release tag b (the
// optional version check compares the newest tag with the running one).
func Older(a, b string) bool { return IsRelease(a) && IsRelease(b) && before(a, b) }

// ReleaseOf is the release a version is or builds on: the tag itself, the
// tag of a build between releases, or "" for a development build.
func ReleaseOf(v string) string {
	if IsRelease(v) {
		return v
	}
	if m := betweenBuild.FindStringSubmatch(v); m != nil {
		return m[1]
	}
	return ""
}

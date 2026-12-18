package invite

import (
	"encoding/json"
	"os"
	"regexp"
	"strings"
	"testing"
)

// Every recovery list: 2048 words, a-z only, no word in two lists (so a
// phrase tells its language), and Dutch the original list.
func TestRecoveryLists(t *testing.T) {
	valid := regexp.MustCompile("^[a-z]{3,8}$")
	owner := map[string]string{}
	for _, l := range Langs {
		if len(lists[l]) != 2048 {
			t.Fatalf("%s: %d words", l, len(lists[l]))
		}
		for _, w := range lists[l] {
			if !valid.MatchString(w) {
				t.Fatalf("%s: invalid word %q", l, w)
			}
			if o, dup := owner[w]; dup {
				t.Fatalf("%q in %s and %s", w, o, l)
			}
			owner[w] = l
		}
	}
	if &lists["nl"][0] != &words[0] {
		t.Fatal("the Dutch recovery list must be the original dictionary")
	}
}

// A phrase from any list reads back as itself and as its own language,
// also typed differently; an unknown lang falls back to Dutch.
func TestRecoveryRoundTrip(t *testing.T) {
	for _, l := range Langs {
		for range 50 {
			p := RecoveryIn(l)
			if got := PhraseWords(p); len(got) != 12 || strings.Join(got, " ") != p {
				t.Fatalf("%s: %q read as %q", l, p, got)
			}
			if lang, unknown := PhraseLang(p); lang != l || len(unknown) != 0 {
				t.Fatalf("%s: %q detected as %q, unknown %v", l, p, lang, unknown)
			}
			typed := strings.ToUpper(strings.ReplaceAll(p, " ", " - "))
			if NormalPhrase(typed) != p {
				t.Fatalf("%s: typed %q -> %q", l, typed, NormalPhrase(typed))
			}
		}
	}
	if lang, _ := PhraseLang(RecoveryIn("xx")); lang != "nl" {
		t.Fatal("unknown language should draw Dutch words")
	}
	if lang, _ := PhraseLang(Recovery()); lang != "nl" {
		t.Fatal("Recovery() stays Dutch")
	}
	// A typo is located; the language still follows the majority.
	p := strings.Fields(RecoveryIn("de"))
	p[4] = "qqqq"
	if lang, unknown := PhraseLang(strings.Join(p, " ")); lang != "de" || len(unknown) != 1 || unknown[0] != 4 {
		t.Fatalf("typo: %q %v", lang, unknown)
	}
}

// The shared fixture keeps PhraseWords and the app's phraseWords in step.
func TestPhraseFixture(t *testing.T) {
	b, err := os.ReadFile("testdata/phrases.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct{ Cases [][2]string }
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	for _, c := range f.Cases {
		if got := NormalPhrase(c[0]); got != c[1] {
			t.Errorf("NormalPhrase(%q) = %q, want %q", c[0], got, c[1])
		}
	}
}

func TestNegotiate(t *testing.T) {
	for _, c := range [][3]string{
		{"de", "fr-FR", "de"}, {"", "fr-FR,fr;q=0.9,en;q=0.8", "fr"}, {"", "es-ES,es;q=0.9,de;q=0.5", "de"},
		{"", "es,pl", "en"}, {"", "", "en"}, {"xx", "nl-BE", "nl"}, {"", "en;q=0.4,nl;q=0.8", "nl"}, {"", "NL", "nl"},
	} {
		if got := Negotiate(c[0], c[1]); got != c[2] {
			t.Errorf("Negotiate(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

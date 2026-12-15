package invite

import (
	"regexp"
	"testing"
)

func TestDictionary(t *testing.T) {
	if len(words) != 2048 {
		t.Fatal(len(words))
	}
	seen := map[string]bool{}
	for _, w := range words {
		if ok, _ := regexp.MatchString("^[a-z]{3,8}$", w); !ok || seen[w] {
			t.Fatalf("invalid or duplicate word %q", w)
		}
		seen[w] = true
	}
	for _, w := range []string{"gitaar", "disco", "banaan", "kroket", "sok", "plof", "blub"} {
		if !seen[w] {
			t.Fatal(w)
		}
	}
	for code, pattern := range map[string]string{Device(): "^[a-z]+-[0-9]{2}-[a-z]+$", Band(): "^[a-z]+-[0-9]{2}-[a-z]+-[0-9]{2}$", Share(): "^([a-z]+-[0-9]{2}-){2}[a-z]+$", Setup(): "^([a-z]+-[0-9]{2}-){7}[a-z]+$"} {
		if ok, _ := regexp.MatchString(pattern, code); !ok {
			t.Fatal(code)
		}
	}
	if Slug(" De Béste / BAND!! ") != "de-beste-band" || Slug("🎸") != "band" {
		t.Fatal("slug")
	}
}

func TestPairCodes(t *testing.T) {
	if len(PairAlphabet) != 29 {
		t.Fatal(len(PairAlphabet))
	}
	seen := map[string]bool{}
	for range 2000 {
		c := Pair()
		if ok, _ := regexp.MatchString("^["+PairAlphabet+"]{8}$", c); !ok || seen[c] {
			t.Fatalf("bad or repeated code %q", c)
		}
		seen[c] = true
		if got, ok := Canon(Group(c)); !ok || got != c {
			t.Fatalf("round trip %q -> %q", c, got)
		}
	}
	for in, want := range map[string]string{
		"k7qm-3xpa": "K7QM3XPA", " K7QM 3XPA ": "K7QM3XPA", "k7qm–3xpa": "K7QM3XPA",
		"https://example.org/koppel/K7QM-3XPA": "K7QM3XPA", "/d/k7qm3xpa": "K7QM3XPA",
	} {
		if got, ok := Canon(in); !ok || got != want {
			t.Fatalf("Canon(%q) = %q %v", in, got, ok)
		}
	}
	for _, in := range []string{"K7QM-3XP", "K7QM-3XPAB", "K0QM-3XPA", "KIQM-3XPA", "gitaar-12-sok", "", "K7QM_3XPA"} {
		if got, ok := Canon(in); ok || got != in {
			t.Fatalf("Canon(%q) accepted: %q", in, got)
		}
	}
	if Group("K7QM3XPA") != "K7QM-3XPA" {
		t.Fatal("group")
	}
}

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

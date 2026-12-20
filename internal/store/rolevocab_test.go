package store

import "testing"

// A part's role comes from the band's vocabulary; a role typed before is
// matched to it by case and synonym, or kept as typed.
func TestNormRole(t *testing.T) {
	for in, want := range map[string]string{
		"  Zanger ": "zang", "BASSIST": "bas", "basgitaar": "bas", "Bas  Gitaar": "bas", "Drummer": "drums", "Keys": "toetsen",
		"Slide   Gitaar": "slide gitaar", "piano": "piano", "contrabas": "contrabas", "": "",
	} {
		if got := NormRole(in); got != want {
			t.Errorf("NormRole(%q) = %q, want %q", in, got, want)
		}
	}
	if got := NormRole("een heel erg lange rol die nergens op slaat en maar doorgaat"); len([]rune(got)) > 40 {
		t.Errorf("not cut to 40: %q", got)
	}
}

func TestMatchRole(t *testing.T) {
	vocab := []string{"zang", "bas", "gitaar", "trompet"}
	for _, c := range []struct {
		in, want string
		ok       bool
	}{
		{"Zang", "zang", true},
		{"Zangeres", "zang", true},
		{"BAS", "bas", true},
		{"basgitaar", "bas", true},
		{"Drummer", "drums", true},          // a common part, though nobody plays it yet
		{"piano", "piano", true},            // a known instrument stays itself
		{"Blazers", "trompet", true},        // the one word of the band it plays (RoleMeets)
		{"Leadgitaar", "Leadgitaar", false}, // matches nothing: kept as typed
		{"  mijn   rol ", "mijn rol", false},
		{"", "", false},
	} {
		got, ok := MatchRole(c.in, vocab)
		if got != c.want || ok != c.ok {
			t.Errorf("MatchRole(%q) = %q %v, want %q %v", c.in, got, ok, c.want, c.ok)
		}
	}
	// Two words it could mean: not ours to choose.
	if got, ok := MatchRole("blazers", []string{"trompet", "saxofoon"}); ok || got != "blazers" {
		t.Errorf("ambiguous = %q %v", got, ok)
	}
}

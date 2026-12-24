package store

import "testing"

// A hit in the song text opens the song at the section that holds it.
func TestSectionOfHit(t *testing.T) {
	body := "Title: Havenlicht\n\nIntro line\n[Couplet 1]\nC   G\nde kade is stil\n[Refrein @1:02] zacht\nAm  F\nhet licht gaat aan\n"
	for q, want := range map[string]string{"kade": "Couplet 1", "LICHT GAAT": "Refrein", "Intro line": "", "nergens": ""} {
		if got := sectionOf(body, q); got != want {
			t.Errorf("%q: got %q, want %q", q, got, want)
		}
	}
}

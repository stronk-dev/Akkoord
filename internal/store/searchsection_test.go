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

// W38: and at the line itself: its row in the source text (the sheet's
// data-r / data-ln), -1 when nothing matches or only a header does.
func TestPlaceOfHit(t *testing.T) {
	body := "Title: Havenlicht\n\nIntro line\n[Couplet 1]\nC   G\nde kade is stil\n[Refrein @1:02] zacht\nAm  F\nhet licht gaat aan\n"
	for q, want := range map[string]struct {
		sec string
		row int
	}{"kade": {"Couplet 1", 5}, "LICHT GAAT": {"Refrein", 8}, "Intro line": {"", 2}, "nergens": {"", -1}, "Refrein": {"", -1}} {
		sec, row := placeOf(body, q)
		if sec != want.sec || row != want.row {
			t.Errorf("%q: got %q %d, want %q %d", q, sec, row, want.sec, want.row)
		}
	}
}

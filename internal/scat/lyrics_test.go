package scat

import "testing"

func TestLyricLines(t *testing.T) {
	src := "Title: Nachtbus\nArtist: De Wolven\n\n[Couplet]\nAm      F       C\nZing de geheime regel van de nacht\n[Am]Over het [F]water rijdt de bus\n> zachter\n\n[Refrein]\nNa na na\n"
	got := LyricLines(src)
	want := []string{"Zing de geheime regel van de nacht", "Over het water rijdt de bus", "Na na na"}
	if len(got) != len(want) {
		t.Fatalf("LyricLines = %q", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("line %d = %q, want %q", i, got[i], want[i])
		}
	}
	for _, c := range []struct {
		text string
		want bool
	}{
		{"Opgenomen in december. ZING de geheime regel, van de nacht!", true},
		{"over het water rijdt de bus", true},
		{"Na na na, zingt het publiek", false}, // three words: too short to count
		{"De geheime regel is: geen tekst", false},
		{"", false},
	} {
		if got := QuotesLyrics(c.text, src, 4); got != c.want {
			t.Errorf("QuotesLyrics(%q) = %v", c.text, got)
		}
	}
}

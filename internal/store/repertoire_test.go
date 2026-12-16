package store

import "testing"

// Repertoire answers (repertoire.go): what counts as the same song.
func TestSongKeyNormalisation(t *testing.T) {
	same := [][2][2]string{
		{{"Hey Jude", "The Beatles"}, {"hey jude", "Beatles"}},
		{{"Don't Stop Me Now", "Queen"}, {"Dont stop me now!", "QUEEN"}},
		{{"Café del Mar", "Energy 52"}, {"Cafe Del Mar", "energy 52"}},
		{{"Losing My Religion", "R.E.M."}, {"Losing my religion", "REM"}},
		{{"Zoutelande", "BLØF"}, {"Zoutelande", "Blof"}},
		{{"Señorita", "Shawn Mendes & Camila Cabello"}, {"senorita", "Shawn Mendes and Camila Cabello"}},
		{{"Get Lucky", "Daft Punk feat. Pharrell Williams"}, {"Get Lucky", "Daft Punk"}},
		{{"Hotel California (Live)", "Eagles"}, {"Hotel California", "The Eagles"}},
		{{"Heroes - 2017 Remaster", "David Bowie"}, {"“Heroes”", "David Bowie"}},
		{{"Wonderwall - Live", "Oasis"}, {"Wonderwall", "Oasis"}},
		{{"  Viva   la Vida ", "Coldplay"}, {"Viva la vida", "coldplay"}},
	}
	for _, c := range same {
		a, b := SongKey(c[0][0], c[0][1]), SongKey(c[1][0], c[1][1])
		if a == "" || a != b {
			t.Errorf("%q / %q: %q != %q", c[0], c[1], a, b)
		}
	}
	differ := [][2][2]string{
		{{"Hallelujah", "Leonard Cohen"}, {"Hallelujah", "Jeff Buckley"}},
		{{"Creep", "Radiohead"}, {"Creep", "TLC"}},
		{{"The Way", "Fastball"}, {"Way", "Fastball X"}},
	}
	for _, c := range differ {
		if a, b := SongKey(c[0][0], c[0][1]), SongKey(c[1][0], c[1][1]); a == b {
			t.Errorf("%q and %q must differ (%q)", c[0], c[1], a)
		}
	}
	// "The" alone stays a word; a title or artist that normalises to
	// nothing gives no key.
	if SongKey("The", "The The") == "" {
		t.Error(`"The" by The The: a key`)
	}
	for _, c := range [][2]string{{"Liedje", ""}, {"", "Queen"}, {"!!!", "Queen"}, {"Liedje", "  ...  "}} {
		if k := SongKey(c[0], c[1]); k != "" {
			t.Errorf("%q: want no key, got %q", c, k)
		}
	}
	// Originals never match outside their band: no artist, or the band's
	// own name as artist.
	if bandSongKey("Nachtbus", "", "De Wolven") != "" || bandSongKey("Nachtbus", "de wolven", "De Wolven") != "" {
		t.Error("an original got a key")
	}
	if bandSongKey("Nachtbus", "De Wolven", "Koperkapel") == "" {
		t.Error("a cover of another band's song: no key")
	}
}

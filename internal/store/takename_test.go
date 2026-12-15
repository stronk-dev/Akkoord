package store

import "testing"

func TestTakeName(t *testing.T) {
	for _, c := range []struct{ title, song, fb, wantT, wantS string }{
		{"warmup", "Mr Magic", "", "Mr Magic", "warmup"},
		{"", "Mr Magic", "", "Mr Magic", ""},
		{"Mr Magic", "Mr Magic", "", "Mr Magic", ""},
		{"mr magic ", "Mr Magic", "", "Mr Magic", ""},
		{"Mr Magic: warmup", "Mr Magic", "", "Mr Magic", "warmup"},
		{"Mr Magic (na de pauze)", "Mr Magic", "", "Mr Magic", "na de pauze"},
		{"Mr Magician", "Mr Magic", "", "Mr Magic", "Mr Magician"},
		{"Superstition", "", "x", "Superstition", ""},
		{" ", "", "Repetitie 3", "Repetitie 3", ""},
	} {
		if ti, sub := TakeName(c.title, c.song, c.fb); ti != c.wantT || sub != c.wantS {
			t.Errorf("TakeName(%q, %q) = %q, %q; want %q, %q", c.title, c.song, ti, sub, c.wantT, c.wantS)
		}
	}
}

package catalog

import (
	"strings"
	"testing"
)

func TestFind(t *testing.T) {
	idx, err := read(strings.NewReader("a\tAndere\tStrand\t9000\t0:F 120:C\nb\tThe Maan Band\tStrand (Live)\t9100\t0:G 320:Am\nc\tMaan\tStrand\t9100\t0:D 188:Em\n"))
	if err != nil {
		t.Fatal(err)
	}
	hits := idx.Find("Maan", "Strand - 2020 Remaster")
	if len(hits) != 3 || hits[0].ID != "c" || !hits[1].Match || hits[2].Match {
		t.Fatal(hits)
	}
	if len(idx.Find("Maan", "Stra")) > 0 || idx.Find("", "Strand")[0].Match {
		t.Fatal("unsafe automatic match")
	}
}
func TestCatalog(t *testing.T) {
	idx, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if idx == nil {
		t.Skip("no optional catalog")
	}
	total := 0
	for _, charts := range idx {
		total += len(charts)
	}
	if total < 30000 {
		t.Fatalf("partial build: %d", total)
	}
	for _, q := range [][2]string{{"Radiohead", "Creep"}, {"RHCP", "Californication"}, {"Robert Cray", "Right Next Door"}} {
		hits := idx.Find(q[0], q[1])
		if len(hits) == 0 || !hits[0].Match {
			t.Fatalf("missing %v", q)
		}
	}
}

package server

// Rule 2 of the audit (AGENTS.md): scat may depend only on syllable counts,
// structure, repetition, chord anchors and the seed. Two songs with the same
// shape and different letters must give byte-identical scat, through the
// public link handler's own renderer and seed. Runs with AKKOORD_AUDIT set
// (see audit_matrix_test.go); strict mode fails on a difference.

import (
	"os"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// Lines whose words are swapped below for others of the same syllable count.
const auditScatBase = `Title: Vlot
Key: G

[Couplet]
G              D
Onder de lantaarn wacht de stad
Em             C
Regen tikt op het dak
G              D
Onder de lantaarn wacht de stad

[Refrein]
C        G
Licht en donker, licht en donker

[Brug]
Zacht en stil in de nacht
`

// Same syllables per word, other letters, other initials, and other word
// lengths where no chord is anchored (a chord's anchor column is an allowed
// input, so under a chord line a word keeps its length).
var auditScatVariants = map[string][]string{
	"consonants": {"Onder", "Ommer", "lantaarn", "pampaarm", "wacht", "lachts", "stad", "pram", "Regen", "Seren", "tikt", "dist", "dak", "pal", "Licht", "Ficht", "licht", "ficht", "donker", "bommer"},
	"lengths":    {"Zacht", "Schracht", "stil", "stilt"}, // no chord above: a longer word moves no anchor
	"one letter": {"stad", "stat"},
	"initials":   {"wacht", "zacht", "Regen", "Degen", "dak", "lak"},
}

func TestAuditScatIndependence(t *testing.T) {
	mode := os.Getenv("AKKOORD_AUDIT")
	if mode == "" {
		t.Skip("set AKKOORD_AUDIT=report (or strict) to run the audit checks")
	}
	for _, ref := range []string{"r1", "r2", "abcdef"} {
		seed := scatSeed(ref)
		want := scat.Render(auditScatBase, seed)
		for name, pairs := range auditScatVariants {
			body := auditScatBase
			for i := 0; i+1 < len(pairs); i += 2 {
				body = strings.ReplaceAll(body, pairs[i], pairs[i+1])
			}
			if body == auditScatBase {
				t.Fatalf("variant %s changed nothing", name)
			}
			got := scat.Render(body, seed)
			if got != want {
				msg := "scat depends on letters (" + name + ", seed " + ref + ")"
				if mode == "strict" {
					t.Error(msg)
				} else {
					t.Log("FINDING blocker rule-2: " + msg)
				}
			}
			for _, w := range []string{"lantaarn", "regen", "donker", "pampaarm", "bommer"} {
				if strings.Contains(strings.ToLower(got), w) {
					t.Errorf("scat carries the word %q", w)
				}
			}
		}
		if scat.Render(auditScatBase, seed) != want {
			t.Error("scat is not deterministic for one seed")
		}
	}
	if scat.Render(auditScatBase, scatSeed("r1")) == scat.Render(auditScatBase, scatSeed("r2")) {
		t.Log("note: two seeds gave the same scat for this song")
	}
}

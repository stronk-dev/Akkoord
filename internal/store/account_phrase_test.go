package store

import (
	"bytes"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Recovery hashes stored before phrases came in other languages stay valid:
// for any phrase as issued, the hash equals the original normalisation
// (lower case, dashes as spaces, single spaces).
func TestRecoveryHashCompatible(t *testing.T) {
	old := func(phrase string) []byte {
		normal := strings.ToLower(strings.ReplaceAll(phrase, "-", " "))
		return HashToken("recovery:" + strings.Join(strings.Fields(normal), " "))
	}
	for _, l := range invite.Langs {
		for range 200 {
			p := invite.RecoveryIn(l)
			for _, typed := range []string{p, strings.ReplaceAll(p, " ", "-"), "  " + strings.ToUpper(p) + "\n"} {
				if !bytes.Equal(recoveryHash(typed), old(typed)) {
					t.Fatalf("%s: hash of %q changed", l, typed)
				}
			}
		}
	}
	if !bytes.Equal(recoveryHash("gitaar disco banaan"), HashToken("recovery:gitaar disco banaan")) {
		t.Fatal("hash input")
	}
}

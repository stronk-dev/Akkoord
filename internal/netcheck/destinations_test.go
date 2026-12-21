package netcheck

import (
	"os"
	"strings"
	"testing"
)

func TestDocumentedDestinations(t *testing.T) {
	b, err := os.ReadFile("../../SELFHOST.md")
	if err != nil {
		t.Fatal(err)
	}
	for _, group := range []string{"catalogue", "lookup", "push"} {
		var names []string
		for _, h := range Destinations() {
			if h.Group == group {
				names = append(names, "`"+h.Host+"`")
			}
		}
		row := "| " + group + " | " + strings.Join(names, " ") + " |"
		if !strings.Contains(string(b), row+"\n") {
			t.Errorf("update SELFHOST.md with %s", row)
		}
	}
}

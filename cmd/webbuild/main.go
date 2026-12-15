// Command webbuild writes the bundled frontend to web/dist. Run from the repo root.
package main

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/stronk-dev/akkoord/internal/webbuild"
)

func main() {
	files, err := webbuild.Build(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	for name, b := range files {
		p := filepath.Join("web", "dist", name)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Printf("%s  %d bytes\n", p, len(b))
	}
}

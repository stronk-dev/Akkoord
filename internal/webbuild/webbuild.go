// Package webbuild bundles the TypeScript frontend with esbuild's Go API, so
// building needs only the Go toolchain. Output is committed under web/dist and
// a test keeps it in sync with web/src.
package webbuild

import (
	"fmt"
	"path/filepath"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
)

// Entries maps output file name -> entry point, relative to the repo root.
var Entries = map[string]string{
	"watch.js":         "web/src/watch.ts",
	"camera.js":        "web/src/camera.ts",
	"app.js":           "web/src/app/main.ts",
	"pitch-worklet.js": "web/src/app/pitch-worklet.ts",
}

// Build returns the bundled files keyed by output name. root is the repo root.
func Build(root string) (map[string][]byte, error) {
	root, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	out := map[string][]byte{}
	for name, entry := range Entries {
		res := api.Build(api.BuildOptions{
			EntryPoints:       []string{filepath.Join(root, entry)},
			Bundle:            true,
			Format:            api.FormatIIFE,
			Target:            api.ES2022,
			MinifySyntax:      true,
			MinifyWhitespace:  true,
			MinifyIdentifiers: true,
			LegalComments:     api.LegalCommentsNone,
			Charset:           api.CharsetUTF8,
			AbsWorkingDir:     root,
			Write:             false,
		})
		if len(res.Errors) > 0 {
			var b strings.Builder
			for _, e := range res.Errors {
				loc := ""
				if e.Location != nil {
					loc = fmt.Sprintf("%s:%d:%d: ", e.Location.File, e.Location.Line, e.Location.Column)
				}
				b.WriteString(loc + e.Text + "\n")
			}
			return nil, fmt.Errorf("esbuild %s:\n%s", entry, b.String())
		}
		out[name] = res.OutputFiles[0].Contents
	}
	return out, nil
}

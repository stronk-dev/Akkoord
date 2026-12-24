// Package webbuild bundles the TypeScript frontend with esbuild's Go API, so
// building needs only the Go toolchain. Output is committed under web/dist and
// a test keeps it in sync with web/src.
package webbuild

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
)

// Entries maps output file name -> entry point, relative to the repo root.
var Entries = map[string]string{
	"watch.js":         "web/src/watch.ts",
	"camera.js":        "web/src/camera.ts",
	"lessonsend.js":    "web/src/lessonsend/main.ts",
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
			Plugins:           []api.Plugin{songSections},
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

// songSections brings a song file in as text (web/src/app/tourmocksongs.ts,
// the tour's examples), keeping only its sections: from the first [Section]
// line on. The metadata of a test file (credits, links, ids, notes) never
// reaches the bundle.
var songSections = api.Plugin{Name: "song-sections", Setup: func(b api.PluginBuild) {
	b.OnLoad(api.OnLoadOptions{Filter: `\.txt$`}, func(a api.OnLoadArgs) (api.OnLoadResult, error) {
		src, err := os.ReadFile(a.Path)
		if err != nil {
			return api.OnLoadResult{}, err
		}
		s := Sections(string(src))
		return api.OnLoadResult{Contents: &s, Loader: api.LoaderText}, nil
	})
}}

// Sections returns a song text from its first [Section] line, or "" when it has none.
func Sections(src string) string {
	lines := strings.Split(strings.ReplaceAll(src, "\r\n", "\n"), "\n")
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if len(t) > 2 && t[0] == '[' && t[len(t)-1] == ']' {
			return strings.TrimSpace(strings.Join(lines[i:], "\n")) + "\n"
		}
	}
	return ""
}

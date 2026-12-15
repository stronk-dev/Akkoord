// Package web holds the frontend files embedded into the akkoord binary.
//
// Go's embed cannot reach parent directories, so the embed lives here next to
// the files. dist/ is produced by `make web` (esbuild via Go) and committed.
package web

import "embed"

// Files contains the static frontend.
//
//go:embed akkoordkaart.html songs.html dist
var Files embed.FS

// Index is the file served at "/".
const Index = "akkoordkaart.html"

// Songs is the songs page.
const Songs = "songs.html"

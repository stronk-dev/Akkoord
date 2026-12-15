// Package web holds the frontend files embedded into the akkoord binary.
//
// Go's embed cannot reach parent directories, so the embed lives here next to
// the files. When a Vite build is added, point the directive at dist/.
package web

import "embed"

// Files contains the static frontend.
//
//go:embed akkoordkaart.html
var Files embed.FS

// Index is the file served at "/".
const Index = "akkoordkaart.html"

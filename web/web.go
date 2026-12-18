// Package web holds the frontend files embedded into the akkoord binary.
//
// Go's embed cannot reach parent directories, so the embed lives here next to
// the files. dist/ is produced by `make web` (esbuild via Go) and committed.
package web

import "embed"

// Files contains the static frontend.
//
//go:embed app.html sw.js dist brand/*.svg brand/*.png brand/*.ico fonts/*.woff2 notices.txt contributors.txt changelog.json i18n/*.json
var Files embed.FS

// App is the single-page app shell, served for every app route.
const App = "app.html"

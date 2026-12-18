//go:build !linux

package catalogue

// openTempBytes: only Linux exposes unlinked open files by name. Elsewhere
// a database step is watched by its own files alone.
func openTempBytes() int64 { return 0 }

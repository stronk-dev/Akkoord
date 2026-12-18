//go:build !linux

package catalogue

// openTempBytes: only Linux exposes unlinked open files. Elsewhere a
// database step is watched by its own files and the used space of the temp
// folder's file system.
func openTempBytes() int64 { return 0 }

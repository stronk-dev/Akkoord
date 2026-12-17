//go:build !(linux || darwin)

package vaultcodec

// diskFree is unknown here: do not populate the cache.
func diskFree(string) (uint64, bool) { return 0, false }

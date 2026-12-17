//go:build !(linux || darwin)

package server

// diskFree is unknown here: uploads are accepted and a full disk fails the write.
func diskDevice(string) (uint64, bool) { return 0, false }
func diskFree(string) (uint64, bool)   { return 0, false }
func diskTotal(string) int64           { return 0 }

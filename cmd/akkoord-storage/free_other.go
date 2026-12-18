//go:build !unix

package main

// Unknown free space refuses every catalogue build.
func diskFree(string) (uint64, bool) { return 0, false }

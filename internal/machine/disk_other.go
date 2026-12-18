//go:build !(linux || darwin)

package machine

func diskSpace(string) (uint64, uint64) { return 0, 0 }

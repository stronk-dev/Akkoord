//go:build !(linux || darwin || freebsd || netbsd || openbsd)

package catalogue

func usedBytes(string) int64 { return -1 }

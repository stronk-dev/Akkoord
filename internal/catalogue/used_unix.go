//go:build linux || darwin || freebsd || netbsd || openbsd

package catalogue

import "syscall"

// usedBytes is the used space (total minus free) of the file system that
// holds dir, or -1 when unknown.
func usedBytes(dir string) int64 {
	var st syscall.Statfs_t
	if syscall.Statfs(dir, &st) != nil {
		return -1
	}
	return (int64(st.Blocks) - int64(st.Bfree)) * int64(st.Bsize)
}

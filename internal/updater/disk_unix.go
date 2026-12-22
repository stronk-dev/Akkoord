//go:build linux || darwin

package updater

import (
	"os"
	"syscall"
)

// diskFree reports the bytes available on the disk holding dir.
func diskFree(dir string) (uint64, bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(dir, &st); err != nil {
		return 0, false
	}
	return uint64(st.Bavail) * uint64(st.Bsize), true
}

// owner gives path the owner of the file fi describes: the helper runs as
// root for the Docker socket, the app as its own user.
func owner(fi os.FileInfo, path string) {
	if st, ok := fi.Sys().(*syscall.Stat_t); ok {
		os.Lchown(path, int(st.Uid), int(st.Gid))
	}
}

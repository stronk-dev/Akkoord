//go:build linux || darwin

package machine

import (
	"os"
	"syscall"
)

func spaceDevice(fi os.FileInfo, path string) (uint64, string) {
	return uint64(fi.Sys().(*syscall.Stat_t).Dev), fileSystem(path)
}

func ownedFolder(fi os.FileInfo, dev uint64) bool {
	st := fi.Sys().(*syscall.Stat_t)
	return uint64(st.Dev) == dev && int(st.Uid) == os.Geteuid()
}

func diskSpace(dir string) (free, total uint64) {
	var st syscall.Statfs_t
	if syscall.Statfs(dir, &st) != nil {
		return 0, 0
	}
	return uint64(st.Bavail) * uint64(st.Bsize), uint64(st.Blocks) * uint64(st.Bsize)
}

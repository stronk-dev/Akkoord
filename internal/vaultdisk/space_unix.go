//go:build linux || darwin

package vaultdisk

import (
	"math"
	"os"
	"syscall"
)

func singleLink(fi os.FileInfo) bool {
	return fi.Sys().(*syscall.Stat_t).Nlink <= 1 // a pinned reader may outlive unlink
}

func available(r *os.Root) (int64, error) {
	dir, err := r.Open(".")
	if err != nil {
		return 0, ErrUnavailable
	}
	defer dir.Close()
	var s syscall.Statfs_t
	if syscall.Fstatfs(int(dir.Fd()), &s) != nil || s.Bsize <= 0 {
		return 0, ErrUnavailable
	}
	blocks, size := uint64(s.Bavail), uint64(s.Bsize)
	if blocks > math.MaxInt64/size {
		return 0, ErrUnavailable
	}
	return int64(blocks * size), nil
}

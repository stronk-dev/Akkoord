package vaultdisk

import (
	"fmt"
	"os"
	"strings"
	"syscall"
)

// Bind the pool marker to the expected mount paths and each backing filesystem
// identity, not to transient kernel mount IDs that change after a reboot.
func mounts(c Config, root os.FileInfo) (string, error) {
	raw, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return "", err
	}
	info := strings.Split(string(raw), "\n")
	return poolIdentity(c, uint64(root.Sys().(*syscall.Stat_t).Dev), func(path string) (mountInfo, error) {
		fi, err := os.Lstat(path)
		if err != nil || !fi.IsDir() {
			return mountInfo{}, ErrUnavailable
		}
		fs, err := mountType(path, info)
		if err != nil {
			return mountInfo{}, err
		}
		m := mountInfo{dev: uint64(fi.Sys().(*syscall.Stat_t).Dev), fs: fs}
		if path != c.Mount {
			var st syscall.Statfs_t
			if syscall.Statfs(path, &st) != nil {
				return mountInfo{}, ErrUnavailable
			}
			m.identity = fmt.Sprint(st.Fsid)
		}
		return m, nil
	})
}

// Match the visible mount, not a covered mount or the parent of an empty
// directory left behind when one of the pool's drives went offline.
func mountType(path string, info []string) (string, error) {
	dir, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer dir.Close()
	raw, err := os.ReadFile(fmt.Sprintf("/proc/self/fdinfo/%d", dir.Fd()))
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if v, ok := strings.CutPrefix(line, "mnt_id:"); ok {
			return findMount(info, strings.TrimSpace(v), path)
		}
	}
	return "", ErrUnavailable
}

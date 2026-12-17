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
	var id strings.Builder
	seen := map[uint64]bool{}
	for i, path := range append([]string{c.Mount}, c.Backing...) {
		fi, err := os.Lstat(path)
		if err != nil || !fi.IsDir() {
			return "", ErrUnavailable
		}
		dev := uint64(fi.Sys().(*syscall.Stat_t).Dev)
		// A systemd sandbox may expose a bind mount of the root itself.
		if seen[dev] || i == 0 && dev != uint64(root.Sys().(*syscall.Stat_t).Dev) {
			return "", ErrUnavailable
		}
		seen[dev] = true
		fs, err := mountType(path, info)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&id, "%q %q\n", path, fs)
		if i != 0 {
			var st syscall.Statfs_t
			if syscall.Statfs(path, &st) != nil {
				return "", ErrUnavailable
			}
			fmt.Fprintf(&id, "%v\n", st.Fsid)
		}
	}
	return id.String(), nil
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

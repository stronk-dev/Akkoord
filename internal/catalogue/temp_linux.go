//go:build linux

package catalogue

import (
	"os"
	"path/filepath"
	"strings"
)

// openTempBytes sums the sizes of the SQLite temp files this process holds
// open. SQLite unlinks each one as it opens it, and the kernel then may not
// keep its name: /proc shows "<dir>/etilqs_… (deleted)" on some file
// systems and "<dir>/#<inode> (deleted)" on others (overlay, tmpfs). So an
// open, deleted file in a folder SQLite uses for temp files counts too.
func openTempBytes() int64 {
	fds, err := os.ReadDir("/proc/self/fd")
	if err != nil {
		return 0
	}
	dirs := map[string]bool{}
	for _, d := range tempDirs() {
		dirs[filepath.Clean(d)] = true
	}
	var n int64
	for _, fd := range fds {
		link := "/proc/self/fd/" + fd.Name()
		target, err := os.Readlink(link)
		if err != nil {
			continue
		}
		path, deleted := strings.CutSuffix(target, " (deleted)")
		if !strings.HasPrefix(filepath.Base(path), "etilqs_") && !(deleted && dirs[filepath.Dir(path)]) {
			continue
		}
		if info, err := os.Stat(link); err == nil && info.Mode().IsRegular() {
			n += info.Size()
		}
	}
	return n
}

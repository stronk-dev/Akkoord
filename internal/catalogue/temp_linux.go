//go:build linux

package catalogue

import (
	"os"
	"path/filepath"
	"strings"
)

// openTempBytes sums the sizes of the SQLite temp files (etilqs_*) this
// process holds open. SQLite unlinks them on open; /proc still reaches them.
func openTempBytes() int64 {
	fds, err := os.ReadDir("/proc/self/fd")
	if err != nil {
		return 0
	}
	var n int64
	for _, fd := range fds {
		link := "/proc/self/fd/" + fd.Name()
		target, err := os.Readlink(link)
		if err != nil || !strings.HasPrefix(filepath.Base(target), "etilqs_") {
			continue
		}
		if info, err := os.Stat(link); err == nil {
			n += info.Size()
		}
	}
	return n
}

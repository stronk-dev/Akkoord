package catalogue

import "os"

// tempDirs are the folders SQLite (unix VFS) may put temp files in, in its
// own order: SQLITE_TMPDIR, TMPDIR, then the fixed fallbacks. The server
// sets SQLITE_TMPDIR to <data dir>/tmp at start (DESIGN §9).
func tempDirs() []string {
	var dirs []string
	for _, k := range []string{"SQLITE_TMPDIR", "TMPDIR"} {
		if v := os.Getenv(k); v != "" {
			dirs = append(dirs, v)
		}
	}
	return append(dirs, "/var/tmp", "/usr/tmp", "/tmp", ".")
}

// tempFolder is the first temp folder that exists: where SQLite's sort
// files go.
func tempFolder() string {
	for _, d := range tempDirs() {
		if info, err := os.Stat(d); err == nil && info.IsDir() {
			return d
		}
	}
	return "."
}

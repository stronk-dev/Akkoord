package vaultdisk

import (
	"fmt"
	"strings"
)

type mountInfo struct {
	dev          uint64
	fs, identity string
}

func poolIdentity(c Config, rootDev uint64, probe func(string) (mountInfo, error)) (string, error) {
	var id strings.Builder
	seen := map[uint64]bool{}
	for i, path := range append([]string{c.Mount}, c.Backing...) {
		m, err := probe(path)
		// A systemd sandbox may expose a bind mount of the root itself.
		if err != nil || seen[m.dev] || i == 0 && m.dev != rootDev {
			return "", ErrUnavailable
		}
		seen[m.dev] = true
		fmt.Fprintf(&id, "%q %q\n", path, m.fs)
		if i != 0 {
			fmt.Fprintf(&id, "%s\n", m.identity)
		}
	}
	return id.String(), nil
}

// mountinfo escapes whitespace and backslashes as octal sequences.
var unescape = strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, `\`)

func findMount(lines []string, id, path string) (string, error) {
	for _, line := range lines {
		if !strings.HasPrefix(line, id+" ") {
			continue
		}
		left, right, ok := strings.Cut(line, " - ")
		fields, fs := strings.Fields(left), strings.Fields(right)
		if ok && len(fields) >= 6 && len(fs) >= 3 && unescape.Replace(fields[4]) == path {
			return fs[0], nil
		}
	}
	return "", ErrUnavailable
}

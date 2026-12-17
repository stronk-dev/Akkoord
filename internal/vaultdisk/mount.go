package vaultdisk

import "strings"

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

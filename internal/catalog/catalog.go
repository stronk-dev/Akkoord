// Package catalog indexes the optional, separately licensed LMD chord data.
// No song bodies, workspace data, network clients or lyrics are involved.
package catalog

import (
	"bufio"
	"compress/gzip"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"sort"
	"strings"
	"sync"
	"unicode"
)

//go:embed data/*
var data embed.FS

type Chart struct {
	ID       string `json:"id"`
	Artist   string `json:"artist"`
	Title    string `json:"title"`
	Duration int    `json:"centiseconds"`
	Changes  string `json:"changes"`
	Match    bool   `json:"match"`
}

type Index map[string][]Chart

var Load = sync.OnceValues(func() (Index, error) {
	f, err := data.Open("data/lmd.tsv.gz")
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return nil, err
	}
	defer gz.Close()
	return read(gz)
})

func read(r io.Reader) (Index, error) {
	idx := Index{}
	scan := bufio.NewScanner(r)
	for scan.Scan() {
		parts := strings.Split(scan.Text(), "\t")
		if len(parts) != 5 {
			return nil, fmt.Errorf("invalid catalog record")
		}
		c := Chart{ID: parts[0], Artist: parts[1], Title: parts[2], Changes: parts[4]}
		if _, err := fmt.Sscan(parts[3], &c.Duration); err != nil || c.Duration <= 0 {
			return nil, fmt.Errorf("invalid catalog duration")
		}
		title := base(c.Title)
		if title != "" {
			idx[title] = append(idx[title], c)
		}
	}
	return idx, scan.Err()
}

func norm(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, s)
}
func base(s string) string {
	if i := strings.IndexAny(s, "(["); i > 0 && norm(s[:i]) != "" {
		s = s[:i]
	}
	if head, tail, ok := strings.Cut(s, " - "); ok {
		v := strings.ToLower(tail)
		if strings.Contains(v, "remaster") || strings.Contains(v, "version") || strings.HasPrefix(v, "live") {
			s = head
		}
	}
	return norm(s)
}
func artistKey(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	k := norm(strings.TrimSuffix(strings.TrimPrefix(s, "the "), " band"))
	if k == "rhcp" {
		return "redhotchilipeppers"
	}
	return k
}

// Covers are selectable, but never automatically paired with the requested artist.
func (idx Index) Find(artist, title string) []Chart {
	key := artistKey(artist)
	result := []Chart{}
	for _, c := range idx[base(title)] {
		c.Match = key != "" && key == artistKey(c.Artist)
		result = append(result, c)
	}
	score := func(c Chart) int {
		n := 0
		if c.Match {
			n += 10
		}
		if norm(c.Title) == norm(title) {
			n += 5
		}
		t := strings.ToLower(c.Title)
		if strings.Contains(t, "live") || strings.Contains(t, "session") || strings.Contains(t, "acoustic") {
			n--
		}
		return n
	}
	sort.SliceStable(result, func(i, j int) bool { return score(result[i]) > score(result[j]) })
	out := []Chart{}
	for _, c := range result {
		duplicate := false
		for _, prev := range out {
			if prev.Artist == c.Artist && prev.Changes == c.Changes {
				duplicate = true
				break
			}
		}
		if !duplicate {
			out = append(out, c)
		}
		if len(out) == 8 {
			break
		}
	}
	return out
}

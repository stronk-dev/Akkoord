// Package songfacts reads the tempo and the length of a song from its text
// header (DESIGN §4: Tempo/BPM, Duration/Duur/Length/Lengte/Tijd), for the
// cached columns the repertoire filters use (E87). It mirrors parseTempo
// (web/src/music/beat.ts) and parseClock (web/src/song/parse.ts); the
// client parser stays authoritative. Shared by the store (every save) and
// the migration's backfill.
package songfacts

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

var (
	reHeader = regexp.MustCompile(`^\s*\[[^\]]{1,60}\](?:\s+[^\[\]]*)?\s*$`)
	reKV     = regexp.MustCompile(`^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$`)
	reTempo  = regexp.MustCompile(`(?:^|[^\d])(\d{2,3}(?:[.,]\d+)?)`)
	reClock  = regexp.MustCompile(`^\s*(\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?)s?\s*$`)
)

// The bpm range the click accepts (MIN_BPM, MAX_BPM in beat.ts).
const minBPM, maxBPM = 30, 300

// Facts: the tempo in whole bpm and the length in whole seconds of a song
// text, 0 when the header has none (or none that reads as one).
func Facts(body string) (tempo, duration int) {
	for _, l := range strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n") {
		if reHeader.MatchString(l) {
			break
		}
		kv := reKV.FindStringSubmatch(l)
		if kv == nil {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(kv[1])) {
		case "tempo", "bpm":
			tempo = Tempo(kv[2])
		case "duration", "duur", "length", "lengte", "tijd":
			duration = Duration(kv[2])
		}
	}
	return
}

// Tempo: the first two- or three-digit number in range, rounded ("120
// achtsten" is 120); 0 otherwise.
func Tempo(s string) int {
	for _, m := range reTempo.FindAllStringSubmatchIndex(s, -1) {
		end := m[3]
		if end < len(s) && s[end] >= '0' && s[end] <= '9' {
			continue // part of a longer number
		}
		b, err := strconv.ParseFloat(strings.Replace(s[m[2]:m[3]], ",", ".", 1), 64)
		if err != nil {
			return 0
		}
		if b >= minBPM && b <= maxBPM {
			return int(math.Round(b))
		}
		return 0
	}
	return 0
}

// Duration: m:ss, h:mm:ss or plain seconds, rounded; 0 otherwise.
func Duration(s string) int {
	m := reClock.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	parts := strings.Split(m[1], ":")
	last, err := strconv.ParseFloat(parts[len(parts)-1], 64)
	if err != nil || (len(parts) > 1 && last >= 60) {
		return 0
	}
	t := 0.0
	for _, p := range parts[:len(parts)-1] {
		n, _ := strconv.Atoi(p)
		t = (t + float64(n)) * 60
	}
	return int(math.Round(t + last))
}

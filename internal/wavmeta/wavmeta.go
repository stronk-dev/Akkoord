// Package wavmeta reads the few facts a field recorder leaves in a WAV file
// that matter to a band's session recording: the marker presses (RIFF `cue `
// points with their `LIST/adtl` labels) and the real start time (Broadcast
// WAV `bext` OriginationDate, OriginationTime and TimeReference).
//
// It reads chunk headers and the small chunks it needs through an
// io.ReaderAt and seeks past everything else, so a multi-hour RF64 file costs
// a handful of small reads. A malformed or truncated file never fails: what
// cannot be read is left out, and the result may be empty.
package wavmeta

import (
	"encoding/binary"
	"io"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Limits that keep a hostile header cheap.
const (
	maxChunks   = 4096    // chunk headers walked
	maxSmall    = 1 << 20 // bytes read from a cue or adtl chunk
	maxMarks    = 200     // markers returned
	maxLabel    = 60      // runes in a label (the marker editor's limit)
	bextMinSize = 346     // through TimeReference
)

// Mark is one cue point: seconds from the start, and the recorder's label if it wrote one.
type Mark struct {
	T     float64 `json:"t"`
	Label string  `json:"label,omitempty"`
}

// Meta is what a WAV header says about the recording. Nothing else of the
// header is kept: no description, originator, coding history or other chunk.
type Meta struct {
	Rate     uint32  // samples per second (fmt)
	Duration float64 // seconds of audio in the data chunk, 0 when unknown
	Marks    []Mark  // sorted by time, at most maxMarks, all within Duration when known
	// Origin is the recording's start as the recorder's clock wrote it, local
	// time without a zone ("2006-01-02T15:04:05.000"), "" when absent or invalid.
	Origin string
}

type cue struct {
	id     uint32
	sample uint32
}

// Read walks the RIFF or RF64 file of the given size. It never returns an error.
func Read(r io.ReaderAt, size int64) Meta {
	var m Meta
	head := make([]byte, 12)
	if size < 12 || !readFull(r, head, 0) {
		return m
	}
	rf64 := string(head[:4]) == "RF64"
	if (string(head[:4]) != "RIFF" && !rf64) || string(head[8:12]) != "WAVE" {
		return m
	}
	var (
		blockAlign             uint16
		dataSize               int64 = -1
		ds64Data               int64 = -1
		ds64Table                    = map[string]int64{}
		cues                   []cue
		labels, notes          = map[uint32]string{}, map[uint32]string{}
		originDate, originTime string
		timeRef                uint64
		haveBext               bool
	)
	hdr := make([]byte, 8)
	pos := int64(12)
	for n := 0; n < maxChunks && pos+8 <= size; n++ {
		if !readFull(r, hdr, pos) {
			break
		}
		id := string(hdr[:4])
		if !validID(hdr[:4]) {
			break // lost sync: nothing after this can be trusted
		}
		body := pos + 8
		csize := int64(binary.LittleEndian.Uint32(hdr[4:]))
		if rf64 && csize == 0xFFFFFFFF {
			if id == "data" && ds64Data >= 0 {
				csize = ds64Data
			} else if v, ok := ds64Table[id]; ok {
				csize = v
			}
		}
		avail := size - body
		if csize > avail {
			if id == "data" {
				csize = avail // a recorder that lost power never finalised the size
			} else {
				break // a truncated chunk: nothing follows it
			}
		}
		switch id {
		case "ds64":
			if rf64 && n == 0 && csize >= 28 {
				b := make([]byte, min(csize, 28+12*64))
				if readFull(r, b, body) {
					ds64Data = int64(binary.LittleEndian.Uint64(b[8:16]))
					if ds64Data < 0 {
						ds64Data = -1
					}
					cnt := int(binary.LittleEndian.Uint32(b[24:28]))
					for i := 0; i < cnt && 28+12*(i+1) <= len(b); i++ {
						e := b[28+12*i:]
						if v := int64(binary.LittleEndian.Uint64(e[4:12])); v >= 0 {
							ds64Table[string(e[:4])] = v
						}
					}
				}
			}
		case "fmt ":
			if csize >= 16 {
				b := make([]byte, 16)
				if readFull(r, b, body) {
					m.Rate = binary.LittleEndian.Uint32(b[4:8])
					blockAlign = binary.LittleEndian.Uint16(b[12:14])
				}
			}
		case "data":
			dataSize = csize
		case "cue ":
			if csize >= 4 && csize <= maxSmall {
				b := make([]byte, csize)
				if readFull(r, b, body) {
					cnt := int(binary.LittleEndian.Uint32(b[:4]))
					for i := 0; i < cnt && 4+24*(i+1) <= len(b); i++ {
						e := b[4+24*i:]
						c := cue{id: binary.LittleEndian.Uint32(e[0:4]), sample: binary.LittleEndian.Uint32(e[20:24])}
						if c.sample == 0 { // some writers fill only Position
							c.sample = binary.LittleEndian.Uint32(e[4:8])
						}
						cues = append(cues, c)
					}
				}
			}
		case "LIST":
			if csize >= 4 && csize <= maxSmall {
				b := make([]byte, csize)
				if readFull(r, b, body) && string(b[:4]) == "adtl" {
					adtl(b[4:], labels, notes)
				}
			}
		case "bext":
			if csize >= bextMinSize {
				b := make([]byte, bextMinSize)
				if readFull(r, b, body) {
					haveBext = true
					originDate = string(b[320:330])
					originTime = string(b[330:338])
					timeRef = binary.LittleEndian.Uint64(b[338:346])
				}
			}
		}
		next := body + csize
		if csize&1 == 1 {
			// RIFF pads odd chunks to an even length; some writers forget.
			// Prefer the padded position unless only the unpadded one holds a chunk.
			if !idAt(r, next+1, size) && idAt(r, next, size) {
				next--
			}
			next++
		}
		pos = next
	}
	if m.Rate > 0 && blockAlign > 0 && dataSize > 0 {
		m.Duration = float64(dataSize/int64(blockAlign)) / float64(m.Rate)
	}
	if m.Rate > 0 {
		m.Marks = marks(cues, labels, notes, m.Rate, m.Duration)
	}
	if haveBext {
		m.Origin = origin(originDate, originTime, timeRef, m.Rate)
	}
	return m
}

func readFull(r io.ReaderAt, b []byte, off int64) bool {
	n, err := r.ReadAt(b, off)
	return n == len(b) && (err == nil || err == io.EOF)
}

// validID: a chunk id is four printable ASCII characters.
func validID(b []byte) bool {
	for _, c := range b[:4] {
		if c < 0x20 || c > 0x7e {
			return false
		}
	}
	return true
}

func idAt(r io.ReaderAt, off, size int64) bool {
	if off+8 > size {
		return off == size // the end of the file is a fine place to stop
	}
	b := make([]byte, 4)
	return readFull(r, b, off) && validID(b)
}

// adtl reads the labl and note sub-chunks of an associated data list.
func adtl(b []byte, labels, notes map[uint32]string) {
	for len(b) >= 8 {
		id, n := string(b[:4]), int(binary.LittleEndian.Uint32(b[4:8]))
		if n < 0 || n > len(b)-8 {
			return
		}
		sub := b[8 : 8+n]
		if (id == "labl" || id == "note") && n >= 4 {
			cid := binary.LittleEndian.Uint32(sub[:4])
			if t := cleanLabel(sub[4:]); t != "" {
				if id == "labl" {
					labels[cid] = t
				} else {
					notes[cid] = t
				}
			}
		}
		step := 8 + n + n&1
		if step > len(b) {
			return
		}
		b = b[step:]
	}
}

// cleanLabel: a zero-terminated string, UTF-8 or else Latin-1, without
// control characters, at most maxLabel runes.
func cleanLabel(b []byte) string {
	if i := indexZero(b); i >= 0 {
		b = b[:i]
	}
	var s string
	if utf8.Valid(b) {
		s = string(b)
	} else {
		rs := make([]rune, len(b))
		for i, c := range b {
			rs[i] = rune(c)
		}
		s = string(rs)
	}
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	if rs := []rune(s); len(rs) > maxLabel {
		s = strings.TrimSpace(string(rs[:maxLabel]))
	}
	return s
}

func indexZero(b []byte) int {
	for i, c := range b {
		if c == 0 {
			return i
		}
	}
	return -1
}

func marks(cues []cue, labels, notes map[uint32]string, rate uint32, dur float64) []Mark {
	seen := map[uint32]bool{}
	var out []Mark
	for _, c := range cues {
		if seen[c.id] {
			continue
		}
		seen[c.id] = true
		t := float64(c.sample) / float64(rate)
		if dur > 0 && t > dur {
			continue
		}
		l := labels[c.id]
		if l == "" {
			l = notes[c.id]
		}
		out = append(out, Mark{T: float64(int64(t*1000+0.5)) / 1000, Label: l})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].T < out[j].T })
	if len(out) > maxMarks {
		out = out[:maxMarks]
	}
	return out
}

// digits picks the numbers out of a bext date or time: any separator is allowed.
func digits(s string, widths ...int) ([]int, bool) {
	var out []int
	i := 0
	for _, w := range widths {
		for i < len(s) && (s[i] < '0' || s[i] > '9') {
			i++
		}
		if i+w > len(s) {
			return nil, false
		}
		v := 0
		for k := 0; k < w; k++ {
			c := s[i+k]
			if c < '0' || c > '9' {
				return nil, false
			}
			v = v*10 + int(c-'0')
		}
		out = append(out, v)
		i += w
	}
	return out, true
}

// origin joins OriginationDate and OriginationTime; TimeReference (samples
// since midnight) adds the milliseconds when it agrees with them.
func origin(date, clock string, ref uint64, rate uint32) string {
	d, ok := digits(date, 4, 2, 2)
	if !ok {
		return ""
	}
	c, ok := digits(clock, 2, 2, 2)
	if !ok {
		return ""
	}
	if d[1] < 1 || d[1] > 12 || d[2] < 1 || d[2] > 31 || c[0] > 23 || c[1] > 59 || c[2] > 59 {
		return ""
	}
	t := time.Date(d[0], time.Month(d[1]), d[2], c[0], c[1], c[2], 0, time.UTC)
	if t.Day() != d[2] { // 31 February
		return ""
	}
	if rate > 0 && ref > 0 {
		ms := int64(ref * 1000 / uint64(rate))
		sec := int64(c[0]*3600 + c[1]*60 + c[2])
		if ms < 86400*1000 && ms/1000 >= sec-2 && ms/1000 <= sec+2 {
			t = t.Add(time.Duration(ms-sec*1000) * time.Millisecond)
		}
	}
	return t.Format("2006-01-02T15:04:05.000")
}

// Plausible says whether a recorder's start (Origin) may replace the file
// time: not before 2015 (a recorder whose clock reset reports its factory
// date) and within two days of the chosen day or of now. Both sides are
// compared as wall-clock times, which a time zone moves by hours, not days.
func Plausible(origin, day string, now time.Time) bool {
	t, err := time.Parse("2006-01-02T15:04:05.000", origin)
	if err != nil || t.Year() < 2015 {
		return false
	}
	const window = 2 * 24 * time.Hour
	wall := time.Date(now.Year(), now.Month(), now.Day(), now.Hour(), now.Minute(), now.Second(), 0, time.UTC)
	if t.After(wall.Add(window)) {
		return false
	}
	if d, err := time.Parse("2006-01-02", day); err == nil {
		// The night runs from the day's start until its next morning.
		if !t.Before(d.Add(-window)) && !t.After(d.Add(24*time.Hour+window)) {
			return true
		}
	}
	return !t.Before(wall.Add(-window))
}

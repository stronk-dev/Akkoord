package wavmeta

import (
	"bytes"
	"encoding/binary"
	"io"
	"testing"
	"time"
)

// Fixtures are built here, chunk by chunk, so no recorder file is committed.

func chunk(id string, body []byte, pad bool) []byte {
	var b bytes.Buffer
	b.WriteString(id)
	binary.Write(&b, binary.LittleEndian, uint32(len(body)))
	b.Write(body)
	if pad && len(body)%2 == 1 {
		b.WriteByte(0)
	}
	return b.Bytes()
}

func fmtChunk(rate uint32, channels, bits uint16) []byte {
	b := make([]byte, 16)
	align := channels * bits / 8
	binary.LittleEndian.PutUint16(b[0:], 1)
	binary.LittleEndian.PutUint16(b[2:], channels)
	binary.LittleEndian.PutUint32(b[4:], rate)
	binary.LittleEndian.PutUint32(b[8:], rate*uint32(align))
	binary.LittleEndian.PutUint16(b[12:], align)
	binary.LittleEndian.PutUint16(b[14:], bits)
	return chunk("fmt ", b, true)
}

func cueChunk(samples ...uint32) []byte {
	b := make([]byte, 4+24*len(samples))
	binary.LittleEndian.PutUint32(b, uint32(len(samples)))
	for i, s := range samples {
		e := b[4+24*i:]
		binary.LittleEndian.PutUint32(e[0:], uint32(i+1)) // cue id
		binary.LittleEndian.PutUint32(e[4:], s)           // position
		copy(e[8:], "data")
		binary.LittleEndian.PutUint32(e[20:], s) // sample offset
	}
	return chunk("cue ", b, true)
}

// adtlChunk: kind "labl" or "note", by cue id.
func adtlChunk(kind string, texts map[uint32]string) []byte {
	b := []byte("adtl")
	for id := uint32(1); id <= 10; id++ {
		t, ok := texts[id]
		if !ok {
			continue
		}
		body := binary.LittleEndian.AppendUint32(nil, id)
		body = append(append(body, t...), 0)
		b = append(b, chunk(kind, body, true)...)
	}
	return chunk("LIST", b, true)
}

func bextChunk(date, clock string, ref uint64) []byte {
	b := make([]byte, 602)
	copy(b[0:], "Rehearsal take")   // Description: never read
	copy(b[256:], "Field recorder") // Originator: never read
	copy(b[320:], date)
	copy(b[330:], clock)
	binary.LittleEndian.PutUint64(b[338:], ref)
	return chunk("bext", b, true)
}

func riff(chunks ...[]byte) []byte {
	body := []byte("WAVE")
	for _, c := range chunks {
		body = append(body, c...)
	}
	return chunk("RIFF", body, false)
}

func read(b []byte) Meta { return Read(bytes.NewReader(b), int64(len(b))) }

// A Zoom-style file: fmt, data, then the marks after the audio.
func TestCueMarksAfterData(t *testing.T) {
	const rate = 48000
	data := make([]byte, rate*4*10) // 10 s stereo 16-bit
	f := riff(fmtChunk(rate, 2, 16), chunk("data", data, true), cueChunk(rate*7/2, rate*1), adtlChunk("labl", map[uint32]string{1: "Brug"}))
	m := read(f)
	if m.Rate != rate || m.Duration != 10 {
		t.Fatalf("rate %d duration %v", m.Rate, m.Duration)
	}
	want := []Mark{{T: 1}, {T: 3.5, Label: "Brug"}}
	if len(m.Marks) != 2 || m.Marks[0] != want[0] || m.Marks[1] != want[1] {
		t.Fatalf("marks %+v", m.Marks)
	}
	if m.Origin != "" {
		t.Fatalf("origin without bext: %q", m.Origin)
	}
}

// A note stands in for a missing label; markers past the audio are dropped.
func TestNotesAndOutOfRange(t *testing.T) {
	f := riff(fmtChunk(8000, 1, 16), cueChunk(8000, 9999999), adtlChunk("note", map[uint32]string{1: "  te\tsnel  "}), chunk("data", make([]byte, 8000*2*3), true))
	m := read(f)
	if len(m.Marks) != 1 || m.Marks[0] != (Mark{T: 1, Label: "te snel"}) {
		t.Fatalf("marks %+v", m.Marks)
	}
}

// BWF: OriginationDate/Time with TimeReference adding the milliseconds.
func TestBext(t *testing.T) {
	const rate = 48000
	ref := uint64((20*3600+3*60+15)*rate + rate/4) // 20:03:15.250
	f := riff(bextChunk("2026-12-12", "20:03:15", ref), fmtChunk(rate, 2, 24), chunk("data", make([]byte, 600), true))
	if m := read(f); m.Origin != "2026-12-12T20:03:15.250" {
		t.Fatalf("origin %q", m.Origin)
	}
	// Other separators are allowed; a TimeReference that is timecode, not the
	// time of day, is ignored.
	f = riff(bextChunk("2026:12:12", "20.03.15", 12345), fmtChunk(rate, 2, 24), chunk("data", make([]byte, 600), true))
	if m := read(f); m.Origin != "2026-12-12T20:03:15.000" {
		t.Fatalf("origin %q", m.Origin)
	}
	for _, bad := range [][2]string{{"", ""}, {"2026-02-31", "20:00:00"}, {"2026-12-12", "25:00:00"}, {"abcd-ef-gh", "20:00:00"}} {
		f = riff(bextChunk(bad[0], bad[1], 0), fmtChunk(rate, 2, 24), chunk("data", make([]byte, 600), true))
		if m := read(f); m.Origin != "" {
			t.Fatalf("%v: origin %q", bad, m.Origin)
		}
	}
}

// RF64: sizes in ds64, the data chunk's size field 0xFFFFFFFF.
func TestRF64(t *testing.T) {
	const rate = 44100
	data := make([]byte, rate*2*4) // 4 s mono 16-bit
	ds := make([]byte, 28)
	binary.LittleEndian.PutUint64(ds[8:], uint64(len(data)))
	binary.LittleEndian.PutUint64(ds[16:], uint64(len(data)/2))
	var body []byte
	body = append(body, "WAVE"...)
	body = append(body, chunk("ds64", ds, true)...)
	body = append(body, fmtChunk(rate, 1, 16)...)
	dh := chunk("data", nil, false)
	binary.LittleEndian.PutUint32(dh[4:], 0xFFFFFFFF)
	body = append(append(body, dh...), data...)
	body = append(body, cueChunk(rate*2)...)
	body = append(body, bextChunk("2026-12-12", "21:00:00", 0)...)
	f := append([]byte("RF64\xff\xff\xff\xff"), body...)
	m := read(f)
	if m.Duration != 4 || len(m.Marks) != 1 || m.Marks[0].T != 2 || m.Origin != "2026-12-12T21:00:00.000" {
		t.Fatalf("%+v", m)
	}
}

// Odd chunks: padded as RIFF requires, and unpadded as some writers do.
func TestOddPadding(t *testing.T) {
	odd := []byte("abc")
	for _, pad := range []bool{true, false} {
		f := riff(fmtChunk(8000, 1, 8), chunk("junk", odd, pad), cueChunk(4000), adtlChunk("labl", map[uint32]string{1: "Mark"}), chunk("data", make([]byte, 8001), pad))
		m := read(f)
		if len(m.Marks) != 1 || m.Marks[0] != (Mark{T: 0.5, Label: "Mark"}) {
			t.Fatalf("pad %v: %+v", pad, m)
		}
	}
}

// Malformed and truncated files give what can be read and never panic.
func TestMalformed(t *testing.T) {
	good := riff(fmtChunk(8000, 1, 16), cueChunk(8000), chunk("data", make([]byte, 32000), true))
	for _, b := range [][]byte{nil, []byte("RIFF"), []byte("RIFF\x00\x00\x00\x00WAVX"), []byte("OggS\x00\x00\x00\x00WAVE")} {
		if m := read(b); m.Rate != 0 || m.Marks != nil {
			t.Fatalf("%q: %+v", b, m)
		}
	}
	for n := 0; n <= len(good); n += 7 {
		_ = read(good[:n]) // every truncation
	}
	// A cue count far beyond its chunk, an adtl entry overrunning its list,
	// and garbage after the last chunk.
	cue := cueChunk(8000)
	binary.LittleEndian.PutUint32(cue[8:], 1<<30)
	lst := adtlChunk("labl", map[uint32]string{1: "x"})
	binary.LittleEndian.PutUint32(lst[16:], 1<<30)
	f := riff(fmtChunk(8000, 1, 16), cue, lst, chunk("data", make([]byte, 32000), true))
	f = append(f, 0xff, 0, 1, 2, 3, 4, 5, 6, 7, 8)
	m := read(f)
	if len(m.Marks) != 1 || m.Marks[0] != (Mark{T: 1}) {
		t.Fatalf("%+v", m)
	}
	// A data chunk that claims more than the file (a recorder that lost power).
	trunc := riff(fmtChunk(8000, 1, 16), cueChunk(8000))
	dh := chunk("data", nil, false)
	binary.LittleEndian.PutUint32(dh[4:], 1<<31)
	trunc = append(append(trunc, dh...), make([]byte, 16000)...)
	if m := read(trunc); m.Duration != 1 || len(m.Marks) != 1 {
		t.Fatalf("truncated data: %+v", m)
	}
}

// Latin-1 labels are decoded; long ones are cut at the editor's limit.
func TestLabels(t *testing.T) {
	long := bytes.Repeat([]byte("a"), 100)
	f := riff(fmtChunk(8000, 1, 16), cueChunk(0, 8000), adtlChunk("labl", map[uint32]string{1: "Caf\xe9", 2: string(long)}), chunk("data", make([]byte, 32000), true))
	m := read(f)
	if len(m.Marks) != 2 || m.Marks[0].Label != "Café" || len([]rune(m.Marks[1].Label)) != 60 {
		t.Fatalf("%+v", m.Marks)
	}
}

// countingReader records how many bytes were read.
type countingReader struct {
	size int64
	read int64
	tail []byte // the bytes after the data chunk
	head []byte
}

func (c *countingReader) ReadAt(p []byte, off int64) (int, error) {
	c.read += int64(len(p))
	n := 0
	for i := range p {
		o := off + int64(i)
		switch {
		case o < int64(len(c.head)):
			p[i] = c.head[o]
		case o >= c.size-int64(len(c.tail)) && o < c.size:
			p[i] = c.tail[o-(c.size-int64(len(c.tail)))]
		case o >= c.size:
			return n, io.EOF
		default:
			p[i] = 0
		}
		n++
	}
	return n, nil
}

// A six-hour 96 kHz/24-bit stereo RF64 file (about 12 GB) is never read
// whole: only its headers and small chunks.
func TestHugeFileSeeks(t *testing.T) {
	const rate = 96000
	dataLen := uint64(6*3600) * rate * 6
	ds := make([]byte, 28)
	binary.LittleEndian.PutUint64(ds[8:], dataLen)
	head := []byte("RF64\xff\xff\xff\xffWAVE")
	head = append(head, chunk("ds64", ds, true)...)
	head = append(head, fmtChunk(rate, 2, 24)...)
	dh := chunk("data", nil, false)
	binary.LittleEndian.PutUint32(dh[4:], 0xFFFFFFFF)
	head = append(head, dh...)
	tail := append(cueChunk(rate*3600*5), adtlChunk("labl", map[uint32]string{1: "Toegift"})...)
	c := &countingReader{head: head, tail: tail, size: int64(len(head)) + int64(dataLen) + int64(len(tail))}
	m := Read(c, c.size)
	if m.Duration != 6*3600 || len(m.Marks) != 1 || m.Marks[0] != (Mark{T: 5 * 3600, Label: "Toegift"}) {
		t.Fatalf("%+v", m)
	}
	if c.read > 4096 {
		t.Fatalf("read %d bytes", c.read)
	}
}

func TestPlausible(t *testing.T) {
	now := time.Date(2026, 12, 13, 11, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		origin, day string
		ok          bool
	}{
		{"2026-12-12T20:03:15.250", "2026-12-12", true},  // the chosen night
		{"2026-12-13T00:40:00.000", "2026-12-12", true},  // after midnight, same night
		{"2026-12-01T20:00:00.000", "2026-12-01", true},  // uploaded late: the night agrees
		{"2026-12-11T20:00:00.000", "2026-11-01", true},  // the day is wrong, upload agrees
		{"2017-01-01T00:00:00.000", "2026-12-12", false}, // a reset clock
		{"2012-12-12T20:00:00.000", "2012-12-12", false}, // before 2015
		{"2026-11-20T20:00:00.000", "2026-12-12", false}, // a DAW export weeks off
		{"2026-12-20T20:00:00.000", "2026-12-19", false}, // in the future
		{"", "2026-12-12", false},
	} {
		if got := Plausible(c.origin, c.day, now); got != c.ok {
			t.Errorf("%s / %s: %v", c.origin, c.day, got)
		}
	}
}

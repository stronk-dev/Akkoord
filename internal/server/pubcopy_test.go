package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// What a phone or a recorder app may write into a file's container: where
// it was made and on what. Neither may reach a listener outside the band.
const (
	tagLocation = "+52.0907+005.1214/"
	tagDevice   = "Pixel 8 Pro"
	tagPayload  = "AUDIO-PAYLOAD-0123456789-AUDIO-PAYLOAD"
)

func tagMarkers() string { return "loc=" + tagLocation + " dev=" + tagDevice }

// ---------- fixtures, built here so no binary file is committed ----------

func synchsafe(n int) []byte {
	return []byte{byte(n >> 21 & 0x7f), byte(n >> 14 & 0x7f), byte(n >> 7 & 0x7f), byte(n & 0x7f)}
}

func id3v2(text string) []byte {
	frame := append([]byte("TXXX"), 0, 0, 0, 0, 0, 0)
	binary.BigEndian.PutUint32(frame[4:8], uint32(len(text)+1))
	frame = append(frame, 0)
	frame = append(frame, text...)
	return append(append([]byte("ID3\x03\x00\x00"), synchsafe(len(frame))...), frame...)
}

func id3v1(text string) []byte {
	b := make([]byte, 128)
	copy(b, "TAG")
	copy(b[3:], text)
	return b
}

func apeTag(text string) []byte {
	item := make([]byte, 8)
	binary.LittleEndian.PutUint32(item, uint32(len(text)))
	item = append(append(item, "Comment\x00"...), text...)
	foot := make([]byte, 32)
	copy(foot, "APETAGEX")
	binary.LittleEndian.PutUint32(foot[8:], 2000)
	binary.LittleEndian.PutUint32(foot[12:], uint32(len(item)+32))
	binary.LittleEndian.PutUint32(foot[16:], 1)
	return append(item, foot...)
}

func mpegFrames() []byte {
	return append([]byte{0xFF, 0xFB, 0x90, 0x64}, tagPayload...)
}

func fixtureMP3() []byte {
	b := id3v2(tagMarkers())
	b = append(b, mpegFrames()...)
	b = append(b, apeTag(tagMarkers())...)
	return append(b, id3v1(tagDevice+" "+tagLocation[:10])...)
}

func fixtureAAC() []byte {
	b := append([]byte{0xFF, 0xF1, 0x50, 0x80, 0x02, 0x1F, 0xFC}, tagPayload...)
	return append(b, id3v1(tagDevice+" "+tagLocation[:10])...)
}

func flacBlock(typ byte, last bool, body []byte) []byte {
	h := []byte{typ, byte(len(body) >> 16), byte(len(body) >> 8), byte(len(body))}
	if last {
		h[0] |= 0x80
	}
	return append(h, body...)
}

func vorbisComments(prefix string, comments ...string) []byte {
	b := []byte(prefix)
	vendor := "recorder " + tagDevice
	b = binary.LittleEndian.AppendUint32(b, uint32(len(vendor)))
	b = append(b, vendor...)
	b = binary.LittleEndian.AppendUint32(b, uint32(len(comments)))
	for _, c := range comments {
		b = binary.LittleEndian.AppendUint32(b, uint32(len(c)))
		b = append(b, c...)
	}
	return b
}

func fixtureFLAC() []byte {
	b := []byte("fLaC")
	b = append(b, flacBlock(0, false, make([]byte, 34))...)
	b = append(b, flacBlock(4, false, vorbisComments("", "LOCATION="+tagLocation, "DEVICE="+tagDevice))...)
	b = append(b, flacBlock(6, true, []byte("picture taken at "+tagLocation))...)
	b = append(b, 0xFF, 0xF8)
	b = append(b, tagPayload...)
	return append(b, id3v1(tagDevice)...)
}

func fixtureWAV() []byte {
	chunk := func(id string, body []byte) []byte {
		c := append([]byte(id), 0, 0, 0, 0)
		binary.LittleEndian.PutUint32(c[4:], uint32(len(body)))
		c = append(c, body...)
		if len(body)%2 == 1 {
			c = append(c, 0)
		}
		return c
	}
	fmtBody := make([]byte, 16)
	binary.LittleEndian.PutUint16(fmtBody, 1)
	binary.LittleEndian.PutUint16(fmtBody[2:], 1)
	binary.LittleEndian.PutUint32(fmtBody[4:], 8000)
	body := []byte("WAVE")
	body = append(body, chunk("bext", []byte("originator "+tagDevice))...)
	body = append(body, chunk("fmt ", fmtBody)...)
	body = append(body, chunk("LIST", []byte("INFOICMT"+tagLocation))...)
	body = append(body, chunk("data", []byte(tagPayload))...)
	body = append(body, chunk("id3 ", id3v2(tagMarkers()))...)
	out := append([]byte("RIFF"), 0, 0, 0, 0)
	binary.LittleEndian.PutUint32(out[4:], uint32(len(body)))
	return append(out, body...)
}

func box(typ string, parts ...[]byte) []byte {
	body := bytes.Join(parts, nil)
	b := make([]byte, 8, 8+len(body))
	binary.BigEndian.PutUint32(b, uint32(8+len(body)))
	copy(b[4:], typ)
	return append(b, body...)
}

func fixtureM4A() []byte {
	mvhd := box("mvhd", make([]byte, 100))
	trak := box("trak", box("tkhd", make([]byte, 84)), box("udta", box("name", []byte(tagDevice))))
	udta := box("udta", box("\xa9xyz", []byte(tagLocation)), box("meta", make([]byte, 4), box("ilst", box("\xa9too", []byte(tagDevice)))))
	meta := box("meta", make([]byte, 4), box("keys", []byte("com.apple.quicktime.location.ISO6709")), box("ilst", []byte(tagLocation)))
	return bytes.Join([][]byte{box("ftyp", []byte("M4A \x00\x00\x00\x00M4A isom")), box("moov", mvhd, trak, udta, meta), box("mdat", []byte(tagPayload))}, nil)
}

// ebml writes one element with a size of 8 bytes (or unknown).
func ebml(id uint32, body []byte, unknown bool) []byte {
	var b []byte
	switch {
	case id > 0xFFFFFF:
		b = binary.BigEndian.AppendUint32(nil, id)
	case id > 0xFFFF:
		b = []byte{byte(id >> 16), byte(id >> 8), byte(id)}
	case id > 0xFF:
		b = []byte{byte(id >> 8), byte(id)}
	default:
		b = []byte{byte(id)}
	}
	if unknown {
		return append(append(b, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF), body...)
	}
	size := binary.BigEndian.AppendUint64(nil, uint64(len(body)))
	size[0] = 0x01
	return append(append(b, size...), body...)
}

func fixtureWebM() []byte {
	head := ebml(0x1A45DFA3, ebml(0x4282, []byte("webm"), false), false)
	info := ebml(0x1549A966, bytes.Join([][]byte{
		ebml(0x2AD7B1, []byte{0x0F, 0x42, 0x40}, false),
		ebml(0x4D80, []byte(tagDevice+" muxer"), false),
		ebml(0x5741, []byte(tagDevice+" recorder"), false),
		ebml(0x7BA9, []byte("Opname bij "+tagLocation), false),
		ebml(0x4461, make([]byte, 8), false),
	}, nil), false)
	tracks := ebml(0x1654AE6B, ebml(0xAE, bytes.Join([][]byte{ebml(0xD7, []byte{1}, false), ebml(0x536E, []byte(tagDevice+" mic"), false), ebml(0x86, []byte("A_OPUS"), false)}, nil), false), false)
	cluster := ebml(0x1F43B675, bytes.Join([][]byte{ebml(0xE7, []byte{0}, false), ebml(0xA3, append([]byte{0x81, 0, 0, 0x80}, tagPayload...), false)}, nil), true)
	tags := ebml(0x1254C367, ebml(0x7373, ebml(0x67C8, bytes.Join([][]byte{ebml(0x45A3, []byte("LOCATION"), false), ebml(0x4487, []byte(tagLocation), false)}, nil), false), false), false)
	cluster2 := ebml(0x1F43B675, ebml(0xE7, []byte{1}, false), false)
	segment := ebml(0x18538067, bytes.Join([][]byte{info, tracks, cluster, tags, cluster2}, nil), true)
	return append(head, segment...)
}

// oggPages lays packets out in pages of at most maxSeg lacing values each.
func oggPages(serial uint32, packets [][]byte, maxSeg int, newPage map[int]bool) []byte {
	var out []byte
	seq := uint32(0)
	var segs []byte
	var body []byte
	cont := false
	flush := func(last bool, granule uint64, nextCont bool) {
		if len(segs) == 0 {
			return
		}
		h := make([]byte, 27)
		copy(h, "OggS")
		if cont {
			h[5] |= 1
		}
		if seq == 0 {
			h[5] |= 2
		}
		if last {
			h[5] |= 4
		}
		binary.LittleEndian.PutUint64(h[6:], granule)
		binary.LittleEndian.PutUint32(h[14:], serial)
		binary.LittleEndian.PutUint32(h[18:], seq)
		h[26] = byte(len(segs))
		page := append(append(h, segs...), body...)
		binary.LittleEndian.PutUint32(page[22:], oggCRC(page))
		out = append(out, page...)
		seq++
		segs, body, cont = nil, nil, nextCont
	}
	for i, p := range packets {
		if newPage[i] {
			flush(false, 0, false)
		}
		rest := p
		for {
			n := min(len(rest), 255)
			segs = append(segs, byte(n))
			body = append(body, rest[:n]...)
			rest = rest[n:]
			done := n < 255
			if len(segs) == maxSeg {
				flush(false, 0, !done)
			}
			if done {
				break
			}
		}
	}
	flush(true, 960, false)
	return out
}

func fixtureOpus() []byte {
	head := append([]byte("OpusHead\x01\x02"), make([]byte, 9)...)
	tags := vorbisComments("OpusTags", "LOCATION="+tagLocation, "ENCODER="+tagDevice, strings.Repeat("PAD", 300))
	return oggPages(7, [][]byte{head, tags, []byte(tagPayload)}, 2, map[int]bool{1: true, 2: true})
}

func fixtureVorbis() []byte {
	id := append([]byte("\x01vorbis"), make([]byte, 23)...)
	comment := append(vorbisComments("\x03vorbis", "LOCATION="+tagLocation, "ENCODER="+tagDevice), 1)
	setup := append([]byte("\x05vorbis"), bytes.Repeat([]byte{0x42}, 40)...)
	return oggPages(9, [][]byte{id, comment, setup, []byte(tagPayload)}, 255, map[int]bool{1: true, 3: true})
}

// ---------- the checks ----------

func cleaned(t *testing.T, in []byte) ([]byte, error) {
	t.Helper()
	dst, err := os.CreateTemp(t.TempDir(), "out")
	if err != nil {
		t.Fatal(err)
	}
	defer dst.Close()
	if err := cleanAudio(bytes.NewReader(in), int64(len(in)), dst); err != nil {
		return nil, err
	}
	return os.ReadFile(dst.Name())
}

func noTags(t *testing.T, what string, b []byte) {
	t.Helper()
	for _, never := range []string{tagLocation, tagDevice, tagLocation[:10]} {
		if bytes.Contains(b, []byte(never)) {
			t.Errorf("%s still carries %q", what, never)
		}
	}
	if !bytes.Contains(b, []byte(tagPayload)) {
		t.Errorf("%s lost its audio", what)
	}
}

// Every container Akkoord accepts loses its location, device and maker tags
// without ffmpeg; the audio itself stays byte for byte, and the result is
// still a well-formed file of the same kind.
func TestCleanAudioFormats(t *testing.T) {
	for name, in := range map[string][]byte{
		"mp3": fixtureMP3(), "aac": fixtureAAC(), "flac": fixtureFLAC(), "wav": fixtureWAV(),
		"m4a": fixtureM4A(), "webm": fixtureWebM(), "opus": fixtureOpus(), "vorbis": fixtureVorbis(),
		"mp3 with junk before the first frame": append(append(id3v2(tagMarkers()), "\x00\x00junk"...), append(mpegFrames(), id3v1(tagDevice)...)...),
	} {
		t.Run(name, func(t *testing.T) {
			if !bytes.Contains(in, []byte(tagLocation[:10])) || !bytes.Contains(in, []byte(tagDevice)) {
				t.Fatal("the fixture carries no location")
			}
			out, err := cleaned(t, in)
			if err != nil {
				t.Fatalf("clean: %v", err)
			}
			noTags(t, name, out)
			switch name {
			case "mp3":
				if !bytes.HasPrefix(out, []byte{0xFF, 0xFB}) {
					t.Errorf("mp3 does not start at its first frame: % x", out[:4])
				}
			case "flac":
				if !bytes.HasPrefix(out, []byte("fLaC\x00")) || out[4+4+34] != 1 {
					t.Errorf("flac blocks: % x", out[:4+4+34+1])
				}
			case "wav":
				if string(out[:4]) != "RIFF" || int(binary.LittleEndian.Uint32(out[4:])) != len(out)-8 || !bytes.Contains(out, []byte("fmt ")) {
					t.Errorf("wav header: % x", out[:12])
				}
			case "m4a", "webm":
				if len(out) != len(in) {
					t.Errorf("%s changed length %d → %d (tags are blanked in place)", name, len(in), len(out))
				}
			case "opus", "vorbis":
				pkts := oggCheck(t, out)
				prefix := map[string]string{"opus": "OpusTags", "vorbis": "\x03vorbis"}[name]
				if len(pkts) < 2 || !strings.HasPrefix(string(pkts[1]), prefix) || binary.LittleEndian.Uint32(pkts[1][len(prefix):]) != 0 || binary.LittleEndian.Uint32(pkts[1][len(prefix)+4:]) != 0 {
					t.Errorf("%s comment header not empty: %q", name, pkts[1])
				}
				if name == "vorbis" && (len(pkts) < 3 || !strings.HasPrefix(string(pkts[2]), "\x05vorbis")) {
					t.Error("vorbis setup header lost")
				}
			}
		})
	}
	// Something that is not one of them is refused, not passed on.
	for name, in := range map[string][]byte{"junk": []byte("not an audio file at all, just words"), "ogg flac": oggPages(3, [][]byte{[]byte("\x7fFLAC\x01\x00"), vorbisComments("\x84", "LOCATION="+tagLocation)}, 255, nil)} {
		if _, err := cleaned(t, in); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

// oggCheck verifies every page's checksum and returns the packets.
func oggCheck(t *testing.T, b []byte) [][]byte {
	t.Helper()
	var pkts [][]byte
	var cur []byte
	for off := 0; off < len(b); {
		if string(b[off:off+4]) != "OggS" {
			t.Fatalf("no page at %d", off)
		}
		n := int(b[off+26])
		lace := b[off+27 : off+27+n]
		size := 27 + n
		for _, v := range lace {
			size += int(v)
		}
		page := append([]byte(nil), b[off:off+size]...)
		want := binary.LittleEndian.Uint32(page[22:])
		if got := oggCRC(page); got != want {
			t.Errorf("page at %d: crc %08x, want %08x", off, want, got)
		}
		pos := off + 27 + n
		for _, v := range lace {
			cur = append(cur, b[pos:pos+int(v)]...)
			pos += int(v)
			if v < 255 {
				pkts, cur = append(pkts, cur), nil
			}
		}
		off += size
	}
	return pkts
}

// The public routes of a release, of a take on the band page and of a
// share link serve a copy without the tags; the band's own recording route
// still serves the original. The copy is made once and kept beside the
// original as a derived file; it goes when the recording goes.
func TestPublicAudioWithoutTags(t *testing.T) {
	f := newPublicFixture(t)
	matches, _ := filepath.Glob(filepath.Join(f.dir, itoa(f.take)+".*"))
	var orig string
	for _, m := range matches {
		if takeNamePattern.MatchString(filepath.Base(m)) {
			orig = m
		}
	}
	if !strings.HasSuffix(orig, ".webm") {
		t.Fatalf("take file = %q", orig)
	}
	tagged := fixtureWebM()
	if err := os.WriteFile(orig, tagged, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.DB.Exec("UPDATE recordings SET size=? WHERE id=?", len(tagged), f.take); err != nil {
		t.Fatal(err)
	}
	f.jobs.s.ff = tools{} // a server without ffmpeg: the strip is pure Go
	base := f.ts.URL
	_, page, _ := pubGet(t, base+f.pub, nil)
	links := srcRe.FindAllStringSubmatch(page, -1)
	if len(links) != 2 {
		t.Fatalf("links = %v", links)
	}
	for _, l := range links {
		u := strings.ReplaceAll(l[1], "&amp;", "&")
		code, body, _ := pubGet(t, base+u, nil)
		if code != 200 {
			t.Fatalf("%s = %d %s", u, code, body)
		}
		noTags(t, u, []byte(body))
		if code, part, _ := pubGet(t, base+u, map[string]string{"Range": "bytes=4-13"}); code != 206 || part != body[4:14] {
			t.Errorf("%s range = %d %q", u, code, part)
		}
	}
	// The take, marked public on the band page.
	want(t, f.a.do("PUT", "/api/band/page/takes/"+itoa(f.take), map[string]any{"public": true, "own_work": true, "pinned": true}, nil), 204)
	_, bandPage, _ := pubGet(t, base+"/p/"+f.slug, nil)
	src := regexp.MustCompile(`<audio[^>]* src="(/p/[^"]+/take/[^"]+)"`).FindStringSubmatch(bandPage)
	if src == nil {
		t.Fatal("no take on the band page")
	}
	code, body, _ := pubGet(t, base+strings.ReplaceAll(src[1], "&amp;", "&"), nil)
	if code != 200 {
		t.Fatalf("take = %d", code)
	}
	noTags(t, "band page take", []byte(body))
	// The feed's enclosure gives the size of what it serves.
	_, feed, _ := pubGet(t, base+"/p/"+f.slug+"/feed.rss", nil)
	if !strings.Contains(feed, `length="`+itoa(int64(len(body)))+`"`) {
		t.Errorf("enclosure length is not the public copy's %d", len(body))
	}
	// The band's own route: the original, tags and all.
	code, own, _ := f.a.raw("GET", "/api/recordings/"+itoa(f.take)+"/audio", nil, nil)
	if code != 200 || !bytes.Equal(own, tagged) {
		t.Fatalf("member route = %d, original %v", code, bytes.Equal(own, tagged))
	}
	// One derived copy, counted as such by the storage check.
	copyPath := filepath.Join(f.dir, itoa(f.take)+".pub.webm")
	if _, err := os.Stat(copyPath); err != nil {
		t.Fatalf("no public copy: %v", err)
	}
	if !derivedAudio.MatchString(filepath.Base(copyPath)) {
		t.Error("the public copy is not a derived file")
	}
	rec, err := f.st.Recording(context.Background(), f.ws, f.take)
	if err != nil {
		t.Fatal(err)
	}
	paths := f.jobs.s.recordingFiles(rec, true)
	found := false
	for _, p := range paths {
		found = found || p == copyPath
	}
	if !found {
		t.Errorf("recordingFiles misses the public copy: %v", paths)
	}
	// A file the strip cannot read is refused on public routes, never sent as it is.
	if err := os.WriteFile(orig, []byte("this is not a webm file at all"), 0o600); err != nil {
		t.Fatal(err)
	}
	os.Remove(copyPath)
	f.st.DB.Exec("UPDATE recordings SET size=30 WHERE id=?", f.take)
	if code, body, _ := pubGet(t, base+strings.ReplaceAll(src[1], "&amp;", "&"), nil); code != 415 || strings.Contains(body, "not a webm") {
		t.Errorf("unreadable file = %d %q", code, body)
	}
}

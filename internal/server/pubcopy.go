package server

// The public copy of a recording (W83): what a listener outside the band
// receives is the uploaded audio without its container tags, because a
// phone or recorder app may write where and on what a file was made into
// them. The copy is made once, on the app host, in pure Go for every
// container Akkoord accepts (sniffAudio), and kept beside the original as a
// derived file "{id}.pub.{ext}" (regenerable, removed with the recording
// or when its audio is replaced, backed up like the other derived files).
// The audio itself is never re-encoded. When the walk cannot read a file, a
// configured ffmpeg remuxes it without metadata; without ffmpeg the public
// route refuses it (415) rather than send the original. The band's own
// recording route keeps serving the original.

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

var errNoPublicCopy = errors.New("this recording cannot be shared without its hidden tags")

// pubSource is one original whose public copy is kept at dst.
type pubSource struct {
	lock int64 // the recording lock that also guards replacing the original
	ext  string
	dst  string
	open func(context.Context) (io.ReadSeekCloser, error)
}

func (s *server) recPublic(rec store.Recording) pubSource {
	return pubSource{lock: rec.ID, ext: rec.Ext, dst: s.derivedPath(rec.ID, "pub."+rec.Ext),
		open: func(ctx context.Context) (io.ReadSeekCloser, error) { return s.original(ctx, rec.ID, rec.Ext) }}
}

// publicSize is the size a public route serves for rec, once its copy exists.
func (s *server) publicSize(rec store.Recording) int64 {
	if s.recDir == "" || rec.ID == 0 {
		return rec.Size
	}
	if fi, err := os.Stat(s.recPublic(rec).dst); err == nil {
		return fi.Size()
	}
	return rec.Size
}

// publicCopy opens the public copy of p, making it first when needed.
func (s *server) publicCopy(ctx context.Context, p pubSource) (*os.File, error) {
	if f, err := os.Open(p.dst); err == nil {
		return f, nil
	}
	// installTake holds this lock while it replaces the original and drops
	// its derived files, so a copy is never made from a replaced file.
	unlock := s.recLocks.lock(p.lock)
	defer unlock()
	if f, err := os.Open(p.dst); err == nil {
		return f, nil
	}
	src, err := p.open(ctx)
	if err != nil {
		return nil, err
	}
	defer src.Close()
	size, err := src.Seek(0, io.SeekEnd)
	if err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(p.dst), ".pub-*")
	if err != nil {
		return nil, err
	}
	defer func() { tmp.Close(); os.Remove(tmp.Name()) }()
	if err := cleanAudio(readerAt(src), size, tmp); err != nil {
		if s.ff.ffmpeg == "" {
			slog.Warn("public copy refused", "ext", p.ext, "err", err)
			return nil, errNoPublicCopy
		}
		if err := s.ffPublicCopy(ctx, src, p.ext, tmp); err != nil {
			slog.Warn("public copy refused", "ext", p.ext, "err", err)
			return nil, errNoPublicCopy
		}
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp.Name(), p.dst); err != nil {
		return nil, err
	}
	return os.Open(p.dst)
}

// ffPublicCopy remuxes src without metadata into tmp (stream copy, the
// first audio stream only).
func (s *server) ffPublicCopy(ctx context.Context, src io.ReadSeeker, ext string, tmp *os.File) error {
	format := map[string]string{"mp3": "mp3", "flac": "flac", "ogg": "ogg", "wav": "wav", "m4a": "ipod", "webm": "webm", "aac": "adts"}[ext]
	if format == "" {
		return errors.New("unknown container")
	}
	in, err := os.CreateTemp(filepath.Dir(tmp.Name()), ".pub-*")
	if err != nil {
		return err
	}
	defer func() { in.Close(); os.Remove(in.Name()) }()
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return err
	}
	if _, err := io.Copy(in, src); err != nil {
		return err
	}
	in.Close()
	cctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(cctx, s.ff.ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
		"-i", in.Name(), "-map", "0:a:0", "-c", "copy", "-map_metadata", "-1", "-map_chapters", "-1", "-f", format, "-y", tmp.Name())
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("ffmpeg: %w: %.200s", err, out)
	}
	return nil
}

// servePublicFile serves an opened public copy, or the refusal.
func servePublicFile(w http.ResponseWriter, r *http.Request, f *os.File, err error, mime string, mod time.Time) {
	if errors.Is(err, errNoPublicCopy) {
		writeErr(w, http.StatusUnsupportedMediaType, err.Error())
		return
	}
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "private, no-store")
	if w.Header().Get("Content-Disposition") == "" {
		w.Header().Set("Content-Disposition", "inline")
	}
	http.ServeContent(w, r, "", mod, f)
}

// ---------- the strip, pure Go ----------

// cleanAudio writes the audio of src to dst without its container tags:
// ID3v2, APEv2 and ID3v1 around MPEG and ADTS audio and FLAC; FLAC
// metadata blocks other than STREAMINFO and SEEKTABLE; WAV chunks other
// than fmt and data; MP4 udta, meta, uuid, XMP and location boxes; the
// Ogg Opus and Vorbis comment header; Matroska tags, attachments,
// chapters, titles, dates, muxing and writing apps and track names. It
// refuses what it cannot read.
func cleanAudio(src io.ReaderAt, size int64, dst *os.File) error {
	start, end := tagBounds(src, size)
	head := make([]byte, 12)
	n, _ := src.ReadAt(head, start)
	head = head[:n]
	has := func(off int, sig string) bool {
		return len(head) >= off+len(sig) && string(head[off:off+len(sig)]) == sig
	}
	section := func(from, to int64) error {
		if to <= from {
			return errors.New("no audio")
		}
		_, err := io.Copy(dst, io.NewSectionReader(src, from, to-from))
		return err
	}
	switch {
	case has(0, "fLaC"):
		if err := section(start, end); err != nil {
			return err
		}
		return blankFLAC(dst)
	case has(0, "RIFF") && has(8, "WAVE"):
		view, err := strippedAudio(io.NewSectionReader(src, start, size-start), "wav", size-start)
		if err != nil {
			return err
		}
		_, err = io.Copy(dst, view)
		return err
	case has(0, "OggS"):
		if err := section(start, size); err != nil {
			return err
		}
		return blankOgg(dst)
	case has(4, "ftyp"):
		if err := section(start, size); err != nil {
			return err
		}
		_, err := blankMovMeta(dst.Name())
		return err
	case has(0, "\x1a\x45\xdf\xa3"):
		if err := section(start, size); err != nil {
			return err
		}
		return blankMatroska(dst)
	case len(head) >= 2 && head[0] == 0xFF && head[1]&0xE0 == 0xE0, // MPEG audio or ADTS frames
		start > 0: // after ID3v2 tags (an mp3 by its sniff), even when junk precedes the first frame
		return section(start, end)
	}
	return errors.New("unknown container")
}

// tagBounds: where the audio starts after leading ID3v2 tags, and where it
// ends before trailing ID3v1, APEv2 and appended ID3v2 tags.
func tagBounds(at io.ReaderAt, size int64) (start, end int64) {
	end = size
	head := make([]byte, 10)
	for start+10 <= end {
		if _, err := at.ReadAt(head, start); err != nil || string(head[:3]) != "ID3" {
			break
		}
		n := int64(head[6]&0x7f)<<21 | int64(head[7]&0x7f)<<14 | int64(head[8]&0x7f)<<7 | int64(head[9]&0x7f)
		start += 10 + n
		if head[5]&0x10 != 0 { // footer present
			start += 10
		}
	}
	for changed := true; changed && end > start; {
		changed = false
		if end-start >= 128 {
			tail := make([]byte, 3)
			if _, err := at.ReadAt(tail, end-128); err == nil && string(tail) == "TAG" {
				end, changed = end-128, true
				continue
			}
		}
		if end-start >= 32 {
			ape := make([]byte, 32)
			if _, err := at.ReadAt(ape, end-32); err == nil && string(ape[:8]) == "APETAGEX" {
				n := int64(binary.LittleEndian.Uint32(ape[12:16]))
				if binary.LittleEndian.Uint32(ape[20:24])&(1<<31) != 0 {
					n += 32 // a header too
				}
				if n >= 32 && n <= end-start {
					end, changed = end-n, true
					continue
				}
			}
		}
		if end-start >= 20 {
			foot := make([]byte, 10)
			if _, err := at.ReadAt(foot, end-10); err == nil && string(foot[:3]) == "3DI" {
				n := 20 + (int64(foot[6]&0x7f)<<21 | int64(foot[7]&0x7f)<<14 | int64(foot[8]&0x7f)<<7 | int64(foot[9]&0x7f))
				if n <= end-start {
					end, changed = end-n, true
				}
			}
		}
	}
	if start > end {
		start = end
	}
	return start, end
}

// zeroAt overwrites n bytes at off with zeros.
func zeroAt(f *os.File, off, n int64) error {
	if n <= 0 {
		return nil
	}
	zero := make([]byte, min(n, 64<<10))
	for p := off; p < off+n; p += int64(len(zero)) {
		if _, err := f.WriteAt(zero[:min(int64(len(zero)), off+n-p)], p); err != nil {
			return err
		}
	}
	return nil
}

// blankFLAC turns every metadata block but STREAMINFO and SEEKTABLE into
// zeroed PADDING, in place.
func blankFLAC(f *os.File) error {
	st, err := f.Stat()
	if err != nil {
		return err
	}
	size := st.Size()
	h := make([]byte, 4)
	for off, first := int64(4), true; ; first = false {
		if off+4 > size {
			return errors.New("flac: metadata runs past the end")
		}
		if _, err := f.ReadAt(h, off); err != nil {
			return err
		}
		last, typ := h[0]&0x80 != 0, h[0]&0x7f
		n := int64(h[1])<<16 | int64(h[2])<<8 | int64(h[3])
		if typ == 127 || first && typ != 0 || off+4+n > size {
			return errors.New("flac: bad metadata block")
		}
		if typ != 0 && typ != 1 && typ != 3 {
			if _, err := f.WriteAt([]byte{h[0]&0x80 | 1}, off); err != nil {
				return err
			}
			if err := zeroAt(f, off+4, n); err != nil {
				return err
			}
		}
		off += 4 + n
		if last {
			return nil
		}
	}
}

// ---------- Ogg ----------

var oggTable = func() (t [256]uint32) {
	for i := range t {
		r := uint32(i) << 24
		for range 8 {
			if r&0x80000000 != 0 {
				r = r<<1 ^ 0x04c11db7
			} else {
				r <<= 1
			}
		}
		t[i] = r
	}
	return t
}()

// oggCRC is a page's checksum, computed with its checksum field as zero.
func oggCRC(page []byte) uint32 {
	var crc uint32
	for i, b := range page {
		if i >= 22 && i < 26 {
			b = 0
		}
		crc = crc<<8 ^ oggTable[byte(crc>>24)^b]
	}
	return crc
}

type span struct{ off, n int64 }

// readSpans fills b from the start of the spans; it returns how much it read.
func readSpans(f *os.File, spans []span, b []byte) (int, error) {
	at := 0
	for _, p := range spans {
		if at == len(b) {
			break
		}
		n := min(int(p.n), len(b)-at)
		if _, err := f.ReadAt(b[at:at+n], p.off); err != nil {
			return at, err
		}
		at += n
	}
	return at, nil
}

// blankOgg empties the comment header of every Opus or Vorbis stream in
// the file, in place: the same length, the vendor and every comment
// zeroed (Opus: trailing zeros are padding; Vorbis: after the framing
// bit), and the checksums of the pages it spans written again. Chained
// streams each get theirs emptied; a multiplexed file or another codec is
// refused.
func blankOgg(f *os.File) error {
	st, err := f.Stat()
	if err != nil {
		return err
	}
	size := st.Size()
	var (
		serial              uint32
		active, ended, done bool
		packet              int
		codec               string
		first, comment      []span
		pages               []int64
		hdr                 = make([]byte, 27)
		lace                = make([]byte, 255)
	)
	finish := func() error {
		var total int64
		for _, p := range comment {
			total += p.n
		}
		prefix := map[string]string{"opus": "OpusTags", "vorbis": "\x03vorbis"}[codec]
		got := make([]byte, min(total, int64(len(prefix))))
		if _, err := readSpans(f, comment, got); err != nil {
			return err
		}
		if total < int64(len(prefix))+9 || string(got) != prefix {
			return errors.New("ogg: bad comment header")
		}
		repl := make([]byte, total)
		copy(repl, prefix)
		if codec == "vorbis" {
			repl[len(prefix)+8] = 1 // empty vendor, no comments, the framing bit
		}
		var at int64
		for _, p := range comment {
			if _, err := f.WriteAt(repl[at:at+p.n], p.off); err != nil {
				return err
			}
			at += p.n
		}
		for _, off := range pages {
			if err := rewriteOggCRC(f, off); err != nil {
				return err
			}
		}
		done = true
		return nil
	}
	for off := int64(0); off < size; {
		if _, err := f.ReadAt(hdr, off); err != nil || string(hdr[:4]) != "OggS" || hdr[4] != 0 {
			return errors.New("ogg: no page")
		}
		typ, ser, nseg := hdr[5], binary.LittleEndian.Uint32(hdr[14:18]), int(hdr[26])
		if _, err := f.ReadAt(lace[:nseg], off+27); err != nil {
			return errors.New("ogg: short page")
		}
		if typ&2 != 0 { // a new logical stream
			if active && (!ended || !done) {
				return errors.New("ogg: multiplexed streams or a stream without its comment header")
			}
			serial, active, ended, done, packet, codec, first, comment, pages = ser, true, false, false, 0, "", nil, nil, nil
		} else if !active || ser != serial {
			return errors.New("ogg: multiplexed streams")
		}
		pos := off + 27 + int64(nseg)
		for _, v := range lace[:nseg] {
			n := int64(v)
			if pos+n > size {
				return errors.New("ogg: short page")
			}
			switch packet {
			case 0:
				first = append(first, span{pos, n})
			case 1:
				comment = append(comment, span{pos, n})
				if len(pages) == 0 || pages[len(pages)-1] != off {
					pages = append(pages, off)
				}
			}
			pos += n
			if v == 255 {
				continue
			}
			switch packet {
			case 0:
				id := make([]byte, 8)
				m, _ := readSpans(f, first, id)
				switch {
				case m >= 8 && string(id) == "OpusHead":
					codec = "opus"
				case m >= 7 && string(id[:7]) == "\x01vorbis":
					codec = "vorbis"
				default:
					return errors.New("ogg: neither Opus nor Vorbis")
				}
			case 1:
				if err := finish(); err != nil {
					return err
				}
			}
			packet++
		}
		if typ&4 != 0 {
			ended = true
		}
		off = pos
	}
	if !active || !done {
		return errors.New("ogg: no comment header")
	}
	return nil
}

func rewriteOggCRC(f *os.File, off int64) error {
	hdr := make([]byte, 27)
	if _, err := f.ReadAt(hdr, off); err != nil {
		return err
	}
	nseg := int(hdr[26])
	lace := make([]byte, nseg)
	if _, err := f.ReadAt(lace, off+27); err != nil {
		return err
	}
	n := 27 + nseg
	for _, v := range lace {
		n += int(v)
	}
	page := make([]byte, n)
	if _, err := f.ReadAt(page, off); err != nil {
		return err
	}
	binary.LittleEndian.PutUint32(page[22:], oggCRC(page))
	_, err := f.WriteAt(page[22:26], off+22)
	return err
}

// ---------- Matroska and WebM ----------

const (
	mkvEBML        = 0x1A45DFA3
	mkvSegment     = 0x18538067
	mkvSeekHead    = 0x114D9B74
	mkvInfo        = 0x1549A966
	mkvTracks      = 0x1654AE6B
	mkvTrackEntry  = 0xAE
	mkvCluster     = 0x1F43B675
	mkvCues        = 0x1C53BB6B
	mkvTags        = 0x1254C367
	mkvAttachments = 0x1941A469
	mkvChapters    = 0x1043A770
	mkvCRC         = 0xBF
	mkvVoid        = 0xEC
)

// mkvTop: the elements that end an unknown-sized cluster.
var mkvTop = map[uint32]bool{mkvEBML: true, mkvSegment: true, mkvSeekHead: true, mkvInfo: true, mkvTracks: true, mkvCluster: true, mkvCues: true, mkvTags: true, mkvAttachments: true, mkvChapters: true}

type mkvElem struct {
	id             uint32
	off, body, end int64
	unknown        bool
}

type mkvFile struct {
	f    *os.File
	size int64
}

// read reads the element header at off inside a parent ending at limit.
func (m mkvFile) read(off, limit int64) (mkvElem, error) {
	var b [12]byte
	n, _ := m.f.ReadAt(b[:], off)
	if n < 2 {
		return mkvElem{}, errors.New("mkv: short element")
	}
	il := 1
	for il <= 4 && b[0]&(0x80>>(il-1)) == 0 {
		il++
	}
	if il > 4 || n < il+1 {
		return mkvElem{}, errors.New("mkv: bad id")
	}
	var id uint32
	for _, c := range b[:il] {
		id = id<<8 | uint32(c)
	}
	s := b[il]
	sl := 1
	for sl <= 8 && s&(0x80>>(sl-1)) == 0 {
		sl++
	}
	if sl > 8 || n < il+sl {
		return mkvElem{}, errors.New("mkv: bad size")
	}
	v := uint64(s & (0xFF >> sl))
	all := v == uint64(0xFF>>sl)
	for _, c := range b[il+1 : il+sl] {
		v = v<<8 | uint64(c)
		all = all && c == 0xFF
	}
	e := mkvElem{id: id, off: off, body: off + int64(il+sl), unknown: all}
	if all {
		e.end = limit
		return e, nil
	}
	if v > uint64(m.size) || e.body+int64(v) > limit {
		return mkvElem{}, errors.New("mkv: element runs past its parent")
	}
	e.end = e.body + int64(v)
	return e, nil
}

// void overwrites the whole element with a Void element of the same length.
func (m mkvFile) void(e mkvElem) error {
	n := e.end - e.off
	var h []byte
	if n-2 <= 126 {
		h = []byte{mkvVoid, 0x80 | byte(n-2)}
	} else {
		h = binary.BigEndian.AppendUint64([]byte{mkvVoid}, uint64(n-9))
		h[1] = 0x01
	}
	if _, err := m.f.WriteAt(h, e.off); err != nil {
		return err
	}
	return zeroAt(m.f, e.off+int64(len(h)), n-int64(len(h)))
}

// children voids a master's children named in drop and walks those named
// in descend the same way; a master that changed loses its checksum.
func (m mkvFile) children(from, end int64, drop map[uint32]bool, descend map[uint32]map[uint32]bool) (bool, error) {
	changed := false
	var crc *mkvElem
	for off := from; off < end; {
		e, err := m.read(off, end)
		if err != nil || e.unknown {
			return false, errors.New("mkv: bad child")
		}
		switch {
		case drop[e.id]:
			if err := m.void(e); err != nil {
				return false, err
			}
			changed = true
		case descend[e.id] != nil:
			c, err := m.children(e.body, e.end, descend[e.id], nil)
			if err != nil {
				return false, err
			}
			changed = changed || c
		case e.id == mkvCRC:
			x := e
			crc = &x
		}
		off = e.end
	}
	if changed && crc != nil {
		if err := m.void(*crc); err != nil {
			return false, err
		}
	}
	return changed, nil
}

// clusterEnd: where an unknown-sized cluster ends, at the next top-level
// element or the end of its segment.
func (m mkvFile) clusterEnd(from, end int64) (int64, error) {
	for p := from; p < end; {
		var b [4]byte
		n, _ := m.f.ReadAt(b[:], p)
		id := uint32(0)
		for i := 0; i < n; i++ {
			id = id<<8 | uint32(b[i])
			if mkvTop[id] {
				return p, nil
			}
		}
		c, err := m.read(p, end)
		if err != nil || c.unknown {
			return 0, errors.New("mkv: bad cluster")
		}
		p = c.end
	}
	return end, nil
}

func (m mkvFile) segment(from, end int64) error {
	for off := from; off < end; {
		e, err := m.read(off, end)
		if err != nil {
			return err
		}
		if e.unknown && e.id != mkvCluster {
			return errors.New("mkv: unknown-sized element in the segment")
		}
		switch e.id {
		case mkvTags, mkvAttachments, mkvChapters:
			err = m.void(e)
		case mkvInfo: // title, date, muxing app, writing app
			_, err = m.children(e.body, e.end, map[uint32]bool{0x7BA9: true, 0x4461: true, 0x4D80: true, 0x5741: true}, nil)
		case mkvTracks: // each track's name
			_, err = m.children(e.body, e.end, nil, map[uint32]map[uint32]bool{mkvTrackEntry: {0x536E: true}})
		case mkvCluster:
			if e.unknown { // a live recording (MediaRecorder)
				e.end, err = m.clusterEnd(e.body, end)
			}
		}
		if err != nil {
			return err
		}
		off = e.end
	}
	return nil
}

// blankMatroska overwrites, in place, with Void elements: tags,
// attachments and chapters; the segment's title, date and muxing and
// writing apps; track names; and the checksum of each master it changed.
func blankMatroska(f *os.File) error {
	st, err := f.Stat()
	if err != nil {
		return err
	}
	m := mkvFile{f, st.Size()}
	segments := 0
	for off := int64(0); off < m.size; {
		e, err := m.read(off, m.size)
		if err != nil {
			return err
		}
		switch {
		case e.id == mkvSegment:
			segments++
			if err := m.segment(e.body, e.end); err != nil {
				return err
			}
		case e.unknown:
			return errors.New("mkv: unknown-sized top-level element")
		case e.id != mkvEBML && e.id != mkvVoid:
			return errors.New("mkv: unexpected top-level element")
		}
		off = e.end
	}
	if segments == 0 {
		return errors.New("mkv: no segment")
	}
	return nil
}

// cardPublic: the public copy of a Muzikantkaart recording, beside its
// original (the card folder, or the recordings folder for a detached one).
func (s *server) cardPublic(c personalSample) pubSource {
	if c.detached {
		return pubSource{lock: c.ID, ext: c.Ext, dst: s.derivedPath(c.ID, "pub."+c.Ext),
			open: func(ctx context.Context) (io.ReadSeekCloser, error) { return s.original(ctx, c.ID, c.Ext) }}
	}
	return pubSource{lock: -c.ID, ext: c.Ext, dst: s.cardPath(c.ID, "pub."+c.Ext),
		open: func(ctx context.Context) (io.ReadSeekCloser, error) { return s.cardOriginal(ctx, c.CardRecording) }}
}

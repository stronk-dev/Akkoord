package server

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png" // decode PNG
	"io"
	"os"
	"strings"
	"time"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp" // decode WebP
)

// Photos in pure Go (docs/SESSION_PHOTOS.md §4.1, §8): the original is kept
// with its metadata removed by rewriting the container, never re-encoded; a
// display copy (long edge 2048 px) and a thumbnail (480 px) are made from it.
//
//   - JPEG: every APPn and COM segment goes, wherever it is (also between
//     scans), except an ICC colour profile (APP2 "ICC_PROFILE") and Adobe's
//     colour transform (APP14). Data after the end-of-image marker (MPF
//     second images, motion-photo videos, vendor trailers) goes too. When
//     the photo was rotated by an EXIF Orientation, a fresh minimal Exif
//     segment holding only that tag is written, so the original still shows
//     upright. The entropy-coded data (the pixels) is copied byte for byte.
//   - PNG: only the chunks that draw the image stay (no tEXt/iTXt/zTXt/eXIf/tIME).
//   - WebP: the EXIF and XMP chunks go and the VP8X flags say so.
//
// Decompression bombs: the size in the header is checked before decoding.

const (
	maxPixels  = 64_000_000 // a 64 Mpx photo decodes to about 100-250 MB; larger is refused
	displayPx  = 2048
	thumbPx    = 480
	displayQ   = 82
	thumbQ     = 75
	maxImgSize = 256 << 20 // a photo file larger than this is not a photo we take
)

var errNotImage = errors.New("not a photo we can read")

// exifInfo is what the stripped metadata said that we keep or use.
type exifInfo struct {
	Orientation int       // 1..8, 0 = none
	Taken       time.Time // DateTimeOriginal (zero: none)
	TakenZone   bool      // Taken had an OffsetTimeOriginal
	HadGPS      bool      // a GPS IFD was present (tests)
}

// ---------- JPEG ----------

// stripJPEG copies a JPEG from r to w without its metadata (see above).
func stripJPEG(r io.Reader, w io.Writer) (exifInfo, error) {
	var info exifInfo
	br := bufio.NewReaderSize(r, 64<<10)
	bw := bufio.NewWriterSize(w, 64<<10)
	var soi [2]byte
	if _, err := io.ReadFull(br, soi[:]); err != nil || soi != [2]byte{0xFF, 0xD8} {
		return info, errNotImage
	}
	bw.Write(soi[:])
	wroteExif := false
	// Before the first SOS: segments. After it: entropy-coded data with
	// markers inside, which we parse the same way.
	inScan := false
	for {
		b, err := br.ReadByte()
		if err != nil {
			return info, fmt.Errorf("truncated JPEG: %w", err)
		}
		if b != 0xFF {
			if !inScan {
				return info, errNotImage
			}
			bw.WriteByte(b)
			continue
		}
		// A marker (or fill bytes, or a stuffed 0xFF00 inside a scan).
		m, err := br.ReadByte()
		if err != nil {
			return info, fmt.Errorf("truncated JPEG: %w", err)
		}
		for m == 0xFF { // fill bytes
			if m, err = br.ReadByte(); err != nil {
				return info, fmt.Errorf("truncated JPEG: %w", err)
			}
		}
		switch {
		case m == 0x00 && inScan: // stuffed byte: data
			bw.Write([]byte{0xFF, 0x00})
			continue
		case m >= 0xD0 && m <= 0xD7: // RSTn: no length
			bw.Write([]byte{0xFF, m})
			continue
		case m == 0xD9: // EOI: stop, drop anything after it
			bw.Write([]byte{0xFF, 0xD9})
			return info, bw.Flush()
		case m == 0x01 || m == 0xD8 || m == 0x00:
			return info, errNotImage
		}
		var lb [2]byte
		if _, err := io.ReadFull(br, lb[:]); err != nil {
			return info, fmt.Errorf("truncated JPEG: %w", err)
		}
		n := int(binary.BigEndian.Uint16(lb[:]))
		if n < 2 {
			return info, errNotImage
		}
		seg := make([]byte, n-2)
		if _, err := io.ReadFull(br, seg); err != nil {
			return info, fmt.Errorf("truncated JPEG: %w", err)
		}
		keep := true
		switch {
		case m == 0xE1: // APP1: Exif or XMP; read the Exif, keep neither
			if bytes.HasPrefix(seg, []byte("Exif\x00\x00")) && info.Orientation == 0 && info.Taken.IsZero() {
				info = parseExif(seg[6:])
			}
			keep = false
		case m == 0xE2:
			keep = bytes.HasPrefix(seg, []byte("ICC_PROFILE\x00"))
		case m == 0xEE:
			keep = bytes.HasPrefix(seg, []byte("Adobe"))
		case m >= 0xE0 && m <= 0xEF, m == 0xFE: // other APPn (JFIF thumbnails, IPTC, MPF, makers) and comments
			keep = false
		}
		if keep {
			if !wroteExif && !inScan {
				wroteExif = true
				if info.Orientation > 1 && info.Orientation <= 8 {
					bw.Write(orientationSegment(info.Orientation))
				}
			}
			bw.Write([]byte{0xFF, m})
			bw.Write(lb[:])
			bw.Write(seg)
		}
		if m == 0xDA {
			inScan = true
		}
	}
}

// orientationSegment is an APP1 Exif segment holding only the Orientation tag.
func orientationSegment(o int) []byte {
	tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, // big endian, IFD0 at 8
		0, 1, // one entry
		0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, byte(o), 0, 0, // Orientation, SHORT, 1, value
		0, 0, 0, 0} // no next IFD
	body := append([]byte("Exif\x00\x00"), tiff...)
	out := []byte{0xFF, 0xE1, 0, 0}
	binary.BigEndian.PutUint16(out[2:], uint16(len(body)+2))
	return append(out, body...)
}

// parseExif reads Orientation, DateTimeOriginal and OffsetTimeOriginal from
// a TIFF block. Anything malformed is ignored.
func parseExif(t []byte) exifInfo {
	var info exifInfo
	if len(t) < 8 {
		return info
	}
	var bo binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return info
	}
	type entry struct {
		tag, typ uint16
		count    uint32
		val      []byte // the 4 value bytes
	}
	ifd := func(off uint32) []entry {
		if off < 8 || int(off)+2 > len(t) {
			return nil
		}
		n := int(bo.Uint16(t[off:]))
		var out []entry
		for i := 0; i < n && i < 512; i++ {
			p := int(off) + 2 + i*12
			if p+12 > len(t) {
				break
			}
			out = append(out, entry{bo.Uint16(t[p:]), bo.Uint16(t[p+2:]), bo.Uint32(t[p+4:]), t[p+8 : p+12]})
		}
		return out
	}
	ascii := func(e entry) string {
		if e.typ != 2 || e.count == 0 || e.count > 64 {
			return ""
		}
		var b []byte
		if e.count <= 4 {
			b = e.val[:e.count]
		} else {
			off := bo.Uint32(e.val)
			if int(off)+int(e.count) > len(t) {
				return ""
			}
			b = t[off : off+e.count]
		}
		return strings.TrimRight(string(b), "\x00 ")
	}
	var dto, oto string
	for _, e := range ifd(bo.Uint32(t[4:])) {
		switch e.tag {
		case 0x0112:
			if e.typ == 3 {
				info.Orientation = int(bo.Uint16(e.val))
			}
		case 0x8825:
			info.HadGPS = true
		case 0x8769:
			for _, x := range ifd(bo.Uint32(e.val)) {
				switch x.tag {
				case 0x9003:
					dto = ascii(x)
				case 0x9011:
					oto = ascii(x)
				}
			}
		}
	}
	if info.Orientation < 0 || info.Orientation > 8 {
		info.Orientation = 0
	}
	if dto != "" {
		loc := time.Local
		if z, err := time.Parse("-07:00", oto); err == nil {
			_, off := z.Zone()
			loc, info.TakenZone = time.FixedZone("", off), true
		}
		if tm, err := time.ParseInLocation("2006:01:02 15:04:05", dto, loc); err == nil && tm.Year() > 1990 {
			info.Taken = tm
		}
	}
	return info
}

// ---------- PNG ----------

var pngSig = []byte("\x89PNG\r\n\x1a\n")

// pngKeep: chunks that draw the image (and how). Text, Exif and times go.
var pngKeep = map[string]bool{"IHDR": true, "PLTE": true, "IDAT": true, "IEND": true, "tRNS": true, "gAMA": true, "cHRM": true,
	"sRGB": true, "iCCP": true, "sBIT": true, "pHYs": true, "bKGD": true, "acTL": true, "fcTL": true, "fdAT": true, "cICP": true}

func stripPNG(r io.Reader, w io.Writer) error {
	br := bufio.NewReaderSize(r, 64<<10)
	bw := bufio.NewWriterSize(w, 64<<10)
	sig := make([]byte, 8)
	if _, err := io.ReadFull(br, sig); err != nil || !bytes.Equal(sig, pngSig) {
		return errNotImage
	}
	bw.Write(sig)
	for {
		var h [8]byte
		if _, err := io.ReadFull(br, h[:]); err != nil {
			return fmt.Errorf("truncated PNG: %w", err)
		}
		n := binary.BigEndian.Uint32(h[:4])
		typ := string(h[4:])
		if n > 1<<31 {
			return errNotImage
		}
		if pngKeep[typ] {
			bw.Write(h[:])
			if _, err := io.CopyN(bw, br, int64(n)+4); err != nil {
				return fmt.Errorf("truncated PNG: %w", err)
			}
		} else if _, err := br.Discard(int(n) + 4); err != nil {
			return fmt.Errorf("truncated PNG: %w", err)
		}
		if typ == "IEND" {
			return bw.Flush()
		}
	}
}

// ---------- WebP ----------

// stripWebP drops the EXIF and XMP chunks of a WebP (read whole: photos only).
func stripWebP(b []byte) ([]byte, error) {
	if len(b) < 12 || string(b[:4]) != "RIFF" || string(b[8:12]) != "WEBP" {
		return nil, errNotImage
	}
	out := append([]byte{}, b[:12]...)
	for p := 12; p+8 <= len(b); {
		typ := string(b[p : p+4])
		n := int(binary.LittleEndian.Uint32(b[p+4:]))
		end := p + 8 + n + n%2
		if n < 0 || p+8+n > len(b) {
			return nil, errNotImage
		}
		end = min(end, len(b))
		if typ != "EXIF" && typ != "XMP " {
			c := append([]byte{}, b[p:end]...)
			if typ == "VP8X" && n >= 1 {
				c[8] &^= 0x08 | 0x04 // no EXIF, no XMP
			}
			out = append(out, c...)
		}
		p = end
	}
	binary.LittleEndian.PutUint32(out[4:], uint32(len(out)-8))
	return out, nil
}

// ---------- the copies ----------

// imageConfig reads the dimensions from the header and refuses bombs.
func imageConfig(path string) (image.Config, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return image.Config{}, "", err
	}
	defer f.Close()
	cfg, format, err := image.DecodeConfig(bufio.NewReader(f))
	if err != nil {
		return cfg, format, errNotImage
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > maxPixels {
		return cfg, format, fmt.Errorf("photo too large (%d×%d px)", cfg.Width, cfg.Height)
	}
	return cfg, format, nil
}

// photoCopies decodes the stored original and writes the display copy and
// the thumbnail as JPEG, upright. It returns the upright size.
func photoCopies(orig, display, thumb string, orientation int) (int, int, error) {
	if _, _, err := imageConfig(orig); err != nil {
		return 0, 0, err
	}
	f, err := os.Open(orig)
	if err != nil {
		return 0, 0, err
	}
	src, _, err := image.Decode(bufio.NewReader(f))
	f.Close()
	if err != nil {
		return 0, 0, errNotImage
	}
	d := fitImage(src, displayPx)
	d = orient(d, orientation)
	if err := writeJPEG(display, d, displayQ); err != nil {
		return 0, 0, err
	}
	if err := writeJPEG(thumb, fitImage(d, thumbPx), thumbQ); err != nil {
		return 0, 0, err
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if orientation >= 5 {
		w, h = h, w
	}
	return w, h, nil
}

// thumbFrom makes a thumbnail (and returns the size) from a poster JPEG.
func thumbFrom(poster, thumb string) (int, int, error) {
	if _, _, err := imageConfig(poster); err != nil {
		return 0, 0, err
	}
	f, err := os.Open(poster)
	if err != nil {
		return 0, 0, err
	}
	src, _, err := image.Decode(bufio.NewReader(f))
	f.Close()
	if err != nil {
		return 0, 0, errNotImage
	}
	b := src.Bounds()
	return b.Dx(), b.Dy(), writeJPEG(thumb, fitImage(src, thumbPx), thumbQ)
}

// fitImage scales src so its long edge is at most px, onto white (PNGs with
// transparency). A large reduction first halves with a box filter, which is
// fast and keeps the final Catmull-Rom pass sharp without aliasing.
func fitImage(src image.Image, px int) *image.RGBA {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w >= h && w > px {
		w, h = px, max(1, h*px/b.Dx())
	} else if h > w && h > px {
		w, h = max(1, w*px/b.Dy()), px
	}
	cur := src
	for cur.Bounds().Dx() >= 4*w && cur.Bounds().Dy() >= 4*h {
		cur = halve(cur)
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(dst, dst.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.CatmullRom.Scale(dst, dst.Bounds(), cur, cur.Bounds(), draw.Over, nil)
	return dst
}

// halve averages 2×2 blocks.
func halve(src image.Image) *image.RGBA {
	b := src.Bounds()
	w, h := b.Dx()/2, b.Dy()/2
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	var rgba *image.RGBA
	if r, ok := src.(*image.RGBA); ok {
		rgba = r
	}
	at := func(x, y int) (uint32, uint32, uint32, uint32) {
		if rgba != nil {
			i := rgba.PixOffset(x, y)
			p := rgba.Pix[i : i+4]
			return uint32(p[0]) * 0x101, uint32(p[1]) * 0x101, uint32(p[2]) * 0x101, uint32(p[3]) * 0x101
		}
		return src.At(x, y).RGBA()
	}
	if yc, ok := src.(*image.YCbCr); ok {
		at = func(x, y int) (uint32, uint32, uint32, uint32) {
			yi, ci := yc.YOffset(x, y), yc.COffset(x, y)
			r, g, bb := color.YCbCrToRGB(yc.Y[yi], yc.Cb[ci], yc.Cr[ci])
			return uint32(r) * 0x101, uint32(g) * 0x101, uint32(bb) * 0x101, 0xFFFF
		}
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var r, g, bl, a uint32
			for dy := 0; dy < 2; dy++ {
				for dx := 0; dx < 2; dx++ {
					cr, cg, cb, ca := at(b.Min.X+2*x+dx, b.Min.Y+2*y+dy)
					r, g, bl, a = r+cr, g+cg, bl+cb, a+ca
				}
			}
			i := dst.PixOffset(x, y)
			dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = uint8(r>>10), uint8(g>>10), uint8(bl>>10), uint8(a>>10)
		}
	}
	return dst
}

// orient applies an EXIF orientation (1..8) to img.
func orient(img *image.RGBA, o int) *image.RGBA {
	if o <= 1 || o > 8 {
		return img
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	dw, dh := w, h
	if o >= 5 {
		dw, dh = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var nx, ny int
			switch o {
			case 2:
				nx, ny = w-1-x, y
			case 3:
				nx, ny = w-1-x, h-1-y
			case 4:
				nx, ny = x, h-1-y
			case 5:
				nx, ny = y, x
			case 6:
				nx, ny = h-1-y, x
			case 7:
				nx, ny = h-1-y, w-1-x
			case 8:
				nx, ny = y, w-1-x
			}
			si, di := img.PixOffset(b.Min.X+x, b.Min.Y+y), dst.PixOffset(nx, ny)
			copy(dst.Pix[di:di+4], img.Pix[si:si+4])
		}
	}
	return dst
}

// writeJPEG writes img to path (through a temporary file, renamed into place).
func writeJPEG(path string, img image.Image, q int) error {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	bw := bufio.NewWriter(f)
	err = jpeg.Encode(bw, img, &jpeg.Options{Quality: q})
	if err == nil {
		err = bw.Flush()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// pngCRC is the chunk checksum (tests build PNGs with it).
func pngCRC(typ string, data []byte) uint32 {
	h := crc32.NewIEEE()
	h.Write([]byte(typ))
	h.Write(data)
	return h.Sum32()
}

// takenFromExif is a capture time in unix ms (0: none).
func takenFromExif(i exifInfo) int64 {
	if i.Taken.IsZero() {
		return 0
	}
	return i.Taken.UnixMilli()
}

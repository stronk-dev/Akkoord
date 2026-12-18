package server

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"strings"
)

// HEIC location removal (DESIGN §9, "Location first, then anywhere"). A
// HEIF file keeps its Exif and XMP as items of the top-level meta box: iinf
// names each item's type, iloc says where its bytes are. The bytes of every
// Exif item and every XMP (mime, RDF/XML) item are zeroed in place: same
// size, so no offset moves and the image is not touched. A file this walk
// cannot read completely is not cleaned (its caller keeps it on this
// server). After blanking, the conversion to JPEG may run anywhere.

var errHEIF = errors.New("cannot read the HEIF container")

// heifExtent is one stretch of an item's bytes in the file.
type heifExtent struct{ off, n int64 }

// heicMetaExtents finds the file extents of the Exif and XMP items.
func heicMetaExtents(f *os.File) ([]heifExtent, error) {
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	size := st.Size()
	header := func(off, end int64) (string, int64, int64, error) {
		var h [16]byte
		if end-off < 8 {
			return "", 0, 0, errHEIF
		}
		if _, err := f.ReadAt(h[:8], off); err != nil {
			return "", 0, 0, errHEIF
		}
		n, hl := int64(binary.BigEndian.Uint32(h[:4])), int64(8)
		switch n {
		case 0:
			n = end - off
		case 1:
			if _, err := f.ReadAt(h[8:16], off+8); err != nil {
				return "", 0, 0, errHEIF
			}
			n, hl = int64(binary.BigEndian.Uint64(h[8:16])), 16
		}
		if n < hl || off+n > end {
			return "", 0, 0, errHEIF
		}
		return string(h[4:8]), hl, n, nil
	}
	// The top-level meta box.
	var metaOff, metaEnd int64 = -1, 0
	for off := int64(0); off < size; {
		typ, hl, n, err := header(off, size)
		if err != nil {
			return nil, err
		}
		if typ == "meta" {
			if metaOff >= 0 {
				return nil, errHEIF // two meta boxes: refuse to guess
			}
			metaOff, metaEnd = off+hl+4, off+n // FullBox: version and flags
		}
		off += n
	}
	if metaOff < 0 {
		return nil, errHEIF
	}
	var iinf, iloc []byte
	var idat int64 = -1
	for off := metaOff; off < metaEnd; {
		typ, hl, n, err := header(off, metaEnd)
		if err != nil {
			return nil, err
		}
		switch typ {
		case "iinf", "iloc":
			if n-hl > 16<<20 {
				return nil, errHEIF
			}
			b := make([]byte, n-hl)
			if _, err := f.ReadAt(b, off+hl); err != nil {
				return nil, errHEIF
			}
			if typ == "iinf" {
				iinf = b
			} else {
				iloc = b
			}
		case "idat":
			idat = off + hl
		}
		off += n
	}
	if iinf == nil {
		return nil, nil // no items, so no Exif or XMP
	}
	want, err := heifMetaItems(iinf)
	if err != nil {
		return nil, err
	}
	if len(want) == 0 {
		return nil, nil
	}
	if iloc == nil {
		return nil, errHEIF
	}
	return heifLocate(iloc, want, idat, size)
}

// heifMetaItems lists the ids of Exif and XMP items in an iinf body.
func heifMetaItems(b []byte) (map[uint32]bool, error) {
	if len(b) < 6 {
		return nil, errHEIF
	}
	p := 4
	count := int(binary.BigEndian.Uint16(b[p:]))
	p += 2
	if b[0] != 0 {
		if len(b) < 8 {
			return nil, errHEIF
		}
		count = int(binary.BigEndian.Uint32(b[4:]))
		p = 8
	}
	out := map[uint32]bool{}
	for i := 0; i < count; i++ {
		if len(b)-p < 8 {
			return nil, errHEIF
		}
		n := int(binary.BigEndian.Uint32(b[p:]))
		if string(b[p+4:p+8]) != "infe" || n < 12 || p+n > len(b) {
			return nil, errHEIF
		}
		e := b[p+8 : p+n]
		ver := e[0]
		q := 4
		var id uint32
		switch {
		case ver >= 3 && len(e) >= q+4+2+4:
			id = binary.BigEndian.Uint32(e[q:])
			q += 4
		case ver == 2 && len(e) >= q+2+2+4:
			id = uint32(binary.BigEndian.Uint16(e[q:]))
			q += 2
		default:
			return nil, errHEIF // version 0/1 carry no item type
		}
		q += 2 // item_protection_index
		typ := string(e[q : q+4])
		q += 4
		switch typ {
		case "Exif":
			out[id] = true
		case "mime":
			// item_name, then content_type, both null-terminated.
			rest := e[q:]
			if i := bytes.IndexByte(rest, 0); i >= 0 {
				rest = rest[i+1:]
			}
			ct, _, _ := bytes.Cut(rest, []byte{0})
			c := strings.ToLower(string(ct))
			if strings.Contains(c, "xml") || strings.Contains(c, "rdf") || strings.Contains(c, "xmp") {
				out[id] = true
			}
		}
		p += n
	}
	return out, nil
}

// heifLocate reads an iloc body for the extents of the wanted items.
func heifLocate(b []byte, want map[uint32]bool, idat, size int64) ([]heifExtent, error) {
	if len(b) < 8 {
		return nil, errHEIF
	}
	ver := b[0]
	p := 4
	offSize, lenSize := int(b[p]>>4), int(b[p]&15)
	baseSize, idxSize := int(b[p+1]>>4), 0
	if ver == 1 || ver == 2 {
		idxSize = int(b[p+1] & 15)
	}
	p += 2
	num := func(n int) (int64, bool) {
		if n == 0 {
			return 0, true
		}
		if n != 4 && n != 8 || len(b)-p < n {
			return 0, false
		}
		var v uint64
		if n == 4 {
			v = uint64(binary.BigEndian.Uint32(b[p:]))
		} else {
			v = binary.BigEndian.Uint64(b[p:])
		}
		p += n
		return int64(v), v < 1<<62
	}
	var count int64
	var ok bool
	if ver < 2 {
		count, ok = uintN(b, &p, 2)
	} else {
		count, ok = uintN(b, &p, 4)
	}
	if !ok {
		return nil, errHEIF
	}
	var out []heifExtent
	found := map[uint32]bool{}
	for i := int64(0); i < count; i++ {
		var id int64
		if ver < 2 {
			id, ok = uintN(b, &p, 2)
		} else {
			id, ok = uintN(b, &p, 4)
		}
		if !ok {
			return nil, errHEIF
		}
		method := int64(0)
		if ver == 1 || ver == 2 {
			m, ok := uintN(b, &p, 2)
			if !ok {
				return nil, errHEIF
			}
			method = m & 15
		}
		if _, ok := uintN(b, &p, 2); !ok { // data_reference_index
			return nil, errHEIF
		}
		base, ok := num(baseSize)
		if !ok {
			return nil, errHEIF
		}
		extents, ok := uintN(b, &p, 2)
		if !ok {
			return nil, errHEIF
		}
		for e := int64(0); e < extents; e++ {
			if idxSize > 0 {
				if _, ok := num(idxSize); !ok {
					return nil, errHEIF
				}
			}
			off, ok1 := num(offSize)
			n, ok2 := num(lenSize)
			if !ok1 || !ok2 {
				return nil, errHEIF
			}
			if !want[uint32(id)] {
				continue
			}
			start := base + off
			switch method {
			case 0:
			case 1:
				if idat < 0 {
					return nil, errHEIF
				}
				start += idat
			default:
				return nil, errHEIF // item-relative: not followed
			}
			if n <= 0 || start < 0 || start+n > size {
				return nil, errHEIF
			}
			out = append(out, heifExtent{start, n})
		}
		if want[uint32(id)] {
			found[uint32(id)] = true
		}
	}
	if len(found) != len(want) {
		return nil, errHEIF // an item without a location: refuse to guess
	}
	return out, nil
}

func uintN(b []byte, p *int, n int) (int64, bool) {
	if len(b)-*p < n {
		return 0, false
	}
	var v int64
	if n == 2 {
		v = int64(binary.BigEndian.Uint16(b[*p:]))
	} else {
		v = int64(binary.BigEndian.Uint32(b[*p:]))
	}
	*p += n
	return v, true
}

// blankHEIC zeroes the Exif and XMP items of a HEIF file in place.
func blankHEIC(path string) error {
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	ext, err := heicMetaExtents(f)
	if err != nil {
		return err
	}
	zero := make([]byte, 64<<10)
	for _, e := range ext {
		for p := e.off; p < e.off+e.n; p += int64(len(zero)) {
			if _, err := f.WriteAt(zero[:min(int64(len(zero)), e.off+e.n-p)], p); err != nil {
				return err
			}
		}
	}
	return f.Sync()
}

// heicClean: every Exif and XMP item of the file is blank (all zero bytes).
// A file this walk cannot read is not clean.
func heicClean(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	ext, err := heicMetaExtents(f)
	if err != nil {
		return false
	}
	buf := make([]byte, 64<<10)
	for _, e := range ext {
		r := io.NewSectionReader(f, e.off, e.n)
		for {
			n, err := r.Read(buf)
			for _, c := range buf[:n] {
				if c != 0 {
					return false
				}
			}
			if err == io.EOF {
				break
			}
			if err != nil {
				return false
			}
		}
	}
	return true
}

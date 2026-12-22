package transfer

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"regexp"
	"strconv"
	"strings"
)

const (
	maxManifest = 16 << 20
	maxFiles    = 8192
	maxFile     = 2 << 30
	maxBytes    = 1<<32 - 1
)

var blobPath = regexp.MustCompile(`^blobs/[1-9][0-9]{0,18}$`)

type entries map[string]*zip.File

// Bound the directory before archive/zip allocates entries. This profile
// accepts only single-disk ZIP32 with no prefix or trailing comment.
func inventory(input io.ReaderAt, n int64) (entries, error) {
	const endSize = 22
	var end [endSize]byte
	if n < endSize || n > maxBytes {
		return nil, errors.New("expected a ZIP32 bundle below 4 GiB")
	}
	if _, err := input.ReadAt(end[:], n-endSize); err != nil {
		return nil, errors.New("cannot read the ZIP directory")
	}
	le := binary.LittleEndian
	count := int(le.Uint16(end[10:]))
	length := int64(le.Uint32(end[12:]))
	offset := int64(le.Uint32(end[16:]))
	if string(end[:4]) != "PK\x05\x06" || le.Uint32(end[4:]) != 0 || int(le.Uint16(end[8:])) != count ||
		le.Uint16(end[20:]) != 0 || count < 1 || count > maxFiles || length > 2<<20 || offset+length != n-endSize {
		return nil, errors.New("invalid or oversized ZIP directory: use single-disk ZIP32 with at most 8192 entries and no comment")
	}
	z, err := zip.NewReader(input, n)
	if errors.Is(err, zip.ErrInsecurePath) {
		return nil, errors.New("unsafe ZIP entry path")
	}
	if err != nil || len(z.File) != count {
		return nil, errors.New("invalid ZIP directory or entry count")
	}
	// Diagnose readable downloads before applying stricter payload rules.
	hasManifest := false
	for _, f := range z.File {
		if f.Name == "manifest.json" {
			hasManifest = true
			break
		}
	}
	if !hasManifest {
		return nil, missingManifest()
	}
	files := entries{}
	var total uint64
	var cursor, directoryBytes int64
	for i, f := range z.File {
		if f.Name != "manifest.json" && !blobPath.MatchString(f.Name) {
			return nil, fmt.Errorf("unsafe or unexpected path at ZIP entry %d: use blobs/<id>", i+1)
		}
		if files[f.Name] != nil {
			return nil, fmt.Errorf("duplicate path at ZIP entry %d", i+1)
		}
		if !f.Mode().IsRegular() || f.Flags & ^uint16(0x808) != 0 || (f.Method != zip.Store && f.Method != zip.Deflate) || f.Comment != "" || len(f.Extra) != 0 {
			return nil, fmt.Errorf("ZIP entry %d: use plain regular files without encryption or extra fields", i+1)
		}
		if f.UncompressedSize64 > maxFile || f.CompressedSize64 > maxBytes || f.UncompressedSize64 == 0 {
			return nil, fmt.Errorf("ZIP entry %d: file is empty or over 2 GiB", i+1)
		}
		total += f.UncompressedSize64
		if total > maxBytes {
			return nil, errors.New("expanded bundle must be below 4 GiB")
		}
		// Check the local path too. Enforce one contiguous local record per
		// directory entry so different readers cannot select different files.
		var h [30]byte
		if _, err := input.ReadAt(h[:], cursor); err != nil || string(h[:4]) != "PK\x03\x04" ||
			le.Uint16(h[6:]) != f.Flags || le.Uint16(h[8:]) != f.Method || int(le.Uint16(h[26:])) != len(f.Name) || le.Uint16(h[28:]) != 0 {
			return nil, fmt.Errorf("invalid local header at ZIP entry %d", i+1)
		}
		cursor += int64(len(h))
		name := make([]byte, len(f.Name))
		if _, err := input.ReadAt(name, cursor); err != nil || string(name) != f.Name {
			return nil, fmt.Errorf("local path mismatch at ZIP entry %d", i+1)
		}
		cursor += int64(len(name))
		if pos, err := f.DataOffset(); err != nil || pos != cursor {
			return nil, fmt.Errorf("invalid offset at ZIP entry %d", i+1)
		}
		cursor += int64(f.CompressedSize64)
		sizes := h[14:26]
		if f.Flags&8 != 0 {
			var d [16]byte
			if _, err := input.ReadAt(d[:], cursor); err != nil || string(d[:4]) != "PK\x07\x08" {
				return nil, fmt.Errorf("invalid data descriptor at ZIP entry %d", i+1)
			}
			sizes = d[4:]
			cursor += int64(len(d))
		}
		if le.Uint32(sizes) != f.CRC32 || uint64(le.Uint32(sizes[4:])) != f.CompressedSize64 || uint64(le.Uint32(sizes[8:])) != f.UncompressedSize64 {
			return nil, fmt.Errorf("inconsistent CRC or sizes at ZIP entry %d", i+1)
		}
		directoryBytes += 46 + int64(len(f.Name)) // fixed header, no extra fields or comments
		files[f.Name] = f
	}
	if directoryBytes != length {
		return nil, errors.New("unexpected data within ZIP directory")
	}
	if cursor != offset {
		return nil, errors.New("unexpected data before ZIP directory")
	}
	return files, nil
}

func missingManifest() error {
	return errors.New("missing manifest.json: the readable v1 export cannot supply identities, version relationships or digests. Use a version 4 band bundle")
}

// Bound the actual stream too. Consume through EOF so archive/zip also
// validates its CRC and compressed stream.
func readEntry(f *zip.File, w io.Writer) error {
	r, err := f.Open()
	if err != nil {
		return err
	}
	defer r.Close()
	crc := crc32.NewIEEE()
	n, err := io.Copy(io.MultiWriter(w, crc), io.LimitReader(r, int64(f.UncompressedSize64)+1))
	if err != nil || n != int64(f.UncompressedSize64) || crc.Sum32() != f.CRC32 {
		return errors.New("invalid ZIP stream")
	}
	return nil
}

func hexDigest(s string) bool {
	if len(s) != sha256.Size*2 || s != strings.ToLower(s) {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func (files entries) verify(id int64, b blob, c *counts) error {
	if b.Path != "blobs/"+strconv.FormatInt(id, 10) {
		return fmt.Errorf("object %d: use its own blobs/%d path", id, id)
	}
	f := files[b.Path]
	if f == nil {
		return fmt.Errorf("object %d: missing file, recover the original on the source", id)
	}
	if b.Size <= 0 || b.Size != int64(f.UncompressedSize64) {
		return fmt.Errorf("object %d: wrong byte length, count the delivered file", id)
	}
	if !hexDigest(b.SHA256) {
		return fmt.Errorf("object %d: provide a lowercase SHA-256 digest", id)
	}
	h := sha256.New()
	if err := readEntry(f, h); err != nil {
		return fmt.Errorf("object %d: corrupt ZIP stream or CRC", id)
	}
	if hex.EncodeToString(h.Sum(nil)) != b.SHA256 {
		return fmt.Errorf("object %d: SHA-256 mismatch, replace the changed file", id)
	}
	c.Files++
	c.Bytes += b.Size
	delete(files, b.Path)
	return nil
}

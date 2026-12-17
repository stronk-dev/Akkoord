package vaultcodec

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
)

// Encoded lengths and digests are part of the transfer protocol. For normal
// file inputs all passes use the same open file, without another disk copy.
type source struct {
	*format
	ctx                    context.Context
	in                     io.ReadSeeker
	base, pos, next, index int64
	sums                   [][sha256.Size]byte
	buf                    []byte
}

func (s *Storage) Put(ctx context.Context, k string, r io.Reader, n int64, digest string) error {
	if n <= 0 || n > maxSize || r == nil || len(digest) != 64 {
		return os.ErrInvalid
	}
	want, err := hex.DecodeString(digest)
	if err != nil {
		return os.ErrInvalid
	}
	f, err := s.writeFormat(k, n, want)
	if err != nil {
		return err
	}
	x := &source{format: f, ctx: ctx, index: -1, buf: make([]byte, chunkSize+f.extra)}
	var spool *os.File
	if seekable, ok := r.(io.ReadSeeker); ok {
		x.in = seekable
		x.base, err = x.in.Seek(0, io.SeekCurrent)
		if err != nil {
			return err
		}
	} else {
		// Only for non-seekable sources. This is local scratch, never cache.
		spool, err = os.CreateTemp("", ".ak-recording-*")
		if err != nil {
			return err
		}
		defer os.Remove(spool.Name())
		defer spool.Close()
		os.Remove(spool.Name())
		x.in = spool
		r = io.TeeReader(r, spool)
	}
	// Do not encrypt any bytes until the claimed digest is known to be true.
	h := sha256.New()
	for remaining := n; remaining > 0; remaining -= chunkSize {
		if err := ctx.Err(); err != nil {
			return err
		}
		p := x.buf[:min(chunkSize, remaining)]
		if err := readExact(r, p); err != nil {
			return err
		}
		h.Write(p)
		x.sums = append(x.sums, sha256.Sum256(p))
	}
	if !hmac.Equal(want, h.Sum(nil)) {
		return ErrIntegrity
	}
	if _, err := io.ReadFull(r, x.buf[:1]); err != io.EOF {
		if err != nil {
			return err
		}
		return ErrIntegrity
	}
	x.next = -1
	h.Reset()
	if _, err := io.Copy(h, x); err != nil {
		return err
	}
	if _, err = x.Seek(0, io.SeekStart); err != nil {
		return err
	}
	return s.raw.Put(ctx, k, x, f.total(), hex.EncodeToString(h.Sum(nil)))
}

func seek(pos, size, off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		off += pos
	case io.SeekEnd:
		off += size
	case io.SeekStart:
	default:
		return pos, os.ErrInvalid
	}
	if off < 0 {
		return pos, os.ErrInvalid
	}
	return off, nil
}

func (x *source) Seek(offset int64, whence int) (int64, error) {
	var err error
	x.pos, err = seek(x.pos, x.total(), offset, whence)
	return x.pos, err
}

func (x *source) Read(b []byte) (int, error) {
	if err := x.ctx.Err(); err != nil {
		return 0, err
	}
	if x.pos >= x.total() {
		return 0, io.EOF
	}
	if len(b) == 0 {
		return 0, nil
	}
	var p []byte
	if x.pos < headerSize {
		p = x.header[x.pos:]
	} else {
		i := (x.pos - headerSize) / (chunkSize + x.extra)
		if x.index != i {
			if x.next != i {
				if _, err := x.in.Seek(x.base+i*chunkSize, io.SeekStart); err != nil {
					return 0, err
				}
			}
			x.index, x.next = -1, -1
			block := x.buf[:x.length(i)]
			if err := readExact(x.in, block); err != nil {
				return 0, err
			}
			if sha256.Sum256(block) != x.sums[i] {
				return 0, ErrIntegrity
			}
			x.buf = x.seal(i, block)
			x.index, x.next = i, i+1
		}
		p = x.buf[x.pos-x.offset(i):]
	}
	n := copy(b, p)
	x.pos += int64(n)
	return n, nil
}

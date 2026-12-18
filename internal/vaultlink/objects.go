package vaultlink

import (
	"context"
	"io"
	"os"
	"strings"
)

func (h *Hub) Stat(ctx context.Context, key string) (int64, error) {
	v, err := h.call(ctx, listen, frame{Op: "stat", Key: key})
	if err != nil {
		return 0, err
	}
	if v.Size <= 0 || v.Size > 1<<40 || !validSum.MatchString(v.Digest) {
		return 0, ErrIntegrity
	}
	return v.Size, nil
}
func (h *Hub) List(ctx context.Context) ([]string, error) {
	return h.inventory(ctx, false)
}
func (h *Hub) inventory(ctx context.Context, stages bool) ([]string, error) {
	v, err := h.call(ctx, control, frame{Op: "list", Stages: stages})
	if err != nil {
		return nil, err
	}
	if len(v.Data) == 0 && v.Size == 0 {
		return nil, nil
	}
	if v.Size < 1 || v.Size > maxList/17 {
		return nil, ErrIntegrity
	}
	keys := strings.Split(string(v.Data), "\n")
	if int64(len(keys)) != v.Size {
		return nil, ErrIntegrity
	}
	for _, k := range keys {
		if stages {
			k = strings.TrimPrefix(k, "~")
		}
		if !validKey.MatchString(k) {
			return nil, ErrIntegrity
		}
	}
	return keys, nil
}
func (h *Hub) Put(ctx context.Context, key string, src io.Reader, size int64, sum string) error {
	if !validSum.MatchString(sum) || size < 1 || size > 1<<40 {
		return os.ErrInvalid
	}
	f := frame{Op: "begin", Key: key, Size: size, Digest: sum}
	resp, err := h.call(ctx, bulk, f)
	if err != nil {
		return err
	}
	off := resp.Offset
	if off < 0 || off > size {
		return ErrIntegrity
	}
	if off > 0 && off < size {
		if s, ok := src.(io.Seeker); ok {
			_, err = s.Seek(off, io.SeekStart)
		} else {
			_, err = io.CopyN(io.Discard, src, off)
		}
		if err != nil {
			return err
		}
	}
	limit := int64(blockSize)
	if resp.WriteMax == writeSize {
		limit = writeSize
	}
	for off < size {
		if err = ctx.Err(); err != nil {
			return err
		}
		// An interrupted HTTP response may still be copying this buffer.
		// Allocate a fresh slice for each dispatched command.
		buf := make([]byte, min(limit, size-off))
		if _, err = io.ReadFull(src, buf); err != nil {
			return err
		}
		ack, e := h.call(ctx, bulk, frame{Op: "write", Key: key, Offset: off, Data: buf})
		if e != nil {
			return e
		}
		off += int64(len(buf))
		if ack.Offset != off {
			return ErrIntegrity
		}
	}
	f.Op = "commit"
	receipt, err := h.call(ctx, bulk, f)
	if err != nil {
		return err
	}
	if receipt.Key != key || receipt.Size != size || receipt.Digest != sum {
		return ErrIntegrity
	}
	return nil
}
func (h *Hub) Delete(ctx context.Context, key string) error {
	_, err := h.call(ctx, bulk, frame{Op: "delete", Key: key})
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
func (h *Hub) Get(ctx context.Context, key string) (io.ReadSeekCloser, error) {
	size, err := h.Stat(ctx, key)
	if err != nil {
		return nil, err
	}
	return &reader{ctx: ctx, h: h, key: key, size: size}, nil
}

type reader struct {
	ctx       context.Context
	h         *Hub
	key       string
	pos, size int64
}

func (r *reader) Close() error { r.h = nil; return nil }
func (r *reader) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		off += r.pos
	case io.SeekEnd:
		off += r.size
	default:
		return 0, os.ErrInvalid
	}
	if off < 0 {
		return 0, os.ErrInvalid
	}
	r.pos = off
	return off, nil
}
func (r *reader) Read(b []byte) (int, error) {
	if r.h == nil {
		return 0, os.ErrClosed
	}
	if len(b) == 0 {
		return 0, nil
	}
	if r.pos >= r.size {
		return 0, io.EOF
	}
	n := min(int64(len(b)), r.size-r.pos, int64(blockSize))
	out, err := r.h.call(r.ctx, listen, frame{Op: "read", Key: r.key, Offset: r.pos, Size: n})
	if err != nil {
		return 0, err
	}
	if int64(len(out.Data)) != n {
		return 0, ErrIntegrity
	}
	r.pos += n
	return copy(b, out.Data), nil
}

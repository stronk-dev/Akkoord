package vaultcodec

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"strconv"
)

type reader struct {
	*format
	ctx    context.Context
	key    string
	owner  *Storage
	cancel context.CancelCauseFunc
	raw    io.ReadSeekCloser
	// Sequential verification can fill a whole wire block per round trip.
	// Playback still fetches only the requested authenticated chunk.
	bulk       *bufio.Reader
	nextOffset int64
	cache      *cache
	pos, index int64
	data       []byte
	pin        *entry
	// plain is a legacy object without the header (Config.AllowPlain),
	// handed out as it is; format is then unset except Size.
	plain io.ReadSeekCloser
}

// Get always checks the remote header and exact encoded size. The cache
// cannot turn a missing, replaced or unavailable object into an offline hit.
func (s *Storage) Get(ctx context.Context, k string) (io.ReadSeekCloser, error) {
	return s.readStream(ctx, k, s.cache)
}

// GetUncached is for transfer verification. Ignore the playback cache in
// both directions, including after a retry with a lost acknowledgement.
func (s *Storage) GetUncached(ctx context.Context, k string) (io.ReadSeekCloser, error) {
	r, err := s.get(ctx, k, nil)
	if err != nil {
		return nil, err
	}
	if r.plain != nil {
		return r.plain, nil
	}
	r.bulk = bufio.NewReaderSize(r.raw, 1<<20)
	r.nextOffset = -1
	return r, nil
}

func (s *Storage) readStream(ctx context.Context, k string, c *cache) (io.ReadSeekCloser, error) {
	r, err := s.get(ctx, k, c)
	if err != nil {
		return nil, err
	}
	if r.plain != nil {
		return r.plain, nil
	}
	return r, nil
}

func (s *Storage) get(ctx context.Context, k string, c *cache) (*reader, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancelCause(ctx)
	r := &reader{ctx: ctx, key: k, owner: s, cancel: cancel, cache: c, index: -1}
	s.mu.Lock()
	s.streams[r] = struct{}{}
	s.mu.Unlock()
	raw, err := s.raw.Get(ctx, k)
	if err != nil {
		r.detach()
		return nil, err
	}
	f := new(format)
	n, err := io.ReadFull(raw, f.header[:])
	if s.cfg.AllowPlain && (err == nil || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)) && (n < len(version) || string(f.header[:len(version)]) != version) {
		// An original from before the codec: hand it out as it is. The
		// handle stays registered, so Delete still revokes it.
		size, err := raw.Seek(0, io.SeekEnd)
		if err == nil {
			_, err = raw.Seek(0, io.SeekStart)
		}
		if err != nil {
			r.detach()
			raw.Close()
			return nil, err
		}
		f.Info = Info{Size: size}
		r.plain, r.format = plainReader{raw, r}, f
		return r, nil
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		err = ErrIntegrity
	}
	if err == nil {
		err = s.bind(f, k, false)
	}
	if err == nil {
		var size int64
		size, err = raw.Seek(0, io.SeekEnd)
		if err == nil && size != f.total() {
			err = ErrIntegrity
		}
	}
	if err == nil {
		err = context.Cause(ctx)
	}
	if err != nil {
		r.detach()
		raw.Close()
		return nil, err
	}
	r.raw, r.format = raw, f
	return r, nil
}

// Inspect reads an object's header: its size and key id. A legacy plain
// object (AllowPlain) reports an empty Format and KeyID.
func (s *Storage) Inspect(ctx context.Context, k string) (Info, error) {
	r, err := s.get(ctx, k, nil)
	if err != nil {
		return Info{}, err
	}
	if r.plain != nil {
		return Info{Size: r.Size}, r.plain.Close()
	}
	return r.Info, r.Close()
}

func (s *Storage) Stat(ctx context.Context, k string) (int64, error) {
	info, err := s.Inspect(ctx, k)
	return info.Size, err
}

// plainReader is a legacy object handed out as it is; closing it
// unregisters the stream.
type plainReader struct {
	io.ReadSeekCloser
	r *reader
}

func (p plainReader) Close() error {
	err := p.ReadSeekCloser.Close()
	p.r.detach()
	return err
}

func (r *reader) release() {
	if r.pin != nil {
		r.cache.release(r.pin)
	}
	r.pin = nil
	r.index = -1
	r.data = nil
}

func (r *reader) detach() {
	r.owner.mu.Lock()
	delete(r.owner.streams, r)
	r.owner.mu.Unlock()
	r.cancel(nil)
}

func (r *reader) Close() error {
	if r.raw == nil {
		return nil
	}
	r.release()
	err := r.raw.Close()
	r.raw = nil
	r.detach()
	return err
}

func (r *reader) Seek(offset int64, whence int) (int64, error) {
	if r.raw == nil {
		return 0, os.ErrClosed
	}
	if err := context.Cause(r.ctx); err != nil {
		return r.pos, err
	}
	var err error
	r.pos, err = seek(r.pos, r.Size, offset, whence)
	if r.pos >= r.Size || r.pos/chunkSize != r.index {
		r.release()
	}
	return r.pos, err
}

func (r *reader) Read(b []byte) (int, error) {
	if r.raw == nil {
		return 0, os.ErrClosed
	}
	if err := context.Cause(r.ctx); err != nil {
		return 0, err
	}
	if r.pos >= r.Size {
		return 0, io.EOF
	}
	if len(b) == 0 {
		return 0, nil
	}
	i := r.pos / chunkSize
	if i != r.index {
		r.release()
		if err := r.fetch(i); err != nil {
			return 0, err
		}
		r.index = i
	}
	// No bytes from a revoked handle can escape after Delete returns.
	r.owner.mu.Lock()
	defer r.owner.mu.Unlock()
	if err := context.Cause(r.ctx); err != nil {
		return 0, err
	}
	n := copy(b, r.data[r.pos%chunkSize:])
	r.pos += int64(n)
	return n, nil
}

func (r *reader) fetch(i int64) error {
	name := r.prefix + strconv.FormatInt(i, 16) + ".avc1"
	if r.cache != nil {
		r.pin, r.data = r.cache.load(name, r.format, i)
		if r.pin != nil {
			return nil
		}
	}
	off := r.offset(i)
	if r.bulk == nil || off != r.nextOffset {
		if _, err := r.raw.Seek(off, io.SeekStart); err != nil {
			return err
		}
		if r.bulk != nil {
			r.bulk.Reset(r.raw)
		}
	}
	var src io.Reader = r.raw
	if r.bulk != nil {
		src = r.bulk
	}
	r.nextOffset = -1
	b := make([]byte, r.length(i)+r.extra)
	if err := readExact(src, b); err != nil {
		return err
	}
	r.nextOffset = off + int64(len(b))
	p, err := r.open(i, b)
	if err != nil {
		return err
	}
	if r.cache != nil {
		r.pin = r.cache.store(r.ctx, name, b)
	}
	r.data = p
	return nil
}

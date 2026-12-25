package server

// Originals kept elsewhere in the backup (DESIGN §9, *One backup scope*;
// leader 22 Dec, "ook van elders"). An original whose only copy is on the
// machine that holds class:recordings, in the S3 bucket or, for a video,
// at Frameworks, is read over the existing link or client, checked against
// the SHA-256 the database recorded, and sealed into the backup like a file
// on this host, under the name it has here. So every original has a
// second copy, and Hersteltest expects it like any other.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// remoteOriginals lists the originals with no copy on this host.
func (s *server) remoteOriginals(ctx context.Context) ([]liveFile, error) {
	query := `
 SELECT 'rec',r.id,r.ext,r.local_token,r.size,c.object_key,c.target,c.digest
 FROM recordings r JOIN recording_copies c ON c.recording_id=r.id
 WHERE c.local_ok=0 AND c.s3_ok=1 AND r.state!='uploading'
 UNION ALL SELECT 'parts',0,'',object_key,bytes,object_key,target,digest FROM recording_parts WHERE policy='s3'
 UNION ALL SELECT 'card',id,ext,'',size,object_key,target,digest FROM card_recordings
 WHERE local_ok=0 AND remote_ok=1 AND state='ready' AND object_key!=''
 UNION ALL SELECT 'media',m.id,c.ext,'',c.size,c.object_key,c.target,c.digest
 FROM media m JOIN media_copies c ON c.media_id=m.id WHERE c.local_ok=0 AND c.s3_ok=1`
	rows, err := s.st.DB.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []liveFile
	for rows.Next() {
		var kind, ext, token, key, target, digest string
		var id, size int64
		if err := rows.Scan(&kind, &id, &ext, &token, &size, &key, &target, &digest); err != nil {
			return nil, err
		}
		f := liveFile{class: "recordings", bytes: size, digest: digest}
		switch kind {
		case "rec":
			f.name = localKey(id, ext, token)
		case "parts":
			f.name = token
		case "card":
			f.name = "card/" + strconv.FormatInt(id, 10) + "." + ext
		case "media":
			if s.mediaLocal() == nil {
				continue
			}
			f.class, f.name = "media", mOrig(id, ext)
		}
		if s.folderSources()[f.class] == "" {
			continue
		}
		f.fetch = s.remoteReader(kind, id, key, target)
		out = append(out, f)
	}
	return out, rows.Err()
}

// remoteReader opens one original where its placement keeps it.
func (s *server) remoteReader(kind string, id int64, key, target string) func(context.Context) (io.ReadCloser, error) {
	return func(ctx context.Context) (io.ReadCloser, error) {
		if kind == "media" && target == store.FWTarget {
			p, err := s.st.MediaPlacement(ctx, id)
			if err != nil {
				return nil, err
			}
			return s.fwDownload(ctx, p)
		}
		// Either open store (stores.go): every original is backed up
		// wherever it lives.
		st := s.storeAt(target)
		if st == nil {
			return nil, errTarget
		}
		return st.Get(ctx, key)
	}
}

// fetchOriginal: a path to read f from. A file on this host is its own
// path; an original kept elsewhere is copied into work first and checked
// against its size and SHA-256. done removes the copy.
func (s *server) fetchOriginal(ctx context.Context, f liveFile, work string) (string, func(), error) {
	if f.fetch == nil {
		return f.path, func() {}, nil
	}
	if f.digest == "" {
		return "", nil, errChecksum
	}
	if err := os.MkdirAll(work, 0o700); err != nil {
		return "", nil, err
	}
	if free, ok := diskFree(work); ok && uint64(f.bytes)+folderMargin > free {
		return "", nil, errWorkFull
	}
	r, err := f.fetch(ctx)
	if err != nil {
		return "", nil, err
	}
	defer r.Close()
	tmp, err := os.CreateTemp(work, "original-*.part")
	if err != nil {
		return "", nil, err
	}
	done := func() { os.Remove(tmp.Name()) }
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(r, f.bytes+1))
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err == nil && (n != f.bytes || hex.EncodeToString(h.Sum(nil)) != f.digest) {
		err = fmt.Errorf("%w: %s", errChecksum, f.name)
	}
	if err != nil {
		done()
		return "", nil, err
	}
	return tmp.Name(), done, nil
}

// recordMediaDigests records the SHA-256 of every ready photo or video
// original on this host that has neither a placed copy nor a recorded
// digest (media_digests), before a backup takes its snapshot. Each original
// is read once in its life for this.
func (s *server) recordMediaDigests(ctx context.Context, now int64) error {
	if s.mediaLocal() == nil {
		return nil
	}
	rows, err := s.st.DB.QueryContext(ctx, `SELECT m.id,m.ext FROM media m
 WHERE m.state='ready' AND m.ext!='' AND NOT EXISTS(SELECT 1 FROM media_copies c WHERE c.media_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM media_digests d WHERE d.media_id=m.id)`)
	if err != nil {
		return err
	}
	type item struct {
		id  int64
		ext string
	}
	var todo []item
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.id, &it.ext); err != nil {
			rows.Close()
			return err
		}
		todo = append(todo, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, it := range todo {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		name := mOrig(it.id, it.ext)
		f, err := os.Open(s.media.Path(name))
		if err != nil {
			continue // not on this host: nothing to record
		}
		h := sha256.New()
		n, err := io.Copy(h, f)
		f.Close()
		if err != nil {
			continue
		}
		if err := s.st.RecordMediaDigest(ctx, it.id, name, n, hex.EncodeToString(h.Sum(nil)), now); err != nil {
			return err
		}
	}
	return nil
}

// OriginalSource lets a band move read originals kept elsewhere the way
// the backup does (OPR-7): the export of a band takes an original whose
// only copy is on the recordings machine, in the S3 bucket or, for a
// video, at Frameworks, over the existing link or client, and checks it
// against the size and SHA-256 the database recorded.
type OriginalSource interface {
	// Original: the size, digest and a reader of original id of kind
	// ("rec": a recording, "media": a photo or video) when its only copy is
	// elsewhere and this server can reach it. ok false: not elsewhere, or
	// not reachable from here (then it counts as missing).
	Original(ctx context.Context, kind string, id int64) (size int64, digest string, open func(context.Context) (io.ReadCloser, error), ok bool)
}

func (s *server) Original(ctx context.Context, kind string, id int64) (int64, string, func(context.Context) (io.ReadCloser, error), bool) {
	var q string
	switch kind {
	case "rec":
		q = `SELECT r.size, c.object_key, c.target, c.digest FROM recordings r JOIN recording_copies c ON c.recording_id = r.id
			WHERE r.id = ? AND c.local_ok = 0 AND c.s3_ok = 1 AND c.digest != ''`
	case "media":
		q = `SELECT c.size, c.object_key, c.target, c.digest FROM media_copies c WHERE c.media_id = ? AND c.local_ok = 0 AND c.s3_ok = 1 AND c.digest != ''`
	default:
		return 0, "", nil, false
	}
	var size int64
	var key, target, digest string
	if s.st.DB.QueryRowContext(ctx, q, id).Scan(&size, &key, &target, &digest) != nil {
		return 0, "", nil, false
	}
	if !(kind == "media" && target == store.FWTarget) && (target != s.target || s.remote == nil) {
		return 0, "", nil, false
	}
	return size, digest, s.remoteReader(kind, id, key, target), true
}

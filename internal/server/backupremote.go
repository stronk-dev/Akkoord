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
		if target != s.target || s.remote == nil {
			return nil, errTarget
		}
		return s.remote.Get(ctx, key)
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

package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Where media files live (docs/SESSION_PHOTOS.md §8.2, §8.6). One interface,
// so an S3-compatible backend (Garage, …) can be added later without touching
// the handlers; today there is the local directory (-media, default media/
// next to the database, which can be a big disk or a NAS mounted there).
//
// Every file of item id is named "<id>.<what>": <id>.part while uploading,
// <id>.o.<ext> the original (metadata removed), <id>.d.jpg the display copy,
// <id>.t.jpg the thumbnail, <id>.p.jpg a video's poster, <id>.z.mp4 the low copy, <id>.s.mp4 the
// playback copy. Only originals need a backup; the rest is made again.
type mediaStorage interface {
	// Path is a local path for name to read or write (ffmpeg and the image
	// code work on files). A remote backend returns a local cache path here.
	Path(name string) string
	// Commit tells the backend that the file at Path(name) is complete (a
	// remote backend uploads it; local: nothing to do).
	Commit(name string) error
	// Open opens name for serving with Range support.
	Open(name string) (*os.File, error)
	// RemoveItem removes every file of item id.
	RemoveItem(id int64)
	// Free is the free space where new files go (false: unknown).
	Free() (uint64, bool)
	// Size is a file's size (0 when missing).
	Size(name string) int64
	// Ensure creates the storage when needed.
	Ensure() error
}

type localMedia struct{ dir string }

func (l localMedia) Path(name string) string            { return filepath.Join(l.dir, name) }
func (l localMedia) Commit(string) error                { return nil }
func (l localMedia) Open(name string) (*os.File, error) { return os.Open(l.Path(name)) }
func (l localMedia) Free() (uint64, bool)               { return diskFree(l.dir) }
func (l localMedia) Ensure() error                      { return os.MkdirAll(l.dir, 0o700) }
func (l localMedia) Size(name string) int64 {
	if st, err := os.Stat(l.Path(name)); err == nil {
		return st.Size()
	}
	return 0
}
func (l localMedia) RemoveItem(id int64) {
	matches, _ := filepath.Glob(filepath.Join(l.dir, strconv.FormatInt(id, 10)+".*"))
	for _, f := range matches {
		os.Remove(f)
	}
}

// Names of an item's files.
func mPart(id int64) string             { return strconv.FormatInt(id, 10) + ".part" }
func mOrig(id int64, ext string) string { return strconv.FormatInt(id, 10) + ".o." + ext }
func mDisplay(id int64) string          { return strconv.FormatInt(id, 10) + ".d.jpg" }
func mThumb(id int64) string            { return strconv.FormatInt(id, 10) + ".t.jpg" }
func mPoster(id int64) string           { return strconv.FormatInt(id, 10) + ".p.jpg" }
func mLow(id int64) string              { return strconv.FormatInt(id, 10) + ".z.mp4" }
func mStream(id int64) string           { return strconv.FormatInt(id, 10) + ".s.mp4" }

// ---------- options ----------

const (
	DefaultMediaMaxMB    = 4096 // per file
	DefaultMediaQuotaGB  = 500  // per band
	mediaQuotaWarn       = 0.8  // lids see a warning from here
	mediaURLLife         = 6 * time.Hour
	mediaURLKeyFile      = ".urlkey"
	mediaAbandonedAfter  = 7 * 24 * time.Hour
	maxMediaPerShareCall = 500
)

// WithMedia stores photos and videos under dir. maxFile and quota are bytes
// (0: no limit); origin, when set, is a separate media host (bypassing
// Cloudflare) that media URLs point at, with signed short-lived tokens.
func WithMedia(dir string, maxFile, quota int64, origin string) Option {
	return func(s *server) {
		if dir != "" {
			s.media = localMedia{dir}
		}
		s.mediaMax, s.mediaQuota, s.mediaOrigin = maxFile, quota, strings.TrimRight(origin, "/")
		s.imgSem = make(chan struct{}, 1)
	}
}

// ---------- URLs ----------

// mediaSrc is the URL a viewer's browser loads file v of an item from: the
// API path (the app adds the band), or a signed URL on the media host.
func (s *server) mediaSrc(ws, id int64, v string) string {
	if ws == 0 {
		return "/api/me/media/" + strconv.FormatInt(id, 10) + "/file?v=" + v
	}
	if s.mediaOrigin == "" {
		return "/api/media/" + strconv.FormatInt(id, 10) + "/file?v=" + v
	}
	exp := time.Now().Add(mediaURLLife).Truncate(time.Hour).Add(time.Hour).Unix() // stable for an hour
	return fmt.Sprintf("%s/m/%d/%d/%s?e=%d&t=%s", s.mediaOrigin, ws, id, v, exp, s.mediaToken(ws, id, v, exp))
}

func (s *server) mediaToken(ws, id int64, v string, exp int64) string {
	m := hmac.New(sha256.New, s.mediaKey())
	fmt.Fprintf(m, "%d.%d.%s.%d", ws, id, v, exp)
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// mediaKey is the secret of the signed URLs, kept next to the media.
func (s *server) mediaKey() []byte {
	s.mediaKeyOnce.Do(func() {
		p := s.media.Path(mediaURLKeyFile)
		if b, err := os.ReadFile(p); err == nil && len(b) >= 32 {
			s.mediaSecret = b
			return
		}
		b := make([]byte, 32)
		rand.Read(b)
		s.media.Ensure()
		os.WriteFile(p, b, 0o600)
		s.mediaSecret = b
	})
	return s.mediaSecret
}

// signedMedia serves GET /m/{ws}/{id}/{v}?e=&t= on the media host: no
// cookie, the token is the permission (issued only to someone who could see
// the item then; a deleted item is gone).
func (s *server) signedMedia(w http.ResponseWriter, r *http.Request) {
	if s.media == nil || s.mediaOrigin == "" {
		http.NotFound(w, r)
		return
	}
	ws, err1 := strconv.ParseInt(r.PathValue("ws"), 10, 64)
	id, err2 := strconv.ParseInt(r.PathValue("id"), 10, 64)
	v := r.PathValue("v")
	exp, err3 := strconv.ParseInt(r.URL.Query().Get("e"), 10, 64)
	tok := r.URL.Query().Get("t")
	if err1 != nil || err2 != nil || err3 != nil || exp < time.Now().Unix() ||
		!hmac.Equal([]byte(tok), []byte(s.mediaToken(ws, id, v, exp))) {
		http.NotFound(w, r)
		return
	}
	it, err := s.st.MediaByID(r.Context(), ws, id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	s.serveMediaFile(w, r, it, v)
}

// copyFile copies src to dst (through a temporary name).
func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".tmp"
	out, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, dst)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

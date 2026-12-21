package server

import (
	"context"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func releaseSound(id int64) string { return strconv.FormatInt(id, 10) + ".release.m4a" }

// A separate derivative, alongside the playback copies. Never serve a
// video as audio, even when the operator switches delivery off later.
func (s *server) prepareReleaseSound(ctx context.Context, v store.Media) error {
	unlock := s.mediaLocks.lock(v.ID)
	defer unlock()
	name := releaseSound(v.ID)
	if s.media.Size(name) > 0 {
		return nil
	}
	if !s.mediaFF() || v.Duration > maxRecDuration {
		return store.ErrBadChoice
	}
	limit := int64(v.Duration*40000) + (1 << 20)
	if free, ok := s.media.Free(); !ok || free < diskReserve+uint64(limit) {
		return errDiskFull
	}
	source, done, err := s.mediaSource(ctx, v)
	if err != nil {
		return err
	}
	defer done()
	target := s.media.Path(name)
	dir, err := os.MkdirTemp(filepath.Dir(target), ".release-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	out := filepath.Join(dir, "sound.m4a")
	if _, _, err = s.extractVideoSound(ctx, source, out, limit, v.Duration); err != nil {
		return err
	}
	if err = os.Rename(out, target); err != nil {
		return err
	}
	return s.media.Commit(name)
}

func (s *server) videoSource(ctx context.Context, x store.Release) (store.Media, store.Recording, error) {
	v, err := s.st.ReleaseVideo(ctx, x)
	if err != nil || s.media == nil {
		return store.Media{}, store.Recording{}, store.ErrNotFound
	}
	day := v.Night.Day
	if day == "" {
		day = s.now().Format(time.DateOnly)
	}
	// Keep the private filename and tray metadata out of the publisher list.
	return v, store.Recording{Name: "Video", Day: day, Event: v.Night.Event, Song: v.Song, Duration: v.Duration, Mime: "audio/mp4", Ext: "m4a", Size: s.media.Size(releaseSound(v.ID))}, nil
}

func (s *server) loadReleaseVideo(ctx context.Context, c *releaseCtx) {
	var err error
	c.video, c.rec, err = s.videoSource(ctx, c.x)
	c.recOK = err == nil
	c.own = c.recOK && c.x.OwnWork
	if c.x.Account != 0 {
		c.take = store.CardRecording{Name: c.rec.Name, Duration: c.rec.Duration, Size: c.rec.Size, Mime: c.rec.Mime, Ext: c.rec.Ext}
	}
}

func (s *server) prepareVideoRelease(w http.ResponseWriter, r *http.Request, x store.Release) bool {
	if x.MediaID == 0 {
		return true
	}
	v, _, err := s.videoSource(r.Context(), x)
	if err != nil {
		writeErr(w, 404, "video")
		return false
	}
	if err := s.prepareReleaseSound(r.Context(), v); err != nil {
		writeJSON(w, 422, map[string]any{"error": "cannot prepare audio track", "video_audio": true})
		return false
	}
	return true
}

func (s *server) serveReleaseSound(w http.ResponseWriter, r *http.Request, c releaseCtx, download bool) {
	f, err := s.media.Open(releaseSound(c.video.ID))
	if err != nil {
		writeErr(w, 404, "no listening copy")
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", "audio/mp4")
	h.Set("Cache-Control", "private, no-store")
	h.Set("X-Robots-Tag", "noindex")
	if download {
		h.Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(c.x.Title+".m4a"))
	}
	http.ServeContent(w, r, "", time.UnixMilli(c.x.UpdatedAt), f)
}

func (s *server) releaseVideo(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	v := r.URL.Query().Get("v")
	if c.video.ID == 0 || v != "s" && v != "z" || r.URL.Query().Has("dl") {
		writeErr(w, 404, "not found")
		return
	}
	s.serveMediaFile(w, r, c.video, v)
}

func (s *server) releaseVideoPlay(w http.ResponseWriter, r *http.Request) {
	s.resolveVideo(w, r, func() (store.Media, bool) {
		c, ok := s.visibleRelease(w, r)
		if ok && c.video.ID == 0 {
			writeErr(w, 404, "not found")
			ok = false
		}
		return c.video, ok
	})
}

// Only the detail page asks for an edge. On failure it keeps the signed
// audio URL. There is deliberately no public Akkoord video file route.
func (s *server) publicVideo(w http.ResponseWriter, r *http.Request, c releaseCtx, page *pubReleaseView) {
	if c.video.ID == 0 {
		return
	}
	page.IsVideo = true
	ctx := r.Context()
	grant, ok := s.checkedVideoGrant(ctx, c.video, func() (store.Media, bool) {
		if c.x.Account != 0 {
			fresh, ok := s.musicianRelease(ctx, c.x.Account, c.x.ID)
			return fresh.video, ok && s.cardPublicPath(ctx, c.x.Account) == "/muzikant/"+page.Slug
		}
		fresh, ok := s.publicRelease(ctx, c.x.Band, c.x.ID)
		return fresh.video, ok && s.publicSlug(ctx, c.x.Band) == page.Slug
	})
	if !ok || grant.Token == "" {
		return
	}
	u, err := url.Parse(grant.HLS)
	if err != nil || u.Scheme != "https" || u.Host == "" || strings.ContainsAny(u.Host, " ;'") {
		return
	}
	q := u.Query()
	q.Set("fwjwt", grant.Token)
	u.RawQuery = q.Encode()
	page.Video = u.String()
	h := w.Header()
	h.Set("Cache-Control", "private, no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", strings.Replace(publicCSP("'none'"), "media-src 'self'", "media-src 'self' https://"+u.Host, 1))
}

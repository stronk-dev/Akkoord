package server

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// SQLite can reuse a deleted media ID. A stale copy left by an interrupted
// cleanup must never be selected for a different source.
func releaseSound(v store.Media) string {
	return fmt.Sprintf("%d.release.%d.%x.m4a", v.ID, v.CreatedAt, sha256.Sum256([]byte(v.SHA)))
}

// A separate derivative, alongside the playback copies. Never serve a
// video as audio, even when the operator switches delivery off later.
func (s *server) prepareReleaseSound(ctx context.Context, v store.Media) error {
	unlock := s.mediaLocks.lock(v.ID)
	defer unlock()
	name := releaseSound(v)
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
	s.releaseSoundWave(ctx, v, out, dir)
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
	return v, store.Recording{Name: "Video", Day: day, Event: v.Night.Event, Song: v.Song, Duration: v.Duration, Mime: "audio/mp4", Ext: "m4a", Size: s.media.Size(releaseSound(v))}, nil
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
	f, err := s.media.Open(releaseSound(c.video))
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

// Detail pages never resolve an edge. They link to the same explicit
// player as replays, with an independent key and the signed audio fallback.
func (s *server) publicReleaseVideo(r *http.Request, c releaseCtx, page *pubReleaseView) {
	if c.video.ID == 0 {
		return
	}
	page.IsVideo = true
	if now := s.now().UnixMilli(); c.x.PremiereLive(now) {
		page.Premiere = true
		// The public page has no script. A media fragment also lets audio-only
		// visitors join from the current position when they open this page.
		if page.Audio != "" {
			page.Audio += fmt.Sprintf("#t=%.3f", float64(now-c.x.CreatedAt)/1000)
		}
	}
	key := s.st.ReleaseVideoKey(r.Context(), c.x.ID)
	if key != "" {
		if _, ok := s.publicLiveFor(r, key); ok {
			page.Video = "/kijken/" + key
		}
	}
}

// Called both before and after the provider lookup and on each renewal.
// The key locates a release, not its stream, source video or original chat.
func (s *server) releasedVideo(ctx context.Context, key string, acct int64) (store.PublicLive, bool) {
	var zero store.PublicLive
	x, err := s.st.VideoReleaseByKey(ctx, key)
	if err != nil || x.MediaID == 0 || x.Audience != store.AudPublic || !x.OwnWork || x.ReleaseAt != 0 || x.State != "live" || x.ModHidden {
		return zero, false
	}
	if x.Account != 0 {
		owner, _, _, ok := s.publicMusician(ctx, s.st.CardPage(ctx, x.Account).Slug)
		if !ok || owner != x.Account || !s.st.CardChannelVisible(ctx, acct, x.Account) {
			return zero, false
		}
	} else {
		ws, _, ok := s.visiblePublicBand(ctx, s.publicSlug(ctx, x.Band))
		if !ok || ws != x.Band || acct != 0 && s.st.ReleaseBlocked(ctx, x.Band, acct) {
			return zero, false
		}
	}
	if _, err := s.st.ReleaseVideo(ctx, x); err != nil {
		return zero, false
	}
	b, err := s.st.LiveBudget(ctx, x.Band, x.Account)
	if err != nil || !b.Video || !b.Public {
		return zero, false
	}
	v, err := s.st.PublicFWVideo(ctx, x.MediaID)
	if err != nil {
		return zero, false
	}
	return store.PublicLive{Key: key, Title: x.Title, Date: x.Day, Replay: true, Parts: 1, Workspace: x.Band, Owner: x.Account, Media: x.MediaID, VideoAudience: v.Audience(), PremiereStart: x.CreatedAt, PremiereUntil: x.PremiereUntil}, true
}

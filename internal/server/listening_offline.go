package server

import (
	"fmt"
	"github.com/stronk-dev/akkoord/internal/store"
	"net/http"
	"os"
	"time"
)

// Only release ids and freshness stamps cross the wire on revalidation.
// Keep the original save order and invalidate a cache hit on recut or resave.
type offlineEntry struct {
	ID      int64  `json:"id"`
	Saved   int64  `json:"saved"`
	Version string `json:"version"`
}

func (c releaseCtx) offlineEntry(saved int64) offlineEntry {
	return offlineEntry{c.x.ID, saved, fmt.Sprintf("%d.%d.%d", c.x.UpdatedAt, c.rec.Rev, saved)}
}

func (s *server) offlineList(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	tiers, err := s.st.AccountTiers(ctx, m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	list := []offlineEntry{}
	var at, id int64
	for {
		rows, err := s.st.ListeningCandidates(ctx, m.Account, "offline", "", at, id)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, row := range rows {
			at, id = row.At, row.Release.ID
			c, err := s.releaseContext(ctx, m, row.Release, tiers)
			if err != nil {
				serverErr(w, err)
				return
			}
			if c.visible() {
				list = append(list, c.offlineEntry(at))
			}
		}
		if len(rows) < store.FeedBatch {
			break
		}
	}
	writeJSON(w, 200, map[string]any{"account": m.Account, "items": list})
}

func (s *server) setOfflineRelease(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On == nil {
		writeErr(w, 400, "on required")
		return
	}
	var c releaseCtx
	if *req.On {
		c, ok = s.visibleRelease(w, r)
		if !ok {
			return
		}
		if c.x.ReleaseAt != 0 {
			writeErr(w, 404, "not found")
			return
		}
	}
	saved, err := s.st.SetOfflineRelease(r.Context(), member(r).Account, id, *req.On)
	if err != nil {
		storeErr(w, err)
		return
	}
	if !*req.On {
		w.WriteHeader(204)
		return
	}
	writeJSON(w, 200, c.offlineEntry(saved))
}

// A copy never counts as a play. Recheck the save and the audience here
// too, even if the client just got permission to keep this release.
func (s *server) offlineAudio(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	m := member(r)
	saved, err := s.st.OfflineRelease(r.Context(), m.Account, c.x.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	if c.x.ReleaseAt != 0 || s.recDir == "" && c.video.ID == 0 {
		writeErr(w, 404, "not found")
		return
	}
	w.Header().Set("X-Akkoord-Account", fmt.Sprint(m.Account))
	w.Header().Set("X-Akkoord-Version", c.offlineEntry(saved).Version)
	if s.releaseCopy(w, r, c, r.URL.Query().Get("v") == "rlow") {
		return
	}
	// With no encoder only formats with a tag-free streaming view are safe.
	if c.x.Account != 0 {
		s.serveCardRec(w, r, personalSample{CardRecording: c.take}, false)
		return
	}
	rec := c.rec
	if rec.Ext == "mp3" || rec.Ext == "wav" {
		f, err := s.original(r.Context(), rec.ID, rec.Ext)
		if err != nil {
			audioReadError(w, err)
			return
		}
		defer f.Close()
		if view, err := strippedAudio(f, rec.Ext, rec.Size); err == nil {
			w.Header().Set("Content-Type", rec.Mime)
			w.Header().Set("Cache-Control", "private, no-store")
			w.Header().Set("Content-Disposition", "inline")
			http.ServeContent(w, r, "", time.Time{}, view)
			return
		}
	}
	writeErr(w, 409, "no listening copy")
}

func (s *server) releaseCopy(w http.ResponseWriter, r *http.Request, c releaseCtx, low bool) bool {
	if c.video.ID != 0 {
		s.serveReleaseSound(w, r, c, false)
		return true
	}
	if c.x.Account != 0 {
		return low && c.take.Proxy != "" && s.serveListeningFile(w, r, s.cardPath(c.take.ID, "rlow.webm"))
	}
	if low && c.rec.RLow && s.serveListeningFile(w, r, s.derivedPath(c.rec.ID, "rlow.webm")) {
		return true
	}
	return c.rec.Proxy != "" && s.serveListeningFile(w, r, s.derivedPath(c.rec.ID, "proxy."+c.rec.Proxy))
}

func (s *server) serveListeningFile(w http.ResponseWriter, r *http.Request, path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	w.Header().Set("Content-Type", "audio/webm")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, "", time.Time{}, f)
	return true
}

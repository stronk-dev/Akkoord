package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func adminPageList[T any](s *server, w http.ResponseWriter, r *http.Request, load func(context.Context, store.AdminQuery) (store.AdminPage[T], error)) {
	values := r.URL.Query()
	q := store.AdminQuery{Page: 1, Q: cleanName(values.Get("q"), 100), BandName: cleanName(values.Get("bandName"), 100), AccountName: cleanName(values.Get("accountName"), 100), Category: values.Get("category"), Sort: values.Get("sort"), Plan: values.Get("plan"), MediaQuota: s.mediaQuota}
	for _, f := range []struct {
		name string
		dst  *int64
	}{{"band", &q.Band}, {"account", &q.Account}} {
		if raw := values.Get(f.name); raw != "" {
			id, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || id < 1 {
				writeErr(w, 400, "bad filter")
				return
			}
			*f.dst = id
		}
	}
	if raw := values.Get("page"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			writeErr(w, 400, "bad page")
			return
		}
		q.Page = n
	}
	out, err := load(r.Context(), q)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, 400, "bad category or sort")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *server) adminModeration(w http.ResponseWriter, r *http.Request) {
	adminPageList(s, w, r, s.st.AdminModeration)
}

func (s *server) adminBandDetail(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	b, err := s.st.AdminBandByID(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	members, err := s.st.AdminMembers(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"band": b, "members": members, "max_recording_mb": s.recMax >> 20, "max_media_mb": s.mediaMax >> 20, "media_quota_mb": s.mediaQuota >> 20})
}

func (s *server) attention(ctx context.Context, failed int) map[string]any {
	offline, disks := []string{}, []string{}
	if s.stems != nil && s.partsMachines() > 0 && s.stems.status(s) == nil {
		offline = append(offline, "parts")
	}
	if v := s.vaultReport(); v != nil && v.Enabled && v.Machine != "" && (!v.Connected || !v.Healthy) {
		offline = append(offline, "storage")
	}
	// Only stat configured filesystems. The overview must never walk a
	// directory tree or count an absent integration as an outage.
	seen := map[uint64]bool{}
	inspect := func(label, dir string) {
		if dev, ok := diskDevice(dir); ok {
			if seen[dev] {
				return
			}
			seen[dev] = true
		}
		if total := diskTotal(dir); total > 0 {
			if free, ok := diskFree(dir); ok && free < uint64(total)/5 {
				disks = append(disks, label)
			}
		}
	}
	if path := s.st.DBFile(ctx); path != "" {
		inspect("db", filepath.Dir(path))
	}
	inspect("recordings", s.recDir)
	if lm, ok := s.media.(localMedia); ok {
		inspect("media", lm.dir)
	}
	stale := false
	if s.backupStamp != "" {
		fi, err := os.Stat(s.backupStamp)
		stale = err != nil || time.Since(fi.ModTime()) > backupStale
	}
	return map[string]any{"failed_jobs": failed, "offline_workers": offline, "disks": disks, "stale_backup": stale}
}

package server

import (
	"context"
	"io"
	"net/http"
	"slices"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// crewAsset deliberately carries no signed URLs, uploader or album metadata.
type crewAsset struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Video bool   `json:"video"`
}

// Only material already shared with the host band is eligible for selection.
// Check as a non-uploader even when the host happens to own the item.
func crewMediaEligible(it store.Media) bool {
	return (it.Kind == "video" || it.Kind == "photo") && mayViewMedia(0, tierLid, it, false)
}

func crewAssets(ctx context.Context, db crewQuery, ws, event int64) ([]crewAsset, error) {
	rows, err := db.QueryContext(ctx, `SELECT id, name, kind, shared_at, state, warn FROM media
		WHERE workspace_id = ? AND event_id = ? AND event_id > 0 AND shared_at IS NOT NULL
		ORDER BY taken_at, id`, ws, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []crewAsset{}
	for rows.Next() {
		var it store.Media
		if err := rows.Scan(&it.ID, &it.Name, &it.Kind, &it.SharedAt, &it.State, &it.Warn); err != nil {
			return nil, err
		}
		if crewMediaEligible(it) {
			out = append(out, crewAsset{ID: it.ID, Name: it.Name, Video: it.Kind == "video"})
		}
	}
	return out, rows.Err()
}

// crewMedia checks the assignment on every request, including video ranges.
// Never mint a signed /m link that could outlive the assignment.
func (s *server) crewMedia(seat bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		asset, err := strconv.ParseInt(r.PathValue("asset"), 10, 64)
		if err != nil || asset <= 0 || s.media == nil {
			eventErr(w, store.ErrNotFound)
			return
		}
		event, ws, _, selected, err := s.crewAccess(r.Context(), member(r), id, seat)
		if err != nil {
			eventErr(w, err)
			return
		}
		if event <= 0 || !slices.Contains(selected, asset) {
			eventErr(w, store.ErrNotFound)
			return
		}
		it, err := s.st.MediaByID(r.Context(), ws, asset)
		if err != nil {
			eventErr(w, err)
			return
		}
		if it.Night.Event != event || !crewMediaEligible(it) {
			eventErr(w, store.ErrNotFound)
			return
		}
		variant := "d"
		if it.Kind == "video" {
			variant = "s"
		}
		// Neither the variant nor the attachment disposition is caller-controlled.
		r = r.Clone(r.Context())
		r.URL.RawQuery = ""
		s.serveMediaFile(w, r, it, variant)
	}
}

// crewPlot uses the host band's technical plan. No plot link, member data,
// private gig details or editable representation is sent to the helper.
func (s *server) crewPlot(seat bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "private, no-store")
		h.Set("X-Robots-Tag", "noindex")
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		event, ws, role, _, err := s.crewAccess(r.Context(), member(r), id, seat)
		if err != nil {
			eventErr(w, err)
			return
		}
		if role != "sound" {
			eventErr(w, store.ErrNotFound)
			return
		}
		s.renderCrewPlot(w, r, ws, event, func() bool {
			_, _, _, _, err := s.crewAccess(r.Context(), member(r), id, seat)
			if err != nil {
				eventErr(w, err)
				return false
			}
			return true
		})
	}
}

func (s *server) renderCrewPlot(w http.ResponseWriter, r *http.Request, ws, event int64, recheck func() bool) {
	h := w.Header()
	var band string
	ctx := r.Context()
	p, err := s.st.GigPlot(ctx, ws, event)
	if err != nil {
		eventErr(w, err)
		return
	}
	if p.UpdatedAt == 0 {
		eventErr(w, store.ErrNotFound)
		return
	}
	if err = s.st.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id=?`, ws).Scan(&band); err != nil {
		serverErr(w, err)
		return
	}
	plot, _, err := s.stageBody(ctx, ws, event, p)
	if err != nil {
		serverErr(w, err)
		return
	}
	if !recheck() {
		return
	}
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
	h.Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, plotPage(band, plot, p.UpdatedAt))
}

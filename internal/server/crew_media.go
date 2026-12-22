package server

import (
	"context"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/instruments"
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

// A confirmed sound assignment includes the annotated read-only plan.
// A separate technical release to a seat gets only the anonymous projection.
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
		s.renderCrewPlot(w, r, ws, event, false, func() bool {
			_, _, _, _, err := s.crewAccess(r.Context(), member(r), id, seat)
			if err != nil {
				eventErr(w, err)
				return false
			}
			return true
		})
	}
}

func (s *server) renderCrewPlot(w http.ResponseWriter, r *http.Request, ws, event int64, anonymous bool, recheck func() bool) {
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
	if anonymous {
		plot = technicalPlot(plot)
	}
	if !recheck() {
		return
	}
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
	h.Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, plotPage(s.pageText(r), nil, band, plot, p.UpdatedAt))
}

// Build a new view instead of blanking known notes. Every text field in a
// plot, including the instrument and equipment columns, can be handwritten.
// Publish only catalogue words and fixed technical vocabulary. Slot numbers
// join channels to positions locally, without reusing a member identifier.
func technicalPlot(b plotBody) plotBody {
	out := plotBody{House: b.House}
	type key struct {
		anchor int64
		role   string
	}
	slots := map[key]int64{}
	terms := func(v string, allowed ...string) string {
		for _, label := range allowed {
			if strings.EqualFold(label, v) {
				return label
			}
		}
		return ""
	}
	instrument := func(v string) string {
		if i, ok := instruments.Of(v); ok {
			return i.Name
		}
		return plotKinds["overig"]
	}
	position := func(i int64) string { return "Positie " + strconv.FormatInt(i, 10) }
	var n int64
	for _, item := range b.Items {
		if item.Out || plotKinds[item.K] == "" {
			continue
		}
		it := plotItem{K: item.K, X: item.X, Y: item.Y}
		if item.K == "persoon" {
			n++
			it.L, it.Anchor = position(n), n
			for _, role := range item.Roles {
				slots[key{item.Anchor, role}] = n
				name := instrument(role)
				if !slices.Contains(it.Roles, name) {
					it.Roles = append(it.Roles, name)
				}
			}
		}
		out.Items = append(out.Items, it)
	}
	for _, line := range b.Inputs {
		if line.Out {
			continue
		}
		in := plotInput{Ch: line.Ch,
			Src:   terms(line.Src, "Kick", "Snare", "Overhead L", "Overhead R", "Gitaarversterker"),
			Mic:   terms(line.Mic, "Mic", "DI", "SM58", "SM57", "Beta 52"),
			Stand: terms(line.Stand, "kort", "clip", "hoog", "galg")}
		if in.Src == "" {
			base, suffix := line.Src, ""
			for _, end := range []string{" L", " R"} {
				if before, ok := strings.CutSuffix(base, end); ok {
					base, suffix = before, end
					break
				}
			}
			in.Src = instrument(base) + suffix
		}
		if ref := line.Ref; ref != nil {
			if slot := slots[key{ref.M, ref.Role}]; slot != 0 {
				in.Who = position(slot)
				in.Ref = &sourceRef{M: slot, Role: instrument(ref.Role), N: ref.N}
			}
		}
		out.Inputs = append(out.Inputs, in)
	}
	return out
}

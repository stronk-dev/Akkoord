package store

import (
	"context"
	"encoding/json"
	"strings"
)

// Waveform thumbnails for lists (Opnames take strips, the Sessies timeline):
// a few dozen loudness bins from a recording's stored overview peaks, so a
// list can draw a small waveform without fetching 4000 pairs per row. The
// caller passes only ids it already lists for this member; nothing here
// widens what a member sees.

// ThumbBins is how many bins a thumbnail has.
const ThumbBins = 40

// ThumbOf reduces min/max int8 pairs to n bins of 0..99 (the loudest
// absolute value in each bin, relative to the loudest of the whole). Nil
// when there are no peaks or all is silence.
func ThumbOf(peaks []int, n int) []int {
	pairs := len(peaks) / 2
	if pairs == 0 || n <= 0 {
		return nil
	}
	if n > pairs {
		n = pairs
	}
	bins := make([]int, n)
	top := 0
	for i := range pairs {
		v := max(abs(peaks[2*i]), abs(peaks[2*i+1]))
		b := i * n / pairs
		bins[b] = max(bins[b], v)
		top = max(top, v)
	}
	if top == 0 {
		return nil
	}
	for i, v := range bins {
		bins[i] = min(99, v*99/top)
	}
	return bins
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// PeakThumbs returns the thumbnails of the given recordings of band ws that
// have stored overview peaks, and the ids of those without them whose
// multi-resolution peak files exist (peak_rate > 0; the server reads those).
func (s *Store) PeakThumbs(ctx context.Context, ws int64, ids []int64) (map[int64][]int, []int64, error) {
	out, files := map[int64][]int{}, []int64{}
	if len(ids) == 0 {
		return out, files, nil
	}
	args := []any{ws}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, coalesce(peaks_json, ''), peak_rate FROM recordings WHERE workspace_id = ? AND id IN (?`+strings.Repeat(",?", len(ids)-1)+`)`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var raw string
		var rate int
		if err := rows.Scan(&id, &raw, &rate); err != nil {
			return nil, nil, err
		}
		var p []int
		if len(raw) > 2 && json.Unmarshal([]byte(raw), &p) == nil {
			if t := ThumbOf(p, ThumbBins); t != nil {
				out[id] = t
				continue
			}
		}
		if rate > 0 {
			files = append(files, id)
		}
	}
	return out, files, rows.Err()
}

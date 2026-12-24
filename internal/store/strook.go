package store

import "context"

// NightSources lists the sessions recorded on one night (not its takes, not
// condensed versions, not unfinished uploads), all of them: the caller
// decides what the viewer sees (the avondstrook, server/strook.go). night is
// a NightKey; with night "" every session of day counts.
func (s *Store) NightSources(ctx context.Context, ws int64, night, day string) ([]Recording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+recFrom+`
		WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND r.state != 'uploading' AND r.kind = 'session' AND r.source_rev = 0
		AND ((?2 != '' AND (`+NightSQL+`) = ?2) OR (?2 = '' AND r.day = ?3))
		ORDER BY r.id`, ws, night, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Recording{}
	for rows.Next() {
		r, err := scanRecording(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

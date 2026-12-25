package store

import "context"

// OfflineHead is the lightweight index for a refresh. Include version rows
// because changing a non-band version leaves the parent song's rev alone.
// Ink also has an independent revision per layer. The member's own private
// layer and own margin notes add a stamp of their own ("p:", "m:"): only in
// that member's index, so nobody learns that another keeps any.
type OfflineHead struct {
	ID     int64  `json:"id"`
	Rev    int64  `json:"rev"`
	Parent int64  `json:"parent,omitempty"`
	Old    bool   `json:"old,omitempty"`
	Ink    string `json:"ink,omitempty"`
	Timing int64  `json:"timing,omitempty"`
	// Remarks changes when a remark on the song's own sheet is written,
	// edited, settled or removed (its offline layer is read again, W99).
	Remarks string `json:"remarks,omitempty"`
}

func (s *Store) OfflineHeads(ctx context.Context, ws, member int64) ([]OfflineHead, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id, s.head_revision_id, coalesce(s.version_of,0), s.version_old IS NOT NULL,
        coalesce((SELECT group_concat(x, ',') FROM (
          SELECT layer || ':' || rev x FROM (SELECT layer, rev FROM ink WHERE song_id=s.id ORDER BY layer)
          UNION ALL SELECT 'p:' || rev FROM ink_private WHERE song_id=s.id AND member_id=?2
          UNION ALL SELECT 'm:' || count(*) || '.' || sum(rev) || '.' || max(updated_at) FROM margin_notes WHERE song_id=s.id AND member_id=?2 HAVING count(*) > 0)),'')
        ,coalesce((SELECT max(a.id) FROM song_alignment_revisions a LEFT JOIN recordings r ON r.id=a.recording_id
          WHERE a.workspace_id=s.workspace_id AND a.song_id=coalesce(s.version_of,s.id)
          AND a.private_member_id IS NULL AND (a.recording_id IS NULL OR r.visibility='band')
          AND coalesce(a.version_id,0)=CASE WHEN s.version_of IS NULL THEN coalesce(s.band_row,0) ELSE s.id END),0)
        ,coalesce((SELECT count(*) || '.' || max(m.id) || '.' || max(m.updated_at) FROM messages m JOIN conversations v ON v.id=m.conversation_id
          WHERE v.workspace_id=s.workspace_id AND v.song_id=s.id AND v.recording_id IS NULL AND v.event_id IS NULL HAVING count(*) > 0),'')
        FROM songs s WHERE s.workspace_id=?1 AND s.deleted_at IS NULL
          AND (s.version_of IS NULL OR EXISTS (SELECT 1 FROM songs p WHERE p.id=s.version_of AND p.workspace_id=s.workspace_id AND p.deleted_at IS NULL))
        ORDER BY s.id`, ws, member)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OfflineHead{}
	for rows.Next() {
		var h OfflineHead
		if err := rows.Scan(&h.ID, &h.Rev, &h.Parent, &h.Old, &h.Ink, &h.Timing, &h.Remarks); err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

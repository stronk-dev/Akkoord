package store

import (
	"context"
	"encoding/json"
)

// Loose recordings and song tracks ("Sporen", migration 0040, docs/TRACKS.md).
//
// A loose recording is any recording that is not a night's (kind != session):
// a home take of ours, or a track of a song (the original, an instrumental, a
// karaoke track, a stem). It goes through the recordings pipeline as it is
// (upload, chunks, proxies, peaks, the editor) and follows the one visibility
// rule: private to its uploader (and helpers) until shared with the band.
//
// Its song is song_id. A home take also carries that song on its chapters (the
// app gives it one chapter over the whole recording), so it is a version of the
// song like a published take: favourite, reference, Meespelen and the song's
// Opnames panel work on chapters. A track's chapters never link a song: tracks
// are listed in Sporen (SongTracks), not among the song's versions.

// TrackMeta is what a loose recording is: changed with PUT /api/recordings/{id}/track.
type TrackMeta struct {
	Name      string
	Kind      string
	Song      int64
	StemGroup string
	StemLabel string
	OwnWork   bool
	Version   int64 // the song version (0: untagged); checked by the caller
}

// SetTrack changes what recording id is (kind, song, stem group and part, the
// eigen-werk tick, its name) and links its chapters to the song for a home
// take (unlinks them for a track). A session keeps its chapters. The song
// must be checked by the caller; rev + 1.
func (s *Store) SetTrack(ctx context.Context, ws, id, author int64, t TrackMeta) (Recording, error) {
	cur, err := s.Recording(ctx, ws, id)
	if err != nil {
		return cur, err
	}
	chapters := string(cur.Chapters)
	if t.Kind != KindSession {
		var chs []map[string]any
		if json.Unmarshal(cur.Chapters, &chs) == nil {
			for _, c := range chs {
				if t.Kind == KindHome && t.Song != 0 {
					c["song"] = t.Song
					if t.Version != 0 {
						c["version"] = t.Version
					} else {
						delete(c, "version")
					}
				} else {
					delete(c, "version")
					delete(c, "song")
					delete(c, "item")
				}
			}
			if b, err := json.Marshal(chs); err == nil && len(chs) > 0 {
				chapters = string(b)
			}
		}
	}
	part, event, setlist := any(nullable(cur.Part)), any(nullable(cur.Event)), any(nullable(cur.OwnSetlist))
	if t.Kind != KindSession {
		part, event, setlist = nil, nil, nil // a loose recording is no night's (and has no night_id, S96)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return cur, err
	}
	defer tx.Rollback()
	if err := snapshotEdit(ctx, tx, ws, id, 0, true); err != nil {
		return cur, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE recordings SET name = ?, kind = ?, song_id = ?, stem_group = ?, stem_label = ?, own_work = ?,
		chapters_json = ?, part = ?, event_id = ?, setlist_id = ?, night_id = CASE WHEN ? = 'session' THEN night_id END, rev = rev + 1, updated_at = ?, version_id = ?
		WHERE workspace_id = ? AND id = ? AND parent_id IS NULL AND source_rev = 0 AND rev=?`,
		t.Name, t.Kind, nullable(t.Song), nullable(t.StemGroup), t.StemLabel, t.OwnWork, chapters, part, event, setlist, t.Kind, now(), nullable(t.Version), ws, id, cur.Rev)
	if err != nil {
		return cur, err
	}
	if n, err := res.RowsAffected(); err != nil {
		return cur, err
	} else if n != 1 {
		return cur, ErrStale
	}
	if err := snapshotEdit(ctx, tx, ws, id, author, false); err != nil {
		return cur, err
	}
	if err := tx.Commit(); err != nil {
		return cur, err
	}
	return s.Recording(ctx, ws, id)
}

// HasTakes reports whether takes were published from recording id.
func (s *Store) HasTakes(ctx context.Context, ws, id int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM recordings WHERE workspace_id = ? AND source_id = ?)`, ws, id).Scan(&ok)
	return ok
}

// SongTracks lists the loose recordings of a song that viewer may see (home
// takes and tracks; uploads in progress only for their uploader), newest first.
func (s *Store) SongTracks(ctx context.Context, ws, viewer, song int64) ([]Recording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+partsModelSQL+recFrom+`
		WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND r.song_id = ?3 AND r.kind != 'session'
		AND (r.state != 'uploading' OR r.uploaded_by = ?2) AND `+visibleSQL("?2")+`
		ORDER BY r.created_at DESC, r.id DESC`, ws, viewer, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Recording{}
	for rows.Next() {
		var model string
		r, err := scanRecording(rows, &model)
		r.PartsModel = model
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

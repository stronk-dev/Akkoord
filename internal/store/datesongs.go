package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// The songs of a date (M23; band leader 25 Dec 2026, A2 R1-5 "Programma telt
// mee"; DESIGN §4e *The songs of a date*). One reading for every place that
// asks "what do we play on that date": an appointment's own set (one set per
// gig, M18) or, when it has none, the songs of its rehearsal programme
// (agendas), in programme order with their section. Oefenen, the personal
// brief, the derived song status, Sinds je laatste keer and (through the
// status) the Podium swaps all read it. A programme item without a song (a
// topic) is no song of the date.

// DateSong is one song of a date, in order. Section and Done come from a
// programme item (Done: ticked at the rehearsal); a set item has a Version.
type DateSong struct {
	Song    int64  `json:"song"`
	Version int64  `json:"version,omitempty"`
	Section string `json:"section,omitempty"`
	Done    bool   `json:"done,omitempty"`
}

// DateSongList is what a date holds: Source "set" (Set is its id),
// "programma" (the rehearsal programme) or "" (nothing yet).
type DateSongList struct {
	Source string     `json:"source"`
	Set    int64      `json:"set,omitempty"`
	Songs  []DateSong `json:"songs"`
}

// dateSongsSQL is the same reading as one SQL source, for the queries that
// look over many dates at once. ws is the SQL expression of the band (a
// placeholder such as "?1"; it appears twice, so a plain "?" needs the band
// twice in the arguments). Columns: event_id, song_id, pos (0-based, per
// source), section, setlist_id (0 for a programme), done.
func dateSongsSQL(ws string) string {
	return `SELECT e.id AS event_id, CAST(json_extract(i.value, '$.song') AS INTEGER) AS song_id, CAST(i.key AS INTEGER) AS pos,
    '' AS section, l.id AS setlist_id, 0 AS done
   FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id, json_each(l.body_json, '$.items') i
   WHERE e.workspace_id = ` + ws + ` AND json_extract(i.value, '$.song') > 0
  UNION ALL
  SELECT e.id, CAST(json_extract(i.value, '$.song') AS INTEGER), CAST(i.key AS INTEGER),
    coalesce(json_extract(i.value, '$.section'), ''), 0, coalesce(json_extract(i.value, '$.done'), 0) != 0
   FROM events e JOIN agendas a ON a.event_id = e.id AND a.workspace_id = e.workspace_id, json_each(a.body_json, '$.items') i
   WHERE e.workspace_id = ` + ws + ` AND e.setlist_id IS NULL AND json_extract(i.value, '$.song') > 0`
}

// DateSongs reads the songs of one appointment of band ws. ErrNotFound when
// the appointment is not the band's.
func (s *Store) DateSongs(ctx context.Context, ws, ev int64) (DateSongList, error) {
	out := DateSongList{Songs: []DateSong{}}
	var set int64
	var agenda sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(e.setlist_id, 0), a.body_json FROM events e
		LEFT JOIN agendas a ON a.event_id = e.id AND a.workspace_id = e.workspace_id
		WHERE e.id = ? AND e.workspace_id = ?`, ev, ws).Scan(&set, &agenda)
	if errors.Is(err, sql.ErrNoRows) {
		return out, ErrNotFound
	}
	if err != nil {
		return out, err
	}
	var body struct {
		Items []struct {
			Song    int64  `json:"song"`
			Version int64  `json:"version"`
			Section string `json:"section"`
			Done    bool   `json:"done"`
		} `json:"items"`
	}
	switch {
	case set != 0:
		var raw string
		if err := s.DB.QueryRowContext(ctx, `SELECT body_json FROM setlists WHERE id = ? AND workspace_id = ?`, set, ws).Scan(&raw); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return out, nil
			}
			return out, err
		}
		out.Source, out.Set = "set", set
		if err := json.Unmarshal([]byte(raw), &body); err != nil {
			return out, err
		}
		for _, it := range body.Items {
			if it.Song > 0 {
				out.Songs = append(out.Songs, DateSong{Song: it.Song, Version: it.Version})
			}
		}
	case agenda.Valid:
		if err := json.Unmarshal([]byte(agenda.String), &body); err != nil {
			return out, err
		}
		for _, it := range body.Items {
			if it.Song > 0 {
				out.Songs = append(out.Songs, DateSong{Song: it.Song, Section: it.Section, Done: it.Done})
			}
		}
		if len(out.Songs) > 0 {
			out.Source = "programma"
		}
	}
	return s.liveDateSongs(ctx, ws, out)
}

// liveDateSongs drops the songs that were deleted (or are no song of ws) from l.
func (s *Store) liveDateSongs(ctx context.Context, ws int64, l DateSongList) (DateSongList, error) {
	if len(l.Songs) == 0 {
		return l, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM songs WHERE workspace_id = ? AND deleted_at IS NULL`, ws)
	if err != nil {
		return l, err
	}
	defer rows.Close()
	live := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return l, err
		}
		live[id] = true
	}
	if err := rows.Err(); err != nil {
		return l, err
	}
	kept := l.Songs[:0]
	for _, x := range l.Songs {
		if live[x.Song] {
			kept = append(kept, x)
		}
	}
	l.Songs = kept
	if len(kept) == 0 && l.Source == "programma" {
		l.Source = ""
	}
	return l, nil
}

// hasDateSongsSQL: the condition that the appointment e (an alias of events)
// has songs of its own: a set, or without one a programme item with a song.
func hasDateSongsSQL(e string) string {
	return `(EXISTS (SELECT 1 FROM setlists l WHERE l.id = ` + e + `.setlist_id AND l.workspace_id = ` + e + `.workspace_id)
  OR ` + e + `.setlist_id IS NULL AND EXISTS (SELECT 1 FROM agendas a, json_each(a.body_json, '$.items') i
   WHERE a.event_id = ` + e + `.id AND a.workspace_id = ` + e + `.workspace_id AND json_extract(i.value, '$.song') > 0))`
}

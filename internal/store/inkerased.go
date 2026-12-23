package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"time"
)

// Band ink history (S59, J11 decision 3, DESIGN §4c). A stroke on the band
// layer carries who drew it ("a", a member id the server stamps; a stroke
// from before has none). When a save gums away strokes someone else drew,
// they go to ink_erased for InkErasedKeep: the saver's toast offers
// Ongedaan maken, and the song's Geschiedenis lists them with Terugzetten.
// Your own strokes go as before (your local undo has them).

// InkErasedKeep is how long gummed band strokes of others can come back.
const InkErasedKeep = 30 * 24 * time.Hour

// InkEraseRun joins one gesture's saves into one history entry.
const InkEraseRun = 2 * time.Minute

// InkErased is one save's gummed strokes of one drawer.
type InkErased struct {
	Author int64    `json:"author,omitempty"` // 0: drawn before drawers were kept
	Name   string   `json:"name"`             // the drawer's name, "" when unknown
	By     string   `json:"by,omitempty"`     // who gummed them (history only)
	N      int      `json:"n"`
	IDs    []string `json:"ids"`
	At     int64    `json:"at"` // unix ms
}

type rawStroke = map[string]json.RawMessage

func strokeID(st rawStroke) string {
	var id string
	json.Unmarshal(st["id"], &id)
	return id
}

func strokeAuthor(st rawStroke) int64 {
	var a int64
	json.Unmarshal(st["a"], &a)
	return a
}

func setAuthor(st rawStroke, a int64) {
	if a > 0 {
		b, _ := json.Marshal(a)
		st["a"] = b
	} else {
		delete(st, "a")
	}
}

// stampBandInk gives every stroke of a band layer save its drawer (kept from
// the stored layer, from the history when it comes back, else the saver) and
// keeps the strokes of others the save removed.
func stampBandInk(ctx context.Context, tx *sql.Tx, song, saver int64, old, next []byte) ([]byte, []InkErased, error) {
	var before, after []rawStroke
	if err := json.Unmarshal(old, &before); err != nil {
		return nil, nil, errors.New("ink is not a JSON array")
	}
	if err := json.Unmarshal(next, &after); err != nil {
		return nil, nil, err
	}
	was := map[string]rawStroke{}
	for _, st := range before {
		was[strokeID(st)] = st
	}
	seen := map[string]bool{}
	out := make([]rawStroke, 0, len(after))
	for _, st := range after {
		id := strokeID(st)
		if seen[id] {
			continue
		}
		seen[id] = true
		if o, ok := was[id]; ok {
			setAuthor(st, strokeAuthor(o))
		} else {
			// Back from the history (the saver's undo): the drawer stays who drew it.
			var a sql.NullInt64
			err := tx.QueryRowContext(ctx, `SELECT author FROM ink_erased WHERE song_id = ? AND stroke_id = ? ORDER BY erased_at DESC, id DESC LIMIT 1`, song, id).Scan(&a)
			switch {
			case errors.Is(err, sql.ErrNoRows):
				setAuthor(st, saver)
			case err != nil:
				return nil, nil, err
			default:
				setAuthor(st, a.Int64)
				if _, err := tx.ExecContext(ctx, `DELETE FROM ink_erased WHERE song_id = ? AND stroke_id = ?`, song, id); err != nil {
					return nil, nil, err
				}
			}
		}
		out = append(out, st)
	}
	at := nowMS()
	var erased []InkErased
	for _, st := range before {
		id := strokeID(st)
		a := strokeAuthor(st)
		if seen[id] || a == saver {
			continue
		}
		b, _ := json.Marshal(st)
		author := sql.NullInt64{Int64: a, Valid: a > 0}
		if _, err := tx.ExecContext(ctx, `INSERT INTO ink_erased(song_id, stroke_id, stroke, author, erased_by, erased_at) VALUES (?,?,?,?,?,?)`,
			song, id, string(b), author, saver, at); err != nil {
			return nil, nil, err
		}
		i := 0
		for i < len(erased) && erased[i].Author != a {
			i++
		}
		if i == len(erased) {
			name := ""
			if a > 0 {
				tx.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id = ?`, a).Scan(&name)
			}
			erased = append(erased, InkErased{Author: a, Name: name, At: at})
		}
		erased[i].N++
		erased[i].IDs = append(erased[i].IDs, id)
	}
	b, err := json.Marshal(out)
	return b, erased, err
}

// BandInkErased lists a song's gummed band strokes of the last 30 days,
// newest first, one entry per drawer and run of saves by the same eraser.
func (s *Store) BandInkErased(ctx context.Context, workspaceID, songID int64) ([]InkErased, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT e.stroke_id, COALESCE(e.author, 0), COALESCE(am.display_name, ''), COALESCE(bm.display_name, ''), e.erased_at, COALESCE(e.erased_by, 0)
		FROM ink_erased e LEFT JOIN members am ON am.id = e.author LEFT JOIN members bm ON bm.id = e.erased_by
		WHERE e.song_id = ? AND e.erased_at > ? ORDER BY e.erased_at DESC, e.erased_by, e.author, e.id`, songID, nowMS()-InkErasedKeep.Milliseconds())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []InkErased{}
	var lastBy, last int64
	for rows.Next() {
		var g InkErased
		var id string
		var byID int64
		if err := rows.Scan(&id, &g.Author, &g.Name, &g.By, &g.At, &byID); err != nil {
			return nil, err
		}
		// One gesture often spans several saves (each 700 ms after the last stroke):
		// the same eraser and drawer within InkEraseRun read as one entry.
		if n := len(out); n > 0 && out[n-1].Author == g.Author && lastBy == byID && last-g.At <= InkEraseRun.Milliseconds() {
			out[n-1].N++
			out[n-1].IDs = append(out[n-1].IDs, id)
			last = g.At
			continue
		}
		g.N, g.IDs, lastBy = 1, []string{id}, byID
		out = append(out, g)
		last = g.At
	}
	return out, rows.Err()
}

// RestoreBandInk puts gummed band strokes back on the band layer, each with
// its drawer, and takes them out of the history. A stroke already on the
// layer or no longer kept is skipped; with nothing to add the layer stays.
func (s *Store) RestoreBandInk(ctx context.Context, workspaceID, songID, member int64, ids []string) (InkLayer, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return InkLayer{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return InkLayer{}, err
	}
	defer tx.Rollback()
	band := "[]"
	if err := tx.QueryRowContext(ctx, `SELECT strokes FROM ink WHERE song_id = ? AND layer = 0`, songID).Scan(&band); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return InkLayer{}, err
	}
	var strokes []rawStroke
	if err := json.Unmarshal([]byte(band), &strokes); err != nil {
		return InkLayer{}, errors.New("ink is not a JSON array")
	}
	on := map[string]bool{}
	for _, st := range strokes {
		on[strokeID(st)] = true
	}
	added := 0
	cutoff := nowMS() - InkErasedKeep.Milliseconds()
	for _, id := range ids {
		if on[id] || id == "" {
			continue
		}
		var raw string
		var a sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT stroke, author FROM ink_erased WHERE song_id = ? AND stroke_id = ? AND erased_at > ? ORDER BY erased_at DESC, id DESC LIMIT 1`, songID, id, cutoff).Scan(&raw, &a)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return InkLayer{}, err
		}
		var st rawStroke
		if json.Unmarshal([]byte(raw), &st) != nil {
			continue
		}
		setAuthor(st, a.Int64)
		strokes = append(strokes, st)
		on[id] = true
		added++
		if _, err := tx.ExecContext(ctx, `DELETE FROM ink_erased WHERE song_id = ? AND stroke_id = ?`, songID, id); err != nil {
			return InkLayer{}, err
		}
	}
	if added > 0 {
		b, _ := json.Marshal(strokes)
		if _, err := tx.ExecContext(ctx, `INSERT INTO ink(song_id, layer, strokes, rev, updated_by, updated_at) VALUES (?,0,?,1,?,?)
			ON CONFLICT(song_id, layer) DO UPDATE SET strokes = excluded.strokes, rev = ink.rev + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
			songID, string(b), member, now()); err != nil {
			return InkLayer{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return InkLayer{}, err
	}
	ls, err := s.Ink(ctx, workspaceID, songID)
	if err != nil {
		return InkLayer{}, err
	}
	for _, l := range ls {
		if l.Layer == 0 {
			return l, nil
		}
	}
	return InkLayer{Layer: 0, Strokes: json.RawMessage("[]")}, nil
}

// PurgeInkErased forgets gummed band strokes after InkErasedKeep (the sweep).
func (s *Store) PurgeInkErased(ctx context.Context) {
	s.DB.ExecContext(ctx, `DELETE FROM ink_erased WHERE erased_at <= ?`, nowMS()-InkErasedKeep.Milliseconds())
}

// MapInkAuthors rewrites a band layer's drawers through f (a band export
// writes person keys, an import reads them back as its own seats); a drawer
// f does not know is dropped. Strokes that are not a JSON array stay as they are.
func MapInkAuthors(strokes string, f func(int64) int64) string {
	if !strings.Contains(strokes, `"a":`) {
		return strokes
	}
	var sts []rawStroke
	if json.Unmarshal([]byte(strokes), &sts) != nil {
		return strokes
	}
	for _, st := range sts {
		if a := strokeAuthor(st); a != 0 {
			setAuthor(st, f(a))
		}
	}
	b, _ := json.Marshal(sts)
	return string(b)
}

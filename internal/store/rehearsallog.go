package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
)

// RehearsalReview compares saved, completed agenda items with one evening.
// A tick can mean that the band only practised a section. No tick is an
// instruction to log a performance.
type RehearsalReview struct {
	Base     string       `json:"base"`
	Day      string       `json:"day"`
	Place    string       `json:"place"`
	Existing *Played      `json:"existing,omitempty"`
	Songs    []ReviewSong `json:"songs"`
}

type ReviewSong struct {
	Song     int64    `json:"song"`
	Title    string   `json:"title"`
	Sections []string `json:"sections,omitempty"`
	Done     int      `json:"done"`
	Logged   int      `json:"logged"`
	Missing  bool     `json:"missing,omitempty"`
}

type RehearsalCorrection struct {
	Base string `json:"base"`
	// Numbers of additional plays, bounded by the unmatched occurrences.
	Add map[int64]int `json:"add"`
}

type reviewItem struct {
	Song    int64
	Section string
	Done    bool
	Moved   int64
}

func reviewSongs(items []reviewItem, played []PlayedItem) []ReviewSong {
	counts := map[int64]int{}
	for _, it := range played {
		counts[it.Song]++
	}
	at := map[int64]int{}
	out := []ReviewSong{}
	for _, it := range items {
		if it.Song <= 0 || !it.Done || it.Moved != 0 {
			continue
		}
		i, ok := at[it.Song]
		if !ok {
			i = len(out)
			at[it.Song] = i
			out = append(out, ReviewSong{Song: it.Song, Logged: counts[it.Song]})
		}
		out[i].Done++
		if it.Section != "" {
			out[i].Sections = append(out[i].Sections, it.Section)
		}
	}
	return out
}

// ReviewRehearsal uses the same visibility and de-duplication rules as
// Gespeeld. A write rechecks every input under the SQLite writer, including
// newly shared chapters that have not yet been reflected in played_songs.
func (s *Store) ReviewRehearsal(ctx context.Context, m Member, event int64, edit *RehearsalCorrection) (RehearsalReview, error) {
	ws := m.Workspace.ID
	var r RehearsalReview
	if edit == nil {
		if _, err := s.syncNights(ctx, ws, event); err != nil {
			return r, err
		}
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if edit != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE played SET rev=rev WHERE 0`); err != nil {
				return err
			}
		}
		var e nightEvent
		var eventRev, agendaRev, setRev int64
		var agendaBody, setBody string
		err := tx.QueryRowContext(ctx, `SELECT e.id,e.day,e.part,e.kind,e.place,e.state,e.rev,coalesce(l.id,0),coalesce(l.name,''),coalesce(l.rev,0),coalesce(l.body_json,'{}'),a.rev,a.body_json
   FROM events e JOIN agendas a ON a.event_id=e.id AND a.workspace_id=e.workspace_id
   LEFT JOIN setlists l ON l.id=e.setlist_id AND l.workspace_id=e.workspace_id
   WHERE e.id=? AND e.workspace_id=? AND e.kind='repetitie' AND e.state='bevestigd'`, event, ws).Scan(&e.ID, &e.Day, &e.Part, &e.Kind, &e.Place, &e.State, &eventRev, &e.Setlist, &e.SetlistName, &setRev, &setBody, &agendaRev, &agendaBody)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		var agenda struct{ Items []reviewItem }
		var set struct{ Items []PlayedItem }
		if err = json.Unmarshal([]byte(agendaBody), &agenda); err != nil {
			return err
		}
		if err = json.Unmarshal([]byte(setBody), &set); err != nil {
			return err
		}
		rows, err := readPlayed(ctx, tx, "p.workspace_id=? AND p.event_id=?", ws, event)
		if err != nil {
			return err
		}
		if len(rows) > 1 {
			return ErrConflict
		}
		p := Played{Day: e.Day, Kind: e.Kind, Place: e.Place, Event: e.ID, Setlist: e.Setlist, SetlistName: e.SetlistName}
		if len(rows) > 0 {
			p = rows[0]
			r.Existing = &p
		}
		r.Day, r.Place = e.Day, e.Place
		r.Songs = reviewSongs(agenda.Items, p.Items)
		for i := range r.Songs {
			x := &r.Songs[i]
			err = tx.QueryRowContext(ctx, `SELECT title FROM songs WHERE id=? AND workspace_id=? AND version_of IS NULL AND deleted_at IS NULL`, x.Song, ws).Scan(&x.Title)
			if errors.Is(err, sql.ErrNoRows) {
				x.Missing = true
			} else if err != nil {
				return err
			}
		}
		night, err := nightItems(ctx, tx, ws, e)
		if err != nil {
			return err
		}
		// A just-published take can race the initial sync. Avoid presenting a
		// stale auto list that would hide the new performance on confirmation.
		if p.ID == 0 || p.Auto {
			current, err := freezeItems(ctx, tx, ws, append([]PlayedItem(nil), night...), p.Items, false)
			if err != nil {
				return err
			}
			if !sameItems(current, p.Items) {
				return ErrStale
			}
		}
		digest := sha256.New()
		if err = json.NewEncoder(digest).Encode([]any{ws, event, eventRev, agendaRev, setRev, r, night}); err != nil {
			return err
		}
		r.Base = hex.EncodeToString(digest.Sum(nil))
		if edit == nil {
			return nil
		}
		if edit.Base != r.Base {
			return ErrStale
		}
		extra, err := reviewAdditions(r.Songs, agenda.Items, set.Items, edit.Add)
		if err != nil {
			return err
		}
		if len(p.Items)+len(extra) > 200 {
			return ErrBadChoice
		}
		if err = freeze(ctx, tx, ws, extra, nil); err != nil {
			return err
		}
		// Keep the original frozen rows verbatim, even for repeated arrangements.
		if p.ID == 0 {
			p.Items = extra
			_, err = insertPlayed(ctx, tx, m, p)
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE played SET auto=0,rev=rev+1,updated_at=? WHERE workspace_id=? AND id=?`, now(), ws, p.ID); err != nil {
			return err
		}
		return appendPlayedItems(ctx, tx, p.ID, len(p.Items), extra)
	})
	return r, err
}

// Keep the selected extra performances in agenda order. The nth occurrence
// uses the corresponding set arrangement if the linked set has one.
func reviewAdditions(songs []ReviewSong, items []reviewItem, set []PlayedItem, add map[int64]int) ([]PlayedItem, error) {
	if len(add) == 0 {
		return nil, ErrBadChoice
	}
	logged := map[int64]int{}
	for _, s := range songs {
		count, ok := add[s.Song]
		if !ok {
			continue
		}
		if s.Missing || count <= 0 || count > s.Done-s.Logged {
			return nil, ErrBadChoice
		}
		logged[s.Song] = s.Logged
	}
	if len(logged) != len(add) {
		return nil, ErrBadChoice
	}
	result := []PlayedItem{}
	ordinal := map[int64]int{}
	for _, it := range items {
		if _, ok := logged[it.Song]; !ok || !it.Done || it.Moved != 0 {
			continue
		}
		ordinal[it.Song]++
		extra := ordinal[it.Song] - logged[it.Song]
		if extra <= 0 || extra > add[it.Song] {
			continue
		}
		next := PlayedItem{Song: it.Song}
		n := ordinal[it.Song]
		for _, plan := range set {
			if plan.Song == it.Song {
				n--
				if n == 0 {
					next.Transpose, next.Capo, next.Version = plan.Transpose, plan.Capo, plan.Version
					break
				}
			}
		}
		result = append(result, next)
	}
	return result, nil
}

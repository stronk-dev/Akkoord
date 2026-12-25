package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// Derived song status (DESIGN §4e, *Derived status*). A band need not keep
// Akkoord up to date to play: the status of a song in the loop works itself
// out from what the band did.
//
//   - Klaar once the band played it at a gig: a gig in the Gespeeld log
//     (played.kind = optreden), or a confirmed gig in the past whose setlist
//     holds the song and that has no log entry of its own (an entry, when
//     there is one, says what was played).
//   - Instuderen (code oefenen) while it is on a set and not played at a gig:
//     the setlist of a date to come (not cancelled), or of a rehearsal that
//     already took place.
//   - Uitzoeken otherwise.
//
// Suggestie (an open proposal) and Niet meer (the band stopped) are decisions,
// never derived, and derivation leaves them alone.
//
// A member's choice on the status chip overrides that and shows as manual
// (songs.status_manual, _by). A manual status ends by itself when the facts
// agree with it, or when the band plays the song at a gig after the choice:
// so a manual status nobody maintains never stays shown against what
// happened since.

// StatusWhy says where a song's status comes from, for the status chip.
type StatusWhy struct {
	// Kind: gig (played at a gig on Day), rehearsals (played at Count
	// rehearsal evenings, the last on Day: M24), set (on the set of Event on Day),
	// programma (on the rehearsal programme of Event on Day, a date without a
	// set: M23), manual (picked by By at At), none (nothing yet: Uitzoeken).
	Kind  string `json:"kind"`
	Day   string `json:"day,omitempty"`
	Event int64  `json:"event,omitempty"`
	By    string `json:"by,omitempty"`
	At    int64  `json:"at,omitempty"` // unix ms
	// Auto: the status the facts give (with Kind manual: what Automatisch would give).
	Auto string `json:"auto,omitempty"`
	// From: the fact behind Auto when the status is manual (gig, set, programma or none).
	From      string `json:"from,omitempty"`
	FromDay   string `json:"from_day,omitempty"`
	FromEvent int64  `json:"from_event,omitempty"`
	// Next: the first confirmed date to come whose set has the song, whatever
	// its status (the Liedjes row's "Optreden za 26 dec", S53).
	Next *NextDate `json:"next,omitempty"`
	// Count: the rehearsal evenings the song was played at (M24), with Kind
	// rehearsals or below Need; Need: the band's number of rehearsal plays
	// that make a song Klaar (0: only a gig), on every derived line so the
	// status menu can say the rule.
	Count int `json:"count,omitempty"`
	Need  int `json:"need"`
}

// NextDate is a confirmed date to come: its day, event and kind (optreden, repetitie, …).
type NextDate struct {
	Day   string `json:"day"`
	Event int64  `json:"event"`
	Kind  string `json:"kind"`
}

// derivable: the statuses derivation moves a song between.
func derivable(status string) bool {
	return status == "uitzoeken" || status == "oefenen" || status == "klaar"
}

type songFact struct {
	gigDay, setDay string
	setEvent       int64
	setProgramme   bool // the date's songs come from its rehearsal programme (M23)
	gigEvent       int64
	next           *NextDate
	rehearsals     int    // rehearsal evenings it was played at (M24)
	rehearsalDay   string // the last of them
}

// statusFacts reads, per band song (versions folded onto their song), the
// last gig it was played at and the set it is on.
func statusFacts(ctx context.Context, q queryer, ws int64, today string) (map[int64]*songFact, error) {
	facts := map[int64]*songFact{}
	of := func(id int64) *songFact {
		f := facts[id]
		if f == nil {
			f = &songFact{}
			facts[id] = f
		}
		return f
	}
	// The band row of a song or one of its versions.
	const row = `(SELECT coalesce(v.version_of, v.id) FROM songs v WHERE v.id = %s AND v.workspace_id = ?)`
	// Played at a gig: the Gespeeld log, then confirmed past gigs without an entry.
	rows, err := q.QueryContext(ctx, `SELECT `+fmt.Sprintf(row, "ps.song_id")+` AS song, max(p.day), coalesce(max(p.event_id), 0)
		FROM played p JOIN played_songs ps ON ps.played_id = p.id
		WHERE p.workspace_id = ? AND p.kind = 'optreden' AND ps.song_id > 0 AND p.day <= ?
		GROUP BY song`, ws, ws, today)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id sql.NullInt64
		var day string
		var ev int64
		if err := rows.Scan(&id, &day, &ev); err != nil {
			rows.Close()
			return nil, err
		}
		if id.Valid {
			if f := of(id.Int64); day > f.gigDay {
				f.gigDay, f.gigEvent = day, ev
			}
		}
	}
	rows.Close()
	// Played at rehearsals (M24): the evenings of a Gespeeld entry of kind
	// repetitie and those whose programme item was ticked, one evening once.
	rows, err = q.QueryContext(ctx, `SELECT song, count(DISTINCT day), max(day) FROM (
		SELECT `+fmt.Sprintf(row, "ps.song_id")+` AS song, p.day AS day FROM played p JOIN played_songs ps ON ps.played_id = p.id
		 WHERE p.workspace_id = ? AND p.kind = 'repetitie' AND ps.song_id > 0 AND p.day <= ?
		UNION
		SELECT `+fmt.Sprintf(row, "ds.song_id")+`, e.day FROM (`+dateSongsSQL("?")+`) ds JOIN events e ON e.id = ds.event_id
		 WHERE ds.setlist_id = 0 AND ds.done AND e.state != 'geschrapt' AND e.day <= ?
	) WHERE song IS NOT NULL GROUP BY song`, ws, ws, today, ws, ws, ws, today)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var n int
		var day string
		if err := rows.Scan(&id, &n, &day); err != nil {
			rows.Close()
			return nil, err
		}
		f := of(id)
		f.rehearsals, f.rehearsalDay = n, day
	}
	rows.Close()
	// The songs of each date (M23: its set, else its rehearsal programme): a
	// gig in the past (no log entry) counts as played, except a song skipped
	// there on Podium (S55, set_skips); a date to come, or a rehearsal that
	// took place, puts the song on Instuderen.
	rows, err = q.QueryContext(ctx, `SELECT `+fmt.Sprintf(row, "ds.song_id")+` AS song, e.id, e.day, e.kind, e.state,
		e.day < ? AND e.kind = 'optreden' AND e.state = 'bevestigd' AND NOT EXISTS (SELECT 1 FROM played p WHERE p.event_id = e.id) AS played,
		EXISTS (SELECT 1 FROM set_skips k WHERE k.setlist_id = ds.setlist_id AND k.day = e.day AND k.song_id = ds.song_id) AS skipped,
		ds.setlist_id = 0 AS programme
		FROM (`+dateSongsSQL("?")+`) ds JOIN events e ON e.id = ds.event_id
		WHERE e.state != 'geschrapt'
		  AND (e.day >= ? OR e.kind != 'optreden' OR (e.state = 'bevestigd' AND NOT EXISTS (SELECT 1 FROM played p WHERE p.event_id = e.id)))
		ORDER BY e.day`, ws, today, ws, ws, today)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id sql.NullInt64
		var ev int64
		var day, kind, state string
		var played, skipped, programme bool
		if err := rows.Scan(&id, &ev, &day, &kind, &state, &played, &skipped, &programme); err != nil {
			return nil, err
		}
		if !id.Valid || played && skipped {
			continue
		}
		f := of(id.Int64)
		if day >= today && state == "bevestigd" && (f.next == nil || day < f.next.Day) {
			f.next = &NextDate{Day: day, Event: ev, Kind: kind}
		}
		switch {
		case played:
			if day > f.gigDay {
				f.gigDay, f.gigEvent = day, ev
			}
		case day >= today:
			// The first date to come names the set.
			if f.setDay == "" || f.setDay < today || day < f.setDay {
				f.setDay, f.setEvent, f.setProgramme = day, ev, programme
			}
		case f.setDay == "" || f.setDay < today && day > f.setDay:
			// A rehearsal that took place, only while no date to come is known.
			f.setDay, f.setEvent, f.setProgramme = day, ev, programme
		}
	}
	return facts, rows.Err()
}

// derive: the status the facts give, and why (with the next date the song is
// on). need: the band's rehearsal plays that make a song Klaar (0: only a gig).
func derive(f *songFact, need int) (string, StatusWhy) {
	st, why := deriveStatus(f, need)
	if f != nil {
		why.Next = f.next
		if why.Kind != "gig" {
			why.Count = f.rehearsals
		}
	}
	why.Need = need
	return st, why
}

func deriveStatus(f *songFact, need int) (string, StatusWhy) {
	switch {
	case f != nil && f.gigDay != "":
		return "klaar", StatusWhy{Kind: "gig", Day: f.gigDay, Event: f.gigEvent}
	case f != nil && need > 0 && f.rehearsals >= need:
		// Played at enough rehearsals (M24, leader 25 Dec "Programma telt mee").
		return "klaar", StatusWhy{Kind: "rehearsals", Day: f.rehearsalDay}
	case f != nil && f.setDay != "":
		kind := "set"
		if f.setProgramme {
			kind = "programma" // on the rehearsal programme of that date (M23)
		}
		return "oefenen", StatusWhy{Kind: kind, Day: f.setDay, Event: f.setEvent}
	}
	return "uitzoeken", StatusWhy{Kind: "none"}
}

// SyncSongStatus brings the band's derived statuses up to date (on read, like
// the Gespeeld log: there is no background job) and returns why each song in
// the loop has its status. today is the band's date (YYYY-MM-DD).
func (s *Store) SyncSongStatus(ctx context.Context, ws int64, today string) (map[int64]StatusWhy, error) {
	// Read without the writer (transactions are IMMEDIATE): most reads change nothing.
	facts, err := statusFacts(ctx, s.DB, ws, today)
	if err != nil {
		return nil, err
	}
	need, err := s.KlaarAfter(ctx, ws)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id, s.status, coalesce(s.status_manual, 0), coalesce(m.display_name, '')
		FROM songs s LEFT JOIN members m ON m.id = s.status_manual_by
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL AND s.status IN ('uitzoeken', 'oefenen', 'klaar')`, ws)
	if err != nil {
		return nil, err
	}
	type song struct {
		id     int64
		status string
		manual int64
		by     string
	}
	var songs []song
	for rows.Next() {
		var x song
		if err := rows.Scan(&x.id, &x.status, &x.manual, &x.by); err != nil {
			rows.Close()
			return nil, err
		}
		songs = append(songs, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	type change struct {
		song
		to string
	}
	var changes []change
	out := make(map[int64]StatusWhy, len(songs))
	for _, x := range songs {
		f := facts[x.id]
		auto, why := derive(f, need)
		if x.manual != 0 {
			chosen := time.UnixMilli(x.manual).Format(time.DateOnly)
			// The facts agree, or a gig after the choice: back to derived.
			if auto == x.status || f != nil && f.gigDay > chosen {
				changes = append(changes, change{x, auto})
				out[x.id] = why
				continue
			}
			out[x.id] = StatusWhy{Kind: "manual", By: x.by, At: x.manual, Auto: auto, From: why.Kind, FromDay: why.Day, FromEvent: why.Event, Next: why.Next, Count: why.Count, Need: need}
			continue
		}
		if auto != x.status {
			changes = append(changes, change{x, auto})
		}
		out[x.id] = why
	}
	if len(changes) == 0 {
		return out, nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for _, c := range changes {
		// Only when nobody changed the song meanwhile (a status chip, another sync).
		// A derived move is no decision: it leaves status_epoch (0162) as it was,
		// so a pending change decision about the song stays valid (the trigger
		// adds the one taken off here).
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET status = ?1, status_manual = NULL, status_manual_by = NULL,
			status_epoch = status_epoch - CASE WHEN status != ?1 THEN 1 ELSE 0 END
			WHERE id = ?2 AND workspace_id = ?3 AND status = ?4 AND coalesce(status_manual, 0) = ?5`, c.to, c.id, ws, c.status, c.manual); err != nil {
			return nil, err
		}
	}
	return out, tx.Commit()
}

// SetStatusAuto hands a song's status back to derivation (the chip's
// *Automatisch*). The caller syncs after it.
func (s *Store) SetStatusAuto(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE songs SET status_manual = NULL, status_manual_by = NULL
		WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND version_of IS NULL`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// KlaarAfter is the band's number of rehearsal evenings that make a song
// Klaar (M24, migration 0280): 3 by default, 0 when only a gig counts.
func (s *Store) KlaarAfter(ctx context.Context, ws int64) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT klaar_after FROM workspaces WHERE id = ?`, ws).Scan(&n)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return n, err
}

// KlaarAfterMax is the largest number of rehearsal plays a band may pick.
const KlaarAfterMax = 10

// SetKlaarAfter sets the band's number (0 to KlaarAfterMax); ErrBadChoice outside it.
func (s *Store) SetKlaarAfter(ctx context.Context, ws int64, n int) error {
	if n < 0 || n > KlaarAfterMax {
		return ErrBadChoice
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET klaar_after = ? WHERE id = ?`, n, ws)
	return err
}

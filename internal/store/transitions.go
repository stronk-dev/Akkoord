package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Band transitions (migration 0039, docs/DESIGN.md §10.2b, docs/BANDS.md §21):
//
//   - Overdracht: a member leaves. A lid starts "Lid vertrekt…" (or the member
//     does). The leaver chooses per song with their ink: keep it as a band
//     layer ("Partij van Sanne (drums)"), give it to the band's shared layer,
//     or take it along. Finishing makes them oud-lid.
//   - oud-lid: reads nothing current; only an afscheidsmap (their own
//     recordings and photos) when the band leaves it open. Their history
//     (revisions, messages, takes) stays attributed.
//   - Leerlijst: songs of the active setlists for a newcomer, ordered by the
//     next gig, each with the predecessor's part, the reference take and the
//     Reeks drill. Ticks are private; the band sees "klaar voor de gig: 9 van
//     14" only when the newcomer shares it. No scores (PRACTICE §8.4).
//   - Rustend: the lids vote the band to rest (read-only, reason rustend,
//     hidden from the directory unless chosen otherwise). Wekken: two former
//     lids (one if the band had one) wake it; the tiers at rest come back.
//   - Bandafspraken: a versioned text, accepted by the lids like a proposal.

// TierOudLid: a former member (store/tiers.go, server/tiers.go: default deny).
const TierOudLid = "oud-lid"

// ReasonRest: the band is read-only because it rests.
const ReasonRest = "rustend"

var (
	// ErrNotLeaving: only a lid or invaller goes through the Overdracht.
	ErrNotLeaving = errors.New("only a lid or invaller can leave this way")
	// ErrResting: the band rests (or is read-only for another reason).
	ErrResting = errors.New("the band is not active")
	// ErrNotResting: waking a band that is not resting.
	ErrNotResting = errors.New("the band is not resting")
)

// ---------- Overdracht ----------

// Departure is one member leaving.
type Departure struct {
	ID        int64           `json:"id"`
	Member    int64           `json:"member"`
	Name      string          `json:"name"`
	StartedBy int64           `json:"started_by,omitempty"`
	Starter   string          `json:"starter,omitempty"`
	PrevTier  string          `json:"prev_tier"`
	Part      string          `json:"part"`
	Afscheid  bool            `json:"afscheid"`
	StartedAt int64           `json:"started_at"`
	DoneAt    int64           `json:"done_at,omitempty"`
	Items     []DepartureItem `json:"items"`
}

// DepartureItem: a song with the leaver's ink, and what happens to it.
type DepartureItem struct {
	Song    int64  `json:"song"`
	Title   string `json:"title"`
	Strokes int    `json:"strokes"`
	Choice  string `json:"choice"` // keep | give | take
}

// Choices for a departure item.
const (
	ChoiceKeep = "keep"
	ChoiceGive = "give"
	ChoiceTake = "take"
)

func validChoice(c string) bool { return c == ChoiceKeep || c == ChoiceGive || c == ChoiceTake }

// PartLabel names a kept layer: "Partij van Sanne (drums)".
func PartLabel(name, part string) string {
	l := "Partij van " + name
	if part = strings.TrimSpace(part); part != "" {
		l += " (" + part + ")"
	}
	return l
}

const depCols = `SELECT d.id, d.member_id, m.display_name, coalesce(d.started_by, 0), coalesce(b.display_name, ''), d.prev_tier, d.part, d.afscheid, d.started_at, coalesce(d.done_at, 0)
	FROM departures d JOIN members m ON m.id = d.member_id LEFT JOIN members b ON b.id = d.started_by`

func scanDeparture(row interface{ Scan(...any) error }) (Departure, error) {
	var d Departure
	err := row.Scan(&d.ID, &d.Member, &d.Name, &d.StartedBy, &d.Starter, &d.PrevTier, &d.Part, &d.Afscheid, &d.StartedAt, &d.DoneAt)
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	d.Items = []DepartureItem{}
	return d, err
}

// Departure loads departure id of band ws with its items.
func (s *Store) Departure(ctx context.Context, ws, id int64) (Departure, error) {
	d, err := scanDeparture(s.DB.QueryRowContext(ctx, depCols+` WHERE d.workspace_id = ? AND d.id = ?`, ws, id))
	if err != nil {
		return d, err
	}
	if d.DoneAt != 0 {
		return d, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id, s.title, json_array_length(i.strokes), coalesce(x.choice, 'keep')
		FROM ink i JOIN songs s ON s.id = i.song_id AND s.workspace_id = ? AND s.deleted_at IS NULL
		LEFT JOIN departure_items x ON x.departure_id = ? AND x.song_id = s.id
		WHERE i.layer = ? AND i.strokes != '[]' ORDER BY s.title COLLATE NOCASE, s.id`, ws, d.ID, d.Member)
	if err != nil {
		return d, err
	}
	defer rows.Close()
	for rows.Next() {
		var it DepartureItem
		if err := rows.Scan(&it.Song, &it.Title, &it.Strokes, &it.Choice); err != nil {
			return d, err
		}
		d.Items = append(d.Items, it)
	}
	return d, rows.Err()
}

// Departures lists the band's open departures (a lid sees all; others only their own).
func (s *Store) Departures(ctx context.Context, m Member) ([]Departure, error) {
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, depCols+` WHERE d.workspace_id = ?1 AND d.done_at IS NULL AND (?3 = 'lid' OR d.member_id = ?2) ORDER BY d.id`, m.Workspace.ID, m.ID, tier)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Departure{}
	for rows.Next() {
		d, err := scanDeparture(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// StartDeparture opens the Overdracht for member id (by: a lid, or the
// member). An open one is returned as it is; a finished one is ErrConflict.
func (s *Store) StartDeparture(ctx context.Context, by Member, id int64, part string) (Departure, error) {
	ws := by.Workspace.ID
	var tier string
	err := s.DB.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, id, ws).Scan(&tier)
	if errors.Is(err, sql.ErrNoRows) {
		return Departure{}, ErrNotFound
	}
	if err != nil {
		return Departure{}, err
	}
	var dep int64
	var done sql.NullInt64
	err = s.DB.QueryRowContext(ctx, `SELECT id, done_at FROM departures WHERE member_id = ?`, id).Scan(&dep, &done)
	switch {
	case err == nil && done.Valid && tier == TierOudLid:
		return Departure{}, ErrConflict
	case err == nil && done.Valid: // they came back since (a new tier): a new departure
		if _, err := s.DB.ExecContext(ctx, `DELETE FROM departures WHERE id = ?`, dep); err != nil {
			return Departure{}, err
		}
	case err == nil:
		return s.Departure(ctx, ws, dep)
	case !errors.Is(err, sql.ErrNoRows):
		return Departure{}, err
	}
	if !Full(tier) {
		return Departure{}, ErrNotLeaving
	}
	if tier == TierLid {
		if lids, err := otherLids(ctx, s.DB, ws, id); err != nil {
			return Departure{}, err
		} else if len(lids) == 0 {
			return Departure{}, ErrLastLid
		}
	}
	err = s.DB.QueryRowContext(ctx, `INSERT INTO departures(workspace_id, member_id, started_by, prev_tier, part, started_at) VALUES (?,?,?,?,?,?) RETURNING id`,
		ws, id, by.ID, tier, clip(part, 40), nowMS()).Scan(&dep)
	if err != nil {
		return Departure{}, err
	}
	return s.Departure(ctx, ws, dep)
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// SetDepartureChoice records the leaver's choice for one song.
func (s *Store) SetDepartureChoice(ctx context.Context, ws, id, song int64, choice string) error {
	if !validChoice(choice) {
		return ErrBadChoice
	}
	d, err := s.Departure(ctx, ws, id)
	if err != nil {
		return err
	}
	if d.DoneAt != 0 {
		return ErrConflict
	}
	if !slices.ContainsFunc(d.Items, func(it DepartureItem) bool { return it.Song == song }) {
		return ErrNotFound
	}
	_, err = s.DB.ExecContext(ctx, `INSERT INTO departure_items(departure_id, song_id, choice) VALUES (?,?,?)
		ON CONFLICT(departure_id, song_id) DO UPDATE SET choice = excluded.choice`, id, song, choice)
	return err
}

// UpdateDeparture changes the part's name or the afscheidsmap (nil: keep).
func (s *Store) UpdateDeparture(ctx context.Context, ws, id int64, part *string, afscheid *bool) error {
	if part != nil {
		res, err := s.DB.ExecContext(ctx, `UPDATE departures SET part = ? WHERE workspace_id = ? AND id = ? AND done_at IS NULL`, clip(*part, 40), ws, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
	}
	if afscheid != nil {
		res, err := s.DB.ExecContext(ctx, `UPDATE departures SET afscheid = ? WHERE workspace_id = ? AND id = ?`, *afscheid, ws, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
	}
	return nil
}

// CancelDeparture drops an open departure (the member stays).
func (s *Store) CancelDeparture(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM departures WHERE workspace_id = ? AND id = ? AND done_at IS NULL`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Takeaway is what a leaver takes along: their ink of the songs they chose
// "take" for (strokes anchored to section names; never the song's text) and
// their werklijst notes. Song titles name them. Their own private ink and
// own kanttekeningen always go along (OwnNotesLeft, ownnotes.go): nobody
// else ever read them, so there is nothing to choose.
type Takeaway struct {
	Band      string         `json:"band"`
	Member    string         `json:"member"`
	At        int64          `json:"at"`
	Ink       []TakeawayInk  `json:"ink"`
	Werklijst []TakeawayWork `json:"werklijst"`
	OwnNotesLeft
}

// TakeawayInk is one song's layer.
type TakeawayInk struct {
	Title   string          `json:"title"`
	Strokes json.RawMessage `json:"strokes"`
}

// TakeawayWork is one werklijst note.
type TakeawayWork struct {
	Collection string `json:"collection,omitempty"`
	PartLabel  string `json:"part_label,omitempty"`
	Instrument string `json:"instrument,omitempty"`
	Change     string `json:"change,omitempty"`
	Shapes     string `json:"shapes,omitempty"`
	Done       int64  `json:"done,omitempty"`
	Title      string `json:"title"`
	Section    string `json:"section,omitempty"`
	Note       string `json:"note,omitempty"`
}

// DepartureTakeaway: for an open departure, what "take" would take now; for
// a finished one, what was taken.
func (s *Store) DepartureTakeaway(ctx context.Context, ws, id int64) (Takeaway, error) {
	var stored string
	var done sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT takeaway, done_at FROM departures WHERE workspace_id = ? AND id = ?`, ws, id).Scan(&stored, &done)
	if errors.Is(err, sql.ErrNoRows) {
		return Takeaway{}, ErrNotFound
	}
	if err != nil {
		return Takeaway{}, err
	}
	if done.Valid {
		var t Takeaway
		err := json.Unmarshal([]byte(stored), &t)
		return t, err
	}
	return s.takeaway(ctx, s.DB, ws, id)
}

func (s *Store) takeaway(ctx context.Context, q queryer, ws, id int64) (Takeaway, error) {
	t := Takeaway{Ink: []TakeawayInk{}, Werklijst: []TakeawayWork{}, At: nowMS()}
	var member int64
	if err := q.QueryRowContext(ctx, `SELECT d.member_id, m.display_name, w.name FROM departures d JOIN members m ON m.id = d.member_id JOIN workspaces w ON w.id = d.workspace_id
		WHERE d.workspace_id = ? AND d.id = ?`, ws, id).Scan(&member, &t.Member, &t.Band); err != nil {
		return t, err
	}
	rows, err := q.QueryContext(ctx, `SELECT s.title, i.strokes FROM ink i JOIN songs s ON s.id = i.song_id AND s.workspace_id = ? AND s.deleted_at IS NULL
		JOIN departure_items x ON x.departure_id = ? AND x.song_id = s.id AND x.choice = 'take'
		WHERE i.layer = ? AND i.strokes != '[]' ORDER BY s.title COLLATE NOCASE`, ws, id, member)
	if err != nil {
		return t, err
	}
	for rows.Next() {
		var it TakeawayInk
		var strokes string
		if err := rows.Scan(&it.Title, &strokes); err != nil {
			rows.Close()
			return t, err
		}
		it.Strokes = json.RawMessage(strokes)
		t.Ink = append(t.Ink, it)
	}
	rows.Close()
	rows, err = q.QueryContext(ctx, `SELECT coalesce(s.title,''), w.section, w.note, coalesce(v.name,''),
        w.part_label, w.instrument, w.change, w.shapes, coalesce(w.done_at, 0)
        `+workFrom+` LEFT JOIN songs s ON s.id = w.song_id AND s.workspace_id = w.workspace_id
		WHERE w.workspace_id = ? AND w.member_id = ? ORDER BY w.done_at IS NOT NULL, w.pos, w.id`, ws, member)
	if err != nil {
		return t, err
	}
	defer rows.Close()
	for rows.Next() {
		var it TakeawayWork
		if err := rows.Scan(&it.Title, &it.Section, &it.Note, &it.Collection, &it.PartLabel, &it.Instrument, &it.Change, &it.Shapes, &it.Done); err != nil {
			return t, err
		}
		t.Werklijst = append(t.Werklijst, it)
	}
	if err := rows.Err(); err != nil {
		return t, err
	}
	rows.Close()
	t.OwnNotesLeft, err = ownNotesOf(ctx, q, member)
	return t, err
}

// FinishDeparture applies the choices and makes the member oud-lid:
//   - keep: their layer stays, read-only, as a band part (band_parts);
//   - give: their strokes join the band's shared layer (attributed to them);
//   - take: saved in the takeaway (downloadable after leaving), then removed.
func (s *Store) FinishDeparture(ctx context.Context, ws, id int64) (Departure, error) {
	return s.finishDeparture(ctx, ws, id, false)
}

// finishDeparture: anyStatus also finishes in a resting or read-only band
// (an invaller's end date, invallerend.go).
func (s *Store) finishDeparture(ctx context.Context, ws, id int64, anyStatus bool) (Departure, error) {
	d, err := s.Departure(ctx, ws, id)
	if err != nil {
		return d, err
	}
	if d.DoneAt != 0 {
		return d, ErrConflict
	}
	if !anyStatus && BandStatusClosed(s.BandStatusOf(ctx, ws)) {
		return d, ErrResting
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var tier string
		if err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND removed_at IS NULL`, d.Member).Scan(&tier); err != nil {
			return errors.Join(err, ErrNotFound)
		}
		if tier == TierLid {
			lids, err := otherLids(ctx, tx, ws, d.Member)
			if err != nil {
				return err
			}
			if len(lids) == 0 {
				return ErrLastLid
			}
		}
		return s.finishTx(ctx, tx, ws, id, d.Member, PartLabel(d.Name, d.Part), tier, d.Items)
	})
	if err != nil {
		return d, err
	}
	return s.Departure(ctx, ws, id)
}

// finishTx applies departure id's choices (items) for member, who had tier,
// and makes them oud-lid. Shared by the Overdracht (also at an invaller's
// end date) and Account verwijderen.
func (s *Store) finishTx(ctx context.Context, tx *sql.Tx, ws, id, member int64, label, tier string, items []DepartureItem) error {
	take, err := s.takeaway(ctx, tx, ws, id)
	if err != nil {
		return err
	}
	for _, it := range items {
		switch it.Choice {
		case ChoiceKeep:
			if _, err := tx.ExecContext(ctx, `INSERT INTO band_parts(workspace_id, song_id, member_id, label, kept_at) VALUES (?,?,?,?,?)
				ON CONFLICT(song_id, member_id) DO UPDATE SET label = excluded.label`, ws, it.Song, member, label, nowMS()); err != nil {
				return err
			}
			continue
		case ChoiceGive:
			if err := giveInk(ctx, tx, it.Song, member); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM ink WHERE song_id = ? AND layer = ?`, it.Song, member); err != nil {
			return err
		}
	}
	// Their own notes go with them first (in the takeaway and their own
	// export), then leave the band.
	if take.OwnNotesLeft, err = s.leaveOwnNotesTx(ctx, tx, member); err != nil {
		return err
	}
	tb, _ := json.Marshal(take)
	res, err := tx.ExecContext(ctx, `UPDATE departures SET done_at = ?, takeaway = ?, prev_tier = ? WHERE id = ? AND done_at IS NULL`, nowMS(), string(tb), tier, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict // finished meanwhile (an invaller's end date sweep, invallerend.go)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = ? WHERE id = ?`, TierOudLid, member); err != nil {
		return err
	}
	if err := detachOwnTx(ctx, tx, ws, member); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM tier_requests WHERE member_id = ?`, member)
	return err
}

// giveInk appends member's strokes on song to the band layer (0).
func giveInk(ctx context.Context, tx *sql.Tx, song, member int64) error {
	var mine, band string
	if err := tx.QueryRowContext(ctx, `SELECT strokes FROM ink WHERE song_id = ? AND layer = ?`, song, member).Scan(&mine); err != nil {
		return err
	}
	err := tx.QueryRowContext(ctx, `SELECT strokes FROM ink WHERE song_id = ? AND layer = 0`, song).Scan(&band)
	if errors.Is(err, sql.ErrNoRows) {
		band = "[]"
	} else if err != nil {
		return err
	}
	var a, b []rawStroke
	if json.Unmarshal([]byte(band), &a) != nil || json.Unmarshal([]byte(mine), &b) != nil {
		return errors.New("ink is not a JSON array")
	}
	for _, st := range b {
		setAuthor(st, member) // the part stays theirs on the band layer (S59)
	}
	out, _ := json.Marshal(append(a, b...))
	_, err = tx.ExecContext(ctx, `INSERT INTO ink(song_id, layer, strokes, rev, updated_by, updated_at) VALUES (?,0,?,1,?,?)
		ON CONFLICT(song_id, layer) DO UPDATE SET strokes = excluded.strokes, rev = ink.rev + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
		song, string(out), member, now())
	return err
}

// ---------- oud-lid: the afscheidsmap ----------

// Farewell is what an oud-lid sees of the band.
type Farewell struct {
	Band       string          `json:"band"`
	Left       int64           `json:"left"` // unix ms
	Open       bool            `json:"open"` // the band left the afscheidsmap open
	Departure  int64           `json:"departure"`
	Recordings []FarewellRec   `json:"recordings"`
	Media      []FarewellMedia `json:"media"`
}

// FarewellRec is one of the oud-lid's own recordings.
type FarewellRec struct {
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Day      string  `json:"day"`
	Duration float64 `json:"duration"`
}

// FarewellMedia is one of the oud-lid's own photos or videos.
type FarewellMedia struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Day  string `json:"day"`
}

// AfscheidOpen: member m is oud-lid and the band left their afscheidsmap open.
func (s *Store) AfscheidOpen(ctx context.Context, member int64) bool {
	var open bool
	s.DB.QueryRowContext(ctx, `SELECT d.afscheid FROM departures d JOIN members m ON m.id = d.member_id AND m.tier = 'oud-lid' AND m.removed_at IS NULL
		WHERE d.member_id = ? AND d.done_at IS NOT NULL`, member).Scan(&open)
	return open
}

// FarewellOf: the oud-lid's afscheidsmap (empty lists when it is closed).
func (s *Store) FarewellOf(ctx context.Context, m Member) (Farewell, error) {
	f := Farewell{Band: m.Workspace.Name, Recordings: []FarewellRec{}, Media: []FarewellMedia{}}
	err := s.DB.QueryRowContext(ctx, `SELECT d.id, coalesce(d.done_at, 0), d.afscheid, w.name FROM departures d JOIN workspaces w ON w.id = d.workspace_id
		WHERE d.member_id = ? AND d.workspace_id = ?`, m.ID, m.Workspace.ID).Scan(&f.Departure, &f.Left, &f.Open, &f.Band)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return f, err
	}
	if !f.Open {
		return f, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, day, duration FROM recordings WHERE workspace_id = ? AND uploaded_by = ? AND parent_id IS NULL AND state != 'uploading'
		ORDER BY day DESC, id DESC`, m.Workspace.ID, m.ID)
	if err != nil {
		return f, err
	}
	for rows.Next() {
		var r FarewellRec
		if err := rows.Scan(&r.ID, &r.Name, &r.Day, &r.Duration); err != nil {
			rows.Close()
			return f, err
		}
		f.Recordings = append(f.Recordings, r)
	}
	rows.Close()
	rows, err = s.DB.QueryContext(ctx, `SELECT id, name, kind, day FROM media WHERE workspace_id = ? AND uploader_id = ? AND state = 'ready' AND conversation_id IS NULL ORDER BY day DESC, id DESC`, m.Workspace.ID, m.ID)
	if err != nil {
		return f, err
	}
	defer rows.Close()
	for rows.Next() {
		var x FarewellMedia
		if err := rows.Scan(&x.ID, &x.Name, &x.Kind, &x.Day); err != nil {
			return f, err
		}
		f.Media = append(f.Media, x)
	}
	return f, rows.Err()
}

// PartLabels: the kept parts on a song (layer → label).
func (s *Store) PartLabels(ctx context.Context, song int64) map[int64]string {
	out := map[int64]string{}
	rows, err := s.DB.QueryContext(ctx, `SELECT member_id, label FROM band_parts WHERE song_id = ?`, song)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var l string
		if rows.Scan(&id, &l) == nil {
			out[id] = l
		}
	}
	return out
}

// ---------- Leerlijst ----------

// LearnList is a newcomer's list.
type LearnList struct {
	ID          int64       `json:"id"`
	Member      int64       `json:"member"`
	Name        string      `json:"name"`
	MadeBy      string      `json:"made_by,omitempty"`
	Predecessor int64       `json:"predecessor,omitempty"`
	Event       int64       `json:"event,omitempty"`
	EventDay    string      `json:"event_day,omitempty"`
	EventPlace  string      `json:"event_place,omitempty"`
	Share       bool        `json:"share"`
	Total       int         `json:"total"`
	Done        *int        `json:"done,omitempty"` // the count; for the band only when shared
	Items       []LearnItem `json:"items,omitempty"`
	CreatedAt   int64       `json:"created_at"`
	Setlist     int64       `json:"setlist,omitempty"` // the event's set (E91), for links in its keys
	Changed     bool        `json:"changed,omitempty"` // the set changed since: Bijwerken (E91)
}

// LearnItem is one song to learn, with what helps. Item is its row in the
// member's one list (work_items.id): the tick lives there.
type LearnItem struct {
	Item      int64  `json:"item"`
	Song      int64  `json:"song"`
	Title     string `json:"title"`
	Key       string `json:"key,omitempty"`
	Done      bool   `json:"done"`
	Part      int64  `json:"part,omitempty"`       // the kept layer (member id) to learn from
	PartLabel string `json:"part_label,omitempty"` // "Partij van Sanne (drums)"
	Reference int64  `json:"reference,omitempty"`  // the reference take (song_refs): the slot's version's, else the song's
	// The slot in the set (E91, learngig.go), derived at every read.
	InSet       bool   `json:"in_set"`                 // on the event's set or a coming gig's
	SetNo       int    `json:"set_no,omitempty"`       // which set, only when the night has more than one
	SlotKey     string `json:"slot_key,omitempty"`     // the key the set plays it in
	Capo        int    `json:"capo,omitempty"`         // the slot's capo
	Version     int64  `json:"version,omitempty"`      // the version the set plays
	VersionName string `json:"version_name,omitempty"` // its name
}

// ErrNoSet: there is no setlist to learn from.
var ErrNoSet = errors.New("no active setlist")

// LearnSongs: the songs of the band's active setlists, the setlists of the
// coming gigs in gig order (cancelled ones not), or else the setlist edited
// last; deduplicated, deleted songs left out. event: the next gig.
func (s *Store) LearnSongs(ctx context.Context, ws int64, today string) (songs []int64, event int64, err error) {
	type gig struct {
		id   int64
		body string
	}
	var gigs []gig
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, l.body_json FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.kind = 'optreden' AND e.state != 'geschrapt' AND e.day >= ? ORDER BY e.day, e.part = 'avond', e.id`, ws, today)
	if err != nil {
		return nil, 0, err
	}
	for rows.Next() {
		var g gig
		if err := rows.Scan(&g.id, &g.body); err != nil {
			rows.Close()
			return nil, 0, err
		}
		gigs = append(gigs, g)
	}
	rows.Close()
	if len(gigs) > 0 {
		event = gigs[0].id
	} else {
		var body string
		err := s.DB.QueryRowContext(ctx, `SELECT body_json FROM setlists WHERE workspace_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1`, ws).Scan(&body)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, 0, ErrNoSet
		}
		if err != nil {
			return nil, 0, err
		}
		gigs = append(gigs, gig{body: body})
	}
	seen := map[int64]bool{}
	for _, g := range gigs {
		var b struct {
			Items []struct {
				Song int64 `json:"song"`
			} `json:"items"`
		}
		json.Unmarshal([]byte(g.body), &b)
		for _, it := range b.Items {
			if it.Song == 0 || seen[it.Song] {
				continue
			}
			seen[it.Song] = true
			if s.songInWorkspace(ctx, ws, it.Song) == nil {
				songs = append(songs, it.Song)
			}
		}
	}
	if len(songs) == 0 {
		return nil, 0, ErrNoSet
	}
	return songs, event, nil
}

// MakeLearnList makes (or remakes) member's Leerlijst. predecessor: whose
// kept parts to link (0: any kept part on the song). The songs land in the
// member's one list as its Leerlijst group (work items with learn_list). A
// remake keeps the list (and whether its progress is shared) and every song
// that stays on it, with its tick; songs no longer on the set go, unless
// they were ticked off, which stay as history under Klaar.
//
// event (E91): make it from that one event's set only, in set order over
// every set; 0 reads the coming gigs as above.
func (s *Store) MakeLearnList(ctx context.Context, by Member, member, predecessor, event int64) (LearnList, error) {
	ws := by.Workspace.ID
	var tier string
	err := s.DB.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, member, ws).Scan(&tier)
	if errors.Is(err, sql.ErrNoRows) {
		return LearnList{}, ErrNotFound
	}
	if err != nil {
		return LearnList{}, err
	}
	if !Full(tier) {
		return LearnList{}, ErrTier
	}
	if predecessor != 0 {
		var one int
		if err := s.DB.QueryRowContext(ctx, `SELECT 1 FROM members WHERE id = ? AND workspace_id = ?`, predecessor, ws).Scan(&one); err != nil {
			return LearnList{}, ErrNotFound
		}
	}
	var songs []int64
	if event != 0 {
		songs, err = s.LearnSongsOfEvent(ctx, ws, event)
	} else {
		songs, event, err = s.LearnSongs(ctx, ws, time.Now().Format("2006-01-02"))
	}
	if err != nil {
		return LearnList{}, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var id int64
		if err := tx.QueryRowContext(ctx, `INSERT INTO learn_lists(workspace_id, member_id, made_by, event_id, predecessor, created_at) VALUES (?,?,?,?,?,?)
			ON CONFLICT(member_id) DO UPDATE SET made_by = excluded.made_by, event_id = excluded.event_id, predecessor = excluded.predecessor, created_at = excluded.created_at
			RETURNING id`, ws, member, by.ID, nullable(event), nullable(predecessor), nowMS()).Scan(&id); err != nil {
			return err
		}
		keep := map[int64]bool{}
		for _, song := range songs {
			keep[song] = true
		}
		rows, err := tx.QueryContext(ctx, `SELECT id, song_id, done_at IS NOT NULL FROM work_items WHERE learn_list = ?`, id)
		if err != nil {
			return err
		}
		type old struct {
			id   int64
			done bool
		}
		gone := []old{}
		for rows.Next() {
			var o old
			var song int64
			if err := rows.Scan(&o.id, &song, &o.done); err != nil {
				rows.Close()
				return err
			}
			if !keep[song] {
				gone = append(gone, o)
			}
		}
		rows.Close()
		for _, o := range gone {
			q := `DELETE FROM work_items WHERE id = ?`
			if o.done {
				q = `UPDATE work_items SET learn_list = NULL WHERE id = ?`
			}
			if _, err := tx.ExecContext(ctx, q, o.id); err != nil {
				return err
			}
		}
		for i, song := range songs {
			if _, err := tx.ExecContext(ctx, `INSERT INTO work_items(workspace_id, member_id, song_id, learn_list, pos, created_at) VALUES (?,?,?,?,?,?)
				ON CONFLICT(learn_list, song_id) WHERE learn_list IS NOT NULL DO UPDATE SET pos = excluded.pos`, ws, member, song, id, i, now()); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return LearnList{}, err
	}
	return s.LearnListOf(ctx, ws, member)
}

const learnCols = `SELECT l.id, l.member_id, m.display_name, coalesce(b.display_name, ''), coalesce(l.predecessor, 0), coalesce(l.event_id, 0), coalesce(e.day, ''), coalesce(e.place, ''), l.share, l.created_at,
	(SELECT count(*) FROM work_items i JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL WHERE i.learn_list = l.id),
	(SELECT count(*) FROM work_items i JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL WHERE i.learn_list = l.id AND i.done_at IS NOT NULL)
	FROM learn_lists l JOIN members m ON m.id = l.member_id AND m.removed_at IS NULL LEFT JOIN members b ON b.id = l.made_by LEFT JOIN events e ON e.id = l.event_id`

// AssignLearnSong appends one song, preserving privately checked items,
// the existing share preference and predecessor. Retries are idempotent:
// added says whether the song was new on the list.
func (s *Store) AssignLearnSong(ctx context.Context, by Member, member, song int64) (added bool, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		ws := by.Workspace.ID
		var ok int
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM members m JOIN songs s ON s.workspace_id=m.workspace_id
 WHERE m.workspace_id=? AND m.id=? AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')
 AND s.id=? AND s.deleted_at IS NULL AND s.version_of IS NULL`, ws, member, song).Scan(&ok); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO learn_lists(workspace_id,member_id,made_by,created_at)
 VALUES (?,?,?,?) ON CONFLICT(member_id) DO NOTHING`, ws, member, by.ID, nowMS()); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO work_items(workspace_id,member_id,song_id,learn_list,pos,created_at)
 SELECT l.workspace_id,l.member_id,?,l.id,coalesce((SELECT max(pos)+1 FROM work_items WHERE learn_list=l.id),0),? FROM learn_lists l
 WHERE l.workspace_id=? AND l.member_id=? ON CONFLICT(learn_list,song_id) WHERE learn_list IS NOT NULL DO NOTHING`, song, now(), ws, member)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		added = n > 0
		return nil
	})
	return added, err
}

// NotifyLearn tells member that by put n songs on their Leerlijst, for the
// gig on day (event; both empty when the list is for no gig). One notice
// per assignment: a whole new list replaces by's unread notice, a single
// song adds to it (whole false), so a lid who adds three songs in a row
// rings once. Never a title, only the count. Nothing for oneself.
// Returns who got one (for the live ping).
func (s *Store) NotifyLearn(ctx context.Context, by Member, member int64, n int, whole bool, event int64, day string) []int64 {
	if member == by.ID || n <= 0 {
		return nil
	}
	if day < time.Now().Format(time.DateOnly) {
		event, day = 0, ""
	}
	const open = `member_id = ? AND by_member = ? AND kind = 'leerlijst' AND read_at IS NULL`
	if whole {
		s.DB.ExecContext(ctx, `DELETE FROM notices WHERE `+open, member, by.ID)
	} else if res, err := s.DB.ExecContext(ctx, `UPDATE notices SET what = CAST(CAST(what AS INTEGER) + ? AS TEXT), event_id = ?, day = ?, created_at = ? WHERE `+open,
		n, nullable(event), day, nowMS(), member, by.ID); err == nil {
		if k, _ := res.RowsAffected(); k > 0 {
			s.noticed(0, member, 0)
			return []int64{member}
		}
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, event_id, day, what, created_at) VALUES (?, 'leerlijst', ?, ?, ?, ?, ?)`,
		member, by.ID, nullable(event), day, strconv.Itoa(n), nowMS()); err != nil {
		return nil
	}
	s.noticed(0, member, 0)
	return []int64{member}
}

// currentLearnNotice: the list is still there (a removed list says nothing).
// The notice shows the count it was sent with.
func (s *Store) currentLearnNotice(ctx context.Context, m Member, n *Notice) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM learn_lists WHERE workspace_id = ? AND member_id = ?)`, m.Workspace.ID, m.ID).Scan(&ok)
	n.Count, _ = strconv.Atoi(n.What)
	n.What = ""
	return ok
}

func scanLearn(row interface{ Scan(...any) error }) (LearnList, error) {
	var l LearnList
	var done int
	err := row.Scan(&l.ID, &l.Member, &l.Name, &l.MadeBy, &l.Predecessor, &l.Event, &l.EventDay, &l.EventPlace, &l.Share, &l.CreatedAt, &l.Total, &done)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	l.Done = &done
	return l, err
}

// LearnListOf: member's own list with its items (ErrNotFound: none).
func (s *Store) LearnListOf(ctx context.Context, ws, member int64) (LearnList, error) {
	l, err := scanLearn(s.DB.QueryRowContext(ctx, learnCols+` WHERE l.workspace_id = ? AND l.member_id = ?`, ws, member))
	if err != nil {
		return l, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT i.id, s.id, s.title, s.key, i.done_at IS NOT NULL, coalesce(r.recording_id, 0)
		FROM work_items i JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL
		LEFT JOIN song_refs r ON r.workspace_id = s.workspace_id AND r.song_id = s.id
		WHERE i.learn_list = ? ORDER BY i.pos, i.id`, l.ID)
	if err != nil {
		return l, err
	}
	defer rows.Close()
	l.Items = []LearnItem{}
	for rows.Next() {
		var it LearnItem
		if err := rows.Scan(&it.Item, &it.Song, &it.Title, &it.Key, &it.Done, &it.Reference); err != nil {
			return l, err
		}
		l.Items = append(l.Items, it)
	}
	if err := rows.Err(); err != nil {
		return l, err
	}
	for i := range l.Items {
		it := &l.Items[i]
		// The predecessor's kept part, else the part kept last on the song.
		s.DB.QueryRowContext(ctx, `SELECT member_id, label FROM band_parts WHERE song_id = ? AND (?2 = 0 OR member_id = ?2) ORDER BY kept_at DESC LIMIT 1`,
			it.Song, l.Predecessor).Scan(&it.Part, &it.PartLabel)
	}
	s.addSlots(ctx, ws, &l, time.Now().Format(time.DateOnly))
	return l, nil
}

// TickLearn ticks a song on member's own list off (or back): the same tick
// as on Oefenen, the song's item in the one list.
func (s *Store) TickLearn(ctx context.Context, ws, member, song int64, done bool) error {
	var at any // NULL: back to open
	if done {
		at = now()
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE work_items SET done_at = CASE WHEN ?1 IS NULL THEN NULL ELSE coalesce(done_at, ?1) END
		WHERE member_id = ?2 AND song_id = ?3 AND learn_list = (SELECT id FROM learn_lists WHERE workspace_id = ?4 AND member_id = ?2)`, at, member, song, ws)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ShareLearn: does the band see "klaar voor de gig: N van M"?
func (s *Store) ShareLearn(ctx context.Context, ws, member int64, on bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE learn_lists SET share = ? WHERE workspace_id = ? AND member_id = ?`, on, ws, member)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteLearnList drops member's list: its open songs leave the member's
// one list; what they ticked off stays under Klaar (the FK detaches it).
// ErrNotFound when the band has no list for that member.
func (s *Store) DeleteLearnList(ctx context.Context, ws, member int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM work_items WHERE done_at IS NULL AND learn_list = (SELECT id FROM learn_lists WHERE workspace_id = ? AND member_id = ?)`, ws, member); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM learn_lists WHERE workspace_id = ? AND member_id = ?`, ws, member)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// LearnShared: is the list with this id one whose progress the band sees?
func (s *Store) LearnShared(ctx context.Context, ws, list int64) bool {
	var on bool
	s.DB.QueryRowContext(ctx, `SELECT share FROM learn_lists WHERE id = ? AND workspace_id = ?`, list, ws).Scan(&on)
	return on
}

// LearnLists: every list of the band as the viewer may see it: the count of
// ticks only for their own list or a shared one. No items, no scores.
func (s *Store) LearnLists(ctx context.Context, m Member) ([]LearnList, error) {
	rows, err := s.DB.QueryContext(ctx, learnCols+` WHERE l.workspace_id = ? ORDER BY l.id`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LearnList{}
	for rows.Next() {
		l, err := scanLearn(rows)
		if err != nil {
			return nil, err
		}
		if !l.Share && l.Member != m.ID {
			l.Done = nil
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	today := time.Now().Format(time.DateOnly)
	for i := range out {
		out[i].Changed = s.learnChanged(ctx, m.Workspace.ID, out[i], today)
	}
	return out, nil
}

// LearnSongOwners: per song, whose Leerlijst it is on (display names, in
// list order), for the lids' "Op leerlijst van…" on a setlist row and the
// song page. Names only: never whether it was ticked off.
func (s *Store) LearnSongOwners(ctx context.Context, ws int64) (map[int64][]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT i.song_id, m.display_name FROM work_items i
		JOIN learn_lists l ON l.id = i.learn_list JOIN members m ON m.id = l.member_id AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
		JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL
		WHERE l.workspace_id = ? ORDER BY l.id, i.pos`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]string{}
	for rows.Next() {
		var song int64
		var name string
		if err := rows.Scan(&song, &name); err != nil {
			return nil, err
		}
		out[song] = append(out[song], name)
	}
	return out, rows.Err()
}

// ---------- Rustend and Wekken ----------

// BandStatusClosed: the band is read-only (resting, paused or expired).
func BandStatusClosed(st BandStatus) bool { return st.State == BandReadonly }

// RestState is the band's resting state as m sees it.
type RestState struct {
	Resting bool     `json:"resting"`
	Since   int64    `json:"since,omitempty"` // unix ms
	Hidden  bool     `json:"hidden"`          // resting and not in the band directory
	Votes   []string `json:"votes"`           // who voted (to rest, or to wake when resting)
	Need    int      `json:"need"`            // votes needed
	Lids    int      `json:"lids"`            // active lids now (not resting): the words say "alleen" at 1, "allebei" at 2 (E95)
	Mine    bool     `json:"mine"`            // m voted
	CanVote bool     `json:"can_vote"`
	Blocked bool     `json:"blocked,omitempty"` // read-only for another reason (the admin, the plan)
	// The open pleinen the band runs (pleinhandover.go): resting leaves them
	// without a moderator, so Rusten says so and offers to hand them over.
	Pleinen []PleinRef `json:"pleinen,omitempty"`
}

// PleinRef: a plein by id and title.
type PleinRef struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

// formerLids: who may wake a resting band: the lids when it went to rest,
// and oud-leden who were lid when they left. Still in the band's member list.
func formerLids(ctx context.Context, q queryer, ws int64) ([]int64, error) {
	rows, err := q.QueryContext(ctx, `SELECT m.id FROM members m WHERE m.workspace_id = ?1 AND m.removed_at IS NULL AND (
		EXISTS (SELECT 1 FROM rest_members r WHERE r.workspace_id = ?1 AND r.member_id = m.id AND r.tier = 'lid')
		OR (m.tier = 'oud-lid' AND EXISTS (SELECT 1 FROM departures d WHERE d.member_id = m.id AND d.prev_tier = 'lid' AND d.done_at IS NOT NULL)))
		-- Nobody votes for someone in memoriam (memoriam.go).
		AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id = m.id AND x.set_at IS NOT NULL)
		ORDER BY m.id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// restVoters: the votes of kind that count (rest: current lids; wake: former lids).
func restVoters(ctx context.Context, q queryer, ws int64, kind string, eligible []int64) ([]int64, []string, error) {
	rows, err := q.QueryContext(ctx, `SELECT v.member_id, m.display_name FROM rest_votes v JOIN members m ON m.id = v.member_id AND m.removed_at IS NULL
		WHERE v.workspace_id = ? AND v.kind = ? ORDER BY v.at`, ws, kind)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var ids []int64
	var names []string
	for rows.Next() {
		var id int64
		var n string
		if err := rows.Scan(&id, &n); err != nil {
			return nil, nil, err
		}
		if slices.Contains(eligible, id) {
			ids, names = append(ids, id), append(names, n)
		}
	}
	return ids, names, rows.Err()
}

func lidIDs(ctx context.Context, q queryer, ws int64) ([]int64, error) { return otherLids(ctx, q, ws) }

// restNeed: votes to rest: a majority of the lids (one lid: alone).
func restNeed(lids int) int { return lids/2 + 1 }

// wakeNeed: two former lids, or one if the band had just one.
func wakeNeed(former int) int { return min(2, max(1, former)) }

// RestStateOf: the band's state for m.
func (s *Store) RestStateOf(ctx context.Context, m Member) (RestState, error) {
	ws := m.Workspace.ID
	st := RestState{Votes: []string{}}
	err := s.DB.QueryRowContext(ctx, `SELECT since, hidden FROM band_rest WHERE workspace_id = ?`, ws).Scan(&st.Since, &st.Hidden)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return st, err
	}
	st.Resting = err == nil
	var eligible []int64
	kind := "rest"
	if st.Resting {
		kind = "wake"
		if eligible, err = formerLids(ctx, s.DB, ws); err != nil {
			return st, err
		}
		st.Need = wakeNeed(len(eligible))
	} else {
		if eligible, err = lidIDs(ctx, s.DB, ws); err != nil {
			return st, err
		}
		st.Need = restNeed(len(eligible))
		st.Lids = len(eligible)
		st.Blocked = BandStatusClosed(s.BandStatusOf(ctx, ws))
	}
	ids, names, err := restVoters(ctx, s.DB, ws, kind, eligible)
	if err != nil {
		return st, err
	}
	if names != nil {
		st.Votes = names
	}
	st.Mine = slices.Contains(ids, m.ID)
	st.CanVote = slices.Contains(eligible, m.ID) && !st.Blocked

	return st, nil
}

// VoteRest: lid m votes to put the band to rest. Enough votes (a majority of
// the lids) and it rests at once (rested = true).
func (s *Store) VoteRest(ctx context.Context, m Member) (rested bool, err error) {
	ws := m.Workspace.ID
	if BandStatusClosed(s.BandStatusOf(ctx, ws)) {
		return false, ErrResting
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var tier string
		if err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND removed_at IS NULL`, m.ID).Scan(&tier); err != nil || tier != TierLid {
			return ErrForbidden
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO rest_votes(workspace_id, kind, member_id, at) VALUES (?, 'rest', ?, ?)`, ws, m.ID, nowMS()); err != nil {
			return err
		}
		lids, err := lidIDs(ctx, tx, ws)
		if err != nil {
			return err
		}
		ids, names, err := restVoters(ctx, tx, ws, "rest", lids)
		if err != nil {
			return err
		}
		if len(ids) < restNeed(len(lids)) {
			return nil
		}
		rested = true
		return s.rest(ctx, tx, ws, names)
	})
	return rested, err
}

// UnvoteRest withdraws m's vote to rest.
func (s *Store) UnvoteRest(ctx context.Context, m Member) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM rest_votes WHERE workspace_id = ? AND kind = 'rest' AND member_id = ?`, m.Workspace.ID, m.ID)
	return err
}

func (s *Store) rest(ctx context.Context, tx *sql.Tx, ws int64, names []string) error {
	at := nowMS()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`UPDATE workspaces SET status = 'readonly', status_reason = 'rustend', status_note = '', status_at = ? WHERE id = ?`, []any{s.clock(), ws}},
		{`INSERT INTO band_rest(workspace_id, since, hidden) VALUES (?, ?, 1) ON CONFLICT(workspace_id) DO UPDATE SET since = excluded.since`, []any{ws, at}},
		{`DELETE FROM rest_members WHERE workspace_id = ?`, []any{ws}},
		{`INSERT INTO rest_members(workspace_id, member_id, tier) SELECT workspace_id, id, tier FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier != 'wacht'`, []any{ws}},
		{`DELETE FROM rest_votes WHERE workspace_id = ?`, []any{ws}},
		{`INSERT INTO rest_log(workspace_id, kind, names, at) VALUES (?, 'rest', ?, ?)`, []any{ws, strings.Join(names, ", "), at}},
	} {
		if _, err := tx.ExecContext(ctx, q.sql, q.args...); err != nil {
			return err
		}
	}
	return nil
}

// SetRestHidden: a resting band in the directory (hidden = false) or not.
func (s *Store) SetRestHidden(ctx context.Context, ws int64, hidden bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE band_rest SET hidden = ? WHERE workspace_id = ?`, hidden, ws)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotResting
	}
	return nil
}

// VoteWake: former lid m votes to wake the resting band. With enough votes
// (two former lids, or one if the band had one) it wakes: read-only lifts,
// the tiers at rest come back, and former lids who voted are their old tier
// again. woke: it woke now; voters: who woke it.
func (s *Store) VoteWake(ctx context.Context, m Member) (woke bool, voters []string, err error) {
	ws := m.Workspace.ID
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var one int
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM band_rest WHERE workspace_id = ?`, ws).Scan(&one); err != nil {
			return ErrNotResting
		}
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM band_closures WHERE workspace_id = ? AND wipe_at IS NOT NULL`, ws).Scan(&one); err == nil {
			return ErrClosing // undo the closure first (bandclose.go)
		}
		former, err := formerLids(ctx, tx, ws)
		if err != nil {
			return err
		}
		if !slices.Contains(former, m.ID) {
			return ErrForbidden
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO rest_votes(workspace_id, kind, member_id, at) VALUES (?, 'wake', ?, ?)`, ws, m.ID, nowMS()); err != nil {
			return err
		}
		ids, names, err := restVoters(ctx, tx, ws, "wake", former)
		if err != nil {
			return err
		}
		voters = names
		if len(ids) < wakeNeed(len(former)) {
			return nil
		}
		woke = true
		return s.wake(ctx, tx, ws, ids, names)
	})
	return woke, voters, err
}

func (s *Store) wake(ctx context.Context, tx *sql.Tx, ws int64, wakers []int64, names []string) error {
	// The tiers at rest come back (a member changed meanwhile, e.g. by the admin).
	if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = (SELECT r.tier FROM rest_members r WHERE r.workspace_id = members.workspace_id AND r.member_id = members.id)
		WHERE workspace_id = ? AND removed_at IS NULL AND EXISTS (SELECT 1 FROM rest_members r WHERE r.workspace_id = members.workspace_id AND r.member_id = members.id AND r.tier != members.tier)`, ws); err != nil {
		return err
	}
	// Former lids who woke it are back as they were; their departure closes.
	for _, id := range wakers {
		var prev string
		err := tx.QueryRowContext(ctx, `SELECT d.prev_tier FROM departures d JOIN members m ON m.id = d.member_id AND m.tier = 'oud-lid' WHERE d.member_id = ? AND d.done_at IS NOT NULL`, id).Scan(&prev)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		if !ValidTier(prev) {
			prev = TierLid
		}
		if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = ? WHERE id = ?`, prev, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM departures WHERE member_id = ?`, id); err != nil {
			return err
		}
	}
	for _, q := range []string{
		`UPDATE workspaces SET status = 'active', status_reason = '', status_note = '', status_at = NULL WHERE id = ?`,
		`DELETE FROM band_rest WHERE workspace_id = ?`,
		`DELETE FROM rest_members WHERE workspace_id = ?`,
		`DELETE FROM rest_votes WHERE workspace_id = ?`,
	} {
		if _, err := tx.ExecContext(ctx, q, ws); err != nil {
			return err
		}
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO rest_log(workspace_id, kind, names, at) VALUES (?, 'wake', ?, ?)`, ws, strings.Join(names, ", "), nowMS())
	return err
}

// Resting: does band ws rest?
func (s *Store) Resting(ctx context.Context, ws int64) bool {
	var one int
	return s.DB.QueryRowContext(ctx, `SELECT 1 FROM band_rest WHERE workspace_id = ?`, ws).Scan(&one) == nil
}

// ---------- Bandafspraken ----------

// Agreement is one version of the band's agreement.
type Agreement struct {
	ID         int64           `json:"id"`
	Version    int64           `json:"version"`
	Body       string          `json:"body"`
	By         string          `json:"by"`
	At         int64           `json:"at"`
	AcceptedAt int64           `json:"accepted_at,omitempty"`
	Result     string          `json:"result"` // aangenomen | open | verworpen
	Votes      []AgreementVote `json:"votes"`
	Mine       string          `json:"mine,omitempty"` // my vote
}

// AgreementVote is a lid's vote on a version.
type AgreementVote struct {
	Name   string `json:"name"`
	Choice string `json:"choice"`
}

// Agreements: the accepted version (current) and the newest one when it is
// not (draft); the number of lids; the version history.
type Agreements struct {
	Current  *Agreement  `json:"current"`
	Draft    *Agreement  `json:"draft"`
	Latest   int64       `json:"latest"` // the newest version (the base of the next save)
	Lids     int         `json:"lids"`
	Versions []Agreement `json:"versions"`
}

func (s *Store) agreement(ctx context.Context, q queryer, ws int64, where string, args ...any) (*Agreement, error) {
	var a Agreement
	var acc sql.NullInt64
	err := q.QueryRowContext(ctx, `SELECT a.id, a.version, a.body, coalesce(m.display_name, ''), a.created_at, a.accepted_at FROM band_agreements a LEFT JOIN members m ON m.id = a.created_by
		WHERE a.workspace_id = ? AND `+where+` ORDER BY a.version DESC LIMIT 1`, append([]any{ws}, args...)...).Scan(&a.ID, &a.Version, &a.Body, &a.By, &a.At, &acc)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	a.AcceptedAt = acc.Int64
	return &a, nil
}

// agreementVotes fills a's votes (of current lids) and its result.
func (s *Store) agreementVotes(ctx context.Context, q queryer, ws int64, a *Agreement, viewer int64) error {
	rows, err := q.QueryContext(ctx, `SELECT v.member_id, m.display_name, v.choice FROM agreement_votes v JOIN members m ON m.id = v.member_id AND m.removed_at IS NULL AND m.tier = 'lid'
		WHERE v.agreement_id = ? ORDER BY v.at`, a.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	a.Votes = []AgreementVote{}
	ja, nee := 0, 0
	for rows.Next() {
		var id int64
		var v AgreementVote
		if err := rows.Scan(&id, &v.Name, &v.Choice); err != nil {
			return err
		}
		if id == viewer {
			a.Mine = v.Choice
		}
		if v.Choice == "ja" {
			ja++
		} else {
			nee++
		}
		a.Votes = append(a.Votes, v)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if a.AcceptedAt != 0 {
		a.Result = ResultAccepted
		return nil
	}
	lids, err := lidIDs(ctx, q, ws)
	if err != nil {
		return err
	}
	a.Result = ProposalResult(ja, nee, 0, len(lids))
	return nil
}

// AgreementsOf: the band's agreement for m.
func (s *Store) AgreementsOf(ctx context.Context, m Member) (Agreements, error) {
	ws := m.Workspace.ID
	out := Agreements{Versions: []Agreement{}}
	lids, err := lidIDs(ctx, s.DB, ws)
	if err != nil {
		return out, err
	}
	out.Lids = len(lids)
	if out.Current, err = s.agreement(ctx, s.DB, ws, `a.accepted_at IS NOT NULL`); err != nil {
		return out, err
	}
	latest, err := s.agreement(ctx, s.DB, ws, `1`)
	if err != nil {
		return out, err
	}
	if latest != nil {
		out.Latest = latest.Version
		if latest.AcceptedAt == 0 {
			out.Draft = latest
		}
	}
	for _, a := range []*Agreement{out.Current, out.Draft} {
		if a != nil {
			if err := s.agreementVotes(ctx, s.DB, ws, a, m.ID); err != nil {
				return out, err
			}
		}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT a.id, a.version, coalesce(m.display_name, ''), a.created_at, coalesce(a.accepted_at, 0) FROM band_agreements a
		LEFT JOIN members m ON m.id = a.created_by WHERE a.workspace_id = ? ORDER BY a.version DESC`, ws)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var a Agreement
		if err := rows.Scan(&a.ID, &a.Version, &a.By, &a.At, &a.AcceptedAt); err != nil {
			return out, err
		}
		a.Votes = []AgreementVote{}
		out.Versions = append(out.Versions, a)
	}
	return out, rows.Err()
}

// ProposeAgreement saves a new version on base (the newest version m saw; 0:
// none). A stale base is ErrStale (never overwrites). The proposer votes ja;
// a one-lid band accepts at once.
func (s *Store) ProposeAgreement(ctx context.Context, m Member, base int64, body string) error {
	ws := m.Workspace.ID
	body = strings.TrimSpace(body)
	if body == "" || len(body) > 20000 {
		return ErrBadChoice
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var latest int64
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(version), 0) FROM band_agreements WHERE workspace_id = ?`, ws).Scan(&latest); err != nil {
			return err
		}
		if latest != base {
			return ErrStale
		}
		var id int64
		if err := tx.QueryRowContext(ctx, `INSERT INTO band_agreements(workspace_id, version, body, created_by, created_at) VALUES (?,?,?,?,?) RETURNING id`,
			ws, latest+1, body, m.ID, nowMS()).Scan(&id); err != nil {
			return err
		}
		return s.voteAgreement(ctx, tx, ws, id, m, "ja")
	})
}

// VoteAgreement: lid m votes ja or nee on the newest version while it is open.
func (s *Store) VoteAgreement(ctx context.Context, m Member, id int64, choice string) error {
	if choice != "ja" && choice != "nee" {
		return ErrBadChoice
	}
	ws := m.Workspace.ID
	return s.tx(ctx, func(tx *sql.Tx) error {
		latest, err := s.agreement(ctx, tx, ws, `1`)
		if err != nil {
			return err
		}
		if latest == nil || latest.ID != id {
			return ErrNotFound
		}
		if err := s.agreementVotes(ctx, tx, ws, latest, m.ID); err != nil {
			return err
		}
		if latest.Result != ResultOpen {
			return ErrConflict
		}
		return s.voteAgreement(ctx, tx, ws, id, m, choice)
	})
}

func (s *Store) voteAgreement(ctx context.Context, tx *sql.Tx, ws, id int64, m Member, choice string) error {
	var tier string
	if err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND removed_at IS NULL`, m.ID).Scan(&tier); err != nil || tier != TierLid {
		return ErrForbidden
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO agreement_votes(agreement_id, member_id, choice, at) VALUES (?,?,?,?)
		ON CONFLICT(agreement_id, member_id) DO UPDATE SET choice = excluded.choice, at = excluded.at`, id, m.ID, choice, nowMS()); err != nil {
		return err
	}
	a := &Agreement{ID: id}
	if err := s.agreementVotes(ctx, tx, ws, a, m.ID); err != nil {
		return err
	}
	if a.Result == ResultAccepted {
		_, err := tx.ExecContext(ctx, `UPDATE band_agreements SET accepted_at = ? WHERE id = ?`, nowMS(), id)
		return err
	}
	return nil
}

// ---------- Bandkroniek ----------

// ChronEntry is one line of the band's chronicle.
type ChronEntry struct {
	Day  string `json:"day"` // YYYY-MM-DD
	Kind string `json:"kind"`
	Text string `json:"text"`
	// Keep the Dutch text for older clients and supply the original values for local display.
	Args []string `json:"args,omitempty"`
	at   int64    // unix ms, for ordering within a day
}

// Kroniek builds the band's timeline from what exists: the start, the first
// song, the first rehearsal, line-up changes, gigs played (Gespeeld), the
// band's releases, recorded sessions the band sees, the agreement, resting
// and waking, and the band's jubilea (years in Akkoord, the 10th, 25th, …
// gig). Nothing is stored for it, and nothing counts per person.
func (s *Store) Kroniek(ctx context.Context, ws int64) ([]ChronEntry, error) {
	var out []ChronEntry
	gigs := 0
	day := func(ms int64) string { return time.UnixMilli(ms).Format("2006-01-02") }
	add := func(ms int64, kind, text string, args ...string) {
		out = append(out, ChronEntry{Day: day(ms), Kind: kind, Text: text, Args: args, at: ms})
	}
	type row struct {
		ms   int64
		a, b string
	}
	each := func(q string, f func(row), args ...any) error {
		rows, err := s.DB.QueryContext(ctx, q, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.ms, &r.a, &r.b); err != nil {
				return err
			}
			f(r)
		}
		return rows.Err()
	}
	steps := []struct {
		q string
		f func(row)
	}{
		{`SELECT created_at * 1000, name, '' FROM workspaces WHERE id = ?1`, func(r row) { add(r.ms, "start", r.a+" begint in Akkoord", r.a) }},
		{`SELECT created_at * 1000, title, '' FROM songs WHERE workspace_id = ?1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1`, func(r row) { add(r.ms, "song", "Eerste liedje: "+r.a, r.a) }},
		{`SELECT m.created_at * 1000, m.display_name, coalesce(d.prev_tier, m.tier) FROM members m LEFT JOIN departures d ON d.member_id = m.id AND d.done_at IS NOT NULL
			WHERE m.workspace_id = ?1 AND (m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') OR d.id IS NOT NULL)`, func(r row) {
			if r.b == TierInvaller {
				add(r.ms, "join", r.a+" valt in", r.a, "sub")
			} else {
				add(r.ms, "join", r.a+" komt erbij", r.a)
			}
		}},
		{`SELECT d.done_at, m.display_name, d.part FROM departures d JOIN members m ON m.id = d.member_id WHERE d.workspace_id = ?1 AND d.done_at IS NOT NULL`, func(r row) {
			t := r.a + " neemt afscheid"
			if r.b != "" {
				t += " (" + r.b + ")"
			}
			add(r.ms, "leave", t, r.a, r.b)
		}},
		{`SELECT ms, 'Eerste repetitie', '' FROM (SELECT CAST(strftime('%s', day || ' 12:00') AS INTEGER) * 1000 AS ms FROM events
			WHERE workspace_id = ?1 AND kind = 'repetitie' AND state = 'bevestigd' AND day <= date('now', 'localtime')
			UNION ALL SELECT CAST(strftime('%s', day || ' 12:00') AS INTEGER) * 1000 FROM played WHERE workspace_id = ?1 AND kind = 'repetitie')
			ORDER BY ms LIMIT 1`, func(r row) { add(r.ms, "first", r.a) }},
		{`SELECT CAST(strftime('%s', day || ' 12:00') AS INTEGER) * 1000, place, setlist_name FROM played WHERE workspace_id = ?1 AND kind = 'optreden' ORDER BY day, id`, func(r row) {
			gigs++
			t := "Optreden"
			if gigs == 1 {
				t = "Eerste optreden"
			}
			if r.a != "" {
				t += " in " + r.a
			}
			if r.b != "" {
				t += " (setlijst " + r.b + ")"
			}
			add(r.ms, "gig", t, r.a, r.b, fmt.Sprint(gigs))
			if slices.Contains([]int{10, 25, 50, 100, 150, 200, 250, 300, 400, 500}, gigs) {
				add(r.ms+1, "jubilee", fmt.Sprintf("%de optreden", gigs), "gig", fmt.Sprint(gigs))
			}
		}},
		{`SELECT CAST(strftime('%s', day || ' 12:00') AS INTEGER) * 1000, title, '' FROM releases WHERE workspace_id = ?1 AND state = 'live' AND mod_hidden = 0`, func(r row) {
			add(r.ms, "release", "Uitgebracht: "+r.a, r.a)
		}},
		{`SELECT CAST(strftime('%s', day || ' 12:00') AS INTEGER) * 1000, CAST(count(*) AS TEXT), '' FROM recordings
			WHERE workspace_id = ?1 AND parent_id IS NULL AND visibility = 'band' AND state != 'uploading' AND source_rev = 0 GROUP BY day`, func(r row) {
			if r.a == "1" {
				add(r.ms, "session", "Sessie opgenomen (1 opname)", r.a)
			} else {
				add(r.ms, "session", "Sessie opgenomen ("+r.a+" opnames)", r.a)
			}
		}},
		{`SELECT accepted_at, CAST(version AS TEXT), '' FROM band_agreements WHERE workspace_id = ?1 AND accepted_at IS NOT NULL`, func(r row) { add(r.ms, "afspraken", "Bandregels versie "+r.a+" aangenomen", r.a) }},
		{`SELECT at, kind, names FROM rest_log WHERE workspace_id = ?1`, func(r row) {
			if r.a == "rest" {
				add(r.ms, "rest", "De band gaat rusten")
			} else {
				t := "De band is gewekt"
				if r.b != "" {
					t += " door " + r.b
				}
				add(r.ms, "wake", t, r.b)
			}
		}},
	}
	for _, st := range steps {
		if err := each(st.q, st.f, ws); err != nil {
			return nil, err
		}
	}
	// Years in Akkoord, counted from the band's start up to today.
	var created int64
	if err := s.DB.QueryRowContext(ctx, `SELECT created_at FROM workspaces WHERE id = ?`, ws).Scan(&created); err == nil {
		start, now := time.Unix(created, 0), time.Now()
		for n := 1; n <= 100; n++ {
			at := start.AddDate(n, 0, 0)
			if at.After(now) {
				break
			}
			t := "1 jaar samen in Akkoord"
			if n > 1 {
				t = fmt.Sprintf("%d jaar samen in Akkoord", n)
			}
			add(at.UnixMilli(), "jubilee", t, "year", fmt.Sprint(n))
		}
	}
	slices.SortStableFunc(out, func(a, b ChronEntry) int {
		if a.Day != b.Day {
			return strings.Compare(a.Day, b.Day)
		}
		return int(a.at - b.at)
	})
	if out == nil {
		out = []ChronEntry{}
	}
	return out, nil
}

// ChronMonth counts what the band did in one month: gigs played (Gespeeld)
// and rehearsals that took place (confirmed, in the past). Band totals only.
type ChronMonth struct {
	Month    string `json:"month"` // YYYY-MM
	Gigs     int    `json:"gigs"`
	Sessions int    `json:"sessions"`
}

// KroniekMonths returns the last n months up to this one, oldest first.
func (s *Store) KroniekMonths(ctx context.Context, ws int64, n int) ([]ChronMonth, error) {
	now := time.Now()
	first := time.Date(now.Year(), now.Month(), 1, 12, 0, 0, 0, time.Local).AddDate(0, 1-n, 0)
	out := make([]ChronMonth, n)
	at := map[string]int{}
	for i := range out {
		m := first.AddDate(0, i, 0).Format("2006-01")
		out[i].Month, at[m] = m, i
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT substr(day, 1, 7), 'gig' FROM played WHERE workspace_id = ?1 AND kind = 'optreden' AND day >= ?2
		UNION ALL SELECT substr(day, 1, 7), 'session' FROM events WHERE workspace_id = ?1 AND kind = 'repetitie' AND state = 'bevestigd'
			AND day >= ?2 AND day <= date('now', 'localtime')`, ws, first.Format("2006-01")+"-01")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var m, k string
		if err := rows.Scan(&m, &k); err != nil {
			return nil, err
		}
		if i, ok := at[m]; ok {
			if k == "gig" {
				out[i].Gigs++
			} else {
				out[i].Sessions++
			}
		}
	}
	return out, rows.Err()
}

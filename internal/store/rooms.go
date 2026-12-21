package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// Shared rehearsal rooms (DESIGN §10.6): a room record several bands share.
// A band joins only with a code a lid of a member band made (lid to lid,
// single use, 7 days). The monthly rent is split by the agreed shares into
// a shared cost (each band's part a proposal in its own pot), and a simple
// calendar holds each band's slots, with overlaps shown as conflicts.
// Joining also passes the trust layer (server/pot.go: mayReach "link", so
// not on probation or frozen); band blocks are checked here.

const roomCodeTTL = 7 * 24 * time.Hour

// RoomBand is a band in a room.
type RoomBand struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Share    int64  `json:"share"`
	JoinedBy string `json:"joined_by"`
	JoinedAt int64  `json:"joined_at"`
	Mine     bool   `json:"mine,omitempty"`
}

// Booking is one band's slot in a room.
type Booking struct {
	ID        int64   `json:"id"`
	Room      int64   `json:"room"`
	Band      int64   `json:"band"`
	BandName  string  `json:"band_name"`
	Day       string  `json:"day"`
	Start     string  `json:"start"`
	Until     string  `json:"until"`
	Note      string  `json:"note,omitempty"` // only for the booking band
	Mine      bool    `json:"mine,omitempty"`
	Conflicts []int64 `json:"conflicts"` // bookings it overlaps
}

// Room is a shared room as one of its bands sees it.
type Room struct {
	ID       int64      `json:"id"`
	Name     string     `json:"name"`
	Rent     int64      `json:"rent"` // cents a month
	Note     string     `json:"note"`
	Gear     []NeedItem `json:"gear"` // what stands in the room (needs.go), shared by its bands
	GearRev  int64      `json:"gear_rev"`
	Bands    []RoomBand `json:"bands"`
	Bookings []Booking  `json:"bookings,omitempty"`
}

// ErrNotInRoom: m's band does not share this room.
var ErrNotInRoom = ErrNotFound

func (s *Store) inRoom(ctx context.Context, ws, room int64) error {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM room_bands WHERE room_id = ? AND workspace_id = ?)`, room, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotInRoom
	}
	return nil
}

// CreateRoom makes a room with m's band in it.
func (s *Store) CreateRoom(ctx context.Context, m Member, name string, rent int64, note string) (Room, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Room{}, err
	}
	defer tx.Rollback()
	t := nowMS()
	res, err := tx.ExecContext(ctx, `INSERT INTO rooms(name, rent, note, created_by_ws, created_at) VALUES (?,?,?,?,?)`, name, rent, note, m.Workspace.ID, t)
	if err != nil {
		return Room{}, err
	}
	id, _ := res.LastInsertId()
	if _, err := tx.ExecContext(ctx, `INSERT INTO room_bands(room_id, workspace_id, share, joined_by, joined_at) VALUES (?,?,1,?,?)`, id, m.Workspace.ID, m.DisplayName, t); err != nil {
		return Room{}, err
	}
	if err := tx.Commit(); err != nil {
		return Room{}, err
	}
	return s.Room(ctx, m, id, "", "")
}

// Rooms lists the rooms m's band shares (without bookings).
func (s *Store) Rooms(ctx context.Context, m Member) ([]Room, error) {
	return s.RoomsOn(ctx, m, "")
}

// RoomsOn includes the shared slots for just this rehearsal day. The usual
// membership and private-note checks apply to every room.
func (s *Store) RoomsOn(ctx context.Context, m Member, day string) ([]Room, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id FROM rooms r JOIN room_bands b ON b.room_id = r.id WHERE b.workspace_id = ? ORDER BY r.name, r.id`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	out := []Room{}
	for _, id := range ids {
		r, err := s.Room(ctx, m, id, day, day)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

// Room loads a room with its bands, and its bookings in [from, to] if given.
func (s *Store) Room(ctx context.Context, m Member, id int64, from, to string) (Room, error) {
	ws := m.Workspace.ID
	if err := s.inRoom(ctx, ws, id); err != nil {
		return Room{}, err
	}
	r := Room{ID: id, Bands: []RoomBand{}}
	var gear string
	if err := s.DB.QueryRowContext(ctx, `SELECT name, rent, note, gear_json, gear_rev FROM rooms WHERE id = ?`, id).Scan(&r.Name, &r.Rent, &r.Note, &gear, &r.GearRev); err != nil {
		return Room{}, ErrNotFound
	}
	if err := json.Unmarshal([]byte(gear), &r.Gear); err != nil || r.Gear == nil {
		r.Gear = []NeedItem{}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT b.workspace_id, w.name, b.share, b.joined_by, b.joined_at FROM room_bands b JOIN workspaces w ON w.id = b.workspace_id
		WHERE b.room_id = ? ORDER BY b.workspace_id`, id)
	if err != nil {
		return Room{}, err
	}
	for rows.Next() {
		var b RoomBand
		if err := rows.Scan(&b.ID, &b.Name, &b.Share, &b.JoinedBy, &b.JoinedAt); err != nil {
			rows.Close()
			return Room{}, err
		}
		b.Mine = b.ID == ws
		r.Bands = append(r.Bands, b)
	}
	rows.Close()
	if from == "" {
		return r, nil
	}
	r.Bookings = []Booking{}
	rows, err = s.DB.QueryContext(ctx, `SELECT k.id, k.workspace_id, w.name, k.day, k.start, k.until, k.note FROM room_bookings k JOIN workspaces w ON w.id = k.workspace_id
		WHERE k.room_id = ? AND k.day BETWEEN ? AND ? ORDER BY k.day, k.start, k.id`, id, from, to)
	if err != nil {
		return Room{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var b Booking
		if err := rows.Scan(&b.ID, &b.Band, &b.BandName, &b.Day, &b.Start, &b.Until, &b.Note); err != nil {
			return Room{}, err
		}
		b.Room, b.Mine, b.Conflicts = id, b.Band == ws, []int64{}
		if !b.Mine {
			b.Note = ""
		}
		r.Bookings = append(r.Bookings, b)
	}
	markConflicts(r.Bookings)
	return r, rows.Err()
}

// overlaps: two slots on the same day that share time (end-to-start touching is fine).
func overlaps(a, b Booking) bool {
	return a.Day == b.Day && a.Start < b.Until && b.Start < a.Until
}

func markConflicts(bs []Booking) {
	for i := range bs {
		for j := range bs {
			if i != j && overlaps(bs[i], bs[j]) {
				bs[i].Conflicts = append(bs[i].Conflicts, bs[j].ID)
			}
		}
	}
}

// UpdateRoom changes the name, rent, note and the agreed shares (any lid of
// a member band; the bands see who joined and the split in the room).
func (s *Store) UpdateRoom(ctx context.Context, m Member, id int64, name string, rent int64, note string, shares map[int64]int64) (Room, error) {
	if err := s.inRoom(ctx, m.Workspace.ID, id); err != nil {
		return Room{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Room{}, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE rooms SET name = ?, rent = ?, note = ? WHERE id = ?`, name, rent, note, id); err != nil {
		return Room{}, err
	}
	for b, sh := range shares {
		if _, err := tx.ExecContext(ctx, `UPDATE room_bands SET share = ? WHERE room_id = ? AND workspace_id = ?`, sh, id, b); err != nil {
			return Room{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Room{}, err
	}
	return s.Room(ctx, m, id, "", "")
}

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O, 1/I

// RoomCode makes a single-use join code (XXXX-XXXX) for another band's lid.
func (s *Store) RoomCode(ctx context.Context, m Member, id int64) (string, int64, error) {
	if err := s.inRoom(ctx, m.Workspace.ID, id); err != nil {
		return "", 0, err
	}
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", 0, err
	}
	for i := range b {
		b[i] = codeAlphabet[int(b[i])%len(codeAlphabet)]
	}
	code := string(b[:4]) + "-" + string(b[4:])
	exp := time.Now().Add(roomCodeTTL).Unix()
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM room_codes WHERE expires_at < ?`, now()); err != nil {
		return "", 0, err
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO room_codes(code_hash, room_id, workspace_id, expires_at) VALUES (?,?,?,?)`, HashToken(code), id, m.Workspace.ID, exp); err != nil {
		return "", 0, err
	}
	return code, exp, nil
}

// NormalizeRoomCode uppercases and puts the dash back ("abcd efgh" → "ABCD-EFGH").
func NormalizeRoomCode(c string) string {
	c = strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' {
			r -= 'a' - 'A'
		}
		if strings.ContainsRune(codeAlphabet, r) {
			return r
		}
		return -1
	}, c)
	if len(c) != 8 {
		return ""
	}
	return c[:4] + "-" + c[4:]
}

// ErrAlreadyIn: the band already shares this room.
var ErrAlreadyIn = errors.New("already in this room")

// JoinRoom: m's band joins the room of a code (used up). Blocked bands can't.
func (s *Store) JoinRoom(ctx context.Context, m Member, code string) (Room, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Room{}, err
	}
	defer tx.Rollback()
	var room, from, exp int64
	err = tx.QueryRowContext(ctx, `SELECT room_id, workspace_id, expires_at FROM room_codes WHERE code_hash = ?`, HashToken(code)).Scan(&room, &from, &exp)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && exp < now()) {
		return Room{}, ErrNotFound
	}
	if err != nil {
		return Room{}, err
	}
	if blocked, err := s.blocked(ctx, from, m.Workspace.ID); err != nil || blocked {
		if err == nil {
			err = ErrBlocked
		}
		return Room{}, err
	}
	var in bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM room_bands WHERE room_id = ? AND workspace_id = ?)`, room, m.Workspace.ID).Scan(&in); err != nil {
		return Room{}, err
	}
	if in {
		return Room{}, ErrAlreadyIn
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM room_codes WHERE code_hash = ?`, HashToken(code)); err != nil {
		return Room{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO room_bands(room_id, workspace_id, share, joined_by, joined_at) VALUES (?,?,1,?,?)`, room, m.Workspace.ID, m.DisplayName, nowMS()); err != nil {
		return Room{}, err
	}
	if err := tx.Commit(); err != nil {
		return Room{}, err
	}
	return s.Room(ctx, m, room, "", "")
}

// LeaveRoom: m's band leaves; its future bookings go. The last band out removes the room.
func (s *Store) LeaveRoom(ctx context.Context, m Member, id int64, today string) error {
	if err := s.inRoom(ctx, m.Workspace.ID, id); err != nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM room_bookings WHERE room_id = ?1 AND workspace_id = ?2 AND day >= ?3`,
		`DELETE FROM room_bands WHERE room_id = ?1 AND workspace_id = ?2`,
		`DELETE FROM rooms WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM room_bands WHERE room_id = ?1)`,
	} {
		if _, err := tx.ExecContext(ctx, q, id, m.Workspace.ID, today); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// RoomBands: the bands in a room (to tell them it changed).
func (s *Store) RoomBands(ctx context.Context, id int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id FROM room_bands WHERE room_id = ?`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []int64{}
	for rows.Next() {
		var b int64
		if err := rows.Scan(&b); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// Book puts a slot for m's band in the room; it returns the booking with
// the slots it overlaps (allowed, and shown to every band).
func (s *Store) Book(ctx context.Context, m Member, room int64, b Booking) (Booking, error) {
	if err := s.inRoom(ctx, m.Workspace.ID, room); err != nil {
		return Booking{}, err
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO room_bookings(room_id, workspace_id, day, start, until, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		room, m.Workspace.ID, b.Day, b.Start, b.Until, b.Note, m.ID, nowMS())
	if err != nil {
		return Booking{}, err
	}
	id, _ := res.LastInsertId()
	r, err := s.Room(ctx, m, room, b.Day, b.Day)
	if err != nil {
		return Booking{}, err
	}
	for _, x := range r.Bookings {
		if x.ID == id {
			return x, nil
		}
	}
	return Booking{}, ErrNotFound
}

// Unbook removes one of m's band's own slots.
func (s *Store) Unbook(ctx context.Context, m Member, room, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM room_bookings WHERE id = ? AND room_id = ? AND workspace_id = ?`, id, room, m.Workspace.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// RoomRent proposes a month's rent as a shared cost, split by the agreed
// shares among the room's bands. Once per room and month (ErrExists).
func (s *Store) RoomRent(ctx context.Context, m Member, id int64, month string) (SharedCost, error) {
	r, err := s.Room(ctx, m, id, "", "")
	if err != nil {
		return SharedCost{}, err
	}
	if r.Rent <= 0 {
		return SharedCost{}, ErrConflict
	}
	bands := []SharedBand{}
	for _, b := range r.Bands {
		bands = append(bands, SharedBand{Band: b.ID, Share: b.Share, Players: 0})
	}
	c := SharedCost{Room: id, Month: month, Day: month + "-01", Description: "Huur " + r.Name + " " + month, Amount: r.Rent, Split: "shares"}
	return s.insertSharedCost(ctx, s.DB, m, c, bands)
}

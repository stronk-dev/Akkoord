package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// Credits and splits per song, and the registration checklist (DESIGN §9c).
// A set of credits names composers, lyricists and arrangers (members of the
// band or free names) with a share per role; the shares of a role sum to
// 100 %. A new set is a proposal ("voorstel") until every member it names has
// accepted it; then it is the song's credits ("akkoord"). Band-internal: the
// routes are lid and invaller only and nothing here reaches scat, share links,
// spaces or aanhang.

// Credit roles, in display order.
var CreditRoles = []string{"componist", "tekst", "arrangement"}

const (
	CreditVoorstel  = "voorstel"
	CreditAkkoord   = "akkoord"
	CreditVervallen = "vervallen"
	// FullShare: the shares of one role sum to this (basis points).
	FullShare = 10000
	// MaxCreditLines per set.
	MaxCreditLines = 30
)

var (
	// ErrCreditSum: the shares of a role do not sum to 100 %.
	ErrCreditSum = errors.New("the shares of each role must sum to 100%")
	// ErrCreditLine: a line without a role, name or share, a member who is not
	// in the band, a member twice in one role, or too many lines.
	ErrCreditLine = errors.New("bad credit line")
	// ErrNotNamed: accepting a set that does not wait for you.
	ErrNotNamed = errors.New("this proposal does not wait for you")
	// ErrNotOpen: accepting a set that is no longer a proposal.
	ErrNotOpen = errors.New("this proposal is no longer open")
)

// CreditLine is one person in one role. Share is in basis points
// (10000 = 100 %) in the store; the API speaks percent.
type CreditLine struct {
	Role     string  `json:"role"`
	Member   int64   `json:"member,omitempty"`
	Name     string  `json:"name"`
	Share    int     `json:"-"`
	Percent  float64 `json:"share"`              // Share in percent (filled on read)
	Accepted bool    `json:"accepted,omitempty"` // a named member who accepted the set
}

// CreditSet is a proposal or the agreed credits of a song.
type CreditSet struct {
	ID         int64        `json:"id"`
	Song       int64        `json:"song"`
	State      string       `json:"state"`
	ProposedBy string       `json:"proposed_by"`
	Proposer   int64        `json:"proposer,omitempty"`
	Note       string       `json:"note,omitempty"`
	Origin     string       `json:"origin,omitempty"` // copied with the song from this band
	CreatedAt  int64        `json:"created_at"`
	DecidedAt  int64        `json:"decided_at,omitempty"`
	Lines      []CreditLine `json:"lines"`
	// Pending: the named members (still in the band) who have not accepted.
	Pending []int64 `json:"pending"`
}

// ValidateCredits checks a proposal's lines: known roles, a name, a share
// above zero, no member twice in a role, at most MaxCreditLines, and the
// shares of every role that has lines summing to exactly 100 %.
func ValidateCredits(lines []CreditLine) error {
	if len(lines) == 0 || len(lines) > MaxCreditLines {
		return ErrCreditLine
	}
	sum := map[string]int{}
	seen := map[string]bool{}
	for _, l := range lines {
		ok := false
		for _, r := range CreditRoles {
			ok = ok || l.Role == r
		}
		if !ok || (strings.TrimSpace(l.Name) == "" && l.Member == 0) || l.Share <= 0 || l.Share > FullShare {
			return ErrCreditLine
		}
		key := l.Role + "\x00" + strings.ToLower(strings.TrimSpace(l.Name))
		if l.Member != 0 {
			key = l.Role + "\x00#" + strconv.FormatInt(l.Member, 10)
		}
		if seen[key] {
			return ErrCreditLine
		}
		seen[key] = true
		sum[l.Role] += l.Share
	}
	for _, v := range sum {
		if v != FullShare {
			return ErrCreditSum
		}
	}
	return nil
}

// songIn: the song is in band ws and not deleted.
func songIn(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, ws, song int64) error {
	var ok bool
	if err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL)`, ws, song).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// ProposeCredits makes a new set of credits for song: a proposal that
// retires an open one. The proposer accepts it by proposing when named; a set
// that names no other member still in the band is agreed at once.
func (s *Store) ProposeCredits(ctx context.Context, m Member, song int64, lines []CreditLine, note string) (CreditSet, error) {
	ws := m.Workspace.ID
	if err := ValidateCredits(lines); err != nil {
		return CreditSet{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return CreditSet{}, err
	}
	defer tx.Rollback()
	if err := songIn(ctx, tx, ws, song); err != nil {
		return CreditSet{}, err
	}
	for i, l := range lines {
		if l.Member == 0 {
			lines[i].Name = strings.TrimSpace(l.Name)
			continue
		}
		var name string
		err := tx.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller')`, l.Member, ws).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return CreditSet{}, ErrCreditLine
		}
		if err != nil {
			return CreditSet{}, err
		}
		lines[i].Name = name
	}
	t := s.clock()
	if _, err := tx.ExecContext(ctx, `UPDATE credit_sets SET state = 'vervallen', decided_at = ? WHERE song_id = ? AND state = 'voorstel'`, t, song); err != nil {
		return CreditSet{}, err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO credit_sets(song_id, state, proposed_by, note, created_at) VALUES (?, 'voorstel', ?, ?, ?)`, song, m.ID, note, t)
	if err != nil {
		return CreditSet{}, err
	}
	id, _ := res.LastInsertId()
	if err := writeCreditLines(ctx, tx, id, lines); err != nil {
		return CreditSet{}, err
	}
	for _, l := range lines {
		if l.Member == m.ID {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO credit_accepts(set_id, member_id, at) VALUES (?, ?, ?)`, id, m.ID, t); err != nil {
				return CreditSet{}, err
			}
		}
	}
	if err := settleSet(ctx, tx, id, t); err != nil {
		return CreditSet{}, err
	}
	if err := tx.Commit(); err != nil {
		return CreditSet{}, err
	}
	return s.creditSet(ctx, ws, id)
}

func writeCreditLines(ctx context.Context, tx *sql.Tx, set int64, lines []CreditLine) error {
	for i, l := range lines {
		if _, err := tx.ExecContext(ctx, `INSERT INTO credit_lines(set_id, pos, role, member_id, name, share) VALUES (?,?,?,?,?,?)`,
			set, i, l.Role, nullable(l.Member), l.Name, l.Share); err != nil {
			return err
		}
	}
	return nil
}

// settleSet makes a proposal akkoord when no named member still in the band
// has to accept it any more.
func settleSet(ctx context.Context, tx *sql.Tx, set, t int64) error {
	_, err := tx.ExecContext(ctx, `UPDATE credit_sets SET state = 'akkoord', decided_at = ? WHERE id = ? AND state = 'voorstel'
		AND NOT EXISTS (SELECT 1 FROM credit_lines l JOIN members m ON m.id = l.member_id AND m.removed_at IS NULL
			WHERE l.set_id = credit_sets.id AND NOT EXISTS (SELECT 1 FROM credit_accepts a WHERE a.set_id = l.set_id AND a.member_id = l.member_id))`, t, set)
	return err
}

// AcceptCredits: m, named in the open proposal set of song, agrees to it.
// The last acceptance makes it the song's credits.
func (s *Store) AcceptCredits(ctx context.Context, m Member, song, set int64) (CreditSet, error) {
	ws := m.Workspace.ID
	cur, err := s.creditSet(ctx, ws, set)
	if err != nil {
		return CreditSet{}, err
	}
	if cur.Song != song {
		return CreditSet{}, ErrNotFound
	}
	if cur.State != CreditVoorstel {
		return cur, ErrNotOpen
	}
	waits := false
	for _, p := range cur.Pending {
		waits = waits || p == m.ID
	}
	if !waits {
		return cur, ErrNotNamed
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return CreditSet{}, err
	}
	defer tx.Rollback()
	t := s.clock()
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO credit_accepts(set_id, member_id, at) VALUES (?, ?, ?)`, set, m.ID, t); err != nil {
		return CreditSet{}, err
	}
	if err := settleSet(ctx, tx, set, t); err != nil {
		return CreditSet{}, err
	}
	if err := tx.Commit(); err != nil {
		return CreditSet{}, err
	}
	return s.creditSet(ctx, ws, set)
}

// creditSet reads one set of a song in band ws.
func (s *Store) creditSet(ctx context.Context, ws, id int64) (CreditSet, error) {
	sets, err := s.creditSets(ctx, ws, "c.id = ?", id)
	if err != nil {
		return CreditSet{}, err
	}
	if len(sets) == 0 {
		return CreditSet{}, ErrNotFound
	}
	return sets[0], nil
}

// creditSets reads the sets of band ws matching where (on credit_sets c),
// oldest first, with their lines and who still has to accept.
func (s *Store) creditSets(ctx context.Context, ws int64, where string, args ...any) ([]CreditSet, error) {
	a := append([]any{ws}, args...)
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, c.song_id, c.state, coalesce(m.display_name, ''), coalesce(c.proposed_by, 0), c.note, c.origin_band, c.created_at, coalesce(c.decided_at, 0)
		FROM credit_sets c JOIN songs s ON s.id = c.song_id LEFT JOIN members m ON m.id = c.proposed_by
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND `+where+` ORDER BY c.id`, a...)
	if err != nil {
		return nil, err
	}
	var out []CreditSet
	idx := map[int64]int{}
	for rows.Next() {
		var c CreditSet
		if err := rows.Scan(&c.ID, &c.Song, &c.State, &c.ProposedBy, &c.Proposer, &c.Note, &c.Origin, &c.CreatedAt, &c.DecidedAt); err != nil {
			rows.Close()
			return nil, err
		}
		c.Lines, c.Pending = []CreditLine{}, []int64{}
		idx[c.ID] = len(out)
		out = append(out, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	lr, err := s.DB.QueryContext(ctx, `SELECT l.set_id, l.role, coalesce(l.member_id, 0), coalesce(mm.display_name, l.name), l.share,
		EXISTS (SELECT 1 FROM credit_accepts x WHERE x.set_id = l.set_id AND x.member_id = l.member_id), coalesce(mm.removed_at, 0)
		FROM credit_lines l JOIN credit_sets c ON c.id = l.set_id JOIN songs s ON s.id = c.song_id LEFT JOIN members mm ON mm.id = l.member_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND `+where+` ORDER BY l.set_id, l.pos`, a...)
	if err != nil {
		return nil, err
	}
	defer lr.Close()
	for lr.Next() {
		var set int64
		var l CreditLine
		var removed int64
		if err := lr.Scan(&set, &l.Role, &l.Member, &l.Name, &l.Share, &l.Accepted, &removed); err != nil {
			return nil, err
		}
		i, ok := idx[set]
		if !ok {
			continue
		}
		l.Percent = float64(l.Share) / 100
		c := &out[i]
		c.Lines = append(c.Lines, l)
		if c.State == CreditVoorstel && l.Member != 0 && removed == 0 && !l.Accepted {
			dup := false
			for _, p := range c.Pending {
				dup = dup || p == l.Member
			}
			if !dup {
				c.Pending = append(c.Pending, l.Member)
			}
		}
	}
	return out, lr.Err()
}

// SongCredits is the current credits and an open proposal of one song.
type SongCredits struct {
	Current  *CreditSet `json:"current"`
	Proposal *CreditSet `json:"proposal"`
}

// bandCredits: per song of band ws (or only song, when > 0), its newest
// agreed set and its open proposal. A proposal whose named members have all
// left (or accepted) is settled on the way.
func (s *Store) bandCredits(ctx context.Context, ws, song int64) (map[int64]SongCredits, error) {
	where, args := "c.state != 'vervallen'", []any{}
	if song > 0 {
		where += " AND c.song_id = ?"
		args = append(args, song)
	}
	sets, err := s.creditSets(ctx, ws, where, args...)
	if err != nil {
		return nil, err
	}
	out := map[int64]SongCredits{}
	for i := range sets {
		c := sets[i]
		if c.State == CreditVoorstel && len(c.Pending) == 0 {
			if _, err := s.DB.ExecContext(ctx, `UPDATE credit_sets SET state = 'akkoord', decided_at = ? WHERE id = ? AND state = 'voorstel'`, s.clock(), c.ID); err != nil {
				return nil, err
			}
			c.State = CreditAkkoord
		}
		sc := out[c.Song]
		if c.State == CreditAkkoord {
			sc.Current = &c
			if sc.Proposal != nil && sc.Proposal.ID < c.ID {
				sc.Proposal = nil
			}
		} else {
			sc.Proposal = &c
		}
		out[c.Song] = sc
	}
	return out, nil
}

// TakeRights is the Sena/ISRC line of one published take of a song.
type TakeRights struct {
	Recording int64   `json:"recording"`
	Name      string  `json:"name"`
	Day       string  `json:"day"`
	Duration  float64 `json:"duration"`
	ISRC      string  `json:"isrc"`
	SenaAt    string  `json:"sena_at,omitempty"`
}

// SongRights is everything the Credits panel of a song shows.
type SongRights struct {
	Song     int64  `json:"song"`
	Title    string `json:"title"`
	Artist   string `json:"artist"`
	Own      *bool  `json:"own"`    // as said; nil: not said
	IsOwn    bool   `json:"is_own"` // as used: said, else no Artist line
	BumaWork string `json:"buma_work"`
	BumaAt   string `json:"buma_at,omitempty"`
	SongCredits
	Takes []TakeRights `json:"takes"`
}

// songRightsRows reads song_rights and the songs of band ws (song > 0: one).
func (s *Store) songRightsRows(ctx context.Context, ws, song int64) ([]SongRights, error) {
	q := `SELECT s.id, s.title, s.artist, r.own, coalesce(r.buma_work, ''), coalesce(r.buma_at, '')
		FROM songs s LEFT JOIN song_rights r ON r.song_id = s.id WHERE s.workspace_id = ? AND s.deleted_at IS NULL`
	args := []any{ws}
	if song > 0 {
		q += " AND s.id = ?"
		args = append(args, song)
	}
	rows, err := s.DB.QueryContext(ctx, q+" ORDER BY s.title COLLATE NOCASE, s.id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SongRights
	for rows.Next() {
		var r SongRights
		var own sql.NullInt64
		if err := rows.Scan(&r.Song, &r.Title, &r.Artist, &own, &r.BumaWork, &r.BumaAt); err != nil {
			return nil, err
		}
		if own.Valid {
			v := own.Int64 == 1
			r.Own = &v
		}
		r.IsOwn = isOwn(r.Own, r.Artist)
		r.Takes = []TakeRights{}
		out = append(out, r)
	}
	return out, rows.Err()
}

// isOwn: own work as said, else a song without an Artist line.
func isOwn(own *bool, artist string) bool {
	if own != nil {
		return *own
	}
	return strings.TrimSpace(artist) == ""
}

// takeSQL: the band's published takes (whole band sees them), by song.
const takeSQL = `SELECT json_extract(r.chapters_json, '$[0].song'), r.id, r.name, r.day, r.duration, coalesce(t.isrc, ''), coalesce(t.sena_at, '')
	FROM recordings r LEFT JOIN take_rights t ON t.recording_id = r.id
	WHERE r.workspace_id = ? AND r.source_rev > 0 AND r.visibility = 'band' AND r.parent_id IS NULL AND r.state != 'uploading'`

// RightsOf is the Credits panel of one song.
func (s *Store) RightsOf(ctx context.Context, ws, song int64) (SongRights, error) {
	all, err := s.rights(ctx, ws, song)
	if err != nil {
		return SongRights{}, err
	}
	if len(all) == 0 {
		return SongRights{}, ErrNotFound
	}
	return all[0], nil
}

// BandRights lists every song of band ws with its credits and checklist.
func (s *Store) BandRights(ctx context.Context, ws int64) ([]SongRights, error) {
	return s.rights(ctx, ws, 0)
}

func (s *Store) rights(ctx context.Context, ws, song int64) ([]SongRights, error) {
	out, err := s.songRightsRows(ctx, ws, song)
	if err != nil || len(out) == 0 {
		return out, err
	}
	creds, err := s.bandCredits(ctx, ws, song)
	if err != nil {
		return nil, err
	}
	idx := map[int64]int{}
	for i := range out {
		idx[out[i].Song] = i
		out[i].SongCredits = creds[out[i].Song]
	}
	q, args := takeSQL, []any{ws}
	if song > 0 {
		q += " AND json_extract(r.chapters_json, '$[0].song') = ?"
		args = append(args, song)
	}
	rows, err := s.DB.QueryContext(ctx, q+" ORDER BY r.day, r.id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var sid sql.NullInt64
		var t TakeRights
		if err := rows.Scan(&sid, &t.Recording, &t.Name, &t.Day, &t.Duration, &t.ISRC, &t.SenaAt); err != nil {
			return nil, err
		}
		if i, ok := idx[sid.Int64]; ok && sid.Valid {
			out[i].Takes = append(out[i].Takes, t)
		}
	}
	return out, rows.Err()
}

// SetSongRights stores own work / cover and the Buma registration.
func (s *Store) SetSongRights(ctx context.Context, m Member, song int64, own *bool, work, at string) error {
	if err := songIn(ctx, s.DB, m.Workspace.ID, song); err != nil {
		return err
	}
	var o any
	if own != nil {
		o = 0
		if *own {
			o = 1
		}
	}
	var a any
	if at != "" {
		a = at
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO song_rights(song_id, own, buma_work, buma_at, updated_by, updated_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT(song_id) DO UPDATE SET own = excluded.own, buma_work = excluded.buma_work, buma_at = excluded.buma_at,
		updated_by = excluded.updated_by, updated_at = excluded.updated_at`, song, o, work, a, m.ID, s.clock())
	return err
}

// SetTakeRights stores the ISRC and Sena registration of a published take
// of song (one the whole band sees).
func (s *Store) SetTakeRights(ctx context.Context, m Member, song, rec int64, isrc, senaAt string) error {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings r WHERE r.workspace_id = ? AND r.id = ? AND r.source_rev > 0
		AND r.visibility = 'band' AND r.parent_id IS NULL AND r.state != 'uploading' AND json_extract(r.chapters_json, '$[0].song') = ?)`,
		m.Workspace.ID, rec, song).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	var a any
	if senaAt != "" {
		a = senaAt
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO take_rights(recording_id, isrc, sena_at, updated_by, updated_at) VALUES (?,?,?,?,?)
		ON CONFLICT(recording_id) DO UPDATE SET isrc = excluded.isrc, sena_at = excluded.sena_at, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
		rec, isrc, a, m.ID, s.clock())
	return err
}

// PendingCredits: the open proposals of band ws that wait for member.
func (s *Store) PendingCredits(ctx context.Context, ws, member int64) ([]CreditSet, error) {
	sets, err := s.creditSets(ctx, ws, `c.state = 'voorstel' AND EXISTS (SELECT 1 FROM credit_lines l WHERE l.set_id = c.id AND l.member_id = ?)`, member)
	if err != nil {
		return nil, err
	}
	out := []CreditSet{}
	for _, c := range sets {
		for _, p := range c.Pending {
			if p == member {
				out = append(out, c)
				break
			}
		}
	}
	return out, nil
}

// copyCredits carries a song's credits and registration into its copy in
// another band (BANDS §14): the agreed set (else the open proposal) with its
// state, members who are the same person in the new band stay members (with
// their acceptance), the others become free names.
func copyCredits(ctx context.Context, tx *sql.Tx, from, to, toWS int64, fromBand string, t int64) error {
	if _, err := tx.ExecContext(ctx, `INSERT INTO song_rights(song_id, own, buma_work, buma_at, updated_at)
		SELECT ?, own, buma_work, buma_at, ? FROM song_rights WHERE song_id = ?`, to, t, from); err != nil {
		return err
	}
	var set int64
	var state string
	var created int64
	err := tx.QueryRowContext(ctx, `SELECT id, state, created_at FROM credit_sets WHERE song_id = ? AND state != 'vervallen'
		ORDER BY state = 'akkoord' DESC, id DESC LIMIT 1`, from).Scan(&set, &state, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT l.role, coalesce(l.member_id, 0), coalesce(m.display_name, l.name), l.share,
		coalesce((SELECT n.id FROM members n WHERE n.workspace_id = ? AND n.removed_at IS NULL AND n.tier IN ('lid', 'invaller') AND n.account_id = m.account_id), 0),
		EXISTS (SELECT 1 FROM credit_accepts a WHERE a.set_id = l.set_id AND a.member_id = l.member_id)
		FROM credit_lines l LEFT JOIN members m ON m.id = l.member_id WHERE l.set_id = ? ORDER BY l.pos`, toWS, set)
	if err != nil {
		return err
	}
	var lines []CreditLine
	var accepted []int64
	for rows.Next() {
		var l CreditLine
		var old, now int64
		var acc bool
		if err := rows.Scan(&l.Role, &old, &l.Name, &l.Share, &now, &acc); err != nil {
			rows.Close()
			return err
		}
		l.Member = now
		if now != 0 && acc {
			accepted = append(accepted, now)
		}
		lines = append(lines, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	var decided any
	if state == CreditAkkoord {
		decided = t
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO credit_sets(song_id, state, note, origin_band, created_at, decided_at) VALUES (?,?,?,?,?,?)`,
		to, state, "", fromBand, created, decided)
	if err != nil {
		return err
	}
	nid, _ := res.LastInsertId()
	if err := writeCreditLines(ctx, tx, nid, lines); err != nil {
		return err
	}
	for _, a := range accepted {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO credit_accepts(set_id, member_id, at) VALUES (?,?,?)`, nid, a, t); err != nil {
			return err
		}
	}
	return settleSet(ctx, tx, nid, t)
}

// CreditNames: the names per role of a set, "Anna, Bas" (ordered as given).
func CreditNames(c *CreditSet) map[string]string {
	out := map[string]string{}
	if c == nil {
		return out
	}
	by := map[string][]string{}
	for _, l := range c.Lines {
		by[l.Role] = append(by[l.Role], l.Name)
	}
	for r, ns := range by {
		out[r] = strings.Join(ns, ", ")
	}
	return out
}

// sortedRoles returns the roles of a set in display order.
func sortedRoles(m map[string]string) []string {
	var out []string
	for _, r := range CreditRoles {
		if m[r] != "" {
			out = append(out, r)
		}
	}
	return out
}

package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

// Bands meeting bands (DESIGN §10.3): shared spaces with their own channels,
// single-use invite links, an opt-in directory, connection requests, blocks.
// Nothing of a band enters a space unless a member posts it there; what is
// posted becomes a space item, and only space items are readable across bands.

// ErrBlocked: one band blocked the other.
var ErrBlocked = errors.New("blocked")

// SpaceBand is a band in a space, with who accepted on its behalf.
type SpaceBand struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	AcceptedBy string  `json:"accepted_by"`
	JoinedAt   int64   `json:"joined_at"`
	Mine       bool    `json:"mine,omitempty"`
	Badges     []Badge `json:"badges,omitempty"` // set by the server admin (admin.go)
}

// Space is a shared space as one band sees it.
type Space struct {
	ID        int64       `json:"id"`
	Name      string      `json:"name"`
	CreatedAt int64       `json:"created_at"`
	Bands     []SpaceBand `json:"bands"`
}

// SpaceItem is something a band shared into a space.
type SpaceItem struct {
	ID        int64  `json:"id"`
	Space     int64  `json:"space"`
	Band      int64  `json:"band"`
	BandName  string `json:"band_name"`
	Kind      string `json:"kind"`
	Ref       int64  `json:"-"` // the band's own row id: never sent to other bands
	Chapter   string `json:"chapter,omitempty"`
	Seed      string `json:"-"`
	SharedBy  string `json:"shared_by"`
	CreatedAt int64  `json:"created_at"`
	Mine      bool   `json:"mine,omitempty"`     // shared by the viewer's band
	Copyable  bool   `json:"copyable,omitempty"` // a song the other bands may take a copy of, into their own band
	// WithLyrics: a song marked eigen werk (songs.work, the song part of
	// takeWorkSQL). Only then does a copy carry its words; a cover's copy
	// carries the space's scat (leader 23 Dec, G26 Q1).
	WithLyrics bool `json:"with_lyrics"`
}

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// blocked reports whether either band blocked the other.
func (s *Store) blocked(ctx context.Context, a, b int64) (bool, error) {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_blocks WHERE (workspace_id = ?1 AND blocked_ws = ?2) OR (workspace_id = ?2 AND blocked_ws = ?1))`, a, b).Scan(&ok)
	return ok, err
}

// CreateSpace makes a space with m's band in it and a first channel "Algemeen".
// others: bands that join at once (an accepted connection request), with who accepted.
func (s *Store) createSpace(ctx context.Context, tx *sql.Tx, m Member, name string, other int64, otherBy Member) (int64, error) {
	at := nowMS()
	res, err := tx.ExecContext(ctx, `INSERT INTO spaces(name, created_by_ws, created_by, created_at) VALUES (?,?,?,?)`, name, m.Workspace.ID, m.ID, at)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	if _, err := tx.ExecContext(ctx, `INSERT INTO space_bands(space_id, workspace_id, accepted_by, accepted_name, joined_at) VALUES (?,?,?,?,?)`, id, m.Workspace.ID, m.ID, m.DisplayName, at); err != nil {
		return 0, err
	}
	if other != 0 {
		if _, err := tx.ExecContext(ctx, `INSERT INTO space_bands(space_id, workspace_id, accepted_by, accepted_name, joined_at) VALUES (?,?,?,?,?)`, id, other, otherBy.ID, otherBy.DisplayName, at); err != nil {
			return 0, err
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, space_id, kind, title, created_by, created_at, last_at) VALUES ('space', ?, 'channel', 'Algemeen', ?, ?, ?)`, id, m.ID, at, at); err != nil {
		return 0, err
	}
	return id, nil
}

// CreateSpace makes a new space for m's band.
func (s *Store) CreateSpace(ctx context.Context, m Member, name string) (Space, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Space{}, err
	}
	defer tx.Rollback()
	id, err := s.createSpace(ctx, tx, m, name, 0, Member{})
	if err != nil {
		return Space{}, err
	}
	if err := tx.Commit(); err != nil {
		return Space{}, err
	}
	return s.Space(ctx, m, id)
}

// Spaces lists the spaces m's band is in.
func (s *Store) Spaces(ctx context.Context, m Member) ([]Space, error) {
	ids, err := s.mySpaceIDs(ctx, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	out := []Space{}
	for _, id := range ids {
		sp, err := s.Space(ctx, m, id)
		if err != nil {
			return nil, err
		}
		out = append(out, sp)
	}
	return out, nil
}

// Space loads a space m's band is in (ErrNotFound otherwise).
func (s *Store) Space(ctx context.Context, m Member, id int64) (Space, error) {
	if ok, err := s.InSpace(ctx, m.Workspace.ID, id); err != nil || !ok {
		return Space{}, errors.Join(err, ErrNotFound)
	}
	var sp Space
	if err := s.DB.QueryRowContext(ctx, `SELECT id, name, created_at FROM spaces WHERE id = ?`, id).Scan(&sp.ID, &sp.Name, &sp.CreatedAt); err != nil {
		return sp, ErrNotFound
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, coalesce(mm.display_name, sb.accepted_name), sb.joined_at FROM space_bands sb JOIN workspaces w ON w.id = sb.workspace_id
		LEFT JOIN members mm ON mm.id = sb.accepted_by WHERE sb.space_id = ? ORDER BY sb.joined_at, w.id`, id)
	if err != nil {
		return sp, err
	}
	defer rows.Close()
	sp.Bands = []SpaceBand{}
	for rows.Next() {
		var b SpaceBand
		if err := rows.Scan(&b.ID, &b.Name, &b.AcceptedBy, &b.JoinedAt); err != nil {
			return sp, err
		}
		b.Mine = b.ID == m.Workspace.ID
		sp.Bands = append(sp.Bands, b)
	}
	if err := rows.Err(); err != nil {
		return sp, err
	}
	rows.Close()
	ids := make([]int64, len(sp.Bands))
	for i, b := range sp.Bands {
		ids[i] = b.ID
	}
	bs := s.BadgesOf(ctx, ids...)
	for i := range sp.Bands {
		sp.Bands[i].Badges = bs[sp.Bands[i].ID]
	}
	return sp, nil
}

// RenameSpace: any member of a band in the space.
func (s *Store) RenameSpace(ctx context.Context, m Member, id int64, name string) (Space, error) {
	if _, err := s.Space(ctx, m, id); err != nil {
		return Space{}, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE spaces SET name = ? WHERE id = ?`, name, id); err != nil {
		return Space{}, err
	}
	return s.Space(ctx, m, id)
}

// LeaveSpace takes m's band out of the space. Its items there go (so nothing
// of it stays readable); its members' messages stay with their names. The
// space goes when no band is left.
func (s *Store) LeaveSpace(ctx context.Context, m Member, id int64) error {
	if _, err := s.Space(ctx, m, id); err != nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM space_items WHERE space_id = ?1 AND workspace_id = ?2`,
		`UPDATE messages SET card_json = '', updated_at = ?3 WHERE workspace_id = ?2 AND card_json != '' AND conversation_id IN (SELECT id FROM conversations WHERE space_id = ?1)`,
		`DELETE FROM space_bands WHERE space_id = ?1 AND workspace_id = ?2`,
		`DELETE FROM conversation_reads WHERE conversation_id IN (SELECT id FROM conversations WHERE space_id = ?1) AND member_id IN (SELECT id FROM members WHERE workspace_id = ?2)`,
		`DELETE FROM notices WHERE space_id = ?1 AND member_id IN (SELECT id FROM members WHERE workspace_id = ?2)`,
		`DELETE FROM spaces WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM space_bands WHERE space_id = ?1)`,
	} {
		if _, err := tx.ExecContext(ctx, q, id, m.Workspace.ID, nowMS()); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// SpaceMembers lists the member ids of every band in a space (for live pings and notices).
func (s *Store) SpaceBands(ctx context.Context, space int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id FROM space_bands WHERE space_id = ?`, space)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var v int64
		if err := rows.Scan(&v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// ---------- invites ----------

// SpaceInviteTTL is how long a space invite link works.
const SpaceInviteTTL = 14 * 24 * time.Hour

// CreateSpaceInvite makes a single-use link for another band.
func (s *Store) CreateSpaceInvite(ctx context.Context, m Member, space int64) (token string, expires int64, err error) {
	if _, err := s.Space(ctx, m, space); err != nil {
		return "", 0, err
	}
	token, hash := NewToken()
	expires = time.Now().Add(SpaceInviteTTL).UnixMilli()
	_, err = s.DB.ExecContext(ctx, `INSERT INTO space_invites(space_id, token_hash, created_by, created_at, expires_at) VALUES (?,?,?,?,?)`, space, hash, m.ID, nowMS(), expires)
	return token, expires, err
}

// SpaceInvite is what the invited band sees before accepting.
type SpaceInvite struct {
	Space   int64    `json:"space"`
	Name    string   `json:"name"`
	Bands   []string `json:"bands"`
	By      string   `json:"by"`
	Expires int64    `json:"expires"`
	Member  bool     `json:"member,omitempty"` // the viewer's band is in it already
}

func (s *Store) spaceInvite(ctx context.Context, token string) (id, space, expires int64, by string, err error) {
	var used sql.NullInt64
	err = s.DB.QueryRowContext(ctx, `SELECT i.id, i.space_id, i.expires_at, coalesce(mm.display_name, ''), i.used_by_ws FROM space_invites i
		LEFT JOIN members mm ON mm.id = i.created_by WHERE i.token_hash = ?`, HashToken(token)).Scan(&id, &space, &expires, &by, &used)
	if err != nil || used.Valid || expires < nowMS() {
		return 0, 0, 0, "", ErrNotFound
	}
	return
}

// LookupSpaceInvite tells m's band which space a link is for (names only).
func (s *Store) LookupSpaceInvite(ctx context.Context, m Member, token string) (SpaceInvite, error) {
	_, space, exp, by, err := s.spaceInvite(ctx, token)
	if err != nil {
		return SpaceInvite{}, err
	}
	in := SpaceInvite{Space: space, By: by, Expires: exp, Bands: []string{}}
	if err := s.DB.QueryRowContext(ctx, `SELECT name FROM spaces WHERE id = ?`, space).Scan(&in.Name); err != nil {
		return in, ErrNotFound
	}
	bands, err := s.SpaceBands(ctx, space)
	if err != nil {
		return in, err
	}
	for _, b := range bands {
		if b == m.Workspace.ID {
			in.Member = true
		}
		if bl, err := s.blocked(ctx, b, m.Workspace.ID); err != nil || bl {
			return in, errors.Join(err, ErrNotFound) // a blocked band never learns about it
		}
		var n string
		s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, b).Scan(&n)
		in.Bands = append(in.Bands, n)
	}
	return in, nil
}

// AcceptSpaceInvite: m accepts on behalf of their band (recorded). Single use.
func (s *Store) AcceptSpaceInvite(ctx context.Context, m Member, token string) (Space, error) {
	if _, err := s.LookupSpaceInvite(ctx, m, token); err != nil {
		return Space{}, err
	}
	id, space, _, _, err := s.spaceInvite(ctx, token)
	if err != nil {
		return Space{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Space{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE space_invites SET used_by_ws = ?, used_at = ? WHERE id = ? AND used_by_ws IS NULL`, m.Workspace.ID, nowMS(), id)
	if err != nil {
		return Space{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Space{}, ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO space_bands(space_id, workspace_id, accepted_by, accepted_name, joined_at) VALUES (?,?,?,?,?)`,
		space, m.Workspace.ID, m.ID, m.DisplayName, nowMS()); err != nil {
		return Space{}, err
	}
	if err := tx.Commit(); err != nil {
		return Space{}, err
	}
	s.notifyBands(ctx, space, m, "space", map[string]int64{"space_id": space})
	// A space between two of the person's own bands (docs/BANDS.md Q10): the
	// accepting band hears of it too, since nobody else there said yes.
	var own bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM space_invites i JOIN members c ON c.id = i.created_by
		WHERE i.id = ? AND c.account_id = ?)`, id, m.Account).Scan(&own)
	if own {
		for _, o := range s.bandMembers(ctx, m.Workspace.ID) {
			if o != m.ID {
				s.addNotice(ctx, o, "space", m.ID, map[string]int64{"space_id": space})
			}
		}
	}
	return s.Space(ctx, m, space)
}

func (s *Store) bandMembers(ctx context.Context, ws int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL`, ws)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	return ids
}

// SetItemCopyable: the band that shared a song lets the other bands take a
// copy of it (or stops that; copies already taken stay).
func (s *Store) SetItemCopyable(ctx context.Context, m Member, space, id int64, on bool) (SpaceItem, error) {
	it, err := s.SpaceItem(ctx, m, space, id)
	if err != nil {
		return it, err
	}
	if !it.Mine || it.Kind != "song" {
		return it, ErrForbidden
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE space_items SET copyable = ? WHERE id = ?`, on, id); err != nil {
		return it, err
	}
	it.Copyable = on
	return it, nil
}

// CopySpaceSong takes a copy of a song shared into a space into m's own band
// (when the sharing band allows it). Real lyrics go from band to band only
// for a song marked eigen werk, read now from the song itself; any other
// song's copy carries cover(body, seed): the chords and the scat the space
// already shows (leader 23 Dec, G26 Q1).
func (s *Store) CopySpaceSong(ctx context.Context, m Member, space, id int64, cover func(body, seed string) string) (SongDoc, error) {
	it, err := s.SpaceItem(ctx, m, space, id)
	if err != nil {
		return SongDoc{}, err
	}
	if it.Kind != "song" || it.Mine || !it.Copyable {
		return SongDoc{}, ErrForbidden
	}
	src, err := s.Song(ctx, it.Band, it.Ref)
	if err != nil {
		return SongDoc{}, err
	}
	if !src.OwnWork() {
		src.Body = cover(src.Body, it.Seed)
	}
	return s.copySongInto(ctx, src, it.BandName, m.Workspace.ID, m.ID)
}

// ---------- shared items ----------

// ShareItem puts one of m's band's items into a space (kind song, setlist,
// event or recording; chapter: a recording's chapter id). The caller checked
// the item exists in m's band; recordings must be visible to m.
func (s *Store) ShareItem(ctx context.Context, m Member, space int64, kind string, ref int64, chapter string) (SpaceItem, error) {
	if ok, err := s.InSpace(ctx, m.Workspace.ID, space); err != nil || !ok {
		return SpaceItem{}, errors.Join(err, ErrNotFound)
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO space_items(space_id, workspace_id, kind, ref_id, chapter, seed, shared_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		space, m.Workspace.ID, kind, ref, chapter, randHex(16), m.ID, nowMS())
	if err != nil {
		return SpaceItem{}, err
	}
	id, _ := res.LastInsertId()
	return s.SpaceItem(ctx, m, space, id)
}

// SpaceItem loads an item of a space m's band is in. The owning band must
// still be in the space (an item never outlives its band's membership).
func (s *Store) SpaceItem(ctx context.Context, m Member, space, id int64) (SpaceItem, error) {
	if ok, err := s.InSpace(ctx, m.Workspace.ID, space); err != nil || !ok {
		return SpaceItem{}, errors.Join(err, ErrNotFound)
	}
	var it SpaceItem
	err := s.DB.QueryRowContext(ctx, `SELECT i.id, i.space_id, i.workspace_id, w.name, i.kind, i.ref_id, i.chapter, i.seed, coalesce(mm.display_name, ''), i.created_at, i.copyable,
		coalesce((SELECT s.work = 'own' FROM songs s WHERE i.kind = 'song' AND s.id = i.ref_id AND s.workspace_id = i.workspace_id), 0)
		FROM space_items i JOIN workspaces w ON w.id = i.workspace_id JOIN space_bands sb ON sb.space_id = i.space_id AND sb.workspace_id = i.workspace_id
		LEFT JOIN members mm ON mm.id = i.shared_by WHERE i.id = ? AND i.space_id = ?`, id, space).Scan(
		&it.ID, &it.Space, &it.Band, &it.BandName, &it.Kind, &it.Ref, &it.Chapter, &it.Seed, &it.SharedBy, &it.CreatedAt, &it.Copyable, &it.WithLyrics)
	if err != nil {
		return it, ErrNotFound
	}
	it.Mine = it.Band == m.Workspace.ID
	return it, nil
}

// SpaceItems lists a space's items.
func (s *Store) SpaceItems(ctx context.Context, m Member, space int64) ([]SpaceItem, error) {
	if ok, err := s.InSpace(ctx, m.Workspace.ID, space); err != nil || !ok {
		return nil, errors.Join(err, ErrNotFound)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT i.id FROM space_items i WHERE i.space_id = ? ORDER BY i.id DESC`, space)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	out := []SpaceItem{}
	for _, id := range ids {
		if it, err := s.SpaceItem(ctx, m, space, id); err == nil {
			out = append(out, it)
		}
	}
	return out, nil
}

// RemoveSpaceItem: the band that shared an item can take it back. Cards
// pointing at it then say it is no longer shared.
func (s *Store) RemoveSpaceItem(ctx context.Context, m Member, space, id int64) error {
	it, err := s.SpaceItem(ctx, m, space, id)
	if err != nil {
		return err
	}
	if !it.Mine {
		return ErrForbidden
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM space_items WHERE id = ?`, id)
	return err
}

// ---------- directory ----------

// Profile is a band's directory entry.
type Profile struct {
	UseProfile bool   `json:"use_profile,omitempty"`
	Band       int64  `json:"band"`
	Name       string `json:"name"`
	Listed     bool   `json:"listed"`
	City       string `json:"city"`
	Style      string `json:"style"`
	About      string `json:"about"`
	// For the viewer: none | sent | received | connected.
	State string `json:"state,omitempty"`
	Conn  int64  `json:"connection,omitempty"`
	// Card only: someone is in both bands (why the viewer may see it), and
	// the first space the two bands share.
	Shared bool  `json:"shared,omitempty"`
	Space  int64 `json:"space,omitempty"`
	// Badges an admin gave the band; Contact: the server's own band (badge
	// "beheer"), in the directory as "Contact met beheer" even unlisted.
	Badges  []Badge `json:"badges,omitempty"`
	Contact bool    `json:"contact,omitempty"`
	// Directory only: the viewer follows this band (Volgen, private; set by the server).
	Followed bool `json:"followed,omitempty"`
}

// sharesPerson: is someone an active member of both bands who lets a's band
// see b's name on their automatic answers (members.busy_named in b; band
// leader's decision of 20 Dec 2026, docs/BANDS.md §13)? Without that, a
// shared person reveals nothing: no card, no connection request.
func (s *Store) sharesPerson(ctx context.Context, a, b int64) (bool, error) {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members x JOIN members y ON y.account_id = x.account_id
		WHERE x.workspace_id = ? AND y.workspace_id = ? AND x.removed_at IS NULL AND y.removed_at IS NULL AND x.account_id IS NOT NULL
		AND y.busy_named = 1)`, a, b).Scan(&ok)
	return ok, err
}

// BandCard is another band's profile as m's band may see it: for a band in
// the directory, one sharing a space with m's band, or one sharing a person
// with it ("Bezet bij …" links here). City, style and about only when the
// band listed itself. Anything else: ErrNotFound.
func (s *Store) BandCard(ctx context.Context, m Member, other int64) (Profile, error) {
	ws := m.Workspace.ID
	if other == ws {
		// Your own band (clicked in the directory): the card as other bands
		// see it, State "own" (no contact, no report). Unlisted, the fields
		// others never see stay out, like for them.
		p, err := s.BandProfile(ctx, ws)
		if err != nil {
			return Profile{}, err
		}
		p.Band, p.State = ws, "own"
		if !p.Listed {
			p.City, p.Style, p.About = "", "", ""
		}
		p.Contact = s.hasBadge(ctx, ws, "beheer")
		p.Badges = s.BadgesOf(ctx, ws)[ws]
		return p, nil
	}
	p, err := s.BandProfile(ctx, other)
	if err != nil || p.Name == "" {
		return Profile{}, errors.Join(err, ErrNotFound)
	}
	shared, err := s.sharesPerson(ctx, ws, other)
	if err != nil {
		return Profile{}, err
	}
	space, err := s.sharesSpace(ctx, ws, other)
	if err != nil {
		return Profile{}, err
	}
	bl, err := s.blocked(ctx, ws, other)
	if err != nil {
		return Profile{}, err
	}
	p.Contact = s.hasBadge(ctx, other, "beheer")
	if !shared && !space && (!(p.Listed || p.Contact) || bl) {
		return Profile{}, ErrNotFound
	}
	if !p.Listed {
		p.City, p.Style, p.About = "", "", ""
	}
	p.Badges = s.BadgesOf(ctx, other)[other]
	p.Shared = shared
	p.State = "none"
	switch {
	case bl:
		p.State = "blocked"
	case space:
		p.State = "connected"
		s.DB.QueryRowContext(ctx, `SELECT min(x.space_id) FROM space_bands x JOIN space_bands y ON y.space_id = x.space_id WHERE x.workspace_id = ? AND y.workspace_id = ?`, ws, other).Scan(&p.Space)
	default:
		var id, from int64
		if err := s.DB.QueryRowContext(ctx, `SELECT id, from_ws FROM band_connections WHERE state = 'pending' AND ((from_ws = ?1 AND to_ws = ?2) OR (from_ws = ?2 AND to_ws = ?1))`, ws, other).Scan(&id, &from); err == nil {
			p.Conn = id
			p.State = map[bool]string{true: "sent", false: "received"}[from == ws]
		}
	}
	return p, nil
}

// BandProfile is m's band's own entry (not listed when none was saved).
func (s *Store) BandProfile(ctx context.Context, ws int64) (Profile, error) {
	p := Profile{Band: ws}
	s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, ws).Scan(&p.Name)
	err := s.DB.QueryRowContext(ctx, `SELECT listed, city, style, about, use_profile FROM band_guide WHERE workspace_id = ?`, ws).Scan(&p.Listed, &p.City, &p.Style, &p.About, &p.UseProfile)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return p, err
}

// SaveBandProfile stores m's band's entry.
func (s *Store) SaveBandProfile(ctx context.Context, ws int64, p Profile) (Profile, error) {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO band_profiles(workspace_id, listed, city, style, about, updated_at, use_profile) VALUES (?,?,?,?,?,?,?)
		ON CONFLICT(workspace_id) DO UPDATE SET listed = excluded.listed,
		    city = CASE WHEN excluded.use_profile THEN band_profiles.city ELSE excluded.city END,
		    style = excluded.style, about = excluded.about, updated_at = excluded.updated_at, use_profile=excluded.use_profile`,
		ws, p.Listed, p.City, p.Style, p.About, nowMS(), p.UseProfile)
	if err != nil {
		return p, err
	}
	return s.BandProfile(ctx, ws)
}

// connectedSpaces: does m's band share a space with band other?
func (s *Store) sharesSpace(ctx context.Context, a, b int64) (bool, error) {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM space_bands x JOIN space_bands y ON y.space_id = x.space_id WHERE x.workspace_id = ? AND y.workspace_id = ?)`, a, b).Scan(&ok)
	return ok, err
}

// Directory lists listed bands other than m's own, minus blocks either way.
func (s *Store) Directory(ctx context.Context, m Member) ([]Profile, error) {
	return s.cells().directory(ctx, m)
}

func (s localCells) directory(ctx context.Context, m Member) ([]Profile, error) {
	ws := m.Workspace.ID
	// Listed bands, and the server's own band (badge beheer) as "Contact met
	// beheer" even when it did not list itself (then name only).
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, coalesce(p.listed, 0), CASE WHEN p.listed THEN p.city ELSE '' END, CASE WHEN p.listed THEN p.style ELSE '' END, CASE WHEN p.listed THEN p.about ELSE '' END
		FROM workspaces w LEFT JOIN band_guide p ON p.workspace_id = w.id
		WHERE (p.listed = 1 OR EXISTS (SELECT 1 FROM band_badges g WHERE g.workspace_id = w.id AND g.key = 'beheer')) AND w.id != ?1
			AND NOT EXISTS (SELECT 1 FROM band_blocks b WHERE (b.workspace_id = ?1 AND b.blocked_ws = w.id) OR (b.workspace_id = w.id AND b.blocked_ws = ?1))
			AND NOT EXISTS (SELECT 1 FROM band_rest r WHERE r.workspace_id = w.id AND r.hidden = 1) -- a resting band (lineup.go) unless it chose otherwise
		ORDER BY w.name COLLATE NOCASE`, ws)
	if err != nil {
		return nil, err
	}
	out := []Profile{}
	for rows.Next() {
		var p Profile
		if err := rows.Scan(&p.Band, &p.Name, &p.Listed, &p.City, &p.Style, &p.About); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, p)
	}
	rows.Close()
	ids := make([]int64, len(out))
	for i := range out {
		ids[i] = out[i].Band
	}
	badges := s.BadgesOf(ctx, ids...)
	for i := range out {
		p := &out[i]
		p.Badges = badges[p.Band]
		for _, b := range p.Badges {
			p.Contact = p.Contact || b.Key == "beheer"
		}
		p.State = "none"
		if ok, _ := s.sharesSpace(ctx, ws, p.Band); ok {
			p.State = "connected"
			continue
		}
		var id, from int64
		if err := s.DB.QueryRowContext(ctx, `SELECT id, from_ws FROM band_connections WHERE state = 'pending' AND ((from_ws = ?1 AND to_ws = ?2) OR (from_ws = ?2 AND to_ws = ?1))`, ws, p.Band).Scan(&id, &from); err == nil {
			p.Conn = id
			p.State = map[bool]string{true: "sent", false: "received"}[from == ws]
		}
	}
	return out, rows.Err()
}

// ---------- connection requests ----------

// Connection is a request between two bands.
type Connection struct {
	ID        int64  `json:"id"`
	From      int64  `json:"from"`
	FromName  string `json:"from_name"`
	To        int64  `json:"to"`
	ToName    string `json:"to_name"`
	By        string `json:"by"`
	Note      string `json:"note,omitempty"`
	State     string `json:"state"`
	DecidedBy string `json:"decided_by,omitempty"`
	CreatedAt int64  `json:"created_at"`
	Space     int64  `json:"space,omitempty"`
	Incoming  bool   `json:"incoming"`
}

// RequestConnection: m asks band to (listed, not blocked, not connected) to connect.
func (s *Store) RequestConnection(ctx context.Context, m Member, to int64, note string) (Connection, error) {
	ws := m.Workspace.ID
	// A band in the directory, or one that shares a person with this band
	// (asked from its card, behind "Bezet bij …").
	var listed bool
	s.DB.QueryRowContext(ctx, `SELECT listed FROM band_profiles WHERE workspace_id = ?`, to).Scan(&listed)
	if !listed {
		listed, _ = s.sharesPerson(ctx, ws, to)
	}
	if !listed { // "Contact met beheer": the server's own band
		listed = s.hasBadge(ctx, to, "beheer")
	}
	if !listed || to == ws {
		return Connection{}, ErrNotFound
	}
	if bl, err := s.blocked(ctx, ws, to); err != nil || bl {
		return Connection{}, errors.Join(err, ErrNotFound)
	}
	if ok, err := s.sharesSpace(ctx, ws, to); err != nil || ok {
		return Connection{}, errors.Join(err, ErrConflict)
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO band_connections(from_ws, to_ws, requested_by, note, created_at) VALUES (?,?,?,?,?)`, ws, to, m.ID, note, nowMS())
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return Connection{}, ErrConflict
		}
		return Connection{}, err
	}
	id, _ := res.LastInsertId()
	s.notifyWorkspace(ctx, to, "connect", m.ID, map[string]int64{"connection_id": id})
	return s.Connection(ctx, m, id)
}

// Connection loads a request involving m's band.
func (s *Store) Connection(ctx context.Context, m Member, id int64) (Connection, error) {
	var c Connection
	err := s.DB.QueryRowContext(ctx, `SELECT c.id, c.from_ws, fw.name, c.to_ws, tw.name, coalesce(rm.display_name, ''), c.note, c.state, coalesce(dm.display_name, ''), c.created_at, coalesce(c.space_id, 0)
		FROM band_connections c JOIN workspaces fw ON fw.id = c.from_ws JOIN workspaces tw ON tw.id = c.to_ws
		LEFT JOIN members rm ON rm.id = c.requested_by LEFT JOIN members dm ON dm.id = c.decided_by
		WHERE c.id = ? AND (c.from_ws = ?2 OR c.to_ws = ?2)`, id, m.Workspace.ID).Scan(
		&c.ID, &c.From, &c.FromName, &c.To, &c.ToName, &c.By, &c.Note, &c.State, &c.DecidedBy, &c.CreatedAt, &c.Space)
	if err != nil {
		return c, ErrNotFound
	}
	c.Incoming = c.To == m.Workspace.ID
	return c, nil
}

// Connections lists the open requests to and from m's band.
func (s *Store) Connections(ctx context.Context, m Member) ([]Connection, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM band_connections WHERE state = 'pending' AND (from_ws = ?1 OR to_ws = ?1) ORDER BY id DESC`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	out := []Connection{}
	for _, id := range ids {
		if c, err := s.Connection(ctx, m, id); err == nil {
			out = append(out, c)
		}
	}
	return out, nil
}

// DecideConnection: a member of the asked band accepts (a space for both
// bands is made, with who accepted) or declines. The asking band may withdraw
// (decline its own request).
func (s *Store) DecideConnection(ctx context.Context, m Member, id int64, accept bool) (Connection, error) {
	c, err := s.Connection(ctx, m, id)
	if err != nil {
		return c, err
	}
	if c.State != "pending" {
		return c, ErrConflict
	}
	if accept && !c.Incoming {
		return c, ErrForbidden
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return c, err
	}
	defer tx.Rollback()
	state := "declined"
	var space any
	if accept {
		if bl, err := s.blocked(ctx, c.From, c.To); err != nil || bl {
			return c, errors.Join(err, ErrNotFound)
		}
		state = "accepted"
		// The asking band is in it as asked by its requester.
		var by Member
		tx.QueryRowContext(ctx, `SELECT id, display_name FROM members WHERE id = (SELECT requested_by FROM band_connections WHERE id = ?)`, id).Scan(&by.ID, &by.DisplayName)
		sp, err := s.createSpace(ctx, tx, m, c.FromName+" & "+c.ToName, c.From, by)
		if err != nil {
			return c, err
		}
		space = sp
	}
	res, err := tx.ExecContext(ctx, `UPDATE band_connections SET state = ?, decided_by = ?, decided_at = ?, space_id = ? WHERE id = ? AND state = 'pending'`, state, m.ID, nowMS(), space, id)
	if err != nil {
		return c, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return c, ErrConflict
	}
	if _, err := tx.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE connection_id = ? AND read_at IS NULL`, nowMS(), id); err != nil {
		return c, err
	}
	if err := tx.Commit(); err != nil {
		return c, err
	}
	if sp, ok := space.(int64); ok {
		s.notifyBands(ctx, sp, m, "space", map[string]int64{"space_id": sp})
	}
	return s.Connection(ctx, m, id)
}

// ---------- blocks ----------

// Blocked is a band m's band blocked.
type Blocked struct {
	Band int64  `json:"band"`
	Name string `json:"name"`
}

// Blocks lists the bands m's band blocked.
func (s *Store) Blocks(ctx context.Context, m Member) ([]Blocked, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT b.blocked_ws, w.name FROM band_blocks b JOIN workspaces w ON w.id = b.blocked_ws WHERE b.workspace_id = ? ORDER BY w.name`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Blocked{}
	for rows.Next() {
		var b Blocked
		if err := rows.Scan(&b.Band, &b.Name); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// knows: band other is one m's band has met (directory, request, space).
func (s *Store) knows(ctx context.Context, ws, other int64) (bool, error) {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_profiles WHERE workspace_id = ?2 AND listed = 1)
		OR EXISTS(SELECT 1 FROM band_connections WHERE (from_ws = ?1 AND to_ws = ?2) OR (from_ws = ?2 AND to_ws = ?1))
		OR EXISTS(SELECT 1 FROM space_bands x JOIN space_bands y ON y.space_id = x.space_id WHERE x.workspace_id = ?1 AND y.workspace_id = ?2)`, ws, other).Scan(&ok)
	return ok, err
}

// Block: m's band blocks band other. Pending requests either way are
// declined, and m's band leaves every space it shares with that band.
func (s *Store) Block(ctx context.Context, m Member, other int64) error {
	ws := m.Workspace.ID
	if other == ws {
		return ErrBadChoice
	}
	if ok, err := s.knows(ctx, ws, other); err != nil || !ok {
		return errors.Join(err, ErrNotFound)
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO band_blocks(workspace_id, blocked_ws, created_by, created_at) VALUES (?,?,?,?)`, ws, other, m.ID, nowMS()); err != nil {
		return err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE band_connections SET state = 'declined', decided_by = ?3, decided_at = ?4
		WHERE state = 'pending' AND ((from_ws = ?1 AND to_ws = ?2) OR (from_ws = ?2 AND to_ws = ?1))`, ws, other, m.ID, nowMS()); err != nil {
		return err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT x.space_id FROM space_bands x JOIN space_bands y ON y.space_id = x.space_id WHERE x.workspace_id = ? AND y.workspace_id = ?`, ws, other)
	if err != nil {
		return err
	}
	var spaces []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		spaces = append(spaces, v)
	}
	rows.Close()
	for _, sp := range spaces {
		if err := s.LeaveSpace(ctx, m, sp); err != nil {
			return err
		}
	}
	return nil
}

// Unblock lifts a block.
func (s *Store) Unblock(ctx context.Context, m Member, other int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM band_blocks WHERE workspace_id = ? AND blocked_ws = ?`, m.Workspace.ID, other)
	return err
}

// SpaceItemConv finds or starts the space conversation about a shared item
// ("Bespreken"). It is a separate audience from the band's own discussion of
// the same song or recording: the two are never merged.
func (s *Store) SpaceItemConv(ctx context.Context, m Member, space, item int64, title string) (Conv, error) {
	if _, err := s.SpaceItem(ctx, m, space, item); err != nil {
		return Conv{}, err
	}
	at := nowMS()
	if _, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO conversations(scope, space_id, kind, title, space_item_id, created_by, created_at, last_at)
		VALUES ('space', ?, 'topic', ?, ?, ?, ?, ?)`, space, title, item, m.ID, at, at); err != nil {
		return Conv{}, err
	}
	var id int64
	if err := s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE space_item_id = ?`, item).Scan(&id); err != nil {
		return Conv{}, err
	}
	return s.Conv(ctx, m, id)
}

// Answer is m's planner answer for a day part (” when none).
func (s *Store) Answer(ctx context.Context, m Member, day, part string) string {
	var a string
	s.DB.QueryRowContext(ctx, `SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = ?`, m.ID, day, part).Scan(&a)
	return a
}

// Answers counts the band's planner answers for a day part.
func (s *Store) Answers(ctx context.Context, ws int64, day, part string) map[string]int {
	out := map[string]int{}
	rows, err := s.DB.QueryContext(ctx, `SELECT a.answer, count(*) FROM availability a JOIN members mm ON mm.id = a.member_id
		WHERE a.workspace_id = ? AND a.day = ? AND a.part = ? AND mm.removed_at IS NULL GROUP BY a.answer`, ws, day, part)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		var n int
		rows.Scan(&k, &n)
		out[k] = n
	}
	return out
}

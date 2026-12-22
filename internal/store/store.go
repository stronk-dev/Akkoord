// Package store holds the SQL behind the HTTP API and the admin CLI.
package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

var (
	ErrNotFound = errors.New("not found")
	ErrStale    = errors.New("stale revision")
	// ErrNameRequired: a band invite (not a device link) needs a display name.
	ErrNameRequired = errors.New("name required")
	// ErrAge16: a new account needs the "Ik ben 16 of ouder" declaration
	// (U12, Onze afspraken).
	ErrAge16 = errors.New("16 or older required")
)

// Store wraps the database handle.
type Store struct {
	DB *sql.DB
	// Keep verified local copies when required by the app (SetMirrorOnly).
	mirrorOnly atomic.Bool
	// Now is the clock of the reclaim wait (nil: time.Now); tests skip ahead.
	Now func() time.Time
	// Noticed, when set, hears that a notice was recorded for a person
	// (acct), a member, or the lids of a band (ws); exactly one is non-zero.
	// The server's push dispatcher (server/push.go) listens; it re-reads the
	// notice list itself, so the hook carries no content.
	Noticed func(acct, member, ws int64)
	// BroadcastVisible rechecks the full player gate before delivering a
	// live notice. BroadcastChanged updates the account's open tabs.
	BroadcastVisible func(ctx context.Context, id, account int64) bool
	// ReplayVisible rechecks a "Terugkijken klaar" notice (livereplay.go):
	// the person may still watch the band's stream back and it is ready.
	ReplayVisible    func(ctx context.Context, id, account int64) bool
	BroadcastChanged func(account int64)
	// TierChanged, when set, hears that member's tier changed without a
	// request of theirs (an invaller's end date passed, invallerend.go).
	TierChanged func(member, ws int64)
	// Optional override for the global/cell boundary. Nil runs on this node.
	cross cellBoundary
}

func (s *Store) noticed(acct, member, ws int64) {
	if s.Noticed != nil {
		s.Noticed(acct, member, ws)
	}
}

// NewToken returns a random URL-safe token (128 bits) and its hash.
func NewToken() (token string, hash []byte) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashToken(token)
}

// HashToken is how tokens are stored and looked up.
func HashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func now() int64 { return time.Now().Unix() }

// ---------- workspaces & invites ----------

type Workspace struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug,omitempty"` // the band's URL name: /b/{slug}/…
}

// freeSlug finds a URL name for a new band.
func (s *Store) freeSlug(ctx context.Context, name string) string {
	base := invite.Slug(name)
	for i := 1; ; i++ {
		v := base
		if i > 1 {
			v = fmt.Sprintf("%s-%d", base, i)
		}
		var n int
		// A band that moved away keeps its slug for a while (moves.go).
		s.DB.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM workspaces WHERE slug = ?1) + (SELECT count(*) FROM band_tombstones WHERE slug = ?1 AND slug_until > unixepoch())`, v).Scan(&n)
		if n == 0 {
			return v
		}
	}
}

func (s *Store) CreateWorkspace(ctx context.Context, name string) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO workspaces(name, slug, plan) VALUES (?, ?, `+defaultPlanSQL+`)`, name, s.freeSlug(ctx, name))
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	// Every band starts with its channels (DESIGN §10).
	at := nowMS()
	for _, c := range DefaultChannels {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES (?, ?, 'channel', ?, ?, ?)`, c[1], id, c[0], at, at); err != nil {
			return 0, err
		}
	}
	return id, nil
}

func (s *Store) Workspaces(ctx context.Context) ([]Workspace, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, coalesce(slug, '') FROM workspaces ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Workspace
	for rows.Next() {
		var w Workspace
		if err := rows.Scan(&w.ID, &w.Name, &w.Slug); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// ---------- sessions & members ----------

type Member struct {
	ID          int64     `json:"id"`
	DisplayName string    `json:"name"`
	Workspace   Workspace `json:"workspace"`
	// Account is the person behind the member (docs/BANDS.md). Never sent:
	// other members must not learn which members are one person.
	Account int64 `json:"-"`
	// Profile (filled by Members and Profile, not by session lookups).
	Avatar int64 `json:"avatar,omitempty"` // avatar version (unix ms), 0 = none
	MemberRoles
	Joined int64 `json:"joined,omitempty"` // unix s; filled by Members (the band page marks new members)
	// Tier in this band (lid | invaller | aanhang | wacht), filled by session
	// lookups and Members; "" = not loaded (MemberTier looks it up).
	Tier string `json:"tier,omitempty"`
	// InvallerUntil: an invaller's last day (YYYY-MM-DD), afterwards
	// InvallerAfter (aanhang | oud-lid); invallerend.go. Filled by Members;
	// the server sends it to the band's lids and the invaller only.
	InvallerUntil string `json:"invaller_until,omitempty"`
	InvallerAfter string `json:"invaller_after,omitempty"`
	// Memoriam: two lids marked this member in memoriam (memoriam.go). Filled by Members.
	Memoriam bool `json:"memoriam,omitempty"`
	// Coach: the coach label on the invaller tier (coach.go, migration
	// coach): reads and comments, never votes, no money, no line-up. Filled
	// by session lookups and Members; true only with tier invaller (or wacht).
	Coach bool `json:"coach,omitempty"`
	// Seat: nobody signs in as this member yet (an imported band's person,
	// V06), until someone claims it with a seat claim (seatclaim.go).
	// Filled by Members. Says nothing about which members are one person.
	Seat bool `json:"seat,omitempty"`
}

// ErrNoBand: the session is valid but its account is not a member of the
// band the request names. Answered like a missing object (404).
var ErrNoBand = errors.New("not a member of this band")

// SessionMember resolves a session token to its account's member in the
// band it used last (or its first band).
func (s *Store) SessionMember(ctx context.Context, token string) (Member, error) {
	m, _, err := s.SessionMemberBand(ctx, token, "", "")
	return m, err
}

func (s *Store) SessionMemberRefresh(ctx context.Context, token, label string) (Member, bool, error) {
	return s.SessionMemberBand(ctx, token, label, "")
}

// SessionMemberBand resolves a session token to the account's member in band
// slug ("" = the band this session used last, else its first). It refreshes
// last_seen_at at most daily; refreshed tells the caller to re-issue the
// cookie (sliding expiry). ErrNotFound: no such session, or the account has
// no band at all. ErrNoBand: the account is not in band slug.
func (s *Store) SessionMemberBand(ctx context.Context, token, label, slug string) (Member, bool, error) {
	var m Member
	var lastSeen, seen int64
	var lastWS sql.NullInt64
	h := HashToken(token)
	err := s.DB.QueryRowContext(ctx, `SELECT account_id, last_ws, last_seen_at, coalesce(seen, 0) FROM sessions WHERE token_hash = ?`, h).
		Scan(&m.Account, &lastWS, &lastSeen, &seen)
	if errors.Is(err, sql.ErrNoRows) {
		return m, false, ErrNotFound
	}
	if err != nil {
		return m, false, err
	}
	var opened int64 // the member's band opened (drift.go), stamped at most daily
	const cols = `SELECT m.id, m.display_name, w.id, w.name, coalesce(w.slug, ''), m.tier, coalesce(m.opened_at, 0), m.coach FROM members m JOIN workspaces w ON w.id = m.workspace_id
		JOIN band_cells bc ON bc.workspace_id = w.id AND bc.cell_id = 'local'
		WHERE m.account_id = ? AND m.removed_at IS NULL`
	if slug != "" {
		err = s.DB.QueryRowContext(ctx, cols+` AND w.slug = ?`, m.Account, slug).Scan(&m.ID, &m.DisplayName, &m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug, &m.Tier, &opened, &m.Coach)
		if errors.Is(err, sql.ErrNoRows) {
			// Still say whether the session itself is alive.
			var any bool
			s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL)`, m.Account).Scan(&any)
			if !any {
				return s.bandless(ctx, m)
			}
			return m, false, ErrNoBand
		}
	} else {
		// A band that moved away is never the default (moves.go): its path answers 410.
		err = s.DB.QueryRowContext(ctx, cols+` AND NOT EXISTS (SELECT 1 FROM band_moves bm WHERE bm.workspace_id = w.id AND bm.role = 'source' AND bm.state = 'released')
			ORDER BY m.workspace_id = ? DESC, m.id LIMIT 1`, m.Account, lastWS.Int64).
			Scan(&m.ID, &m.DisplayName, &m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug, &m.Tier, &opened, &m.Coach)
		if errors.Is(err, sql.ErrNoRows) {
			return s.bandless(ctx, m)
		}
	}
	if err != nil {
		return m, false, err
	}
	// An invaller whose end date passed is not served with that tier, also
	// before the sweep gets to them (invallerend.go).
	if m.Tier == TierInvaller && s.invallerEnded(ctx, m.ID) {
		// A band moving away keeps its tiers until the move ends (moves.go).
		if _, _, err := s.expireInvaller(ctx, m.ID); err != nil && !IsFenced(err) {
			return m, false, err
		}
		if err := s.DB.QueryRowContext(ctx, `SELECT tier, coach FROM members WHERE id = ?`, m.ID).Scan(&m.Tier, &m.Coach); err != nil {
			return m, false, err
		}
	}
	s.touchOpened(ctx, m.ID, m.Workspace.ID, opened)
	if !lastWS.Valid || lastWS.Int64 != m.Workspace.ID {
		s.DB.ExecContext(ctx, `UPDATE sessions SET last_ws = ? WHERE token_hash = ?`, m.Workspace.ID, h)
	}
	if label != "" && now()-seen > 300 {
		s.DB.ExecContext(ctx, `UPDATE sessions SET seen=unixepoch(),device=? WHERE token_hash=?`, label, h)
	}
	if now()-lastSeen > 86400 {
		s.DB.ExecContext(ctx, `UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?`, now(), h)
		return m, true, nil
	}
	return m, false, nil
}

func (s *Store) DeleteSession(ctx context.Context, token string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, HashToken(token))
	return err
}

func (s *Store) RenameMember(ctx context.Context, memberID int64, name string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE members SET display_name = ? WHERE id = ?`, name, memberID)
	return err
}

func (s *Store) Members(ctx context.Context, workspaceID int64) ([]Member, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, coalesce(a.updated_at, 0), m.created_at, m.tier,
		CASE WHEN m.tier IN ('invaller', 'wacht') THEN coalesce(m.invaller_until, '') ELSE '' END, m.invaller_after,
		EXISTS(SELECT 1 FROM memoriam x WHERE x.member_id = m.id AND x.set_at IS NOT NULL), m.coach, m.account_id IS NULL FROM members m LEFT JOIN member_avatars a ON a.member_id = m.id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL ORDER BY m.id`, workspaceID)
	if err != nil {
		return nil, err
	}
	var out []Member
	for rows.Next() {
		var m Member
		m.MemberRoles = emptyRoles()
		if err := rows.Scan(&m.ID, &m.DisplayName, &m.Avatar, &m.Joined, &m.Tier, &m.InvallerUntil, &m.InvallerAfter, &m.Memoriam, &m.Coach, &m.Seat); err != nil {
			rows.Close()
			return nil, err
		}
		if m.InvallerUntil == "" {
			m.InvallerAfter = ""
		}
		out = append(out, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT r.member_id, r.role, r.usual FROM member_roles r JOIN members m ON m.id = r.member_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL ORDER BY r.role`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var role string
		var usual bool
		if err := rows.Scan(&id, &role, &usual); err != nil {
			return nil, err
		}
		for i := range out {
			if out[i].ID == id {
				out[i].addRole(role, usual)
			}
		}
	}
	return out, rows.Err()
}

// NameTaken reports whether a band invite's band already has an active member
// with this name (case-insensitive, trimmed). Device links never conflict.
func (s *Store) NameTaken(ctx context.Context, token, name string) (bool, error) {
	in, err := s.Invite(ctx, token)
	if err != nil || in.Device {
		return false, err
	}
	ms, err := s.Members(ctx, in.Workspace.ID)
	if err != nil {
		return false, err
	}
	for _, m := range ms {
		if strings.EqualFold(strings.TrimSpace(m.DisplayName), strings.TrimSpace(name)) {
			return true, nil
		}
	}
	return false, nil
}

// RemoveMember ends all sessions of a member and blocks future logins. Their
// name stays on revisions they wrote.
func (s *Store) RemoveMember(ctx context.Context, workspaceID, memberID int64) error {
	return s.removeMember(ctx, workspaceID, memberID, true)
}

// removeMember: signOut ends the account's sessions when it has no band
// left (a lid removing someone); leaving oneself keeps them (LeaveBand).
func (s *Store) removeMember(ctx context.Context, workspaceID, memberID int64, signOut bool) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := s.removeMemberTx(ctx, tx, workspaceID, memberID, signOut); err != nil {
		return err
	}
	return tx.Commit()
}

// removeMemberTx is removeMember inside the caller's transaction.
func (s *Store) removeMemberTx(ctx context.Context, tx *sql.Tx, workspaceID, memberID int64, signOut bool) error {
	var acct sql.NullInt64
	err := tx.QueryRowContext(ctx, `UPDATE members SET removed_at = ?, recovery_hash=NULL WHERE id = ? AND workspace_id = ? AND removed_at IS NULL RETURNING account_id`, now(), memberID, workspaceID).Scan(&acct)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err := detachOwnTx(ctx, tx, workspaceID, memberID); err != nil {
		return err
	}
	// Their own notes go to their own export, then leave the band.
	if _, err := s.leaveOwnNotesTx(ctx, tx, memberID); err != nil {
		return err
	}
	// The person keeps their other bands; with none left, their devices are
	// signed out, unless they left on their own (an empty home, ErrNoMembership).
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE ? AND account_id = ? AND NOT EXISTS (
		SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL)`, signOut, acct.Int64, acct.Int64); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM invites WHERE member_id = ? OR created_by = ?`, memberID, memberID); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM member_avatars WHERE member_id = ?`, memberID)
	return err
}

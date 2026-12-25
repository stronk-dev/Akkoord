package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
)

// A set's group link (M21, band leader 25 Dec 2026: "Groepslink zoals
// datum"; UX §4bb, DESIGN §6). A set's Delen hands the group chat a link
// that opens without sign-in on the set's order, keys, lengths and scat
// sheets, like the date's group link does for Kom je?. Unlike the date's it
// is a share_links row (kind 'setlist', rights 'public-scat'), so a lid can
// revoke it in Band → Leden → Links. One per set: the token is derived from
// the row's random ref with the server's link secret, so every member who
// shares the set hands out the same link until it is revoked; the next Delen
// makes a new one. The ref also seeds the scat (never shown to link holders).

// setLinkToken: the token of the set link with this ref ("l" + 24 characters).
func (s *Store) setLinkToken(ctx context.Context, ref string) string {
	return "l" + base64.RawURLEncoding.EncodeToString(s.MailMAC(ctx, "setlink:"+ref)[:18])
}

// SetLink: the group link token of a set of m's band, made on first use.
// Every member with full musical access may share a set (Full).
func (s *Store) SetLink(ctx context.Context, m Member, setID int64) (string, error) {
	if !Full(m.Tier) {
		return "", ErrNotFound
	}
	if _, err := s.Setlist(ctx, m.Workspace.ID, setID); err != nil {
		return "", err
	}
	var ref string
	err := s.DB.QueryRowContext(ctx, `SELECT ref FROM share_links WHERE workspace_id = ? AND kind = 'setlist' AND target_id = ?
		AND rights = 'public-scat' AND expires_at IS NULL ORDER BY created_at, ref LIMIT 1`, m.Workspace.ID, setID).Scan(&ref)
	if err == nil {
		return s.setLinkToken(ctx, ref), nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	ref = hex.EncodeToString(b[:])
	tok := s.setLinkToken(ctx, ref)
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO share_links(token_hash, workspace_id, kind, target_id, rights, created_by, ref)
		VALUES (?,?,'setlist',?,'public-scat',?,?)`, HashToken(tok), m.Workspace.ID, setID, m.ID, ref); err != nil {
		return "", err
	}
	return tok, nil
}

// SetLinkSession: whether a session token belongs to a member of band ws who
// may open its sets in the app (Full), and the band's slug. Reads only: the
// link's GET writes nothing.
func (s *Store) SetLinkSession(ctx context.Context, session string, ws int64) (string, bool) {
	if session == "" {
		return "", false
	}
	var tier, slug string
	if err := s.DB.QueryRowContext(ctx, `SELECT m.tier, coalesce(w.slug, '') FROM sessions x JOIN members m ON m.account_id = x.account_id
		JOIN workspaces w ON w.id = m.workspace_id
		WHERE x.token_hash = ? AND m.workspace_id = ? AND m.removed_at IS NULL`, HashToken(session), ws).Scan(&tier, &slug); err != nil {
		return "", false
	}
	return slug, Full(tier)
}

// SetLinkBand: the band's name and slug for the set link's page.
func (s *Store) SetLinkBand(ctx context.Context, ws int64) (name, slug string) {
	s.DB.QueryRowContext(ctx, `SELECT name, coalesce(slug, '') FROM workspaces WHERE id = ?`, ws).Scan(&name, &slug)
	return name, slug
}

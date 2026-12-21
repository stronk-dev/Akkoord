package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strconv"
	"strings"
)

type ReleaseLink struct {
	Kind string `json:"kind"`
	URL  string `json:"url"`
}

type ReleaseCredit struct {
	Card     int64  `json:"card"`
	Role     string `json:"role"`
	Name     string `json:"name,omitempty"`
	Selected bool   `json:"selected,omitempty"`
	Request  int64  `json:"request,omitempty"`
	Consent  bool   `json:"consent,omitempty"`
	Public   bool   `json:"public,omitempty"`
	Account  int64  `json:"-"`
	Member   int64  `json:"-"`
}

// CreditChoices only offers visible musician cards of people in the band.
// A personal release may name collaborators from the artist's own bands.
func (s *Store) CreditChoices(ctx context.Context, ws, acct int64) ([]ReleaseCredit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id,c.name,c.account_id,coalesce(min(m.id),0) FROM musician_cards c
 LEFT JOIN members m ON m.account_id=c.account_id AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')
 WHERE c.shown AND ((?1!=0 AND m.workspace_id=?1) OR (?1=0 AND (c.account_id=?2 OR EXISTS (
 SELECT 1 FROM members a WHERE a.account_id=?2 AND a.workspace_id=m.workspace_id AND a.removed_at IS NULL AND a.tier IN ('lid','invaller')))))
 GROUP BY c.id ORDER BY c.name,c.id`, ws, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ReleaseCredit
	for rows.Next() {
		var c ReleaseCredit
		if err := rows.Scan(&c.Card, &c.Name, &c.Account, &c.Member); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	eligible := out[:0]
	for _, c := range out {
		if s.CardChannelVisible(ctx, acct, c.Account) {
			eligible = append(eligible, c)
		}
	}
	return eligible, nil
}

// Metadata changes share a transaction with the release. Retain the answer
// only for the same card and role. A declined request stays declined.
func writeReleaseInfo(ctx context.Context, tx *sql.Tx, id int64, x Release, notify *[]int64) error {
	if x.Links != nil {
		if _, err := tx.ExecContext(ctx, `DELETE FROM release_links WHERE release_id=?`, id); err != nil {
			return err
		}
		for i, l := range x.Links {
			if _, err := tx.ExecContext(ctx, `INSERT INTO release_links(release_id,position,kind,url) VALUES(?,?,?,?)`, id, i, l.Kind, l.URL); err != nil {
				return err
			}
		}
	}
	if x.Credits == nil {
		return nil
	}
	wanted, err := json.Marshal(x.Credits)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM release_credits WHERE release_id=? AND NOT EXISTS (
   SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.card')=card_id AND json_extract(j.value,'$.role')=role)`, id, string(wanted)); err != nil {
		return err
	}
	for _, c := range x.Credits {
		res, err := tx.ExecContext(ctx, `INSERT INTO release_credits(release_id,card_id,role) VALUES(?,?,?) ON CONFLICT DO NOTHING`, id, c.Card, c.Role)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 || x.ReleaseAt != 0 {
			continue
		}
		if err := requestCredit(ctx, tx, id, c, notify); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ReleaseLinks(ctx context.Context, id int64) []ReleaseLink {
	rows, err := s.DB.QueryContext(ctx, `SELECT kind,url FROM release_links WHERE release_id=? ORDER BY position`, id)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []ReleaseLink
	for rows.Next() {
		var l ReleaseLink
		if rows.Scan(&l.Kind, &l.URL) == nil {
			out = append(out, l)
		}
	}
	return out
}

// Only expose the announcement when the listener can still read its channel.
func (s *Store) Announcement(ctx context.Context, acct, release int64) int64 {
	var id int64
	if s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE scope='kanaal' AND release_id=? ORDER BY id LIMIT 1`, release).Scan(&id) != nil || !s.PostShownTo(ctx, acct, id) {
		return 0
	}
	return id
}

// The signed-in page, public page and editor have different projections.
// Only the card owner ever receives the answer controls.
func (s *Store) Credits(ctx context.Context, id, acct int64, editor bool) []ReleaseCredit {
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id,c.name,c.account_id,r.role,r.id,r.consent_at IS NOT NULL,r.public_at IS NOT NULL
 FROM release_credits r JOIN musician_cards c ON c.id=r.card_id WHERE r.release_id=? AND c.shown ORDER BY r.id`, id)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []ReleaseCredit
	for rows.Next() {
		var c ReleaseCredit
		if rows.Scan(&c.Card, &c.Name, &c.Account, &c.Role, &c.Request, &c.Consent, &c.Public) != nil {
			continue
		}
		if !editor && acct != c.Account && (!c.Consent || acct == 0 && !c.Public) {
			continue
		}
		if acct != c.Account {
			c.Request = 0
			c.Public = false
			c.Consent = false
		}
		out = append(out, c)
	}
	rows.Close()
	visible := out[:0]
	for _, c := range out {
		if s.CardChannelVisible(ctx, acct, c.Account) {
			visible = append(visible, c)
		}
	}
	return visible
}

func (s *Store) AnswerCredit(ctx context.Context, acct, id, request int64, on, public bool) error {
	if public && !on {
		return ErrBadChoice
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var notice sql.NullInt64
		err := tx.QueryRowContext(ctx, `UPDATE release_credits SET consent_at=CASE WHEN ?1 THEN ?3 END,
   public_at=CASE WHEN ?2 THEN ?3 END,declined_at=CASE WHEN NOT ?1 THEN ?3 END
   WHERE release_id=?4 AND id=?5 AND card_id=(SELECT id FROM musician_cards WHERE account_id=?6 AND shown)
   RETURNING notice_id`, on, public, nowMS(), id, request, acct).Scan(&notice)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM scene_notices WHERE id=?`, notice)
		return err
	})
}

// The bell routes a pending credit to the same audience-checked release.
// Follow notices always have an owner reference. Credit notices never do.
func (s *Store) creditNotice(ctx context.Context, acct int64, n *Notice) bool {
	x, err := s.ReleaseByID(ctx, n.Release)
	if err != nil {
		return false
	}
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil || !s.ReleaseShownTo(ctx, acct, tiers[x.Band], x) {
		return false
	}
	for _, c := range s.Credits(ctx, x.ID, acct, false) {
		if c.Request == 0 || c.Consent {
			continue
		}
		n.Kind = "scene-credit"
		n.Subject = x.Title
		n.What = c.Role
		n.Credit = c.Request
		host := "bands/" + strconv.FormatInt(x.Band, 10)
		if x.Account != 0 {
			card, err := s.Card(ctx, x.Account)
			if err != nil || !card.On {
				return false
			}
			host = "muzikanten/" + strconv.FormatInt(card.ID, 10)
			n.Band = card.Name
		} else if band, err := s.Band(ctx, x.Band); err == nil {
			n.Band = band.Name
		}
		n.Page = strings.Join([]string{"/scene", host, "r", strconv.FormatInt(x.ID, 10)}, "/")
		return true
	}
	return false
}

func requestCredit(ctx context.Context, tx *sql.Tx, id int64, c ReleaseCredit, notify *[]int64) error {
	var notice int64
	err := tx.QueryRowContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,created_at,release_id,detail)
   VALUES(?,'release','credit',?,?,json_array(?)) RETURNING id`, c.Account, nowMS(), id, id).Scan(&notice)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE release_credits SET notice_id=? WHERE release_id=? AND card_id=?`, notice, id, c.Card); err != nil {
		return err
	}
	*notify = append(*notify, c.Account)
	return nil
}

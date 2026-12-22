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

const GuestCreditMax = 20

type ReleaseCredit struct {
	Card         int64  `json:"card,omitempty"`
	Member       int64  `json:"member,omitempty"`
	Name         string `json:"name,omitempty"`
	Role         string `json:"role"`
	Selected     bool   `json:"selected,omitempty"`
	Request      int64  `json:"request,omitempty"`
	Consent      bool   `json:"consent,omitempty"`
	Public       bool   `json:"public,omitempty"`
	Pending      bool   `json:"pending,omitempty"`
	Declined     bool   `json:"-"`
	Account      int64  `json:"-"`
	LineupMember int64  `json:"-"`
}

// CreditChoices offers a visible card when possible. A band can also
// ask members without one. A personal release never receives member ids.
func (s *Store) CreditChoices(ctx context.Context, ws, acct int64) ([]ReleaseCredit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT coalesce(c.id,0),coalesce(c.name,m.display_name),m.account_id,m.id
 FROM members m LEFT JOIN musician_cards c ON c.account_id=m.account_id AND c.shown
 WHERE m.workspace_id=?1 AND m.removed_at IS NULL AND m.tier IN ('lid','invaller') AND m.account_id IS NOT NULL
 UNION ALL
 SELECT c.id,c.name,c.account_id,0 FROM musician_cards c WHERE ?1=0 AND c.shown AND (c.account_id=?2 OR EXISTS (
 SELECT 1 FROM members a JOIN members m ON m.workspace_id=a.workspace_id WHERE a.account_id=?2 AND m.account_id=c.account_id
 AND a.removed_at IS NULL AND m.removed_at IS NULL AND a.tier IN ('lid','invaller') AND m.tier IN ('lid','invaller')))
 ORDER BY 2,1`, ws, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ReleaseCredit
	for rows.Next() {
		var c ReleaseCredit
		if err := rows.Scan(&c.Card, &c.Name, &c.Account, &c.LineupMember); err != nil {
			return nil, err
		}
		if c.Card == 0 {
			c.Member = c.LineupMember
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	eligible := out[:0]
	for _, c := range out {
		if c.Card == 0 || s.CardChannelVisible(ctx, acct, c.Account) {
			eligible = append(eligible, c)
		}
	}
	return eligible, nil
}

// Metadata changes share a transaction with the release. Retain the answer
// only for the same person and role. A declined request stays declined.
func writeReleaseInfo(ctx context.Context, tx *sql.Tx, id int64, x Release, notify *[]int64) error {
	if err := enableReleasePage(ctx, tx, x); err != nil {
		return err
	}
	if x.ReleaseAt != 0 {
		if _, err := tx.ExecContext(ctx, "UPDATE releases SET announce=? WHERE id=?", x.Announce, id); err != nil {
			return err
		}
	}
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
	// Save only identifiers for accounts. A guest is band-authored text.
	identities := make([]ReleaseCredit, len(x.Credits))
	for i, c := range x.Credits {
		if c.Card != 0 || c.Member != 0 {
			c.Name = ""
		}
		identities[i] = c
	}
	wanted, err := json.Marshal(identities)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM release_credits WHERE release_id=? AND NOT EXISTS (
   SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.card') IS card_id
   AND json_extract(j.value,'$.member') IS member_id AND json_extract(j.value,'$.name') IS name
   AND json_extract(j.value,'$.role')=role)`, id, string(wanted)); err != nil {
		return err
	}
	for _, c := range identities {
		if c.Member != 0 {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id=? AND workspace_id=? AND account_id=?
   AND removed_at IS NULL AND tier IN ('lid','invaller'))`, c.Member, x.Band, c.Account).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrNotFound
			}
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO release_credits(release_id,card_id,member_id,name,role) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING`, id, nullable(c.Card), nullable(c.Member), nullable(c.Name), c.Role)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 || x.ReleaseAt != 0 || c.Name != "" {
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

// Only the credited person receives the answer controls. Only the editor
// gets membership ids. A public page requires separate permission for
// identified people. A guest name is ordinary release text, never a link.
func (s *Store) Credits(ctx context.Context, id, acct int64, editor bool) []ReleaseCredit {
	rows, err := s.DB.QueryContext(ctx, `SELECT coalesce(c.id,0),coalesce(m.id,0),coalesce(c.name,m.display_name,r.name),
 coalesce(c.account_id,m.account_id,0),r.role,r.id,r.consent_at IS NOT NULL,r.public_at IS NOT NULL,r.declined_at IS NOT NULL
 FROM release_credits r LEFT JOIN musician_cards c ON c.id=r.card_id LEFT JOIN members m ON m.id=r.member_id
 WHERE r.release_id=? AND (r.name IS NOT NULL OR c.shown OR (m.id IS NOT NULL AND m.removed_at IS NULL))
 ORDER BY r.id`, id)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []ReleaseCredit
	for rows.Next() {
		var c ReleaseCredit
		var declined bool
		if rows.Scan(&c.Card, &c.Member, &c.Name, &c.Account, &c.Role, &c.Request, &c.Consent, &c.Public, &declined) != nil {
			continue
		}
		if c.Card == 0 && c.Member == 0 {
			c.Request = 0
		} else {
			if !editor && acct != c.Account && (!c.Consent || acct == 0 && !c.Public) {
				continue
			}
			c.Declined = declined
			c.Pending = editor && !c.Consent && !declined
			if acct != c.Account {
				c.Request = 0
				c.Public = false
				c.Consent = false
			}
			if !editor {
				c.Member = 0
			}
		}
		out = append(out, c)
	}
	rows.Close()
	visible := out[:0]
	for _, c := range out {
		if c.Card == 0 || s.CardChannelVisible(ctx, acct, c.Account) {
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
   WHERE release_id=?4 AND id=?5 AND (card_id=(SELECT id FROM musician_cards WHERE account_id=?6 AND shown)
   OR member_id IN (SELECT id FROM members WHERE account_id=?6 AND removed_at IS NULL))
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
	if _, err = tx.ExecContext(ctx, `UPDATE release_credits SET notice_id=? WHERE release_id=? AND card_id IS ? AND member_id IS ?`, notice, id, nullable(c.Card), nullable(c.Member)); err != nil {
		return err
	}
	*notify = append(*notify, c.Account)
	return nil
}

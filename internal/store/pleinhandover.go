package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// The moderator role follows a person. Only a visible participant can be
// offered the role. The current roster remains until that person accepts.
// ErrPleinOffer: no such hand-over, or not for this person.
var ErrPleinOffer = errors.New("plein: no hand-over for you")

// orphanState sets p.Orphan and p.OrphanWhy from what scanPleinen read.
func orphanState(p *Plein) {
	why := ""
	switch {
	case p.State != PleinOpen || p.Kind == "cafe":
	case len(p.Moderators) == 0:
		why = "vertrokken"
	}
	p.Orphan, p.OrphanWhy = why != "", why
}

func (s *Store) memberHat(ctx context.Context, id int64) string {
	var name, band string
	s.DB.QueryRowContext(ctx, "SELECT name,band FROM forum_people WHERE profile=?", id).Scan(&name, &band)
	if band != "" {
		return name + " · " + band
	}
	return name
}

// offerFlags: the pending hand-over, for those who may know of it.
func (s *Store) offerFlags(ctx context.Context, m Member, p *Plein) {
	if p.offerMember == 0 {
		return
	}
	p.OfferMine = p.offeredTo == m.Account
	if p.OfferMine || p.Moderator || p.Manager {
		p.OfferTo, p.OfferBy = s.memberHat(ctx, p.offerMember), p.offerBy
	}
}

// ---------- the sweep: prompts ----------

// SweepPleinOrphans marks pleinen that just lost their moderator and prompts
// admins (a 'plein' notice each, once per
// spell); it clears the mark of those that have one again. Returns who got a
// notice and the pleinen whose state changed (for live pings).
func (s *Store) SweepPleinOrphans(ctx context.Context) (told []int64, changed []Plein, err error) {
	ps, err := s.scanPleinen(ctx, `p.state IN ('open', 'gesloten')`)
	if err != nil {
		return nil, nil, err
	}
	for _, p := range ps {
		switch {
		case p.Orphan && p.orphanSince == 0:
			res, err := s.DB.ExecContext(ctx, `UPDATE pleinen SET orphan_since = ? WHERE id = ? AND orphan_since IS NULL`, nowMS(), p.ID)
			if err != nil {
				return told, changed, err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				continue // another sweep got there first
			}
			s.logPlein(ctx, s.DB, p.ID, 0, "Akkoord", "geen moderator", 0, "geen actieve moderator", "")
			for _, acct := range s.Admins(ctx) {
				s.addPleinNotice(ctx, acct, "admin", p.ID)
				told = append(told, acct)

			}
			changed = append(changed, p)
		case !p.Orphan && p.orphanSince != 0:
			if _, err := s.DB.ExecContext(ctx, `UPDATE pleinen SET orphan_since = NULL WHERE id = ?`, p.ID); err != nil {
				return told, changed, err
			}
			changed = append(changed, p)
		}
	}
	return told, changed, nil
}

// A profile is a public handle. Only the server resolves it to a bell.
func (s *Store) ForumAccount(ctx context.Context, profile int64) int64 {
	var acct int64
	s.DB.QueryRowContext(ctx, "SELECT person FROM forum_people WHERE profile=?", profile).Scan(&acct)
	return acct
}

func (s *Store) addPleinNotice(ctx context.Context, acct int64, what string, plein int64) {
	if acct == 0 {
		return
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,detail,created_at)
 VALUES (?,'plein',?,?,?)`, acct, what, strconv.FormatInt(plein, 10), nowMS()); err == nil {
		s.noticed(acct, 0, 0)
	}
}

// pleinNotice fills a 'plein' notice for m, or says it is no longer current:
// a prompt about a plein without a moderator lasts while it is, an offer
// while it is open, "assigned" while the person moderates it.
func (s *Store) pleinNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	what, id, _ := strings.Cut(n.What, ":")
	pid, _ := strconv.ParseInt(id, 10, 64)
	p, err := s.PleinByID(ctx, pid)
	if err != nil {
		return false
	}
	n.What, n.Plein, n.PleinTitle = what, p.ID, p.Title
	switch what {
	case "admin":
		n.State, n.Band = p.OrphanWhy, p.Owner
		return p.Orphan && s.IsAdmin(ctx, m.Account)
	case "offer":
		n.Subject = p.offerBy
		return p.offeredTo == m.Account && p.State == PleinOpen
	case "assigned":
		return p.State == PleinOpen && s.IsPleinModerator(ctx, m.Account, p.ID)
	case "report": // pleinreports.go: while an open report waits for this moderator
		n.Count = s.OpenPleinReports(ctx, p.ID, m.Account)
		return n.Count > 0 && s.IsPleinModerator(ctx, m.Account, p.ID)
	}
	return false
}

// ---------- handing over ----------

// PleinCandidates uses visible personal posts in any topic of this forum.
// An anonymous or band post cannot introduce a moderator.
func (s *Store) PleinCandidates(ctx context.Context, p Plein, viewer int64) ([]PleinPerson, error) {
	blocked := s.BlockedMembers(ctx, viewer)
	rows, err := s.DB.QueryContext(ctx, `SELECT f.profile,f.name,f.band FROM messages x
 JOIN conversations c ON c.id=x.conversation_id
 JOIN forum_people f ON f.person=x.author_account AND f.profile=coalesce(x.author_id,f.profile) AND (x.author_id IS NOT NULL OR f.profile<0)
 WHERE c.space_id=? AND x.deleted=0 AND x.hidden_at IS NULL AND x.mod_hidden=0 AND x.as_band=0
 AND f.person!=? AND NOT EXISTS(SELECT 1 FROM forum_moderators WHERE plein_id=? AND person=f.person)
 GROUP BY f.person ORDER BY max(x.id) DESC LIMIT 100`, p.space, viewer, p.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PleinPerson{}
	for rows.Next() {
		var x PleinPerson
		if err := rows.Scan(&x.ID, &x.Name, &x.Band); err != nil {
			return nil, err
		}
		if !blocked[x.ID] {
			out = append(out, x)
		}
	}
	return out, rows.Err()
}

// OfferPlein offers plein p to member to (one of PleinCandidates), or
// withdraws the pending offer (to 0). by is "Naam · Band" of who offers.
func (s *Store) OfferPlein(ctx context.Context, a Actor, p Plein, to int64, by string) error {
	if p.Kind == "cafe" {
		return ErrPlein
	}
	if to == 0 {
		if p.offerMember == 0 {
			return nil
		}
		_, err := s.DB.ExecContext(ctx, `UPDATE pleinen SET offered_to=NULL,offer_profile=NULL,offer_member = NULL, offer_by = '', offer_at = NULL WHERE id = ?`, p.ID)
		if err == nil {
			err = s.logPlein(ctx, s.DB, p.ID, a.Account, a.Name, "overdracht ingetrokken", 0, "", "")
		}
		return err
	}
	cs, err := s.PleinCandidates(ctx, p, a.Account)
	if err != nil {
		return err
	}
	var hat string
	for _, c := range cs {
		if c.ID == to {
			hat = c.Name
			if c.Band != "" {
				hat += " · " + c.Band
			}
		}
	}
	if hat == "" || p.State != PleinOpen {
		return ErrPlein
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET offered_to=(SELECT person FROM forum_people WHERE profile=?),offer_profile=?,offer_member=NULL, offer_by = ?, offer_at = ? WHERE id = ?`, to, to, by, nowMS(), p.ID); err != nil {
			return err
		}
		return s.logPlein(ctx, tx, p.ID, a.Account, a.Name, "overdracht aangeboden", 0, hat, "")
	})
	if err == nil {
		s.addPleinNotice(ctx, s.ForumAccount(ctx, to), "offer", p.ID)
	}
	return err
}

// AnswerPleinOffer: only the intended person may accept or decline.
func (s *Store) AnswerPleinOffer(ctx context.Context, m Member, id int64, accept bool) (Plein, error) {
	p, err := s.PleinByID(ctx, id)
	if err != nil {
		return p, err
	}
	if p.offerMember == 0 || p.offeredTo != m.Account {
		return p, ErrPleinOffer
	}
	who := PairLabel(m)
	if !accept {
		err = s.tx(ctx, func(tx *sql.Tx) error {
			if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET offered_to=NULL,offer_profile=NULL,offer_member = NULL, offer_by = '', offer_at = NULL WHERE id = ? AND offered_to=? AND offer_profile=?`, id, m.Account, p.offerMember); err != nil {
				return err
			}
			return s.logPlein(ctx, tx, id, m.Account, who, "overdracht afgeslagen", 0, "", "")
		})
		if err != nil {
			return p, err
		}
		return s.PleinByID(ctx, id)
	}
	tier, err := s.MemberTier(ctx, m)
	if err != nil || !s.PleinReader(ctx, m, tier) || p.State != PleinOpen {
		return p, ErrPlein
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var valid bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pleinen WHERE id=? AND offered_to=? AND offer_profile=? AND state='open')`, id, m.Account, p.offerMember).Scan(&valid); err != nil || !valid {
			return ErrPleinOffer
		}
		return s.ownPlein(ctx, tx, id, p.offerMember, m.Account, who, "overgenomen", "moderator: "+m.DisplayName)
	})
	if err != nil {
		return p, err
	}
	return s.PleinByID(ctx, id)
}

// AssignPlein replaces the roster with the person the admin chose.
func (s *Store) AssignPlein(ctx context.Context, a Actor, id, mod int64) (Plein, []int64, error) {
	p, err := s.PleinByID(ctx, id)
	if err != nil {
		return p, nil, err
	}
	if p.Kind == "cafe" || p.State != PleinOpen || mod == 0 {
		return p, nil, ErrPlein
	}
	who := s.memberHat(ctx, mod)
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.ownPlein(ctx, tx, id, mod, a.Account, a.Name, "toegewezen", who); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "plein-assign", p.Title, who)
	})
	if err != nil {
		return p, nil, err
	}
	var told []int64
	if acct := s.ForumAccount(ctx, mod); acct != 0 {
		s.addPleinNotice(ctx, acct, "assigned", id)
		told = append(told, acct)
	}
	out, err := s.PleinByID(ctx, id)
	return out, told, err
}

// ownPlein clears the pending offer and orphan mark in the same transaction.
func (s *Store) ownPlein(ctx context.Context, tx *sql.Tx, id, mod, acct int64, name, action, detail string) error {
	if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET owner_ws = NULL, offered_to=NULL,offer_profile=NULL,offer_member = NULL, offer_by = '', offer_at = NULL, orphan_since = NULL WHERE id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM forum_moderators WHERE plein_id = ?`, id); err != nil {
		return err
	}
	if _, err := addModerator(ctx, tx, id, mod); err != nil {
		return err
	}
	return s.logPlein(ctx, tx, id, acct, name, action, 0, detail, "")
}

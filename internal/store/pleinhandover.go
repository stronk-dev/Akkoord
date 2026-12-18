package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// A plein without a moderator, and handing it over (DESIGN §10.4 "Without a
// moderator", U19). An open plein is without a moderator while:
//
//   - its owner band is gone (weg), resting (rust) or paused or read-only
//     for its plan (pauze); or
//   - none of its moderators is still a lid or invaller of that band
//     (vertrokken: an Overdracht, removal, another tier, a deleted account).
//
// The state is derived on every read (orphanState), so everyone who sees the
// plein sees it at once: "Geen moderator", and slow mode of at least
// OrphanSlow until a moderator is named. SweepPleinOrphans prompts once per
// spell: the owner band's lids (choose a moderator, or hand it over) and the
// server admins (assign another band, or close it). Ways out:
//
//   - the owner band's lids name a moderator (SetPleinModerators);
//   - a moderator or a lid of the owner band, also while the band rests,
//     offers the plein to someone of another band who wrote in it
//     (OfferPlein); when they accept, their band owns it and they moderate;
//   - an admin assigns another band (AssignPlein) or closes the plein;
//   - the band wakes (its moderators count again).

// OrphanSlow: the slow mode of a plein without a moderator (seconds), unless
// its own is slower.
const OrphanSlow = 600

// ErrPleinOffer: no such hand-over, or not for this person.
var ErrPleinOffer = errors.New("plein: no hand-over for you")

// orphanState sets p.Orphan and p.OrphanWhy from what scanPleinen read.
func orphanState(p *Plein) {
	why := ""
	switch {
	case p.State != PleinOpen:
	case p.OwnerID == 0:
		why = "weg"
	case p.ownerState == BandReadonly && p.ownerReason == "rustend":
		why = "rust"
	case p.ownerState == BandReadonly:
		why = "pauze"
	case len(p.Moderators) == 0:
		why = "vertrokken"
	}
	p.Orphan, p.OrphanWhy = why != "", why
	if p.Orphan {
		p.OrphanSlow = OrphanSlow
	}
}

// SlowNow: the slow mode that applies now (seconds between two posts).
func (p Plein) SlowNow() int {
	if p.Orphan && p.Slow < OrphanSlow {
		return OrphanSlow
	}
	return p.Slow
}

// memberHat: "Naam · Band" of a member.
func (s *Store) memberHat(ctx context.Context, id int64) string {
	var name, band string
	s.DB.QueryRowContext(ctx, `SELECT mm.display_name, w.name FROM members mm JOIN workspaces w ON w.id = mm.workspace_id WHERE mm.id = ?`, id).Scan(&name, &band)
	return name + " · " + band
}

// offerFlags: the pending hand-over, for those who may know of it.
func (s *Store) offerFlags(ctx context.Context, m Member, p *Plein) {
	if p.offerMember == 0 {
		return
	}
	p.OfferMine = p.offerMember == m.ID
	if p.OfferMine || p.Moderator || p.Manager {
		p.OfferTo, p.OfferBy = s.memberHat(ctx, p.offerMember), p.offerBy
	}
}

// ---------- the sweep: prompts ----------

// SweepPleinOrphans marks pleinen that just lost their moderator and prompts
// the owner band's lids and the admins (a 'plein' notice each, once per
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
			s.logPlein(ctx, s.DB, p.ID, 0, "Akkoord", "geen moderator", 0, orphanText(p), "")
			if p.OwnerID != 0 {
				for _, id := range s.lidsOf(ctx, p.OwnerID) {
					s.addPleinNotice(ctx, id, "orphan", p.ID)
					told = append(told, id)
				}
			}
			for _, acct := range s.Admins(ctx) {
				if id := s.adminMember(ctx, acct); id != 0 {
					s.addPleinNotice(ctx, id, "admin", p.ID)
					told = append(told, id)
				}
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

// orphanText: why a plein is without a moderator, in Dutch (the log).
func orphanText(p Plein) string {
	switch p.OrphanWhy {
	case "weg":
		return "de band die het beheerde bestaat niet meer"
	case "rust":
		return p.Owner + " rust"
	case "pauze":
		return p.Owner + " is alleen-lezen"
	}
	return "de moderatoren zijn niet meer in " + p.Owner
}

// lidsOf: the active lids of band ws.
func (s *Store) lidsOf(ctx context.Context, ws int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY id`, ws)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out = append(out, id)
		}
	}
	return out
}

// adminMember: the member through which an admin account gets a notice
// (its oldest active membership; the bell is per band).
func (s *Store) adminMember(ctx context.Context, acct int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT id FROM members WHERE account_id = ? AND removed_at IS NULL AND tier != 'wacht' ORDER BY id LIMIT 1`, acct).Scan(&id)
	return id
}

// addPleinNotice: a 'plein' notice; what is "<orphan|admin|offer|assigned>:<plein id>".
func (s *Store) addPleinNotice(ctx context.Context, member int64, what string, plein int64) {
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, what, created_at) VALUES (?, 'plein', ?, ?)`,
		member, what+":"+strconv.FormatInt(plein, 10), nowMS()); err == nil {
		s.noticed(0, member, 0)
	}
}

// pleinNotice fills a 'plein' notice for m, or says it is no longer current:
// a prompt about a plein without a moderator lasts while it is, an offer
// while it is open, "assigned" while m's band owns the plein.
func (s *Store) pleinNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	what, id, _ := strings.Cut(n.What, ":")
	pid, _ := strconv.ParseInt(id, 10, 64)
	p, err := s.PleinByID(ctx, pid)
	if err != nil {
		return false
	}
	n.What, n.Plein, n.PleinTitle = what, p.ID, p.Title
	switch what {
	case "orphan":
		n.State = p.OrphanWhy
		return p.Orphan && tier == TierLid && m.Workspace.ID == p.OwnerID
	case "admin":
		n.State, n.Band = p.OrphanWhy, p.Owner
		return p.Orphan && s.IsAdmin(ctx, m.Account)
	case "offer":
		n.Subject = p.offerBy
		return p.offerMember == m.ID && p.State == PleinOpen
	case "assigned":
		return m.Workspace.ID == p.OwnerID && p.State == PleinOpen
	}
	return false
}

// ---------- handing over ----------

// PleinCandidates: who the plein can be handed to: people who wrote in it
// (as themselves, a message still shown), lid or invaller of another band
// that is not read-only, newest first. Only what the plein already shows:
// "Naam · Band".
func (s *Store) PleinCandidates(ctx context.Context, p Plein, viewer int64) ([]PleinPerson, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT mm.id, mm.display_name, w.name FROM messages x JOIN members mm ON mm.id = x.author_id
		JOIN workspaces w ON w.id = mm.workspace_id
		WHERE x.conversation_id = ? AND x.deleted = 0 AND x.hidden_at IS NULL AND x.as_band = 0
		AND mm.removed_at IS NULL AND mm.tier IN ('lid', 'invaller') AND mm.workspace_id != ? AND w.status != 'readonly'
		AND coalesce(mm.account_id, 0) != ?
		GROUP BY mm.id ORDER BY max(x.id) DESC LIMIT 12`, p.Conv, p.OwnerID, viewer)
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
		out = append(out, x)
	}
	return out, rows.Err()
}

// OfferPlein offers plein p to member to (one of PleinCandidates), or
// withdraws the pending offer (to 0). by is "Naam · Band" of who offers.
func (s *Store) OfferPlein(ctx context.Context, a Actor, p Plein, to int64, by string) error {
	if to == 0 {
		if p.offerMember == 0 {
			return nil
		}
		_, err := s.DB.ExecContext(ctx, `UPDATE pleinen SET offer_member = NULL, offer_by = '', offer_at = NULL WHERE id = ?`, p.ID)
		if err == nil {
			err = s.logPlein(ctx, s.DB, p.ID, a.Account, a.Name, "overdracht ingetrokken", 0, "", "")
		}
		return err
	}
	cs, err := s.PleinCandidates(ctx, p, 0)
	if err != nil {
		return err
	}
	var hat string
	for _, c := range cs {
		if c.ID == to {
			hat = c.Name + " · " + c.Band
		}
	}
	if hat == "" || p.State != PleinOpen {
		return ErrPlein
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET offer_member = ?, offer_by = ?, offer_at = ? WHERE id = ?`, to, by, nowMS(), p.ID); err != nil {
			return err
		}
		return s.logPlein(ctx, tx, p.ID, a.Account, a.Name, "overdracht aangeboden", 0, hat, "")
	})
	if err == nil {
		s.addPleinNotice(ctx, to, "offer", p.ID)
	}
	return err
}

// AnswerPleinOffer: the member it was offered to accepts (their band owns the
// plein, they moderate it) or declines.
func (s *Store) AnswerPleinOffer(ctx context.Context, m Member, id int64, accept bool) (Plein, error) {
	p, err := s.PleinByID(ctx, id)
	if err != nil {
		return p, err
	}
	if p.offerMember == 0 || p.offerMember != m.ID {
		return p, ErrPleinOffer
	}
	who := m.DisplayName + " · " + m.Workspace.Name
	if !accept {
		err = s.tx(ctx, func(tx *sql.Tx) error {
			if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET offer_member = NULL, offer_by = '', offer_at = NULL WHERE id = ?`, id); err != nil {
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
	if err != nil || !Full(tier) || BandStatusClosed(s.BandStatusOf(ctx, m.Workspace.ID)) || p.State != PleinOpen {
		return p, ErrPlein
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		return s.ownPlein(ctx, tx, id, m.Workspace.ID, m.ID, m.Account, who, "overgenomen door "+m.Workspace.Name, "moderator: "+m.DisplayName)
	})
	if err != nil {
		return p, err
	}
	return s.PleinByID(ctx, id)
}

// AssignPlein: an admin gives the plein to band ws; its longest-standing lid
// moderates it. The band's lids get a notice. Returns who got one.
func (s *Store) AssignPlein(ctx context.Context, a Actor, id, ws int64) (Plein, []int64, error) {
	p, err := s.PleinByID(ctx, id)
	if err != nil {
		return p, nil, err
	}
	if p.State != PleinOpen || BandStatusClosed(s.BandStatusOf(ctx, ws)) {
		return p, nil, ErrPlein
	}
	band, err := s.bandName(ctx, s.DB, ws)
	if err != nil {
		return p, nil, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		mod, err := firstLid(ctx, tx, ws)
		if err != nil {
			return ErrPlein
		}
		var name string
		tx.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id = ?`, mod).Scan(&name)
		if err := s.ownPlein(ctx, tx, id, ws, mod, a.Account, a.Name, "toegewezen aan "+band, "moderator: "+name); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "plein-assign", p.Title, band)
	})
	if err != nil {
		return p, nil, err
	}
	lids := s.lidsOf(ctx, ws)
	for _, l := range lids {
		s.addPleinNotice(ctx, l, "assigned", id)
	}
	out, err := s.PleinByID(ctx, id)
	return out, lids, err
}

// ownPlein: band ws owns plein id from now on, with member mod as its one
// moderator; a pending offer and the orphan mark go.
func (s *Store) ownPlein(ctx context.Context, tx *sql.Tx, id, ws, mod, acct int64, name, action, detail string) error {
	if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET owner_ws = ?, offer_member = NULL, offer_by = '', offer_at = NULL, orphan_since = NULL WHERE id = ?`, ws, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM plein_moderators WHERE plein_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO plein_moderators(plein_id, member_id) VALUES (?, ?)`, id, mod); err != nil {
		return err
	}
	return s.logPlein(ctx, tx, id, acct, name, action, 0, detail, "")
}

// OwnedPleinen: the open pleinen band ws runs (Rusten warns about them).
func (s *Store) OwnedPleinen(ctx context.Context, ws int64) ([]Plein, error) {
	return s.scanPleinen(ctx, `p.owner_ws = ? AND p.state = 'open'`, ws)
}

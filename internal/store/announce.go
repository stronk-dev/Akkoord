package store

import (
	"context"
	"errors"
)

// A Mededeling for the band (DESIGN §10.8, band leader's decision 20 Dec
// 2026, like @all in a chat app): any lid or invaller marks a message in a
// band channel as an announcement. Everyone who reads that channel gets a
// notice (kind mededeling), also who muted the channel or the band's talk;
// push and e-mail follow each person's own choice of kinds ("Mededelingen
// van je band"), with the band, a short line and the path, never the text.
// The brake: at most one per member per AnnounceGap, a deleted one counted.
//
// Muting: per channel (conversation_reads.muted) and per band
// (members.talk_muted, "Bandgesprekken stil"). Stil stops the ordinary
// notices (take comments, shares) and keeps the channel out of the Overleg
// rail dot and Vandaag, but an @mention of you or a reply to you still
// comes through, as in a chat app; "Ook vermeldingen stil" (quiet) stops
// those too. Announcements always come through.

// AnnounceGap is the brake: one announcement per member per 24 hours.
const AnnounceGap = 24 * 60 * 60 * 1000 // ms

// ErrAnnounceBrake: the member announced less than AnnounceGap ago.
var ErrAnnounceBrake = errors.New("one announcement per day")

// CanAnnounce: may m mark a message in c as an announcement? A band's own
// channel (not a space, a plein, a Gesprek or a channel post), open, for
// lids and invallers.
func CanAnnounce(c Conv, m Member) bool {
	if m.Tier != TierLid && m.Tier != TierInvaller {
		return false
	}
	if c.Kind != KindChannel || c.Space != 0 || c.Archived != 0 || c.ws == 0 {
		return false
	}
	switch c.Scope {
	case ScopeBand, ScopeInternal, ScopeAanhang, ScopePrivate:
		return true
	}
	return false
}

// NextAnnounce: when m may announce again (unix ms); 0 means now.
func (s *Store) NextAnnounce(ctx context.Context, m Member) int64 {
	var last int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(max(created_at), 0) FROM messages WHERE author_id = ? AND announce = 1`, m.ID).Scan(&last)
	if last == 0 {
		return 0
	}
	if next := last + AnnounceGap; next > nowMS() {
		return next
	}
	return 0
}

// notifyAnnounce: an announcement reaches everyone who reads the channel
// (people) but its writer, whatever they muted.
func (s *Store) notifyAnnounce(ctx context.Context, m Member, c Conv, msg Message, people []Person) []int64 {
	refs := map[string]int64{"conversation_id": c.ID, "message_id": msg.ID}
	var out []int64
	for _, p := range people {
		if p.ID == m.ID {
			continue
		}
		s.addNotice(ctx, p.ID, "mededeling", m.ID, refs)
		out = append(out, p.ID)
	}
	return out
}

// talkMuted: does member's mute of conversation conv, or of their band's
// talk, stop a notice of this kind? A mention or a reply passes Stil and
// stops only at quiet.
func (s *Store) talkMuted(ctx context.Context, member, conv int64, kind string) bool {
	col, band := "muted", "talk_muted"
	if kind == "mention" || kind == "reply" {
		col, band = "quiet", "talk_quiet"
	}
	var muted bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversation_reads WHERE conversation_id = ?1 AND member_id = ?2 AND muted = 1 AND `+col+` = 1)
		OR EXISTS(SELECT 1 FROM members WHERE id = ?2 AND talk_muted = 1 AND `+band+` = 1)`, conv, member).Scan(&muted); err != nil {
		return true
	}
	return muted
}

// SetConvMuted mutes (or unmutes) a band conversation for m: no ordinary
// notices from it, out of the rail dot and Vandaag. Not a Gesprek or a
// plein (those are the person's; 400 at the handler).
// quiet ("Ook vermeldingen stil") also stops mentions and replies; it
// only holds while muted.
func (s *Store) SetConvMuted(ctx context.Context, m Member, id int64, muted, quiet bool) error {
	c, err := s.Conv(ctx, m, id)
	if err != nil {
		return err
	}
	if personScope(c.Scope) || c.Scope == ScopeKanaal {
		return ErrForbidden
	}
	// A first row starts from where unread starts for m (their joining), so
	// muting changes nothing about what is read.
	_, err = s.DB.ExecContext(ctx, `INSERT INTO conversation_reads(member_id, conversation_id, seen_at, muted, quiet)
		VALUES (?1, ?2, (SELECT created_at * 1000 FROM members WHERE id = ?1), ?3, ?4)
		ON CONFLICT(member_id, conversation_id) DO UPDATE SET muted = excluded.muted, quiet = excluded.quiet`, m.ID, id, muted, muted && quiet)
	return err
}

// TalkMuted: did m mute the talk of their band, and also its mentions (quiet)?
func (s *Store) TalkMuted(ctx context.Context, m Member) (muted, quiet bool, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT talk_muted, talk_quiet FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, m.ID, m.Workspace.ID).Scan(&muted, &quiet)
	return muted, quiet, err
}

// SetTalkMuted mutes (or unmutes) the talk of m's band for m; quiet also
// stops mentions and replies, and only holds while muted.
func (s *Store) SetTalkMuted(ctx context.Context, m Member, muted, quiet bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE members SET talk_muted = ?, talk_quiet = ? WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, muted, muted && quiet, m.ID, m.Workspace.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

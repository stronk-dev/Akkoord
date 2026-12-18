package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
)

// A band's channel (DESIGN §7.0.5, docs/SOCIAL.md §6): a lid writes short
// posts for the band; any signed-in account the post's audience admits
// replies at once. A post is a conversation of kind post in scope kanaal
// (migration 0114), owned by the band; its first message is the post and
// every reply is a message under it. So reading, replying, editing and
// deleting one's own reply, person blocks and Melden (kind message) are the
// conversation model's. Who sees a post is the release rule
// (ReleaseVisible); who may reply is the post's replies mode. The band's
// lids hide a reply (Verborgen door de band) and switch replies on, to the
// aanhang, or off; each step lands in the channel log.

const (
	RepliesOn      = "on"      // anyone who sees the post
	RepliesAanhang = "aanhang" // the band and its aanhang
	RepliesOff     = "off"     // only the band's own players

	PostMax  = 2000 // runes in a post
	ReplyMax = 500  // runes in a reply
)

// ChannelPostIn is a new post.
type ChannelPostIn struct {
	Body, Audience, Replies string
	Release                 int64
	AsBand                  bool
}

// postVisible: may m read post c (the audience rule of scope kanaal)? The
// release rule decides on m's account's tier in the band; a post that
// announces a release shows only while that release is live, and never
// further than the release reaches.
func (s *Store) postVisible(ctx context.Context, c *Conv, m Member) bool {
	acct := m.Account
	if acct == 0 {
		s.DB.QueryRowContext(ctx, `SELECT coalesce(account_id, 0) FROM members WHERE id = ?`, m.ID).Scan(&acct)
	}
	if acct == 0 {
		return false
	}
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return false
	}
	tier := tiers[c.ws]
	aud := c.PostAudience
	if c.Release != 0 {
		var live bool
		var relAud string
		err := s.DB.QueryRowContext(ctx, `SELECT x.state = 'live' AND x.mod_hidden = 0 AND NOT EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind = 'release' AND h.target_id = x.id),
			x.audience FROM releases x WHERE x.id = ?`, c.Release).Scan(&live, &relAud)
		if err != nil || !live && !Full(tier) {
			return false
		}
		if relAud == AudAanhang {
			aud = AudAanhang
		}
	}
	blocked := !Full(tier) && s.ReleaseBlocked(ctx, c.ws, acct)
	return ReleaseVisible(tier, blocked, aud)
}

// PostShownTo: may account acct read post conv now (postVisible, for
// telling followers)? A missing post is false.
func (s *Store) PostShownTo(ctx context.Context, acct, conv int64) bool {
	var c Conv
	var aud string
	var rel int64
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce(workspace_id, 0), coalesce(post_audience, ''), coalesce(release_id, 0) FROM conversations WHERE id = ? AND scope = 'kanaal'`,
		conv).Scan(&c.ws, &aud, &rel); err != nil || c.ws == 0 {
		return false
	}
	c.PostAudience, c.Release = aud, rel
	return s.postVisible(ctx, &c, Member{Account: acct})
}

// MayReply: may m's account answer post c (which m can read)? The band's
// players always; otherwise the post's replies mode.
func (s *Store) MayReply(ctx context.Context, c Conv, acct int64) bool {
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return false
	}
	tier := tiers[c.ws]
	switch {
	case Full(tier):
		return true
	case c.Replies == RepliesOn:
		return true
	case c.Replies == RepliesAanhang:
		return tier == TierAanhang
	}
	return false
}

// CreateChannelPost writes a post on m's band's channel. Body, audience and
// replies are checked by the caller; a release must be the band's.
func (s *Store) CreateChannelPost(ctx context.Context, m Member, p ChannelPostIn) (int64, error) {
	if p.Audience != AudAanhang && p.Audience != AudScene {
		return 0, ErrBadChoice
	}
	if !ValidReplies(p.Replies) {
		return 0, ErrBadChoice
	}
	var conv int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if p.Release != 0 {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM releases WHERE id = ? AND workspace_id = ? AND state = 'live')`, p.Release, m.Workspace.ID).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrNotFound
			}
		}
		at := nowMS()
		res, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, kind, title, created_by, created_at, last_at, post_audience, replies, release_id)
			VALUES ('kanaal', ?, 'post', 'Kanaal', ?, ?, ?, ?, ?, ?)`, m.Workspace.ID, m.ID, at, at, p.Audience, p.Replies, nullable(p.Release))
		if err != nil {
			return err
		}
		conv, _ = res.LastInsertId()
		// The post keeps its band context; the author's name is kept for
		// when the member row is gone (route C, messages.author_label).
		if _, err := tx.ExecContext(ctx, `INSERT INTO messages(conversation_id, workspace_id, author_id, author_label, body, created_at, updated_at, as_band)
			VALUES (?,?,?,?,?,?,?,?)`, conv, m.Workspace.ID, m.ID, m.DisplayName, p.Body, at, at, p.AsBand); err != nil {
			return err
		}
		if p.Release != 0 {
			_, err = tx.ExecContext(ctx, `UPDATE releases SET post_id = ? WHERE id = ? AND post_id IS NULL`, conv, p.Release)
		}
		return err
	})
	return conv, err
}

// PostRoot is the post's own message (the first one, without a parent).
func (s *Store) PostRoot(ctx context.Context, conv int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(min(id), 0) FROM messages WHERE conversation_id = ? AND parent_id IS NULL`, conv).Scan(&id)
	return id
}

// bandPost: conversation conv when it is a post of band ws.
func (s *Store) bandPost(ctx context.Context, q queryer, ws, conv int64) error {
	var ok bool
	if err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE id = ? AND workspace_id = ? AND scope = 'kanaal')`, conv, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// PostWorkspace is the band whose channel post conv is on (0: not a post).
func (s *Store) PostWorkspace(ctx context.Context, conv int64) int64 {
	var ws int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(workspace_id, 0) FROM conversations WHERE id = ? AND scope = 'kanaal'`, conv).Scan(&ws)
	return ws
}

// BandPostIDs lists the posts of band ws, newest first, before post id
// before (0: from the newest), at most limit. The caller reads each through
// Conv, which applies the audience rule.
func (s *Store) BandPostIDs(ctx context.Context, ws, before int64, limit int) ([]int64, error) {
	q := `SELECT id FROM conversations WHERE scope = 'kanaal' AND workspace_id = ?`
	args := []any{ws}
	if before > 0 {
		q += ` AND id < ?`
		args = append(args, before)
	}
	rows, err := s.DB.QueryContext(ctx, q+` ORDER BY id DESC LIMIT ?`, append(args, limit)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// EditPost changes the text of a post of band ws.
func (s *Store) EditPost(ctx context.Context, ws, conv int64, body string) error {
	if err := s.bandPost(ctx, s.DB, ws, conv); err != nil {
		return err
	}
	at := nowMS()
	_, err := s.DB.ExecContext(ctx, `UPDATE messages SET body = ?, edited_at = ?, updated_at = ? WHERE id = ?`, body, at, at, s.PostRoot(ctx, conv))
	return err
}

// SetPostReplies switches who may reply to a post of band ws (one tap).
func (s *Store) SetPostReplies(ctx context.Context, a Actor, ws, conv int64, mode string) error {
	if !ValidReplies(mode) {
		return ErrBadChoice
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.bandPost(ctx, tx, ws, conv); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET replies = ? WHERE id = ?`, mode, conv); err != nil {
			return err
		}
		return s.logChannel(ctx, tx, ws, a, "reacties-"+mode, conv, 0, "", "")
	})
}

// DeletePost removes a post of band ws with its replies; the log keeps
// what it said.
func (s *Store) DeletePost(ctx context.Context, a Actor, ws, conv int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.bandPost(ctx, tx, ws, conv); err != nil {
			return err
		}
		var body string
		tx.QueryRowContext(ctx, `SELECT body FROM messages WHERE conversation_id = ? AND parent_id IS NULL ORDER BY id LIMIT 1`, conv).Scan(&body)
		if err := s.logChannel(ctx, tx, ws, a, "verwijderd", conv, 0, "", body); err != nil {
			return err
		}
		tx.ExecContext(ctx, `UPDATE releases SET post_id = NULL WHERE post_id = ?`, conv)
		_, err := tx.ExecContext(ctx, `DELETE FROM conversations WHERE id = ?`, conv)
		return err
	})
}

// ErrNotReply: hiding something that is not a reply under this post.
var ErrNotReply = errors.New("not a reply of this post")

// HideReply hides (or shows again) a reply under a post of band ws. Others
// then see "Verborgen door de band"; the author keeps the text and the
// reason (messages.hidden_at, as a plein moderator's hide).
func (s *Store) HideReply(ctx context.Context, a Actor, ws, conv, msg int64, hide bool, reason string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.bandPost(ctx, tx, ws, conv); err != nil {
			return err
		}
		var body string
		var deleted bool
		err := tx.QueryRowContext(ctx, `SELECT body, deleted FROM messages WHERE id = ? AND conversation_id = ? AND parent_id IS NOT NULL`, msg, conv).Scan(&body, &deleted)
		if err != nil || deleted {
			return ErrNotReply
		}
		at := nowMS()
		action := "verborgen"
		if hide {
			_, err = tx.ExecContext(ctx, `UPDATE messages SET hidden_at = ?, hidden_reason = ?, updated_at = ? WHERE id = ?`, at, reason, at, msg)
		} else {
			action, reason = "teruggezet", ""
			_, err = tx.ExecContext(ctx, `UPDATE messages SET hidden_at = NULL, hidden_reason = '', updated_at = ? WHERE id = ?`, at, msg)
		}
		if err != nil {
			return err
		}
		if hide {
			tx.ExecContext(ctx, `DELETE FROM notices WHERE message_id = ?`, msg)
		}
		return s.logChannel(ctx, tx, ws, a, action, conv, msg, reason, body)
	})
}

// ChannelLogEntry is one line of a band's channel log.
type ChannelLogEntry struct {
	ID       int64  `json:"id"`
	At       int64  `json:"at"`
	Actor    string `json:"actor"`
	Action   string `json:"action"`
	Post     int64  `json:"post,omitempty"`
	Message  int64  `json:"message,omitempty"`
	Reason   string `json:"reason,omitempty"`
	Snapshot string `json:"snapshot,omitempty"`
}

func (s *Store) logChannel(ctx context.Context, q queryer, ws int64, a Actor, action string, conv, msg int64, reason, snap string) error {
	_, err := q.ExecContext(ctx, `INSERT INTO channel_log(workspace_id, at, actor_account, actor_name, action, conversation_id, message_id, reason, snapshot)
		VALUES (?,?,?,?,?,?,?,?,?)`, ws, nowMS(), nullable(a.Account), a.Name, action, nullable(conv), nullable(msg), reason, snap)
	return err
}

// ChannelLog: the newest 100 lines of band ws's channel log (its lids').
func (s *Store) ChannelLog(ctx context.Context, ws int64) ([]ChannelLogEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, at, actor_name, action, coalesce(conversation_id, 0), coalesce(message_id, 0), reason, snapshot
		FROM channel_log WHERE workspace_id = ? ORDER BY id DESC LIMIT 100`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChannelLogEntry{}
	for rows.Next() {
		var e ChannelLogEntry
		if err := rows.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Post, &e.Message, &e.Reason, &e.Snapshot); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// PostPage is the in-app path of post conv of band ws.
func PostPage(ws, conv int64) string {
	return "/scene/bands/" + strconv.FormatInt(ws, 10) + "/bericht/" + strconv.FormatInt(conv, 10)
}

// replyNoticeEvery: a band's lid hears of replies under one post at most
// once an hour (kind reply, DESIGN §7.0.5).
const replyNoticeEvery = 3600 * 1000

// notifyChannelReply: a reply on the band's channel tells the band's lids
// (not the writer), at most once per post per hour each. Nobody else hears
// of it: there are no mentions on a channel.
func (s *Store) notifyChannelReply(ctx context.Context, m Member, c Conv, msg Message) []int64 {
	if msg.Parent == 0 {
		return nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT l.id FROM members l WHERE l.workspace_id = ? AND l.tier = 'lid' AND l.removed_at IS NULL
		AND l.id != ? AND coalesce(l.account_id, 0) != ?
		AND NOT EXISTS (SELECT 1 FROM notices n WHERE n.member_id = l.id AND n.conversation_id = ? AND n.kind = 'reply' AND n.created_at > ?)`,
		c.ws, m.ID, m.Account, c.ID, nowMS()-replyNoticeEvery)
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	refs := map[string]int64{"conversation_id": c.ID, "message_id": msg.ID}
	for _, id := range ids {
		s.addNotice(ctx, id, "reply", m.ID, refs)
	}
	return ids
}

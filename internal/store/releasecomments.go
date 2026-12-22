package store

import (
	"context"
	"database/sql"
	"sort"
	"strconv"
	"time"
)

// Release conversations deliberately have no workspace, space or channel.
// A regular message lookup cannot open them. Recheck the live take and
// the reply setting even for a request with a known comment id.
func (s *Store) CanDiscuss(ctx context.Context, acct int64, x Release) (allowed, owner bool) {
	if acct == 0 || x.Replies == RepliesOff {
		return false, false
	}
	tiers, err := s.AccountTiers(ctx, acct)
	tier := tiers[x.Band]
	if err != nil || !s.ReleaseShownTo(ctx, acct, tier, x) {
		return false, false
	}
	owner = x.Account == acct || tier == TierLid
	return x.Replies == RepliesOn || x.Replies == RepliesAanhang && x.Band != 0 && (Full(tier) || tier == TierAanhang), owner
}

// The timed recording shape, without a member id or a link into a band.
// At is an integer number of milliseconds on the released audio.
type ReleaseComment struct {
	RecComment
	Plain  bool `json:"plain,omitempty"`
	Mine   bool `json:"mine,omitempty"`
	Hidden bool `json:"hidden,omitempty"`
}

const releaseMessageVisible = `m.deleted=0 AND m.mod_hidden=0 AND NOT EXISTS (
 SELECT 1 FROM person_blocks b WHERE (b.account_id=?1 AND b.blocked_account=m.author_account)
 OR (b.blocked_account=?1 AND b.account_id=m.author_account))`

// ReleaseCommentTarget only supplies the ids for a later access check.
// A report must read the actual text through ReleaseComments.
func (s *Store) ReleaseCommentTarget(ctx context.Context, id int64) (release, acct int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT v.release_id,coalesce(m.author_account,0) FROM messages m JOIN conversations v ON v.id=m.conversation_id WHERE m.id=? AND v.scope='release'`, id).Scan(&release, &acct)
	return
}

func (s *Store) ReleaseComments(ctx context.Context, m Member, x Release) ([]ReleaseComment, error) {
	allowed, owner := s.CanDiscuss(ctx, m.Account, x)
	if !allowed {
		return nil, ErrNotFound
	}
	items, err := s.messages(ctx, m, `v.scope='release' AND v.release_id=?2 AND `+releaseMessageVisible+
		` AND (m.hidden_at IS NULL OR m.author_account=?1 OR ?3)`, m.Account, x.ID, owner)
	if err != nil {
		return nil, err
	}
	out := []ReleaseComment{}
	for _, msg := range items {
		if msg.Moderated || msg.Deleted {
			continue
		}
		out = append(out, ReleaseComment{RecComment: recComment(msg), Plain: msg.At == nil, Mine: msg.Mine, Hidden: msg.Hidden})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At < out[j].At })
	return out, nil
}

func (s *Store) AddReleaseComment(ctx context.Context, m Member, x Release, body string, at *int64, parent int64) (id int64, err error) {
	if yes, _ := s.CanDiscuss(ctx, m.Account, x); !yes {
		return 0, ErrNotFound
	}
	now := nowMS()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var conv int64
		// Check again under the write lock. In particular switching replies
		// off cannot race a late submit from an open page.
		e := tx.QueryRowContext(ctx, `INSERT INTO conversations(scope,kind,title,release_id,created_at,last_at)
    SELECT 'release','release','Release',id,?2,?2 FROM releases
    WHERE id=?1 AND replies=?3 AND state='live' AND audience=?4 AND mod_hidden=0
    ON CONFLICT(release_id) WHERE scope='release' DO UPDATE SET last_at=excluded.last_at RETURNING id`, x.ID, now, x.Replies, x.Audience).Scan(&conv)
		if e == sql.ErrNoRows {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		if parent != 0 {
			// Inherit the parent's time, including NULL on a plain comment.
			e = tx.QueryRowContext(ctx, `SELECT CAST(m.at AS INTEGER) FROM messages m WHERE m.id=?2 AND m.conversation_id=?3
     AND m.parent_id IS NULL AND m.hidden_at IS NULL AND `+releaseMessageVisible, m.Account, parent, conv).Scan(&at)
			if e != nil {
				return ErrNotFound
			}
		}
		return tx.QueryRowContext(ctx, `INSERT INTO messages(conversation_id,author_account,author_label,parent_id,body,at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?) RETURNING id`, conv, m.Account, m.DisplayName, nullable(parent), body, at, now, now).Scan(&id)
	})
	return
}

func (s *Store) SetReleaseComment(ctx context.Context, acct int64, x Release, id int64, hide *bool) error {
	allowed, owner := s.CanDiscuss(ctx, acct, x)
	if !allowed || hide != nil && !owner {
		return ErrNotFound
	}
	q := `UPDATE messages SET deleted=1,body='',updated_at=?2 WHERE author_account=?3 AND `
	var val any = acct
	if hide != nil {
		q = `UPDATE messages SET hidden_at=?3,updated_at=?2 WHERE `
		val = nil
		if *hide {
			val = nowMS()
		}
	}
	result, err := s.DB.ExecContext(ctx, q+`id=?1 AND conversation_id=(SELECT id FROM conversations WHERE scope='release' AND release_id=?4) AND deleted=0 AND mod_hidden=0`, id, nowMS(), val, x.ID)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// An incoming response makes one in-app notice per release and reader
// in a rolling hour. No body, actor, recording or conversation is sent.
func (s *Store) NotifyReleaseComment(ctx context.Context, x Release, author, msg int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM members WHERE workspace_id=? AND tier='lid'
 AND removed_at IS NULL AND account_id IS NOT NULL UNION SELECT ? WHERE ?>0`, x.Band, x.Account, x.Account)
	if err != nil {
		return nil
	}
	var recipients []int64
	for rows.Next() {
		var acct int64
		if rows.Scan(&acct) == nil && acct != author {
			recipients = append(recipients, acct)
		}
	}
	rows.Close()
	var sent []int64
	var now int64
	if s.DB.QueryRowContext(ctx, `SELECT created_at FROM messages WHERE id=?`, msg).Scan(&now) != nil {
		return nil
	}
	for _, acct := range recipients {
		if s.BlockedBy(ctx, acct, author) || s.BlockedBy(ctx, author, acct) {
			continue
		}
		r, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(kind,account_id,release_id,created_at)
   SELECT 'release_comment',?1,?2,?3 WHERE NOT EXISTS (SELECT 1 FROM scene_notices
   WHERE account_id=?1 AND release_id=?2 AND kind='release_comment' AND created_at>?4)`, acct, x.ID, now, now-time.Hour.Milliseconds())
		if err == nil {
			if n, _ := r.RowsAffected(); n > 0 {
				s.noticed(acct, 0, 0)
				sent = append(sent, acct)
			}
		}
	}
	return sent
}

func (s *Store) releaseCommentNotice(ctx context.Context, acct int64, n *Notice) bool {
	x, err := s.ReleaseByID(ctx, n.Release)
	if err != nil {
		return false
	}
	if yes, owner := s.CanDiscuss(ctx, acct, x); !yes || !owner {
		return false
	}
	var exists bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM messages m JOIN conversations v ON v.id=m.conversation_id
 WHERE v.scope='release' AND v.release_id=?2 AND m.author_account!=?1 AND m.hidden_at IS NULL
 AND m.created_at>=?3 AND m.created_at<?4 AND `+releaseMessageVisible+`)`, acct, x.ID, n.At, n.At+time.Hour.Milliseconds()).Scan(&exists)
	if !exists {
		return false
	}
	n.What = x.Title
	n.Page = "/scene/bands/" + strconv.FormatInt(x.Band, 10)
	if x.Account != 0 {
		c, err := s.Card(ctx, x.Account)
		if err != nil {
			return false
		}
		n.Page = "/scene/muzikanten/" + strconv.FormatInt(c.ID, 10)
	}
	n.Page += "/r/" + strconv.FormatInt(x.ID, 10) + "#releaseComments"
	return true
}

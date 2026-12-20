package store

import (
	"context"
	"database/sql"
	"time"
)

// A personal post can be a new topic, a reply or a message in the general
// discussion. ID order gives concurrent posts a single winner. Hidden and
// deleted posts still count: never announce a "first" twice.
func (s *Store) firstPostInviter(ctx context.Context, author, message int64) int64 {
	var inviter int64
	if err := s.DB.QueryRowContext(ctx, `SELECT a.invited_by FROM accounts a
 WHERE a.id=? AND a.invited_by IS NOT NULL AND a.admin_at IS NULL AND a.probation_off IS NULL
 AND a.created_at+14*86400>? AND NOT EXISTS (
   SELECT 1 FROM messages x JOIN conversations c ON c.id=x.conversation_id JOIN pleinen p ON p.space_id=c.space_id
   WHERE x.author_account=a.id AND x.as_band=0 AND x.id<?)`, author, s.clock(), message).Scan(&inviter); err != nil {
		return 0
	}
	return inviter
}

// The first message of a new topic is inserted with the conversation,
// bypassing AddMessage. Only its invitation notice needs sending here.
func (s *Store) NotifyTopicStart(ctx context.Context, m Member, c Conv, now time.Time) Told {
	var id int64
	if err := s.DB.QueryRowContext(ctx, `SELECT min(id) FROM messages WHERE conversation_id=? AND author_account=?`, c.ID, m.Account).Scan(&id); err != nil {
		return Told{}
	}
	return s.sendPleinNotices(ctx, c, id, m.ID, m.Account, map[int64]string{s.firstPostInviter(ctx, m.Account, id): "first-post"}, now)
}

// Schedule one check, not a notification for each moderator: membership
// and even the topic's plein can change during the day.
func scheduleFirstTopic(ctx context.Context, tx *sql.Tx, conv, author int64, now time.Time) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO plein_held(account_id,kind,conversation_id,message_id,created_at,release_at)
 SELECT ?1,'check-topic',?2,m.id,?3,?4 FROM messages m WHERE m.conversation_id=?2
 AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.topic_owner=?1 AND c.id<?2)`, author, conv, now.UnixMilli(), now.Add(24*time.Hour).UnixMilli())
	return err
}

// Only the named moderators of this plein. The site's administrators
// moderate the Café itself, but receive no blanket forum reminders.
const forumHelper = `(EXISTS (SELECT 1 FROM forum_moderators fm JOIN forum_people f ON f.person=fm.person
 WHERE fm.plein_id=p.id AND fm.person=n.account_id)
 OR (p.id=(SELECT plein_id FROM cafe) AND EXISTS (SELECT 1 FROM accounts a WHERE a.id=n.account_id AND a.admin_at IS NOT NULL)))`

// Check on insertion AND when counting/reading the bell (also push and
// mail). No excerpt, topic title or private invitation information travels.
const firstPostVisible = `EXISTS (
 SELECT 1 FROM messages x JOIN conversations c ON c.id=x.conversation_id
 JOIN pleinen p ON p.space_id=c.space_id JOIN accounts author ON author.id=x.author_account
 WHERE x.id=n.message_id AND c.id=n.conversation_id AND p.state='open' AND x.as_band=0
 AND author.deleted_at IS NULL AND author.id!=n.account_id
 AND EXISTS (SELECT 1 FROM forum_people f WHERE f.person=n.account_id)
 AND x.deleted=0 AND x.hidden_at IS NULL AND x.mod_hidden=0
 AND NOT EXISTS (SELECT 1 FROM account_reads ar WHERE ar.account_id=n.account_id AND ar.conversation_id=c.id AND ar.muted=1)
 AND (p.id!=(SELECT plein_id FROM cafe) OR NOT EXISTS (SELECT 1 FROM cafe_mutes u WHERE u.account_id=n.account_id))
 AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE (b.account_id=n.account_id AND b.blocked_account=author.id)
 OR (b.account_id=author.id AND b.blocked_account=n.account_id))
 AND ((n.what='first-post' AND author.invited_by=n.account_id)
 OR (n.what='unanswered' AND c.archived_at IS NULL AND c.topic_owner=author.id AND ` + forumHelper + `
 AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.conversation_id=c.id AND r.id!=x.id
 AND r.author_account!=author.id AND r.deleted=0 AND r.hidden_at IS NULL AND r.mod_hidden=0))))`

func (s *Store) addForumPrompt(ctx context.Context, acct int64, what string, conv, msg int64) bool {
	if _, err := s.Conv(ctx, s.personViewer(ctx, acct), conv); err != nil {
		return false
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,conversation_id,message_id,created_at)
 SELECT n.account_id,'reply',n.what,n.conversation_id,n.message_id,?
 FROM (SELECT ? AS account_id,? AS what,? AS conversation_id,? AS message_id) n WHERE `+firstPostVisible+`
 AND NOT EXISTS(SELECT 1 FROM scene_notices o WHERE o.account_id=n.account_id AND o.message_id=n.message_id AND o.what=n.what)`, nowMS(), acct, what, conv, msg)
	if err != nil {
		return false
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return false
	}
	s.noticed(acct, 0, 0)
	return true
}

func (s *Store) unansweredTopic(ctx context.Context, conv, msg, author int64, now time.Time) Told {
	c, err := s.Conv(ctx, s.personViewer(ctx, author), conv)
	if err != nil || c.Plein == 0 {
		return Told{}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT fm.person FROM forum_moderators fm WHERE fm.plein_id=?1
 UNION SELECT a.id FROM accounts a JOIN pleinen p ON p.id=?1 WHERE p.id=(SELECT plein_id FROM cafe) AND a.admin_at IS NOT NULL`, c.Plein)
	if err != nil {
		return Told{}
	}
	to := map[int64]string{}
	for rows.Next() {
		var acct int64
		if rows.Scan(&acct) == nil {
			to[acct] = "unanswered"
		}
	}
	rows.Close()
	return s.sendPleinNotices(ctx, c, msg, 0, author, to, now)
}

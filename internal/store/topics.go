package store

import (
	"context"
	"database/sql"
	"strconv"
	"time"
)

// Topic is a musician's view of a conversation. Titles and author names
// stay inside the plein's audience. Never expose a list of subscribers.
type Topic struct {
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	Region     string `json:"region,omitempty"`
	Guide      string `json:"guide,omitempty"`
	Pinned     bool   `json:"pinned,omitempty"`
	Locked     bool   `json:"locked,omitempty"`
	Question   int64  `json:"question,omitempty"`
	LockedBy   string `json:"locked_by,omitempty"`
	LockReason string `json:"lock_reason,omitempty"`
	Following  bool   `json:"following,omitempty"`
	Unread     bool   `json:"unread,omitempty"`
	Starter    string `json:"starter"`
	LastBy     string `json:"last_by"`
	LastAt     int64  `json:"last_at"`
}

func (s *Store) Topics(ctx context.Context, m Member, id int64) ([]Topic, error) {
	if _, err := s.Plein(ctx, m, id); err != nil {
		return nil, err
	}
	blocked := s.BlockedMembers(ctx, m.Account)
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id,c.title,c.topic_region,CASE c.id WHEN (SELECT rules FROM cafe) THEN 'rules' WHEN (SELECT intro FROM cafe) THEN 'intro' ELSE '' END,c.topic_pin,c.archived_at IS NOT NULL,
 coalesce(f.following,0),coalesce(c.created_by,0),coalesce(author.display_name,''),
 coalesce(x.author_id,0), CASE WHEN x.as_band THEN coalesce(w.name,'') ELSE coalesce(last.display_name,x.author_label,'') END,
 coalesce(x.created_at,c.created_at),coalesce(x.author_account,0)!=?1 AND coalesce(x.created_at,0)>coalesce(r.seen_at,0)
 FROM conversations c
 LEFT JOIN topic_follows f ON f.conversation_id=c.id AND f.account_id=?1
 LEFT JOIN account_reads r ON r.conversation_id=c.id AND r.account_id=?1
 LEFT JOIN members author ON author.id=c.created_by
 LEFT JOIN messages x ON x.id=(SELECT max(id) FROM messages WHERE conversation_id=c.id AND deleted=0 AND hidden_at IS NULL AND mod_hidden=0)
 LEFT JOIN members last ON last.id=x.author_id
 LEFT JOIN workspaces w ON w.id=x.workspace_id
 WHERE c.plein_id=?2
 ORDER BY c.topic_pin DESC, (c.topic_owner IS NULL AND c.archived_at IS NOT NULL) DESC,coalesce(x.created_at,c.created_at) DESC,c.id DESC`, m.Account, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	topics := []Topic{}
	for rows.Next() {
		var t Topic
		var first, last int64
		if err := rows.Scan(&t.ID, &t.Title, &t.Region, &t.Guide, &t.Pinned, &t.Locked, &t.Following, &first, &t.Starter, &last, &t.LastBy, &t.LastAt, &t.Unread); err != nil {
			return nil, err
		}
		if blocked[first] {
			continue
		}
		if blocked[last] {
			t.LastBy = ""
			t.Unread = false
		}
		topics = append(topics, t)
	}
	return topics, rows.Err()
}

func (s *Store) FollowTopic(ctx context.Context, m Member, id int64, on bool) error {
	c, err := s.Conv(ctx, m, id)
	if err != nil || c.Plein == 0 {
		return ErrNotFound
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO topic_follows(conversation_id,account_id,following)
 SELECT id,?,? FROM conversations WHERE id=? AND plein_id IS NOT NULL
 ON CONFLICT(conversation_id,account_id) DO UPDATE SET following=excluded.following`, m.Account, on, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// StartTopic checks the account-wide daily quota, inserts the question
// and subscribes the author in the same transaction. Replies use AddMessage.
func (s *Store) StartTopic(ctx context.Context, m Member, id int64, title, body, region string, now time.Time) (int64, error) {
	p, err := s.Plein(ctx, m, id)
	if err != nil {
		return 0, err
	}
	if p.State != PleinOpen {
		return 0, ErrConflict
	}
	limit := 5
	newHere := s.ProbationUntil(ctx, m.Account) > 0
	if newHere {
		limit = 2
	}
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	at := now.UnixMilli()
	var conv int64
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM conversations WHERE topic_owner=? AND created_at>=? AND created_at<?", m.Account, day.UnixMilli(), day.AddDate(0, 0, 1).UnixMilli()).Scan(&n); err != nil {
			return err
		}
		if n >= limit {
			return ErrLimit
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope,space_id,kind,title,created_by,created_at,last_at,plein_id,topic_region,topic_owner)
   SELECT 'space',space_id,'topic',?,?,?,?,id,?,? FROM pleinen WHERE id=? AND state='open'`, title, nullable(m.ID), at, at, region, m.Account, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrConflict
		}
		conv, err = res.LastInsertId()
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO messages(conversation_id,author_id,author_account,author_label,body,created_at,updated_at)
   VALUES(?,?,?,?,?,?,?)`, conv, nullable(m.ID), m.Account, m.DisplayName, body, at, at)
		if err == nil && newHere {
			return scheduleFirstTopic(ctx, tx, conv, m.Account, now)
		}
		return err
	})
	return conv, err
}

// A topic action uses the existing log's snapshot for a stable, content-free
// reference. Message snapshots, including any hidden text, stay private.
const topicPrefix = "Onderwerp #"

func topicRef(id int64) string { return topicPrefix + strconv.FormatInt(id, 10) }

// Only a lock made by a moderator may be lifted. A regional import also
// sets archived_at on regular topics and must remain read-only.
func topicLock(ctx context.Context, q queryer, id int64) (string, string, error) {
	var actor, reason string
	err := q.QueryRowContext(ctx, `SELECT l.actor_name,l.reason FROM plein_log l
 JOIN conversations c ON c.archived_at=l.at
 WHERE c.id=? AND l.action='op slot gezet' AND l.snapshot=? ORDER BY l.id DESC LIMIT 1`, id, topicRef(id)).Scan(&actor, &reason)
	if err == sql.ErrNoRows {
		return "", "", nil
	}
	return actor, reason, err
}

// TopicDetails fills the lock notice and the original question for Melden.
// Never report a later reply in its place or point someone at their own post.
func (s *Store) TopicDetails(ctx context.Context, m Member, t *Topic) error {
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT id FROM messages WHERE id=(
 SELECT min(id) FROM messages WHERE conversation_id=?) AND author_account<>? AND deleted=0 AND hidden_at IS NULL AND mod_hidden=0),0)`, t.ID, m.Account).Scan(&t.Question); err != nil {
		return err
	}
	if !t.Locked {
		return nil
	}
	var err error
	t.LockedBy, t.LockReason, err = topicLock(ctx, s.DB, t.ID)
	return err
}

type TopicChange struct {
	Plein  int64  `json:"plein"`
	Title  string `json:"title"`
	Locked bool   `json:"locked"`
	Pinned bool   `json:"pinned"`
	Action string `json:"action"`
	Reason string `json:"reason"`
	Rename string `json:"rename"`
	Target int64  `json:"target"`
}

// Check both the musician identity and the moderation grant inside the
// write transaction. Being an admin alone never opens the forum.
func moderatedSpace(ctx context.Context, tx *sql.Tx, acct, id int64) (int64, error) {
	var space int64
	err := tx.QueryRowContext(ctx, `SELECT p.space_id FROM pleinen p
 WHERE p.id=?1 AND p.state='open' AND EXISTS (SELECT 1 FROM forum_people WHERE person=?2)
 AND (EXISTS (SELECT 1 FROM forum_moderators WHERE plein_id=p.id AND person=?2)
 OR EXISTS (SELECT 1 FROM accounts WHERE id=?2 AND admin_at IS NOT NULL AND deleted_at IS NULL))`, id, acct).Scan(&space)
	if err == sql.ErrNoRows {
		return 0, ErrForbidden
	}
	return space, err
}

func (s *Store) ModerateTopic(ctx context.Context, m Member, id int64, ch TopicChange) error {
	p, err := s.Plein(ctx, m, ch.Plein)
	if err != nil {
		return err
	}
	if !p.Moderator {
		return ErrForbidden
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		space, err := moderatedSpace(ctx, tx, m.Account, ch.Plein)
		if err != nil {
			return err
		}
		var title string
		var pinned, guide bool
		var lock int64
		err = tx.QueryRowContext(ctx, `SELECT title,topic_pin,coalesce(archived_at,0),
 EXISTS(SELECT 1 FROM cafe WHERE intro=c.id OR rules=c.id)
 FROM conversations c WHERE id=? AND kind='topic' AND plein_id=? AND space_id=?`, id, ch.Plein, space).Scan(&title, &pinned, &lock, &guide)
		if err == sql.ErrNoRows {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		if guide {
			return ErrForbidden
		}
		if title != ch.Title || pinned != ch.Pinned || (lock != 0) != ch.Locked {
			return ErrConflict
		}
		if lock != 0 {
			_, reason, err := topicLock(ctx, tx, id)
			if err != nil {
				return err
			}
			if reason == "" {
				return ErrForbidden
			}
		}
		at, plein := nowMS(), ch.Plein
		log := func(p int64, verb string) error {
			_, err := tx.ExecContext(ctx, `INSERT INTO plein_log(plein_id,at,actor_account,actor_name,action,reason,snapshot) VALUES(?,?,?,?,?,?,?)`, p, at, m.Account, m.DisplayName, verb, ch.Reason, topicRef(id))
			return err
		}
		if ch.Reason == "" {
			return ErrBadChoice
		}
		var verb string
		switch ch.Action {
		case "lock":
			if lock != 0 {
				return ErrConflict
			}
			lock, verb = at, "op slot gezet"
		case "unlock":
			if lock == 0 {
				return ErrConflict
			}
			lock, verb = 0, "heropend"
		case "pin":
			if pinned {
				return ErrConflict
			}
			var n int
			if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM conversations WHERE plein_id=? AND topic_pin=1`, plein).Scan(&n); err != nil {
				return err
			}
			if n >= 3 {
				return ErrLimit
			}
			pinned, verb = true, "vastgezet"
		case "unpin":
			if !pinned {
				return ErrConflict
			}
			pinned, verb = false, "losgemaakt"
		case "rename":
			if ch.Rename == "" || ch.Rename == title {
				return ErrBadChoice
			}
			title, verb = ch.Rename, "titel aangepast"
		case "move":
			if ch.Target <= 0 || ch.Target == plein {
				return ErrBadChoice
			}
			space, err = moderatedSpace(ctx, tx, m.Account, ch.Target)
			if err != nil {
				return err
			}
			plein, pinned, verb = ch.Target, false, "verplaatst"
			if err := log(plein, "hierheen verplaatst"); err != nil {
				return err
			}
		default:
			return ErrBadChoice
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET title=?,topic_pin=?,archived_at=?,plein_id=?,space_id=? WHERE id=?`, title, pinned, nullable(lock), plein, space, id); err != nil {
			return err
		}
		return log(ch.Plein, verb)
	})
}

// PleinModerationEntry is an allowlist, separate from the moderators' audit
// view. No message snapshot, report, proposer or refused post is included.
type PleinModerationEntry struct {
	At     int64  `json:"at"`
	Actor  string `json:"actor"`
	Action string `json:"action"`
	Reason string `json:"reason,omitempty"`
	Topic  int64  `json:"topic,omitempty"`
}

func (s *Store) ModerationLog(ctx context.Context, id int64) ([]PleinModerationEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT at,actor_name,action,
 CASE WHEN action='verborgen' THEN '' ELSE reason END,
 CASE WHEN action IN ('verborgen','bericht verborgen','teruggezet','slow') THEN 0
 ELSE CAST(substr(snapshot,length(?)+1) AS INTEGER) END
 FROM plein_log WHERE plein_id=? AND action IN ('verborgen','bericht verborgen','teruggezet','slow',
 'op slot gezet','heropend','vastgezet','losgemaakt','titel aangepast','verplaatst','hierheen verplaatst')
 ORDER BY id DESC LIMIT 200`, topicPrefix, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PleinModerationEntry{}
	for rows.Next() {
		var e PleinModerationEntry
		if err := rows.Scan(&e.At, &e.Actor, &e.Action, &e.Reason, &e.Topic); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// ForumItem points into the Scene. No body, member ID or subscriber list
// travels with the inbox or the personal overview.
type ForumItem struct {
	ID    int64  `json:"id"`
	Plein int64  `json:"plein"`
	Title string `json:"title"`
	By    string `json:"by"`
	At    int64  `json:"at"`
	Reply bool   `json:"reply"`
}

// ForumNews returns one unread item per topic in the reader's visible
// pleinen. Following a topic is independent of joining its plein. In the
// Café only an unread opening post reaches non-followers, never a reply.
func (s *Store) ForumNews(ctx context.Context, m Member, visible []Plein) ([]ForumItem, error) {
	out := []ForumItem{}
	allowed := make(map[int64]bool)
	for _, p := range visible {
		if !p.Muted {
			allowed[p.ID] = true
		}
	}
	if len(allowed) == 0 {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id,c.plein_id,c.title,
 CASE WHEN x.as_band THEN coalesce(w.name,'') ELSE coalesce(a.display_name,x.author_label,'') END,
 x.created_at,x.id!=first.id OR c.id=(SELECT intro FROM cafe)
 FROM conversations c
 LEFT JOIN topic_follows f ON f.conversation_id=c.id AND f.account_id=?1
 LEFT JOIN account_reads r ON r.conversation_id=c.id AND r.account_id=?1
 JOIN messages first ON first.id=(SELECT min(id) FROM messages WHERE conversation_id=c.id)
 JOIN messages x ON x.id=CASE WHEN f.following=1 THEN (
    SELECT max(id) FROM messages WHERE conversation_id=c.id AND deleted=0 AND hidden_at IS NULL AND mod_hidden=0
 ) ELSE first.id END
 LEFT JOIN members a ON a.id=x.author_id
 LEFT JOIN workspaces w ON w.id=x.workspace_id
 WHERE c.plein_id IS NOT NULL AND (f.following=1 OR (
    f.following IS NULL AND c.plein_id=(SELECT plein_id FROM cafe) AND c.topic_owner IS NOT NULL
 ))
 AND (x.id!=first.id OR c.id=(SELECT intro FROM cafe) OR
      (c.plein_id=(SELECT plein_id FROM cafe) AND c.topic_owner IS NOT NULL))
 AND x.deleted=0 AND x.hidden_at IS NULL AND x.mod_hidden=0
 AND x.author_account!=?1 AND x.created_at>coalesce(r.seen_at,0)
 AND NOT EXISTS (SELECT 1 FROM person_blocks WHERE account_id=?1 AND blocked_member IN (c.created_by,x.author_id))
 ORDER BY x.created_at DESC,x.id DESC`, m.Account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var n ForumItem
		if err := rows.Scan(&n.ID, &n.Plein, &n.Title, &n.By, &n.At, &n.Reply); err != nil {
			return nil, err
		}
		if allowed[n.Plein] {
			out = append(out, n)
		}
	}
	return out, rows.Err()
}

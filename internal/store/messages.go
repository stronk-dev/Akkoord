package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"unicode"
)

// Messages of a conversation. Every function here first loads the
// conversation through Conv, so the audience check of convVisible applies.

// Reaction is one reaction key on a message with who gave it.
type Reaction struct {
	Key  string   `json:"key"`
	Who  []string `json:"who"`
	Mine bool     `json:"mine,omitempty"`
}

// Quote is what a reply shows of the message it answers.
type Quote struct {
	Author  string `json:"author"`
	Body    string `json:"body"`
	Deleted bool   `json:"deleted,omitempty"`
}

// Message is a message in a conversation. Agenda notes carry their rehearsal
// and item too; Song and Section follow the conversation's anchor. Card is
// the stored reference ({"kind":"song","id":3}); the server package resolves
// it for the viewer into CardOut.
type Message struct {
	NewHere    bool   `json:"new_here,omitempty"`
	ID         int64  `json:"id"`
	Conv       int64  `json:"conv"`
	Song       int64  `json:"song,omitempty"`
	SongTitle  string `json:"song_title,omitempty"`
	Section    string `json:"section,omitempty"`
	Event      int64  `json:"event,omitempty"`
	EventDay   string `json:"event_day,omitempty"`
	Item       string `json:"item,omitempty"`
	Author     int64  `json:"author"`
	AuthorName string `json:"author_name"`
	// Mine: the viewer wrote it (the same person, whatever band they wrote
	// from, or none: a Gesprek is the person's, not a band's).
	Mine      bool            `json:"mine"`
	Band      string          `json:"band,omitempty"` // the author's band, in a space
	BandID    int64           `json:"band_id,omitempty"`
	Body      string          `json:"body"`
	Card      json.RawMessage `json:"-"`
	CardOut   any             `json:"card,omitempty"`
	Parent    int64           `json:"parent,omitempty"`
	Quote     *Quote          `json:"quote,omitempty"`
	Replies   int             `json:"replies,omitempty"`
	At        *float64        `json:"at,omitempty"`
	End       *float64        `json:"end,omitempty"`
	Deleted   bool            `json:"deleted,omitempty"`
	Hidden    bool            `json:"hidden,omitempty"`    // hidden by a moderator: after a report (trust.go) or by a plein's moderator (pleinen.go)
	Moderated bool            `json:"moderated,omitempty"` // Hidden by beheer after a report: nobody sees the body
	Blocked   bool            `json:"blocked,omitempty"`   // its author is a member the viewer blocked
	Reactions []Reaction      `json:"reactions,omitempty"`
	Promoted  int64           `json:"promoted,omitempty"` // revision id
	CreatedAt int64           `json:"created_at"`         // unix ms
	EditedAt  int64           `json:"edited_at,omitempty"`
	UpdatedAt int64           `json:"updated_at"`
	// Pleinen (pleinen.go): posted as the band (lid only; then the author
	// is only sent to the author), or hidden by a moderator (others get no
	// body; the author sees it with the reason).
	AsBand       bool   `json:"as_band,omitempty"`
	HiddenReason string `json:"hidden_reason,omitempty"`
	HiddenBy     string `json:"hidden_by,omitempty"`
	// Pic: a plein's picture of the author (their band-member avatar) or,
	// posted as band, the band's logo: a message-scoped URL (pleinen.go),
	// never a member or account id. Empty: initials.
	Pic string `json:"pic,omitempty"`
	// Announce: a Mededeling for the band (announce.go).
	Announce bool `json:"announce,omitempty"`
	// Attachments: photos, videos, a voice message or files sent with it,
	// resolved for the viewer by the server package (attachments.go).
	Attachments any `json:"attachments,omitempty"`
	// Opmerkingen (G25 B4, songremarks.go): where the message points on its
	// song (internal/remark.Anchor; a take's time is At/End), the part it is
	// for ("" = Hele band), a second anchor, and Klaar (unix ms, by whom).
	Anchor json.RawMessage `json:"anchor,omitempty"`
	Role   string          `json:"role,omitempty"`
	Second json.RawMessage `json:"second,omitempty"`
	DoneAt int64           `json:"done_at,omitempty"`
	DoneBy string          `json:"done_by,omitempty"`
}

// Comment is the old name of a message.
type Comment = Message

// messages loads messages for viewer m. where uses the aliases m (message) and v (conversation).
func (s *Store) messages(ctx context.Context, viewer Member, where string, args ...any) ([]Message, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.conversation_id, coalesce(v.song_id, 0), coalesce(sg.title, ''), m.section, coalesce(m.event_id, 0), coalesce(e.day, ''),
		m.item, coalesce(m.author_id, 0), coalesce(am.display_name, nullif(m.author_label, ''), ''), coalesce(m.workspace_id, am.workspace_id, 0), coalesce(w.name, ''),
		CASE WHEN EXISTS(SELECT 1 FROM direct_pairs dp WHERE dp.conversation_id = v.id) THEN 'direct' ELSE v.scope END, m.body, m.card_json,
		coalesce(m.parent_id, 0), m.at, m.at_end, m.deleted, coalesce(m.promoted_rev, 0), m.created_at, coalesce(m.edited_at, 0), m.updated_at,
		coalesce(pm.display_name, nullif(p.author_label, ''), ''), CASE WHEN p.mod_hidden THEN '' ELSE coalesce(p.body, '') END, coalesce(p.deleted, 0), p.id IS NOT NULL,
		(SELECT count(*) FROM messages r WHERE r.parent_id = m.id AND r.deleted = 0), m.mod_hidden,
		m.as_band, m.hidden_at IS NOT NULL, m.hidden_reason,
        CASE WHEN m.hidden_at IS NOT NULL THEN coalesce((SELECT actor_name FROM plein_log
          WHERE message_id=m.id AND action IN ('verborgen','bericht verborgen') ORDER BY id DESC LIMIT 1),'') ELSE '' END,
        coalesce(p.as_band, 0), p.hidden_at IS NOT NULL, coalesce(pw.name, ''),
		coalesce(am.tier, ''), coalesce(m.author_account, 0), m.announce, coalesce(p.author_id,0),
 (m.as_band=0 AND EXISTS (SELECT 1 FROM pleinen p WHERE p.space_id=v.space_id) AND EXISTS (SELECT 1 FROM accounts a WHERE a.id=m.author_account AND a.probation_off IS NULL AND a.admin_at IS NULL AND a.created_at+14*86400>unixepoch())),
		m.anchor_json, m.role, m.second_json, coalesce(m.done_at, 0), coalesce((SELECT dm.display_name FROM members dm WHERE dm.id = m.done_by), '')
		FROM messages m JOIN conversations v ON v.id = m.conversation_id LEFT JOIN songs sg ON sg.id = v.song_id
		LEFT JOIN events e ON e.id = m.event_id LEFT JOIN members am ON am.id = m.author_id LEFT JOIN workspaces w ON w.id = coalesce(m.workspace_id, am.workspace_id)
		LEFT JOIN messages p ON p.id = m.parent_id LEFT JOIN members pm ON pm.id = p.author_id LEFT JOIN workspaces pw ON pw.id = p.workspace_id
		WHERE `+where+` ORDER BY m.id`, args...)
	if err != nil {
		return nil, err
	}
	out := []Message{}
	me := s.accountOf(ctx, viewer)
	blocked := s.BlockedMembers(ctx, me)
	pairs := map[int64]directRow{} // a Gesprek: who wrote is the person, named as the pair knows them
	for rows.Next() {
		var c Message
		var scope, card, qa, qb string
		var at, end sql.NullFloat64
		var qdel, hasParent, qBand, qHidden, modHidden, plHidden bool
		var qBandName, authorTier string
		var authorAcct, quotedAuthor int64
		var anchor, second string
		if err := rows.Scan(&c.ID, &c.Conv, &c.Song, &c.SongTitle, &c.Section, &c.Event, &c.EventDay, &c.Item, &c.Author, &c.AuthorName, &c.BandID, &c.Band, &scope,
			&c.Body, &card, &c.Parent, &at, &end, &c.Deleted, &c.Promoted, &c.CreatedAt, &c.EditedAt, &c.UpdatedAt, &qa, &qb, &qdel, &hasParent, &c.Replies, &modHidden,
			&c.AsBand, &plHidden, &c.HiddenReason, &c.HiddenBy, &qBand, &qHidden, &qBandName, &authorTier, &authorAcct, &c.Announce, &quotedAuthor, &c.NewHere,
			&anchor, &c.Role, &second, &c.DoneAt, &c.DoneBy); err != nil {
			rows.Close()
			return nil, err
		}
		c.Mine = me != 0 && authorAcct == me
		if anchor != "" {
			c.Anchor = json.RawMessage(anchor)
		}
		if second != "" {
			c.Second = json.RawMessage(second)
		}
		if c.AsBand {
			c.AuthorName = c.Band // "De Wolven": which member wrote it is the band's business
			if !c.Mine {
				c.Author = 0
			}
		}
		c.Hidden, c.Moderated = modHidden || plHidden, modHidden
		if plHidden && !c.Mine {
			c.Body, card, c.HiddenReason, c.HiddenBy = "", "", "", "" // hidden by a plein's moderator: the author alone sees what and why
		}
		if qBand {
			qa = qBandName
		}
		if qHidden || (!qBand && blocked[quotedAuthor]) {
			qb = ""
		}
		switch {
		case scope == ScopeKanaal:
			// A channel: "Naam · Band" while the author plays in the band they
			// wrote from; aanhang and former members sign as themselves.
			if !c.AsBand && !Full(authorTier) {
				c.Band, c.BandID = "", 0
			}
		case scope != ScopeSpace: // a 1-on-1 too: its header names the other, nothing names a band of theirs
			c.Band, c.BandID = "", 0
		}
		if scope == ScopeDirect && authorAcct != 0 {
			// Written from any band (or none): the person's side of the pair,
			// so no member of another band of theirs shows.
			d, ok := pairs[c.Conv]
			if !ok {
				d, _ = s.directByConv(ctx, c.Conv)
				pairs[c.Conv] = d
			}
			if hat, _, _, _, ok := d.side(authorAcct); ok {
				label := d.aLabel
				if authorAcct == d.bAcct {
					label = d.bLabel
				}
				c.Author = hat
				if name, _, _ := strings.Cut(label, " · "); name != "" {
					c.AuthorName = name
				}
			}
		}
		// Hidden by a moderator, or by the viewer's own block: a stub.
		c.Blocked = c.Author != 0 && blocked[c.Author] && !c.Deleted
		if c.Hidden || c.Blocked || c.Deleted {
			c.NewHere = false
		}
		if modHidden || c.Blocked { // after a report the author gets a statement of reasons instead
			c.Body, card = "", ""
		}
		if card != "" {
			c.Card = json.RawMessage(card)
		}
		if at.Valid {
			c.At = &at.Float64
		}
		if end.Valid {
			c.End = &end.Float64
		}
		if hasParent {
			if r := []rune(qb); len(r) > 140 {
				qb = string(r[:140]) + "…"
			}
			c.Quote = &Quote{Author: qa, Body: qb, Deleted: qdel}
		}
		out = append(out, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, s.addReactions(ctx, viewer, out)
}

func (s *Store) addReactions(ctx context.Context, viewer Member, ms []Message) error {
	if len(ms) == 0 {
		return nil
	}
	idx := map[int64]int{}
	ph := make([]string, len(ms))
	args := make([]any, len(ms))
	for i, m := range ms {
		idx[m.ID] = i
		ph[i], args[i] = "?", m.ID
	}
	me := s.accountOf(ctx, viewer)
	// A reaction from no band (or whose member went with a closed band) has
	// no member: it names the person by the label it was given under.
	rows, err := s.DB.QueryContext(ctx, `SELECT r.message_id, r.reaction, coalesce(r.member_id, 0), coalesce(r.account_id, 0), coalesce(mm.display_name, nullif(r.label, ''), '') FROM message_reactions r
		LEFT JOIN members mm ON mm.id = r.member_id WHERE r.message_id IN (`+strings.Join(ph, ",")+`) ORDER BY r.at, r.member_id`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := map[string]bool{}
	for rows.Next() {
		var id, who, acct int64
		var key, name string
		if err := rows.Scan(&id, &key, &who, &acct, &name); err != nil {
			return err
		}
		if e, ok := LegacyReactions[key]; ok {
			key = e
		}
		seenKey := fmt.Sprint(id, key, who)
		if acct != 0 {
			seenKey = fmt.Sprint(id, key, "a", acct) // one per person, whichever band (or none) they reacted from
		}
		if seen[seenKey] {
			continue // the same person under the old and the new key
		}
		seen[seenKey] = true
		m := &ms[idx[id]]
		j := -1
		for k := range m.Reactions {
			if m.Reactions[k].Key == key {
				j = k
			}
		}
		if j < 0 {
			m.Reactions = append(m.Reactions, Reaction{Key: key, Who: []string{}})
			j = len(m.Reactions) - 1
		}
		m.Reactions[j].Who = append(m.Reactions[j].Who, name)
		if who == viewer.ID && viewer.ID != 0 || acct != 0 && acct == me {
			m.Reactions[j].Mine = true
		}

	}
	return rows.Err()
}

// Page is a slice of a conversation's history.
type Page struct {
	Messages []Message `json:"messages"`
	More     bool      `json:"more"` // older messages exist before the first one
}

// ConvMessages pages back through a conversation's history: the newest limit
// messages before message id before (0: from the end), oldest first. A
// deleted message is only kept while it has replies. timed: only messages
// with a position.
func (s *Store) ConvMessages(ctx context.Context, m Member, conv, before int64, limit int, timed bool) (Page, error) {
	if _, err := s.Conv(ctx, m, conv); err != nil {
		return Page{}, err
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	base := `m.conversation_id = ? AND (m.deleted = 0 OR EXISTS (SELECT 1 FROM messages r WHERE r.parent_id = m.id AND r.deleted = 0))`
	args := []any{conv}
	if before > 0 {
		base += ` AND m.id < ?`
		args = append(args, before)
	}
	if timed {
		base += ` AND m.at IS NOT NULL`
	}
	where := `m.id IN (SELECT m.id FROM messages m WHERE ` + base + ` ORDER BY m.id DESC LIMIT ?)`
	args = append(args, limit+1)
	ms, err := s.messages(ctx, m, where, args...)
	if err != nil {
		return Page{}, err
	}
	p := Page{Messages: ms}
	if len(ms) > limit {
		p.Messages, p.More = ms[1:], true
	}
	return p, nil
}

// ChangedMessages: every message of the conversation changed after since
// (unix ms): new, edited, deleted (Deleted set, body blank) or reacted to.
// Live updates merge these into what a page shows.
func (s *Store) ChangedMessages(ctx context.Context, m Member, conv, since int64) ([]Message, error) {
	if _, err := s.Conv(ctx, m, conv); err != nil {
		return nil, err
	}
	return s.messages(ctx, m, `m.conversation_id = ? AND m.updated_at > ?`, conv, since)
}

// AllMessages lists every message of a conversation (deleted ones only with replies).
func (s *Store) AllMessages(ctx context.Context, m Member, conv int64) ([]Message, error) {
	if _, err := s.Conv(ctx, m, conv); err != nil {
		return nil, err
	}
	return s.messages(ctx, m, `m.conversation_id = ? AND (m.deleted = 0 OR EXISTS (SELECT 1 FROM messages r WHERE r.parent_id = m.id AND r.deleted = 0))`, conv)
}

// ThreadComments lists a thread's messages, oldest first.
func (s *Store) ThreadComments(ctx context.Context, m Member, thread int64) ([]Comment, error) {
	ms, err := s.AllMessages(ctx, m, thread)
	if err != nil {
		return nil, err
	}
	out := ms[:0]
	for _, c := range ms {
		if !c.Deleted {
			out = append(out, c)
		}
	}
	return out, nil
}

// Message loads one message m may read.
func (s *Store) Message(ctx context.Context, m Member, id int64) (Message, error) {
	var conv int64
	if err := s.DB.QueryRowContext(ctx, `SELECT conversation_id FROM messages WHERE id = ?`, id).Scan(&conv); err != nil {
		return Message{}, ErrNotFound
	}
	if _, err := s.Conv(ctx, m, conv); err != nil {
		return Message{}, err
	}
	ms, err := s.messages(ctx, m, `m.id = ?`, id)
	if err != nil {
		return Message{}, err
	}
	if len(ms) == 0 {
		return Message{}, ErrNotFound
	}
	return ms[0], nil
}

// Comment loads one message under its old name.
func (s *Store) Comment(ctx context.Context, m Member, id int64) (Comment, error) {
	return s.Message(ctx, m, id)
}

// noteThread finds (or starts) the conversation of an agenda item's notes:
// titled after the item's topic, or "Repetitienotities" on a song item.
// noteThreadTitle: the stored title of an agenda item's notes without a
// topic (Overleg shows it; search names such a note in the reader's language).
const noteThreadTitle = "Repetitienotities"

func (s *Store) noteThread(ctx context.Context, m Member, c Message) (int64, error) {
	ws := m.Workspace.ID
	if _, err := s.Event(ctx, ws, c.Event); err != nil {
		return 0, err
	}
	if err := s.checkSong(ctx, ws, c.Song); err != nil {
		return 0, err
	}
	find := func() (int64, error) {
		var id int64
		err := s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE workspace_id = ? AND event_id = ? AND item = ?`, ws, c.Event, c.Item).Scan(&id)
		return id, err
	}
	id, err := find()
	if !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	title := noteThreadTitle
	if c.Song == 0 {
		var topic sql.NullString
		s.DB.QueryRowContext(ctx, `SELECT json_extract(j.value, '$.topic') FROM agendas a, json_each(a.body_json, '$.items') j
			WHERE a.event_id = ? AND json_extract(j.value, '$.id') = ?`, c.Event, c.Item).Scan(&topic)
		if topic.String != "" {
			title = topic.String
		}
	}
	at := nowMS()
	if _, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO conversations(scope, workspace_id, title, song_id, section, event_id, item, created_by, created_at, last_at)
		VALUES ('band',?,?,?,?,?,?,?,?,?)`, ws, title, nullable(c.Song), c.Section, c.Event, c.Item, m.ID, at, at); err != nil {
		return 0, err
	}
	return find()
}

// AddMessage stores a message by m in conversation c.Conv. An agenda note
// (Event + Item, no Conv) goes to the item's conversation, which it starts if
// need be. A reply to a reply becomes a reply to its root (one level).
func (s *Store) AddMessage(ctx context.Context, m Member, c Message) (Message, error) {
	if c.Conv == 0 {
		if c.Event == 0 || c.Item == "" {
			return Message{}, ErrNotFound
		}
		id, err := s.noteThread(ctx, m, c)
		if err != nil {
			return Message{}, err
		}
		c.Conv = id
	}
	conv, err := s.Conv(ctx, m, c.Conv)
	if err != nil {
		return Message{}, err
	}
	if conv.Archived != 0 {
		return Message{}, ErrConflict
	}
	if c.Parent != 0 {
		var pconv int64
		var root sql.NullInt64
		var pat, pend sql.NullFloat64
		if err := s.DB.QueryRowContext(ctx, `SELECT conversation_id, parent_id, at, at_end FROM messages WHERE id = ?`, c.Parent).Scan(&pconv, &root, &pat, &pend); err != nil || pconv != c.Conv {
			return Message{}, ErrBadParent
		}
		if root.Valid && conv.Scope != ScopePlein {
			c.Parent = root.Int64
			s.DB.QueryRowContext(ctx, `SELECT at, at_end FROM messages WHERE id = ?`, c.Parent).Scan(&pat, &pend)
		}
		if conv.Recording != 0 && pat.Valid { // a reply to a timed comment sits at its time
			c.At, c.End = &pat.Float64, nil
			if pend.Valid {
				c.End = &pend.Float64
			}
		}
	}
	if c.Section == "" {
		c.Section = conv.Section
	}
	at := nowMS()
	var atv, endv any
	if c.At != nil {
		atv = *c.At
	}
	if c.End != nil {
		endv = *c.End
	}
	asBand := c.AsBand && (conv.Scope == ScopePlein || conv.Scope == ScopeKanaal)
	// The band context: a band's own conversation, a space, a post as the
	// band and anything with a card (band material). A Gesprek and a
	// person's own plein post have none (route C): they stay the person's
	// when the band they wrote from goes, and need no band to be written.
	// A channel post and its replies always keep the band written from.
	var ws any = nullable(m.Workspace.ID)
	if personScope(conv.Scope) && !asBand && len(c.Card) == 0 {
		ws = nil
	}
	acct := s.accountOf(ctx, m)
	label := m.DisplayName
	if label == "" && conv.Scope == ScopeDirect {
		label = s.directName(ctx, conv.ID, acct)
	}
	if c.Announce {
		// A Mededeling: a band channel, a lid or invaller, the brake (announce.go).
		if !CanAnnounce(conv, m) || c.Parent != 0 {
			return Message{}, ErrForbidden
		}
		if s.NextAnnounce(ctx, m) != 0 {
			return Message{}, ErrAnnounceBrake
		}
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO messages(conversation_id, workspace_id, author_id, author_account, author_label, parent_id, body, card_json, at, at_end, section, event_id, item, created_at, updated_at, as_band, announce, anchor_json, role, second_json)
		SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
        WHERE ?=0 OR EXISTS(SELECT 1 FROM conversations v JOIN pleinen p ON p.space_id=v.space_id
          WHERE v.id=? AND p.id=? AND p.state='open' AND v.archived_at IS NULL)`, c.Conv, ws, nullable(m.ID), nullable(acct), label, nullable(c.Parent), c.Body, string(c.Card), atv, endv, c.Section, nullable(c.Event), c.Item, at, at, asBand, c.Announce, string(c.Anchor), c.Role, string(c.Second), conv.Plein, c.Conv, conv.Plein)
	if err != nil {
		return Message{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Message{}, ErrConflict
	} // moved or locked while composing
	id, _ := res.LastInsertId()
	if _, err := s.DB.ExecContext(ctx, `UPDATE conversations SET last_at = max(last_at, ?) WHERE id = ?`, at, c.Conv); err != nil {
		return Message{}, err
	}
	s.MarkRead(ctx, m, c.Conv) // my own message doesn't make it unread for me
	return s.Message(ctx, m, id)
}

// AddComment is AddMessage under its old name.
func (s *Store) AddComment(ctx context.Context, m Member, c Comment) (Comment, error) {
	return s.AddMessage(ctx, m, c)
}

// ErrBadParent: a reply to a message that is not in the same conversation.
var ErrBadParent = errors.New("bad parent")

func (s *Store) checkTopicLock(ctx context.Context, id int64) error {
	var locked bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE id=? AND plein_id IS NOT NULL AND archived_at IS NOT NULL)`, id).Scan(&locked); err != nil {
		return err
	}
	if locked {
		return ErrConflict
	}
	return nil
}

// own loads message id for m (who must be able to read it) and checks m wrote it.
func (s *Store) own(ctx context.Context, m Member, id int64) (Message, error) {
	c, err := s.Message(ctx, m, id)
	if err != nil {
		return c, err
	}
	if !c.Mine || c.Deleted {
		if c.Deleted {
			return c, ErrNotFound
		}
		return c, ErrForbidden
	}
	return c, s.checkTopicLock(ctx, c.Conv)
}

// EditMessage changes the text of m's own message.
func (s *Store) EditMessage(ctx context.Context, m Member, id int64, body string) (Message, error) {
	if _, err := s.own(ctx, m, id); err != nil {
		return Message{}, err
	}
	at := nowMS()
	if _, err := s.DB.ExecContext(ctx, `UPDATE messages SET body = ?, edited_at = ?, updated_at = ? WHERE id = ?`, body, at, at, id); err != nil {
		return Message{}, err
	}
	return s.Message(ctx, m, id)
}

// EditComment is EditMessage under its old name.
func (s *Store) EditComment(ctx context.Context, m Member, id int64, body string) (Comment, error) {
	return s.EditMessage(ctx, m, id, body)
}

// DeleteMessage blanks m's own message (text, card and reactions go; the row
// stays so replies keep their place and live pages learn it is gone).
func (s *Store) DeleteMessage(ctx context.Context, m Member, id int64) (Message, error) {
	c, err := s.own(ctx, m, id)
	if err != nil {
		return c, err
	}
	at := nowMS()
	if _, err := s.DB.ExecContext(ctx, `UPDATE messages SET body = '', card_json = '', deleted = 1, updated_at = ? WHERE id = ?`, at, id); err != nil {
		return c, err
	}
	s.DB.ExecContext(ctx, `DELETE FROM message_reactions WHERE message_id = ?`, id)
	s.DB.ExecContext(ctx, `DELETE FROM notices WHERE message_id = ?`, id)
	s.DB.ExecContext(ctx, `DELETE FROM scene_notices WHERE message_id = ?`, id)
	// A reply that goes makes its parent go too when that was deleted and has no replies left.
	if c.Parent != 0 {
		s.DB.ExecContext(ctx, `UPDATE messages SET updated_at = ? WHERE id = ? AND deleted = 1`, at, c.Parent)
	}
	return c, nil
}

// DeleteComment is DeleteMessage under its old name.
func (s *Store) DeleteComment(ctx context.Context, m Member, id int64) error {
	_, err := s.DeleteMessage(ctx, m, id)
	return err
}

// React adds (on) or removes m's reaction key on a message m can read.
func (s *Store) React(ctx context.Context, m Member, id int64, key string, on bool) (Message, error) {
	c, err := s.Message(ctx, m, id)
	if err != nil {
		return c, err
	}
	if c.Deleted {
		return c, ErrNotFound
	}
	if err := s.checkTopicLock(ctx, c.Conv); err != nil {
		return c, err
	}
	at := nowMS()
	acct := s.accountOf(ctx, m)
	if m.ID == 0 && acct == 0 {
		return c, ErrForbidden
	}
	if on { // once per person, whichever band they react from, or none (member NULL: the person, ownership step 4)
		_, err = s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO message_reactions(message_id, member_id, account_id, reaction, at, label)
			SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM message_reactions WHERE message_id = ?1 AND reaction = ?4 AND account_id = ?3)`, id, nullable(m.ID), nullable(acct), key, at, m.DisplayName)
	} else {
		old := key
		for k, e := range LegacyReactions {
			if e == key {
				old = k
			}
		}
		_, err = s.DB.ExecContext(ctx, `DELETE FROM message_reactions WHERE message_id = ? AND (member_id = ? OR account_id = ?) AND reaction IN (?, ?)`, id, m.ID, acct, key, old)
	}
	if err != nil {
		return c, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE messages SET updated_at = ? WHERE id = ?`, at, id); err != nil {
		return c, err
	}
	return s.Message(ctx, m, id)
}

// MarkPromoted records that revision rev of the note's song took the note in.
// Anyone in the band may promote a note (it is a normal song edit). A take's
// remark is about the take's song. A top-level remark is Klaar from then on
// (Op het blad zetten, G25 B4): its pen mark gives way to the kanttekening.
func (s *Store) MarkPromoted(ctx context.Context, m Member, id, rev int64) (Comment, error) {
	c, err := s.Message(ctx, m, id)
	if err != nil {
		return c, err
	}
	song := s.RemarkSong(ctx, m, c)
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM revisions r JOIN songs sg ON sg.id = r.song_id WHERE r.id = ? AND (sg.id = ?2 OR sg.version_of = ?2) AND sg.workspace_id = ?)`,
		rev, song, m.Workspace.ID).Scan(&ok); err != nil {
		return c, err
	}
	if song == 0 || !ok {
		return c, ErrConflict
	}
	now := nowMS()
	if _, err := s.DB.ExecContext(ctx, `UPDATE messages SET promoted_rev = ?1, updated_at = ?2,
		done_at = CASE WHEN parent_id IS NULL THEN coalesce(done_at, ?2) ELSE done_at END,
		done_by = CASE WHEN parent_id IS NULL AND done_at IS NULL THEN ?3 ELSE done_by END WHERE id = ?4`, rev, now, nullable(m.ID), id); err != nil {
		return c, err
	}
	return s.Message(ctx, m, id)
}

// ---------- mentions ----------

// Mentions finds "@Name" in body for the given people: the longest name that
// follows an @ (case-insensitive) and is not followed by a letter or digit.
// Names may contain spaces ("@Anna de Vries"). The same rule is in the app
// (web/src/app/convtext.ts), which highlights them.
func Mentions(body string, people []Person) []int64 {
	type cand struct {
		name []rune
		id   int64
	}
	cs := make([]cand, 0, len(people))
	for _, p := range people {
		if n := []rune(strings.ToLower(strings.TrimSpace(p.Name))); len(n) > 0 {
			cs = append(cs, cand{n, p.ID})
		}
	}
	sort.SliceStable(cs, func(i, j int) bool { return len(cs[i].name) > len(cs[j].name) })
	text := []rune(strings.ToLower(body))
	seen := map[int64]bool{}
	var out []int64
	for i := 0; i < len(text); i++ {
		if text[i] != '@' || (i > 0 && (unicode.IsLetter(text[i-1]) || unicode.IsDigit(text[i-1]))) {
			continue
		}
		for _, c := range cs {
			end := i + 1 + len(c.name)
			if end > len(text) || string(text[i+1:end]) != string(c.name) {
				continue
			}
			if end < len(text) && (unicode.IsLetter(text[end]) || unicode.IsDigit(text[end])) {
				continue
			}
			if !seen[c.id] {
				seen[c.id] = true
				out = append(out, c.id)
			}
			i = end - 1
			break
		}
	}
	return out
}

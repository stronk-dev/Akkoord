package store

import (
	"context"
	"database/sql"
	"errors"
	"sort"
)

// LiveChatRoom is resolved from the current audience on each request. Host and
// viewer are account IDs and never part of a chat response. Until is Unix time.
type LiveChatRoom struct {
	Kind                              string
	ID, Host, Until, Organiser        int64
	Event, Band                       int64 // a stream of a night: its event and band (moderators picked before the show)
	ReleaseUpdatedAt                  int64 // audience snapshot for release writes, milliseconds
	Manager, Closed, Public, Disabled bool
	Kijk                              bool // kijklinks read along (E79)
}

type LiveChatMessage struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Body      string `json:"body"`
	At        int64  `json:"at"`
	Mine      bool   `json:"mine,omitempty"`
	Host      bool   `json:"host,omitempty"`
	Moderator bool   `json:"moderator,omitempty"`
	Candidate bool   `json:"candidate,omitempty"`
	Account   int64  `json:"-"`
}
type ChatPerson struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}
type LiveChat struct {
	Enabled    bool              `json:"enabled"`
	Slow       bool              `json:"slow"`
	Closed     bool              `json:"closed"`
	Public     bool              `json:"public"`
	Kijk       bool              `json:"kijk,omitempty"` // kijklink holders read along (E79)
	Manager    bool              `json:"manager"`
	Moderate   bool              `json:"moderate"`
	Blocked    bool              `json:"blocked"`
	Wait       int64             `json:"wait"`
	Muted      bool              `json:"muted"`
	Messages   []LiveChatMessage `json:"messages"`
	Moderators []ChatPerson      `json:"moderators,omitempty"`
	// Picked before the show in the night's Live settings: changed there,
	// not from the chat (shown to the manager only).
	Ahead []ChatPerson `json:"ahead,omitempty"`
}
type LiveChatAction struct {
	Action string `json:"action"`
	ID     int64  `json:"id"` // message id, or the assignment id for removing a moderator
	Body   string `json:"body"`
}

var ErrChatWait = errors.New("chat slow mode")

const chatVisible = `c.body<>'' AND NOT EXISTS (
 SELECT 1 FROM person_blocks p WHERE (p.account_id=?1 AND p.blocked_account=c.account)
 OR (p.blocked_account=?1 AND p.account_id=c.account))`

func (s *Store) LiveChat(ctx context.Context, r LiveChatRoom, viewer int64) (v LiveChat, err error) {
	now := s.clock()
	v = LiveChat{Enabled: !r.Disabled, Closed: r.Closed, Public: r.Public, Kijk: r.Kijk && !r.Public, Manager: r.Manager || viewer == r.Host, Messages: []LiveChatMessage{}}
	v.Moderate = v.Manager
	var room, until, last int64
	var mod bool
	ahead, err := eventModerators(ctx, s.DB, r.Event, r.Band, r.Organiser)
	if err != nil {
		return
	}
	// A moderator picked before the show has rights from the first second,
	// also before anyone wrote and the room exists.
	_, mod = ahead[viewer]
	lids, err := bandLids(ctx, s.DB, r.Band)
	if err != nil {
		return
	}
	mod = mod || lids[viewer]
	var assigned bool
	err = s.DB.QueryRowContext(ctx, `SELECT coalesce(r.id,0),coalesce(r.enabled,?5),coalesce(r.slow,0),
 EXISTS(SELECT 1 FROM live_moderators WHERE room=r.id AND account=?1),
 EXISTS(SELECT 1 FROM live_chat_blocks WHERE host=?2 AND account=?1),
 coalesce((SELECT until_at FROM live_mutes WHERE room=r.id AND account=?1),0),
 coalesce((SELECT at FROM live_chat WHERE room=r.id AND account=?1 ORDER BY id DESC LIMIT 1),0)
 FROM (SELECT 1) LEFT JOIN live_rooms r ON r.owner_kind=?3 AND r.owner_id=?4`, viewer, r.Host, r.Kind, r.ID, v.Enabled).Scan(&room, &v.Enabled, &v.Slow, &assigned, &v.Blocked, &until, &last)
	mod = mod || assigned
	v.Moderate = v.Manager || mod && !v.Blocked
	if v.Manager {
		v.Ahead = make([]ChatPerson, 0, len(ahead))
		for _, p := range ahead {
			v.Ahead = append(v.Ahead, ChatPerson{ID: p.ID, Name: p.Name})
		}
		sort.Slice(v.Ahead, func(i, j int) bool { return v.Ahead[i].ID < v.Ahead[j].ID })
		if len(v.Ahead) == 0 {
			v.Ahead = nil
		}
	}
	if err != nil || room == 0 {
		return
	}
	v.Muted = until > now
	v.Wait = max(0, until-now)
	if v.Slow {
		v.Wait = max(v.Wait, last+30-now)
	}
	if v.Manager {
		rows, e := s.DB.QueryContext(ctx, `SELECT id,name FROM live_moderators WHERE room=? ORDER BY id`, room)
		if e != nil {
			return v, e
		}
		v.Moderators, err = chatPeople(rows)
		if err != nil {
			return
		}
	}
	// No unbounded transcript on a busy stream. A fresh window also removes
	// moderated messages and reflects new personal blocks without tombstones.
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id,c.name,c.body,c.at,c.account,
 EXISTS(SELECT 1 FROM live_moderators m WHERE m.room=c.room AND m.account=c.account)
 FROM live_chat c WHERE c.room=?2 AND `+chatVisible+` ORDER BY c.id DESC LIMIT 80`, viewer, room)
	if err != nil {
		return v, err
	}
	defer rows.Close()
	seen := map[int64]bool{}
	for rows.Next() {
		var x LiveChatMessage
		if err = rows.Scan(&x.ID, &x.Name, &x.Body, &x.At, &x.Account, &x.Moderator); err != nil {
			return
		}
		if _, ok := ahead[x.Account]; ok || lids[x.Account] {
			x.Moderator = true
		}
		x.Mine = x.Account == viewer
		x.Host = x.Account == r.Host || x.Account == r.Organiser
		// Only mark the most recent contribution from each candidate. There is
		// no stable speaker handle for correlating different events or aliases.
		x.Candidate = v.Manager && !x.Mine && !x.Host && !x.Moderator && !seen[x.Account]
		seen[x.Account] = true
		v.Messages = append(v.Messages, x)
	}
	return v, rows.Err()
}

func chatPeople(rows *sql.Rows) ([]ChatPerson, error) {
	defer rows.Close()
	out := []ChatPerson{}
	for rows.Next() {
		var p ChatPerson
		if err := rows.Scan(&p.ID, &p.Name); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
func (s *Store) LiveChatBlocks(ctx context.Context, host int64) ([]ChatPerson, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,name FROM live_chat_blocks WHERE host=? ORDER BY id DESC`, host)
	if err != nil {
		return nil, err
	}
	return chatPeople(rows)
}
func (s *Store) UnblockLiveChat(ctx context.Context, host, id int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM live_chat_blocks WHERE host=? AND id=?`, host, id)
	return err
}

// Resolve a candidate or report from what the caller can see. The caller
// separately checks current access to the returned room before any action.
func (s *Store) ChatTarget(ctx context.Context, viewer, id int64) (kind string, owner int64, x LiveChatMessage, err error) {
	x.ID = id
	err = s.DB.QueryRowContext(ctx, `SELECT r.owner_kind,r.owner_id,c.account,c.name,c.body,c.at FROM live_chat c
 JOIN live_rooms r ON c.room=r.id WHERE c.id=?2 AND `+chatVisible, viewer, id).Scan(&kind, &owner, &x.Account, &x.Name, &x.Body, &x.At)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

func (s *Store) ChangeLiveChat(ctx context.Context, r LiveChatRoom, viewer int64, name string, a LiveChatAction) error {
	if viewer == 0 || r.Host == 0 || r.ID <= 0 {
		return ErrForbidden
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		now := s.clock()
		if r.Until != 0 && r.Until <= now {
			return ErrNotFound
		}
		if r.Closed && a.Action != "remove" {
			return ErrForbidden
		}
		if r.Kind == "release" {
			// The release may have changed audience, been withdrawn or
			// reached the end while a post was in flight.
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM releases x WHERE x.id=?
                AND x.premiere=1 AND x.release_at IS NULL AND x.updated_at=? AND x.state='live'
                AND x.mod_hidden=0 AND NOT EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=x.id)
                AND coalesce(x.premiere_host,x.account_id)=? AND (x.premiere_until>? OR ?))`,
				r.ID, r.ReleaseUpdatedAt, r.Host, nowMS(), a.Action == "remove").Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrNotFound
			}
		}
		if r.Kind == "stream" && !r.Closed {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM live_streams WHERE id=? AND streamer=? AND state IN ('live','interrupted') AND NOT trial)`, r.ID, r.Host).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrNotFound
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO live_rooms(owner_kind,owner_id,enabled,expires_at) VALUES(?,?,?,?) ON CONFLICT(owner_kind,owner_id) DO NOTHING`, r.Kind, r.ID, !r.Disabled, r.Until)
		if err != nil {
			return err
		}
		ahead, err := eventModerators(ctx, tx, r.Event, r.Band, r.Organiser)
		if err != nil {
			return err
		}
		var room int64
		var enabled, slow, mod, blocked, muted bool
		err = tx.QueryRowContext(ctx, `SELECT r.id,r.enabled,r.slow,
 EXISTS(SELECT 1 FROM live_moderators WHERE room=r.id AND account=?1),
 EXISTS(SELECT 1 FROM live_chat_blocks WHERE host=?2 AND account=?1),
 EXISTS(SELECT 1 FROM live_mutes WHERE room=r.id AND account=?1 AND until_at>?5)
 FROM live_rooms r WHERE owner_kind=?3 AND owner_id=?4`, viewer, r.Host, r.Kind, r.ID, now).Scan(&room, &enabled, &slow, &mod, &blocked, &muted)
		if err != nil {
			return err
		}
		lids, err := bandLids(ctx, tx, r.Band)
		if err != nil {
			return err
		}
		if _, ok := ahead[viewer]; ok || lids[viewer] {
			mod = true
		}
		manager := viewer == r.Host || r.Manager
		if blocked || muted {
			return ErrForbidden
		}
		if a.Action == "post" {
			if !enabled {
				return ErrForbidden
			}
			if name == "" || a.Body == "" {
				return ErrBadChoice
			}
			if slow {
				var recent bool
				if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM live_chat WHERE room=? AND account=? AND at>?)`, room, viewer, now-30).Scan(&recent); err != nil {
					return err
				}
				if recent {
					return ErrChatWait
				}
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO live_chat(room,account,name,body,at) VALUES(?,?,?,?,?)`, room, viewer, name, a.Body, now)
			return err
		}
		if !manager && !mod {
			return ErrForbidden
		}
		switch a.Action {
		case "enable", "disable":
			if !manager {
				return ErrForbidden
			}
			_, err = tx.ExecContext(ctx, `UPDATE live_rooms SET enabled=? WHERE id=?`, a.Action == "enable", room)
			if err == nil && r.Kind == "stream" {
				_, err = tx.ExecContext(ctx, `UPDATE live_streams SET chat=? WHERE id=?`, a.Action == "enable", r.ID)
			}
			return err
		case "slow", "normal":
			_, err = tx.ExecContext(ctx, `UPDATE live_rooms SET slow=? WHERE id=?`, a.Action == "slow", room)
			return err
		case "unassign":
			if !manager {
				return ErrForbidden
			}
			_, err = tx.ExecContext(ctx, `DELETE FROM live_moderators WHERE id=? AND room=?`, a.ID, room)
			return err
		}
		var target int64
		var who string
		var assigned bool
		err = tx.QueryRowContext(ctx, `SELECT c.account,c.name,EXISTS(SELECT 1 FROM live_moderators WHERE room=c.room AND account=c.account)
 FROM live_chat c WHERE c.room=?2 AND c.id=?3 AND `+chatVisible, viewer, room, a.ID).Scan(&target, &who, &assigned)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if a.Action == "remove" {
			_, err = tx.ExecContext(ctx, `UPDATE live_chat SET body='' WHERE id=? AND room=?`, a.ID, room)
			return err
		}
		if _, ok := ahead[target]; ok || lids[target] {
			assigned = true
		}
		if target == r.Host || target == viewer || assigned {
			return ErrForbidden
		}
		switch a.Action {
		case "assign":
			if !manager {
				return ErrForbidden
			}
			var ok bool
			// Picks before the show and appointments share one cap.
			err = tx.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM live_moderators WHERE room=?1)+?5<?6
 AND NOT EXISTS(SELECT 1 FROM live_chat_blocks WHERE host=?2 AND account=?3)
 AND NOT EXISTS(SELECT 1 FROM live_mutes WHERE room=?1 AND account=?3 AND until_at>?4)`, room, r.Host, target, now, len(ahead), MaxModerators).Scan(&ok)
			if err != nil {
				return err
			}
			if !ok {
				return ErrConflict
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO live_moderators(room,account,name) VALUES(?,?,?)`, room, target, who)
		case "mute":
			_, err = tx.ExecContext(ctx, `INSERT INTO live_mutes VALUES(?,?,?) ON CONFLICT(room,account) DO UPDATE SET until_at=excluded.until_at`, room, target, now+600)
		case "block":
			_, err = tx.ExecContext(ctx, `INSERT INTO live_chat_blocks(host,account,name) VALUES(?,?,?) ON CONFLICT DO NOTHING`, r.Host, target, who)
		default:
			return ErrBadChoice
		}
		return err
	})
}

// Recording retention follows the actual replay objects, including their
// removal. An unrecorded broadcast gets seven days from the end of the show.
func (s *Store) PurgeLiveChat(ctx context.Context) error {
	now := s.clock()
	_, err := s.DB.ExecContext(ctx, `DELETE FROM live_rooms WHERE (expires_at>0 AND expires_at<=?1)
 OR (owner_kind='stream' AND EXISTS(
 SELECT 1 FROM live_streams s WHERE s.id=owner_id AND s.state='ended' AND s.stopped_at>0 AND s.stopped_at<=?1-604800
 AND NOT EXISTS (SELECT 1 FROM live_recordings p JOIN fw_objects f ON p.object_id=f.id WHERE p.stream_id=s.id AND f.state IN ('pending','ready'))))`, now)
	return err
}

// bandLids: at a stream of a band every lid of that band moderates its chat,
// beside the streamer, the organiser and the moderators (outside their cap).
func bandLids(ctx context.Context, q queryer, band int64) (map[int64]bool, error) {
	out := map[int64]bool{}
	if band <= 0 {
		return out, nil
	}
	rows, err := q.QueryContext(ctx, `SELECT account_id FROM members WHERE workspace_id=? AND tier='lid' AND removed_at IS NULL AND account_id IS NOT NULL`, band)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var a int64
		if err := rows.Scan(&a); err != nil {
			return nil, err
		}
		out[a] = true
	}
	return out, rows.Err()
}

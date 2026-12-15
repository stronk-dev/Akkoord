package store

import (
	"context"
	"database/sql"
	"strings"
)

// In-app notices only (no push, no email): someone mentioned you or replied
// to you, a band shared something into a space you are in, a band asked to
// connect, a band joined a space. Each notice points at what it is about and
// is re-checked against the audience rule when listed, so a notice never
// reveals a conversation its member can no longer read.

// Notice is one entry of the notice list.
type Notice struct {
	ID         int64  `json:"id"`
	Kind       string `json:"kind"` // mention | reply | share | connect | space
	At         int64  `json:"at"`
	Read       bool   `json:"read"`
	By         string `json:"by,omitempty"`
	Band       string `json:"band,omitempty"` // the other band (connect, space, share)
	Conv       int64  `json:"conv,omitempty"`
	ConvTitle  string `json:"conv_title,omitempty"`
	Space      int64  `json:"space,omitempty"`
	SpaceName  string `json:"space_name,omitempty"`
	Message    int64  `json:"message,omitempty"`
	Excerpt    string `json:"excerpt,omitempty"`
	Connection int64  `json:"connection,omitempty"`
	State      string `json:"state,omitempty"` // a connection's state
}

func (s *Store) addNotice(ctx context.Context, member int64, kind string, by int64, refs map[string]int64) {
	cols, ph, args := []string{"member_id", "kind", "by_member", "created_at"}, []string{"?", "?", "?", "?"}, []any{member, kind, nullable(by), nowMS()}
	for _, k := range []string{"conversation_id", "message_id", "connection_id", "space_id"} {
		if v := refs[k]; v != 0 {
			cols, ph, args = append(cols, k), append(ph, "?"), append(args, v)
		}
	}
	s.DB.ExecContext(ctx, `INSERT INTO notices(`+strings.Join(cols, ",")+`) VALUES (`+strings.Join(ph, ",")+`)`, args...)
}

// notifyWorkspace notifies every active member of band ws.
func (s *Store) notifyWorkspace(ctx context.Context, ws int64, kind string, by int64, refs map[string]int64) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL`, ws)
	if err != nil {
		return
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	for _, id := range ids {
		s.addNotice(ctx, id, kind, by, refs)
	}
}

// notifyBands notifies the members of every band in a space except m's own.
func (s *Store) notifyBands(ctx context.Context, space int64, m Member, kind string, refs map[string]int64) {
	bands, err := s.SpaceBands(ctx, space)
	if err != nil {
		return
	}
	for _, b := range bands {
		if b != m.Workspace.ID {
			s.notifyWorkspace(ctx, b, kind, m.ID, refs)
		}
	}
}

// NotifyMessage records the notices a new message causes: mentions of people
// who can read it, a reply to someone else's message, and in a space a shared
// card for the other bands. Returns who got one (for live pings).
func (s *Store) NotifyMessage(ctx context.Context, m Member, c Conv, msg Message, people []Person) []int64 {
	refs := map[string]int64{"conversation_id": c.ID, "message_id": msg.ID}
	if c.Space != 0 {
		refs["space_id"] = c.Space
	}
	done := map[int64]bool{m.ID: true}
	var out []int64
	for _, id := range Mentions(msg.Body, people) {
		if !done[id] {
			done[id] = true
			s.addNotice(ctx, id, "mention", m.ID, refs)
			out = append(out, id)
		}
	}
	if msg.Parent != 0 {
		var author sql.NullInt64
		s.DB.QueryRowContext(ctx, `SELECT author_id FROM messages WHERE id = ?`, msg.Parent).Scan(&author)
		if author.Valid && !done[author.Int64] {
			for _, p := range people { // only someone who can still read it
				if p.ID == author.Int64 {
					done[p.ID] = true
					s.addNotice(ctx, p.ID, "reply", m.ID, refs)
					out = append(out, p.ID)
				}
			}
		}
	}
	if c.Space != 0 && len(msg.Card) > 0 {
		for _, p := range people {
			if !done[p.ID] && p.Band != "" {
				var ws int64
				s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM members WHERE id = ?`, p.ID).Scan(&ws)
				if ws != m.Workspace.ID {
					done[p.ID] = true
					s.addNotice(ctx, p.ID, "share", m.ID, refs)
					out = append(out, p.ID)
				}
			}
		}
	}
	return out
}

// Notices lists m's newest notices (at most 60), dropping any whose
// conversation m can no longer read.
func (s *Store) Notices(ctx context.Context, m Member) ([]Notice, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT n.id, n.kind, n.created_at, n.read_at IS NOT NULL, coalesce(bm.display_name, ''), coalesce(bw.name, ''),
		coalesce(n.conversation_id, 0), coalesce(n.space_id, 0), coalesce(sp.name, ''), coalesce(n.message_id, 0), coalesce(msg.body, ''), coalesce(msg.deleted, 0),
		coalesce(n.connection_id, 0), coalesce(bc.state, ''), coalesce(fw.name, '')
		FROM notices n LEFT JOIN members bm ON bm.id = n.by_member LEFT JOIN workspaces bw ON bw.id = bm.workspace_id
		LEFT JOIN spaces sp ON sp.id = n.space_id LEFT JOIN messages msg ON msg.id = n.message_id
		LEFT JOIN band_connections bc ON bc.id = n.connection_id LEFT JOIN workspaces fw ON fw.id = bc.from_ws
		WHERE n.member_id = ? ORDER BY n.id DESC LIMIT 60`, m.ID)
	if err != nil {
		return nil, err
	}
	var all []Notice
	for rows.Next() {
		var n Notice
		var del bool
		var from string
		if err := rows.Scan(&n.ID, &n.Kind, &n.At, &n.Read, &n.By, &n.Band, &n.Conv, &n.Space, &n.SpaceName, &n.Message, &n.Excerpt, &del,
			&n.Connection, &n.State, &from); err != nil {
			rows.Close()
			return nil, err
		}
		if del {
			n.Excerpt = ""
		}
		if r := []rune(n.Excerpt); len(r) > 120 {
			n.Excerpt = string(r[:120]) + "…"
		}
		if n.Kind == "connect" {
			n.Band = from
		}
		all = append(all, n)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []Notice{}
	for _, n := range all {
		if n.Conv != 0 {
			c, err := s.Conv(ctx, m, n.Conv)
			if err != nil {
				continue // gone, or no longer readable: say nothing
			}
			n.ConvTitle = c.Title
		}
		if n.Space != 0 {
			if ok, _ := s.InSpace(ctx, m.Workspace.ID, n.Space); !ok {
				continue
			}
		}
		if n.Kind != "connect" && n.Band == m.Workspace.Name {
			n.Band = ""
		}
		out = append(out, n)
	}
	return out, nil
}

// SeenNotices marks notices read: ids, or all of them when ids is empty.
func (s *Store) SeenNotices(ctx context.Context, m Member, ids []int64) error {
	if len(ids) == 0 {
		_, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE member_id = ? AND read_at IS NULL`, nowMS(), m.ID)
		return err
	}
	for _, id := range ids {
		if _, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE member_id = ? AND id = ? AND read_at IS NULL`, nowMS(), m.ID, id); err != nil {
			return err
		}
	}
	return nil
}

// SeenConvNotices marks m's notices about a conversation read (opening it reads them).
func (s *Store) SeenConvNotices(ctx context.Context, m Member, conv int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE member_id = ? AND conversation_id = ? AND read_at IS NULL`, nowMS(), m.ID, conv)
	return err
}

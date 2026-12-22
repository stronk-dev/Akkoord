package server

import (
	"cmp"
	"context"
	"slices"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A zero timestamp means the first frame. An untimed message has no timestamp.
// Post messages keep their own moderation, reporting and reply routes.
type discussionRow struct {
	ID     int64  `json:"id"`
	Parent int64  `json:"parent,omitempty"`
	At     *int64 `json:"at,omitempty"`
	Body   string `json:"body"`
	Name   string `json:"name"`
	Mine   bool   `json:"mine,omitempty"`
	Hidden bool   `json:"hidden,omitempty"`
	Post   int64  `json:"post,omitempty"`
	Page   string `json:"page,omitempty"`
	Root   bool   `json:"root,omitempty"`
	Answer bool   `json:"answer,omitempty"`
}

func (s *server) releaseDiscussion(ctx context.Context, m store.Member, c releaseCtx, comments []store.ReleaseComment) ([]discussionRow, error) {
	out := make([]discussionRow, 0, len(comments))
	for _, l := range comments {
		row := discussionRow{ID: l.ID, Parent: l.Parent, Body: l.Body, Name: l.Name, Mine: l.Mine, Hidden: l.Hidden}
		if !l.Plain {
			at := int64(l.At)
			row.At = &at
		}
		out = append(out, row)
	}
	// A release can be announced more than once, to different audiences.
	// Read each conversation through the same gate as the channel itself.
	rows, err := s.st.DB.QueryContext(ctx, `SELECT id FROM conversations WHERE scope='kanaal' AND release_id=?`, c.x.ID)
	if err != nil {
		return nil, err
	}
	var posts []int64
	for rows.Next() {
		var id int64
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		posts = append(posts, id)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	for _, id := range posts {
		conv, e := s.st.Conv(ctx, m, id)
		if e != nil || conv.Scope != store.ScopeKanaal || conv.Release != c.x.ID || conv.Band() != c.x.Band {
			continue
		}
		all, e := s.st.AllMessages(ctx, m, id)
		if e != nil {
			continue
		}
		root := s.st.PostRoot(ctx, id)
		page := store.PostPage(c.x.Band, id)
		if c.x.Account != 0 {
			page = musicianPath(c.card.ID) + "/bericht/" + strconv.FormatInt(id, 10)
		}
		for _, msg := range all {
			if msg.Deleted || msg.Moderated || msg.Blocked || msg.Hidden && !msg.Mine {
				continue
			}
			name := postLabel(msg)
			if msg.ID == root && (msg.AsBand || c.x.Account != 0) {
				if c.x.Account != 0 {
					name = c.card.Name
				} else {
					band, e := s.st.Band(ctx, c.x.Band)
					if e != nil {
						continue
					}
					name = band.Name
				}
			}
			out = append(out, discussionRow{ID: msg.ID, Body: msg.Body, Name: name, Mine: msg.Mine, Hidden: msg.Hidden, Post: id, Page: page, Root: msg.ID == root, Answer: msg.ID == root && s.st.MayReply(ctx, conv, m.Account)})
		}
	}
	// Both scopes are stored in messages. Its id also orders simultaneous sends.
	slices.SortFunc(out, func(a, b discussionRow) int { return cmp.Compare(a.ID, b.ID) })
	return out, nil
}

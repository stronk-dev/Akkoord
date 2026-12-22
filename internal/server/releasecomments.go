package server

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) releaseComments(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	m, ctx := member(r), r.Context()
	yes, owner := s.st.CanDiscuss(ctx, m.Account, c.x)
	if !yes {
		writeErr(w, 404, "not found")
		return
	}
	if m.DisplayName == "" {
		m.DisplayName = s.st.PersonName(ctx, m.Account)
	}
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		items, err := s.st.ReleaseComments(ctx, m, c.x)
		if err != nil {
			storeErr(w, err)
			return
		}
		if r.URL.Query().Get("all") == "1" {
			rows, err := s.releaseDiscussion(ctx, m, c, items)
			if err != nil {
				storeErr(w, err)
				return
			}
			writeJSON(w, 200, map[string]any{"items": rows, "name": m.DisplayName})
			return
		}
		writeJSON(w, 200, map[string]any{"items": items, "name": m.DisplayName})
	case http.MethodPost:
		var req struct {
			Plain  bool   `json:"plain"`
			At     *int64 `json:"at"`
			Parent int64  `json:"parent"`
			Body   string `json:"body"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		body, ok := cleanText(req.Body, store.ReplyMax)
		if !ok || strings.Contains(strings.ToLower(body), "@iedereen") {
			writeErr(w, 400, "invalid comment")
			return
		}
		duration := c.rec.Duration
		if c.x.Account != 0 {
			duration = c.take.Duration
		}
		var at int64
		if req.At != nil {
			at = *req.At
		}
		if req.Parent < 0 || req.Plain && (req.At != nil || req.Parent != 0) || !req.Plain && req.At == nil && req.Parent == 0 || at < 0 || at > int64(duration*1000) {
			writeErr(w, 400, "invalid position")
			return
		}
		if !s.allowReach(w, r, 0, "reply") || hasLink(body) && !s.allowReach(w, r, 0, "link") || !s.allowPost(w, m) {
			return
		}
		if !replyLimit.allow(m.Account, repliesPerHour, time.Hour) {
			channelTooMany(w)
			return
		}
		if s.cardQuote(ctx, m.Account, body) || c.x.Band != 0 && s.quotesAnySong(ctx, c.x.Band, body) || c.x.Account != 0 && s.cardQuote(ctx, c.x.Account, body) {
			refuseRelease(w, "lyrics")
			return
		}
		id, err := s.st.AddReleaseComment(ctx, m, c.x, body, req.At, req.Parent)
		if err != nil {
			storeErr(w, err)
			return
		}
		for _, acct := range s.st.NotifyReleaseComment(ctx, c.x, m.Account, id) {
			s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "notices"})
		}
		writeJSON(w, 201, map[string]int64{"id": id})
	case http.MethodPut, http.MethodDelete:
		id, err := strconv.ParseInt(r.PathValue("msg"), 10, 64)
		if err != nil || id <= 0 {
			writeErr(w, 400, "invalid comment")
			return
		}
		var req struct {
			Hide *bool `json:"hide"`
		}
		if r.Method == http.MethodPut {
			if !owner {
				writeErr(w, 403, "owner only")
				return
			}
			if !readJSON(w, r, &req) {
				return
			}
			if req.Hide == nil {
				writeErr(w, 400, "hide required")
				return
			}
		}
		if err = s.st.SetReleaseComment(ctx, m.Account, c.x, id, req.Hide); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func init() {
	reportKinds["release_comment"] = func(s *server, r *http.Request, id int64, earlier []int64) (reportTarget, error) {
		ctx, m := r.Context(), member(r)
		release, acct, err := s.st.ReleaseCommentTarget(ctx, id)
		if err != nil {
			return reportTarget{}, store.ErrNotFound
		}
		c, err := s.loadRelease(ctx, m, release)
		if err != nil || !c.visible() {
			return reportTarget{}, store.ErrNotFound
		}
		items, err := s.st.ReleaseComments(ctx, m, c.x)
		if err != nil {
			return reportTarget{}, err
		}
		// Neighbours are chosen explicitly from the same visible timeline.
		// Reconstruct from the release itself, never from supplied text or a
		// general conversation lookup.
		wanted := map[int64]bool{id: true}
		for _, i := range earlier {
			wanted[i] = true
		}
		if len(wanted) > 4 {
			return reportTarget{}, store.ErrBadChoice
		}
		t := reportTarget{Account: acct}
		var neighbours []store.ReleaseComment
		for _, x := range items {
			if x.Hidden {
				continue
			}
			neighbours = append(neighbours, x)
			if len(neighbours) > 4 {
				neighbours = neighbours[1:]
			}
			if x.ID == id {
				break
			}
		}
		for _, x := range neighbours {
			if !wanted[x.ID] {
				continue
			}
			if x.ID == id {
				t.Label = x.Name
			}
			text := x.Body
			if !x.Plain {
				sec := int64(x.At) / 1000
				text = fmt.Sprintf("[%d:%02d] %s", sec/60, sec%60, x.Body)
			}
			t.Snapshot = append(t.Snapshot, store.SnapItem{ID: x.ID, Who: x.Name, Text: text, At: x.CreatedAt * 1000, Reported: x.ID == id})
			delete(wanted, x.ID)
		}
		if len(wanted) > 0 {
			return reportTarget{}, store.ErrNotFound
		}
		return t, nil
	}
}

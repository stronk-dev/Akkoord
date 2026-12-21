package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A band's channel (DESIGN §7.0.5): a lid writes a post for the band; any
// signed-in account the post's audience admits replies at once, without a
// probation wait (links still wait). The band moderates: a lid hides a
// reply (Verborgen door de band), switches replies on, to the aanhang, or
// off in one tap, and blocks a person with the usual person block. Melden
// on a post or a reply is Melden on a message.
//
//	POST   /api/band/posts                    {body, audience, replies, release?, as_band} (lids)
//	PUT    /api/band/posts/{id}               {body?, replies?} (lids)
//	DELETE /api/band/posts/{id}               the post and its replies (lids)
//	GET    /api/band/posts/log                the channel log (lids)
//	GET    /api/posts/{id}                    one post with its replies, as the viewer may see it
//	POST   /api/posts/{id}/replies/{msg}/hide {hide, reason} (lids of the band)
//	POST   /api/convs/{id}/messages           {text}: a reply (talk.go → postReply)
//	GET    /api/directory/{id}/channel        the band's releases and posts (releases.go)
//
// Never on a post or a reply: counts of any kind (replies, readers,
// followers), and on a post as the band, the member who wrote it.

func (s *server) postRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/band/posts", s.auth(s.createPost))
	mux.Handle("PUT /api/band/posts/{id}", s.auth(s.putPost))
	mux.Handle("DELETE /api/band/posts/{id}", s.auth(s.deletePost))
	mux.Handle("GET /api/band/posts/log", s.auth(s.channelLog))
	mux.Handle("GET /api/posts/{id}", s.auth(s.getPost))
	mux.Handle("POST /api/posts/{id}/replies/{msg}/hide", s.auth(s.hideReply))
}

// Rate limits beyond the message limit (talk.go): a band writes at most
// postsPerDay posts a day, an account at most repliesPerHour replies an hour.
const (
	postsPerDay    = 20
	repliesPerHour = 30
)

// windowLimit counts events per key within a sliding window.
type windowLimit struct {
	mu sync.Mutex
	at map[int64][]time.Time
}

func (l *windowLimit) allow(key int64, n int, every time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.at == nil || len(l.at) > 10000 {
		l.at = map[int64][]time.Time{}
	}
	now := time.Now()
	keep := l.at[key][:0]
	for _, t := range l.at[key] {
		if now.Sub(t) < every {
			keep = append(keep, t)
		}
	}
	if len(keep) >= n {
		l.at[key] = keep
		return false
	}
	l.at[key] = append(keep, now)
	return true
}

var bandPostLimit, replyLimit windowLimit

func channelTooMany(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "600")
	writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "slow down", "limit": true})
}

// postView is a post as one viewer sees it.
type postView struct {
	Card     int64       `json:"card,omitempty"`
	ID       int64       `json:"id"`
	Band     int64       `json:"band"`
	BandName string      `json:"band_name"`
	Message  int64       `json:"message"` // the post's own message (Melden)
	Author   string      `json:"author"`  // "De Wolven" as the band, else "Naam · Band"
	AsBand   bool        `json:"as_band,omitempty"`
	Body     string      `json:"body"`
	Hidden   bool        `json:"hidden,omitempty"` // hidden by beheer after a report
	At       int64       `json:"at"`
	Edited   int64       `json:"edited_at,omitempty"`
	Audience string      `json:"audience"`
	Replies  string      `json:"replies"` // on | aanhang | off
	MayReply bool        `json:"may_reply"`
	Lid      bool        `json:"lid,omitempty"` // a lid of the band: edit, hide, switch replies
	Release  *postRelRef `json:"release,omitempty"`
	Page     string      `json:"page"`
	Public   string      `json:"public,omitempty"` // its page without an account, while it is public there (publicpost.go)
}

type postRelRef struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Page  string `json:"page"`
}

// replyView is a reply under a post.
type replyView struct {
	ID       int64  `json:"id"`
	Member   int64  `json:"member,omitempty"` // to block the person (not on your own)
	Author   string `json:"author"`
	Body     string `json:"body"`
	At       int64  `json:"at"`
	Edited   int64  `json:"edited_at,omitempty"`
	Mine     bool   `json:"mine,omitempty"`
	Hidden   bool   `json:"hidden,omitempty"`    // by the band (the author still sees the text)
	Reason   string `json:"reason,omitempty"`    // why, for its author
	Moderate bool   `json:"moderated,omitempty"` // hidden by beheer after a report
	Blocked  bool   `json:"blocked,omitempty"`   // its author is someone the viewer blocked
}

func postLabel(msg store.Message) string {
	if msg.Band != "" && !msg.AsBand {
		return msg.AuthorName + " · " + msg.Band
	}
	return msg.AuthorName
}

// postOut builds post c for viewer m (who can read it); root is its message.
func (s *server) postOut(ctx context.Context, m store.Member, c store.Conv, root store.Message, bandName string) postView {
	tiers, _ := s.st.AccountTiers(ctx, m.Account)
	v := postView{ID: c.ID, Band: c.Band(), BandName: bandName, Message: root.ID, Author: postLabel(root), AsBand: root.AsBand, Body: root.Body, Hidden: root.Moderated,
		At: root.CreatedAt, Edited: root.EditedAt, Audience: c.PostAudience, Replies: c.Replies, Lid: m.Workspace.ID == c.Band() && tierMay(tiers[c.Band()], ruleBeheer),
		MayReply: s.st.MayReply(ctx, c, m.Account), Page: store.PostPage(c.Band(), c.ID)}
	if root.AsBand {
		v.Author = bandName
	}
	if c.Band() != 0 && c.PostAudience == store.AudPublic {
		v.Public = s.publicPostPath(ctx, c.Band(), c.ID)
	}
	if c.Release != 0 {
		if x, err := s.st.ReleaseByID(ctx, c.Release); err == nil {
			v.Release = &postRelRef{ID: x.ID, Title: x.Title, Page: "/scene/bands/" + strconv.FormatInt(x.Band, 10) + "/r/" + strconv.FormatInt(x.ID, 10)}
		}
	}
	if c.Band() == 0 {
		owner := s.st.CardPostOwner(ctx, c.ID)
		card, _ := s.st.Card(ctx, owner)
		v.Lid, v.Card, v.BandName, v.Author = owner == m.Account, card.ID, card.Name, card.Name
		v.Page = musicianPath(card.ID) + "/bericht/" + strconv.FormatInt(c.ID, 10)
		if v.Release != nil {
			v.Release.Page = musicianPath(card.ID) + "/r/" + strconv.FormatInt(v.Release.ID, 10)
		}
		if v.Audience == store.AudPublic && !v.Hidden {
			if path := s.cardPublicPath(ctx, owner); path != "" && s.publicCardPostOK(ctx, owner, c.Release) {
				v.Public = path + "/bericht/" + strconv.FormatInt(c.ID, 10)
			}
		}
	}
	return v
}

// bandPosts: the posts of band ws that m may see, newest first (for the
// band's channel), at most limit.
func (s *server) bandPosts(ctx context.Context, m store.Member, ws int64, bandName string, limit int) []postView {
	ids, err := s.st.BandPostIDs(ctx, ws, 0, limit)
	out := []postView{}
	if err != nil {
		return out
	}
	for _, id := range ids {
		c, err := s.st.Conv(ctx, m, id)
		if err != nil {
			continue
		}
		root, err := s.st.Message(ctx, m, s.st.PostRoot(ctx, id))
		if err != nil {
			continue
		}
		out = append(out, s.postOut(ctx, m, c, root, bandName))
	}
	return out
}

// lidPost: post {id} of the caller's own band (lids only through lidOnly).
func (s *server) lidPost(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return 0, false
	}
	if member(r).Workspace.ID == 0 || s.st.PostWorkspace(r.Context(), id) != member(r).Workspace.ID {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, false
	}
	return id, true
}

// postText checks a post's text: length, the trust layer (frozen posts
// nothing, a new account no links), and no line of any of the band's songs
// in a post that leaves the band: one for everyone signed in, a public one,
// or one that announces a release (lyrics stay in the band, AGENTS rule 1).
func (s *server) postText(w http.ResponseWriter, r *http.Request, raw string, release int64, audience string) (string, bool) {
	body, ok := cleanText(raw, store.PostMax)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required, at most 2000 characters")
		return "", false
	}
	if !s.allowSocialText(w, r, body) {
		return "", false
	}
	wide := audience == store.AudPublic || audience == store.AudScene || release != 0
	if wide && s.quotesAnySong(r.Context(), member(r).Workspace.ID, body) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "no song text in a post", "lyrics": true})
		return "", false
	}
	return body, true
}

func (s *server) createPost(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	var req struct {
		Body     string `json:"body"`
		Audience string `json:"audience"`
		Replies  string `json:"replies"`
		Release  int64  `json:"release"`
		AsBand   bool   `json:"as_band"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Audience == "" {
		req.Audience = store.AudScene
	}
	if req.Replies == "" {
		req.Replies = store.RepliesOn
	}
	body, ok := s.postText(w, r, req.Body, req.Release, req.Audience)
	if !ok {
		return
	}
	if !bandPostLimit.allow(m.Workspace.ID, postsPerDay, 24*time.Hour) {
		channelTooMany(w)
		return
	}
	id, err := s.st.CreateChannelPost(ctx, m, store.ChannelPostIn{Body: body, Audience: req.Audience, Replies: req.Replies, Release: req.Release, AsBand: req.AsBand})
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "audience aanhang|scene|public, replies on|aanhang|off")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.postChanged(r, m.Workspace.ID, id)
	if req.Release == 0 {
		s.tellPostFollowers(ctx, m.Workspace.ID, id) // following.go
	}
	s.writePost(w, r, id, http.StatusCreated)
}

// writePost answers with post id as the caller sees it.
func (s *server) writePost(w http.ResponseWriter, r *http.Request, id int64, code int) {
	ctx, m := r.Context(), member(r)
	c, err := s.st.Conv(ctx, m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	root, err := s.st.Message(ctx, m, s.st.PostRoot(ctx, id))
	if err != nil {
		storeErr(w, err)
		return
	}
	b, _ := s.st.Band(ctx, c.Band())
	writeJSON(w, code, s.postOut(ctx, m, c, root, b.Name))
}

func (s *server) putPost(w http.ResponseWriter, r *http.Request) {
	id, ok := s.lidPost(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	var req struct {
		Body    *string `json:"body"`
		Replies *string `json:"replies"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Body != nil {
		c, err := s.st.Conv(ctx, m, id)
		if err != nil {
			storeErr(w, err)
			return
		}
		body, ok := s.postText(w, r, *req.Body, c.Release, c.PostAudience)
		if !ok {
			return
		}
		if err := s.st.EditPost(ctx, m.Workspace.ID, id, body); err != nil {
			storeErr(w, err)
			return
		}
	}
	if req.Replies != nil {
		if err := s.st.SetPostReplies(ctx, s.actor(r), m.Workspace.ID, id, *req.Replies); err != nil {
			storeErr(w, err)
			return
		}
	}
	s.postChanged(r, m.Workspace.ID, id)
	s.writePost(w, r, id, http.StatusOK)
}

func (s *server) deletePost(w http.ResponseWriter, r *http.Request) {
	id, ok := s.lidPost(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.DeletePost(r.Context(), s.actor(r), m.Workspace.ID, id); err != nil {
		storeErr(w, err)
		return
	}
	s.postChanged(r, m.Workspace.ID, id)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) channelLog(w http.ResponseWriter, r *http.Request) {
	log, err := s.st.ChannelLog(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"log": log})
}

// getPost: one post and its replies, as the caller may see them (404
// otherwise, the same as an unknown id).
func (s *server) getPost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	c, err := s.st.Conv(ctx, m, id)
	if err != nil || c.Scope != store.ScopeKanaal {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	all, err := s.st.AllMessages(ctx, m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	rootID := s.st.PostRoot(ctx, id)
	b, _ := s.st.Band(ctx, c.Band())
	var post postView
	replies := []replyView{}
	for _, msg := range all {
		if msg.ID == rootID {
			post = s.postOut(ctx, m, c, msg, b.Name)
			continue
		}
		if msg.Deleted {
			continue
		}
		v := replyView{ID: msg.ID, Member: msg.Author, Author: postLabel(msg), Body: msg.Body, At: msg.CreatedAt, Edited: msg.EditedAt,
			Mine: msg.Mine, Hidden: msg.Hidden && !msg.Moderated, Reason: msg.HiddenReason, Moderate: msg.Moderated, Blocked: msg.Blocked}
		if v.Mine {
			v.Member = 0
		}
		replies = append(replies, v)
	}
	if post.ID == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	s.st.MarkRead(ctx, m, id)
	writeJSON(w, http.StatusOK, map[string]any{"post": post, "replies": replies})
}

// hideReply {hide, reason}: a lid of the band hides a reply (or shows it again).
func (s *server) hideReply(w http.ResponseWriter, r *http.Request) {
	id, ok := s.lidPost(w, r)
	if !ok {
		return
	}
	msg, err := strconv.ParseInt(r.PathValue("msg"), 10, 64)
	if err != nil || msg <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	req := struct {
		Hide   *bool  `json:"hide"`
		Reason string `json:"reason"`
	}{}
	if !readJSON(w, r, &req) {
		return
	}
	hide := req.Hide == nil || *req.Hide
	reason, _ := cleanText(req.Reason, 300)
	m := member(r)
	if err := s.st.HideReply(r.Context(), s.actor(r), m.Workspace.ID, id, msg, hide, reason); err != nil {
		if errors.Is(err, store.ErrNotReply) {
			writeErr(w, http.StatusNotFound, "not a reply of this post")
			return
		}
		storeErr(w, err)
		return
	}
	s.postChanged(r, m.Workspace.ID, id)
	w.WriteHeader(http.StatusNoContent)
}

// quotesAnySong: does text hold a line (four words or more) of any of band
// ws's songs?
func (s *server) quotesAnySong(ctx context.Context, ws int64, text string) bool {
	if strings.TrimSpace(text) == "" {
		return false
	}
	for _, b := range s.st.SongBodies(ctx, ws) {
		if scat.QuotesLyrics(text, b, 4) {
			return true
		}
	}
	return false
}

// postReply: a reply under post c through POST /api/convs/{id}/messages.
// Any account that sees the post replies at once (no probation wait);
// frozen accounts do not, links wait out the probation, and the post's
// replies mode decides who besides the band's players may.
func (s *server) postReply(w http.ResponseWriter, r *http.Request, c store.Conv, text string) {
	ctx, m := r.Context(), member(r)
	if utf8.RuneCountInString(text) > store.ReplyMax {
		writeErr(w, http.StatusBadRequest, "a reply is at most 500 characters")
		return
	}
	if strings.Contains(strings.ToLower(text), "@iedereen") {
		writeErr(w, http.StatusBadRequest, "no @iedereen on a channel")
		return
	}
	if !s.st.MayReply(ctx, c, m.Account) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "replies are closed", "replies_off": true})
		return
	}
	if !s.allowReach(w, r, 0, "reply") || hasLink(text) && !s.allowReach(w, r, 0, "link") {
		return
	}
	if !s.allowPost(w, m) {
		return
	}
	if !replyLimit.allow(m.Account, repliesPerHour, time.Hour) {
		channelTooMany(w)
		return
	}
	out, err := s.st.AddMessage(ctx, m, store.Message{Conv: c.ID, Body: text, Parent: s.st.PostRoot(ctx, c.ID)})
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingTold(r, s.st.NotifyMessage(ctx, m, c, out, nil))
	s.postChanged(r, c.Band(), c.ID)
	writeJSON(w, http.StatusCreated, out)
}

// postChanged: the band's open channel pages and the writer's refetch.
func (s *server) postChanged(r *http.Request, ws, conv int64) {
	ev := liveEvent{Type: "changed", Topic: "talk", Path: "/api/posts/" + strconv.FormatInt(conv, 10), Client: clientID(r)}
	if ws != 0 {
		s.hub.publish(ws, ev)
	} else if owner := s.st.CardPostOwner(r.Context(), conv); owner != 0 {
		s.hub.publishAccount(owner, ev)
	}
	if a := member(r).Account; a != 0 {
		s.hub.publishAccount(a, ev)
	}
}

// channelEdit: an edit of one's own message on a channel (PUT
// /api/messages/{id}). A reply keeps the reply rules; the post itself is
// edited through PUT /api/band/posts/{id}. False: answered.
func (s *server) channelEdit(w http.ResponseWriter, r *http.Request, old store.Message, text string) bool {
	if old.Parent == 0 {
		writeErr(w, http.StatusBadRequest, "a post is edited with PUT /api/band/posts/{id}")
		return false
	}
	if utf8.RuneCountInString(text) > store.ReplyMax {
		writeErr(w, http.StatusBadRequest, "a reply is at most 500 characters")
		return false
	}
	return s.allowReach(w, r, 0, "reply") && (!hasLink(text) || s.allowReach(w, r, 0, "link"))
}

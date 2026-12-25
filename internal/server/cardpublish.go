package server

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) cardPublishRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/muzikanten/{id}/channel", s.auth(s.musicianChannel))
	mux.Handle("GET /api/me/posts/log", s.auth(s.musicianLog))
	mux.Handle("GET /api/me/releases", s.auth(s.myCardChannel))
	mux.Handle("GET /api/me/posts", s.auth(s.myCardChannel))
	mux.Handle("GET /api/me/numbers", s.auth(s.cardNumbers))
	mux.Handle("PUT /api/me/muzikantkaart/public", s.auth(s.putCardPage))
	mux.Handle("POST /api/me/releases", s.auth(s.saveCardRelease))
	mux.Handle("PUT /api/me/releases/{id}", s.auth(s.saveCardRelease))
	mux.Handle("PUT /api/me/releases/{id}/cover", s.auth(s.cardReleaseCover))
	mux.Handle("POST /api/me/posts", s.auth(s.saveCardPost))
	mux.Handle("PUT /api/me/posts/{id}", s.auth(s.saveCardPost))
	mux.Handle("DELETE /api/me/posts/{id}", s.auth(s.removeCardPost))
	mux.Handle("POST /api/me/posts/{id}/replies/{msg}/hide", s.auth(s.hideCardReply))
}

func musicianPath(card int64) string { return "/scene/muzikanten/" + strconv.FormatInt(card, 10) }

// A card belongs to a person. Switching the active band must not bypass
// that band's song text guard.
func (s *server) cardQuote(ctx context.Context, acct int64, fields ...string) bool {
	tiers, err := s.st.AccountTiers(ctx, acct)
	if err != nil {
		return true
	}
	text := strings.Join(fields, "\n")
	for ws := range tiers {
		if s.quotesAnySong(ctx, ws, text) {
			return true
		}
	}
	return false
}

func (s *server) cardPublicPath(ctx context.Context, acct int64) string {
	if s.publicOff || !s.st.MusicianPagesOn(ctx) || !s.st.CardChannelVisible(ctx, 0, acct) {
		return ""
	}
	p := s.st.CardPage(ctx, acct)
	if !p.On || p.Slug == "" {
		return ""
	}
	return "/muzikant/" + p.Slug
}

func (s *server) publicCardPostOK(ctx context.Context, acct, release int64) bool {
	if release == 0 {
		return true
	}
	x, err := s.st.ReleaseByID(ctx, release)
	return err == nil && x.Account == acct && x.OwnWork && x.Audience == store.AudPublic && s.st.ReleaseShownTo(ctx, 0, "", x)
}

func (s *server) putCardPage(w http.ResponseWriter, r *http.Request) {
	var req struct {
		store.CardPage
		Ask    *bool `json:"ask"`    // left out: as it was (E59)
		Follow *bool `json:"follow"` // left out: as it was (M64)
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	p := req.CardPage
	was := s.st.CardPage(ctx, acct)
	p.Ask, p.Follow = was.Ask, was.Follow
	if req.Ask != nil {
		p.Ask = *req.Ask
	}
	if req.Follow != nil {
		p.Follow = *req.Follow
	}
	if p.On {
		if s.publicOff || !s.st.MusicianPagesOn(ctx) {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "public pages are off", "refused": "server"})
			return
		}
		if !s.st.CardChannelVisible(ctx, acct, acct) {
			writeErr(w, 404, "not found")
			return
		}
		c, _ := s.st.Card(ctx, acct)
		if !s.allowSocialText(w, r, c.Name+" "+c.About) {
			return
		}
		if s.cardBioQuotes(ctx, acct, c) {
			refuseRelease(w, "lyrics")
			return
		}
	}
	if err := s.st.SetCardPage(ctx, acct, p); err != nil {
		storeErr(w, err)
		return
	}
	s.myCardChannel(w, r)
}

func (s *server) cardBioQuotes(ctx context.Context, acct int64, c store.MusicianCard) bool {
	return s.cardQuote(ctx, acct, c.Name, c.About, strings.Join(c.Instruments, " "), strings.Join(c.Genres, " "))
}

func (s *server) myCardChannel(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	out := map[string]any{"settings": s.st.CardPage(ctx, m.Account), "pages_on": !s.publicOff && s.st.MusicianPagesOn(ctx), "covers_on": s.st.ReleaseCoversOn(ctx)}
	if s.followOn(ctx) { // Volgen per e-mail (M64): a count, never who
		out["mail_follow"], out["mail_followers"] = true, s.st.CardFollowCount(ctx, m.Account)
	}
	s.cardChannel(ctx, m, m.Account, out)
	if strings.HasSuffix(r.URL.Path, "/posts") {
		out["posts"] = out["channel_posts"]
		delete(out, "channel_posts")
	}
	writeJSON(w, 200, out)
}

func (s *server) musicianChannel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	c, err := s.st.CardOf(ctx, m.Account, id)
	if err != nil || !s.st.CardChannelVisible(ctx, m.Account, c.Acct) {
		writeErr(w, 404, "not found")
		return
	}
	out := map[string]any{"name": c.Name, "own": c.Mine}
	if !c.Mine {
		followed, _ := s.st.CardFollows(ctx, m.Account)
		out["followed"] = followed[c.Acct]
	}
	s.cardChannel(ctx, m, c.Acct, out)
	// The audience may hear a release and visit its publisher without
	// getting access to the musician directory or an empty profile.
	if m.Tier == store.TierAanhang && len(out["releases"].([]releaseView)) == 0 && len(out["channel_posts"].([]postView)) == 0 {
		writeErr(w, 404, "not found")
		return
	}
	out["posts"] = out["channel_posts"]
	delete(out, "channel_posts")
	writeJSON(w, 200, out)
}

func (s *server) musicianLog(w http.ResponseWriter, r *http.Request) {
	entries, err := s.st.CardChannelLog(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"log": entries})
}

func (s *server) cardChannel(ctx context.Context, m store.Member, owner int64, out map[string]any) {
	releases, posts := []releaseView{}, []postView{}
	if s.st.CardChannelVisible(ctx, m.Account, owner) {
		xs, _ := s.st.CardReleases(ctx, owner)
		for _, x := range xs {
			c, err := s.releaseContext(ctx, m, x, nil)
			if err == nil && (c.visible() || m.Account == owner) {
				releases = append(releases, s.releaseOut(ctx, c, ""))
			}
		}
		for _, id := range s.st.CardPostIDs(ctx, owner) {
			conv, err := s.st.Conv(ctx, m, id)
			if err != nil {
				continue
			}
			root, err := s.st.Message(ctx, m, s.st.PostRoot(ctx, id))
			if err == nil && !root.Deleted {
				posts = append(posts, s.postOut(ctx, m, conv, root, ""))
			}
		}
		if path := s.cardPublicPath(ctx, owner); path != "" {
			out["public_url"] = path
		}
	}
	out["releases"], out["channel_posts"] = releases, posts
}

func (s *server) ownCardRelease(w http.ResponseWriter, r *http.Request) (store.Release, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Release{}, false
	}
	x, err := s.st.ReleaseByID(r.Context(), id)
	if err != nil || x.Account == 0 || x.Account != member(r).Account {
		writeErr(w, 404, "not found")
		return store.Release{}, false
	}
	return x, true
}

func (s *server) cardReleaseCover(w http.ResponseWriter, r *http.Request) {
	if x, ok := s.ownCardRelease(w, r); ok && s.allowReach(w, r, 0, "post") {
		s.writeReleaseCover(w, r, x)
	}
}

func (s *server) saveCardRelease(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	var req releaseReq
	if !readJSON(w, r, &req) {
		return
	}
	x := store.Release{Account: m.Account, CardRecording: req.Recording, MediaID: req.MediaID, Audience: store.AudScene, Replies: store.RepliesOff}
	create := r.Method == "POST"
	if !create {
		var ok bool
		x, ok = s.ownCardRelease(w, r)
		if !ok {
			return
		}
		if req.State != nil && *req.State == "withdrawn" {
			if err := s.withdrawRelease(ctx, x.ID); err != nil {
				storeErr(w, err)
				return
			}
			w.WriteHeader(204)
			return
		}
	}
	var source store.Recording
	var err error
	if x.MediaID != 0 {
		_, source, err = s.videoSource(ctx, x)
	} else {
		rec, e := s.st.CardRecording(ctx, x.CardRecording)
		if e != nil || rec.Account != m.Account || !rec.Shareable() {
			err = store.ErrNotFound
		}
		source = store.Recording{Name: rec.Name, Duration: rec.Duration, Day: time.Now().Format(time.DateOnly)}
	}
	if err != nil || !s.st.CardChannelVisible(ctx, m.Account, m.Account) {
		writeErr(w, 404, "not found")
		return
	}
	why, err := s.applyRelease(ctx, m, &x, source, req)
	if err != nil || x.Audience == store.AudAanhang || x.Replies == store.RepliesAanhang || x.Cover == "logo" {
		writeErr(w, 400, "invalid release")
		return
	}
	if why != "" {
		refuseRelease(w, why)
		return
	}
	if x.Audience == store.AudPublic && !x.EnablePage && s.cardPublicPath(ctx, m.Account) == "" {
		writeErr(w, 400, "public page off")
		return
	}
	if !s.allowSocialText(w, r, x.Title+" "+x.Note) {
		return
	}
	var announcement string
	if create && req.Post != nil {
		announcement = strings.TrimSpace(*req.Post)
		if announcement == "" {
			announcement = "Nieuw uitgebracht: " + x.Title
		}
		var ok bool
		announcement, ok = s.postText(w, r, announcement, 0, x.Audience)
		if !ok {
			return
		}
		if s.cardQuote(ctx, m.Account, announcement) {
			refuseRelease(w, "lyrics")
			return
		}
		if !bandPostLimit.allow(-m.Account, postsPerDay, 24*time.Hour) {
			channelTooMany(w)
			return
		}
	}
	if x.ReleaseAt != 0 && create {
		x.ScheduledPost = announcement
		announcement = ""
	}
	if create && !s.prepareVideoRelease(w, r, x) {
		return
	}
	x, err = s.st.SaveCardRelease(ctx, x)
	if err == nil && !create {
		s.previewCards.drop(x.ID)
	}
	if err == store.ErrStale {
		writeErr(w, http.StatusConflict, "draft changed")
		return
	}
	if err == store.ErrConflict && create {
		max := s.st.CardReleaseMax(ctx)
		if xs, e := s.st.CardReleases(ctx, m.Account); e == nil && len(xs) >= max {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "release limit", "max": max})
			return
		}
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	c, _ := s.releaseContext(ctx, m, x, nil)
	v := s.releaseOut(ctx, c, "")
	if create {
		if announcement != "" {
			id, err := s.st.SaveCardPost(ctx, m.Account, 0, store.ChannelPostIn{Body: announcement, Release: x.ID, Audience: x.Audience, Replies: x.Replies})
			if err != nil {
				s.withdrawRelease(ctx, x.ID)
				storeErr(w, err)
				return
			}
			v.Post = musicianPath(v.Card) + "/bericht/" + strconv.FormatInt(id, 10)
		}
		if x.ReleaseAt == 0 {
			v.Listeners = s.tellCardFollowers(ctx, m.Account, &x, 0)
			if x.ToldAt != 0 {
				v.ToldCount, v.ToldAt = &x.ToldCount, x.ToldAt
			}
		} else {
			counts := s.previewCounts(ctx, x)
			v.Listeners = &counts
		}
		writeJSON(w, 201, v)
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) tellCardFollowers(ctx context.Context, acct int64, x *store.Release, post int64) *releaseCounts {
	c, err := s.st.Card(ctx, acct)
	if err != nil {
		return nil
	}
	var counts releaseCounts
	o := store.FollowOwner{Card: acct, Name: c.Name}
	now := s.now()
	kind := x.NoticeKind(now.UnixMilli())
	if post != 0 {
		kind = "post"
	}
	var recipients []int64
	if post == 0 {
		recipients = s.st.ReleaseRecipients(ctx, *x)
	} else {
		recipients = s.st.Followers(ctx, o)
	}
	for _, a := range recipients {
		if post == 0 && (a == acct || !s.st.ReleaseShownTo(ctx, a, "", *x)) || post != 0 && !s.st.PostShownTo(ctx, a, post) {
			continue
		}
		if !s.st.TellFollower(ctx, a, o, kind, x.ID, x.Title, now) {
			continue
		}
		counts.Followers++
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
	}
	if post == 0 {
		s.recordNotices(ctx, x, counts, true)
	}
	return &counts
}

func (s *server) saveCardPost(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	var req struct {
		Body     string `json:"body"`
		Audience string `json:"audience"`
		Replies  string `json:"replies"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	var id, rel int64
	if r.Method == "PUT" {
		var ok bool
		id, ok = pathID(w, r)
		if !ok {
			return
		}
		c, err := s.st.Conv(ctx, member(r), id)
		if err != nil || s.st.CardPostOwner(ctx, id) != acct {
			writeErr(w, 404, "not found")
			return
		}
		rel = c.Release
		if req.Audience == "" {
			req.Audience = c.PostAudience
		}
		if req.Replies == "" {
			req.Replies = c.Replies
		}
		if req.Body == "" {
			root, _ := s.st.Message(ctx, member(r), s.st.PostRoot(ctx, id))
			req.Body = root.Body
		}
	}
	if req.Audience == "" {
		req.Audience = store.AudScene
	}
	if req.Replies == "" {
		req.Replies = store.RepliesOff
	}
	if req.Audience == store.AudPublic && (s.cardPublicPath(ctx, acct) == "" || !s.publicCardPostOK(ctx, acct, rel)) {
		writeErr(w, 400, "public page off")
		return
	}
	body, ok := s.postText(w, r, req.Body, rel, req.Audience)
	if !ok {
		return
	}
	if s.cardQuote(ctx, acct, body) {
		refuseRelease(w, "lyrics")
		return
	}
	if id == 0 && !bandPostLimit.allow(-acct, postsPerDay, 24*time.Hour) {
		channelTooMany(w)
		return
	}
	id, err := s.st.SaveCardPost(ctx, acct, id, store.ChannelPostIn{Body: body, Audience: req.Audience, Replies: req.Replies, Release: rel})
	if err != nil {
		storeErr(w, err)
		return
	}
	s.postChanged(r, 0, id)
	if r.Method == "POST" {
		s.tellCardFollowers(ctx, acct, &store.Release{}, id)
		s.writePost(w, r, id, 201)
		return
	}
	s.writePost(w, r, id, 200)
}

func (s *server) removeCardPost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteCardPost(r.Context(), member(r).Account, id); err != nil {
		storeErr(w, err)
		return
	}
	s.postChanged(r, 0, id)
	w.WriteHeader(204)
}

func (s *server) hideCardReply(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	msg, err := strconv.ParseInt(r.PathValue("msg"), 10, 64)
	if err != nil || s.st.CardPostOwner(r.Context(), id) != member(r).Account {
		writeErr(w, 404, "not found")
		return
	}
	var req struct {
		Hide   *bool  `json:"hide"`
		Reason string `json:"reason"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.HideCardReply(r.Context(), member(r).Account, id, msg, req.Hide == nil || *req.Hide, cleanBio(req.Reason, 300)); err != nil {
		storeErr(w, err)
		return
	}
	s.postChanged(r, 0, id)
	w.WriteHeader(204)
}

// cardPublicDownload: the public download of a card release, its public
// copy without container tags (pubcopy.go).
func (s *server) cardPublicDownload(w http.ResponseWriter, r *http.Request, c releaseCtx) {
	f, err := s.publicCopy(r.Context(), s.cardPublic(personalSample{CardRecording: c.take}))
	w.Header().Set("Content-Disposition", "attachment; filename=uitgave-"+strconv.FormatInt(c.x.ID, 10)+"."+c.take.Ext)
	servePublicFile(w, r, f, err, c.take.Mime, time.Time{})
}

// cardDownload: the owner's own download, the original.
func (s *server) cardDownload(w http.ResponseWriter, r *http.Request, c releaseCtx) {
	f, err := s.cardOriginal(r.Context(), c.take)
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", c.take.Mime)
	w.Header().Set("Content-Disposition", "attachment; filename=uitgave-"+strconv.FormatInt(c.x.ID, 10)+"."+c.take.Ext)
	w.Header().Set("Cache-Control", "private, no-store")
	http.ServeContent(w, r, "", time.Time{}, f)
}

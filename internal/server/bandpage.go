package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The band page, signed in (DESIGN §6.6, docs/SOCIAL.md §6). A lid edits it
// in Band → Profiel; other signed-in bands see it on /scene/bands/{id}.
//
//	GET /api/band/page                   the editor: page, gigs, the takes on the page, names, whether a public page may be on
//	GET /api/band/page/takes?q=&limit=   published takes, also shared recordings with purpose=release (lid)
//	PUT /api/band/page                   {region, genres, links, public{on, bio, links, logo, gigs, takes, indexable}} (lid)
//	PUT /api/band/page/gigs/{id}         {shared, public}: a confirmed gig (lid)
//	PUT /api/band/page/takes/{id}        {pinned?, public?, own_work?}: a published take (lid); public needs own_work
//	PUT /api/band/page/name              {on, photo?}: my own name (and picture) on the band page (me only)
//	DELETE /api/band/vragen/{id}         a visitor's question from the public page, before its 90 days (lid)
//	GET /api/directory/{id}/logo         another band's logo, when its card is visible
//	GET /api/directory/{id}/members/{member}/photo  the picture of a member who shows it on the band page
//	GET /api/directory/{id}/takes/{take}/audio  a take another band pinned (Range)
//	GET /api/muzikanten/{id}/photo       a Muzikantkaart's picture, when "Foto tonen" is ticked
//	GET /api/muzikanten/{id}             the page per musician in Scene: card, Zo klinkt het, the bands' prikbord posts,
//	                                     whether Contact and Vragen om in te vallen are offered (U65)
//
// The public page itself is publicpage.go.

func (s *server) bandPageRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/page", s.auth(s.getBandPage))
	mux.Handle("PUT /api/band/page", s.auth(s.putBandPage))
	mux.Handle("PUT /api/band/page/gigs/{id}", s.auth(s.putPageGig))
	mux.Handle("GET /api/band/page/takes", s.auth(s.searchPageTakes))
	mux.Handle("PUT /api/band/page/takes/{id}", s.auth(s.putPageTake))
	mux.Handle("PUT /api/band/page/name", s.auth(s.putPageName))
	mux.Handle("DELETE /api/band/vragen/{id}", s.auth(s.deleteQuestion))
	mux.Handle("GET /api/directory/{id}/logo", s.auth(s.cardLogo))
	mux.Handle("GET /api/directory/{id}/members/{member}/photo", s.auth(s.cardMemberPhoto))
	mux.Handle("GET /api/directory/{id}/takes/{take}/audio", s.auth(s.cardTakeAudio))
	mux.Handle("GET /api/me/muzikantkaart", s.auth(s.getCard))
	mux.Handle("PUT /api/me/muzikantkaart", s.auth(s.putCard))
	mux.Handle("GET /api/muzikanten", s.auth(s.listCards))
	mux.Handle("GET /api/muzikanten/{id}/photo", s.auth(s.cardPhoto))
	mux.Handle("GET /api/muzikanten/{id}", s.auth(s.cardPage))
	s.pressKitRoutes(mux) // the press kit picks (presskit.go)
}

// publicRefused: why this band may not have a public page ("" when it may).
func (s *server) publicRefused(r *http.Request, ws int64) string {
	if s.publicOff {
		return "server" // -public-pages=false
	}
	if !s.st.MayPublic(r.Context(), ws) {
		return "plan"
	}
	return ""
}

func (s *server) getBandPage(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	ws := m.Workspace.ID
	rev, err := s.st.ProfileRevision(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	guide, err := s.st.BandProfile(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	p, err := s.st.BandPageOf(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	gigs, err := s.st.PageGigs(ctx, ws, false, false)
	if err != nil {
		serverErr(w, err)
		return
	}
	takes, err := s.st.PageTakes(ctx, ws, false) // only what is on the page; the picker searches the rest
	if err != nil {
		serverErr(w, err)
		return
	}
	names, _ := s.st.PublicNames(ctx, ws)
	refused := s.publicRefused(r, ws)
	myName, myPhoto := s.st.ShowsName(ctx, m.ID)
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	unshown, _ := s.st.UnshownNames(ctx, ws)
	// band: what the editor shows in the page's header (name, bio, logo, photo).
	out := map[string]any{"profile_rev": rev, "city": guide.City, "listed": guide.Listed, "page": p, "gigs": gigs, "takes": takes, "names": names, "my_name": myName, "my_photo": myPhoto, "unshown": unshown,
		"band":       map[string]any{"name": b.Name, "bio": b.Bio, "logo": b.Logo, "photo": b.Photo},
		"has_avatar": s.st.AvatarVersion(ctx, ws, m.ID) > 0, "public_allowed": refused == "", "public_refused": refused}
	if p.Public.On && p.Public.Slug != "" && refused == "" {
		out["public_url"] = "/p/" + p.Public.Slug
	}
	// Volgen per e-mail: the band sees how many follow, never who (mailfollow.go).
	if s.followOn(ctx) {
		out["mail_follow"], out["mail_followers"] = true, s.st.MailFollowCount(ctx, ws)
	}
	writeJSON(w, http.StatusOK, out)
}

var linkHosts = map[string][]string{
	"spotify":   {"open.spotify.com", "spotify.com", "spotify.link"},
	"bandcamp":  {"bandcamp.com"},
	"youtube":   {"youtube.com", "youtu.be", "music.youtube.com"},
	"instagram": {"instagram.com"},
}

// cleanBandLink: an http(s) URL; for a named service, on that service's host.
func cleanBandLink(kind, v string) (string, bool) {
	v, ok := cleanLink(v)
	if !ok || v == "" {
		return v, ok
	}
	hosts := linkHosts[kind]
	if hosts == nil {
		return v, true
	}
	u, _ := url.Parse(v)
	h := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	for _, x := range hosts {
		if h == x || strings.HasSuffix(h, "."+x) {
			return v, true
		}
	}
	return "", false
}

// cleanList: at most n short, distinct, non-empty entries.
func cleanList(in []string, n, max int) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, v := range in {
		v = cleanName(v, max)
		k := strings.ToLower(v)
		if v == "" || seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, v)
		if len(out) == n {
			break
		}
	}
	return out
}

func (s *server) putBandPage(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if !readJSON(w, r, &raw) {
		return
	}
	var req store.BandPage
	var has struct {
		store.PageEdit
		Public map[string]json.RawMessage `json:"public"`
	}
	if json.Unmarshal(raw, &req) != nil || json.Unmarshal(raw, &has) != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	m := member(r)
	_, hasAsk := has.Public["ask"]
	_, hasPhotos := has.Public["photos"]
	if !hasAsk || !hasPhotos { // a client from before Vraag het de band, or before Foto's van de avond, keeps the band's choice
		if cur, err := s.st.BandPageOf(r.Context(), m.Workspace.ID); err == nil {
			if !hasAsk {
				req.Public.Ask = cur.Public.Ask
			}
			if !hasPhotos {
				req.Public.Photos = cur.Public.Photos
			}
		}
	}
	if _, ok := has.Public["follow"]; !ok { // nor does one from before Volgen per e-mail
		if cur, err := s.st.BandPageOf(r.Context(), m.Workspace.ID); err == nil {
			req.Public.Follow = cur.Public.Follow
		}
	}
	if req.Region != "" && regionName(req.Region) == "" {
		writeErr(w, http.StatusBadRequest, "unknown region")
		return
	}
	req.Genres = cleanList(req.Genres, 6, 30)
	for kind, v := range map[string]*string{"spotify": &req.Links.Spotify, "bandcamp": &req.Links.Bandcamp, "youtube": &req.Links.YouTube, "instagram": &req.Links.Instagram, "website": &req.Links.Website} {
		c, ok := cleanBandLink(kind, *v)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid link", "link": kind})
			return
		}
		*v = c
	}
	if req.Public.On {
		if why := s.publicRefused(r, m.Workspace.ID); why != "" {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "public pages are off", "refused": why})
			return
		}
	}
	if (has.Bio != nil || has.City != nil) && has.Rev == nil {
		writeErr(w, 400, "profile_rev required")
		return
	}
	if has.Bio != nil {
		*has.Bio = cleanBio(*has.Bio, 600)
		if s.bioQuotesSong(w, r, *has.Bio) {
			return
		}
	}
	if has.City != nil {
		*has.City = cleanName(*has.City, 60)
	}
	p, err := s.st.EditBandPage(r.Context(), m, req, has.PageEdit)
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "Het bandprofiel is gewijzigd. Open de pagina opnieuw en controleer je wijzigingen.")
		return
	}
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, 400, "Kies een regio of zet Boekbaar eerst uit.")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if p.Public.On {
		s.tellPagePublic(r.Context(), m.Workspace.ID) // a band that moved here: the old server's followers wait for this (movedirect.go)
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) putPageGig(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct{ Shared, Public bool }
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.MarkGig(r.Context(), member(r), id, req.Shared || req.Public, req.Public)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "only a confirmed gig")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// searchPageTakes: the picker ("Take kiezen…"). limit: 1–50, default 20.
func (s *server) searchPageTakes(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	q := r.URL.Query().Get("q")
	if len(q) > 200 {
		q = q[:200]
	}
	song, _ := strconv.ParseInt(r.URL.Query().Get("song"), 10, 64)
	takes, err := s.st.SearchPageTakes(r.Context(), member(r).Workspace.ID, q, limit, song, r.URL.Query().Get("purpose") == "release")
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, takes)
}

func (s *server) putPageTake(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	// Each field is optional: what is left out keeps its value.
	var req struct {
		Pinned  *bool `json:"pinned"`
		Public  *bool `json:"public"`
		OwnWork *bool `json:"own_work"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	pinned, public, own := s.st.TakeMarks(r.Context(), m.Workspace.ID, id)
	for _, x := range []struct {
		v   *bool
		dst *bool
	}{{req.Pinned, &pinned}, {req.Public, &public}, {req.OwnWork, &own}} {
		if x.v != nil {
			*x.dst = *x.v
		}
	}
	err := s.st.MarkTake(r.Context(), m, id, pinned, public, own)
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "public needs own_work", "own_work": true})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) putPageName(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On    bool  `json:"on"`
		Photo *bool `json:"photo"` // left out: keeps its value
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	_, photo := s.st.ShowsName(r.Context(), m.ID)
	if req.Photo != nil {
		photo = *req.Photo
	}
	if err := s.st.SetPublicName(r.Context(), m, req.On, req.On && photo); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- another band's page ----------

// pageShown: m may see band other's page extras (its card is visible, and it
// listed itself in the directory or shares a space with m's band).
func (s *server) pageShown(r *http.Request, other int64) (store.Profile, bool) {
	p, err := s.st.BandCard(r.Context(), member(r), other)
	if err != nil {
		return p, false
	}
	return p, pageVisible(p)
}

func pageVisible(p store.Profile) bool {
	return p.State != "blocked" && (p.Listed || p.State == "connected")
}

// bandCardOut: the card plus the band page (bio, region, genres, links,
// shared gigs, pinned takes) when the band lets m's band see it.
func (s *server) bandCardOut(r *http.Request, p store.Profile, extras bool) map[string]any {
	out := map[string]any{"band": p.Band, "name": p.Name, "listed": p.Listed, "city": p.City, "style": p.Style, "about": p.About,
		"state": p.State, "connection": p.Conn, "shared": p.Shared, "space": p.Space, "badges": p.Badges, "contact": p.Contact}
	if !extras {
		return out
	}
	ctx := r.Context()
	b, _ := s.st.Band(ctx, p.Band)
	pg, _ := s.st.BandPageOf(ctx, p.Band)
	gigs, _ := s.st.PageGigs(ctx, p.Band, true, false)
	takes, _ := s.st.PageTakes(ctx, p.Band, false)
	pinned := []map[string]any{}
	for _, t := range takes {
		if t.Pinned {
			pinned = append(pinned, map[string]any{"id": t.ID, "name": t.Name, "day": t.Day, "duration": t.Duration,
				"audio": "/api/directory/" + strconv.FormatInt(p.Band, 10) + "/takes/" + strconv.FormatInt(t.ID, 10) + "/audio"})
		}
	}
	out["bio"], out["logo"], out["region"], out["region_name"], out["genres"], out["links"] = b.Bio, b.Logo, pg.Region, regionName(pg.Region), pg.Genres, pg.Links
	names, _ := s.st.PublicNames(ctx, p.Band)
	people := []map[string]any{}
	for _, n := range names { // members who show their name; a picture only when they also ticked it
		x := map[string]any{"member": n.Member, "name": n.Name, "roles": n.Roles}
		if n.Photo > 0 {
			x["photo"] = "/api/directory/" + strconv.FormatInt(p.Band, 10) + "/members/" + strconv.FormatInt(n.Member, 10) + "/photo?v=" + strconv.FormatInt(n.Photo, 10)
		}
		people = append(people, x)
	}
	out["gigs"], out["takes"], out["names"] = gigs, pinned, people
	return out
}

func (s *server) cardMemberPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	mid, err := strconv.ParseInt(r.PathValue("member"), 10, 64)
	if _, shown := s.pageShown(r, id); err != nil || !shown {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	mime, b, v, err := s.st.PublicPhoto(r.Context(), id, mid)
	if err != nil {
		writeErr(w, http.StatusNotFound, "no photo")
		return
	}
	serveSocialImage(w, r, mime, b, v) // short-lived: unticking takes effect soon
}

func (s *server) cardLogo(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if _, shown := s.pageShown(r, id); !shown {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	mime, b, v, err := s.st.BandLogo(r.Context(), id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "no logo")
		return
	}
	serveImage(w, r, mime, b, v)
}

func (s *server) cardTakeAudio(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	take, err := strconv.ParseInt(r.PathValue("take"), 10, 64)
	if _, shown := s.pageShown(r, id); err != nil || !shown || s.recDir == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	t, rec, err := s.st.PageTake(r.Context(), id, take)
	if err != nil || !t.Pinned {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	s.serveTakeFile(w, r, rec)
}

// serveTakeFile streams a take's public copy (pubcopy.go: the audio
// without its container tags) with Range support, never cached. Public,
// share, directory, space, scene and jam links use it; only the band's own
// recording route serves the original (serveOriginalFile).
func (s *server) serveTakeFile(w http.ResponseWriter, r *http.Request, rec store.Recording) {
	// The authenticated recording route handles member parts separately.
	if strings.HasPrefix(r.URL.Query().Get("v"), "part:") {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	f, err := s.publicCopy(r.Context(), s.recPublic(rec))
	servePublicFile(w, r, f, err, rec.Mime, time.Unix(rec.CreatedAt, 0))
}

// serveOriginalFile streams the uploaded original, for the band's own
// recording route only.
func (s *server) serveOriginalFile(w http.ResponseWriter, r *http.Request, rec store.Recording) {
	f, err := s.original(r.Context(), rec.ID, rec.Ext)
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", rec.Mime)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, "", time.Unix(rec.CreatedAt, 0), f)
}

// ---------- the Muzikantkaart ----------

func (s *server) getCard(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	c, err := s.st.Card(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	if c.ID == 0 && c.Name == "" {
		c.Name = m.DisplayName
	}
	bs, _ := s.st.Bands(r.Context(), m.Account)
	bands := []store.CardBand{}
	for _, b := range bs {
		if store.Full(b.Tier) { // the bands they play in (not aanhang or oud-lid)
			bands = append(bands, store.CardBand{ID: b.ID, Name: b.Name})
		}
	}
	out := map[string]any{"card": c, "bands": bands, "samples": s.sampleOptions(r.Context(), m.Account), "steps": store.LevelSteps}
	if s.recDir != "" && r.URL.Query().Get("library") != "1" {
		// Old cards assume every id in the picker belongs to /me/opnames.
		out["own"] = s.cardRecsOut(r.Context(), m.Account)
	} else if s.recDir != "" {
		recs, err := s.personalRecordings(r.Context(), m.Account, c)
		if err != nil {
			serverErr(w, err)
			return
		}
		choices := make([]map[string]any, 0, len(recs))
		for _, x := range recs {
			choices = append(choices, map[string]any{"id": x.ID, "name": x.Name, "upload": x.Upload, "shareable": x.Shareable, "day": x.Day, "audio": x.Audio})
		}
		out["own"] = map[string]any{"recordings": choices}
	}
	writeJSON(w, http.StatusOK, out)
}

// sampleOption is a release the person may choose as "Zo klinkt het".
type sampleOption struct {
	ID       int64  `json:"id"`
	Band     int64  `json:"band"`
	BandName string `json:"band_name"`
	Title    string `json:"title"`
	Day      string `json:"day"`
}

// sampleOptions: the live releases of acct's bands (lid or invaller) that
// reach everyone signed in (scene or public, as the release rule reads them
// now), newest first. Only these can be "Zo klinkt het" on the card, and
// the card shows one only while its band is ticked.
func (s *server) sampleOptions(ctx context.Context, acct int64) []sampleOption {
	out := []sampleOption{}
	bs, _ := s.st.Bands(ctx, acct)
	for _, b := range bs {
		if !store.Full(b.Tier) {
			continue
		}
		xs, _ := s.st.BandReleases(ctx, b.ID, true)
		for _, x := range xs {
			c, err := s.releaseContext(ctx, store.Member{}, x, map[int64]string{})
			if err != nil || !c.visible() { // as someone outside the band sees it
				continue
			}
			out = append(out, sampleOption{ID: x.ID, Band: b.ID, BandName: b.Name, Title: x.Title, Day: x.Day})
		}
	}
	return out
}

// cleanLevels keeps the levels of instruments on the card, with a known
// step; the line is trimmed. A level without a step is dropped.
func cleanLevels(in map[string]store.Level, instruments []string) map[string]store.Level {
	out := map[string]store.Level{}
	for k, v := range in {
		if !slices.Contains(instruments, k) || !slices.Contains(store.LevelSteps, v.Step) {
			continue
		}
		out[k] = store.Level{Step: v.Step, Line: cleanName(v.Line, store.LevelLineMax)}
	}
	return out
}

func (s *server) putCard(w http.ResponseWriter, r *http.Request) {
	var req store.MusicianCard
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.Region != "" && regionName(req.Region) == "" {
		writeErr(w, http.StatusBadRequest, "unknown region")
		return
	}
	req.Name = cleanName(req.Name, 40)
	if req.Name == "" {
		req.Name = m.DisplayName
	}
	// The card's instruments are words of the one list (internal/instruments:
	// "Bassist" is bas); one the list does not know is kept as typed.
	req.Instruments = cleanList(req.Instruments, 8, 30)
	for i, x := range req.Instruments {
		if _, ok := instruments.Exact(x); ok {
			w := instruments.PartWord(x)
			if lv, ok := req.Levels[x]; ok && w != x {
				delete(req.Levels, x)
				req.Levels[w] = lv
			}
			req.Instruments[i] = w
		}
	}
	seen := map[string]bool{}
	req.Instruments = slices.DeleteFunc(req.Instruments, func(x string) bool { d := seen[x]; seen[x] = true; return d })
	req.Genres = cleanList(req.Genres, 6, 30)
	req.Availability = cleanBio(req.Availability, 200)
	req.About = cleanBio(req.About, 400)
	if req.Bands == nil {
		req.Bands = []int64{}
	}
	req.Levels = cleanLevels(req.Levels, req.Instruments)
	if req.Sample != 0 {
		ok := false
		for _, o := range s.sampleOptions(r.Context(), m.Account) {
			ok = ok || o.ID == req.Sample && slices.Contains(req.Bands, o.Band)
		}
		if !ok {
			writeErr(w, http.StatusBadRequest, "not a release of a band on the card")
			return
		}
	}
	if req.SampleOwn != 0 {
		rec, err := s.st.OwnRecordingOf(r.Context(), m.Account, req.SampleOwn)
		if req.Sample != 0 || req.SampleRec != 0 || err != nil || !cardShareable(detachedSample(rec, m.Account)) {
			writeErr(w, http.StatusBadRequest, "not a shareable personal recording")
			return
		}
	}
	if req.SampleRec != 0 { // one of the person's own recordings, ready to be heard by others (U71)
		rec, err := s.st.CardRecording(r.Context(), req.SampleRec)
		if req.Sample != 0 || err != nil || rec.Account != m.Account || !cardShareable(rec) {
			writeErr(w, http.StatusBadRequest, "not one of your own recordings that can be shared")
			return
		}
	}
	c, err := s.st.SaveCard(r.Context(), m.Account, req)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *server) listCards(w http.ResponseWriter, r *http.Request) {
	cs, err := s.st.Cards(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	acct := member(r).Account
	played := s.st.PlayedWith(r.Context(), acct)      // "Speelde al met je" (samen.go)
	follows, _ := s.st.CardFollows(r.Context(), acct) // Volgen (following.go): only my own follows
	for i := range cs {
		s.fillCard(r.Context(), acct, &cs[i], played, follows)
	}
	s.fillFree(r.Context(), member(r), cs) // Vrij voor invalwerk (invallerfree.go)
	writeJSON(w, http.StatusOK, cs)
}

// fillCard adds what the server knows for viewer acct: the region's name,
// "Speelde al met je", Volgen and the picture (not to someone who blocked the holder).
func (s *server) fillCard(ctx context.Context, acct int64, c *store.PublicCard, played, follows map[int64]bool) {
	c.RegionName = regionName(c.Region)
	c.PlayedWith = played[c.Acct]
	c.Followed = follows[c.Acct]
	if c.PhotoV > 0 && !s.st.BlockedBy(ctx, acct, c.Acct) {
		c.Photo = "/api/muzikanten/" + strconv.FormatInt(c.ID, 10) + "/photo?v=" + strconv.FormatInt(c.PhotoV, 10)
	}
}

// cardSample is "Zo klinkt het" on a musician's page.
type cardSample struct {
	ID       int64  `json:"id"`
	Title    string `json:"title"`
	BandName string `json:"band_name"`
	Day      string `json:"day"`
	Audio    string `json:"audio"`
	Page     string `json:"page"`
	Duration int64  `json:"duration,omitempty"`
	// Own: one of the person's own recordings (U71): no band, no release
	// page; Peaks is its overview waveform.
	Own   bool            `json:"own,omitempty"`
	Peaks json.RawMessage `json:"peaks,omitempty"`
}

// cardPage: the page per musician in Scene (U65), for whoever may see the
// cards. The card as in the list; "Zo klinkt het" only while its release is
// live, of a band still on the card, and visible to the viewer by the
// release rule; the open prikbord posts of the bands on the card that the
// viewer may see (a person's own Beschikbaar stays anonymous, DESIGN
// §10.9); Contact for lid and invaller (POST /api/contact {card}); Vragen
// om in te vallen for a lid (POST /api/planner/events/{id}/invaller {card}).
func (s *server) cardPage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	c, err := s.st.CardOf(ctx, m.Account, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	follows, _ := s.st.CardFollows(ctx, m.Account)
	s.fillCard(ctx, m.Account, &c, s.st.PlayedWith(ctx, m.Account), follows)
	one := []store.PublicCard{c}
	s.fillFree(ctx, m, one) // Vrij voor invalwerk (invallerfree.go)
	c = one[0]
	out := map[string]any{"card": c, "posts": []store.Post{}}
	if s.media != nil {
		out["videos"] = s.shownCardVideos(ctx, m.Account, c)
	}
	s.cardChannel(ctx, m, c.Acct, out)
	shown := map[int64]bool{}
	for _, b := range c.Bands {
		shown[b.ID] = true
	}
	if c.Sample != 0 {
		if x, err := s.st.ReleaseByID(ctx, c.Sample); err == nil && shown[x.Band] {
			if rc, err := s.loadRelease(ctx, m, x.ID); err == nil && rc.visible() {
				v := s.releaseOut(ctx, rc, bandName(c.Bands, x.Band))
				out["sample"] = cardSample{ID: v.ID, Title: v.Title, BandName: v.BandName, Day: v.Day, Audio: v.Audio, Page: v.Page, Duration: int64(v.Duration)}
			}
		}
	}
	if rec, ok := s.cardSampleRec(ctx, m.Account, id); ok && c.Sample == 0 {
		out["sample"] = cardSample{ID: rec.ID, Title: rec.Name, Day: time.UnixMilli(rec.Created).Format("2006-01-02"), Own: true, Peaks: rec.Peaks,
			Audio: "/api/muzikanten/" + strconv.FormatInt(id, 10) + "/opname", Duration: int64(rec.Duration)}
	}
	if len(shown) > 0 {
		posts := []store.Post{}
		all, _ := s.st.Board(ctx, m, store.PostFilter{})
		for i := range all {
			if all[i].Band != 0 && shown[all[i].Band] {
				s.fillPost(&all[i])
				posts = append(posts, all[i])
			}
		}
		out["posts"] = posts
	}
	if !c.Mine {
		out["contact"] = store.Full(m.Tier) // a contact request is a player's (tiers.go)
		if tierMay(m.Tier, ruleBeheer) {    // asking an invaller is a lid's (invalMay)
			out["inval"] = map[string]any{"can": s.invalMay(ctx, m, "ask"), "events": s.st.InvalEvents(ctx, m.Workspace.ID), "band": m.Workspace.Name,
				"instruments": store.PrikInstruments, "regions": regionList(), "region": c.Region, "ask_max": store.InvalAskMax}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func bandName(bs []store.CardBand, id int64) string {
	for _, b := range bs {
		if b.ID == id {
			return b.Name
		}
	}
	return ""
}

// cardPhoto: the picture of a Muzikantkaart that is on with "Foto tonen":
// the member avatar of the first band shown on it. For whoever may see the
// cards (anyone with a home: tiers.go homeRoutes), never to someone who blocked that person.
func (s *server) cardPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	acct, mime, b, v, err := s.st.CardPhoto(r.Context(), id)
	if acct != 0 && s.st.BlockedBy(r.Context(), member(r).Account, acct) {
		writeErr(w, http.StatusForbidden, "not for you")
		return
	}
	if err != nil {
		writeErr(w, http.StatusNotFound, "no picture")
		return
	}
	serveSocialImage(w, r, mime, b, v)
}

func (s *server) deleteQuestion(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.DeleteBandQuestion(r.Context(), m.Workspace.ID, id); err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "talk", Client: clientID(r)})
	w.WriteHeader(http.StatusNoContent)
}

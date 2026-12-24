package server

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"html/template"
	"image/jpeg"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Photos of the night on the public band page (DESIGN §6.6 "Photos of the
// night", docs/SESSION_PHOTOS.md §3). The one public path for media: its own
// routes and checks, never through mayViewMedia, which stays as it is.
//
// The band (signed in, a band member):
//
//	GET    /api/media/pagina?night=KEY        the night's public photos, what may be picked, why not
//	PUT    /api/media/pagina?night=KEY        {items:[{id,basis}], rights, caption, rev}  a lid, not in probation
//	                                          400 rights | lyrics | limit | caption | not_public | locked, 409 stale
//	DELETE /api/media/pagina?night=KEY        the whole night off the page (with the caller's lock)
//	DELETE /api/media/pagina/foto/{id}        "Haal van de bandpagina": a lid, invaller or the uploader; locked to them
//	PUT    /api/media/pagina/foto/{id}        "Terugzetten": only whoever took it down
//	POST   /api/media/pagina/vraag            {night, label, ids} a consent link for photos that wait -> {url}
//	PUT    /api/media/pagina/verzoek/{id}     {decision: weg|staan} a lid decides on a request from outside
//
// Without an account (server-rendered, no script, rate-limited):
//
//	GET  /p/{slug}/avond/{key}                 the night's page (og:image: the first photo)
//	GET  /p/{slug}/avond/{key}/{n}.jpg|.t.jpg  the re-encoded display or thumbnail copy, never the original
//	GET  /p/{slug}/avond/{key}/{n}/verzoek     "Sta jij hierop?" form
//	POST /p/{slug}/avond/{key}/{n}/verzoek     a notice to the band with the photo; the photo stays
//	GET  /toestemming/{code}                   a consent link: the photos and two buttons; opening answers nothing
//	POST /toestemming/{code}                   a=yes|no|request
//	GET  /toestemming/{code}/{n}.jpg           a photo of the link while it lives
//
// Every public request rechecks everything: the page and its block on, the
// photo still public, shared, ready, without a location warning.

const (
	photoReqPerClient = 3
	photoCache        = "private, max-age=300"
)

func (s *server) publicPhotoRoutes(mux *http.ServeMux, lim *rateLimit) {
	h := func(f http.HandlerFunc) http.Handler { return s.auth(s.mediaOn(f)) }
	mux.Handle("GET /api/media/pagina", h(s.getPhotoPage))
	mux.Handle("PUT /api/media/pagina", h(s.putPhotoPage))
	mux.Handle("DELETE /api/media/pagina", h(s.dropPhotoNight))
	mux.Handle("DELETE /api/media/pagina/foto/{id}", h(s.takeDownPhoto))
	mux.Handle("PUT /api/media/pagina/foto/{id}", h(s.putBackPhoto))
	mux.Handle("POST /api/media/pagina/vraag", h(s.createPhotoAsk))
	mux.Handle("PUT /api/media/pagina/verzoek/{id}", h(s.decidePhotoRequest))
	mux.HandleFunc("GET /p/{slug}/avond/{key}", lim.wrap(s.photoNightPage))
	mux.HandleFunc("GET /p/{slug}/avond/{key}/{file}", lim.image(s.nightPhoto))
	mux.HandleFunc("GET /p/{slug}/avond/{key}/{n}/verzoek", lim.wrap(s.photoRequestForm))
	mux.HandleFunc("POST /p/{slug}/avond/{key}/{n}/verzoek", lim.wrap(s.photoRequestForm))
	mux.HandleFunc("GET /toestemming/{code}", lim.wrap(s.consentPage))
	mux.HandleFunc("POST /toestemming/{code}", lim.wrap(s.consentPage))
	mux.HandleFunc("GET /toestemming/{code}/{file}", lim.wrap(s.consentPhoto))
}

// ---------- the band ----------

type photoPageView struct {
	store.PubNight
	CanPick  bool    `json:"can_pick"`
	Refused  string  `json:"refused,omitempty"` // server | plan | page | block | probation
	Slug     string  `json:"slug,omitempty"`
	URL      string  `json:"url,omitempty"` // the night's public page, when a photo is on it
	Eligible []int64 `json:"eligible"`
	Max      int     `json:"max"`
	Me       int64   `json:"me"`
}

// photoRefused: why a member may not put photos of band ws on its page now ("" when they may).
func (s *server) photoRefused(ctx context.Context, m store.Member) (string, store.BandPage) {
	ws := m.Workspace.ID
	page, _ := s.st.BandPageOf(ctx, ws)
	switch {
	case s.publicOff:
		return "server", page
	case !s.st.MayPublic(ctx, ws):
		return "plan", page
	case !page.Public.On:
		return "page", page
	case !page.Public.Photos:
		return "block", page
	case s.st.ProbationUntil(ctx, m.Account) != 0 || s.st.FrozenUntil(ctx, m.Account) != 0:
		return "probation", page
	}
	return "", page
}

func (s *server) photoPageOf(r *http.Request, n store.Night) (photoPageView, error) {
	ctx, m := r.Context(), member(r)
	ws := m.Workspace.ID
	night, err := s.st.PublicNightOf(ctx, ws, n.Key())
	if err != nil {
		return photoPageView{}, err
	}
	why, page := s.photoRefused(ctx, m)
	v := photoPageView{PubNight: night, Refused: why, CanPick: why == "" && m.Tier == store.TierLid, Eligible: []int64{}, Max: store.PublicPhotosMax, Me: m.ID}
	if page.Public.On {
		v.Slug = page.Public.Slug
	}
	all, err := s.st.NightMedia(ctx, ws, n)
	if err != nil {
		return v, err
	}
	for _, it := range all {
		if publicEligible(it) {
			v.Eligible = append(v.Eligible, it.ID)
		}
	}
	if v.Slug != "" && night.Key != "" && slices.ContainsFunc(night.Photos, func(p store.PubPhoto) bool { return p.State == "on" }) {
		v.URL = "/p/" + v.Slug + "/avond/" + night.Key
	}
	return v, nil
}

// publicEligible: a photo that may be put on the page at all.
func publicEligible(it store.Media) bool {
	return it.Kind == "photo" && it.State == "ready" && it.Warn == "" && it.SharedAt != 0 && it.Display && it.Thumb
}

func (s *server) getPhotoPage(w http.ResponseWriter, r *http.Request) {
	n, ok := nightParam(w, r)
	if !ok {
		return
	}
	if !store.Full(member(r).Tier) {
		writeErr(w, http.StatusForbidden, "band members only")
		return
	}
	v, err := s.photoPageOf(r, n)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// photoChanged tells the band's lids and invallers that a night's album changed.
func (s *server) photoChanged(r *http.Request, ws int64, night string) {
	m := member(r)
	ctx := context.Background()
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "media", Path: "/api/media?night=" + night, By: m.DisplayName, Member: m.ID, Client: clientID(r)},
		func(id int64) bool { return store.Full(s.mediaTier(ctx, id)) })
}

func (s *server) told(ids []int64) {
	if len(ids) > 0 {
		s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "notices"})
	}
}

func (s *server) putPhotoPage(w http.ResponseWriter, r *http.Request) {
	n, ok := nightParam(w, r)
	if !ok {
		return
	}
	var q struct {
		Items   []store.PubChoice `json:"items"`
		Rights  bool              `json:"rights"`
		Caption string            `json:"caption"`
		Rev     int64             `json:"rev"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m := r.Context(), member(r)
	if m.Tier != store.TierLid {
		writeErr(w, http.StatusForbidden, "lids only")
		return
	}
	if why, _ := s.photoRefused(ctx, m); why != "" {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "refused", "refused": why})
		return
	}
	caption, _ := cleanText(strings.TrimSpace(q.Caption), store.PublicCaptionMax)
	switch {
	case utf8.RuneCountInString(strings.TrimSpace(q.Caption)) > store.PublicCaptionMax || strings.ContainsAny(caption, "\n\r"):
		writeErr(w, http.StatusBadRequest, "caption")
		return
	case len(q.Items) > store.PublicPhotosMax:
		writeErr(w, http.StatusBadRequest, "limit")
		return
	case len(q.Items) > 0 && !q.Rights:
		writeErr(w, http.StatusBadRequest, "rights")
		return
	case s.quotesAnySong(ctx, m.Workspace.ID, caption):
		writeErr(w, http.StatusBadRequest, "lyrics")
		return
	}
	res, err := s.st.SetPublicNight(ctx, m, n.Key(), q.Items, caption, q.Rev)
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "changed")
		return
	case errors.Is(err, store.ErrPhotoLimit):
		writeErr(w, http.StatusBadRequest, "limit")
		return
	case errors.Is(err, store.ErrPhotoNotPublic), errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "not_public")
		return
	case errors.Is(err, store.ErrPhotoLocked):
		writeErr(w, http.StatusBadRequest, "locked")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	if res.NewOn > 0 {
		s.told(s.st.NotifyPhotos(ctx, m.Workspace.ID, m.ID, n.Key(), "pub:"+strconv.Itoa(res.NewOn), m.ID))
	}
	s.photoChanged(r, m.Workspace.ID, n.Key())
	v, err := s.photoPageOf(r, n)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// mayTakeDown: every lid and invaller of the band, and the uploader while
// they are still in it.
func mayTakeDown(m store.Member, t store.PubTarget) bool {
	return store.Full(m.Tier) || t.Uploader == m.ID && m.Tier != "" && m.Tier != store.TierOudLid
}

func (s *server) takeDownPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	t, err := s.st.PublicPhotoRow(ctx, m.Workspace.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	if !mayTakeDown(m, t) {
		writeErr(w, http.StatusForbidden, "band members only")
		return
	}
	if err := s.st.TakeDownPhoto(ctx, m.Workspace.ID, id, m.ID); err != nil {
		storeErr(w, err)
		return
	}
	if t.By != 0 && t.By != m.ID {
		if s.st.NotifyPhotoMember(ctx, t.By, t.Night, "weg:"+strconv.FormatInt(id, 10), m.ID) {
			s.told([]int64{t.By})
		}
	}
	s.photoChanged(r, m.Workspace.ID, t.Night)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) putBackPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	t, err := s.st.PublicPhotoRow(ctx, m.Workspace.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	// Lifting one's own lock puts back what a lid already published: no new
	// publication, so no probation check (the public routes check the page).
	if err := s.st.PutBackPhoto(ctx, m.Workspace.ID, id, m.ID); err != nil {
		writeErr(w, http.StatusForbidden, "only who took it down puts it back")
		return
	}
	s.photoChanged(r, m.Workspace.ID, t.Night)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) dropPhotoNight(w http.ResponseWriter, r *http.Request) {
	n, ok := nightParam(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "band members only")
		return
	}
	if _, err := s.st.TakeDownNight(ctx, m.Workspace.ID, n.Key(), m.ID); err != nil {
		serverErr(w, err)
		return
	}
	s.photoChanged(r, m.Workspace.ID, n.Key())
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) createPhotoAsk(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Night string  `json:"night"`
		Label string  `json:"label"`
		IDs   []int64 `json:"ids"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	n, ok := store.ParseNight(q.Night)
	ctx, m := r.Context(), member(r)
	label := cleanName(strings.TrimSpace(q.Label), store.PhotoAskLabelMax)
	switch {
	case !ok:
		writeErr(w, http.StatusBadRequest, "night")
		return
	case m.Tier != store.TierLid:
		writeErr(w, http.StatusForbidden, "lids only")
		return
	case label == "":
		writeErr(w, http.StatusBadRequest, "label")
		return
	}
	if why, _ := s.photoRefused(ctx, m); why != "" {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "refused", "refused": why})
		return
	}
	code, err := s.st.CreatePhotoAsk(ctx, m, n.Key(), label, q.IDs)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "not_waiting")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.photoChanged(r, m.Workspace.ID, n.Key())
	writeJSON(w, http.StatusCreated, map[string]any{"url": s.publicBase(r) + "/toestemming/" + code, "expires": time.Now().Add(store.PhotoAskLife).UnixMilli()})
}

func (s *server) decidePhotoRequest(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Decision string `json:"decision"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m := r.Context(), member(r)
	if m.Tier != store.TierLid {
		writeErr(w, http.StatusForbidden, "lids only")
		return
	}
	if q.Decision != "weg" && q.Decision != "staan" {
		writeErr(w, http.StatusBadRequest, "decision")
		return
	}
	media, err := s.st.DecidePhotoRequest(ctx, m.Workspace.ID, id, m.ID, q.Decision == "weg")
	if err != nil {
		storeErr(w, err)
		return
	}
	if t, err := s.st.PublicPhotoRow(ctx, m.Workspace.ID, media); err == nil {
		s.photoChanged(r, m.Workspace.ID, t.Night)
	}
	w.WriteHeader(http.StatusNoContent)
}

// publicBase: the server's own address for absolute links (og:image, a consent link).
func (s *server) publicBase(r *http.Request) string {
	if s.rp != nil {
		return s.rp.Origin
	}
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

// ---------- the public side ----------

var nightKeyRE = regexp.MustCompile(`^[A-Za-z0-9]{10}$`)

// photoNight: the band and the night behind /p/{slug}/avond/{key}, when its page shows.
func (s *server) photoNight(r *http.Request) (int64, store.BandPage, store.PubPage, bool) {
	ws, p, ok := s.visiblePublicBand(r.Context(), r.PathValue("slug"))
	if !ok || !p.Public.Photos || !nightKeyRE.MatchString(r.PathValue("key")) || s.media == nil {
		return 0, p, store.PubPage{}, false
	}
	n, err := s.st.PublicNightByKey(r.Context(), ws, r.PathValue("key"))
	if err != nil || len(n.Photos) == 0 {
		return 0, p, n, false
	}
	return ws, p, n, true
}

type nightPhotoView struct {
	N             int
	Src, Thumb    string
	Alt, By       string
	Width, Height int
	Asked         bool
}

type avondView struct {
	Name, Slug, Initials, Key, Date, Label, Caption string
	URL, Image, Desc, Title                         string
	Logo, Indexable, Asked                          bool
	Photos                                          []nightPhotoView
	Replay, Next                                    string
}

// nightLabel (§4.6): a gig marked public on the page shows its place; any
// other gig only "Optreden"; a rehearsal or studio day its kind; a night
// without a planner event only its date.
func (s *server) nightLabel(ctx context.Context, ws int64, n store.Night) string {
	if n.Event == 0 {
		return ""
	}
	e, err := s.st.Event(ctx, ws, n.Event)
	if err != nil {
		return ""
	}
	switch e.Kind {
	case "repetitie":
		return "Repetitie"
	case "studio":
		return "Studiodag"
	}
	if place := s.st.PublicGigPlace(ctx, ws, n.Event); place != "" {
		return "Optreden · " + place
	}
	return "Optreden"
}

func (s *server) photoNightPage(w http.ResponseWriter, r *http.Request) {
	ws, p, pg, ok := s.photoNight(r)
	if !ok {
		notFoundPage(w, r)
		return
	}
	ctx := r.Context()
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	night, _ := store.ParseNight(pg.Night)
	base := s.publicBase(r)
	v := avondView{Name: b.Name, Slug: p.Public.Slug, Initials: bandInitials(b.Name), Key: pg.Key, Date: nlDateLong(night.Day), Label: s.nightLabel(ctx, ws, night),
		Caption: pg.Caption, Logo: p.Public.Logo && b.Logo != 0, Indexable: p.Public.Indexable, Asked: r.URL.Query().Get("verzoek") == "verstuurd"}
	names := map[int64]string{}
	if list, err := s.st.PublicNames(ctx, ws); err == nil {
		for _, x := range list {
			names[x.Member] = x.Name
		}
	}
	prefix := "/p/" + p.Public.Slug + "/avond/" + pg.Key + "/"
	for i, ph := range pg.Photos {
		v.Photos = append(v.Photos, nightPhotoView{N: ph.Pos, Src: prefix + strconv.Itoa(ph.Pos) + ".jpg", Thumb: prefix + strconv.Itoa(ph.Pos) + ".t.jpg",
			Alt: fmt.Sprintf("Foto %d van %d van %s, %s.", i+1, len(pg.Photos), b.Name, nlDateShort(night.Day)), By: names[ph.Uploader], Width: ph.Width, Height: ph.Height})
	}
	v.URL = base + "/p/" + p.Public.Slug + "/avond/" + pg.Key
	v.Image = base + prefix + strconv.Itoa(v.Photos[0].N) + ".p.jpg"
	v.Title = b.Name + " · " + nlDateShort(night.Day)
	v.Desc = pg.Caption
	if v.Desc == "" {
		v.Desc = strconv.Itoa(len(v.Photos)) + " foto's"
		if len(v.Photos) == 1 {
			v.Desc = "1 foto"
		}
	}
	for _, row := range s.publicLiveRows(ctx, ws, 0) {
		if row.Replay && (night.Event != 0 && row.Event == night.Event || row.Date == night.Day) {
			v.Replay = "/kijken/" + row.Key
			break
		}
	}
	if p.Public.Gigs {
		if gigs, _ := s.st.PageGigs(ctx, ws, true, true); len(gigs) > 0 {
			v.Next = nlDateShort(gigs[0].Day)
			if gigs[0].Place != "" {
				v.Next += ", " + gigs[0].Place
			}
		}
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	h.Set("Referrer-Policy", "no-referrer")
	if !v.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	if err := photoNightTmpl.Execute(w, v); err != nil {
		serverErr(w, err)
	}
}

// The copies of a public photo: the display copy, its thumbnail, or the
// link preview (og:image), a smaller re-encode chat apps accept (WhatsApp
// drops previews over a few hundred kilobytes).
const (
	copyDisplay = iota
	copyThumb
	copyPreview
)

const (
	previewPx = 1200
	previewQ  = 78
)

// nightPhotoFile: "3.jpg" (display copy), "3.t.jpg" (thumbnail) or "3.p.jpg" (link preview).
func nightPhotoFile(f string) (int, int, bool) {
	num, ok := strings.CutSuffix(f, ".jpg")
	kind := copyDisplay
	if n, cut := strings.CutSuffix(num, ".t"); cut {
		num, kind = n, copyThumb
	} else if n, cut := strings.CutSuffix(num, ".p"); cut {
		num, kind = n, copyPreview
	}
	n, err := strconv.Atoi(num)
	if !ok || err != nil || n < 1 || n > 99 || strconv.Itoa(n) != num {
		return 0, 0, false
	}
	return n, kind, true
}

func (s *server) nightPhoto(w http.ResponseWriter, r *http.Request) {
	_, _, pg, ok := s.photoNight(r)
	n, kind, okFile := nightPhotoFile(r.PathValue("file"))
	if !ok || !okFile {
		notFoundPage(w, r)
		return
	}
	i := slices.IndexFunc(pg.Photos, func(p store.PubPagePhoto) bool { return p.Pos == n })
	if i < 0 {
		notFoundPage(w, r)
		return
	}
	s.servePublicCopy(w, r, pg.Photos[i].Media, kind)
}

// servePublicCopy serves a re-encoded copy (no metadata) of a photo the
// caller already checked. Never the original.
func (s *server) servePublicCopy(w http.ResponseWriter, r *http.Request, media int64, kind int) {
	name := mDisplay(media)
	if kind == copyThumb {
		name = mThumb(media)
	}
	f, err := s.media.Open(name)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Cache-Control", photoCache)
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Disposition", "inline")
	if kind == copyPreview {
		// Made on request from the display copy: crawlers ask once per link,
		// behind the public limiter.
		img, err := jpeg.Decode(io.LimitReader(f, 32<<20))
		if err != nil {
			notFoundPage(w, r)
			return
		}
		var buf bytes.Buffer
		if err := jpeg.Encode(&buf, fitImage(img, previewPx), &jpeg.Options{Quality: previewQ}); err != nil {
			serverErr(w, err)
			return
		}
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(buf.Bytes()))
		return
	}
	http.ServeContent(w, r, "", time.Time{}, f)
}

// ---------- Sta jij hierop? ----------

type photoRequestView struct {
	Name, Slug, Key, Date, Token, Message, Contact, Error string
	N                                                     int
	Thumb, Back                                           string
}

func (s *server) photoRequestToken(issued int64) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	fmt.Fprintf(m, "fotoverzoek.%d", issued)
	return strconv.FormatInt(issued, 10) + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

func (s *server) checkPhotoRequestToken(tok string) string {
	ts, _, ok := strings.Cut(tok, ".")
	issued, err := strconv.ParseInt(ts, 10, 64)
	if !ok || err != nil || !hmac.Equal([]byte(tok), []byte(s.photoRequestToken(issued))) {
		return "Het formulier is verlopen. Vul het opnieuw in."
	}
	age := time.Since(time.Unix(issued, 0))
	if age < askMinAge {
		return "Dat ging erg snel. Lees het na en verstuur het opnieuw."
	}
	if age > askMaxAge {
		return "Het formulier is verlopen. Vul het opnieuw in."
	}
	return ""
}

func (s *server) photoRequestForm(w http.ResponseWriter, r *http.Request) {
	ws, p, pg, ok := s.photoNight(r)
	n, err := strconv.Atoi(r.PathValue("n"))
	i := -1
	if ok && err == nil {
		i = slices.IndexFunc(pg.Photos, func(x store.PubPagePhoto) bool { return x.Pos == n })
	}
	if i < 0 {
		notFoundPage(w, r)
		return
	}
	ctx := r.Context()
	b, _ := s.st.Band(ctx, ws)
	night, _ := store.ParseNight(pg.Night)
	back := "/p/" + p.Public.Slug + "/avond/" + pg.Key
	v := photoRequestView{Name: b.Name, Slug: p.Public.Slug, Key: pg.Key, Date: nlDateShort(night.Day), N: n, Thumb: back + "/" + strconv.Itoa(n) + ".t.jpg", Back: back,
		Token: s.photoRequestToken(time.Now().Unix())}
	render := func(status int) {
		h := w.Header()
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		h.Set("X-Robots-Tag", "noindex, nofollow")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", strings.Replace(publicCSP("'none'"), "form-action 'none'", "form-action 'self'", 1))
		w.WriteHeader(status)
		photoRequestTmpl.Execute(w, v)
	}
	if r.Method != http.MethodPost {
		render(http.StatusOK)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "Te groot of onleesbaar.", http.StatusBadRequest)
		return
	}
	f := r.PostForm
	msg, _ := cleanText(strings.TrimSpace(f.Get("message")), store.PhotoRequestMessage)
	okMsg := utf8.RuneCountInString(strings.TrimSpace(f.Get("message"))) <= store.PhotoRequestMessage
	v.Message, v.Contact = msg, cleanName(f.Get("contact"), 1000)
	done := back + "?verzoek=verstuurd#f" + strconv.Itoa(n)
	if f.Get("website") != "" { // the honeypot: looks fine, stores nothing
		http.Redirect(w, r, done, http.StatusSeeOther)
		return
	}
	again := func(status int, why string) {
		v.Error = why
		if s.checkPhotoRequestToken(f.Get("t")) == "" && status != http.StatusTooManyRequests {
			v.Token = f.Get("t")
		}
		render(status)
	}
	if why := s.checkPhotoRequestToken(f.Get("t")); why != "" {
		again(http.StatusBadRequest, why)
		return
	}
	if !okMsg || utf8.RuneCountInString(v.Contact) > store.PhotoRequestContact {
		again(http.StatusBadRequest, "Dat is te lang. Maak het wat korter.")
		return
	}
	if ok, rate := s.photoGuard.admit(s.limits.client(r), f.Get("t"), time.Now().Unix(), photoReqPerClient); !ok {
		w.Header().Set("Retry-After", "3600")
		if rate {
			again(http.StatusTooManyRequests, "Je stuurde vandaag al een paar verzoeken. Probeer het morgen opnieuw.")
		} else {
			again(http.StatusBadRequest, "Dit verzoek is al verstuurd.")
		}
		return
	}
	media := pg.Photos[i].Media
	id, notify, err := s.st.AddPhotoRequest(ctx, ws, media, "page", msg, v.Contact)
	if errors.Is(err, store.ErrRequestsFull) {
		w.Header().Set("Retry-After", "3600")
		again(http.StatusTooManyRequests, "Deze band kreeg vandaag al veel verzoeken. Probeer het morgen opnieuw.")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if notify {
		s.told(s.st.NotifyPhotos(ctx, ws, 0, pg.Night, "req:"+strconv.FormatInt(id, 10), 0))
	}
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "media", Path: "/api/media?night=" + pg.Night},
		func(id int64) bool { return store.Full(s.mediaTier(context.Background(), id)) })
	http.Redirect(w, r, done, http.StatusSeeOther)
}

// ---------- the consent link ----------

type consentView struct {
	Band, Initials, Asker, Date, Code, Token, State string // State: ask | yes | no | expired | asked
	Photos                                          []string
	Live                                            bool // the link can still answer
}

func (s *server) consentToken(code string, issued int64) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	fmt.Fprintf(m, "toestemming.%s.%d", code, issued)
	return strconv.FormatInt(issued, 10) + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

func (s *server) checkConsentToken(code, tok string) bool {
	ts, _, ok := strings.Cut(tok, ".")
	issued, err := strconv.ParseInt(ts, 10, 64)
	return ok && err == nil && hmac.Equal([]byte(tok), []byte(s.consentToken(code, issued))) && time.Since(time.Unix(issued, 0)) < askMaxAge
}

var consentCodeRE = regexp.MustCompile(`^[A-Za-z0-9_-]{16,40}$`)

// consentAsk: the link behind {code}, while its band may still have a page.
func (s *server) consentAsk(r *http.Request) (store.PhotoAsk, bool) {
	code := r.PathValue("code")
	if s.publicOff || s.media == nil || !consentCodeRE.MatchString(code) {
		return store.PhotoAsk{}, false
	}
	a, err := s.st.PhotoAskByCode(r.Context(), code)
	if err != nil || !s.st.MayPublic(r.Context(), a.Workspace) {
		return a, false
	}
	return a, true
}

func (s *server) consentPage(w http.ResponseWriter, r *http.Request) {
	a, ok := s.consentAsk(r)
	if !ok {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Robots-Tag", "noindex")
		w.WriteHeader(http.StatusNotFound)
		w.Write([]byte("Deze link werkt niet (meer).\n"))
		return
	}
	ctx, code := r.Context(), r.PathValue("code")
	status := http.StatusOK
	asked := false
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
		if r.ParseForm() != nil || !s.checkConsentToken(code, r.PostForm.Get("t")) {
			status = http.StatusBadRequest
		} else {
			switch r.PostForm.Get("a") {
			case "yes", "no":
				yes := r.PostForm.Get("a") == "yes"
				if err := s.st.AnswerPhotoAsk(ctx, a, yes); err == nil {
					what := "nee:"
					if yes {
						what = "ja:"
					}
					if s.st.NotifyPhotoMember(ctx, a.By, a.Night, what+strconv.FormatInt(a.ID, 10), 0) {
						s.told([]int64{a.By})
					}
					s.hub.publishTo(a.Workspace, liveEvent{Type: "changed", Topic: "media", Path: "/api/media?night=" + a.Night},
						func(id int64) bool { return store.Full(s.mediaTier(context.Background(), id)) })
				} else {
					status = http.StatusConflict
				}
			case "request": // after a yes: only a request to the band; the photos stay
				if a.Answer != "yes" {
					status = http.StatusConflict
					break
				}
				if ok, _ := s.photoGuard.admit(s.limits.client(r), r.PostForm.Get("t"), time.Now().Unix(), photoReqPerClient); !ok {
					status = http.StatusTooManyRequests
					break
				}
				for _, mid := range a.Media {
					id, notify, err := s.st.AddPhotoRequest(ctx, a.Workspace, mid, "link", "", "")
					if errors.Is(err, store.ErrRequestsFull) {
						status = http.StatusTooManyRequests
						break
					}
					if err == nil && notify {
						s.told(s.st.NotifyPhotos(ctx, a.Workspace, 0, a.Night, "req:"+strconv.FormatInt(id, 10), 0))
					}
				}
				asked = status == http.StatusOK
			default:
				status = http.StatusBadRequest
			}
		}
		if a2, err := s.st.PhotoAskByCode(ctx, code); err == nil {
			a = a2
		}
	}
	b, _ := s.st.Band(ctx, a.Workspace)
	night, _ := store.ParseNight(a.Night)
	v := consentView{Band: b.Name, Initials: bandInitials(b.Name), Date: nlDateLong(night.Day), Code: code, Token: s.consentToken(code, time.Now().Unix()), Live: !s.st.AskExpired(a)}
	if a.By != 0 {
		if m, err := s.st.MemberByID(ctx, a.Workspace, a.By); err == nil {
			v.Asker = m.DisplayName
		}
	}
	switch {
	case asked:
		v.State = "asked"
	case a.Answer == "yes":
		v.State = "yes"
	case a.Answer == "no":
		v.State = "no"
	case !v.Live:
		v.State = "expired"
	default:
		v.State = "ask"
	}
	if v.Live || a.Answer == "yes" {
		photos, _ := s.st.PhotoAskMedia(ctx, a)
		for i := range photos {
			v.Photos = append(v.Photos, "/toestemming/"+code+"/"+strconv.Itoa(i+1)+".jpg")
		}
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", strings.Replace(publicCSP("'none'"), "form-action 'none'", "form-action 'self'", 1))
	w.WriteHeader(status)
	consentTmpl.Execute(w, v)
}

func (s *server) consentPhoto(w http.ResponseWriter, r *http.Request) {
	a, ok := s.consentAsk(r)
	n, kind, okFile := nightPhotoFile(r.PathValue("file"))
	if !ok || !okFile || kind != copyDisplay || s.st.AskExpired(a) && a.Answer != "yes" {
		notFoundPage(w, r)
		return
	}
	photos, _ := s.st.PhotoAskMedia(r.Context(), a)
	if n > len(photos) {
		notFoundPage(w, r)
		return
	}
	s.servePublicCopy(w, r, photos[n-1].ID, copyDisplay)
	w.Header().Set("Cache-Control", "no-store")
}

// ---------- on the band page and under the replay ----------

type publicNightBlock struct {
	Href, Date, Label, Cover, Count string
	Thumbs                          []string
}

// publicPhotoBlock: the newest three nights with public photos, then the
// earlier ones as lines (date and count).
func (s *server) publicPhotoBlock(ctx context.Context, ws int64, p store.BandPage) (recent, earlier []publicNightBlock) {
	if !p.Public.Photos || s.media == nil {
		return nil, nil
	}
	pages, err := s.st.PublicNights(ctx, ws)
	if err != nil {
		return nil, nil
	}
	for i, pg := range pages {
		night, _ := store.ParseNight(pg.Night)
		href := "/p/" + p.Public.Slug + "/avond/" + pg.Key
		blk := publicNightBlock{Href: href, Date: nlDateShort(night.Day), Count: photoCount(len(pg.Photos))}
		if i >= 3 {
			earlier = append(earlier, blk)
			continue
		}
		blk.Label = s.nightLabel(ctx, ws, night)
		blk.Cover = href + "/" + strconv.Itoa(pg.Photos[0].Pos) + ".jpg"
		for _, ph := range pg.Photos[1:min(4, len(pg.Photos))] {
			blk.Thumbs = append(blk.Thumbs, href+"/"+strconv.Itoa(ph.Pos)+".t.jpg")
		}
		recent = append(recent, blk)
	}
	return recent, earlier
}

func photoCount(n int) string {
	if n == 1 {
		return "1 foto"
	}
	return strconv.Itoa(n) + " foto's"
}

type watchPhotos struct {
	Href   string
	Thumbs []string
}

// replayPhotos: the strip under a public replay, when the band put photos of
// that night on its page.
func (s *server) replayPhotos(ctx context.Context, row publicLiveRow) *watchPhotos {
	if row.Band == 0 || s.media == nil {
		return nil
	}
	page, err := s.st.BandPageOf(ctx, row.Band)
	if err != nil {
		return nil
	}
	if _, _, ok := s.visiblePublicBand(ctx, page.Public.Slug); !ok || !page.Public.Photos {
		return nil
	}
	pages, err := s.st.PublicNights(ctx, row.Band)
	if err != nil {
		return nil
	}
	for _, pg := range pages {
		night, _ := store.ParseNight(pg.Night)
		if row.Event != 0 && night.Event == row.Event || row.Event == 0 && row.Date != "" && night.Day == row.Date {
			href := "/p/" + page.Public.Slug + "/avond/" + pg.Key
			out := &watchPhotos{Href: href}
			for _, ph := range pg.Photos[:min(4, len(pg.Photos))] {
				out.Thumbs = append(out.Thumbs, href+"/"+strconv.Itoa(ph.Pos)+".t.jpg")
			}
			return out
		}
	}
	return nil
}

func nlDateLong(day string) string {
	d, err := time.Parse("2006-01-02", day)
	if err != nil {
		return day
	}
	return fmt.Sprintf("%s %d %s", strings.ToUpper(nlDays[d.Weekday()][:1])+nlDays[d.Weekday()][1:], d.Day(), nlMonths[d.Month()-1])
}

func nlDateShort(day string) string {
	d, err := time.Parse("2006-01-02", day)
	if err != nil {
		return day
	}
	return fmt.Sprintf("%s %d %s", nlDays[d.Weekday()], d.Day(), nlMonths[d.Month()-1])
}

// ---------- templates (no script) ----------

const photoPageCSS = `:root{--ink:#172523;--cream:#fff8e9;--orange:#ff744e;--mint:#b6dfc8;--line:#d6d3c4;--mut:#5b6762}
*{box-sizing:border-box}body{margin:0;background:var(--cream);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
a{color:inherit;text-underline-offset:.25em}:focus-visible{outline:3px solid currentColor;outline-offset:3px}
.wrap{max-width:1230px;margin:auto;padding:clamp(16px,4vw,40px)}
.top{display:flex;align-items:center;gap:12px;margin-bottom:18px}.top a{font-weight:700;text-decoration:none;display:flex;align-items:center;gap:10px}
.ini{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:var(--ink);color:var(--cream);font-weight:800}
h1{font-size:clamp(30px,5vw,56px);line-height:1.05;letter-spacing:-.04em;margin:0 0 6px}
.muted{color:var(--mut)}.cap{max-width:60ch;margin:6px 0 0}
.btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:10px 18px;border-radius:30px;border:1px solid #79928a;text-decoration:none;font-weight:680;background:#fff;color:var(--ink);font:inherit;cursor:pointer}
.btn.pri{background:var(--orange);border-color:transparent;color:#151c19}
.acts{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}
.strip{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:4px 0 12px;margin:0;list-style:none}
.strip li{flex:0 0 88%;scroll-snap-align:center;margin:0}
.strip img{width:100%;height:min(70vh,640px);object-fit:cover;border-radius:12px;display:block;background:#ddd}
.strip figcaption{display:flex;justify-content:space-between;gap:10px;font-size:14px;margin-top:6px}
@media(min-width:900px){.strip{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));overflow:visible}.strip li{flex:auto}.strip img{height:auto;aspect-ratio:4/3}}
.note{background:#e8f3ec;border-radius:12px;padding:12px 16px;margin:12px 0}
.err{background:#fde8e2}
form label{display:block;margin:12px 0}form input,form textarea{display:block;width:100%;font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px;margin-top:4px;background:#fff}
.hp{position:absolute;left:-9999px}
.ph{max-width:420px;width:100%;border-radius:12px;display:block}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));margin:12px 0}.grid img{width:100%;border-radius:12px;display:block}
footer{border-top:1px solid var(--line);margin-top:28px;padding-top:12px;font-size:14px;display:flex;gap:14px;flex-wrap:wrap}`

var photoNightTmpl = template.Must(template.New("avond").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · Akkoord</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">{{end}}
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Akkoord"><meta property="og:locale" content="nl_NL">
<meta property="og:title" content="{{.Title}}"><meta property="og:description" content="{{.Desc}}"><meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}"><meta property="og:image:alt" content="Foto van {{.Name}}, {{.Date}}">
<meta name="twitter:card" content="summary_large_image"><meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>` + photoPageCSS + `</style></head>
<body><main class="wrap">
<div class="top"><a href="/p/{{.Slug}}">{{if .Logo}}<img src="/p/{{.Slug}}/logo" alt="" width="44" height="44" style="border-radius:50%">{{else}}<span class="ini" aria-hidden="true">{{.Initials}}</span>{{end}}<span>{{.Name}}</span></a></div>
<h1 id="nightTitle">{{.Date}}</h1>
<p class="muted" id="nightLabel">{{if .Label}}{{.Label}} · {{end}}{{len .Photos}} foto{{if ne (len .Photos) 1}}'s{{end}}</p>
{{if .Caption}}<p class="cap" id="nightCaption">{{.Caption}}</p>{{end}}
{{if .Asked}}<p class="note" id="askedNote" role="status">Verzoek verstuurd. De band beslist; de foto blijft tot dan staan.</p>{{end}}
<ul class="strip" id="nightPhotos">{{range .Photos}}<li id="f{{.N}}"><figure style="margin:0"><img src="{{.Src}}" alt="{{.Alt}}"{{if .Width}} width="{{.Width}}" height="{{.Height}}"{{end}} loading="lazy" decoding="async">
<figcaption><span>{{if .By}}Foto: {{.By}}{{end}}</span><a href="/p/{{$.Slug}}/avond/{{$.Key}}/{{.N}}/verzoek" rel="nofollow" data-weg>Sta jij hierop?</a></figcaption></figure></li>{{end}}</ul>
<div class="acts">{{if .Replay}}<a class="btn pri" href="{{.Replay}}" id="nightReplay">Terugkijken</a>{{end}}
<a class="btn" href="/p/{{.Slug}}/avond/{{.Key}}" id="nightShare">Deel deze avond</a>
<a class="btn" href="/p/{{.Slug}}">Naar de bandpagina</a></div>
{{if .Next}}<p class="muted" id="nightNext">Volgende keer: {{.Next}}</p>{{end}}
<p class="muted" style="font-size:14px">Sta je op een foto en wil je dat niet? Tik op <b>Sta jij hierop?</b> onder de foto: de band krijgt je verzoek en beslist.</p>
<footer><span>Akkoord</span><a href="/melden?u=/p/{{.Slug}}/avond/{{.Key}}" rel="nofollow">Melden</a><a href="/privacy">Privacy</a></footer>
</main></body></html>`))

var photoRequestTmpl = template.Must(template.New("verzoek").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sta jij op deze foto? · {{.Name}} · Akkoord</title><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<style>` + photoPageCSS + `</style></head>
<body><main class="wrap" style="max-width:640px">
<h1 style="font-size:32px">Sta jij op deze foto?</h1>
<img class="ph" src="{{.Thumb}}" alt="De foto van {{.Name}}, {{.Date}}">
<p>Wil je hem niet openbaar? Vraag het de band. Zij krijgen je verzoek met de foto en beslissen. De foto blijft staan tot een lid van de band kiest.</p>
{{if .Error}}<p class="note err" id="reqErr" role="alert">{{.Error}}</p>{{end}}
<form method="post" action="/p/{{.Slug}}/avond/{{.Key}}/{{.N}}/verzoek" id="reqForm">
<input type="hidden" name="t" value="{{.Token}}">
<label>Bericht aan de band (mag leeg)<textarea name="message" rows="3" maxlength="500">{{.Message}}</textarea></label>
<label>Hoe kan de band je bereiken? (mag leeg)<input name="contact" maxlength="120" value="{{.Contact}}" autocomplete="off"></label>
<div class="hp" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off"></label></div>
<p class="muted" style="font-size:14px">Alleen de band ziet wat je invult. Na 90 dagen is het weg.</p>
<div class="acts"><a class="btn" href="{{.Back}}#f{{.N}}">Annuleren</a><button class="btn pri" type="submit">Verzoek sturen</button></div>
</form>
</main></body></html>`))

var consentTmpl = template.Must(template.New("toestemming").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Band}} vraagt of een foto openbaar mag</title>
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<meta property="og:title" content="{{.Band}} vraagt of een foto openbaar mag"><meta property="og:description" content="Geen account nodig. Openen beantwoordt niets.">
<style>` + photoPageCSS + `</style></head>
<body><main class="wrap" style="max-width:760px">
<div class="top"><span class="ini" aria-hidden="true">{{.Initials}}</span><b>{{.Band}}</b><span class="muted">geen account nodig</span></div>
{{if eq .State "ask"}}<h1 style="font-size:34px">Mag deze foto openbaar?</h1>
<p>{{if .Asker}}{{.Asker}} van {{end}}{{.Band}} vraagt of {{if gt (len .Photos) 1}}deze foto's{{else}}deze foto{{end}} van {{.Date}} op de openbare bandpagina mag.</p>
{{else if eq .State "yes"}}<h1 style="font-size:34px">Je zei ja</h1><p class="note" id="consentYes" role="status">Je zei ja. De foto staat op de bandpagina.</p>
{{else if eq .State "asked"}}<h1 style="font-size:34px">Verzoek verstuurd</h1><p class="note" id="consentAsked" role="status">De band heeft je verzoek. Zij beslissen.</p>
{{else if eq .State "no"}}<h1 style="font-size:34px">Je zei liever niet</h1><p class="note" id="consentNo" role="status">Je zei liever niet. De foto gaat niet online via deze vraag. De band ziet je antwoord.</p>
{{else}}<h1 style="font-size:34px">Deze vraag is verlopen</h1><p class="note" id="consentExpired" role="status">Er kwam geen antwoord op tijd. De foto blijft bij de band; ze vragen het je misschien opnieuw.</p>{{end}}
{{if .Photos}}<div class="grid">{{range .Photos}}<img src="{{.}}" alt="De foto waar het om gaat">{{end}}</div>{{end}}
{{if eq .State "ask"}}<form method="post" action="/toestemming/{{.Code}}" id="consentForm"><input type="hidden" name="t" value="{{.Token}}">
<div class="acts"><button class="btn" name="a" value="no" id="consentNoBtn">Liever niet</button><button class="btn pri" name="a" value="yes" id="consentYesBtn">Ja, mag openbaar</button></div></form>
<p class="muted" style="font-size:14px">Wil je later van gedachten veranderen, open dan deze link opnieuw. De band ziet alleen je antwoord.</p>
{{else if eq .State "yes"}}<form method="post" action="/toestemming/{{.Code}}" id="consentReqForm"><input type="hidden" name="t" value="{{.Token}}">
<button class="btn" name="a" value="request" id="consentReqBtn">Toch liever niet? Laat het de band weten</button></form>
{{else if and (eq .State "no") .Live}}<form method="post" action="/toestemming/{{.Code}}" id="consentAgainForm"><input type="hidden" name="t" value="{{.Token}}">
<button class="btn" name="a" value="yes" id="consentAgainBtn">Toch wel</button></form>{{end}}
<footer><span>Akkoord</span><a href="/privacy">Privacy</a></footer>
</main></body></html>`))

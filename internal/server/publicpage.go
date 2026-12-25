package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The opt-in public band page (DESIGN §6.6, docs/SOCIAL.md §6): the one
// surface of the social layer without an account. Rendered here on the
// server: no app bundle, no script, no external resource. It shows only what
// a lid switched on: bio, links, the logo, confirmed gigs marked public (and
// their .ics), takes marked Openbaar (own work, ticked by a lid). Never song
// text, chords, setlists, notes, or member names without the member's own
// opt-in. Off (404) unless the band turned it on, the server runs with
// -public-pages (default on) and the band's plan allows it.
//
//	GET /p/{slug}                 the page (noindex unless "vindbaar voor zoekmachines")
//	GET /p/{slug}/agenda.ics      the public gigs (?id=N: that one gig, the row's own calendar link)
//	GET /p/{slug}/logo            the logo, when shown
//	GET /p/{slug}/photo           the group photo, when the logo is shown
//	GET /p/{slug}/og.jpg          the link preview card, 1200×630 (bandcard.go)
//	POST /p/{slug}/vraag          Vraag het de band: a visitor's question (publicquestion.go)
//	GET /p/{slug}/take/{id}?e=&t= a take marked Openbaar: a signed URL that expires, Range requests
//	GET /p/{slug}/member/{id}/photo the picture of a member who shows their name and photo
//	GET /p/{slug}/bericht/{pid}   a public post (publicpost.go)
//
// Every path is under a rate limiter (publicPerIP requests a minute per
// client, publicGlobal misses a minute for the server: rateLimit). Images a page pulls
// in (logo, photos, covers, night photos and their thumbnails) count against
// a budget of their own (publicImagesPerIP, publicImagesGlobal), so a
// photo-rich page never uses up a visitor's page views (W89); so does the
// audio it plays, every range request included (publicMediaPerIP,
// publicMediaGlobal; W92). Over a budget the visitor gets a short page in
// their language with Retry-After, an /api route JSON (busyPage). Content-hashed
// bundles and fonts are static files outside these limiters.

// WithPublicPages switches the public band pages on or off for the server.
func WithPublicPages(on bool) Option { return func(s *server) { s.publicOff = !on } }

const (
	publicPerIP, publicGlobal = 60, 1200
	// The images' own budget: ten pages' worth of photos a minute per client.
	publicImagesPerIP, publicImagesGlobal = 600, 12000
	// The audio's own budget (W92): a player asks for ranges as it buffers
	// and seeks, a few per play; a venue on one wifi plays many at once.
	publicMediaPerIP, publicMediaGlobal = 1200, 24000
	takeURLLife                         = 6 * time.Hour
)

func (s *server) publicRoutes(mux *http.ServeMux, proxy netip.Addr) {
	lim := &rateLimit{proxy: proxy, perIP: publicPerIP, global: publicGlobal}
	mux.HandleFunc("GET /p/{slug}", lim.wrap(s.publicPage))
	mux.HandleFunc("GET /p/{slug}/agenda.ics", lim.wrap(s.publicICS))
	mux.HandleFunc("GET /p/{slug}/logo", lim.image(s.publicLogo))
	mux.HandleFunc("GET /p/{slug}/photo", lim.image(s.publicPhoto))
	mux.HandleFunc("GET /p/{slug}/og.jpg", lim.wrap(s.publicCard))   // the link preview card (bandcard.go)
	mux.HandleFunc("POST /p/{slug}/vraag", lim.wrap(s.postQuestion)) // Vraag het de band (publicquestion.go)
	mux.HandleFunc("GET /p/{slug}/take/{id}", lim.media(s.publicTake))
	mux.HandleFunc("GET /p/{slug}/member/{id}/photo", lim.image(s.publicMemberPhoto))
	s.publicAgendaRoutes(mux, lim) // the public agenda (publicagenda.go)
	s.fanRoutes(mux, lim)          // Aanhang worden (fanrequests.go)
	s.secretRoutes(mux, lim)
	s.publicReleaseRoutes(mux, lim)  // public releases, the feed and Melden (publicrelease.go)
	s.mailFollowRoutes(mux, lim)     // Volgen per e-mail (mailfollow.go)
	s.publicPhotoRoutes(mux, lim)    // photos of the night (publicphotos.go)
	s.pressKitPublicRoutes(mux, lim) // the press kit (presskit.go)
}

// rateLimit counts every request per client address, per minute, and the
// misses (an answer of 400 or more) for the server. Once the server's
// misses reach the ceiling, only the clients that missed this minute wait:
// guessing slugs stays bounded, and the visitors of a band page that goes
// round never fill the ceiling for everyone else. The number of clients a
// minute keeps is bounded by maxClients.
type rateLimit struct {
	mu            sync.Mutex
	proxy         netip.Addr
	perIP, global int
	minute        int64
	total         int                // misses this minute
	byIP          map[netip.Addr]int // requests this minute
	missed        map[netip.Addr]bool
	images        *rateLimit // the images' own budget (image), made on first use
	audio         *rateLimit // the audio's own budget (media), made on first use
}

// media wraps a route that serves audio a public page plays (a public take,
// a release's sound and download, a musician's track, a secret link's
// audio): every range or seek request counts against the audio's own
// budget, never against the page views (W92).
func (l *rateLimit) media(next http.HandlerFunc) http.HandlerFunc {
	l.mu.Lock()
	if l.audio == nil {
		l.audio = &rateLimit{proxy: l.proxy, perIP: publicMediaPerIP, global: publicMediaGlobal}
	}
	m := l.audio
	l.mu.Unlock()
	return m.wrap(next)
}

// image wraps a route that serves an image a public page embeds: it counts
// against the images' own budget, never against the page views (W89).
func (l *rateLimit) image(next http.HandlerFunc) http.HandlerFunc {
	l.mu.Lock()
	if l.images == nil {
		l.images = &rateLimit{proxy: l.proxy, perIP: publicImagesPerIP, global: publicImagesGlobal}
	}
	img := l.images
	l.mu.Unlock()
	return img.wrap(next)
}

func (l *rateLimit) wrap(next http.HandlerFunc) http.HandlerFunc {
	a := &attempts{proxy: l.proxy}
	return func(w http.ResponseWriter, r *http.Request) {
		ip := a.client(r)
		l.mu.Lock()
		m := time.Now().Unix() / 60
		if m != l.minute || l.byIP == nil {
			l.minute, l.total, l.byIP, l.missed = m, 0, map[netip.Addr]int{}, map[netip.Addr]bool{}
		}
		_, known := l.byIP[ip]
		over := l.byIP[ip] >= l.perIP || l.total >= l.global && l.missed[ip] || !known && len(l.byIP) >= maxClients
		if !over {
			l.byIP[ip]++
		}
		l.mu.Unlock()
		if over {
			busyPage(w, r, secondsLeft(time.Now()))
			return
		}
		res := &linkResponse{ResponseWriter: w}
		next(res, r)
		if res.failed {
			l.mu.Lock()
			if l.minute == m {
				l.total++
				l.missed[ip] = true
			}
			l.mu.Unlock()
		}
	}
}

// publicBand: the band behind slug when its public page may be shown.
func (s *server) publicBand(w http.ResponseWriter, r *http.Request) (int64, store.BandPage, bool) {
	ws, p, ok := s.visiblePublicBand(r.Context(), r.PathValue("slug"))
	if !ok {
		notFoundPage(w, r)
	}
	return ws, p, ok
}

func (s *server) visiblePublicBand(ctx context.Context, slug string) (int64, store.BandPage, bool) {
	if s.publicOff || !validSlug(slug) {
		return 0, store.BandPage{}, false
	}
	ws, err := s.st.PublicBand(ctx, slug)
	if err != nil || !s.st.MayPublic(ctx, ws) {
		return 0, store.BandPage{}, false
	}
	p, err := s.st.BandPageOf(ctx, ws)
	if err != nil || !p.Public.On || s.st.ModHidden(ctx, "band", ws) { // beheer hid the band after a report: its public pages go too
		return 0, store.BandPage{}, false
	}
	return ws, p, true
}

func notFoundPage(w http.ResponseWriter, r *http.Request) {
	t := textFor(requestLang(r))
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.WriteHeader(http.StatusNotFound)
	w.Write([]byte(t.T("pub.gone") + "\n"))
}

func (s *server) takeToken(ws, id, exp int64) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	fmt.Fprintf(m, "pubtake.%d.%d.%d", ws, id, exp)
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// takeURL: a signed URL for a public take, stable for an hour.
func (s *server) takeURL(slug string, ws, id int64) string {
	exp := time.Now().Add(takeURLLife).Truncate(time.Hour).Unix()
	return fmt.Sprintf("/p/%s/take/%d?e=%d&t=%s", slug, id, exp, s.takeToken(ws, id, exp))
}

// publicView is everything the template gets: built from the filtered
// lists only, so nothing else of the band can reach the page.
type publicView struct {
	Streams, Replays                                    []publicLiveRow
	Name, Slug, Bio, Initials, Region, Desc, URL, Image string
	Genres                                              []string
	Links                                               []publicLink
	Logo, Indexable, Agenda, Boekbaar                   bool
	// NoBooking: neither Vraag het de band nor a mediator takes a booking
	// here (W34, F5); the booking line says how to reach the band instead.
	NoBooking bool
	Photo                                               string // the group photo's URL, behind the logo's switch
	Ask                                                 *publicAsk
	Gigs                                                []publicGig
	Takes                                               []publicTake
	Releases                                            []publicRel
	Upcoming                                            []publicRel
	Posts                                               []publicPostLine
	Names                                               []publicMember
	Door                                                publicDoor         // the place's name and the public overviews (publichouse.go)
	Follow                                              *followBlock       // Volgen: per e-mail (mailfollow.go), podcast, Aanhang; the page's one follow door (M49)
	FanOpen                                             bool               // Aanhang worden: only while the band and the server take requests
	Nights, Earlier                                     []publicNightBlock // photos of the night (publicphotos.go)
	Kit                                                 bool               // the press kit is on (presskit.go)
	Clip                                                *kitClipView       // the kit's clip while the kit is on and its source public (W75)
}

type publicLink struct{ Kind, Label, Href string }

// publicGig: one public gig row. Night, ICS and Watch are where the row goes
// for a fan who asks "when, and put it in my calendar" (A1 1B): the night
// page while it is public, this gig alone as a calendar entry, and the
// night's watch link while its stream is public.
type publicGig struct {
	Date, Day, Month, Weekday, Time, Place, With string
	Night, ICS, Watch, WatchLabel                string
}
type publicTake struct {
	Name, Date, Src, Length string
	Bars                    []waveBar
}
type publicRel struct{ Title, Date, Href, Cover, Audio string }
type publicPostLine struct{ Author, Date, Text, Href string }

// publicMember: a member who ticked their own name (and maybe their photo).
type publicMember struct {
	Name, Roles, Initials, Photo string
	Page                         string // the member's own public musician page (/muzikant/…), when it is on
	Hue                          int
}

// waveBar: one bar of a take's static waveform (SVG units, viewBox 0 0 64 24).
type waveBar struct{ X, Y, H string }

const waveBars = 64

// takeWave: a take's overview peaks (min/max int8 pairs) as waveBars bars,
// drawn by the page without script. nil without peaks.
func takeWave(raw json.RawMessage) []waveBar {
	var p []int
	if json.Unmarshal(raw, &p) != nil || len(p) < 2*waveBars {
		return nil
	}
	pairs := len(p) / 2
	lv := make([]float64, waveBars)
	top := 0.0
	for i := range lv {
		for k := i * pairs / waveBars; k < (i+1)*pairs/waveBars; k++ {
			lv[i] = math.Max(lv[i], math.Max(math.Abs(float64(p[2*k])), math.Abs(float64(p[2*k+1]))))
		}
		top = math.Max(top, lv[i])
	}
	if top == 0 {
		return nil
	}
	out := make([]waveBar, waveBars)
	for i, v := range lv {
		h := math.Max(1.5, 24*v/top)
		out[i] = waveBar{X: strconv.FormatFloat(float64(i)+0.15, 'f', 2, 64), Y: strconv.FormatFloat((24-h)/2, 'f', 2, 64), H: strconv.FormatFloat(h, 'f', 2, 64)}
	}
	return out
}

func clock(sec float64) string {
	if sec <= 0 {
		return ""
	}
	n := int(sec + 0.5)
	return fmt.Sprintf("%d:%02d", n/60, n%60)
}

var nlDays = [...]string{"zo", "ma", "di", "wo", "do", "vr", "za"}
var nlMon = [...]string{"jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"}
var nlMonths = [...]string{"januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"}

func nlDate(day string) string {
	d, err := time.Parse("2006-01-02", day)
	if err != nil {
		return day
	}
	return fmt.Sprintf("%s %d %s %d", nlDays[d.Weekday()], d.Day(), nlMonths[d.Month()-1], d.Year())
}

// nlShortDate: "di 22 dec", for a button that must stay on one line.
func nlShortDate(day string) string {
	d, err := time.Parse("2006-01-02", day)
	if err != nil {
		return day
	}
	return fmt.Sprintf("%s %d %s", nlDays[d.Weekday()], d.Day(), nlMon[d.Month()-1])
}

func (s *server) publicPage(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	var ask *publicAsk
	if p.Public.Ask {
		ask = &publicAsk{Token: s.askToken(time.Now().Unix()), Sent: r.URL.Query().Get("vraag") == "verstuurd"}
	}
	s.renderPublicPage(w, r, ws, p, http.StatusOK, ask)
}

// renderPublicPage: the page from the filtered lists only, with the question
// form in the state ask gives (nil when the band switched it off).
func (s *server) renderPublicPage(w http.ResponseWriter, r *http.Request, ws int64, p store.BandPage, status int, ask *publicAsk) {
	ctx := r.Context()
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	t := s.publicText(w, r)
	v := publicView{Ask: ask, Name: b.Name, Slug: p.Public.Slug, Initials: bandInitials(b.Name), Region: regionName(p.Region), Genres: p.Genres, Indexable: p.Public.Indexable}
	for _, row := range s.publicLiveRows(ctx, ws, 0) {
		if row.Replay {
			if row.Date != "" {
				row.Date = t.Long(row.Date)
			}
			// One button per night: its watch link shows the newest replay.
			if !slices.ContainsFunc(v.Replays, func(o publicLiveRow) bool { return o.Href() == row.Href() }) {
				v.Replays = append(v.Replays, row)
			}
		} else {
			v.Streams = append(v.Streams, row)
		}
	}
	if p.Public.Gigs {
		v.Streams = append(v.Streams, s.watchPlans(ctx, store.SceneLiveScope{Band: ws}, 0)...)
	}
	if p.Public.Bio {
		v.Bio = b.Bio
	}
	if p.Public.Logo && b.Logo != 0 {
		v.Logo = true
	}
	if p.Public.Logo && b.Photo != 0 { // the group photo: behind the logo's switch
		v.Photo = "/p/" + p.Public.Slug + "/photo?v=" + strconv.FormatInt(b.Photo, 10)
	}
	if p.Public.Links {
		for _, l := range []publicLink{{"spotify", "Spotify", p.Links.Spotify}, {"bandcamp", "Bandcamp", p.Links.Bandcamp}, {"youtube", "YouTube", p.Links.YouTube}, {"instagram", "Instagram", p.Links.Instagram}, {"website", "Website", p.Links.Website}} {
			if l.Href != "" {
				v.Links = append(v.Links, l)
			}
		}
	}
	if p.Public.Gigs {
		gigs, _ := s.st.PageGigs(ctx, ws, true, true)
		watch := map[int64]publicLiveRow{} // a live stream first, else the planned one
		for _, row := range v.Streams {
			if o, ok := watch[row.Event]; row.Event != 0 && (!ok || o.Upcoming && !row.Upcoming) {
				watch[row.Event] = row
			}
		}
		for _, g := range gigs {
			at := g.Start
			if g.Start == "" && g.Part != "" {
				at = t.T("pub.part." + g.Part)
			}
			pg := publicGig{Date: t.Long(g.Day), Time: at, Place: g.Place, With: g.With,
				ICS: "/p/" + p.Public.Slug + "/agenda.ics?id=" + strconv.FormatInt(g.Event, 10)}
			if s.nightIsPublic(r, g.Event) {
				pg.Night = "/uitagenda/" + strconv.FormatInt(g.Event, 10)
			}
			if w, ok := watch[g.Event]; ok {
				pg.Watch, pg.WatchLabel = w.Href(), t.T("pub.p.gigStream")
				if !w.Upcoming {
					pg.WatchLabel = t.T("pub.p.watchLive")
				}
			}
			if d, err := time.Parse("2006-01-02", g.Day); err == nil {
				pg.Day, pg.Month, pg.Weekday = strconv.Itoa(d.Day()), t.MonthShort(g.Day), t.Weekday(g.Day)
			}
			v.Gigs = append(v.Gigs, pg)
		}
	}
	if p.Public.Takes && s.recDir != "" {
		takes, _ := s.st.PageTakes(ctx, ws, false)
		for _, tk := range takes {
			if tk.Public {
				pt := publicTake{Name: tk.Name, Date: t.Long(tk.Day), Src: s.takeURL(p.Public.Slug, ws, tk.ID), Length: clock(tk.Duration)}
				if _, rec, err := s.st.PageTake(ctx, ws, tk.ID); err == nil {
					pt.Bars = takeWave(rec.Peaks)
				}
				v.Takes = append(v.Takes, pt)
			}
		}
	}
	v.Nights, v.Earlier = s.publicPhotoBlock(ctx, ws, p)
	v.Upcoming = s.publicUpcoming(ctx, ws, p.Public.Slug)
	v.Releases = s.publicRelRows(ctx, ws, p.Public.Slug, b.Logo, t)
	names, _ := s.st.PublicNames(ctx, ws)
	for _, x := range s.publicPosts(ctx, ws, publicPostsOnPage, true) { // public posts (publicpost.go)
		v.Posts = append(v.Posts, publicPostLine{Author: postAuthor(x, b.Name, names), Date: t.Long(msDay(x.At)), Text: clipRunes(x.Body, 280),
			Href: "/p/" + p.Public.Slug + "/bericht/" + strconv.FormatInt(x.ID, 10)})
	}
	for _, n := range names {
		pm := publicMember{Name: n.Name, Roles: strings.Join(n.Roles, ", "), Initials: bandInitials(n.Name), Hue: int(math.Round(math.Mod(float64(n.Member)*137.508, 360)))} // the app's avatar colour (avatar.ts)
		pm.Page = s.musicianPagePath(ctx, s.st.MemberAccount(ctx, n.Member))
		if n.Photo > 0 {
			pm.Photo = fmt.Sprintf("/p/%s/member/%d/photo?v=%d", p.Public.Slug, n.Member, n.Photo)
		}
		v.Names = append(v.Names, pm)
	}
	// OpenGraph: an absolute URL when the server knows its address.
	base := ""
	if s.rp != nil {
		base = s.rp.Origin
	} else {
		scheme := "http"
		if secure(r) {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	v.URL = base + "/p/" + p.Public.Slug
	// A chat app's large card: made from the photo or logo (bandcard.go).
	v.Image = v.URL + "/og.jpg?v=" + bandCardKey(p.Public.Logo, b.Photo, b.Logo)
	v.Agenda = s.publicAgendaOn(r)
	v.Door = s.publicDoor(r, "", t)
	// An organiser can ask for an evening through a mediator (/avond) only
	// while the server has one; otherwise Vraag het de band is the door (E59).
	v.Boekbaar = s.st.BoekbaarOf(ctx, ws).On && s.st.HasMediator(ctx)
	v.NoBooking = ask == nil && !v.Boekbaar
	if k, err := s.st.PressKitOf(ctx, ws); err == nil && k.On {
		v.Kit = true
		v.Clip = s.kitClip(ctx, ws, p, k, t, base)
	}
	v.Follow = s.mailFollowBlock(r, p, b.Name, "/p/"+p.Public.Slug+"/volgen", t.Lang)
	// One Volgen door (M49): the mail form with the other ways under it.
	v.FanOpen = s.fanClosed(r, ws) == ""
	var more []followLink
	if len(v.Releases) > 0 || len(v.Posts) > 0 {
		more = append(more, followLink{ID: "volgFeed", Href: "/p/" + p.Public.Slug + "/feed.rss", Label: t.T("pub.p.followRSS")})
	}
	if len(v.Gigs) > 0 {
		more = append(more, followLink{ID: "volgICS", Href: "/p/" + p.Public.Slug + "/agenda.ics", Label: t.T("pub.p.ics")})
	}
	if v.FanOpen {
		more = append(more, followLink{ID: "volgFans", Href: "#aanhang", Label: t.T("pub.p.fansJoin")})
	}
	if v.Follow == nil && len(more) > 0 && more[0].ID != "volgFans" { // Aanhang alone has its own block below
		v.Follow = &followBlock{NoForm: true, Lang: t.Lang, L: map[string]string{"title": t.T("pub.p.followTitle", "name", b.Name), "jump": t.T("pub.p.follow")}}
	}
	if v.Follow != nil {
		v.Follow.More, v.Follow.L["jump"] = more, t.T("pub.p.follow")
	}
	if v.Image == "" {
		v.Image = base + "/brand/icon-512.png"
	}
	v.Desc = v.Bio
	if v.Desc == "" {
		parts := []string{v.Name}
		if v.Region != "" {
			parts = append(parts, v.Region)
		}
		v.Desc = strings.Join(append(parts, v.Genres...), " · ")
	}
	v.Desc = strings.Join(strings.Fields(v.Desc), " ")
	if rs := []rune(v.Desc); len(rs) > 200 {
		v.Desc = string(rs[:199]) + "…"
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	csp := publicCSP("'none'")
	if ask != nil || v.Follow != nil { // the question and follow forms post to this page's own routes
		csp = strings.Replace(csp, "form-action 'none'", "form-action 'self'", 1)
	}
	h.Set("Content-Security-Policy", csp)
	if !v.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	if ask != nil && (ask.Error != "" || ask.Sent) || r.URL.Query().Get("volgen") != "" {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	w.WriteHeader(status)
	if err := publicTmpl.Execute(w, t, v); err != nil {
		serverErr(w, err)
	}
}

// publicRelRows: the band's public releases (eigen werk only,
// publicrelease.go) as rows with a signed player URL and the cover.
func (s *server) publicRelRows(ctx context.Context, ws int64, slug string, logo int64, t pubText) []publicRel {
	var out []publicRel
	for _, c := range s.publicReleases(ctx, ws) {
		x, href := c.x, "/p/"+slug+"/r/"+strconv.FormatInt(c.x.ID, 10)
		rel := publicRel{Title: x.Title, Date: t.Long(x.Day), Href: href}
		if s.recDir != "" || c.video.ID != 0 {
			rel.Audio = s.relURL(slug, ws, x.ID, "a")
		}
		if x.Cover == "image" && x.CoverV > 0 {
			rel.Cover = href + "/cover?v=" + strconv.FormatInt(x.CoverV, 10)
		} else if x.Cover == "logo" && logo != 0 {
			rel.Cover = href + "/cover?v=" + strconv.FormatInt(logo, 10)
		}
		out = append(out, rel)
	}
	return out
}

func bandInitials(name string) string {
	var out []rune
	for _, f := range strings.Fields(name) {
		rs := []rune(f)
		if len(rs) > 0 && len(out) < 2 {
			out = append(out, []rune(strings.ToUpper(string(rs[0])))...)
		}
	}
	return string(out)
}

func (s *server) publicICS(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, _ := s.st.Band(ctx, ws)
	var evs []store.Event
	// ?id=N: that one public gig, for the row's own "In je agenda zetten".
	one, file := int64(0), p.Public.Slug+".ics"
	if q := r.URL.Query().Get("id"); q != "" {
		one, _ = strconv.ParseInt(q, 10, 64)
		if one <= 0 {
			notFoundPage(w, r)
			return
		}
		file = p.Public.Slug + "-" + q + ".ics"
	}
	if p.Public.Gigs {
		gigs, _ := s.st.PageGigs(ctx, ws, true, true)
		for _, g := range gigs {
			if one != 0 && g.Event != one {
				continue
			}
			e, err := s.st.Event(ctx, ws, g.Event)
			if err != nil {
				continue
			}
			// Project the same approved fields as the public page. Fetching
			// the sequence must never bring back an unshared planner place.
			evs = append(evs, store.Event{ID: g.Event, Day: g.Day, Part: g.Part, Start: g.Start, Place: g.Place,
				State: "bevestigd", Kind: "optreden", Rev: e.Rev, UpdatedAt: e.UpdatedAt})
		}
	}
	if one != 0 && len(evs) == 0 {
		notFoundPage(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.Header().Set("Content-Disposition", `inline; filename="`+file+`"`)
	page := s.baseURL(r) + "/p/" + p.Public.Slug + "#gigs" // the public page: the address stays in the band
	w.Write([]byte(ics(b.Name, r.Host, evs, func(store.Event) string { return page })))
}

func (s *server) publicLogo(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	if !p.Public.Logo {
		notFoundPage(w, r)
		return
	}
	mime, b, v, err := s.st.BandLogo(r.Context(), ws)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	serveImage(w, r, mime, b, v)
}

// publicPhoto: the band's group photo, behind the logo's switch.
func (s *server) publicPhoto(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	if !p.Public.Logo {
		notFoundPage(w, r)
		return
	}
	mime, b, v, err := s.st.BandPhoto(r.Context(), ws)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	serveImage(w, r, mime, b, v)
}

// publicMemberPhoto: only for a member who ticked both their name and their photo.
func (s *server) publicMemberPhoto(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	mime, b, v, err := s.st.PublicPhoto(r.Context(), ws, id)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	w.Header().Set("X-Robots-Tag", "noindex")
	serveSocialImage(w, r, mime, b, v) // short-lived: unticking takes effect soon
}

func (s *server) publicTake(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	exp, err2 := strconv.ParseInt(r.URL.Query().Get("e"), 10, 64)
	tok := r.URL.Query().Get("t")
	if err != nil || err2 != nil || exp < time.Now().Unix() || !p.Public.Takes || s.recDir == "" ||
		!hmac.Equal([]byte(tok), []byte(s.takeToken(ws, id, exp))) {
		notFoundPage(w, r)
		return
	}
	t, rec, err := s.st.PageTake(r.Context(), ws, id)
	if err != nil || !t.Public { // revoked, unpublished or not own work: gone at once
		notFoundPage(w, r)
		return
	}
	w.Header().Set("X-Robots-Tag", "noindex")
	s.serveTakeFile(w, r, rec)
}

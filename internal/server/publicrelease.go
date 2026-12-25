package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/xml"
	"fmt"
	"html/template"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Public releases (DESIGN §7.0.5): a band's release with audience "public"
// on the band's public page, for people without an account. Server pages
// have no app bundle or external resource. The release page alone has the
// isolated player enhancement (releasepreview.go). Only eigen
// werk is ever public: the take's tick is read again on every request, so
// unticking it (or the operator switching covers off) takes the release off
// at once. Shown: cover, title, band, day, the band's note, the audio and
// the credits a visitor may read (store.Credits: a guest name the band typed,
// and a member or card only once that person agreed and allowed the public
// page). Never song text, chords, scat, setlists, other takes, other member
// names, the uploader or any count.
//
//	GET /p/{slug}/r/{rid}                   the release page
//	GET /p/{slug}/r/{rid}/audio?e=&t=       the take, signed (page: hours; feed: days), Range, no-store
//	GET /p/{slug}/r/{rid}/download?e=&t=    the take as a file, only while download and eigen werk
//	GET /p/{slug}/r/{rid}/cover             the cover picture (or the band's logo when chosen)
//	GET /p/{slug}/r/{rid}/embed             the player alone, for an iframe on another site
//	GET /p/{slug}/feed.rss                  RSS 2.0 of the public releases, with enclosures, and public posts
//
// Unknown, off, withdrawn, hidden, cover and not-public all give the same 404.

func (s *server) publicReleaseRoutes(mux *http.ServeMux, lim *rateLimit) {
	s.publicCardRoutes(mux, lim)
	mux.HandleFunc("GET /luisteren", lim.wrap(s.pubDiscover))
	mux.HandleFunc("GET /luisteren/feed.rss", lim.wrap(s.pubDiscover))
	mux.HandleFunc("GET /p/{slug}/r/{rid}", lim.wrap(s.pubReleasePage))
	mux.HandleFunc("GET /p/{slug}/r/{rid}/audio", lim.media(s.pubReleaseAudio))
	mux.HandleFunc("GET /p/{slug}/r/{rid}/download", lim.media(s.pubReleaseDownload))
	mux.HandleFunc("GET /p/{slug}/r/{rid}/og.jpg", lim.wrap(s.pubReleasePreview))
	mux.HandleFunc("GET /p/{slug}/r/{rid}/cover", lim.image(s.pubReleaseCover))
	mux.HandleFunc("GET /p/{slug}/r/{rid}/upcoming-cover", lim.image(s.publicUpcomingCover))
	mux.HandleFunc("GET /p/{slug}/r/{rid}/embed", lim.wrap(s.pubReleaseEmbed))
	mux.HandleFunc("POST /p/{slug}/r/{rid}/listen", lim.wrap(s.pubReleaseListen))
	mux.HandleFunc("POST /muzikant/{slug}/r/{rid}/listen", lim.wrap(s.pubMusicianListen))
	mux.HandleFunc("GET /p/{slug}/feed.rss", lim.wrap(s.pubFeed))
	mux.HandleFunc("GET /p/{slug}/bericht/{pid}", lim.wrap(s.pubPostPage))
	s.noticeRoutes(mux, lim) // Melden without an account (publicnotice.go); the post page is publicpost.go
}

const feedURLLife = 7 * 24 * time.Hour

// publicRelease: release id of band ws when it is public now.
func (s *server) publicRelease(ctx context.Context, ws, id int64) (releaseCtx, bool) {
	return s.publicCandidate(ctx, ws, id, false)
}

func (s *server) publicCandidate(ctx context.Context, ws, id int64, upcoming bool) (releaseCtx, bool) {
	x, err := s.st.ReleaseByID(ctx, id)
	if err != nil || x.Band != ws || (x.ReleaseAt != 0) != upcoming || upcoming && !x.Announce {
		return releaseCtx{}, false
	}
	c := releaseCtx{x: x}
	if x.MediaID != 0 {
		s.loadReleaseVideo(ctx, &c)
	} else if rec, err := s.st.Recording(ctx, ws, x.Recording); err == nil && rec.ReleaseSource() {
		c.rec, c.recOK = rec, true
	} else if x.State == "live" {
		s.withdrawRelease(ctx, x.ID) // the take follows
		return c, false
	}
	if x.MediaID == 0 {
		c.own = s.st.ReleaseOwnWork(ctx, x, c.rec)
	}
	c.aud = store.EffectiveAudience(x.Audience, c.own, s.st.ReleaseCoversOn(ctx))
	return c, c.live() && c.own && c.aud == store.AudPublic
}

// publicReleases: band ws's public releases, newest day first.
func (s *server) publicReleases(ctx context.Context, ws int64) []releaseCtx {
	xs, err := s.st.BandReleases(ctx, ws, true)
	if err != nil {
		return nil
	}
	var out []releaseCtx
	for _, x := range xs {
		if x.Audience != store.AudPublic {
			continue
		}
		if c, ok := s.publicRelease(ctx, ws, x.ID); ok {
			out = append(out, c)
		}
	}
	return out
}

// pubRelease: the band and release of the request when both are public.
func (s *server) pubRelease(w http.ResponseWriter, r *http.Request) (store.BandPage, releaseCtx, bool) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return p, releaseCtx{}, false
	}
	id, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		notFoundPage(w, r)
		return p, releaseCtx{}, false
	}
	c, ok := s.publicRelease(r.Context(), ws, id)
	if !ok {
		notFoundPage(w, r)
	}
	return p, c, ok
}

func (s *server) relToken(ws, id, exp int64, what string) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	fmt.Fprintf(m, "pubrel.%s.%d.%d.%d", what, ws, id, exp)
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// relURL: a signed URL for a public release's audio or download. what "a"
// (the page's player: about 6 hours, stable for an hour), "f" (a feed's
// enclosure: at least 7 days, stable for a day, so podcast apps can play
// it later) or "d" (the download).
func (s *server) relURL(slug string, ws, id int64, what string) string {
	now := time.Now()
	var exp int64
	route := "audio"
	switch what {
	case "f":
		exp = now.Truncate(24 * time.Hour).Add(feedURLLife + 24*time.Hour).Unix()
	default:
		exp = now.Add(takeURLLife).Truncate(time.Hour).Unix()
	}
	if what == "d" {
		route = "download"
	}
	root := "/p/"
	if ws < 0 {
		root = "/muzikant/"
	}
	return fmt.Sprintf(root+"%s/r/%d/%s?e=%d&k=%s&t=%s", slug, id, route, exp, what, s.relToken(ws, id, exp, what))
}

// signedRel: is the request's e/k/t a valid, unexpired signature for route
// ("audio": k a or f; "download": k d)?
func (s *server) signedRel(r *http.Request, ws, id int64, route string) bool {
	q := r.URL.Query()
	exp, err := strconv.ParseInt(q.Get("e"), 10, 64)
	k := q.Get("k")
	if err != nil || exp < time.Now().Unix() {
		return false
	}
	if route == "audio" && k != "a" && k != "f" || route == "download" && k != "d" {
		return false
	}
	return hmac.Equal([]byte(q.Get("t")), []byte(s.relToken(ws, id, exp, k)))
}

func (s *server) pubReleaseAudio(w http.ResponseWriter, r *http.Request) {
	_, c, ok := s.pubRelease(w, r)
	if !ok {
		return
	}
	if s.recDir == "" && c.video.ID == 0 || !s.signedRel(r, c.x.Band, c.x.ID, "audio") {
		notFoundPage(w, r)
		return
	}
	w.Header().Set("X-Robots-Tag", "noindex")
	s.servePlay(w, r, c, 0)
}

func (s *server) pubReleaseDownload(w http.ResponseWriter, r *http.Request) {
	_, c, ok := s.pubRelease(w, r)
	if !ok {
		return
	}
	if s.recDir == "" && c.video.ID == 0 || !c.x.Download || !s.signedRel(r, c.x.Band, c.x.ID, "download") {
		notFoundPage(w, r)
		return
	}
	if c.video.ID != 0 {
		s.serveReleaseSound(w, r, c, true)
		return
	}
	f, err := s.publicCopy(r.Context(), s.recPublic(c.rec)) // without its container tags (pubcopy.go)
	h := w.Header()
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Disposition", `attachment; filename="`+fileName(c.x.Title)+"."+c.rec.Ext+`"`)
	servePublicFile(w, r, f, err, c.rec.Mime, time.Unix(c.rec.CreatedAt, 0))
}

// fileName: a title as a safe file name.
func fileName(title string) string {
	return strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`"\/:*?<>|`, r) {
			return '-'
		}
		return r
	}, title)
}

func (s *server) pubReleaseCover(w http.ResponseWriter, r *http.Request) {
	_, c, ok := s.pubRelease(w, r)
	if !ok {
		return
	}
	s.serveAnnouncementCover(w, r, c.x)
}

func (s *server) serveAnnouncementCover(w http.ResponseWriter, r *http.Request, x store.Release) {
	ctx := r.Context()
	switch x.Cover {
	case "image":
		if mime, b, v, err := s.st.ReleaseCover(ctx, x.ID); err == nil {
			serveSocialImage(w, r, mime, b, v) // short and private: a withdrawal is soon gone everywhere
			return
		}
	case "logo":
		if mime, b, v, err := s.st.BandLogo(ctx, x.Band); err == nil {
			serveSocialImage(w, r, mime, b, v)
			return
		}
	}
	notFoundPage(w, r)
}

// pubReleaseView is everything the release templates get.
type pubReleaseView struct {
	ListenJS                                                                                                  template.JS // the listen report (releaselisten.js): the detail page and the embed
	Listen                                                                                                    string      // where it reports (numbers.go)
	Script                                                                                                    template.JS
	Following, Ask                                                                                            bool
	Login, FollowPath                                                                                         string
	Premiere                                                                                                  bool
	Video                                                                                                     string
	IsVideo                                                                                                   bool
	Wave                                                                                                      string
	Links                                                                                                     []store.ReleaseLink
	Credits                                                                                                   []store.ReleaseCredit
	Band, Slug, OwnerURL, Title, Date, Note, Initials, Audio, Download, Cover, URL, Image, Desc, Feed, Melden string
	Updated, Indexable                                                                                        bool
	Door                                                                                                      publicDoor   // the public overviews (publichouse.go)
	Follow                                                                                                    *followBlock // Volgen per e-mail on a band's release (mailfollow.go)
}

func (s *server) pubReleaseOut(r *http.Request, p store.BandPage, c releaseCtx) (pubReleaseView, error) {
	ctx := r.Context()
	b, err := s.st.Band(ctx, c.x.Band)
	if err != nil {
		return pubReleaseView{}, err
	}
	return s.releasePublicView(r, c, b.Name, p.Public.Slug, p.Public.Indexable), nil
}

func (s *server) releasePublicView(r *http.Request, c releaseCtx, name, slug string, indexable bool) pubReleaseView {
	ctx := r.Context()
	owner, pathBase := c.x.Band, "/p/"+slug
	if c.x.Account != 0 {
		owner, pathBase = -c.card.ID, "/muzikant/"+slug
	}
	id := strconv.FormatInt(c.x.ID, 10)
	path := pathBase + "/r/" + id
	base := s.baseURL(r)
	v := pubReleaseView{Wave: releaseWave(c), Links: s.st.ReleaseLinks(ctx, c.x.ID), Credits: s.st.Credits(ctx, c.x.ID, 0, false), OwnerURL: pathBase, Band: name, Slug: slug, Title: c.x.Title, Date: s.pageText(r).Long(c.x.Day), Note: c.x.Note, Initials: bandInitials(name),
		URL: base + path, Indexable: indexable, Feed: pathBase + "/feed.rss", Melden: "/melden?u=" + path,
		Updated: c.x.TakeRev > 0 && c.rec.SourceRev > c.x.TakeRev, Listen: path + "/listen"}
	if s.recDir != "" || c.video.ID != 0 {
		v.Audio = s.relURL(slug, owner, c.x.ID, "a")
		if c.x.Download {
			v.Download = s.relURL(slug, owner, c.x.ID, "d")
		}
	}
	v.Cover = s.publicReleaseCoverPath(ctx, c, path)
	v.Image = base + "/brand/icon-512.png"
	if v.Cover != "" {
		v.Image = base + v.Cover
	}
	v.Desc = name + " · " + v.Date
	if c.x.Note != "" {
		v.Desc = strings.Join(strings.Fields(c.x.Note), " ")
		if rs := []rune(v.Desc); len(rs) > 200 {
			v.Desc = string(rs[:199]) + "…"
		}
	}
	return v
}

func (s *server) publicReleaseCoverPath(ctx context.Context, c releaseCtx, path string) string {
	switch c.x.Cover {
	case "image":
		if c.x.CoverV > 0 {
			return path + "/cover?v=" + strconv.FormatInt(c.x.CoverV, 10)
		}
	case "logo":
		if _, _, lv, err := s.st.BandLogo(ctx, c.x.Band); err == nil {
			return path + "/cover?v=" + strconv.FormatInt(lv, 10)
		}
	}
	return ""
}

// publicCSP: the public pages' policy (§6.6), with frame-ancestors chosen
// per page. The notice form posts to itself and discovery filters use GET.
func publicCSP(ancestors string) string {
	return "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors " + ancestors
}

func (s *server) pubReleasePage(w http.ResponseWriter, r *http.Request) {
	p, c, ok := s.pubRelease(w, r)
	if !ok {
		return
	}
	v, err := s.pubReleaseOut(r, p, c)
	if err != nil {
		serverErr(w, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	if !v.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	t := s.publicText(w, r)
	s.releasePlayer(w, r, c, &v, p.Public.Ask)
	v.Door = s.publicDoor(r, "", t)
	if c.x.Account == 0 {
		if v.Follow = s.mailFollowBlock(r, p, v.Band, "/p/"+v.Slug+"/volgen?r="+strconv.FormatInt(c.x.ID, 10), t.Lang); v.Follow != nil {
			h.Set("Content-Security-Policy", strings.Replace(h.Get("Content-Security-Policy"), "form-action 'none'", "form-action 'self'", 1))
		}
	}
	if err := pubReleaseTmpl.Execute(w, t, v); err != nil {
		serverErr(w, err)
	}
}

// pubReleaseEmbed: the player alone, for an iframe. The one route that any
// site may frame (frame-ancestors *, no X-Frame-Options).
func (s *server) pubReleaseEmbed(w http.ResponseWriter, r *http.Request) {
	p, c, ok := s.pubRelease(w, r)
	if !ok {
		return
	}
	v, err := s.pubReleaseOut(r, p, c)
	if err != nil {
		serverErr(w, err)
		return
	}
	h := w.Header()
	h.Del("X-Frame-Options")
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", releaseEmbedPolicy)
	h.Set("X-Robots-Tag", "noindex, nofollow")
	v.ListenJS = template.JS(releaseListenJS) // a fixed embedded asset
	if err := pubEmbedTmpl.Execute(w, s.publicText(w, r), v); err != nil {
		serverErr(w, err)
	}
}

// ---------- the feed ----------

type podRSS struct {
	XMLName xml.Name   `xml:"rss"`
	Version string     `xml:"version,attr"`
	Atom    string     `xml:"xmlns:atom,attr"`
	Channel podChannel `xml:"channel"`
}

type podChannel struct {
	Title       string    `xml:"title"`
	Link        string    `xml:"link"`
	Self        rssSelf   `xml:"atom:link"`
	Description string    `xml:"description"`
	Language    string    `xml:"language"`
	BuildDate   string    `xml:"lastBuildDate"`
	TTL         int       `xml:"ttl"`
	Image       *podImage `xml:"image,omitempty"`
	Items       []podItem `xml:"item"`
}

type podImage struct {
	URL   string `xml:"url"`
	Title string `xml:"title"`
	Link  string `xml:"link"`
}

type podItem struct {
	Title       string       `xml:"title"`
	Link        string       `xml:"link"`
	Description string       `xml:"description"`
	GUID        rssGUID      `xml:"guid"`
	PubDate     string       `xml:"pubDate"`
	Enclosure   *podEnclosed `xml:"enclosure,omitempty"`
}

type podEnclosed struct {
	URL    string `xml:"url,attr"`
	Length int64  `xml:"length,attr"`
	Type   string `xml:"type,attr"`
}

// pubFeed: RSS 2.0 of the band's public releases and posts, for podcast
// apps and feed readers, newest first. Each item's enclosure is a signed audio URL valid at least 7
// days, renewed on every poll. Nothing about the reader is stored.
func (s *server) pubFeed(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	base, slug := s.baseURL(r), p.Public.Slug
	desc := "Releases en berichten van " + b.Name + " op Akkoord."
	if p.Public.Bio && strings.TrimSpace(b.Bio) != "" {
		desc = b.Bio
	}
	doc := podRSS{Version: "2.0", Atom: "http://www.w3.org/2005/Atom", Channel: podChannel{
		Title: b.Name, Link: base + "/p/" + slug, Self: rssSelf{Href: base + "/p/" + slug + "/feed.rss", Rel: "self", Type: "application/rss+xml"},
		Description: desc, Language: "nl", BuildDate: time.Now().UTC().Format(time.RFC1123Z), TTL: 60,
	}}
	if p.Public.Logo && b.Logo != 0 {
		doc.Channel.Image = &podImage{URL: base + "/p/" + slug + "/logo?v=" + strconv.FormatInt(b.Logo, 10), Title: b.Name, Link: base + "/p/" + slug}
	}
	host := r.Host
	if host == "" {
		host = "akkoord"
	}
	type dated struct {
		at time.Time
		it podItem
	}
	var items []dated
	for _, c := range s.publicReleases(ctx, ws) {
		page := base + "/p/" + slug + "/r/" + strconv.FormatInt(c.x.ID, 10)
		at := releasePubDate(c.x)
		it := podItem{Title: c.x.Title, Link: page, Description: c.x.Note,
			GUID:    rssGUID{Value: fmt.Sprintf("release-%d@%s", c.x.ID, host)},
			PubDate: at.Format(time.RFC1123Z)}
		if s.recDir != "" || c.video.ID != 0 {
			it.Enclosure = &podEnclosed{URL: base + s.relURL(slug, ws, c.x.ID, "f"), Length: s.publicSize(c.rec), Type: c.rec.Mime}
		}
		items = append(items, dated{at, it})
	}
	// Public posts (publicpost.go): text items without an enclosure; a post
	// that announces a release is that release's item already.
	for _, p := range s.publicPosts(ctx, ws, publicPostsInFeed, true) {
		at := time.UnixMilli(p.At).UTC()
		items = append(items, dated{at, podItem{Title: postTitle(p.Body, 80), Link: base + "/p/" + slug + "/bericht/" + strconv.FormatInt(p.ID, 10),
			Description: p.Body, GUID: rssGUID{Value: fmt.Sprintf("post-%d@%s", p.ID, host)}, PubDate: at.Format(time.RFC1123Z)}})
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].at.After(items[j].at) })
	for _, d := range items {
		doc.Channel.Items = append(doc.Channel.Items, d.it)
	}
	out, err := xml.MarshalIndent(doc, "", "  ")
	if err != nil {
		serverErr(w, err)
		return
	}
	feedHeaders(w, "application/rss+xml; charset=utf-8")
	w.Write([]byte(xml.Header))
	w.Write(out)
	w.Write([]byte("\n"))
}

// releasePubDate: the release's day at noon (UTC), or when it was made.
func releasePubDate(x store.Release) time.Time {
	if d, err := time.Parse("2006-01-02", x.Day); err == nil {
		return d.Add(12 * time.Hour)
	}
	return time.UnixMilli(x.CreatedAt).UTC()
}

// ---------- the templates ----------

const pubReleaseStyle = `:root{--ink:#172523;--cream:#fff8e9;--orange:#ff744e;--mint:#b6dfc8;--line:#d6d3c4}
*{box-sizing:border-box}
body{margin:0;background:var(--cream);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
h1,h2,p{margin:0}
a{color:inherit;text-underline-offset:.25em;text-decoration-thickness:1px}
:focus-visible{outline:3px solid currentColor;outline-offset:4px}
.cov{width:100%;aspect-ratio:1;border-radius:14px;object-fit:cover;display:grid;place-items:center;background:linear-gradient(125deg,#ffc071 25%,var(--orange) 25% 63%,#ec5539 63% 74%,#1d5149 74% 84%,var(--mint) 84%);color:var(--cream);font-weight:900;letter-spacing:-.05em}
.cov span{display:grid;place-items:center;width:58%;aspect-ratio:1;border-radius:50%;background:var(--ink)}
audio{display:block;width:100%;min-width:0;height:44px}
.badge{display:inline-block;font-size:12px;font-weight:700;padding:1px 8px;border-radius:20px;background:var(--mint);margin-left:6px}
.btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:8px 18px;border-radius:30px;border:1px solid var(--ink);text-decoration:none;font-weight:680}
.btn.pri{background:var(--orange);border-color:transparent;color:#151c19}`

var pubReleaseTmpl = newPubTemplate("r", `<!DOCTYPE html>
<html lang="{{lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · {{.Band}} · Akkoord</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">{{end}}
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="music.song">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="{{locale}}">
<meta property="og:title" content="{{.Title}} · {{.Band}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="{{.Band}}" href="{{.Feed}}">
<style>`+pubReleaseStyle+`
.wrap{max-width:960px;margin:auto;padding:clamp(20px,5vw,56px)}
.rel{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:clamp(20px,4vw,44px);align-items:start}
.cov{font-size:clamp(40px,8vw,84px)}
.meta{display:grid;gap:14px;min-width:0}
.kicker{font-size:13px;font-weight:760;letter-spacing:.1em;text-transform:uppercase;color:#4d5e59}
h1{font-size:clamp(32px,5vw,56px);font-weight:900;line-height:1.05;letter-spacing:-.05em}
.note{white-space:pre-line;max-width:60ch}
.acts{display:flex;gap:10px;flex-wrap:wrap}
.cov{height:auto}
[hidden]{display:none!important}
button{color:inherit;background:none;font:inherit;cursor:pointer}
#listen{display:grid;grid-template-columns:52px minmax(0,1fr);align-items:center;gap:4px 14px}
#listen button{grid-row:span 2;width:52px;height:52px;background:var(--ink);color:var(--cream);border:none;border-radius:50%;font-weight:800;font-size:21px}
#listen label{position:relative;display:grid;align-items:center;min-height:44px;background:linear-gradient(to right,var(--orange) var(--pos),var(--line) var(--pos));border-radius:8px;overflow:hidden}
#listen label:focus-within{outline:3px solid;outline-offset:3px}
#listen input{position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:pointer;opacity:0}
#listen span{font-size:13px;font-variant-numeric:tabular-nums}
.acct{margin:0;color:#4d5e59}.acct a{font-weight:700;color:var(--ink);display:inline-flex;align-items:center;min-height:44px}
.volg{margin-block:8px 0}
.foot{display:flex;gap:10px 20px;flex-wrap:wrap;align-items:center;margin-top:34px;font-size:14px}
.foot a{display:inline-flex;align-items:center;min-height:44px}@media(max-width:700px){.foot a{justify-content:center;min-width:44px}}
@media (pointer:coarse){.foot a{min-width:44px}} /* COH-12: the same targets for a finger at any width */
@media(max-width:640px){.rel{grid-template-columns:1fr}.cov{max-width:240px}}
`+langCSS+`</style></head>
<body><main class="wrap">
<article class="rel" id="release">
{{if .Cover}}<img class="cov" src="{{.Cover}}" alt="{{t "pub.r.coverOf" "name" .Title}}" width="300" height="300">{{else}}<div class="cov" aria-hidden="true"><span>{{.Initials}}</span></div>{{end}}
<div class="meta">
<p class="kicker"><a href="{{.OwnerURL}}">{{.Band}}</a> · {{.Date}}{{if .Updated}}<span class="badge" id="updated">{{t "pub.r.updated"}}</span>{{end}}</p>
<h1 id="title">{{.Title}}</h1>
{{if .Premiere}}<p class="badge">{{t "pub.r.premiere"}}</p>{{end}}
{{if .Video}}<p class="acts"><a class="btn pri" id="film" href="{{.Video}}">{{if .Premiere}}{{t "pub.r.watchAlong"}}{{else}}{{t "pub.r.watchVideo"}}{{end}}</a></p>{{end}}
{{if .IsVideo}}<h2>{{t "pub.r.soundOnly"}}</h2>{{end}}
{{if .Audio}}<audio id="player" controls preload="none" aria-label="{{t "pub.listenTo" "name" .Title}}" src="{{.Audio}}" data-listen="{{.Listen}}"></audio>
<div id="listen" hidden><button type="button" aria-label="{{t "pub.r.play"}}" data-play="{{t "pub.r.play"}}" data-pause="{{t "pub.r.pause"}}">▶</button>
<label>{{if .Wave}}<svg viewBox="0 0 480 60" width="100%" height="52" preserveAspectRatio="none" aria-hidden="true"><path stroke="currentColor" d="{{.Wave}}"/></svg>{{end}}
<input type="range" min="0" max="1000" value="0" aria-label="{{t "pub.r.position"}}"></label><span>0:00</span></div>{{end}}
{{if .Credits}}<h2>{{t "pub.r.credits"}}</h2>{{range .Credits}}<p>{{.Name}}{{if .Role}} · {{.Role}}{{end}}</p>{{end}}{{end}}
{{if .Links}}<h2>{{t "pub.r.alsoOn"}}</h2><p class="acts">{{range .Links}}<a href="{{.URL}}" target="_blank" rel="noopener noreferrer">{{.Kind}}</a>{{end}}</p>{{end}}
{{if .Note}}<p class="note" id="note">{{.Note}}</p>{{end}}
<p class="acts">
{{if and (not .Login) .FollowPath}}<button id="follow" class="btn pri" type="button" aria-pressed="{{.Following}}" data-label="{{t "pub.r.follow" "name" .Band}}" data-on="{{t "pub.r.following"}}" data-fail="{{t "pub.r.followFail"}}" data-follow-path="{{.FollowPath}}">{{if .Following}}{{t "pub.r.following"}}{{else}}{{t "pub.r.follow" "name" .Band}}{{end}}</button><span id="follow-status" role="status"></span>{{end}}
{{if .Ask}}<a id="ask" class="btn" href="{{.OwnerURL}}#vraag">{{t "pub.r.ask"}}</a>{{end}}
{{if .Download}}<a class="btn{{if not (or .Follow (and (not .Login) .FollowPath))}} pri{{end}}" id="download" href="{{.Download}}" download>{{t "pub.r.download"}}</a>{{end}}<a class="btn" id="feed" href="{{.Feed}}">{{t "pub.p.followPodcast"}}</a></p>
{{with .Follow}}{{template "follow" .}}{{end}}
{{if .Login}}<p class="acct" id="followAcct">{{t "pub.r.haveAccount"}} <a id="follow" href="{{.Login}}">{{t "pub.r.logIn"}}</a></p>{{end}}
</div></article>
<footer class="foot"><a href="{{.OwnerURL}}">{{t "pub.r.more" "name" .Band}}</a>{{template "door" .Door}}<a href="{{.Melden}}" id="melden" rel="nofollow">{{t "pub.report"}}</a><a href="/privacy">{{t "pub.privacy"}}</a><a href="/" id="login">{{t "pub.musicianLogin"}}</a></footer>
</main><script>{{.Script}}</script>{{if .ListenJS}}<script>{{.ListenJS}}</script>{{end}}</body></html>
`+doorTmpl+followTemplate)

var pubEmbedTmpl = newPubTemplate("e", `<!DOCTYPE html>
<html lang="{{lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · {{.Band}}</title>
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<style>`+pubReleaseStyle+`
body{background:transparent}
.card{display:flex;gap:14px;align-items:center;padding:12px;border-radius:12px;background:#152c29;color:var(--cream);color-scheme:dark;min-height:128px}
.cov{width:104px;flex:none;font-size:30px}
.in{flex:1 1 auto;min-width:0;display:grid;gap:6px}
.t{font-weight:800;font-size:18px;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.small{font-size:13px;color:#cfdcd4;display:flex;gap:4px 12px;flex-wrap:wrap}
.small a{color:inherit}
@media(max-width:700px){.t{display:block;line-height:44px;margin-block:-8px}}
</style></head>
<body><div class="card" id="embed">
{{if .Cover}}<img class="cov" src="{{.Cover}}" alt="" width="104" height="104">{{else}}<div class="cov" aria-hidden="true"><span>{{.Initials}}</span></div>{{end}}
<div class="in"><a class="t" href="{{.URL}}" target="_blank" rel="noopener" id="title">{{.Title}}</a>
<span class="small"><span>{{.Band}} · {{.Date}}</span><a href="{{.URL}}" target="_blank" rel="noopener">{{t "pub.r.onAkkoord"}}</a><a href="{{.Melden}}" target="_blank" rel="noopener nofollow">{{t "pub.report"}}</a></span>
{{if .Audio}}<audio id="player" controls preload="none" aria-label="{{t "pub.listenTo" "name" .Title}}" src="{{.Audio}}" data-listen="{{.Listen}}"></audio>{{end}}</div>
</div>{{if .ListenJS}}<script>{{.ListenJS}}</script>{{end}}</body></html>
`)

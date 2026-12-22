package server

import (
	"context"
	"encoding/xml"
	"html/template"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) publicCardRoutes(mux *http.ServeMux, lim *rateLimit) {
	// Older app links could acquire the current band's prefix on focus.
	// Send saved links back through the ordinary public visibility check.
	mux.HandleFunc("GET /b/{band}/muzikant/{slug}", func(w http.ResponseWriter, r *http.Request) {
		slug := r.PathValue("slug")
		if !validSlug(slug) {
			notFoundPage(w)
			return
		}
		http.Redirect(w, r, "/muzikant/"+slug, http.StatusFound)
	})
	for _, suffix := range []string{"", "/photo", "/feed.rss", "/bericht/{pid}", "/r/{rid}", "/r/{rid}/audio", "/r/{rid}/download", "/r/{rid}/cover", "/r/{rid}/og.jpg", "/r/{rid}/embed"} {
		mux.HandleFunc("GET /muzikant/{slug}"+suffix, lim.wrap(s.pubMusician))
	}
}

// Deliberately separate from PublicCard, the signed-in directory model.
// No availability, private bands, samples, reply text or activity counts.
type musicianPageView struct {
	Name, Path, Photo, About, Music, Region string
	Releases                                []pubReleaseView
	Posts                                   []musicianPost
	Bands                                   []musicianLink
	Streams, Replays                        []publicLiveRow // Nu live and Komend; Eerder live
}
type musicianPost struct{ Path, Body, Day, Release, Title string }
type musicianLink struct{ Path, Name string }

func (s *server) publicMusician(ctx context.Context, slug string) (int64, store.MusicianCard, store.CardPage, bool) {
	if !s.publicOff && validSlug(slug) {
		if acct := s.st.PublicCardAccount(ctx, slug); acct != 0 && s.st.CardChannelVisible(ctx, 0, acct) {
			c, err := s.st.Card(ctx, acct)
			p := s.st.CardPage(ctx, acct)
			if err == nil && c.On && p.On && p.Slug == slug && !s.cardBioQuotes(ctx, acct, c) {
				return acct, c, p, true
			}
		}
	}
	return 0, store.MusicianCard{}, store.CardPage{}, false
}

func (s *server) musicianRelease(ctx context.Context, owner, id int64) (releaseCtx, bool) {
	c, err := s.loadRelease(ctx, store.Member{}, id)
	return c, err == nil && c.x.Account == owner && c.own && c.aud == store.AudPublic && c.visible()
}

func (s *server) pubMusician(w http.ResponseWriter, r *http.Request) {
	ctx, slug := r.Context(), r.PathValue("slug")
	owner, card, p, ok := s.publicMusician(ctx, slug)
	if !ok {
		notFoundPage(w)
		return
	}
	h := w.Header()
	h.Set("Cache-Control", "private, no-store")
	if !p.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	suffix := strings.TrimPrefix(r.URL.Path, "/muzikant/"+slug)
	if suffix == "/photo" {
		if !p.Photo || !card.Photo {
			notFoundPage(w)
			return
		}
		acct, mime, b, _, err := s.st.CardPhoto(ctx, card.ID)
		if err != nil || acct != owner {
			notFoundPage(w)
			return
		}
		h.Set("Content-Type", mime)
		w.Write(b)
		return
	}
	if rid := r.PathValue("rid"); rid != "" {
		id, err := strconv.ParseInt(rid, 10, 64)
		if err != nil {
			notFoundPage(w)
			return
		}
		c, ok := s.musicianRelease(ctx, owner, id)
		if !ok {
			notFoundPage(w)
			return
		}
		switch strings.TrimPrefix(suffix, "/r/"+rid) {
		case "/audio", "/download":
			route := "audio"
			if strings.HasSuffix(suffix, "/download") {
				route = "download"
			}
			if s.recDir == "" && c.video.ID == 0 || !s.signedRel(r, -card.ID, id, route) {
				notFoundPage(w)
				return
			}
			if route == "audio" {
				s.servePlay(w, r, c, 0)
				return
			}
			if !c.x.Download {
				notFoundPage(w)
				return
			}
			if c.video.ID != 0 {
				s.serveReleaseSound(w, r, c, true)
				return
			}
			s.cardDownload(w, r, c)
		case "/og.jpg":
			s.serveReleasePreview(w, r, c)
		case "/cover":
			mime, b, _, err := s.st.ReleaseCover(ctx, id)
			if err != nil || c.x.Cover != "image" {
				notFoundPage(w)
				return
			}
			h.Set("Content-Type", mime)
			w.Write(b)
		case "", "/embed":
			h.Set("Content-Type", "text/html; charset=utf-8")
			t := pubReleaseTmpl
			if strings.HasSuffix(suffix, "/embed") {
				t = pubEmbedTmpl
				h.Del("X-Frame-Options")
				h.Set("Content-Security-Policy", publicCSP("*"))
				h.Set("X-Robots-Tag", "noindex, nofollow")
			}
			page := s.releasePublicView(r, c, card.Name, slug, p.Indexable)
			if t == pubReleaseTmpl {
				s.releasePlayer(w, r, c, &page, false)
			}
			if err := t.Execute(w, page); err != nil {
				serverErr(w, err)
			}
		default:
			notFoundPage(w)
		}
		return
	}
	path := "/muzikant/" + slug
	page := musicianPageView{Name: card.Name, Region: regionName(card.Region), Path: path, Music: strings.Join(append(card.Instruments, card.Genres...), " · "), About: card.About}
	if p.Photo && card.Photo && s.st.CardPhotoVersion(ctx, owner) != 0 {
		page.Photo = path + "/photo"
	}
	if c, err := s.st.CardOf(ctx, 0, card.ID); err == nil {
		for _, b := range c.Bands {
			if slug := s.publicSlug(ctx, b.ID); slug != "" {
				page.Bands = append(page.Bands, musicianLink{"/p/" + slug, b.Name})
			}
		}
	}
	feed := suffix == "/feed.rss"
	pid := r.PathValue("pid")
	if !feed && pid == "" {
		page.Streams, page.Replays = s.musicianLive(ctx, owner)
	}
	var postID int64
	if pid != "" {
		var err error
		postID, err = strconv.ParseInt(pid, 10, 64)
		if err != nil || postID <= 0 {
			notFoundPage(w)
			return
		}
	}
	base := s.baseURL(r)
	doc := podRSS{Version: "2.0", Atom: "http://www.w3.org/2005/Atom", Channel: podChannel{Title: page.Name, Link: base + path, Language: "nl", Description: "Releases en berichten van " + card.Name + " op Akkoord.", Self: rssSelf{Href: base + path + "/feed.rss", Rel: "self", Type: "application/rss+xml"}}}
	type dated struct {
		when time.Time
		item podItem
	}
	var items []dated
	add := func(at time.Time, item podItem) {
		item.GUID = rssGUID{Value: item.Link}
		item.PubDate = at.Format(time.RFC1123Z)
		items = append(items, dated{at, item})
	}
	xs, err := s.st.CardReleases(ctx, owner)
	if err != nil {
		serverErr(w, err)
		return
	}
	visible := map[int64]store.Release{}
	for _, x := range xs {
		if !x.OwnWork || x.Audience != store.AudPublic {
			continue
		}
		c, err := s.releaseContext(ctx, store.Member{}, x, nil)
		if err != nil || !c.visible() {
			continue
		}
		visible[x.ID] = x
		if pid != "" {
			continue
		}
		v := s.releasePublicView(r, c, card.Name, slug, p.Indexable)
		if feed {
			add(releasePubDate(x), podItem{Title: x.Title, Link: v.URL, Description: x.Note, Enclosure: &podEnclosed{URL: base + s.relURL(slug, -card.ID, x.ID, "f"), Length: c.take.Size, Type: c.take.Mime}})
		} else {
			page.Releases = append(page.Releases, v)
		}
	}
	for _, post := range s.st.PublicCardPosts(ctx, owner, postID) {
		key := strconv.FormatInt(post.ID, 10)
		if pid != "" && pid != key {
			continue
		}
		at := time.UnixMilli(post.At).UTC()
		v := musicianPost{Path: path + "/bericht/" + key, Body: post.Body, Day: nlDate(at.Format(time.DateOnly))}
		if post.Release != 0 {
			x, ok := visible[post.Release]
			if !ok {
				continue
			}
			v.Title, v.Release = x.Title, path+"/r/"+strconv.FormatInt(x.ID, 10)
		}
		if feed {
			add(at, podItem{Title: postTitle(post.Body, 80), Link: base + v.Path, Description: v.Body})
		} else {
			page.Posts = append(page.Posts, v)
		}
	}
	if pid != "" && len(page.Posts) == 0 {
		notFoundPage(w)
		return
	}
	if feed {
		sort.SliceStable(items, func(i, j int) bool { return items[i].when.After(items[j].when) })
		for _, row := range items {
			doc.Channel.Items = append(doc.Channel.Items, row.item)
		}
		h.Set("Content-Type", "application/rss+xml; charset=utf-8")
		w.Write([]byte(xml.Header))
		if err := xml.NewEncoder(w).Encode(doc); err != nil {
			serverErr(w, err)
		}
		return
	}
	h.Set("Content-Type", "text/html; charset=utf-8")
	if err := publicMusicianTmpl.Execute(w, page); err != nil {
		serverErr(w, err)
	}
}

// musicianLive: the musician's own public streams for their page (P0-35).
// Nu live and Terugkijken come from the same audience-checked rows as the
// band page; a home stream links the card's one watch link while it runs,
// each public replay its own key, a night the musician hosts the night's
// watch link. Band nights stay on the band's page.
func (s *server) musicianLive(ctx context.Context, owner int64) (now, replays []publicLiveRow) {
	if s.publicOff {
		return nil, nil
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return nil, nil
	}
	agenda := !s.st.PublicAgendaOff(ctx)
	rows, err := s.st.PublicCardLive(ctx, owner, agenda)
	if err != nil {
		return nil, nil
	}
	card := s.st.CardWatchKey(ctx, owner)
	for _, r := range rows {
		row := projectLive(r)
		switch {
		case row.Event != 0:
			row.Link = s.st.NightWatchKey(ctx, row.Event)
		case !row.Replay:
			row.Link = card
		}
		if !row.Replay {
			now = append(now, row)
			continue
		}
		if row.Date != "" {
			row.Date = nlDate(row.Date)
		}
		// One button per night: its watch link shows the newest replay.
		if !slices.ContainsFunc(replays, func(o publicLiveRow) bool { return o.Href() == row.Href() }) {
			replays = append(replays, row)
		}
	}
	if agenda {
		for _, row := range s.watchPlans(ctx, store.SceneLiveScope{Hosted: owner}, 0) {
			if row.Band == 0 && row.Host == owner && row.Link != "" {
				if row.Date != "" {
					row.Short, row.Date = nlShortDate(row.Date), nlDate(row.Date)
				}
				now = append(now, row)
			}
		}
	}
	return now, replays
}

func (s *server) cardNoticeTarget(ctx context.Context, parts []string) (noticeTarget, bool) {
	if len(parts) == 2 {
		owner, card, _, ok := s.publicMusician(ctx, parts[1])
		if !ok {
			return noticeTarget{}, false
		}
		return noticeTarget{ID: card.ID, Account: owner, Band: card.Name, Path: "/muzikant/" + parts[1], Kind: "musician", Label: card.Name, Snapshot: []store.SnapItem{{ID: card.ID, Who: card.Name, Text: card.Name + " · " + card.About, Reported: true}}}, true
	}
	if len(parts) != 4 && !(len(parts) == 5 && parts[2] == "r" && parts[4] == "embed") {
		return noticeTarget{}, false
	}
	owner, card, _, ok := s.publicMusician(ctx, parts[1])
	id, err := strconv.ParseInt(parts[3], 10, 64)
	if err != nil || !ok {
		return noticeTarget{}, false
	}
	t := noticeTarget{ID: id, Account: owner, Band: card.Name, Path: "/" + strings.Join(parts[:4], "/")}
	if parts[2] == "r" {
		if c, ok := s.musicianRelease(ctx, owner, id); ok {
			t.Kind, t.Label = "release", c.x.Title+" · "+card.Name
			t.Snapshot = []store.SnapItem{{ID: id, Who: card.Name, Text: c.x.Title + " " + c.x.Note, Reported: true}}
			return t, true
		}
	} else if parts[2] == "bericht" {
		for _, p := range s.st.PublicCardPosts(ctx, owner, id) {
			if p.ID == id && s.publicCardPostOK(ctx, owner, p.Release) {
				t.Kind, t.Label, t.ID = "post", "Bericht van "+card.Name, s.st.PostRoot(ctx, id)
				t.Snapshot = []store.SnapItem{{ID: t.ID, Who: card.Name, Text: p.Body, Reported: true}}
				return t, true
			}
		}
	}
	return noticeTarget{}, false
}

var publicMusicianTmpl = template.Must(template.New("musician").Parse(`<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Name}} · Akkoord</title><meta name="referrer" content="no-referrer">
<link rel="alternate" type="application/rss+xml" href="{{.Path}}/feed.rss"><link rel="icon" href="/brand/favicon.svg">
<style>` + pubReleaseStyle + `
main{margin:auto;max-width:1120px;padding:clamp(20px,5vw,56px);display:grid;grid-template-columns:1fr 2fr;gap:clamp(24px,4vw,48px)}
main>*{min-width:0}header>*+*,article>*+*,section+section{margin-top:14px}
h1{font-size:clamp(36px,5vw,56px);letter-spacing:-.05em;line-height:1.04}
h1 a{text-decoration:none}header img{border-radius:50%;width:116px;height:116px;object-fit:cover}
article{border-top:1px solid var(--line);padding:16px 0}article p,header p{white-space:pre-wrap}
.track{display:grid;grid-template-columns:84px minmax(0,1fr);gap:14px;align-items:center}
.track div{margin:0}.track audio{grid-column:1/-1}
.live{display:flex;flex-wrap:wrap;gap:10px}.live .btn{max-width:100%}.live .ds{display:none}.live .dl{display:block}
footer{display:flex;flex-wrap:wrap;gap:18px;border-top:1px solid var(--line);padding-top:16px;grid-column:1/-1}
@media(max-width:680px){main{grid-template-columns:1fr}.live .ds{display:inline}.live .dl{display:none}}
</style></head>
<body><main><header>{{if .Photo}}<img src="{{.Photo}}" alt="">{{end}}<h1><a href="{{.Path}}">{{.Name}}</a></h1>
{{if .Music}}<p><b>{{.Music}}</b></p>{{end}}{{if .Region}}<p>{{.Region}}</p>{{end}}{{if .About}}<p>{{.About}}</p>{{end}}
{{range .Bands}}<p><a href="{{.Path}}">{{.Name}}</a></p>{{end}}
{{if .Streams}}<nav class="live" aria-label="Live">{{range .Streams}}<a class="btn pri" href="{{.Href}}">{{if .Upcoming}}<span>Komende stream{{if .Date}}<span class="ds"> · {{.Short}}{{if .Start}} · {{.Start}}{{end}}</span><span class="dl">{{.Date}}{{if .Start}} · {{.Start}}{{end}}</span>{{end}}</span>{{else}}Nu live kijken{{end}}</a>{{end}}</nav>{{end}}</header>
<div>{{if .Replays}}<section id="eerderlive"><h2>Eerder live</h2><p class="live">{{range .Replays}}<a class="btn" href="{{.Href}}">Terugkijken{{if .Date}} · {{.Date}}{{end}}</a>{{end}}</p></section>{{end}}{{if .Releases}}<section><h2>Releases</h2>{{range .Releases}}<article class="track">
{{if .Cover}}<img class="cov" alt="" src="{{.Cover}}">{{else}}<div class="cov"><span>{{.Initials}}</span></div>{{end}}
<div><small>{{.Date}}</small><h3><a href="{{.URL}}">{{.Title}}</a></h3></div>{{if .Audio}}<audio controls preload="none" src="{{.Audio}}"></audio>{{end}}</article>{{end}}</section>{{end}}
{{if .Posts}}<section><h2>Berichten</h2>{{range .Posts}}<article><p>{{.Body}}</p>{{if .Release}}<p><a class="btn pri" href="{{.Release}}">Luister naar {{.Title}}</a></p>{{end}}
<p><a href="{{.Path}}">{{.Day}}</a> · <a href="/melden?u={{.Path}}" rel="nofollow">Melden</a></p></article>{{end}}</section>{{end}}</div>
<footer><a href="{{.Path}}/feed.rss">Volgen via RSS</a><a href="/melden?u={{.Path}}" rel="nofollow">Melden</a><a href="/privacy">Privacy</a><a href="/">Inloggen op Akkoord</a></footer>
</main></body></html>`))

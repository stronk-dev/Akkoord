package server

import (
	"context"
	"encoding/xml"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) adminPublicDiscover(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On == nil {
		writeErr(w, 400, "on required")
		return
	}
	if *req.On && s.publicOff {
		writeErr(w, 409, "public pages disabled")
		return
	}
	s.done(w, s.st.SetPublicDiscover(r.Context(), s.actor(r), *req.On))
}

// Cache page checks only within this request. A musician can publish several
// tracks, but checking their public bio against song text once is enough.
type discoverProfile struct {
	name, path, region string
	genres             []string
}

func (s *server) discoverProfile(ctx context.Context, it store.DiscoverCandidate) discoverProfile {
	if it.Band != 0 {
		ws, p, ok := s.visiblePublicBand(ctx, it.Slug)
		if ok && ws == it.Band {
			if b, err := s.st.Band(ctx, ws); err == nil {
				return discoverProfile{b.Name, "/p/" + it.Slug, p.Region, p.Genres}
			}
		}
	} else if acct, card, _, ok := s.publicMusician(ctx, it.Slug); ok && acct == it.Account {
		return discoverProfile{card.Name, "/muzikant/" + it.Slug, card.Region, card.Genres}
	}
	return discoverProfile{}
}

type discoverItem struct {
	Title, Artist, ArtistURL, Path, Initials, Audio, Cover, Meta string
}

type discoverPage struct {
	Items                     []discoverItem
	Regions                   []map[string]string
	Region, Genre, Kind, Next string
	Door                      publicDoor // the place's name, intro and the agenda (publichouse.go)
}

// Public discovery is independent of the signed-in feed. The same source
// recording and release checks protect each page, player and enclosure.
func (s *server) pubDiscover(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	h := w.Header()
	h.Set("Cache-Control", "private, no-store")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	if s.publicOff || !s.st.PublicDiscoverOn(ctx) {
		notFoundPage(w)
		return
	}
	feed := r.URL.Path == "/luisteren/feed.rss"
	f := listenFilter{size: 20}
	base := s.baseURL(r)
	var rss podRSS
	var page discoverPage
	if feed {
		f.size = store.FeedBatch
		rss = podRSS{Version: "2.0", Atom: "http://www.w3.org/2005/Atom", Channel: podChannel{
			Title: "Luisteren · Akkoord", Link: base + "/luisteren", Self: rssSelf{Href: base + "/luisteren/feed.rss", Rel: "self", Type: "application/rss+xml"},
			Description: "Nieuw eigen werk van bands en muzikanten op Akkoord.", Language: "nl", BuildDate: time.Now().UTC().Format(time.RFC1123Z), TTL: 60,
		}}
	} else {
		q := r.URL.Query()
		f.region, f.genre, f.kind = q.Get("regio"), strings.TrimSpace(q.Get("genre")), q.Get("soort")
		if !store.ValidReleaseKind(f.kind) || len(f.genre) > 120 || (f.region != "" && regionName(f.region) == "") || !f.cursor(q.Get("before")) {
			notFoundPage(w)
			return
		}
		page = discoverPage{Regions: regionList(), Region: f.region, Genre: f.genre, Kind: f.kind, Door: s.publicDoor(r, "listen")}
	}
	profiles := map[[2]int64]discoverProfile{}
	var last string
scan:
	for {
		batch, err := s.st.DiscoverCandidates(ctx, f.kind, f.at, f.id)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, it := range batch {
			f.at, f.id = it.At, it.ID
			// Skip unrelated styles and regions before opening profiles.
			if (f.region != "" && regionKey(it.Region) != f.region) || !f.matchesGenre(it.Genres) {
				continue
			}
			key := [2]int64{it.Band, it.Account}
			p, ok := profiles[key]
			if !ok {
				p = s.discoverProfile(ctx, it)
				profiles[key] = p
			}
			if p.path == "" {
				continue
			}
			var c releaseCtx
			if it.Band != 0 {
				c, ok = s.publicRelease(ctx, it.Band, it.ID)
			} else {
				c, ok = s.musicianRelease(ctx, it.Account, it.ID)
			}
			if !ok {
				continue
			}
			owner, size, mime := it.Band, c.rec.Size, c.rec.Mime
			if it.Account != 0 {
				owner, size, mime = -c.card.ID, c.take.Size, c.take.Mime
			}
			path := fmt.Sprintf("%s/r/%d", p.path, it.ID)
			if feed {
				item := podItem{Title: p.name + " · " + c.x.Title, Link: base + path, Description: c.x.Note, GUID: rssGUID{Value: fmt.Sprintf("release-%d@%s", it.ID, r.Host)}, PubDate: time.UnixMilli(it.At).UTC().Format(time.RFC1123Z)}
				if s.recDir != "" {
					item.Enclosure = &podEnclosed{URL: base + s.relURL(it.Slug, owner, it.ID, "f"), Length: size, Type: mime}
				}
				rss.Channel.Items = append(rss.Channel.Items, item)
				if len(rss.Channel.Items) >= f.size {
					break scan
				}
				continue
			}
			if len(page.Items) == f.size {
				q := url.Values{"before": {last}, "regio": {f.region}, "genre": {f.genre}, "soort": {f.kind}}
				page.Next = "/luisteren?" + q.Encode()
				break scan
			}
			meta := []string{nlDate(c.x.Day)}
			if kind := map[string]string{"demo": "Demo", "studio": "Studio", "live": "Live"}[c.x.Kind]; kind != "" {
				meta = append(meta, kind)
			}
			if region := regionName(p.region); region != "" {
				meta = append(meta, region)
			}
			v := discoverItem{Title: c.x.Title, Artist: p.name, ArtistURL: p.path, Path: path, Initials: bandInitials(p.name), Cover: s.publicReleaseCoverPath(ctx, c, path), Meta: strings.Join(append(meta, p.genres...), " · ")}
			if s.recDir != "" {
				v.Audio = s.relURL(it.Slug, owner, it.ID, "a")
			}
			page.Items = append(page.Items, v)
			last = fmt.Sprintf("%d.%d", f.at, f.id)
		}
		if len(batch) < store.FeedBatch {
			break
		}
	}
	if feed {
		out, err := xml.MarshalIndent(rss, "", "  ")
		if err != nil {
			serverErr(w, err)
			return
		}
		h.Set("Content-Type", "application/rss+xml; charset=utf-8")
		w.Write([]byte(xml.Header))
		w.Write(out)
		return
	}
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", strings.Replace(publicCSP("'none'"), "form-action 'none'", "form-action 'self'", 1))
	if err := discoverTmpl.Execute(w, page); err != nil {
		serverErr(w, err)
	}
}

var discoverTmpl = template.Must(template.New("discover").Parse(`<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Luisteren · {{if .Door.House}}{{.Door.House}}{{else}}Akkoord{{end}}</title>
<link rel="alternate" type="application/rss+xml" href="/luisteren/feed.rss" title="Luisteren · Akkoord">
<style>` + pubReleaseStyle + `
main{max-width:1320px;margin:auto;padding:clamp(16px,4vw,48px)}
header,form{display:flex;flex-wrap:wrap;gap:14px;align-items:center;justify-content:space-between}
h1{font-size:clamp(2rem,6vw,4rem);line-height:1.15;letter-spacing:-.04em}
form{margin:24px 0;align-items:end;justify-content:flex-start}
label{display:grid;gap:4px;flex:1 1 155px;min-width:0;font-size:14px;font-weight:650}
input,select{width:100%;min-width:0;border:1px solid var(--ink);border-radius:8px;padding:8px;color:inherit;background:white}
button,input,select{font:inherit;font-size:16px;min-height:44px}
button{cursor:pointer}
section{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(345px,100%),1fr));margin-bottom:20px}
article{min-width:0;display:grid;grid-template-columns:84px minmax(0,1fr);grid-template-rows:auto 1fr auto;gap:12px 16px;padding:16px;border:1px solid var(--line);border-radius:20px;background:#fffdf6}
.cov{font-size:21px}
h2{font-size:1.25rem;line-height:1.2}
article a{display:flex;align-items:center;min-height:44px}
article p,audio{grid-column:1/-1}
article p{font-size:.875rem}
.tops{display:flex;flex-wrap:wrap;gap:10px}
.foot{display:flex;flex-wrap:wrap;gap:8px 18px;border-top:1px solid var(--line);padding-top:16px;margin-top:28px}
.foot .house{font-weight:700}
@media(min-width:850px){
article:only-child{grid-template-columns:120px minmax(0,1fr) minmax(310px,40%);grid-template-rows:auto 1fr;align-items:center}
article:only-child .cov{grid-row:1/3;font-size:30px}
article:only-child p{grid-column:2}
article:only-child audio{grid-column:3;grid-row:1/3}}
</style></head>
<body><main><header><div><h1>Luisteren</h1><p>Nieuw eigen werk van bands en muzikanten op {{if .Door.House}}<b id="house">{{.Door.House}}</b>{{else}}Akkoord{{end}}</p>{{if .Door.Intro}}<p id="houseIntro">{{.Door.Intro}}</p>{{end}}</div>
<div class="tops">{{if .Door.Agenda}}<a class="btn" href="/uitagenda" id="toAgenda">Uitagenda: live, jams en open repetities</a>{{end}}<a class="btn" href="/luisteren/feed.rss">Volgen via RSS</a></div></header>
<form action="/luisteren" method="get">
<label>Regio<select name="regio"><option value="">Alle regio’s</option>{{range .Regions}}<option value="{{.id}}" {{if eq .id $.Region}}selected{{end}}>{{.name}}</option>{{end}}</select></label>
<label>Genre<input type="search" name="genre" value="{{.Genre}}" maxlength="120" placeholder="Bijv. jazz"></label>
<label>Soort<select name="soort"><option value="">Alle soorten</option><option value="demo" {{if eq .Kind "demo"}}selected{{end}}>Demo</option><option value="live" {{if eq .Kind "live"}}selected{{end}}>Live</option><option value="studio" {{if eq .Kind "studio"}}selected{{end}}>Studio</option></select></label>
<button class="btn pri">Filteren</button>{{if or .Genre .Region .Kind .Next}}<a class="btn" href="/luisteren">Alles tonen</a>{{end}}
</form>
<section aria-label="Releases">
{{range .Items}}<article>
{{if .Cover}}<img class="cov" loading="lazy" src="{{.Cover}}" alt="">{{else}}<div class="cov" aria-hidden="true"><span>{{.Initials}}</span></div>{{end}}
<div><h2><a href="{{.Path}}">{{.Title}}</a></h2><a href="{{.ArtistURL}}">{{.Artist}}</a></div>
<p>{{.Meta}}</p>
{{if .Audio}}<audio controls preload="none" src="{{.Audio}}" aria-label="{{.Title}} van {{.Artist}}"></audio>{{end}}
</article>{{else}}<p>{{if or .Genre .Region .Kind}}Geen releases met deze filters.{{else}}Er zijn nog geen openbare releases.{{end}}</p>{{end}}
</section>
{{if .Next}}<a class="btn" href="{{.Next}}">Oudere releases</a>{{end}}
<footer class="foot">{{template "door" .Door}}<a href="/privacy">Privacy</a><a href="/" id="login">Muzikant? Log in</a></footer>
</main></body></html>` + doorTmpl))

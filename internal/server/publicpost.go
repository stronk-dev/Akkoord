package server

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Public posts (DESIGN §7.0.5, U47): a band's channel post with audience
// "Iedereen, ook zonder account" on the band's public page, for people
// without an account. A server page like /p/{slug}: no app bundle, no
// script, no external resource. Shown: the band, the day, who wrote it (the
// band, or "Naam · Band" only for a member who shows their name on the band
// page) and the text, with a link to the release it announces when that
// release is public too. Never the replies, song text or any count.
//
//	GET /p/{slug}/bericht/{pid}   the post
//
// The post is also an item of /p/{slug}/feed.rss (publicrelease.go) and a
// line under Berichten on /p/{slug}. Unknown, page off, removed, hidden by
// the band or by beheer, not public, a release that is not public: the same
// 404.

const (
	publicPostsOnPage = 5  // Berichten on /p/{slug}
	publicPostsInFeed = 20 // post items in the feed
)

// publicPost: post id of band ws when it is shown without an account now.
// A post that announces a release follows that release: only while the
// release itself is public.
func (s *server) publicPost(ctx context.Context, ws, id int64) (store.PublicPost, bool) {
	p, err := s.st.PublicPostOf(ctx, ws, id)
	if err != nil {
		return p, false
	}
	if p.Release != 0 {
		if _, ok := s.publicRelease(ctx, ws, p.Release); !ok {
			return p, false
		}
	}
	return p, true
}

// publicPosts: band ws's public posts, newest first, at most limit; alone:
// leave out those that announce a release (the release is its own item).
func (s *server) publicPosts(ctx context.Context, ws int64, limit int, alone bool) []store.PublicPost {
	ps, err := s.st.PublicPosts(ctx, ws, limit*2)
	if err != nil {
		return nil
	}
	var out []store.PublicPost
	for _, p := range ps {
		if len(out) == limit {
			break
		}
		if p.Release != 0 && alone {
			continue
		}
		if p.Release != 0 {
			if _, ok := s.publicRelease(ctx, ws, p.Release); !ok {
				continue
			}
		}
		out = append(out, p)
	}
	return out
}

// publicPostPath: the public page of post id of band ws ("" while it is not
// shown there: the post is not public, the page is off, or it is hidden).
func (s *server) publicPostPath(ctx context.Context, ws, id int64) string {
	slug := s.publicSlug(ctx, ws)
	if slug == "" || s.st.ModHidden(ctx, "band", ws) {
		return ""
	}
	if _, ok := s.publicPost(ctx, ws, id); !ok {
		return ""
	}
	return "/p/" + slug + "/bericht/" + strconv.FormatInt(id, 10)
}

// postAuthor: who a public post names: the band, or "Naam · Band" when the
// writer shows their name on the band page.
func postAuthor(p store.PublicPost, band string, names []store.PublicName) string {
	if p.AsBand || p.Author == 0 {
		return band
	}
	for _, n := range names {
		if n.Member == p.Author {
			return n.Name + " · " + band
		}
	}
	return band
}

// postTitle: a post's first line, at most n runes, as a feed item's title.
func postTitle(body string, n int) string {
	line := strings.TrimSpace(strings.SplitN(strings.TrimSpace(body), "\n", 2)[0])
	return clipRunes(line, n)
}

func clipRunes(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	rs := []rune(s)
	return strings.TrimSpace(string(rs[:n-1])) + "…"
}

// msDay: unix ms as a YYYY-MM-DD day on the server's clock.
func msDay(ms int64) string { return time.UnixMilli(ms).Format("2006-01-02") }

// pubPostView is everything the post template gets.
type pubPostView struct {
	Band, Slug, Author, Date, Body, Initials, URL, Image, Desc, Feed, Melden, Release, ReleaseTitle string
	Edited, Logo, Indexable                                                                         bool
	Door                                                                                            publicDoor // the public overviews (publichouse.go)
}

func (s *server) pubPostPage(w http.ResponseWriter, r *http.Request) {
	ws, page, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("pid"), 10, 64)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	ctx := r.Context()
	p, ok := s.publicPost(ctx, ws, id)
	if !ok {
		notFoundPage(w, r)
		return
	}
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	names, _ := s.st.PublicNames(ctx, ws)
	slug, base := page.Public.Slug, s.baseURL(r)
	t := s.publicText(w, r)
	path := "/p/" + slug + "/bericht/" + strconv.FormatInt(p.ID, 10)
	v := pubPostView{Band: b.Name, Slug: slug, Author: postAuthor(p, b.Name, names), Date: t.Long(msDay(p.At)), Body: p.Body, Initials: bandInitials(b.Name),
		URL: base + path, Feed: "/p/" + slug + "/feed.rss", Melden: "/melden?u=" + path, Edited: p.Edited > 0, Indexable: page.Public.Indexable,
		Logo: page.Public.Logo && b.Logo != 0, Desc: clipRunes(p.Body, 200), Image: base + "/brand/icon-512.png"}
	if v.Logo {
		v.Image = base + "/p/" + slug + "/logo?v=" + strconv.FormatInt(b.Logo, 10)
	}
	if p.Release != 0 {
		if c, ok := s.publicRelease(ctx, ws, p.Release); ok {
			v.Release, v.ReleaseTitle = "/p/"+slug+"/r/"+strconv.FormatInt(c.x.ID, 10), c.x.Title
		}
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	if !v.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	v.Door = s.publicDoor(r, "", t)
	if err := pubPostTmpl.Execute(w, t, v); err != nil {
		serverErr(w, err)
	}
}

var pubPostTmpl = newPubTemplate("b", `<!DOCTYPE html>
<html lang="{{lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{t "pub.m.postOf" "name" .Band}} · Akkoord</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">{{end}}
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="{{locale}}">
<meta property="og:title" content="{{t "pub.m.postOf" "name" .Band}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta name="twitter:card" content="summary">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="{{.Band}}" href="{{.Feed}}">
<style>`+pubReleaseStyle+`
.wrap{max-width:720px;margin:auto;padding:clamp(20px,5vw,56px)}
.who{display:flex;gap:14px;align-items:center;margin-bottom:22px}
.who .cov{width:56px;flex:none;border-radius:50%;font-size:18px}
.who .cov span{width:100%}
.who img.cov{background:none}
.kicker{font-size:13px;font-weight:760;letter-spacing:.1em;text-transform:uppercase;color:#4d5e59}
.by{font-weight:800;font-size:18px;letter-spacing:-.02em}
.body{white-space:pre-line;font-size:clamp(18px,2.2vw,21px);line-height:1.55;max-width:62ch}
.rel{margin-top:22px}
.note{margin-top:22px;color:#4d5e59;font-size:14px}
.foot{display:flex;gap:10px 20px;flex-wrap:wrap;align-items:center;margin-top:34px;border-top:1px solid var(--line);padding-top:14px;font-size:14px}
.foot a{display:inline-flex;align-items:center;min-height:44px}@media(max-width:700px){.foot a{justify-content:center;min-width:44px}}
@media (pointer:coarse){.foot a{min-width:44px}} /* COH-12: the same targets for a finger at any width */
`+langCSS+`</style></head>
<body><main class="wrap">
<article id="post">
<header class="who">{{if .Logo}}<img class="cov" src="/p/{{.Slug}}/logo" alt="" width="56" height="56">{{else}}<div class="cov" aria-hidden="true"><span>{{.Initials}}</span></div>{{end}}
<div><h1 class="by" id="author">{{.Author}}</h1><p class="kicker"><a href="/p/{{.Slug}}">{{.Band}}</a> · <span id="date">{{.Date}}</span>{{if .Edited}} · {{t "pub.b.edited"}}{{end}}</p></div></header>
<p class="body" id="body">{{.Body}}</p>
{{if .Release}}<p class="rel"><a class="btn pri" id="release" href="{{.Release}}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 4v16l13-8z"/></svg>{{t "pub.listenTo" "name" .ReleaseTitle}}</a></p>{{end}}
<p class="note">{{t "pub.b.reply"}}</p>
</article>
<footer class="foot"><a href="/p/{{.Slug}}" id="more">{{t "pub.r.more" "name" .Band}}</a>{{template "door" .Door}}<a href="{{.Feed}}" id="feed">{{t "pub.p.followRSS"}}</a><a href="{{.Melden}}" id="melden" rel="nofollow">{{t "pub.report"}}</a><a href="/privacy">{{t "pub.privacy"}}</a><a href="/" id="login">{{t "pub.musicianLogin"}}</a></footer>
</main></body></html>
`+doorTmpl)

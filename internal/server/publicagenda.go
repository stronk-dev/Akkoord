package server

import (
	"encoding/xml"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The public agenda (DESIGN §7.0.3, UX §4n): this server's events marked
// Openbaar, for people without an account. Plain server pages like /p/{slug}
// and /privacy: no app bundle, no script, no external resource. Which events
// and which fields: store/publicagenda.go (never the address, participants,
// songs or counts).
//
//	GET /uitagenda[?regio=ID]         the page, by date, with a region filter
//	GET /uitagenda.ics[?regio=ID]     iCalendar feed (stable UIDs; moves raise SEQUENCE, cancelled = STATUS:CANCELLED)
//	GET /uitagenda.ics?id=N           one event, for "In je agenda zetten"
//	GET /uitagenda.rss[?regio=ID]     RSS 2.0
//	GET /api/uitagenda                the next few, as JSON, for the signed-out landing page (landing.ts)
//
// /agenda is taken (aanhang's view in the app), hence /uitagenda. Off (404)
// when the admin switched it off (akkoord admin set public_agenda off, Beheer)
// or the server runs with -public-pages=false. Under the public pages' rate
// limiter. Each night has its own page /uitagenda/{id} (publicnight.go),
// which the cards, the iCal URL and the RSS link point to; Aanmelden for a
// gig goes to the app's event page /scene/{id}, which asks to sign in first.

func (s *server) publicAgendaRoutes(mux *http.ServeMux, lim *rateLimit) {
	mux.HandleFunc("GET /uitagenda", lim.wrap(s.agendaPage))
	mux.HandleFunc("GET /uitagenda.ics", lim.wrap(s.agendaICS))
	mux.HandleFunc("GET /uitagenda.rss", lim.wrap(s.agendaRSS))
	mux.HandleFunc("GET /uitagenda/og.jpg", lim.wrap(s.agendaPreview)) // the link preview card (bandcard.go)
	mux.HandleFunc("GET /api/uitagenda", lim.wrap(s.agendaNext))
	s.publicNightRoutes(mux, lim) // one page per night (publicnight.go)
}

// landingGigs: how many upcoming public events the landing page shows.
const landingGigs = 4

// agendaNext: the next few public events that go ahead, with the same fields
// as the page (kind, band, its public page, day, time, region) and nothing
// more. {on:false} when the public agenda is off, so the landing page drops
// the block and the Uitagenda link; an empty list drops the block only.
func (s *server) agendaNext(w http.ResponseWriter, r *http.Request) {
	type item struct {
		Kind   string `json:"kind"`
		Band   string `json:"band"`
		Slug   string `json:"slug,omitempty"`
		Day    string `json:"day"`
		Start  string `json:"start,omitempty"`
		Part   string `json:"part,omitempty"`
		Region string `json:"region,omitempty"`
	}
	out := []item{}
	on := s.publicAgendaOn(r)
	if on {
		evs, err := s.agendaEvents(r, "")
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, e := range evs {
			if e.Cancelled {
				continue
			}
			_, region := shownRegion(e.Region)
			out = append(out, item{Kind: e.Kind, Band: e.BandName, Slug: e.Slug, Day: e.Day, Start: e.Start, Part: e.Part, Region: region})
			if len(out) == landingGigs {
				break
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": on, "events": out})
}

// publicAgendaOn: may the public agenda be shown (and events be marked Openbaar)?
func (s *server) publicAgendaOn(r *http.Request) bool {
	return !s.publicOff && !s.st.PublicAgendaOff(r.Context())
}

func agendaNotFound(w http.ResponseWriter, r *http.Request) {
	t := textFor(requestLang(r))
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	w.WriteHeader(http.StatusNotFound)
	w.Write([]byte(t.T("pub.a.none") + "\n"))
}

// baseURL: the server's absolute address, for links that travel (OpenGraph, feeds).
func (s *server) baseURL(r *http.Request) string {
	if s.rp != nil {
		return s.rp.Origin
	}
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

// agendaEvents: the public events from today on, narrowed to region k ("" = all).
func (s *server) agendaEvents(r *http.Request, k string) ([]store.PublicEvent, error) {
	evs, err := s.st.PublicEvents(r.Context(), time.Now().Format("2006-01-02"))
	if err != nil || k == "" {
		return evs, err
	}
	out := evs[:0]
	for _, e := range evs {
		if regionKey(e.Region) == k {
			out = append(out, e)
		}
	}
	return out, nil
}

// agendaRegion: the ?regio= filter as a region id ("" = everywhere; an unknown value is ignored).
func agendaRegion(r *http.Request) string { return regionKey(r.URL.Query().Get("regio")) }

var monthsShort = [...]string{"jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"}

// agendaKind: "Optreden", "Open jam", "Open repetitie" in the language.
func agendaKind(t pubText, kind string) string { return t.T("night.kind." + kind) }

// agendaTime: "20:30", or the day part without a start time.
func agendaTime(t pubText, e store.PublicEvent) string {
	if e.Start != "" {
		return e.Start
	}
	if e.Part == "middag" || e.Part == "avond" {
		return t.T("pub.part." + e.Part)
	}
	return ""
}

// agendaWhen: "za 20 december · 20:30" (or "'s avonds" without a start time).
func agendaWhen(t pubText, e store.PublicEvent) string {
	d := t.When(e.Day) // the year only when it is not this year
	if at := agendaTime(t, e); at != "" {
		return d + " · " + at
	}
	return d
}

type uitItem struct {
	Streams                              []publicLiveRow
	Bands                                []store.PublicBand // a shared evening: each band with its page
	ID                                   int64
	Kind, KindKey, Band, Slug, When      string
	Weekday, DayNum, Month, Region, Text string
	Date, Time                           string // the date is in the tile (and for screen readers); the time: "20:30" or "'s avonds"
	Cancelled, Scene                     bool
}

type uitMonth struct {
	Label string
	Items []uitItem
}

type uitChip struct {
	ID, Name string
	On       bool
}

type uitView struct {
	Title, Desc, URL, Image, Region, RegionID string
	ICS, ICSHost, Webcal, RSS, Query          string
	Months                                    []uitMonth
	Chips                                     []uitChip
	Fonts                                     template.CSS // the self-hosted fonts, content-hashed (as the app)
	Mediator                                  bool         // a Bemiddelaar takes requests; otherwise /avond leads to the bands (E59)
	Site                                      string       // og:site_name: the place's name, else Akkoord
	Door                                      publicDoor   // the place's name, intro and the other public pages (publichouse.go)
}

func (s *server) agendaPage(w http.ResponseWriter, r *http.Request) {
	if !s.publicAgendaOn(r) {
		agendaNotFound(w, r)
		return
	}
	k := agendaRegion(r)
	all, err := s.agendaEvents(r, "")
	if err != nil {
		serverErr(w, err)
		return
	}
	// The chips: "Overal", then the regions that have something on (by name),
	// and the chosen one even when it has nothing.
	seen := map[string]bool{}
	t := s.publicText(w, r)
	v := uitView{RegionID: k, Region: regionName(k), Fonts: s.fontFaces(), Mediator: s.st.HasMediator(r.Context())}
	v.Chips = append(v.Chips, uitChip{Name: t.T("pub.a.everywhere"), On: k == ""})
	var chips []uitChip
	for _, e := range all {
		if id := regionKey(e.Region); id != "" && !seen[id] {
			seen[id] = true
			chips = append(chips, uitChip{ID: id, Name: regionName(id), On: id == k})
		}
	}
	if k != "" && !seen[k] {
		chips = append(chips, uitChip{ID: k, Name: regionName(k), On: true})
	}
	sortChips(chips)
	v.Chips = append(v.Chips, chips...)

	streams := make(map[int64][]publicLiveRow)
	for _, row := range append(s.publicLiveRows(r.Context(), 0, 0), s.watchPlans(r.Context(), store.SceneLiveScope{}, 0)...) {
		// One button per night: its watch link shows live before a replay.
		if !slices.ContainsFunc(streams[row.Event], func(o publicLiveRow) bool { return o.Href() == row.Href() }) {
			streams[row.Event] = append(streams[row.Event], row)
		}
	}
	n := 0
	for _, e := range all {
		if k != "" && regionKey(e.Region) != k {
			continue
		}
		n++
		d, _ := time.Parse("2006-01-02", e.Day)
		it := uitItem{ID: e.ID, Streams: streams[e.ID], Kind: agendaKind(t, e.Kind), KindKey: e.Kind, Band: e.BandName, Slug: e.Slug, Bands: e.Bands, When: agendaWhen(t, e),
			Weekday: t.Weekday(e.Day), DayNum: strconv.Itoa(d.Day()), Month: t.MonthShort(e.Day),
			Text: e.Blurb, Cancelled: e.Cancelled, Scene: e.Scene, Date: t.Long(e.Day), Time: agendaTime(t, e)}
		_, it.Region = shownRegion(e.Region)
		label := noticeMonths[t.l][d.Month()-1] + " " + strconv.Itoa(d.Year())
		if len(v.Months) == 0 || v.Months[len(v.Months)-1].Label != label {
			v.Months = append(v.Months, uitMonth{Label: label})
		}
		m := &v.Months[len(v.Months)-1]
		m.Items = append(m.Items, it)
	}
	base := s.baseURL(r)
	q := ""
	if k != "" {
		q = "?regio=" + url.QueryEscape(k)
	}
	v.Query = q
	v.URL = base + "/uitagenda" + q
	v.ICS, v.ICSHost = base+"/uitagenda.ics"+q, base
	v.Webcal = "webcal://" + strings.TrimPrefix(strings.TrimPrefix(base, "https://"), "http://") + "/uitagenda.ics" + q
	v.RSS = base + "/uitagenda.rss" + q
	v.Image = base + "/uitagenda/og.jpg"
	v.Door = s.publicDoor(r, "agenda", t)
	v.Title, v.Site = t.T("pub.a.title"), "Akkoord"
	where := t.T("pub.a.whereServer")
	if v.Door.House != "" {
		v.Title, v.Site = t.T("pub.a.titleOf", "house", v.Door.House), v.Door.House
		where = t.T("pub.a.whereHouse", "house", v.Door.House)
	}
	if v.Region != "" {
		if v.Door.House != "" {
			v.Title += " ·"
		}
		v.Title += " " + v.Region
		where = t.T("pub.a.whereRegion", "region", v.Region)
	}
	if n == 0 {
		v.Desc = t.T("pub.a.descNone", "where", where)
	} else {
		v.Desc = t.N("pub.a.desc", n, "where", where)
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform") // HTML, as every page (AGENTS.md): Cloudflare revalidates
	h.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	if err := agendaTmpl.Execute(w, t, v); err != nil {
		serverErr(w, err)
	}
}

// fontFaces: Archivo and Inter (web/fonts) under their hashed names, for the server pages.
func (s *server) fontFaces() template.CSS {
	var b strings.Builder
	for _, f := range [][3]string{{"Archivo", "archivo.woff2", "500 800"}, {"Inter", "inter.woff2", "400 800"}} {
		if h := s.assets.hashed[f[1]]; h != "" {
			fmt.Fprintf(&b, `@font-face{font-family:%s;font-weight:%s;font-display:swap;src:url("/assets/%s") format("woff2")}`+"\n", f[0], f[2], h)
		}
	}
	return template.CSS(b.String())
}

func sortChips(c []uitChip) {
	for i := 1; i < len(c); i++ {
		for j := i; j > 0 && c[j].Name < c[j-1].Name; j-- {
			c[j], c[j-1] = c[j-1], c[j]
		}
	}
}

// ---------- feeds ----------

func feedHeaders(w http.ResponseWriter, ctype string) {
	h := w.Header()
	h.Set("Content-Type", ctype)
	// Short and public: calendar apps and feed readers poll; a cancel or move shows within minutes.
	h.Set("Cache-Control", "public, max-age=300, no-transform")
	h.Set("X-Robots-Tag", "noindex")
}

func (s *server) agendaICS(w http.ResponseWriter, r *http.Request) {
	if !s.publicAgendaOn(r) {
		agendaNotFound(w, r)
		return
	}
	k := agendaRegion(r)
	evs, err := s.agendaEvents(r, k)
	if err != nil {
		serverErr(w, err)
		return
	}
	t := textFor(requestLang(r))
	name := t.T("pub.a.title")
	if k != "" {
		name = t.T("pub.a.feedTitleRegion", "region", regionName(k))
	}
	file := "uitagenda.ics"
	if idq := r.URL.Query().Get("id"); idq != "" {
		id, _ := strconv.ParseInt(idq, 10, 64)
		var one []store.PublicEvent
		for _, e := range evs {
			if e.ID == id {
				one = append(one, e)
			}
		}
		if len(one) == 0 {
			agendaNotFound(w, r)
			return
		}
		evs, file = one, fmt.Sprintf("uitagenda-%d.ics", id)
	}
	feedHeaders(w, "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `inline; filename="`+file+`"`)
	w.Write([]byte(agendaICal(t, name, s.baseURL(r), r.Host, evs)))
}

// agendaICal renders public events. UID agenda-<id>@host stays the same for
// an event (a different UID than the band's own feed, so both may sit in one
// calendar app); SEQUENCE is the planner revision, so a move or a cancel
// supersedes what a calendar holds. Times in the band's zone, as the band
// feed (icsZone). LOCATION is the region, never an address.
func agendaICal(t pubText, name, base, host string, evs []store.PublicEvent) string {
	var b strings.Builder
	add := func(l string) { b.WriteString(fold(l)) }
	add("BEGIN:VCALENDAR")
	add("VERSION:2.0")
	add("PRODID:-//Akkoord//Uitagenda//NL")
	add("CALSCALE:GREGORIAN")
	add("METHOD:PUBLISH")
	add("X-WR-CALNAME:" + icsText(name))
	add("X-WR-TIMEZONE:" + icsZone)
	add("REFRESH-INTERVAL;VALUE=DURATION:PT1H")
	add("X-PUBLISHED-TTL:PT1H")
	for _, l := range icsVTimezone {
		add(l)
	}
	if host == "" {
		host = "akkoord"
	}
	for _, e := range evs {
		d, err := time.Parse("2006-01-02", e.Day)
		if err != nil {
			continue
		}
		add("BEGIN:VEVENT")
		add(fmt.Sprintf("UID:agenda-%d@%s", e.ID, icsText(host)))
		add("DTSTAMP:" + time.Unix(e.Updated, 0).UTC().Format("20060102T150405Z"))
		add(fmt.Sprintf("SEQUENCE:%d", max(e.Rev-1, 0)))
		if e.Start == "" || !icsTimed(add, e.Day, e.Start, "") {
			add("DTSTART;VALUE=DATE:" + d.Format("20060102"))
			add("DTEND;VALUE=DATE:" + d.AddDate(0, 0, 1).Format("20060102"))
			add("TRANSP:TRANSPARENT")
		}
		title := agendaKind(t, e.Kind) + " · " + e.BandName
		if e.Cancelled {
			add("STATUS:CANCELLED")
			title = t.T("pub.a.cancelledPrefix", "title", title)
		} else {
			add("STATUS:CONFIRMED")
		}
		add("SUMMARY:" + icsText(title))
		if _, rn := shownRegion(e.Region); rn != "" {
			add("LOCATION:" + icsText(t.T("night.region", "region", rn)))
		}
		desc := e.Blurb
		link := base + "/uitagenda/" + strconv.FormatInt(e.ID, 10)
		desc = strings.TrimSpace(desc + "\n\n" + link)
		add("DESCRIPTION:" + icsText(desc))
		add("URL:" + link)
		add("END:VEVENT")
	}
	add("END:VCALENDAR")
	return b.String()
}

type rssDoc struct {
	XMLName xml.Name   `xml:"rss"`
	Version string     `xml:"version,attr"`
	Atom    string     `xml:"xmlns:atom,attr"`
	Channel rssChannel `xml:"channel"`
}

type rssChannel struct {
	Title       string    `xml:"title"`
	Link        string    `xml:"link"`
	Self        rssSelf   `xml:"atom:link"`
	Description string    `xml:"description"`
	Language    string    `xml:"language"`
	BuildDate   string    `xml:"lastBuildDate"`
	TTL         int       `xml:"ttl"`
	Items       []rssItem `xml:"item"`
}

type rssSelf struct {
	Href string `xml:"href,attr"`
	Rel  string `xml:"rel,attr"`
	Type string `xml:"type,attr"`
}

type rssItem struct {
	Title       string  `xml:"title"`
	Link        string  `xml:"link"`
	Description string  `xml:"description"`
	GUID        rssGUID `xml:"guid"`
	PubDate     string  `xml:"pubDate"`
	Category    string  `xml:"category,omitempty"`
}

type rssGUID struct {
	Value     string `xml:",chardata"`
	Permalink bool   `xml:"isPermaLink,attr"`
}

func (s *server) agendaRSS(w http.ResponseWriter, r *http.Request) {
	if !s.publicAgendaOn(r) {
		agendaNotFound(w, r)
		return
	}
	k := agendaRegion(r)
	evs, err := s.agendaEvents(r, k)
	if err != nil {
		serverErr(w, err)
		return
	}
	base := s.baseURL(r)
	q := ""
	t := textFor(requestLang(r))
	title := t.T("pub.a.title") + " · Akkoord"
	if k != "" {
		q = "?regio=" + url.QueryEscape(k)
		title = t.T("pub.a.feedTitleRegion", "region", regionName(k)) + " · Akkoord"
	}
	doc := rssDoc{Version: "2.0", Atom: "http://www.w3.org/2005/Atom", Channel: rssChannel{
		Title: title, Link: base + "/uitagenda" + q, Self: rssSelf{Href: base + "/uitagenda.rss" + q, Rel: "self", Type: "application/rss+xml"},
		Description: t.T("pub.a.feedDesc"),
		Language:    t.Lang, BuildDate: time.Now().UTC().Format(time.RFC1123Z), TTL: 60,
	}}
	host := r.Host
	if host == "" {
		host = "akkoord"
	}
	for _, e := range evs {
		it := agendaKind(t, e.Kind) + " · " + e.BandName + " · " + agendaWhen(t, e)
		if e.Cancelled {
			it = t.T("pub.a.cancelledPrefix", "title", it)
		}
		desc := agendaWhen(t, e)
		if _, rn := shownRegion(e.Region); rn != "" {
			desc += "\n" + t.T("pub.a.regionLine", "region", rn)
		}
		if e.Blurb != "" {
			desc += "\n\n" + e.Blurb
		}
		doc.Channel.Items = append(doc.Channel.Items, rssItem{
			Title: it, Link: base + "/uitagenda/" + strconv.FormatInt(e.ID, 10), Description: desc,
			GUID:     rssGUID{Value: fmt.Sprintf("agenda-%d@%s", e.ID, host)},
			PubDate:  time.Unix(e.Updated, 0).UTC().Format(time.RFC1123Z),
			Category: agendaKind(t, e.Kind),
		})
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

var agendaTmpl = newPubTemplate("a", `<!DOCTYPE html>
<html lang="{{lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · Akkoord</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{{.Site}}">
<meta property="og:locale" content="{{locale}}">
<meta property="og:title" content="{{.Title}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="text/calendar" title="{{.Title}} (iCal)" href="/uitagenda.ics{{.Query}}">
<link rel="alternate" type="application/rss+xml" title="{{.Title}} (RSS)" href="/uitagenda.rss{{.Query}}">
<style>
{{.Fonts}}
:root{color-scheme:light dark;--bg:light-dark(#fff7ec,#121110);--ink:light-dark(#141210,#f1ede8);--mut:light-dark(#6b645c,#a29a90);--line:light-dark(#eadfd2,#2e2b28);--card:light-dark(#ffffff,#1c1a18);--tile:light-dark(#fff1e0,#26221f);--acc:#e2462c;--action:#c33620;--acct:light-dark(#c2361e,#ff7a5c);--wood:#2a1d16;--gig:light-dark(#c2361e,#ff7a5c);--jam:light-dark(#2b8a3e,#69db7c);--open:light-dark(#1864ab,#74c0fc)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
h1,h2,h3{font-family:Archivo,Inter,system-ui,sans-serif;margin:0;line-height:1.15}
a{color:var(--acct)}
.wrap{max-width:880px;margin:0 auto;padding:0 20px}
.top{background:var(--wood);color:#f4ece4}
.top .wrap{display:grid;grid-template-columns:56px minmax(0,1fr) auto;grid-template-areas:"logo title login" "logo text text";column-gap:16px;row-gap:4px;align-items:center;padding-top:28px;padding-bottom:28px}
.top img{grid-area:logo;width:56px;height:56px;align-self:center}
.top h1{grid-area:title;font-size:34px;font-weight:800;letter-spacing:-.01em}
.top p{grid-area:text;margin:0;color:#cbbdb0;font-size:15px;max-width:60ch}
.top .login{grid-area:login;color:#f4ece4;text-decoration:none;font-weight:600;font-size:14px;border:1px solid #5a4638;border-radius:999px;padding:7px 14px;white-space:nowrap}
.top .login:hover{border-color:var(--acc)}
.top p a{color:#f4ece4;font-weight:600;text-underline-offset:3px;text-decoration-color:var(--acc)}
main.wrap{display:grid;gap:22px;padding-top:22px;padding-bottom:40px}
.chips{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.chips .lbl{color:var(--mut);font-size:14px;margin-right:2px}
.chips a{display:inline-block;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink);text-decoration:none;font-size:14px;font-weight:600}
.chips a:hover{border-color:var(--acc)}
.chips a[aria-current]{background:var(--action);border-color:var(--action);color:#fff}
.month{display:grid;gap:10px}
.month h2{font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);font-weight:700}
.ev{display:grid;grid-template-columns:64px minmax(0,1fr);gap:16px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;scroll-margin-top:12px}
.ev:target{border-color:var(--acc);box-shadow:0 0 0 3px light-dark(#e2462c22,#e2462c44)}
.date{display:grid;justify-items:center;align-content:start;background:var(--tile);border-radius:12px;padding:8px 4px;line-height:1.1;height:max-content}
.date span{font-size:12px;text-transform:uppercase;color:var(--mut);font-weight:600}
.date b{font:800 26px/1.1 Archivo,Inter,sans-serif}
.body{display:grid;gap:6px;min-width:0}
.tags{display:flex;gap:6px;flex-wrap:wrap}
.kind{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--gig)}
.kind.jam{color:var(--jam)}.kind.open{color:var(--open)}
.off{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#fff;background:#c92a2a;border-radius:4px;padding:0 6px}
.ev h3{font-size:21px;font-weight:700}
.ev h3 a{color:var(--ink);text-decoration:none}
.ev h3 a:hover{text-decoration:underline;text-decoration-color:var(--acc)}
.meta{color:var(--mut);font-size:15px;margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.text{margin:2px 0 0;white-space:pre-line;overflow-wrap:anywhere}
.ev.cancelled h3,.ev.cancelled .meta{text-decoration:line-through;text-decoration-color:var(--mut)}
.ev.cancelled .date{opacity:.6}
.acts{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin-top:6px}
.btn{display:inline-block;background:var(--action);color:#fff;text-decoration:none;font-weight:700;font-size:15px;border-radius:10px;padding:8px 16px}
.btn:hover{background:#c2361e}
.acts .ics{font-size:14px;font-weight:600}
.empty,.sub{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px}
.empty{display:flex;gap:16px;align-items:center}
.empty img{width:56px;height:56px;flex:none}
.empty p,.sub p{margin:4px 0 0}
.sub h2{font-size:19px}
.sub .small,.small{color:var(--mut);font-size:14px}
.feed{display:block;margin:12px 0 10px;padding:10px 12px;background:var(--tile);border-radius:10px;font:14px/1.4 ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere;user-select:all}
.sub .acts{margin-top:0}
.btn.ghost{background:none;color:var(--acct);border:1px solid var(--line)}
.btn.ghost:hover{border-color:var(--acc);background:none}
footer.wrap{display:flex;gap:12px;align-items:center;color:var(--mut);font-size:14px;padding-bottom:36px}
footer img{width:40px;height:40px;flex:none}
footer a{font-weight:600}
footer .door{display:inline-flex;flex-wrap:wrap;gap:4px 14px}footer .door a{display:inline-flex;align-items:center;min-height:44px}
footer .house{font-weight:700;color:var(--ink)}
@media(max-width:600px){
.wrap{padding:0 14px}
.top .wrap{grid-template-columns:40px minmax(0,1fr) auto;grid-template-areas:"logo title login" "text text text";column-gap:12px;row-gap:10px;padding-top:18px;padding-bottom:20px}
.top img{width:40px;height:40px}
.top h1{font-size:26px}
.top .login{padding:6px 12px;font-size:13px}
.top p{font-size:14px}
.feed{font-size:13px}
.ev{grid-template-columns:52px minmax(0,1fr);gap:12px;padding:14px}
.date b{font-size:22px}
.ev h3{font-size:19px}
.chips{flex-wrap:nowrap;overflow-x:auto;margin:0 -14px;padding:0 14px 4px;scrollbar-width:none}
.chips a{white-space:nowrap}
}
@media(max-width:700px){
.top .login,.chips a,.btn,.acts .ics{display:inline-flex;align-items:center;min-height:44px;padding-block:0}
.ev h3 a{display:inline-block;padding-block:12px;margin-block:-12px}
}
@media (pointer:coarse){.top .login,.chips a,.btn,.acts .ics{display:inline-flex;align-items:center;min-height:44px}} /* COH-12: the same targets for a finger at any width */
`+langCSS+`</style></head>
<body>
<header class="top"><div class="wrap"><img src="/brand/akkoord-logo.svg" alt="Akkoord"><h1>{{.Title}}</h1>
<a class="login" href="/" id="login">{{t "pub.musicianLogin"}}</a>
<p>{{if .Door.Intro}}<span id="houseIntro">{{.Door.Intro}}</span>{{else}}{{t "pub.a.intro"}}{{end}} <a href="/avond?via=uitagenda" id="avond">{{if .Mediator}}{{t "pub.a.askEvening"}}{{else}}{{t "pub.a.askEveningBand"}}{{end}}</a></p></div></header>
<main class="wrap">
{{if gt (len .Chips) 1}}<nav class="chips" id="regions" aria-label="{{t "pub.a.region"}}"><span class="lbl">{{t "pub.a.region"}}</span>{{range .Chips}}<a href="/uitagenda{{if .ID}}?regio={{.ID}}{{end}}"{{if .On}} aria-current="page"{{end}}>{{.Name}}</a>{{end}}</nav>{{end}}
{{range .Months}}<section class="month"><h2>{{.Label}}</h2>
{{range .Items}}<article class="ev{{if .Cancelled}} cancelled{{end}}" id="e{{.ID}}" data-kind="{{.KindKey}}">
<div class="date" aria-hidden="true"><span>{{.Weekday}}</span><b>{{.DayNum}}</b><span>{{.Month}}</span></div>
<div class="body"><div class="tags"><span class="kind {{.KindKey}}">{{.Kind}}</span>{{if .Cancelled}}<span class="off">{{t "night.cancelled"}}</span>{{end}}</div>
<h3><a href="/uitagenda/{{.ID}}">{{if .Bands}}{{range $i, $b := .Bands}}{{if $i}} + {{end}}{{if eq $b.Name "gast"}}{{t "pub.a.guest"}}{{else}}{{$b.Name}}{{end}}{{end}}{{else}}{{.Band}}{{end}}</a></h3>
<p class="meta"><span class="sr">{{.Date}}, </span>{{.Time}}{{if .Region}} · {{t "pub.a.regionLine" "region" .Region}}{{end}}</p>
{{if .Text}}<p class="text">{{.Text}}</p>{{end}}
{{if not .Cancelled}}<div class="acts">{{range .Streams}}<a class="btn" href="{{.Href}}">{{if .Upcoming}}{{t "night.streamUpcoming"}}{{else if .Replay}}{{t "night.streamReplay"}}{{else}}{{t "night.streamLive"}}{{end}}</a>{{end}}{{if and .Scene (ne .KindKey "gig")}}<a class="btn" href="/uitagenda/{{.ID}}#meespelen">{{t "night.play"}}</a>{{else if .Scene}}<a class="btn" href="/scene/{{.ID}}">{{t "night.signup"}}</a>{{end}}<a class="btn ghost" href="/uitagenda/{{.ID}}">{{t "pub.a.aboutNight"}}</a>{{if .Slug}}<a class="ics" href="/p/{{.Slug}}">{{t "pub.a.bandPage"}}</a>{{end}}<a class="ics" href="/uitagenda.ics?id={{.ID}}">{{t "night.ics"}}</a></div>{{end}}
</div></article>
{{end}}</section>
{{else}}<section class="empty" id="empty"><img src="/brand/akkoord-logo.svg" alt=""><div><b>{{if .Region}}{{t "pub.a.emptyIn" "region" .Region}}{{else}}{{t "pub.a.empty"}}{{end}}</b>
<p class="small">{{t "pub.a.emptyText"}}</p>
<p class="small" id="host"><b>{{t "pub.a.hostH"}}</b> {{t "pub.a.hostText"}}</p>
<div class="acts"><a class="btn" href="/scene/spelen?organiseren=1" id="hostNight">{{t "pub.a.hostBtn"}}</a></div></div></section>
{{end}}
<section class="sub" id="subscribe"><h2>{{t "pub.a.subH"}}</h2>
<p class="small">{{if .Region}}{{t "pub.a.subRegion" "region" .Region}}{{else}}{{t "pub.a.sub"}}{{end}} {{t "pub.a.subHow"}} {{t "pub.a.subGoogle"}}: <i>{{t "pub.a.subGooglePath"}}</i>. {{t "pub.a.subApple"}}: <i>{{t "pub.a.subApplePath"}}</i>.</p>
<code class="feed" id="feedUrl">{{.ICSHost}}<wbr>/uitagenda.ics{{.Query}}</code>
<div class="acts"><a class="btn" href="{{.Webcal}}" id="webcal">{{t "pub.a.subscribe"}}</a><a class="btn ghost" href="/uitagenda.ics{{.Query}}" id="icsFeed">{{t "pub.a.icalFeed"}}</a><a class="btn ghost" href="/uitagenda.rss{{.Query}}" id="rssFeed">{{t "pub.a.rssFeed"}}</a></div></section>
{{if .Door.Listen}}<section class="sub" id="listen"><h2>{{t "pub.listen"}}</h2>
<p class="small">{{if .Door.House}}{{t "pub.a.listenAt" "house" .Door.House}}{{else}}{{t "pub.a.listenHere"}}{{end}}</p>
<div class="acts"><a class="btn ghost" href="/luisteren" id="toListen">{{t "pub.a.toListen"}}</a></div></section>{{end}}
<section class="sub"><h2>{{t "pub.a.joinH"}}</h2>
<div class="acts"><a class="btn" href="/aanvragen?muzikant=1">{{t "pub.a.joinMusician"}}</a><a class="btn ghost" href="/aanvragen">{{t "pub.a.joinBand"}}</a></div></section>
</main>
<footer class="wrap"><img src="/brand/akkoord-logo.svg" alt=""><span>{{t "pub.a.foot"}} {{t "night.address"}} <span class="door">{{template "door" .Door}}<a href="/privacy">{{t "pub.privacy"}}</a></span></span></footer>
</body></html>
`+doorTmpl)

// adminPublicAgenda {on}: the public agenda for the whole server (Beheer → Mededeling en server).
func (s *server) adminPublicAgenda(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.done(w, s.st.SetPublicAgenda(r.Context(), s.actor(r), req.On))
}

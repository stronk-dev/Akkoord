package server

import (
	"html"
	"net/http"
	"regexp"
	"strings"
	"sync"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/web"
)

// Link previews of app pages (E11, DESIGN §6). A member pastes a date, a set,
// a werklijst or a take in the band's group app; the chat app's crawler
// fetches that link without a session. The page is band-only, so the card
// names the app and the kind of page, never what is on it: no title, day,
// place, band or member name, and never lyrics (hard rule 1). The line the
// member shares carries the details; the card makes it look like a link
// worth opening. One generic 1200×630 image (the release card's record with
// the logo) serves every app page.

var appCardKinds = []struct {
	re   *regexp.Regexp
	kind string
}{
	{regexp.MustCompile(`^/afspraak/\d+$`), "date"},
	{regexp.MustCompile(`^/setlijsten/\d+$`), "set"},
	{regexp.MustCompile(`^/setlijst/[A-Za-z0-9_-]+$`), "set"}, // the set's group link (M21)
	{regexp.MustCompile(`^/oefenen$`), "werklijst"},
	{regexp.MustCompile(`^/opnames/\d+(/[a-z]+)?$`), "take"},
	{regexp.MustCompile(`^/prik/[A-Za-z0-9_-]+$`), "prik"},
	{regexp.MustCompile(`^/stemmen/[A-Za-z0-9_-]+$`), "stem"},
}

// appCardText: per language, the title and description of each kind; "" is
// any other app page.
var appCardText = map[string]map[string][2]string{
	"nl": {
		"":          {"Akkoord", "De plek van je band: liedjes, setlijsten, repetities en opnames."},
		"date":      {"Een afspraak van je band · Akkoord", "Open de link en zeg of je kunt."},
		"set":       {"Een setlijst van je band · Akkoord", "Open de link om de setlijst te zien."},
		"werklijst": {"Je werklijst · Akkoord", "Open de link om te zien wat je nog moet leren."},
		"take":      {"Een opname van je band · Akkoord", "Open de link om de opname te beluisteren."},
		"prik":      {"Datum prikken · Akkoord", "Open de link en vul in welke dagen je kunt."},
		"stem":      {"Een stemming van je band · Akkoord", "Open de link en stem."},
	},
	"en": {
		"":          {"Akkoord", "Your band's place: songs, setlists, rehearsals and recordings."},
		"date":      {"A date from your band · Akkoord", "Open the link and say whether you can make it."},
		"set":       {"A setlist from your band · Akkoord", "Open the link to see the setlist."},
		"werklijst": {"Your practice list · Akkoord", "Open the link to see what you still need to learn."},
		"take":      {"A recording from your band · Akkoord", "Open the link to listen to the recording."},
		"prik":      {"Pick a date · Akkoord", "Open the link and fill in which days you can make."},
		"stem":      {"A vote in your band · Akkoord", "Open the link and vote."},
	},
	"de": {
		"":          {"Akkoord", "Der Ort deiner Band: Songs, Setlisten, Proben und Aufnahmen."},
		"date":      {"Ein Termin deiner Band · Akkoord", "Öffne den Link und sag, ob du kannst."},
		"set":       {"Eine Setliste deiner Band · Akkoord", "Öffne den Link, um die Setliste zu sehen."},
		"werklijst": {"Deine Übungsliste · Akkoord", "Öffne den Link, um zu sehen, was du noch lernen musst."},
		"take":      {"Eine Aufnahme deiner Band · Akkoord", "Öffne den Link, um die Aufnahme anzuhören."},
		"prik":      {"Termin finden · Akkoord", "Öffne den Link und trag ein, an welchen Tagen du kannst."},
		"stem":      {"Eine Abstimmung deiner Band · Akkoord", "Öffne den Link und stimm ab."},
	},
	"fr": {
		"":          {"Akkoord", "L'espace de ton groupe : morceaux, setlists, répétitions et enregistrements."},
		"date":      {"Un rendez-vous de ton groupe · Akkoord", "Ouvre le lien et dis si tu peux venir."},
		"set":       {"Une setlist de ton groupe · Akkoord", "Ouvre le lien pour voir la setlist."},
		"werklijst": {"Ta liste de travail · Akkoord", "Ouvre le lien pour voir ce qu'il te reste à apprendre."},
		"take":      {"Un enregistrement de ton groupe · Akkoord", "Ouvre le lien pour écouter l'enregistrement."},
		"prik":      {"Choisir une date · Akkoord", "Ouvre le lien et indique les jours où tu peux."},
		"stem":      {"Un vote de ton groupe · Akkoord", "Ouvre le lien et vote."},
	},
}

var appBandPrefix = regexp.MustCompile(`^/b/[^/]+`)

// appCardKind: the kind of app page a path is ("" for any other).
func appCardKind(path string) string {
	p := appBandPrefix.ReplaceAllString(path, "")
	if p == "" {
		p = "/"
	}
	p = strings.TrimSuffix(p, "/")
	for _, k := range appCardKinds {
		if k.re.MatchString(p) {
			return k.kind
		}
	}
	return ""
}

// appCardMeta: the OpenGraph and Twitter tags for an app page.
func appCardMeta(base, lang, kind string) string {
	texts, ok := appCardText[lang]
	if !ok {
		texts = appCardText["nl"]
	}
	tx := texts[kind]
	locale := map[string]string{"nl": "nl_NL", "en": "en_GB", "de": "de_DE", "fr": "fr_FR"}[lang]
	if locale == "" {
		locale = "nl_NL"
	}
	e := html.EscapeString
	return `<meta property="og:type" content="website">` +
		`<meta property="og:site_name" content="Akkoord">` +
		`<meta property="og:locale" content="` + locale + `">` +
		`<meta property="og:title" content="` + e(tx[0]) + `">` +
		`<meta property="og:description" content="` + e(tx[1]) + `">` +
		`<meta property="og:image" content="` + e(base) + `/og/akkoord.jpg">` +
		`<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">` +
		`<meta property="og:image:alt" content="Akkoord">` +
		`<meta name="twitter:card" content="summary_large_image">` +
		`<meta name="description" content="` + e(tx[1]) + `">`
}

// linkCardMeta: the chat preview of a page an outsider gets by link (a
// brief or a task's link on /optreden): the page's own title and line,
// Akkoord's card image and a large card, so WhatsApp, Signal, Telegram and
// Instagram show a full preview. Callers pass only what the page itself
// shows to whoever has the link (never lyrics, notes or member names).
func linkCardMeta(origin, title, desc string) string {
	e := html.EscapeString
	return `<meta property="og:type" content="website"><meta property="og:site_name" content="Akkoord"><meta property="og:locale" content="nl_NL">` +
		`<meta property="og:title" content="` + e(title) + `"><meta property="og:description" content="` + e(desc) + `"><meta name="description" content="` + e(desc) + `">` +
		`<meta property="og:image" content="` + e(origin) + `/og/akkoord.jpg">` +
		`<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Akkoord">` +
		`<meta name="twitter:card" content="summary_large_image">`
}

// appPage serves the app with a link preview card in its head.
func (s *server) appPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	// no-transform: keep Cloudflare (Rocket Loader, minify) away from our scripts.
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Add("Vary", "Accept-Language")
	page := string(s.app)
	i := strings.Index(page, "</head>")
	if i < 0 {
		w.Write(s.app)
		return
	}
	header := r.Header.Get("Accept-Language")
	if header == "" {
		header = "nl"
	}
	lang := invite.Negotiate("", header)
	w.Write([]byte(page[:i]))
	w.Write([]byte(appCardMeta(s.baseURL(r), lang, appCardKind(r.URL.Path))))
	w.Write([]byte(page[i:]))
}

var appCardImage = sync.OnceValue(func() []byte {
	logo, _ := web.Files.ReadFile("brand/akkoord-logo-512.png")
	return releaseCardJPEG(logo)
})

// serveAppCard: the one preview image of every app page.
func serveAppCard(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "public, max-age=604800")
	w.Write(appCardImage())
}

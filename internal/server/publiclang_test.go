package server

import (
	"context"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// langGet fetches a public page as a browser that asks for lang (Accept-Language), with cookies.
func langGet(t *testing.T, c *http.Client, u, lang string) (int, string, http.Header) {
	t.Helper()
	req, _ := http.NewRequest("GET", u, nil)
	if lang != "" {
		req.Header.Set("Accept-Language", lang)
	}
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b), res.Header
}

// speaks: the page is in lang (html lang, its words, no Dutch words of the page) and has the switch.
func speaks(t *testing.T, name, body, lang string, words, dutch []string, sw bool) {
	t.Helper()
	if !strings.Contains(body, `<html lang="`+lang+`"`) {
		t.Errorf("%s in %s: html lang missing", name, lang)
	}
	for _, w := range words {
		if !strings.Contains(body, w) {
			t.Errorf("%s in %s: %q missing", name, lang, w)
		}
	}
	for _, w := range dutch {
		if strings.Contains(body, w) {
			t.Errorf("%s in %s: still Dutch %q", name, lang, w)
		}
	}
	if sw && (!strings.Contains(body, `id="pubLangs"`) || !strings.Contains(body, `lang="`+lang+`" aria-current="true"`)) {
		t.Errorf("%s in %s: no language switch with the current language", name, lang)
	}
}

// Every public page speaks the visitor's language (P0-45, DESIGN §14): the
// band page, a release and a post, /uitagenda and a night's page, a
// musician page, /luisteren, a gig link (brief, personal brief, task, stage
// plot) and a lesson brief, in English, German and French from
// Accept-Language; Dutch without one. The switch in the footer overrides
// the browser and is kept in a cookie for the next page.
func TestPublicPagesInTheVisitorsLanguage(t *testing.T) {
	f := newPublicFixture(t)
	type obj = map[string]any
	ctx := context.Background()
	// A musician page, Luisteren on, a public post and a public night.
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": true, "name": "Avondlicht", "instruments": []string{"zang"}, "bands": []int64{}, "region": "utrecht"}, nil), 200)
	var card struct {
		Settings store.CardPage `json:"settings"`
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": true}, &card), 200)
	makeAdmin(t, f.st, f.a)
	want(t, f.a.do("PUT", "/api/admin/public-discover", obj{"on": true}, nil), 204)
	f.st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	var jam store.Event
	want(t, f.a.do("POST", "/api/planner/events", obj{"day": day, "part": "avond", "kind": "repetitie", "start": "20:30", "place": "Oefenhok", "state": "bevestigd"}, &jam), 201)
	want(t, f.a.do("PUT", "/api/scene/events/"+itoa(jam.ID), obj{"visibility": "hub", "kind": "jam", "region": "utrecht", "public": true, "blurb": "Iedereen welkom",
		"instruments": map[string]int{"gitaar": 1}}, nil), 200)

	pages := []struct {
		name, path string
		words      map[string][]string // per language
		dutch      []string
	}{
		{"band page", "/p/" + f.slug, map[string][]string{"en": {"Ask the band", "Closer to the band", "Musician? Sign in"}, "de": {"Frag die Band", "Näher an der Band"}, "fr": {"Demander au groupe", "Plus proche du groupe"}},
			[]string{"Dichter bij de band", "Muzikant? Log in", "Op deze pagina"}},
		{"release page", f.pub, map[string][]string{"en": {"Download", "Follow in your podcast app"}, "de": {"Herunterladen"}, "fr": {"Télécharger"}},
			[]string{"Downloaden", "Volgen in je podcast-app", "Muzikant? Log in"}},
		{"musician page", "/muzikant/" + card.Settings.Slug, map[string][]string{"en": {"Follow via RSS", "Sign in to Akkoord"}, "de": {"Per RSS folgen"}, "fr": {"Suivre par RSS"}},
			[]string{"Volgen via RSS", "Inloggen op Akkoord"}},
		{"agenda", "/uitagenda", map[string][]string{"en": {"What&#39;s on", "Subscribe in your calendar app", "Everywhere"}, "de": {"Veranstaltungen", "Abonnieren"}, "fr": {"Agenda des sorties", "S’abonner"}},
			[]string{"Abonneer in je agenda-app", "Meedoen op Akkoord", "Over deze avond"}},
		{"night page", "/uitagenda/" + itoa(jam.ID), map[string][]string{"en": {"Open jam", "I want to play"}, "de": {"Ich will mitspielen"}, "fr": {"Je veux jouer"}},
			[]string{"Ik wil meespelen"}},
		{"listen", "/luisteren", map[string][]string{"en": {"Listen", "All areas", "Filter"}, "de": {"Anhören", "Alle Regionen"}, "fr": {"Écouter", "Toutes les régions"}},
			[]string{"Alle regio’s", "Filteren", "Nieuw eigen werk"}},
	}

	// Gig links: a brief, a personal brief, a task and a stage plot; a lesson brief.
	var sl struct{ ID int64 }
	want(t, f.a.do("POST", "/api/setlists", obj{"name": "Set", "items": []any{obj{"song": f.song}}}, &sl), 201)
	var gig store.Event
	want(t, f.a.do("POST", "/api/planner/events", obj{"day": time.Now().AddDate(0, 0, 9).Format(time.DateOnly), "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal",
		"setlist": sl.ID, "details": obj{"load_in": "17:30", "doors": "20:00", "address": "Grote Markt 1"}}, &gig), 201)
	type link struct{ Path string }
	var brief, personal, plot, lesson link
	want(t, f.a.do("POST", "/api/planner/events/"+itoa(gig.ID)+"/briefs", obj{"setlist": true}, &brief), 201)
	want(t, f.a.do("POST", "/api/planner/events/"+itoa(gig.ID)+"/briefs", obj{"person": obj{"name": "Ruben", "role": "gitaar", "fee": 7500}}, &personal), 201)
	want(t, f.a.do("POST", "/api/stageplot/links", nil, &plot), 201)
	want(t, f.a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", obj{}, &lesson), 201)
	want(t, f.a.do("POST", "/api/crew", crewRequest{Event: gig.ID, Action: "create", Role: "sound", Rev: gig.Rev}, nil), 200)
	var board crewBoard
	want(t, f.a.do("GET", "/api/crew?event="+itoa(gig.ID), nil, &board), 200)
	var task struct{ Token string }
	want(t, f.a.do("POST", "/api/crew", crewRequest{ID: board.Jobs[0].ID, Action: "invite", Rev: board.Jobs[0].Rev}, &task), 200)
	pages = append(pages,
		struct {
			name, path string
			words      map[string][]string
			dutch      []string
		}{"brief", brief.Path, map[string][]string{"en": {"Gig · ", "Load-in", "Doors", "Times", "Setlist"}, "de": {"Auftritt · ", "Einlass", "Zeiten"}, "fr": {"Concert · ", "Ouverture des portes", "Horaires"}},
			[]string{"Optreden · ", "Deuren", "Tijden", "Gedeeld met Akkoord"}},
		struct {
			name, path string
			words      map[string][]string
			dutch      []string
		}{"personal brief", personal.Path, map[string][]string{"en": {"I am playing", "Fee", "€75.00", `class="role">Guitar<`}, "de": {"Ich spiele mit", "Gage", "75,00 €", `class="role">Gitarre<`}, "fr": {"Je joue", "Cachet", "75,00 €", `class="role">Guitare<`}},
			[]string{"Ik speel mee", "Speel je mee", "Toonsoort", "Voor jou:"}},
		struct {
			name, path string
			words      map[string][]string
			dutch      []string
		}{"task link", "/optreden/" + task.Token, map[string][]string{"en": {"Your task:", "Sound", "I will do this"}, "de": {"Deine Aufgabe:", "Ton", "Ich übernehme das"}, "fr": {"Ta tâche :", "Son", "Je m’en charge"}},
			[]string{"Jouw taak", "Ik doe dit", "Je naam"}},
		struct {
			name, path string
			words      map[string][]string
			dutch      []string
		}{"stage plot", plot.Path, map[string][]string{"en": {"Stage plot · ", "Read only"}, "de": {"Bühnenplan · ", "Nur lesen"}, "fr": {"Plan de scène · ", "Lecture seule"}},
			[]string{"Podiumplan · ", "Alleen lezen"}},
		struct {
			name, path string
			words      map[string][]string
			dutch      []string
		}{"lesson brief", lesson.Path, map[string][]string{"en": {"Lesson sheet · ", "For pupils and parents"}, "de": {"Unterrichtsblatt · ", "Für Schüler und Eltern"}, "fr": {"Fiche de cours · ", "Pour les élèves et les parents"}},
			[]string{"Lesbrief · ", "Voor leerlingen en ouders", "Gedeeld met Akkoord"}},
	)

	anon := &http.Client{}
	for _, p := range pages {
		// Dutch without a browser language, as before.
		code, nl, h := langGet(t, anon, f.ts.URL+p.path, "")
		if code != 200 || !strings.Contains(nl, `<html lang="nl"`) || h.Get("Content-Language") != "nl" {
			t.Fatalf("%s without a language = %d %q", p.name, code, h.Get("Content-Language"))
		}
		// A link-preview fetcher or script asking for "any" language: Dutch too.
		if _, _, h := langGet(t, anon, f.ts.URL+p.path, "*"); h.Get("Content-Language") != "nl" {
			t.Errorf("%s for Accept-Language * = %q", p.name, h.Get("Content-Language"))
		}
		if !strings.Contains(h.Get("Vary"), "Accept-Language") {
			t.Errorf("%s: Vary = %q", p.name, h.Get("Vary"))
		}
		for _, lang := range []string{"en", "de", "fr"} {
			code, body, h := langGet(t, anon, f.ts.URL+p.path, lang+"-XX,"+lang+";q=0.9,nl;q=0.3")
			if code != 200 || h.Get("Content-Language") != lang {
				t.Fatalf("%s in %s = %d %q", p.name, lang, code, h.Get("Content-Language"))
			}
			speaks(t, p.name, body, lang, p.words[lang], p.dutch, true)
		}
	}

	// The switch: ?lang= beats the browser and is remembered for the next page.
	jar, _ := cookiejar.New(nil)
	browser := &http.Client{Jar: jar}
	_, body, h := langGet(t, browser, f.ts.URL+"/uitagenda?lang=fr", "en")
	speaks(t, "agenda switched", body, "fr", []string{"Agenda des sorties"}, nil, true)
	if !strings.Contains(h.Get("Set-Cookie"), "ak_lang=fr") || strings.Contains(strings.ToLower(h.Get("Set-Cookie")), "httponly") {
		t.Fatalf("switch cookie = %q", h.Get("Set-Cookie"))
	}
	_, body, _ = langGet(t, browser, f.ts.URL+"/p/"+f.slug, "en")
	speaks(t, "band page after the switch", body, "fr", []string{"Demander au groupe"}, nil, true)
	_, body, _ = langGet(t, browser, f.ts.URL+lesson.Path, "de")
	speaks(t, "lesson brief after the switch", body, "fr", []string{"Fiche de cours"}, nil, true)
	// The switch links keep the page's own query (a region filter stays).
	if _, body, _ = langGet(t, anon, f.ts.URL+"/uitagenda?regio=utrecht", "en"); !strings.Contains(body, `href="/uitagenda?lang=de&amp;regio=utrecht"`) {
		t.Errorf("switch link loses the region filter")
	}
	// An unknown language: the browser's, else English; never a broken page.
	if _, body, _ = langGet(t, anon, f.ts.URL+"/uitagenda?lang=xx", "es"); !strings.Contains(body, `<html lang="en"`) {
		t.Errorf("unknown languages fall back to English")
	}

	// A signed-in member's own language (Ik → Instellingen) when no switch was used.
	want(t, f.other.do("PUT", "/api/me/settings", obj{"rev": 0, "settings": obj{"lang": "de"}}, nil), 200)
	if _, body := f.other.page("/uitagenda"); !strings.Contains(body, `<html lang="de"`) {
		t.Errorf("signed-in member's language not used")
	}

	// Dead links and the short error pages too.
	for _, p := range []string{"/optreden/nope", "/lesbrief/nope"} {
		code, body, _ := langGet(t, anon, f.ts.URL+p, "en")
		if code != 404 || !strings.Contains(body, "This link no longer works") || !strings.Contains(body, `<html lang="en"`) {
			t.Errorf("%s gone in English = %d %.200s", p, code, body)
		}
	}
	if code, body, _ := langGet(t, anon, f.ts.URL+"/p/does-not-exist", "de"); code != 404 || !strings.Contains(body, "Diese Seite gibt es nicht") {
		t.Errorf("missing band page in German = %d %q", code, body)
	}
	// Feeds follow the reader's language too.
	if _, body, _ := langGet(t, anon, f.ts.URL+"/uitagenda.rss", "fr"); !strings.Contains(body, "<language>fr</language>") || !strings.Contains(body, "Jam ouverte") {
		t.Errorf("agenda RSS in French: %.1500s", body)
	}
	// A form error on the band page in the visitor's language.
	form := url.Values{"name": {"Kees"}, "contact": {"x"}, "body": {"Hallo"}, "t": {"bad"}}
	req, _ := http.NewRequest("POST", f.ts.URL+"/p/"+f.slug+"/vraag", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept-Language", "en")
	_ = ctx
	want(t, f.a.do("PUT", "/api/band/page", obj{"public": obj{"on": true, "ask": true}}, nil), 200)
	if res, err := anon.Do(req); err == nil {
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if !strings.Contains(string(b), "The form has expired") {
			t.Errorf("ask form error not in English: %d", res.StatusCode)
		}
	}
}

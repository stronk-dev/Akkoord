package server

import (
	"context"
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The public pages as one door (DESIGN §7.0.3): /uitagenda, /luisteren, a
// night's page, band pages (/p), musician pages (/muzikant) and release
// and post pages link to the two public overviews, those that are on, and
// carry the place's name the admin set in Beheer (store/publichouse.go).
// The landing page (a door "Je bent fan") and the signed-out Scene read
// the same facts from GET /api/about ("public").
//
//	PUT /api/admin/public-house {name, intro}   name ≤ 60, intro ≤ 300 characters

// publicDoor: what a public page's footer links to, and the place's name.
type publicDoor struct {
	House, Intro   string
	Agenda, Listen bool   // /uitagenda and /luisteren are on
	Here           string // "agenda" | "listen" | "": the page itself is not linked
	AgendaLabel    string // the link words in the page's language
	ListenLabel    string
	Langs          []langLink // the language switch (publiclang.go)
}

func (s *server) publicDoor(r *http.Request, here string, t pubText) publicDoor {
	ctx := r.Context()
	h := s.st.PublicHouse(ctx)
	return publicDoor{House: h.Name, Intro: h.Intro, Here: here, AgendaLabel: t.T("pub.agenda"), ListenLabel: t.T("pub.listen"), Langs: t.Links(r),
		Agenda: s.publicAgendaOn(r), Listen: !s.publicOff && s.st.PublicDiscoverOn(ctx)}
}

// publicAbout: the same for the app's public views (GET /api/about).
func (s *server) publicAbout(r *http.Request) map[string]any {
	d := s.publicDoor(r, "", textFor("nl"))
	return map[string]any{"name": d.House, "intro": d.Intro, "agenda": d.Agenda, "listen": d.Listen}
}

// doorTmpl is parsed into each public page's template: {{template "door" .Door}}
// inside its footer. Plain links, so each page's own footer style applies.
const doorTmpl = `{{define "door"}}{{if .House}}<span class="house" id="doorHouse">{{.House}}</span>{{end}}` +
	`{{if and .Agenda (ne .Here "agenda")}}<a href="/uitagenda" id="doorAgenda">{{.AgendaLabel}}</a>{{end}}` +
	`{{if and .Listen (ne .Here "listen")}}<a href="/luisteren" id="doorListen">{{.ListenLabel}}</a>{{end}}{{template "langs" .Langs}}{{end}}`

// musicianPagePath: the account's public musician page ("" when it has none).
func (s *server) musicianPagePath(ctx context.Context, acct int64) string {
	if acct == 0 {
		return ""
	}
	slug := s.st.CardPage(ctx, acct).Slug
	if owner, _, _, ok := s.publicMusician(ctx, slug); ok && owner == acct {
		return "/muzikant/" + slug
	}
	return ""
}

func (s *server) adminPublicHouse(w http.ResponseWriter, r *http.Request) {
	var h store.PublicHouse
	if !readJSON(w, r, &h) {
		return
	}
	h.Name = cleanName(h.Name, 60)
	intro, ok := cleanText(h.Intro, 300)
	if !ok && strings.TrimSpace(h.Intro) != "" {
		writeErr(w, http.StatusBadRequest, "the intro must be at most 300 characters")
		return
	}
	h.Intro = intro
	s.done(w, s.st.SetPublicHouse(r.Context(), s.actor(r), h))
}

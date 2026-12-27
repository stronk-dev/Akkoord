package server

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) offerEvenings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code   string
		Revoke bool
	}
	if !readJSON(w, r, &req) {
		return
	}
	code, err := s.st.OfferEvenings(r.Context(), req.Code, req.Revoke)
	if err != nil {
		mediationErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"claim": code})
}

func (s *server) acceptEvenings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Claim, Name, Phone string
		Adult              bool
	}
	if !readJSON(w, r, &req) {
		return
	}
	name, phone := cleanName(req.Name, 60), cleanName(req.Phone, 30)
	if !req.Adult || name == "" || !phoneRE.MatchString(phone) {
		writeErr(w, 400, "contact required")
		return
	}
	s.organiserMu.Lock()
	defer s.organiserMu.Unlock()
	code, err := s.st.AcceptEvenings(r.Context(), req.Claim, name, phone)
	if err != nil {
		mediationErr(w, err)
		return
	}
	s.mediatorsChanged()
	writeJSON(w, 200, map[string]string{"code": code})
}

// Mail links have a separate capability: one read-only projection of
// one evening. They never enter the status-code or handover lookup.
func (s *server) organiserNews(w http.ResponseWriter, r *http.Request) {
	var req struct{ Token string }
	if !readJSON(w, r, &req) {
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, err := s.st.OrganiserMailView(r.Context(), req.Token)
	if err != nil {
		writeErr(w, 404, "unknown link")
		return
	}
	s.organiserOut(w, r, id, nil)
}

func (s *server) organiserSubscribe(w http.ResponseWriter, r *http.Request) {
	var req struct {
		organiserKey
		Email   string
		Consent bool
	}
	if !readJSON(w, r, &req) {
		return
	}
	address, err := mail.Address(req.Email)
	if !req.Consent || err != nil || !s.mail.use(r.Context(), "organisers") {
		writeErr(w, 400, "consent required")
		return
	}
	if s.disposable(r.Context(), address) { // Afweer (abuse.go): said openly
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "disposable address", "refused": "disposable"})
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, list := s.organiserRequest(w, r, req.organiserKey, false)
	if id == 0 {
		return
	}
	if !s.startOrganiserMail(r, id, address) {
		writeErr(w, 409, "cannot subscribe")
		return
	}
	s.organiserOut(w, r, id, list)
}

func (s *server) organiserVerify(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		renderMailPage(w, 200, mailPageData{Title: "Nieuws over je avond", State: "ask", Lines: []string{"Je krijgt alleen mail over deze aanvraag. De bemiddelaar ziet je adres ook en kan je daarop bereiken. We wissen het uiterlijk 30 dagen na de avond."}, Buttons: []pageButton{{"ja", "Ja, bevestig mijn adres", false}}, Small: "Niet jouw aanvraag? Sluit deze pagina. We wissen het adres na 24 uur."})
		return
	}
	if !sameOrigin(r) || !s.mail.use(r.Context(), "organisers") {
		renderMailPage(w, 403, expiredLink)
		return
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, err := s.st.VerifyOrganiserMail(r.Context(), r.PathValue("token"))
	if err != nil {
		renderMailPage(w, 404, expiredLink)
		return
	}
	s.mediatorsChanged()
	s.notifyOrganiser(r, id, false)
	renderMailPage(w, 200, mailPageData{Title: "Je adres is bevestigd", State: "done", Lines: []string{"We mailen je bij nieuws over deze aanvraag."}, Link: "/avond", LinkText: "Naar mijn aanvraag"})
}

func (s *server) organiserStop(w http.ResponseWriter, r *http.Request) {
	// A token that names no address gets the expired page, as the member
	// unsubscribe does (mail_http.go): never "Afgemeld" for nothing.
	if r.Method == http.MethodGet {
		if !s.st.OrganiserStopValid(r.Context(), r.PathValue("token")) {
			renderMailPage(w, 404, expiredLink)
			return
		}
		renderMailPage(w, 200, mailPageData{Title: "Geen mail meer over deze avond?", State: "ask", Buttons: []pageButton{{"ja", "Afmelden en adres wissen", false}}})
		return
	}
	if err := s.st.StopOrganiserMail(r.Context(), r.PathValue("token")); errors.Is(err, store.ErrNotFound) {
		renderMailPage(w, 404, expiredLink)
		return
	} else if err != nil {
		renderMailPage(w, 500, expiredLink)
		return
	}
	s.mediatorsChanged()
	renderMailPage(w, 200, mailPageData{Title: "Afgemeld", State: "done", Lines: []string{"Je kunt de aanvraag nog volgen met je code."}, Link: "/avond", LinkText: "Naar mijn aanvraag"})
}

func (s *server) startOrganiserMail(r *http.Request, id int64, address string) bool {
	tok, err := s.st.BeginOrganiserMail(r.Context(), id, address)
	if err != nil {
		return false
	}
	s.sendOrganiserMail(id, address, "Bevestig je adres voor je aanvraag", "Bevestig je e-mailadres binnen 24 uur om nieuws te krijgen over deze avond. Ook de bemiddelaar ziet dan je adres. Niet jouw aanvraag? Dan hoef je niets te doen.", "Adres bevestigen", "/m/avond/"+tok, "", true)
	return true
}

func (s *server) notifyOrganiser(r *http.Request, id int64, edit bool) {
	if !s.mail.use(r.Context(), "organisers") {
		if strings.HasSuffix(r.URL.Path, "/afwijzen") {
			s.st.PurgeOrganiserContacts(r.Context())
		}
		return
	}
	n, err := s.st.OrganiserNotice(r.Context(), id, edit)
	if err != nil {
		if strings.HasSuffix(r.URL.Path, "/afwijzen") {
			s.st.PurgeOrganiserContacts(r.Context())
		}
		return
	}
	title := map[string]string{"gebeld": "Je aanvraag is in behandeling", "voorstel": "Je voorstel staat klaar", "gewijzigd": "De voorwaarden zijn gewijzigd", "rond": "Iedereen heeft bevestigd. Je draaiboek staat klaar", "afgewezen": "Je aanvraag is afgewezen"}[n.Kind]
	body := "Voor je avond op " + n.Day + "."
	path, stop := "/avond#nieuws="+n.Read, "/m/avond-stop/"+n.Stop
	if n.Kind == "afgewezen" {
		body += " Gebruik je code om de reden te lezen. We hebben je e-mailadres gewist."
		path, stop = "/avond", ""
	} else {
		body += " Met deze link kun je alleen kijken. Gebruik je code om te reageren."
	}
	s.sendOrganiserMail(id, n.Address, title, body, "Aanvraag bekijken", path, stop, false)
}

func (s *server) sendOrganiserMail(id int64, address, title, body, label, path, stop string, verify bool) {
	m := s.mail
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		st, ok := m.ready(ctx)
		if !ok || !st.Organisers {
			return
		}
		if verify {
			if _, state := s.st.OrganiserContact(ctx, id); state != "pending" {
				return
			}
		} else if stop != "" {
			if current, _ := s.st.OrganiserContact(ctx, id); current != address {
				return
			}
		}
		origin := m.origin(st)
		page := m.page(st, title, body)
		page.Paras = []string{body}
		page.Action = &mail.Link{Label: label, URL: origin + path}
		msg := mail.Message{Subject: title, Body: body + "\n\n" + label + ": " + origin + path + "\n", Page: page}
		if stop != "" {
			msg.Unsubscribe = origin + stop
			page.Reason = mailChoseReason
			page.Links = []mail.Link{{Label: "Geen mail meer over deze avond", URL: msg.Unsubscribe}}
			msg.Body += "\n" + mailChoseReason + "\nGeen mail meer over deze avond: " + msg.Unsubscribe + "\n"
		}
		err := m.deliver(ctx, st, 0, "organiser", address, msg)
		if stop != "" {
			s.st.OrganiserDelivery(ctx, id, strings.TrimPrefix(path, "/avond#nieuws="), err != nil)
			if err != nil {
				s.mediatorsChanged()
			}
		}
	}()
}

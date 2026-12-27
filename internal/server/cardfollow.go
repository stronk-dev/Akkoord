package server

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Volgen per e-mail for a musician (M64; the band leader's decision of 25
// Dec 2026, "Ja, zelfde regels"): someone without an account follows a
// public Muzikantkaart by mail under the band rules (mailfollow.go): only
// while the admin's use is on (Beheer → E-mail → Volgen per e-mail, the same
// switch as for bands) and the musician keeps "Fans kunnen me volgen per
// e-mail" on (Ik → Muzikantkaart → Openbare pagina, on by default); nothing
// goes before the owner of the address confirms it from a single-use link
// (an unconfirmed address goes after a day); the mails carry only the
// musician's new public releases and new public gigs ("Waar speelt", below:
// the public gigs of the bands the card links and the nights they host);
// every mail has a one-click unsubscribe (RFC 8058) that deletes the
// address; the musician sees how many follow, never who.

// cardFollows: does this musician take mail followers now? Their public
// page must be shown, the server's use on and their own switch on.
func (s *server) cardFollows(ctx context.Context, acct int64) bool {
	if !s.followOn(ctx) {
		return false
	}
	p := s.st.CardPage(ctx, acct)
	if !p.Follow || !p.On || p.Slug == "" {
		return false
	}
	owner, _, _, ok := s.publicMusician(ctx, p.Slug)
	return ok && owner == acct
}

// cardFollowBlock: the form on the musician's page (or their stream's), in
// the page's language; nil when they take no mail followers.
func (s *server) cardFollowBlock(r *http.Request, acct int64, lang string) *followBlock {
	ctx := r.Context()
	if !s.cardFollows(ctx, acct) {
		return nil
	}
	c, err := s.st.Card(ctx, acct)
	if err != nil {
		return nil
	}
	return s.followForm(r, c.Name, "/muzikant/"+s.st.CardPage(ctx, acct).Slug+"/volgen", lang)
}

// postCardFollow: the form's post; the same answer for every address.
func (s *server) postCardFollow(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	owner, _, _, ok := s.publicMusician(r.Context(), slug)
	if !ok || !s.cardFollows(r.Context(), owner) {
		notFoundPage(w, r)
		return
	}
	s.takeFollow(w, r, followOwner{Card: true, ID: owner}, "/muzikant/"+slug)
}

// musicianGig: one line of "Waar speelt {naam}".
type musicianGig struct {
	ID                    int64
	Day, When, Time, Kind string
	Name, Href, Region    string
	Raw                   string // the start, or the day part, as stored (for the mails)
	Own                   bool   // a night the musician hosts
}

// cardBands: the bands the card links that have a public page now.
func (s *server) publicCardBands(ctx context.Context, card int64) (ids []int64, links []musicianLink) {
	c, err := s.st.CardOf(ctx, 0, card)
	if err != nil {
		return nil, nil
	}
	for _, b := range c.Bands {
		if slug := s.publicSlug(ctx, b.ID); slug != "" {
			ids = append(ids, b.ID)
			links = append(links, musicianLink{"/p/" + slug, b.Name})
		}
	}
	return ids, links
}

// musicianGigs: "Waar speelt {naam}" (M49, A2 PUB-6): the upcoming public
// gigs of the bands the card links and the public nights the musician
// hosts, as the agenda shows them (no address, no planner place), at most
// limit. A gig links its band's page, a night its own page on the agenda.
func (s *server) musicianGigs(ctx context.Context, acct int64, bands []int64, t pubText, limit int) []musicianGig {
	if s.publicOff {
		return nil
	}
	agenda := !s.st.PublicAgendaOff(ctx)
	evs, err := s.st.CardPublicEvents(ctx, acct, bands, time.Now().Format(time.DateOnly))
	if err != nil {
		return nil
	}
	var out []musicianGig
	for _, e := range evs {
		if e.Scene && !agenda {
			continue // a scene night is public only through the agenda
		}
		g := musicianGig{ID: e.ID, Day: e.Day, When: t.When(e.Day), Time: agendaTime(t, e), Kind: agendaKind(t, e.Kind), Name: e.BandName, Own: e.Slug == "" && len(e.Bands) == 0, Raw: e.Start}
		if g.Raw == "" {
			g.Raw = e.Part
		}
		if _, rn := shownRegion(e.Region); rn != "" {
			g.Region = rn
		}
		switch {
		case e.Scene && agenda:
			g.Href = "/uitagenda/" + strconv.FormatInt(e.ID, 10)
		case e.Slug != "":
			g.Href = "/p/" + e.Slug + "#gigs"
		}
		out = append(out, g)
		if len(out) == limit {
			break
		}
	}
	return out
}

// cardFollowPublic: what the musician's public card shows now, as news
// for their mail followers: their public releases and "Waar speelt".
func (s *server) cardFollowPublic(ctx context.Context, acct int64) (map[string]followNews, string, bool) {
	slug := s.st.CardPage(ctx, acct).Slug
	owner, card, p, ok := s.publicMusician(ctx, slug)
	if !ok || owner != acct {
		return nil, "", false
	}
	base := "/muzikant/" + p.Slug
	out := map[string]followNews{}
	xs, err := s.st.CardReleases(ctx, acct)
	if err != nil {
		return nil, "", false
	}
	for _, x := range xs {
		if !x.OwnWork || x.Audience != store.AudPublic {
			continue
		}
		if c, err := s.releaseContext(ctx, store.Member{}, x, nil); err != nil || !c.visible() {
			continue
		}
		id := strconv.FormatInt(x.ID, 10)
		out["release:"+id] = followNews{Kind: "release", Title: x.Title, Path: base + "/r/" + id}
	}
	bands, _ := s.publicCardBands(ctx, card.ID)
	for _, g := range s.musicianGigs(ctx, acct, bands, textFor("nl"), 200) {
		n := followNews{Kind: "gig", Day: g.Day, Time: g.Raw, Place: s.followGigPlace(ctx, g.ID), Path: base + "#waarspeelt"}
		if !g.Own {
			n.Title = g.Name
		}
		out["gig:"+strconv.FormatInt(g.ID, 10)] = n
	}
	return out, base, true
}

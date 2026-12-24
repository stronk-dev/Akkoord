package server

import (
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) announceGig(w http.ResponseWriter, r *http.Request) {
	v, ok := s.hostScene(w, r)
	if !ok {
		return
	}
	ctx, m, e := r.Context(), member(r), v.e
	if m.Tier != store.TierLid {
		writeProblem(w, 403, "gig_member", "Alleen een lid kan het optreden bekendmaken.")
		return
	}
	if e.PlanKind != "optreden" || e.Kind != "gig" || e.State != "bevestigd" || e.Day < s.now().Format(time.DateOnly) {
		writeProblem(w, 409, "gig_upcoming", "Kies een bevestigd optreden dat nog moet plaatsvinden.")
		return
	}
	var req struct {
		Support     *bool  `json:"support"`
		SupportText string `json:"support_text"`
		Aanhang     bool   `json:"aanhang"`
		Rev         int64  `json:"rev"`
		SceneRev    int64  `json:"scene_rev"`
		Region      string `json:"region"`
		Blurb       string `json:"blurb"`
		Scene       bool   `json:"scene"`
		Public      bool   `json:"public"`
		Followers   bool   `json:"followers"`
		Plein       int64  `json:"plein"`
		PageGig     bool   `json:"page_gig"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Rev != e.Rev || req.SceneRev != e.SceneRev || req.PageGig != s.st.PublicPageGig(ctx, e.Band, e.ID) {
		writeProblem(w, 409, "gig_stale", "Het optreden is gewijzigd. Open het blad opnieuw.")
		return
	}
	if !req.Scene && (req.Public || req.Followers) || req.Plein != 0 && !req.Public {
		writeProblem(w, 400, "gig_scope", "Volgers en Openbaar vereisen de Scene-agenda. Een pleinbericht vereist Openbaar.")
		return
	}
	if req.Public && (!s.publicAgendaOn(r) || !s.st.MayPublic(ctx, e.Band)) {
		writeProblem(w, 403, "gig_public", "Openbaar is hier niet beschikbaar.")
		return
	}
	region := regionKey(req.Region)
	if req.Region != "" && region == "" {
		if req.Region != e.Region {
			writeProblem(w, 400, "gig_region", "Kies een regio uit de lijst.")
			return
		}
		region = e.Region
	}
	blurb, valid := cleanText(req.Blurb, 1000)
	if !valid && req.Blurb != "" {
		writeProblem(w, 400, "gig_length", "Gebruik maximaal 1000 tekens.")
		return
	}
	if !s.allowSocialText(w, r, blurb) {
		return
	}
	current, _, err := s.st.GigAnnouncements(ctx, e)
	if err != nil {
		serverErr(w, err)
		return
	}
	var targets []int64
	if req.Plein != 0 || req.Followers && !current.Followers {
		if err := s.mayReach(ctx, m.Account, 0, "post"); err != nil {
			trustErr(w, err)
			return
		}
	}
	if req.Followers && !current.Followers {
		for _, a := range s.st.Followers(ctx, store.FollowOwner{Band: e.Band}) {
			tiers, err := s.st.AccountTiers(ctx, a)
			if err == nil && !store.Full(tiers[e.Band]) && store.SceneVisible(store.VisHub, e.State, tiers[e.Band], false) && !s.st.BlockedBy(ctx, a, m.Account) {
				targets = append(targets, a)
			}
		}
	}
	var conv int64
	var card []byte
	if req.Plein != 0 {
		p, err := s.st.Plein(ctx, m, req.Plein)
		if err != nil || p.State != store.PleinOpen {
			writeProblem(w, 403, "gig_forum", "Kies een open plein.")
			return
		}
		if p.Slow > 0 && !p.Moderator && s.now().UnixMilli()-s.st.LastPleinPost(ctx, p.Conv, m.Account) < int64(p.Slow)*1000 {
			writeProblem(w, 429, "gig_slow", "Dit plein staat op Langzaam. Wacht even.")
			return
		}
		if !s.pleinText(w, r, blurb) || !s.allowPost(w, m) {
			return
		}
		conv = p.Conv
		card = jsonRaw(pleinCard{Kind: "event", ID: e.ID, Band: e.Band, Promo: true})
	}
	vis := e.Visibility
	if req.Scene {
		vis = store.VisHub
	} else if req.Aanhang {
		vis = store.VisAanhang
	} else {
		vis = store.VisBand
	}
	in := store.SceneSettings{Kind: e.Kind, Visibility: vis, Region: region, Blurb: blurb, Address: e.Address, Approval: e.Approval, GuestCap: e.GuestCap, PlayCap: e.PlayCap, Rules: e.Rules, ShareLyrics: e.ShareLyrics, VotesLocked: e.VotesLocked, Public: &req.Public}
	choice := store.GigAnnouncement{Scene: req.Scene, Public: req.Public, Followers: req.Followers || current.Followers, Plein: req.Plein}
	choice.Support, choice.SupportDay = current.Support, current.SupportDay
	if req.Support != nil {
		choice.WithdrawSupport = !*req.Support && current.Support != 0
		if *req.Support && current.Support == 0 {
			if can := s.prikMay(ctx, m, "avond"); !can.OK { // a support post follows Gezocht's young-band rule
				prikRefused(w, can)
				return
			}
			date, _ := time.Parse(time.DateOnly, e.Day)
			post := postReq{Title: "Voorprogramma op " + date.Format("02-01-2006"), Text: req.SupportText, Region: region}
			if _, shown := s.pageShown(r, e.Band); shown {
				if page, err := s.st.BandPageOf(ctx, e.Band); err == nil {
					post.Genres = page.Genres
				}
			}
			if !s.allowPostText(w, r, post) {
				return
			}
			data, why := prikPostIn(post, "support", true)
			if why != "" {
				writeProblem(w, 400, "gig_support", "Controleer de supportoproep en gebruik maximaal 600 tekens.")
				return
			}
			choice.NewSupport = &data
		}
	}
	after, err := s.st.AnnounceGig(ctx, m, e, in, choice, targets, conv, card, s.now().Add(-promoWeek).UnixMilli())
	if errors.Is(err, store.ErrPostLimit) {
		writeProblem(w, 409, "gig_open", "Jullie hebben al een open supportoproep. Sluit die eerst in Spelen. Er is niets gewijzigd.")
		return
	}
	if errors.Is(err, store.ErrRate) {
		writeProblem(w, 429, "gig_daily", "Je hebt vandaag al te veel oproepen geplaatst. Er is niets gewijzigd.")
		return
	}
	if errors.Is(err, store.ErrLimit) {
		writeProblem(w, 429, "gig_promo", "Eén promo per band per week in dit plein. Er is niets gewijzigd.")
		return
	}
	if err != nil {
		sceneErr(w, err)
		return
	}
	for _, a := range targets {
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
	}
	if conv != 0 {
		s.pingPlein(r, store.Conv{ID: conv, Plein: req.Plein})
	}
	s.pingScene(r, after)
	writeJSON(w, 200, after)
}

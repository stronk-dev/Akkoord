package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Only the publisher sees this proposal. Nothing here changes a profile or
// reserves an address. The release transaction checks the chosen address.
type releasePageChoice struct {
	URL      string `json:"url"`
	On       bool   `json:"on"`
	Reason   string `json:"reason,omitempty"`
	Days     int64  `json:"days,omitempty"`
	Previous string `json:"previous_audience,omitempty"`
	Photo    string `json:"photo_url,omitempty"`
	Logo     string `json:"logo_url,omitempty"`
}

func (s *server) getReleasePage(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	ctx := r.Context()
	personal := strings.HasSuffix(r.URL.Path, "/me/releases/public-page")
	p := s.releasePageChoice(ctx, m, personal, personal && r.URL.Query().Get("with_card") == "1")
	column, id := "workspace_id", m.Workspace.ID
	if personal {
		column, id = "account_id", m.Account
	} else if b, err := s.st.Band(ctx, id); err == nil {
		if b.Photo > 0 {
			p.Photo = "/api/band/photo?v=" + strconv.FormatInt(b.Photo, 10)
		}
		if b.Logo > 0 {
			p.Logo = "/api/band/logo?v=" + strconv.FormatInt(b.Logo, 10)
		}
	}
	_ = s.st.DB.QueryRowContext(ctx, "SELECT audience FROM releases WHERE "+column+"=? AND own_work AND state='live' AND mod_hidden=0 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=releases.id) ORDER BY created_at DESC,id DESC LIMIT 1", id).Scan(&p.Previous)
	writeJSON(w, http.StatusOK, p)
}

func (s *server) releasePageChoice(ctx context.Context, m store.Member, personal, previewCard bool) releasePageChoice {
	var p releasePageChoice
	if personal {
		page := s.st.CardPage(ctx, m.Account)
		p.On = page.On
		if s.publicOff || !s.st.MusicianPagesOn(ctx) {
			p.Reason = "disabled"
			return p
		}
		c, err := s.st.Card(ctx, m.Account)
		// Preview a first card with exactly the name offered by getCard.
		// A sheet that requests separate consent for reactivation can
		// also show the proposed address before anything is visible.
		if c.ID == 0 {
			c.Name = m.DisplayName
		}
		previewHidden := previewCard && c.ID != 0 && !c.On && !s.st.ModHidden(ctx, "card", c.ID) && !s.st.InMemoriam(ctx, m.Account)
		if err != nil || c.Name == "" || c.ID != 0 && !previewHidden && !s.st.CardChannelVisible(ctx, 0, m.Account) || s.cardBioQuotes(ctx, m.Account, c) {
			p.Reason = "profile"
			return p
		}
		slug := page.Slug
		if slug == "" {
			// Use the same short opaque suffix as a card opt-in. The proposal is
			// repeatable without saving a draft slug or exposing the account ID.
			secret := s.st.RequestSecret(ctx)
			if len(secret) == 0 {
				p.Reason = "address"
				return p
			}
			key := hmac.New(sha256.New, secret)
			fmt.Fprintf(key, "release-page/%d/%s", m.Account, c.Name)
			slug = fmt.Sprintf("%s-%x", invite.Slug(c.Name), key.Sum(nil)[:5])
		}
		p.URL = "/muzikant/" + slug
	} else {
		page, err := s.st.BandPageOf(ctx, m.Workspace.ID)
		p.On = page.Public.On
		if err != nil || s.publicOff || !s.st.MayPublic(ctx, m.Workspace.ID) || s.st.ModHidden(ctx, "band", m.Workspace.ID) {
			p.Reason = "disabled"
			return p
		}
		slug := page.Public.Slug
		if slug == "" {
			slug, err = s.st.ProposedBandSlug(ctx, m.Workspace.ID)
			if err != nil || !validSlug(slug) {
				p.Reason = "address"
				return p
			}
		}
		p.URL = "/p/" + slug
	}
	if until := s.st.ProbationUntil(ctx, m.Account); until > 0 {
		p.Reason = "probation"
		p.Days = max(1, (until-s.now().Unix()+86399)/86400)
	} else if s.st.FrozenUntil(ctx, m.Account) != 0 {
		p.Reason = "disabled"
	}
	return p
}

func (s *server) checkReleasePage(ctx context.Context, m store.Member, x *store.Release, req releaseReq, wasPublic bool) string {
	if !x.EnablePage && (wasPublic || x.Audience != store.AudPublic) {
		return ""
	}
	if x.Audience != store.AudPublic || !req.Rights {
		return "rights"
	}
	p := s.releasePageChoice(ctx, m, x.Account != 0, false)
	if p.Reason != "" {
		return p.Reason
	}
	if x.EnablePage {
		if req.PageURL != p.URL {
			return "address"
		}
		x.PageSlug = strings.TrimPrefix(strings.TrimPrefix(p.URL, "/muzikant/"), "/p/")
		x.PageMember = m.ID
	}
	return ""
}

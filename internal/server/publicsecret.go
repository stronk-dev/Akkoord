package server

import (
	"context"
	"crypto/rand"
	"errors"
	"html/template"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) secretRoutes(mux *http.ServeMux, lim *rateLimit) {
	band := s.auth(func(w http.ResponseWriter, r *http.Request) { s.manageSecret(w, r, false) })
	person := s.auth(func(w http.ResponseWriter, r *http.Request) { s.manageSecret(w, r, true) })
	mux.Handle("GET /api/band/releases/secret-links/{id}", band)
	mux.Handle("POST /api/band/releases/secret-links/{id}", band)
	mux.Handle("DELETE /api/band/releases/secret-links/{id}/{ref}", band)
	mux.Handle("GET /api/me/releases/secret-links/{id}", person)
	mux.Handle("POST /api/me/releases/secret-links/{id}", person)
	mux.Handle("DELETE /api/me/releases/secret-links/{id}/{ref}", person)
	mux.HandleFunc("GET /geheim/{token}", lim.wrap(s.secretPreview))
	mux.HandleFunc("GET /geheim/{token}/audio/{ticket}", lim.media(s.secretAudio))
}

func (s *server) adminSecretCaps(w http.ResponseWriter, r *http.Request) {
	var req struct {
		store.SecretCaps
		Base store.SecretCaps `json:"base"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.SetSecretCaps(r.Context(), s.actor(r), req.Base, req.SecretCaps)
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "stale")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// A private preview has its own audience. Check the original owner and
// source on every request, independently of release time and public rights.
func (s *server) previewSource(ctx context.Context, x store.Release, creator int64) (releaseCtx, string, bool) {
	c := releaseCtx{x: x}
	if x.State != "live" || x.ModHidden || creator == 0 || s.mayReach(ctx, creator, 0, "link") != nil {
		return c, "", false
	}
	if x.Account != 0 {
		if creator != x.Account || !s.st.CardChannelVisible(ctx, 0, x.Account) {
			return c, "", false
		}
		card, err := s.st.Card(ctx, x.Account)
		if err != nil {
			return c, "", false
		}
		if x.MediaID != 0 {
			s.loadReleaseVideo(ctx, &c)
			return c, card.Name, c.recOK && c.rec.Size > 0 && !s.cardQuote(ctx, x.Account, x.Title)
		}
		take, err := s.st.CardRecording(ctx, x.CardRecording)
		if err != nil || take.Account != x.Account || !take.Shareable() || s.cardQuote(ctx, x.Account, x.Title) {
			return c, "", false
		}
		c.take = take
		return c, card.Name, true
	}
	tiers, err := s.st.AccountTiers(ctx, creator)
	if err != nil || !tierMay(tiers[x.Band], ruleBeheer) || s.st.ModHidden(ctx, "band", x.Band) {
		return c, "", false
	}
	band, err := s.st.Band(ctx, x.Band)
	if err != nil {
		return c, "", false
	}
	if x.MediaID != 0 {
		s.loadReleaseVideo(ctx, &c)
		return c, band.Name, c.recOK && c.rec.Size > 0 && s.st.MemberAccount(ctx, x.CreatedBy) == creator && !s.quotesAnySong(ctx, x.Band, x.Title)
	}
	rec, err := s.st.Recording(ctx, x.Band, x.Recording)
	if err != nil || !rec.ReleaseSource() || rec.OtherArtists() || s.quotesAnySong(ctx, x.Band, x.Title) {
		return c, "", false
	}
	c.rec = rec
	return c, band.Name, true
}

func (s *server) manageSecret(w http.ResponseWriter, r *http.Request, person bool) {
	ctx, acct := r.Context(), member(r).Account
	own := s.ownRelease
	if person {
		own = s.ownCardRelease
	}
	x, ok := own(w, r)
	if !ok {
		return
	}
	if !person && x.MediaID != 0 && x.CreatedBy != member(r).ID {
		writeErr(w, 404, "not found")
		return
	}
	if r.Method == http.MethodDelete {
		id, err := strconv.ParseInt(r.PathValue("ref"), 10, 64)
		if err != nil {
			writeErr(w, 404, "not found")
			return
		}
		if err := s.st.RevokeReleaseSecret(ctx, x.ID, id); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method == http.MethodGet {
		items, err := s.st.ReleaseSecrets(ctx, x.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		var reason string
		if err := s.mayReach(ctx, acct, 0, "link"); err != nil {
			reason = reachMessage(err)
		} else if _, _, available := s.previewSource(ctx, x, acct); !available {
			reason = "Deze release is niet beschikbaar om te delen."
		}
		writeJSON(w, 200, map[string]any{"links": items, "caps": s.st.SecretCaps(ctx), "reason": reason})
		return
	}
	if !s.allowReach(w, r, 0, "link") {
		return
	}
	if _, _, available := s.previewSource(ctx, x, acct); !available {
		writeErr(w, 404, "not found")
		return
	}
	var req struct{ Days, Plays *int }
	if !readJSON(w, r, &req) {
		return
	}
	var d, p int
	if req.Days != nil {
		d = *req.Days
	}
	if req.Plays != nil {
		p = *req.Plays
	}
	if req.Days != nil && d < 1 || req.Plays != nil && p < 1 {
		storeErr(w, store.ErrBadChoice)
		return
	}
	link, token, err := s.st.CreateReleaseSecret(ctx, x.ID, acct, d, p)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"link": link, "path": "/geheim/" + token})
}

func (s *server) secretSource(ctx context.Context, link store.ReleaseSecret) (releaseCtx, string, bool) {
	x, err := s.st.ReleaseByID(ctx, link.Release)
	if err != nil {
		return releaseCtx{}, "", false
	}
	return s.previewSource(ctx, x, link.CreatedBy)
}

func secretHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	h.Set("Cache-Control", "private, no-store")
	h.Set("X-Robots-Tag", "noindex, nofollow, noarchive")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
}

func (s *server) secretPreview(w http.ResponseWriter, r *http.Request) {
	secretHeaders(w)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	ctx, token := r.Context(), r.PathValue("token")
	var view struct {
		Title, Owner, Audio, Report, Until, Video string
		IsVideo                                   bool
	}
	link, err := s.st.ReleaseSecret(ctx, token)
	if err == nil && link.Left > 0 {
		if c, owner, ok := s.secretSource(ctx, link); ok {
			view.Title, view.Owner = c.x.Title, owner
			// A preview authorizes the audio derivative alone. Offer picture only
			// through the independent, currently public player and its token checks.
			if c.video.ID != 0 {
				var public pubReleaseView
				s.publicReleaseVideo(r, c, &public)
				view.IsVideo, view.Video = true, public.Video
			}
			view.Audio = "/geheim/" + token + "/audio/" + rand.Text()
			view.Report = "/melden?u=/geheim/melding/" + link.ReportRef
			view.Until = time.Unix(link.Expires, 0).Format("02-01-2006 15:04 MST")
		}
	}
	if view.Audio == "" {
		w.WriteHeader(http.StatusGone)
	}
	secretPage.Execute(w, view)
}

func (s *server) secretAudio(w http.ResponseWriter, r *http.Request) {
	secretHeaders(w)
	ctx, ticket := r.Context(), r.PathValue("ticket")
	link, err := s.st.ReleaseSecret(ctx, r.PathValue("token"))
	if err != nil || len(ticket) != 26 || r.URL.RawQuery != "" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		http.Error(w, "Deze luisterlink is niet meer beschikbaar.", http.StatusNotFound)
		return
	}
	c, _, ok := s.secretSource(ctx, link)
	if !ok {
		http.Error(w, "Deze luisterlink is niet meer beschikbaar.", http.StatusNotFound)
		return
	}
	// A mismatched If-Range would turn a two-byte probe into a full response.
	// Preview URLs are never cached and have no conditional playback.
	r.Header.Del("If-Range")
	rg := r.Header.Get("Range")
	if r.Method == http.MethodGet && rg != "bytes=0-1" {
		// Safari probes the first two bytes before its actual range request.
		offset, _, single := strings.Cut(strings.TrimPrefix(rg, "bytes="), "-")
		start, err := strconv.ParseInt(offset, 10, 64)
		seek := single && strings.HasPrefix(rg, "bytes=") && !strings.Contains(rg, ",") && err == nil && start > 0
		if err := s.st.StartSecretStream(ctx, link.ID, ticket, int64(max(c.take.Duration, c.rec.Duration)), seek); err != nil {
			http.Error(w, "Deze luisterlink is niet meer beschikbaar.", http.StatusNotFound)
			return
		}
	} else if link.Left <= 0 {
		http.Error(w, "Deze luisterlink is niet meer beschikbaar.", http.StatusNotFound)
		return
	}
	if c.video.ID != 0 {
		s.serveReleaseSound(w, r, c, false)
		return
	}
	if c.x.Account != 0 {
		s.serveCardRec(w, r, personalSample{CardRecording: c.take}, false)
		return
	}
	s.serveTakeFile(w, r, c.rec)
}

func (s *server) secretNotice(ctx context.Context, ref string) (noticeTarget, bool) {
	link, err := s.st.SecretReport(ctx, ref)
	if err != nil {
		return noticeTarget{}, false
	}
	c, name, ok := s.secretSource(ctx, link)
	if !ok {
		return noticeTarget{}, false
	}
	label := "Geheime link voor " + c.x.Title + " · " + name
	return noticeTarget{Kind: "secret_link", ID: link.ID, WS: c.x.Band, Account: link.CreatedBy, Label: label, Band: name, Path: "/geheim/melding/" + ref,
		Snapshot: []store.SnapItem{{ID: link.ID, Who: name, Text: label, Reported: true}}}, true
}

var secretPage = template.Must(template.New("private-listen").Parse(`<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Privé luisteren · Akkoord</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#f7f3eb;color:#232229;font:1rem/1.5 system-ui,sans-serif}
main{width:min(42rem,100%);padding:clamp(1.25rem,5vw,3rem);overflow-wrap:anywhere}
header{display:flex;align-items:center;gap:.6rem;font-weight:700}
svg{color:#954627}h1{font-size:clamp(2rem,7vw,3.8rem);line-height:1.04;letter-spacing:-.04em;margin:2.5rem 0 .4rem}
p{margin:.5rem 0}audio{display:block;width:100%;margin:2rem 0 1rem}
footer{margin-top:2rem;border-top:1px solid #cbc4b7;padding-top:.6rem}a{display:inline-block;padding:.65rem 0;color:#87391c}
</style></head><body><main><header><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v3"/></svg>Akkoord · Privé luisteren</header>
{{if .Audio}}<h1>{{.Title}}</h1><p>{{.Owner}}</p>{{if .Video}}<p><a href="{{.Video}}">Openbare video bekijken</a></p>{{end}}{{if .IsVideo}}<p>Alleen geluid</p>{{end}}
<audio controls controlslist="nodownload" preload="none" src="{{.Audio}}" aria-label="Luister naar {{.Title}}"></audio>
<p>Deze link is persoonlijk. Deel hem niet verder.</p><p>Geldig tot {{.Until}} of tot de luisterbeurten op zijn.</p>
<footer><a href="{{.Report}}" rel="nofollow">Melden</a></footer>
{{else}}<h1>Deze link is verlopen of ingetrokken</h1><p>Vraag de afzender om een nieuwe luisterlink.</p>{{end}}</main></body></html>`))

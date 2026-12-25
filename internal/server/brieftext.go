package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// The song text of a ticked personal brief never reaches a link preview
// (W91; AGENTS.md rule 1, DESIGN §6). A chat app's server fetches a link to
// build its preview card the moment it is sent (Telegram, Slack, Discord,
// Messenger, X, LinkedIn, Teams, Mastodon; iMessage, WhatsApp and Signal
// fetch on the sender's phone) and keeps what it got. So a GET of
// /optreden/{token} with *Met echte tekst* serves the page with scat and
// one button, *Songtekst tonen*, a plain form POST to
//
//	POST /optreden/{token}/tekst
//
// No preview fetcher submits a form. The POST sets a cookie for that link's
// path alone (HttpOnly, SameSite=Lax, an HMAC of the token under the
// server's request secret) and redirects to the page, which then shows the
// band's sheet on that device until the link ends. On top of that gate,
// whatever the cookie: a known preview or crawler User-Agent, an empty one,
// a HEAD request and a browser's prefetch or preview fetch (Purpose,
// Sec-Purpose, X-Purpose, X-Moz) get the page with scat, and such an agent's
// POST sets nothing. The page has no script (its CSP stays default-src
// 'none'), so this works without one.

const briefTextCookie = "ak_tekst"

// previewAgent: link-preview fetchers and crawlers beyond notListener's
// generic bot words. Specific names only: an in-app browser a person reads
// in (Telegram's, Facebook's, LINE's) must not match.
var previewAgent = regexp.MustCompile(`(?i)^whatsapp/|^viber/|telegrambot|slackbot|slack-imgproxy|discordbot|facebookexternalhit|facebot|meta-externalagent|twitterbot|linkedinbot|skypeuripreview|microsoftpreview|bingpreview|snap url preview|googlebot|googleother|google-|feedfetcher|applebot|redditbot|pinterestbot|mastodon|pleroma|misskey|akkoma|http\.rb|iframely|embedly|vkshare|outbrain|qwantify|ia_archiver|kakaotalk-scrap|bitlybot|nuzzel|yandexbot|baiduspider|duckduckbot|petalbot|bytespider`)

// previewFetch reports a request that is not a person reading the page:
// a preview or crawler agent, a HEAD, or a prefetch or preview fetch.
func previewFetch(r *http.Request) bool {
	if r.Method == http.MethodHead {
		return true
	}
	for _, h := range []string{"Purpose", "Sec-Purpose", "X-Purpose", "X-Moz"} {
		if r.Header.Get(h) != "" {
			return true
		}
	}
	ua := strings.TrimSpace(r.UserAgent())
	return ua == "" || notListener.MatchString(ua) || previewAgent.MatchString(ua)
}

// briefTextMark: the cookie value that opens the text of link tok only.
func (s *server) briefTextMark(tok string) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	m.Write([]byte("brief-text\x00" + tok))
	return hex.EncodeToString(m.Sum(nil)[:16])
}

// briefTextOpen: this request may receive the real text of link tok.
func (s *server) briefTextOpen(r *http.Request, tok string) bool {
	if previewFetch(r) {
		return false
	}
	c, err := r.Cookie(briefTextCookie)
	return err == nil && hmac.Equal([]byte(c.Value), []byte(s.briefTextMark(tok)))
}

// publicBriefText: *Songtekst tonen* on a ticked personal brief.
func (s *server) publicBriefText(w http.ResponseWriter, r *http.Request) {
	_, _, b, ok := s.briefByToken(w, r)
	if !ok {
		return
	}
	tok := r.PathValue("token")
	path := "/optreden/" + url.PathEscape(tok)
	if b.Personal() && b.Lyrics && !previewFetch(r) {
		http.SetCookie(w, &http.Cookie{Name: briefTextCookie, Value: s.briefTextMark(tok), Path: path,
			MaxAge: 60 * 86400, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode})
	}
	http.Redirect(w, r, path+"#s1", http.StatusSeeOther)
}

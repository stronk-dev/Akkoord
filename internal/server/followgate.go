package server

// The follow form's gate (M50, Anubis-style): the public pages stay without
// script, so a POST of the follow form first answers a short page that
// solves a proof of work bound to that submission (the band and the
// address) and posts it again. That page is the only public page with a
// script: our own (followgate.js, pow.ts's search), allowed by its hash
// alone. Without JavaScript the page offers Versturen: the request then
// goes through the small public mail budget, after the challenge's minimum
// age. A solved challenge or a Versturen is accepted once.

import (
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"html/template"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// followgate.js has no comments: html/template drops comments inside a
// script, which would change its hash.
//
//go:embed followgate.js
var followGateJS string

// followMinAge: how long a gate challenge must wait before it counts (the
// short delay of the no-script path, and of a fast solver).
var followMinAge = 4 * time.Second

var followGateCSP = "default-src 'none'; script-src 'sha256-" + func() string {
	h := sha256.Sum256([]byte(followGateJS))
	return base64.StdEncoding.EncodeToString(h[:])
}() + "'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

var followGateTmpl = template.Must(template.New("gate").Parse(`<!DOCTYPE html><html lang="{{.Lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{{.Title}} · Akkoord</title>
<link rel="icon" href="/brand/favicon.svg"><style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#fff7ec;color:#2a1d16;display:grid;place-items:center;min-height:100vh}
main{max-width:420px;margin:24px;padding:24px;background:#fff;border:1px solid #e6d8c6;border-radius:18px}
h1{font-size:22px;margin:0 0 8px}p{margin:8px 0}.small{font-size:14px;color:#6b5a4c}
button{font:inherit;font-weight:600;min-height:48px;padding:0 20px;border-radius:12px;border:1px solid #b4452b;background:#b4452b;color:#fff;cursor:pointer;margin:6px 6px 0 0}
a{color:#b4452b}.work{display:flex;gap:10px;align-items:center}.work[hidden]{display:none}.dot{flex:none;width:12px;height:12px;border-radius:50%;background:#b4452b;animation:p 1s infinite alternate}
@keyframes p{to{opacity:.25}}@media(prefers-reduced-motion:reduce){.dot{animation:none}}
@media(prefers-color-scheme:dark){body{background:#15100c;color:#f3e7d9}main{background:#221a14;border-color:#3a2e25}.small{color:#bba996}a{color:#ff9a7a}}
</style></head><body><main id="gatePage"><h1>{{.Title}}</h1>{{if .Wait}}<p id="gateWait">{{.WaitLine}}</p>{{end}}
<p class="work" id="gateWork" hidden><span class="dot" aria-hidden="true"></span><span>{{.Line}}</span></p>
<form id="gateForm" method="post" action="{{.Action}}" data-challenge="{{.Challenge}}" data-bits="{{.Bits}}" data-wait="{{.WaitMS}}">
<input type="hidden" name="address" value="{{.Address}}"><input type="hidden" name="lang" value="{{.FormLang}}"><input type="hidden" name="challenge" value="{{.Challenge}}"><input type="hidden" name="nonce" value="">
<noscript><p>{{.NoScript}}</p><button name="slow" value="1" id="gateSlow">{{.Send}}</button></noscript></form>
<p class="small"><a href="{{.Back}}">{{.BackText}}</a></p></main><script>` + followGateJS + `</script></body></html>`))

// followBind: what a gate challenge is bound to (one band or one
// musician's card, one address).
func followBind(o followOwner, address string) string {
	kind := "volgen:"
	if o.Card {
		kind = "volgm:"
	}
	h := sha256.Sum256([]byte(kind + strconv.FormatInt(o.ID, 10) + ":" + strings.ToLower(address)))
	return hex.EncodeToString(h[:16])
}

// followProof: the follow POST's proof. Returns the mail kind of the
// confirmation ("follow_confirm" for solved work, "follow_slow" for the
// no-script path), or answers the gate page itself and returns "".
func (s *server) followProof(w http.ResponseWriter, r *http.Request, o followOwner, address, back string) string {
	ch, nonce, bind := r.PostForm.Get("challenge"), r.PostForm.Get("nonce"), followBind(o, address)
	now := s.now().Unix()
	wait := false
	switch {
	case ch != "" && nonce != "":
		err := s.checkWorkFor(ch, nonce, bind, followMinAge)
		if err == nil && s.followGuard.once(ch, now) {
			return "follow_confirm"
		}
		wait = err == errTooFast
	case ch != "" && r.PostForm.Get("slow") == "1":
		_, err := s.checkChallenge(ch, bind, followMinAge)
		if err == nil && s.followGuard.once(ch, now) {
			return "follow_slow"
		}
		if err == errTooFast { // keep the challenge: the next tap is old enough
			s.followGate(w, r, o, address, back, ch, true)
			return ""
		}
	}
	s.followGate(w, r, o, address, back, "", wait)
	return ""
}

// followGate answers the gate page with a new challenge (or ch again).
func (s *server) followGate(w http.ResponseWriter, r *http.Request, o followOwner, address, back, ch string, wait bool) {
	n := s.st.PowBits(r.Context())
	if ch == "" {
		ch = s.challengeFor(n, followBind(o, address))
	} else if parts := strings.Split(ch, "."); len(parts) == 5 {
		n, _ = strconv.Atoi(parts[2])
	}
	l := formLanguage(r) // the page the form was on
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Security-Policy", followGateCSP)
	followGateTmpl.Execute(w, map[string]any{
		"Lang": noticeCodes[l], "Title": l.line("follow.gateTitle"), "Line": l.line("follow.gateLine"),
		"NoScript": l.line("follow.gateNoScript"), "Send": l.line("follow.gateSend"), "Wait": wait, "WaitLine": l.line("follow.gateWait"),
		"Action": r.URL.RequestURI(), "Challenge": ch, "Bits": n, "WaitMS": followMinAge.Milliseconds() + 1000,
		"Address": address, "FormLang": r.PostForm.Get("lang"), "Back": back + "#volgen", "BackText": l.line("follow.gateBack"),
	})
}

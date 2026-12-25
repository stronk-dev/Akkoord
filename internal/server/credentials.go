package server

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/webauthn"
)

// Signing in without a device or phrase (DESIGN §6.3): passkeys and a
// username with a password, both set while signed in (Ik → Instellingen → Account), plus
// re-auth for credential changes and security notices on every device.
//
//	GET    /api/auth/methods                       public: {passkeys} (passkeys need -public-url)
//	POST   /api/login            {username, password}   public, per-IP and per-username backoff
//	POST   /api/passkey/options                         public: a sign-in challenge (discoverable)
//	POST   /api/passkey/login    {id, clientDataJSON, authenticatorData, signature, userHandle}
//	POST   /api/account/reauth   {password | phrase}    this session may change credentials for 10 min
//	POST   /api/account/reauth/options                  a re-auth challenge for my passkeys
//	POST   /api/account/reauth/passkey {assertion}
//	POST   /api/passkeys/options                        registration options (fresh)
//	POST   /api/passkeys         {name, id, clientDataJSON, attestationObject} (fresh)
//	DELETE /api/passkeys/{id}                           (fresh)
//	PUT    /api/account/password {username, password}   set or change (fresh)
//	DELETE /api/account/password                        (fresh)
//	GET    /api/account/alerts                          security notices for me
//	POST   /api/account/alerts/seen {ids}
//
// Passwords and phrases only ever travel in JSON bodies (never URLs) and are
// never logged.

// WithPublicURL is the address people use (https://akkoord.example). The
// passkey relying party (RP ID = its host, the origin as given) comes from
// it; without it, passkeys are off.
func WithPublicURL(u string) Option {
	return func(s *server) {
		p, err := url.Parse(strings.TrimRight(strings.TrimSpace(u), "/"))
		if u == "" || err != nil || p.Hostname() == "" || (p.Scheme != "https" && p.Scheme != "http") {
			return
		}
		s.rp = &webauthn.RP{ID: p.Hostname(), Origin: p.Scheme + "://" + p.Host}
	}
}

func (s *server) credentialRoutes(mux *http.ServeMux, limits *attempts) {
	starts := &attempts{proxy: limits.proxy}
	mux.HandleFunc("GET /api/auth/methods", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]bool{"passkeys": s.rp != nil, "mail_recovery": s.mail.use(r.Context(), "recovery")})
	})
	mux.HandleFunc("POST /api/login", limits.limit(s.passwordLogin))
	mux.HandleFunc("POST /api/passkey/options", starts.every(s.passkeyLoginOptions))
	mux.HandleFunc("POST /api/passkey/login", limits.limit(s.passkeyLogin))
	mux.Handle("POST /api/account/reauth", s.auth(limits.limit(s.reauth)))
	mux.Handle("POST /api/account/reauth/options", s.auth(s.reauthOptions))
	mux.Handle("POST /api/account/reauth/passkey", s.auth(limits.limit(s.reauthPasskey)))
	mux.Handle("POST /api/passkeys/options", s.auth(s.passkeyOptions))
	mux.Handle("POST /api/passkeys", s.auth(s.addPasskey))
	mux.Handle("DELETE /api/passkeys/{id}", s.auth(s.removePasskey))
	mux.Handle("PUT /api/account/password", s.auth(s.setPassword))
	mux.Handle("DELETE /api/account/password", s.auth(s.removePassword))
	mux.Handle("GET /api/account/alerts", s.auth(s.alerts))
	mux.Handle("POST /api/account/alerts/seen", s.auth(s.seenAlerts))
}

// ---------- backoff: failed password sign-ins ----------

// backoff slows down guessing per key (an IP, a username): after free
// failures each further one doubles the wait, from 1 s up to 15 minutes. A
// success clears the key. In memory, like attempts: one process.
type backoff struct {
	mu sync.Mutex
	m  map[string]*boEntry
}

type boEntry struct {
	fails int
	until time.Time
	last  time.Time
}

const backoffMax = 15 * time.Minute

// wait: how long key must still wait (0: go ahead).
func (b *backoff) wait(key string) time.Duration {
	b.mu.Lock()
	defer b.mu.Unlock()
	if e := b.m[key]; e != nil {
		if d := time.Until(e.until); d > 0 {
			return d
		}
	}
	return 0
}

func (b *backoff) fail(key string, free int) { b.failCap(key, free, backoffMax) }

// failCap is fail with its own longest wait.
func (b *backoff) failCap(key string, free int, most time.Duration) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.m == nil {
		b.m = map[string]*boEntry{}
	}
	now := time.Now()
	if len(b.m) > 20000 { // forget keys quiet for an hour
		for k, e := range b.m {
			if now.Sub(e.last) > time.Hour {
				delete(b.m, k)
			}
		}
	}
	e := b.m[key]
	if e == nil || now.Sub(e.last) > 24*time.Hour {
		e = &boEntry{}
		b.m[key] = e
	}
	e.fails++
	e.last = now
	if over := e.fails - free + 1; over > 0 { // the free-th failure starts the wait
		d := time.Second << min(over-1, 20)
		e.until = now.Add(min(d, most))
	}
}

func (b *backoff) ok(key string) {
	b.mu.Lock()
	delete(b.m, key)
	b.mu.Unlock()
}

const (
	freePerIP   = 10 // failures before an IP waits
	freePerUser = 5  // failures for one username from one IP before that pair waits (password spraying hits many names: the IP key catches it)
	// The username across every address: a guesser spread over many
	// addresses still slows down, but a stranger can hold the owner back
	// for at most accountBackoffMax at a time.
	freePerAccount    = 20
	accountBackoffMax = time.Minute
)

// pwKeys are the backoff keys of a password attempt: the client, the
// username from that client, and the username from anywhere.
type pwKeys struct{ ip, pair, acct string }

func (s *server) pwKeysFor(r *http.Request, username string) pwKeys {
	ip := s.limits.client(r).String()
	u := store.UsernameKey(username)
	return pwKeys{ip: "ip:" + ip, pair: "user:" + u + "\x00" + ip, acct: "acct:" + u}
}

// pwWait: how long this attempt must wait (0: go ahead).
func (s *server) pwWait(k pwKeys) time.Duration {
	return max(s.pwFails.wait(k.ip), s.pwFails.wait(k.pair), s.pwFails.wait(k.acct))
}

func (s *server) pwFail(k pwKeys) {
	s.pwFails.fail(k.ip, freePerIP)
	if k.acct != "acct:" {
		s.pwFails.fail(k.pair, freePerUser)
		s.pwFails.failCap(k.acct, freePerAccount, accountBackoffMax)
	}
}

func (s *server) pwOK(k pwKeys) {
	s.pwFails.ok(k.ip)
	s.pwFails.ok(k.pair)
	s.pwFails.ok(k.acct)
}

func tooMany(w http.ResponseWriter, d time.Duration) {
	w.Header().Set("Retry-After", strconv.Itoa(int(d.Seconds())+1))
	writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "try again later", "wait": int(d.Seconds()) + 1})
}

// ---------- password sign-in ----------

func (s *server) passwordLogin(w http.ResponseWriter, r *http.Request) {
	var req struct{ Username, Password string }
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !readJSON(w, r, &req) {
		return
	}
	keys := s.pwKeysFor(r, req.Username)
	if d := s.pwWait(keys); d > 0 {
		tooMany(w, d)
		return
	}
	acct, err := s.st.PasswordAccount(r.Context(), req.Username, req.Password)
	if errors.Is(err, store.ErrNotFound) {
		s.pwFail(keys)
		writeErr(w, http.StatusUnauthorized, "wrong username or password")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.pwOK(keys)
	s.signInAccount(w, r, acct)
}

// signInAccount opens a fresh session for acct on this device (replacing
// whatever cookie it had: no session fixation).
func (s *server) signInAccount(w http.ResponseWriter, r *http.Request, acct int64) {
	old := ""
	if c, err := r.Cookie(sessionCookie); err == nil {
		old = c.Value
	}
	tok, err := s.st.SignIn(r.Context(), acct, old)
	if errors.Is(err, store.ErrNoMember) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "this account is in no band", "no_band": true})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.signedIn(w, r, tok)
}

// ---------- passkeys ----------

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func (s *server) passkeysOn(w http.ResponseWriter) bool {
	if s.rp == nil {
		writeErr(w, http.StatusNotFound, "passkeys are not configured (-public-url)")
		return false
	}
	return true
}

func challengeErr(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrBusy) {
		w.Header().Set("Retry-After", "60")
		writeErr(w, http.StatusTooManyRequests, "try again later")
		return
	}
	serverErr(w, err)
}

func (s *server) passkeyLoginOptions(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) {
		return
	}
	ch, err := s.st.NewChallenge(r.Context(), "login", 0, "")
	if err != nil {
		challengeErr(w, err)
		return
	}
	// No allowCredentials: the authenticator offers its discoverable
	// credentials for this site (and the browser's autofill can show them).
	writeJSON(w, 200, map[string]any{"challenge": b64(ch), "rpId": s.rp.ID, "userVerification": "preferred", "timeout": store.ChallengeTTL * 1000})
}

type assertionReq struct {
	ID                string `json:"id"`
	ClientDataJSON    string `json:"clientDataJSON"`
	AuthenticatorData string `json:"authenticatorData"`
	Signature         string `json:"signature"`
	UserHandle        string `json:"userHandle"`
}

// challengeOf reads the challenge a clientDataJSON answers (to find and
// consume it; webauthn.Login checks it again against what was consumed).
func challengeOf(cd []byte) []byte {
	var c struct{ Challenge string }
	if json.Unmarshal(cd, &c) != nil {
		return nil
	}
	b, _ := webauthn.B64(c.Challenge)
	return b
}

// verifyAssertion checks an assertion of kind (login | reauth) and returns
// the passkey it was made with. For reauth, acct and token bind it.
func (s *server) verifyAssertion(r *http.Request, req assertionReq, kind string, acct int64, token string) (store.StoredPasskey, error) {
	id, e1 := webauthn.B64(req.ID)
	cd, e2 := webauthn.B64(req.ClientDataJSON)
	ad, e3 := webauthn.B64(req.AuthenticatorData)
	sig, e4 := webauthn.B64(req.Signature)
	if errors.Join(e1, e2, e3, e4) != nil || len(id) == 0 {
		return store.StoredPasskey{}, webauthn.ErrData
	}
	ch := challengeOf(cd)
	if err := s.st.TakeChallenge(r.Context(), ch, kind, acct, token); err != nil {
		return store.StoredPasskey{}, webauthn.ErrChallenge // single use: a replay finds nothing
	}
	p, err := s.st.PasskeyByCred(r.Context(), id)
	if err != nil {
		return p, err
	}
	if req.UserHandle != "" {
		uh, err := webauthn.B64(req.UserHandle)
		if err != nil || string(uh) != string(p.UserHandle) {
			return p, webauthn.ErrData
		}
	}
	count, _, err := s.rp.Login(webauthn.Assertion{ClientDataJSON: cd, AuthenticatorData: ad, Signature: sig},
		webauthn.Credential{ID: p.CredID, PublicKey: p.PublicKey, Alg: p.Alg, SignCount: p.SignCount}, ch)
	if err != nil {
		return p, err
	}
	if err := s.st.UsePasskey(r.Context(), p, count); err != nil {
		return p, webauthn.ErrCounter // a parallel use of the same assertion won
	}
	return p, nil
}

func (s *server) passkeyLogin(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) {
		return
	}
	var req assertionReq
	if !readJSON(w, r, &req) {
		return
	}
	p, err := s.verifyAssertion(r, req, "login", 0, "")
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "passkey not accepted")
		return
	}
	s.signInAccount(w, r, p.Account)
}

// fresh refuses credential changes from a session that has not proved a
// credential lately (403 {reauth: true}: the client asks, then retries).
func (s *server) fresh(w http.ResponseWriter, r *http.Request) bool {
	if s.st.Fresh(r.Context(), member(r).Account, sessionToken(r)) {
		return true
	}
	writeJSON(w, http.StatusForbidden, map[string]any{"error": "confirm it is you first", "reauth": true})
	return false
}

func (s *server) passkeyOptions(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) || s.recovering(w, r) || !s.fresh(w, r) {
		return
	}
	m := member(r)
	handle, err := s.st.WebAuthnHandle(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	ch, err := s.st.NewChallenge(r.Context(), "register", m.Account, sessionToken(r))
	if err != nil {
		challengeErr(w, err)
		return
	}
	ids, err := s.st.PasskeyCredIDs(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	exclude := []map[string]string{}
	for _, id := range ids {
		exclude = append(exclude, map[string]string{"type": "public-key", "id": b64(id)})
	}
	params := []map[string]any{}
	for _, a := range webauthn.Algs {
		params = append(params, map[string]any{"type": "public-key", "alg": a})
	}
	// The name shown in the authenticator's account picker: the person's
	// name in this band (the user handle is random, never the account id).
	writeJSON(w, 200, map[string]any{
		"challenge": b64(ch), "rp": map[string]string{"id": s.rp.ID, "name": "Akkoord"},
		"user":             map[string]string{"id": b64(handle), "name": m.DisplayName, "displayName": m.DisplayName},
		"pubKeyCredParams": params, "excludeCredentials": exclude, "attestation": "none", "timeout": store.ChallengeTTL * 1000,
		"authenticatorSelection": map[string]any{"residentKey": "required", "requireResidentKey": true, "userVerification": "preferred"},
	})
}

func (s *server) addPasskey(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) || s.recovering(w, r) || !s.fresh(w, r) {
		return
	}
	var req struct {
		Name              string `json:"name"`
		ClientDataJSON    string `json:"clientDataJSON"`
		AttestationObject string `json:"attestationObject"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	cd, e1 := webauthn.B64(req.ClientDataJSON)
	att, e2 := webauthn.B64(req.AttestationObject)
	if errors.Join(e1, e2) != nil {
		writeErr(w, 400, "bad passkey response")
		return
	}
	ch := challengeOf(cd)
	if err := s.st.TakeChallenge(r.Context(), ch, "register", m.Account, sessionToken(r)); err != nil {
		writeErr(w, 400, "the request expired: try again")
		return
	}
	cred, err := s.rp.Register(cd, att, ch)
	if err != nil {
		writeErr(w, 400, "passkey not accepted")
		return
	}
	handle, err := s.st.WebAuthnHandle(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	name := cleanName(req.Name, 60)
	if name == "" {
		name = deviceLabel(r.UserAgent())
	}
	if _, err := s.st.AddPasskey(r.Context(), m.Account, store.StoredPasskey{CredID: cred.ID, PublicKey: cred.PublicKey, UserHandle: handle,
		Alg: cred.Alg, SignCount: cred.SignCount, Name: name}, cred.BackupOK); err != nil {
		if errors.Is(err, store.ErrDuplicate) {
			writeErr(w, http.StatusConflict, "this passkey is already registered")
			return
		}
		linkError(w, err)
		return
	}
	s.securityNotice(r, "passkey_added", name)
	s.account(w, r)
}

func (s *server) removePasskey(w http.ResponseWriter, r *http.Request) {
	if !s.fresh(w, r) {
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	name, err := s.st.RemovePasskey(r.Context(), member(r).Account, id)
	if err != nil {
		linkError(w, err)
		return
	}
	s.securityNotice(r, "passkey_removed", name)
	s.account(w, r)
}

// ---------- password ----------

func (s *server) setPassword(w http.ResponseWriter, r *http.Request) {
	if s.recovering(w, r) || !s.fresh(w, r) {
		return
	}
	var req struct{ Username, Password string }
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !readJSON(w, r, &req) {
		return
	}
	acct := member(r).Account
	had, _ := s.st.Account(r.Context(), acct, sessionToken(r))
	switch err := s.st.SetPassword(r.Context(), acct, req.Username, req.Password); {
	case errors.Is(err, store.ErrUsernameTaken):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "username taken", "taken": true})
		return
	case errors.Is(err, store.ErrUsername):
		writeJSON(w, 400, map[string]any{"error": "invalid username", "username": true})
		return
	case errors.Is(err, store.ErrPassword):
		writeJSON(w, 400, map[string]any{"error": "invalid password", "password": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	kind := "password_set"
	if had.Password != 0 {
		kind = "password_changed"
	}
	s.securityNotice(r, kind, strings.TrimSpace(req.Username))
	s.account(w, r)
}

func (s *server) removePassword(w http.ResponseWriter, r *http.Request) {
	if !s.fresh(w, r) {
		return
	}
	if err := s.st.RemovePassword(r.Context(), member(r).Account); err != nil {
		linkError(w, err)
		return
	}
	s.securityNotice(r, "password_removed", "")
	s.account(w, r)
}

// ---------- re-auth ----------

func (s *server) reauth(w http.ResponseWriter, r *http.Request) {
	var req struct{ Password, Phrase string }
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !readJSON(w, r, &req) {
		return
	}
	acct := member(r).Account
	key := "reauth:" + strconv.FormatInt(acct, 10)
	if d := s.pwFails.wait(key); d > 0 {
		tooMany(w, d)
		return
	}
	ok := req.Password != "" && s.st.CheckAccountPassword(r.Context(), acct, req.Password) ||
		req.Phrase != "" && s.st.CheckAccountPhrase(r.Context(), acct, req.Phrase)
	if !ok {
		s.pwFails.fail(key, freePerUser)
		// 403, not 401: the session itself is fine (a 401 signs the page out).
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "not accepted", "wrong": true})
		return
	}
	s.pwFails.ok(key)
	if err := s.st.MarkFresh(r.Context(), acct, sessionToken(r)); err != nil {
		serverErr(w, err)
		return
	}
	s.account(w, r)
}

func (s *server) reauthOptions(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) {
		return
	}
	acct := member(r).Account
	ids, err := s.st.PasskeyCredIDs(r.Context(), acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	if len(ids) == 0 {
		writeErr(w, http.StatusNotFound, "no passkeys")
		return
	}
	ch, err := s.st.NewChallenge(r.Context(), "reauth", acct, sessionToken(r))
	if err != nil {
		challengeErr(w, err)
		return
	}
	allow := []map[string]string{}
	for _, id := range ids {
		allow = append(allow, map[string]string{"type": "public-key", "id": b64(id)})
	}
	writeJSON(w, 200, map[string]any{"challenge": b64(ch), "rpId": s.rp.ID, "allowCredentials": allow, "userVerification": "preferred", "timeout": store.ChallengeTTL * 1000})
}

func (s *server) reauthPasskey(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) {
		return
	}
	var req assertionReq
	if !readJSON(w, r, &req) {
		return
	}
	acct := member(r).Account
	p, err := s.verifyAssertion(r, req, "reauth", acct, sessionToken(r))
	if err != nil || p.Account != acct {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "passkey not accepted", "wrong": true})
		return
	}
	if err := s.st.MarkFresh(r.Context(), acct, sessionToken(r)); err != nil {
		serverErr(w, err)
		return
	}
	s.account(w, r)
}

// ---------- security notices ----------

// securityNotice records a credential change for every device of the
// person and pings them live ("Er is een passkey toegevoegd…").
func (s *server) securityNotice(r *http.Request, kind, detail string) {
	acct := member(r).Account
	s.st.AddAlert(r.Context(), nil, acct, kind, detail, 0, s.st.SessionRef(r.Context(), sessionToken(r)))
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"})
	s.mail.security(acct, kind, "") // by mail too, when the person has a confirmed address (mail.go)
}

func (s *server) alerts(w http.ResponseWriter, r *http.Request) {
	s.settleReclaims(r)
	v, err := s.st.Alerts(r.Context(), member(r).Account, sessionToken(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) seenAlerts(w http.ResponseWriter, r *http.Request) {
	var req struct{ IDs []int64 }
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.SeenAlerts(r.Context(), member(r).Account, req.IDs); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(204)
}

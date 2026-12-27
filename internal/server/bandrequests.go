package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/bits"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// "Band aanvragen" (DESIGN §6.4): the public form for someone who wants to
// start a band and knows nobody here. No open sign-up: an admin decides.
// Anti-bot without external services, all on this one form:
//
//   - a honeypot field ("website"): filled in, the answer looks like
//     success but nothing is stored;
//   - a minimum time between fetching the form and sending it (4 s);
//   - proof of work, like Anubis: the browser finds a nonce so that
//     SHA-256(challenge ":" nonce) starts with N zero bits (N set in /beheer,
//     default 16), in a worker; the server checks it with one hash. The
//     challenge is signed (HMAC), carries its time and N, lives 2 hours and
//     is accepted once;
//   - rate limits: 3 requests per client (IP, IPv6 /64) per 24 hours, 30 per
//     hour and 200 open in the whole queue (store); status and start codes
//     go through the public limiter;
//   - length caps (name 40, band 60, note 600, contact 120).
//
//	GET  /api/band-requests/form            {open, message, bits, challenge, min_seconds}
//	POST /api/band-requests  {challenge, nonce, name, band, note, contact, website, kind}
//	                                        kind: "band" (default) or "solo" (Solo of duo, E95)
//	                                        201 {code}: the private status code (shown once)
//	POST /api/band-requests/status {code}   {state, name, band, note?, start?, expires}
//	POST /api/band-requests/start  {code}   the start code: the band, its first lid, a session

const (
	powMinAge = 4 * time.Second
	powMaxAge = 2 * time.Hour
	perClient = 3 // requests per client per day
)

type requestGuard struct {
	mu   sync.Mutex
	used map[string]int64       // challenges already accepted (until they expire)
	by   map[netip.Addr][]int64 // accepted requests per client in the last day
}

func (s *server) requestRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /api/band-requests/form", s.requestForm)
	mux.HandleFunc("POST /api/band-requests", s.postBandRequest)
	mux.HandleFunc("POST /api/band-requests/status", limits.limit(s.bandRequestStatus))
	mux.HandleFunc("POST /api/band-requests/start", limits.limit(s.startRequestedBand))
	mux.HandleFunc("POST /api/band-requests/draft", limits.limit(s.startDraftBand))
}

func (s *server) now() time.Time {
	if s.st.Now != nil {
		return s.st.Now()
	}
	return time.Now()
}

func (s *server) sign(payload string) string {
	m := hmac.New(sha256.New, s.st.RequestSecret(contextBG()))
	m.Write([]byte(payload))
	return hex.EncodeToString(m.Sum(nil))
}

// challenge: v1.<unix>.<bits>.<random>.<mac>
func (s *server) challenge(n int) string {
	return s.challengeFor(n, "")
}

// challengeFor: a challenge whose mac also covers bind (one submission).
func (s *server) challengeFor(n int, bind string) string {
	b := make([]byte, 12)
	rand.Read(b)
	p := fmt.Sprintf("v1.%d.%d.%s", s.now().Unix(), n, hex.EncodeToString(b))
	m := p
	if bind != "" {
		m += "|" + bind
	}
	return p + "." + s.sign(m)
}

// once marks a challenge used; false when it already was.
func (g *requestGuard) once(ch string, now int64) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.used == nil {
		g.used, g.by = map[string]int64{}, map[netip.Addr][]int64{}
	}
	for k, until := range g.used {
		if until < now {
			delete(g.used, k)
		}
	}
	if _, dup := g.used[ch]; dup {
		return false
	}
	g.used[ch] = now + int64(powMaxAge.Seconds())
	return true
}

// LeadingZeroBits counts the zero bits at the start of h.
func LeadingZeroBits(h []byte) int {
	n := 0
	for _, x := range h {
		if x != 0 {
			return n + bits.LeadingZeros8(x)
		}
		n += 8
	}
	return n
}

var errTooFast = errors.New("too fast")

// checkWork verifies a solved challenge (not yet marked used).
func (s *server) checkWork(ch, nonce string) error {
	return s.checkWorkFor(ch, nonce, "", powMinAge)
}

// checkWorkFor: checkWork for a challenge bound to one submission (bind,
// signed with it; "" for none) with its own minimum age.
func (s *server) checkWorkFor(ch, nonce, bind string, minAge time.Duration) error {
	if len(nonce) == 0 || len(nonce) > 20 {
		return errors.New("bad challenge")
	}
	n, err := s.checkChallenge(ch, bind, minAge)
	if err != nil {
		return err
	}
	h := sha256.Sum256([]byte(ch + ":" + nonce))
	if LeadingZeroBits(h[:]) < n {
		return errors.New("work not done")
	}
	return nil
}

// checkChallenge: a challenge this server issued (for bind), old enough and
// not expired; the bits it asks for. The work itself is not checked.
func (s *server) checkChallenge(ch, bind string, minAge time.Duration) (int, error) {
	parts := strings.Split(ch, ".")
	if len(parts) != 5 || parts[0] != "v1" {
		return 0, errors.New("bad challenge")
	}
	payload := strings.Join(parts[:4], ".")
	if bind != "" {
		payload += "|" + bind
	}
	if !hmac.Equal([]byte(s.sign(payload)), []byte(parts[4])) {
		return 0, errors.New("bad challenge")
	}
	at, err1 := strconv.ParseInt(parts[1], 10, 64)
	n, err2 := strconv.Atoi(parts[2])
	if err1 != nil || err2 != nil || n < 8 {
		return 0, errors.New("bad challenge")
	}
	age := s.now().Sub(time.Unix(at, 0))
	if age < minAge {
		return 0, errTooFast
	}
	if age > powMaxAge {
		return 0, errors.New("challenge expired")
	}
	return n, nil
}

func (s *server) requestForm(w http.ResponseWriter, r *http.Request) {
	paused, msg := s.st.Paused(r.Context(), store.PauseRequests)
	n := s.st.PowBits(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{"open": !paused, "message": msg, "bits": n, "challenge": s.challenge(n),
		"min_seconds": int(powMinAge.Seconds())})
}

// coarse: the network a request came from, for the admin's rate info
// (IPv4 /24, IPv6 /48); never the address itself.
func coarse(ip netip.Addr) string {
	bits := 24
	if ip.Is6() {
		bits = 48
	}
	p, err := ip.Prefix(bits)
	if err != nil {
		return ""
	}
	return p.String()
}

func (s *server) postBandRequest(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Musician bool `json:"musician"`
		store.MusicianDetails
		Known     string `json:"known"`
		Challenge string `json:"challenge"`
		Nonce     string `json:"nonce"`
		Name      string `json:"name"`
		Band      string `json:"band"`
		Note      string `json:"note"`
		Contact   string `json:"contact"`
		Website   string `json:"website"` // the honeypot: people never see it
		Age16     bool   `json:"age16"`   // "Ik ben 16 of ouder" (required, U12)
		Kind      string `json:"kind"`    // "band" (or empty) or "solo": Solo of duo (E95)
		// "Ik wil meespelen" on a night's public page (publicnight.go).
		Night           int64  `json:"night"`
		NightInstrument string `json:"night_instrument"`
		NightRules      bool   `json:"night_rules"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	if !readJSON(w, r, &req) {
		return
	}
	if on, msg := s.st.Paused(r.Context(), store.PauseRequests); on {
		writeJSON(w, http.StatusLocked, map[string]any{"error": "requests paused", "paused": store.PauseRequests, "message": msg})
		return
	}
	if !req.Age16 { // before the proof of work is spent
		age16Err(w)
		return
	}
	if !store.ValidBandKind(req.Kind) || req.Musician && req.Kind != "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "unknown kind", "kind": true})
		return
	}
	if err := s.checkWork(req.Challenge, req.Nonce); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "too_fast": errors.Is(err, errTooFast), "pow": true})
		return
	}
	ip, ok := s.admitRequest(w, r, &s.reqGuard, req.Challenge)
	if !ok {
		return
	}
	if req.Website != "" { // a bot filled the hidden field: looks fine, stores nothing
		writeJSON(w, http.StatusCreated, map[string]string{"code": store.GroupRequestCode(store.RequestCode())})
		return
	}
	q := store.BandRequest{Name: cleanName(req.Name, 1000), Band: cleanName(req.Band, 1000), Contact: cleanName(req.Contact, 1000), Age16: req.Age16, Client: coarse(ip), Kind: req.Kind}
	q.Note, _ = cleanText(req.Note, 10000)
	if req.Musician {
		q.Band = ""
		q.Known = cleanName(req.Known, 120)
		q.Region = req.Region
		q.Instruments = cleanList(req.Instruments, 8, 30)
		q.Note = strings.TrimSpace(q.Note)
		if s.signedInAccount(r) != 0 {
			writeErr(w, http.StatusConflict, "already signed in")
			return
		}
		if regionName(q.Region) == "" || len(q.Instruments) == 0 || utf8.RuneCountInString(q.Note) < 40 {
			writeErr(w, http.StatusBadRequest, "instrument, region and introduction required")
			return
		}
		if !s.nightForRequest(w, r, &q, req.Night, req.NightInstrument, req.NightRules) {
			return
		}
	}
	if q.Name == "" || (!req.Musician && q.Band == "") || strings.TrimSpace(q.Note) == "" {
		writeErr(w, http.StatusBadRequest, "name, band and note required")
		return
	}
	if utf8.RuneCountInString(q.Name) > 40 || utf8.RuneCountInString(q.Band) > 60 || utf8.RuneCountInString(q.Note) > 600 || utf8.RuneCountInString(q.Contact) > 120 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "too long", "too_long": true})
		return
	}
	code, err := s.st.AddBandRequest(r.Context(), q)
	if errors.Is(err, store.ErrQueueFull) {
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "queue full", "busy": true})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, http.StatusCreated, map[string]string{"code": store.GroupRequestCode(code)})
}

// admitRequest: a solved challenge may be used once, and a client sends at
// most perClient requests a day through guard g. Answers the refusal itself.
func (s *server) admitRequest(w http.ResponseWriter, r *http.Request, g *requestGuard, challenge string) (netip.Addr, bool) {
	ip := s.limits.client(r)
	// Afweer (abuse.go): banned or a Tor exit (no new accounts from Tor).
	if why := s.writeRefusal(r); why != "" {
		refuseJSON(w, why)
		return ip, false
	}
	now := s.now().Unix()
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.used == nil {
		g.used, g.by = map[string]int64{}, map[netip.Addr][]int64{}
	}
	for k, until := range g.used {
		if until < now {
			delete(g.used, k)
		}
	}
	if _, dup := g.used[challenge]; dup {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "challenge used", "pow": true})
		return ip, false
	}
	g.used[challenge] = now + int64(powMaxAge.Seconds())
	recent := g.by[ip][:0]
	for _, t := range g.by[ip] {
		if t > now-86400 {
			recent = append(recent, t)
		}
	}
	g.by[ip] = recent
	if len(recent) >= perClient {
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many requests from here", "rate": true})
		return ip, false
	}
	if !s.admitSend(r, famRequest) {
		refuseJSON(w, refuseBusy)
		return ip, false
	}
	g.by[ip] = append(g.by[ip], now)
	return ip, true
}

func (s *server) bandRequestStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	st, err := s.st.BandRequestStatus(r.Context(), req.Code)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "unknown code")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	st.Start = store.GroupRequestCode(st.Start)
	writeJSON(w, http.StatusOK, st)
}

// startRequestedBand {code, age16}: the start code of an approved request
// makes the band with the requester as its first lid and signs them in (or
// adds it to the account signed in here). age16 is only needed for a
// request made before the declaration was asked (U12).
func (s *server) startRequestedBand(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code     string `json:"code"`
		Musician bool   `json:"musician"`
		Name     string `json:"name"`
		store.MusicianDetails
		Age16 bool `json:"age16"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	acct := s.signedInAccount(r)
	var tok string
	var m store.Member
	var err error
	if req.Musician {
		if acct != 0 {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "already signed in", "has_account": true})
			return
		}
		if on, msg := s.st.Paused(r.Context(), store.PauseJoin); on {
			writeJSON(w, http.StatusLocked, map[string]any{"error": "paused by the server admin", "paused": store.PauseJoin, "message": msg})
			return
		}
		in := store.MusicianSignup{Name: cleanName(req.Name, 40), Region: req.Region, Instruments: cleanList(req.Instruments, 8, 30)}
		if regionName(in.Region) == "" || in.Name == "" || len(in.Instruments) == 0 {
			writeErr(w, http.StatusBadRequest, "name, instrument and region required")
			return
		}
		var ask store.NightAsk
		tok, ask, err = s.st.StartRequestedMusician(r.Context(), req.Code, in)
		if err == nil {
			s.signUpFromRequest(r, ask, in.Instruments)
		}
	} else {
		tok, m, err = s.st.StartRequestedBand(r.Context(), req.Code, acct, req.Age16)
	}
	if errors.Is(err, store.ErrAge16) {
		age16Err(w)
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "unknown, used or replaced code")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	if tok == "" {
		s.joinedBand(w, r, acct, m.ID)
		return
	}
	s.signedIn(w, r, tok)
}

// startDraftBand {code, age16} (A2 M36): with the status code of a band
// request that still waits, the requester sets the band up already as a
// private draft (store.StartDraftBand) and is signed in to it, or it is
// added to the account signed in here. The admin's pause on new bands holds
// it as it holds the request form.
func (s *server) startDraftBand(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code  string `json:"code"`
		Age16 bool   `json:"age16"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	acct := s.signedInAccount(r)
	tok, m, err := s.st.StartDraftBand(r.Context(), req.Code, acct, req.Age16)
	if errors.Is(err, store.ErrAge16) {
		age16Err(w)
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "unknown code, or not waiting")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	if tok == "" {
		s.joinedBand(w, r, acct, m.ID)
		return
	}
	s.signedIn(w, r, tok)
}

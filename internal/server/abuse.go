package server

// Afweer (band leader's decisions, 27 Dec 2026; AGENTS.md rule 5, Abuse
// lists; DESIGN §7.0.5a): the anonymous write actions resist abuse without
// breaking real people, in four layers.
//
//  1. A disposable address is refused openly ("Gebruik een vast
//     e-mailadres"): the vendored CC0 list, optionally the daily download of
//     two published lists, optionally the MX check of the typed domain; the
//     admin's allowed domains win.
//  2. Each client (attempts.client: an IPv4 address or an IPv6 /64) sends a
//     form family at most abuse.SendsPerHour an hour and abuse.SendsPerDay a
//     day. Over it a person gets an honest "probeer het over een uur" and
//     keeps what they typed; only the follow form answers its usual "kijk in
//     je mail" and sends nothing (it answers alike for every address).
//  3. A client that probes paths Akkoord never serves, or trips the sign-in
//     limit again and again, is banned from the forms and sign-in for an
//     hour, then 4, then 24 hours at most. Reading public pages goes on;
//     signed-in sessions and the address an admin uses are never affected.
//  4. With the Tor list switched on, a Tor exit reads but does not write.
//
// Nothing here logs or stores an address: bans, counts and the downloaded
// lists are in memory, and only Beheer → Bewaken → Afgeweerd shows a banned
// address while its ban lasts.
//
//	GET    /api/admin/abuse               counts, bans, switches, allow list, caps
//	PUT    /api/admin/abuse               {disposable_fetch, tor_fetch, mx, allow, public_hourly, worked_hourly}
//	POST   /api/admin/abuse/lift {key}    Opheffen

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/abuse"
	"github.com/stronk-dev/akkoord/internal/netcheck"
	"github.com/stronk-dev/akkoord/internal/store"
)

// abuseAgent is the fixed User-Agent of the list downloads: nothing about
// this server.
const abuseAgent = "Akkoord"

const (
	abuseEvery = 24 * time.Hour
	abuseRetry = time.Hour
	abuseTick  = 5 * time.Minute
)

// Form families: each has its own sends per client.
const (
	famFollow  = "follow"  // following a band or a musician by e-mail
	famNotice  = "melden"  // /melden
	famAsk     = "ask"     // Vraag het de band, Vraag deze muzikant
	famRequest = "request" // band, fan and evening requests (new accounts)
)

type shield struct {
	guard abuse.Guard
	disp  abuse.Disposable
	tor   abuse.Tor
	http  *http.Client   // nil: netcheck.Client (no redirects)
	mx    abuse.MXLookup // nil: the system resolver
	mu    sync.Mutex     // the fields below
	tried map[string]int64
	cause map[string]string // the last attempt's netcheck cause per list ("" ok)
}

func (s *server) abuseHTTP() *http.Client {
	if s.abuse.http != nil {
		return s.abuse.http
	}
	return netcheck.Client(time.Minute)
}

func (s *server) abuseMX() abuse.MXLookup {
	if s.abuse.mx != nil {
		return s.abuse.mx
	}
	return net.DefaultResolver.LookupMX
}

// WithFakeAbuseLists answers the list downloads and the MX check in memory
// and starts one ban on a documentation address (test instances; no network):
// the disposable lists add wegwerp-nieuw.example, the Tor list holds
// 192.0.2.0–192.0.2.199, and the domain mx-wegwerp.example has a
// disposable-only mail server.
func WithFakeAbuseLists() Option {
	return func(s *server) {
		s.abuse.http = &http.Client{Transport: fakeAbuseLists{}}
		s.abuse.mx = func(_ context.Context, name string) ([]*net.MX, error) {
			if name == "mx-wegwerp.example." {
				return []*net.MX{{Host: "mx.maildrop.cc."}}, nil
			}
			return nil, &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
		}
		ip, now := netip.MustParseAddr("203.0.113.9"), time.Now()
		s.abuse.guard.Trap(ip, "/.env", now)
		s.abuse.guard.Trap(ip, "/wp-login.php", now)
	}
}

type fakeAbuseLists struct{}

func (fakeAbuseLists) RoundTrip(r *http.Request) (*http.Response, error) {
	var b strings.Builder
	switch r.URL.String() {
	case abuse.TorListURL:
		for i := range 200 {
			fmt.Fprintf(&b, "192.0.2.%d\n", i)
		}
	case abuse.DisposableSources[0].URL, abuse.DisposableSources[1].URL:
		for i := range 6000 {
			fmt.Fprintf(&b, "wegwerp-%d.example\n", i)
		}
		b.WriteString("wegwerp-nieuw.example\n")
	default:
		return nil, &netcheck.HostError{Host: r.URL.Host, Err: fmt.Errorf("not a list host")}
	}
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/plain"}}, Body: io.NopCloser(strings.NewReader(b.String())), Request: r}, nil
}

// ---------- layer 1: disposable addresses ----------

// disposable reports whether a typed address is at a disposable-mail
// provider, and counts the refusal. The MX check runs only when the admin
// switched it on, after the lists said no.
func (s *server) disposable(ctx context.Context, address string) bool {
	set := s.st.Abuse(ctx)
	now := s.now()
	if s.abuse.disp.Listed(address, set.Allow) {
		s.abuse.guard.Count(abuse.LayerDisposable, now)
		return true
	}
	if !set.MX || abuseAllowed(set.Allow, address) {
		return false
	}
	if abuse.DisposableMailServer(ctx, s.abuseMX(), address) {
		s.abuse.guard.Count(abuse.LayerMX, now)
		return true
	}
	return false
}

func abuseAllowed(allow []string, address string) bool {
	d := abuse.Domain(address)
	for _, a := range allow {
		if d == a || strings.HasSuffix(d, "."+a) {
			return true
		}
	}
	return false
}

// ---------- layers 2–4: who may write now ----------

// Refusals of a write.
const (
	refuseBusy = "busy" // banned, or over the sends per client
	refuseTor  = "tor"
)

// writeRefusal: may this request send an anonymous form now? "" yes, or
// refuseBusy (banned) or refuseTor. A signed-in session is never refused.
func (s *server) writeRefusal(r *http.Request) string {
	if s.signedInAccount(r) != 0 {
		return ""
	}
	ip, now := s.limits.client(r), s.now()
	if _, banned := s.abuse.guard.Banned(ip, now); banned {
		s.abuse.guard.Count(abuse.LayerBan, now)
		return refuseBusy
	}
	if s.st.Abuse(r.Context()).TorFetch && s.abuse.tor.Exit(ip, now) {
		s.abuse.guard.Count(abuse.LayerTor, now)
		return refuseTor
	}
	return ""
}

// admitSend: one send of a form family from this client, within its limits.
// A signed-in session is never limited here.
func (s *server) admitSend(r *http.Request, family string) bool {
	if s.signedInAccount(r) != 0 {
		return true
	}
	return s.abuse.guard.Send(s.limits.client(r), family, s.now())
}

// refuseJSON answers a refused write of a JSON form: 429 for busy (the app
// says "probeer het over een uur" and keeps the form), 403 for Tor.
func refuseJSON(w http.ResponseWriter, why string) {
	if why == refuseTor {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "not from Tor", "refused": refuseTor})
		return
	}
	w.Header().Set("Retry-After", "3600")
	writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "try again later", "refused": refuseBusy, "rate": true})
}

// abuseSignin: the sign-in limit's view of the guard. A banned client may
// not sign in (a session that is already signed in is never refused), and
// tripping the sign-in limit counts as a lockout.
func (s *server) abuseSignin(r *http.Request, ip netip.Addr) bool {
	if _, banned := s.abuse.guard.Banned(ip, s.now()); !banned || s.signedInAccount(r) != 0 {
		return false
	}
	s.abuse.guard.Count(abuse.LayerBan, s.now())
	return true
}

func (s *server) abuseLockout(ip netip.Addr) {
	if s.abuse.guard.Lockout(ip, s.now()) {
		slog.Info("abuse", "ban", abuse.ReasonLockout) // never the address
	}
}

// ---------- layer 3: trap paths ----------

// trapNames are paths Akkoord never serves that scanners try (each also
// with anything below it); every path ending in .php is one too. TestTrapPaths
// checks them against every route.
var trapNames = []string{"/.env", "/.git", "/wp-admin", "/wp-login.php", "/xmlrpc.php", "/phpmyadmin", "/pma", "/cgi-bin", "/vendor/phpunit", "/actuator", "/boaform"}

func trapPath(p string) bool {
	p = strings.ToLower(p)
	if strings.HasSuffix(p, ".php") || strings.HasPrefix(p, "/.env") {
		return true
	}
	for _, t := range trapNames {
		if p == t || strings.HasPrefix(p, t+"/") {
			return true
		}
	}
	return false
}

// trapGate answers a trap path with a plain, cheap 404 at once and counts a
// strike (never for a signed-in session).
func (s *server) trapGate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !trapPath(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		if s.signedInAccount(r) == 0 && s.abuse.guard.Trap(s.limits.client(r), strings.ToLower(r.URL.Path), s.now()) {
			slog.Info("abuse", "ban", abuse.ReasonTrap) // never the address
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNotFound)
		w.Write([]byte("404 page not found\n"))
	})
}

// ---------- layer 4 and the lists: the optional daily downloads ----------

// refreshList fetches one list now (only while its switch is on) and keeps
// when it tried and how it went.
func (s *server) refreshList(ctx context.Context, which string) {
	set := s.st.Abuse(ctx)
	if which == "disposable" && !set.DisposableFetch || which == "tor" && !set.TorFetch {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	var err error
	if which == "tor" {
		err = s.abuse.tor.Refresh(ctx, s.abuseHTTP(), abuseAgent, s.now())
	} else {
		err = s.abuse.disp.Refresh(ctx, s.abuseHTTP(), abuseAgent, s.now())
	}
	cause := ""
	var status *abuse.StatusError
	switch {
	case errors.As(err, &status):
		cause = netcheck.HTTP
		slog.Warn("abuse list", "list", which, "cause", cause)
	case err != nil:
		cause, _ = netcheck.Classify(err)
		slog.Warn("abuse list", "list", which, "cause", cause)
	}
	s.abuse.mu.Lock()
	if s.abuse.tried == nil {
		s.abuse.tried, s.abuse.cause = map[string]int64{}, map[string]string{}
	}
	s.abuse.tried[which], s.abuse.cause[which] = s.now().Unix(), cause
	s.abuse.mu.Unlock()
}

// listsDue fetches each switched-on list once a day, or an hour after a
// failed attempt.
func (s *server) listsDue(ctx context.Context) {
	set := s.st.Abuse(ctx)
	now := s.now().Unix()
	for which, on := range map[string]bool{"disposable": set.DisposableFetch, "tor": set.TorFetch} {
		if !on {
			continue
		}
		s.abuse.mu.Lock()
		tried, cause := s.abuse.tried[which], s.abuse.cause[which]
		s.abuse.mu.Unlock()
		wait := abuseEvery
		if cause != "" {
			wait = abuseRetry
		}
		if tried == 0 || now-tried >= int64(wait/time.Second) {
			s.refreshList(ctx, which)
		}
	}
}

func (s *server) watchAbuseLists() {
	s.listsDue(contextBG())
	t := time.NewTicker(abuseTick)
	defer t.Stop()
	for {
		select {
		case <-s.life.Done():
			return
		case <-t.C:
			s.listsDue(contextBG())
		}
	}
}

// forgetList drops a list whose switch went off.
func (s *server) forgetList(which string) {
	if which == "tor" {
		s.abuse.tor.Forget()
	} else {
		s.abuse.disp.Forget()
	}
	s.abuse.mu.Lock()
	delete(s.abuse.tried, which)
	delete(s.abuse.cause, which)
	s.abuse.mu.Unlock()
}

// ---------- Beheer → Bewaken → Afgeweerd ----------

type abuseListView struct {
	On      bool   `json:"on"`
	Tried   int64  `json:"tried,omitempty"`
	Fetched int64  `json:"fetched,omitempty"`
	Size    int    `json:"size"`
	Cause   string `json:"cause,omitempty"`
	Stale   bool   `json:"stale,omitempty"` // the Tor list is older than a week: it refuses nobody
}

func (s *server) abuseView(ctx context.Context) map[string]any {
	set := s.st.Abuse(ctx)
	now := s.now()
	s.abuse.mu.Lock()
	tried, cause := map[string]int64{}, map[string]string{}
	for k, v := range s.abuse.tried {
		tried[k] = v
	}
	for k, v := range s.abuse.cause {
		cause[k] = v
	}
	s.abuse.mu.Unlock()
	extra, dispAt := s.abuse.disp.Downloaded()
	torN, torAt := s.abuse.tor.State()
	bans := s.abuse.guard.Bans(now)
	if bans == nil {
		bans = []abuse.Ban{}
	}
	return map[string]any{
		"now": now.Unix(), "counts": s.abuse.guard.Counts(now), "bans": bans,
		"disposable": abuseListView{On: set.DisposableFetch, Tried: tried["disposable"], Fetched: dispAt, Size: extra, Cause: cause["disposable"]},
		"tor": abuseListView{On: set.TorFetch, Tried: tried["tor"], Fetched: torAt, Size: torN, Cause: cause["tor"],
			Stale: torAt > 0 && now.Unix()-torAt > int64(abuse.TorMaxAge/time.Second)},
		"mx": set.MX, "vendored": abuse.VendoredCount(), "allow": set.Allow,
		"public_hourly": set.PublicHourly, "worked_hourly": set.WorkedHourly,
		"limits": map[string]int{"per_hour": abuse.SendsPerHour, "per_day": abuse.SendsPerDay,
			"public_min": store.MailPublicMin, "public_max": store.MailPublicMax, "worked_min": store.MailWorkedMin, "worked_max": store.MailWorkedMax},
	}
}

func (s *server) adminAbuse(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if r.Method == http.MethodPut {
		var req struct {
			DisposableFetch *bool     `json:"disposable_fetch"`
			TorFetch        *bool     `json:"tor_fetch"`
			MX              *bool     `json:"mx"`
			Allow           *[]string `json:"allow"`
			PublicHourly    *int      `json:"public_hourly"`
			WorkedHourly    *int      `json:"worked_hourly"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		old := s.st.Abuse(ctx)
		v := old
		if req.DisposableFetch != nil {
			v.DisposableFetch = *req.DisposableFetch
		}
		if req.TorFetch != nil {
			v.TorFetch = *req.TorFetch
		}
		if req.MX != nil {
			v.MX = *req.MX
		}
		if req.Allow != nil {
			allow, ok := store.CleanAllow(*req.Allow)
			if !ok {
				writeJSON(w, http.StatusBadRequest, map[string]any{"error": "not a domain", "allow": true})
				return
			}
			v.Allow = allow
		}
		if req.PublicHourly != nil {
			if *req.PublicHourly < store.MailPublicMin || *req.PublicHourly > store.MailPublicMax {
				writeJSON(w, http.StatusBadRequest, map[string]any{"error": "out of bounds", "public_hourly": true})
				return
			}
			v.PublicHourly = *req.PublicHourly
		}
		if req.WorkedHourly != nil {
			if *req.WorkedHourly < store.MailWorkedMin || *req.WorkedHourly > store.MailWorkedMax {
				writeJSON(w, http.StatusBadRequest, map[string]any{"error": "out of bounds", "worked_hourly": true})
				return
			}
			v.WorkedHourly = *req.WorkedHourly
		}
		if err := s.st.SetAbuse(ctx, s.actor(r), v); err != nil {
			serverErr(w, err)
			return
		}
		// Switched on: fetch at once; switched off: forget the list and when.
		for which, sw := range map[string][2]bool{"disposable": {old.DisposableFetch, v.DisposableFetch}, "tor": {old.TorFetch, v.TorFetch}} {
			switch {
			case sw[1] && !sw[0]:
				s.refreshList(ctx, which)
			case sw[0] && !sw[1]:
				s.forgetList(which)
			}
		}
	}
	writeJSON(w, http.StatusOK, s.abuseView(ctx))
}

func (s *server) adminAbuseLift(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key string `json:"key"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	now := s.now()
	reason := ""
	for _, b := range s.abuse.guard.Bans(now) {
		if b.Key == req.Key {
			reason = b.Reason
		}
	}
	if reason == "" || !s.abuse.guard.Lift(req.Key, now) {
		writeErr(w, http.StatusNotFound, "no such ban")
		return
	}
	if err := s.st.LogAbuseLift(r.Context(), s.actor(r), reason); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.abuseView(r.Context()))
}

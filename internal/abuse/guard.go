package abuse

import (
	"net/netip"
	"slices"
	"sync"
	"time"
)

// Layers, as counted for Beheer → Bewaken → Afgeweerd.
const (
	LayerDisposable = "disposable" // a disposable address refused (list)
	LayerMX         = "mx"         // a disposable address refused by its mail server
	LayerRate       = "rate"       // a send over the limit per client
	LayerTrap       = "trap"       // a trap path answered
	LayerBanned     = "banned"     // a ban began
	LayerBan        = "ban"        // a write or sign-in refused during a ban
	LayerTor        = "tor"        // a write from a Tor exit refused
)

// Layers lists them in the order Beheer shows.
var Layers = []string{LayerDisposable, LayerMX, LayerRate, LayerTrap, LayerBanned, LayerBan, LayerTor}

// Limits of the guard (band leader's decisions, 27 Dec 2026).
const (
	SendsPerHour = 5  // per client and form family
	SendsPerDay  = 20 // per client and form family

	trapWindow    = 10 * time.Minute // two distinct trap paths within this …
	trapStrikes   = 2                // … start a ban
	lockoutWindow = time.Hour        // three lockouts within this …
	lockoutLimit  = 3                // … start a ban
	cleanReset    = 7 * 24 * time.Hour
	adminShield   = 12 * time.Hour // an address an admin used is never banned for this long
	maxClients    = 50000          // memory bound of the records; the oldest go first
)

// banSteps: the first ban lasts an hour, a repeat 4 hours, then a day at most.
var banSteps = []time.Duration{time.Hour, 4 * time.Hour, 24 * time.Hour}

// Reasons of a ban.
const (
	ReasonTrap    = "trap"    // probed paths Akkoord never serves
	ReasonLockout = "lockout" // tripped the sign-in or admin limit again and again
)

// Ban is one client's ban as Beheer shows it. Client is an IPv4 address or
// the first address of an IPv6 /64.
type Ban struct {
	Client netip.Addr `json:"-"`
	Key    string     `json:"key"` // the address or "<prefix>/64"
	Reason string     `json:"reason"`
	Since  int64      `json:"since"`
	Until  int64      `json:"until"`
	Step   int        `json:"step"` // 1, 2, 3: which ban in a row
}

type record struct {
	traps    map[string]int64 // trap path → last hit
	lockouts []int64
	lastBad  int64
	bans     int // bans so far, until cleanReset clean days
	ban      *Ban
}

// Guard keeps bans, strikes, sends per client and the layer counts, in
// memory only: a restart forgets them (bans persisting until they expire
// would be allowed, but nothing here needs to outlive the process).
type Guard struct {
	mu      sync.Mutex
	clients map[netip.Addr]*record
	sends   map[string]map[netip.Addr][]int64 // family → client → send times (one day)
	admins  map[netip.Addr]int64              // address → last admin request
	hours   map[string]*[168]int              // layer → counts per hour of the week
	hourAt  map[string]*[168]int64            // layer → which hour each slot holds
	swept   int64
}

func (g *Guard) init() {
	if g.clients == nil {
		g.clients, g.sends, g.admins = map[netip.Addr]*record{}, map[string]map[netip.Addr][]int64{}, map[netip.Addr]int64{}
		g.hours, g.hourAt = map[string]*[168]int{}, map[string]*[168]int64{}
	}
}

// Count adds one to a layer's count for the current hour.
func (g *Guard) Count(layer string, now time.Time) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	g.count(layer, now)
}

func (g *Guard) count(layer string, now time.Time) {
	h := now.Unix() / 3600
	slot := int(h % 168)
	if g.hours[layer] == nil {
		g.hours[layer], g.hourAt[layer] = &[168]int{}, &[168]int64{}
	}
	if g.hourAt[layer][slot] != h {
		g.hourAt[layer][slot], g.hours[layer][slot] = h, 0
	}
	g.hours[layer][slot]++
}

// Tally is one layer's counts over the last day and the last week.
type Tally struct {
	Day  int `json:"day"`
	Week int `json:"week"`
}

// Counts are the layers' tallies at now.
func (g *Guard) Counts(now time.Time) map[string]Tally {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	h := now.Unix() / 3600
	out := map[string]Tally{}
	for _, layer := range Layers {
		var t Tally
		if hs := g.hours[layer]; hs != nil {
			for slot, at := range g.hourAt[layer] {
				switch age := h - at; {
				case age < 0 || age >= 168:
				case age < 24:
					t.Day += hs[slot]
					t.Week += hs[slot]
				default:
					t.Week += hs[slot]
				}
			}
		}
		out[layer] = t
	}
	return out
}

// Admin records that an admin's session used this address: it is never
// banned while it is in use, and a ban on it is lifted at once.
func (g *Guard) Admin(ip netip.Addr, now time.Time) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	g.admins[ip] = now.Unix()
	if r := g.clients[ip]; r != nil {
		r.ban = nil
	}
}

func (g *Guard) shielded(ip netip.Addr, now int64) bool {
	at, ok := g.admins[ip]
	return ok && now-at < int64(adminShield/time.Second)
}

// rec is ip's record, after forgetting it when it has been clean for a week.
func (g *Guard) rec(ip netip.Addr, now int64) *record {
	g.sweep(now)
	r := g.clients[ip]
	if r != nil && r.ban == nil && now-r.lastBad > int64(cleanReset/time.Second) {
		r = nil
	}
	if r == nil {
		r = &record{traps: map[string]int64{}}
		g.clients[ip] = r
	}
	return r
}

// sweep drops old records, expired bans' leftovers and old sends, at most
// once a minute, and bounds the memory.
func (g *Guard) sweep(now int64) {
	if now-g.swept < 60 && len(g.clients) < maxClients {
		return
	}
	g.swept = now
	for ip, r := range g.clients {
		if r.ban != nil && r.ban.Until <= now {
			r.ban = nil
		}
		if r.ban == nil && now-r.lastBad > int64(cleanReset/time.Second) {
			delete(g.clients, ip)
		}
	}
	for len(g.clients) >= maxClients { // still full: drop the records without a ban, oldest first
		var oldest netip.Addr
		var at int64 = 1 << 62
		for ip, r := range g.clients {
			if r.ban == nil && r.lastBad < at {
				oldest, at = ip, r.lastBad
			}
		}
		if !oldest.IsValid() {
			break
		}
		delete(g.clients, oldest)
	}
	for fam, by := range g.sends {
		for ip, ts := range by {
			if len(ts) == 0 || ts[len(ts)-1] <= now-86400 {
				delete(by, ip)
			}
		}
		if len(by) == 0 {
			delete(g.sends, fam)
		}
	}
	for ip, at := range g.admins {
		if now-at >= int64(adminShield/time.Second) {
			delete(g.admins, ip)
		}
	}
}

// cgnat is the shared address space of carrier-grade NAT (RFC 6598).
var cgnat = netip.MustParsePrefix("100.64.0.0/10")

// Shared reports whether ip is not one visitor's own public address: a
// loopback, private, link-local or carrier-grade NAT address. Behind a
// reverse proxy that is not configured as trusted, every visitor arrives
// from such an address, so banning it would shut everyone out; it is
// never banned (its strikes still count).
func Shared(ip netip.Addr) bool {
	ip = ip.Unmap()
	return !ip.IsGlobalUnicast() || ip.IsPrivate() || cgnat.Contains(ip)
}

// begin starts ip's next ban, unless an admin uses the address or it is
// shared by many visitors.
func (g *Guard) begin(ip netip.Addr, r *record, reason string, now time.Time) bool {
	t := now.Unix()
	if g.shielded(ip, t) || Shared(ip) || r.ban != nil && r.ban.Until > t {
		return false
	}
	step := min(r.bans, len(banSteps)-1)
	r.bans++
	r.ban = &Ban{Client: ip, Key: Key(ip), Reason: reason, Since: t, Until: t + int64(banSteps[step]/time.Second), Step: step + 1}
	r.traps, r.lockouts = map[string]int64{}, nil
	g.count(LayerBanned, now)
	return true
}

// Trap records a hit on a trap path; true when it started a ban.
func (g *Guard) Trap(ip netip.Addr, path string, now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	t := now.Unix()
	g.count(LayerTrap, now)
	r := g.rec(ip, t)
	r.lastBad = t
	r.traps[path] = t
	distinct := 0
	for p, at := range r.traps {
		if t-at <= int64(trapWindow/time.Second) {
			distinct++
		} else {
			delete(r.traps, p)
		}
	}
	return distinct >= trapStrikes && g.begin(ip, r, ReasonTrap, now)
}

// Lockout records that ip tripped the sign-in or admin limit; true when it
// started a ban.
func (g *Guard) Lockout(ip netip.Addr, now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	t := now.Unix()
	r := g.rec(ip, t)
	r.lastBad = t
	keep := r.lockouts[:0]
	for _, at := range r.lockouts {
		if t-at < int64(lockoutWindow/time.Second) {
			keep = append(keep, at)
		}
	}
	r.lockouts = append(keep, t)
	return len(r.lockouts) >= lockoutLimit && g.begin(ip, r, ReasonLockout, now)
}

// Banned reports ip's current ban.
func (g *Guard) Banned(ip netip.Addr, now time.Time) (Ban, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	r := g.clients[ip]
	if r == nil || r.ban == nil || r.ban.Until <= now.Unix() || g.shielded(ip, now.Unix()) {
		return Ban{}, false
	}
	return *r.ban, true
}

// Bans lists the current bans, the longest first.
func (g *Guard) Bans(now time.Time) []Ban {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	var out []Ban
	for ip, r := range g.clients {
		if r.ban != nil && r.ban.Until > now.Unix() && !g.shielded(ip, now.Unix()) {
			out = append(out, *r.ban)
		}
	}
	slices.SortFunc(out, func(a, b Ban) int { return int(b.Until - a.Until) })
	return out
}

// Lift ends the ban with this key (Opheffen); false when there is none.
// The record keeps its step, so a repeat still lasts longer.
func (g *Guard) Lift(key string, now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	for _, r := range g.clients {
		if r.ban != nil && r.ban.Key == key && r.ban.Until > now.Unix() {
			r.ban = nil
			return true
		}
	}
	return false
}

// Send admits one send of a form family from ip: at most SendsPerHour an
// hour and SendsPerDay a day. A refused send is not recorded. An address
// many visitors share (Shared) is not limited here: behind a proxy that is
// not set as trusted it is every visitor at once, and the forms' own caps
// and the server-wide mail caps still hold.
func (g *Guard) Send(ip netip.Addr, family string, now time.Time) bool {
	if Shared(ip) {
		return true
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.init()
	t := now.Unix()
	g.sweep(t)
	by := g.sends[family]
	if by == nil {
		by = map[netip.Addr][]int64{}
		g.sends[family] = by
	}
	recent := by[ip][:0]
	hour := 0
	for _, at := range by[ip] {
		if at > t-86400 {
			recent = append(recent, at)
			if at > t-3600 {
				hour++
			}
		}
	}
	by[ip] = recent
	if hour >= SendsPerHour || len(recent) >= SendsPerDay {
		g.count(LayerRate, now)
		return false
	}
	by[ip] = append(recent, t)
	return true
}

// Key names a client the way Beheer shows it: an IPv4 address, or an IPv6
// /64 as its prefix.
func Key(ip netip.Addr) string {
	if ip.Is6() {
		return netip.PrefixFrom(ip, 64).Masked().String()
	}
	return ip.String()
}

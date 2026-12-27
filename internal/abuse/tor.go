package abuse

import (
	"context"
	"fmt"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// TorListURL is the Tor Project's bulk exit list (plain text, one IPv4
// address a line): the one fixed URL of the optional Tor download.
const TorListURL = "https://check.torproject.org/torbulkexitlist"

// TorMaxAge: a list older than this stops refusing, so a list nobody can
// refresh never keeps refusing addresses that are no longer exits.
const TorMaxAge = 7 * 24 * time.Hour

const (
	torMin = 100   // fewer exits: truncated or not the list
	torMax = 50000 // more: not the list
)

type torSet struct {
	exits map[netip.Addr]struct{}
	at    int64
}

// Tor is the last good bulk exit list.
type Tor struct {
	URL string // "" means TorListURL; tests replace it
	mu  sync.Mutex
	set atomic.Pointer[torSet]
}

// Exit reports whether ip was a Tor exit on a list younger than TorMaxAge.
func (t *Tor) Exit(ip netip.Addr, now time.Time) bool {
	s := t.set.Load()
	if s == nil || now.Unix()-s.at > int64(TorMaxAge/time.Second) {
		return false
	}
	_, ok := s.exits[ip.Unmap()]
	return ok
}

// State is the list's size and when it was fetched (0: never).
func (t *Tor) State() (n int, fetched int64) {
	if s := t.set.Load(); s != nil {
		return len(s.exits), s.at
	}
	return 0, 0
}

// Forget drops the list (the admin switched the download off).
func (t *Tor) Forget() { t.set.Store(nil) }

// Refresh downloads the list; a failure keeps the last good copy.
func (t *Tor) Refresh(ctx context.Context, client *http.Client, agent string, now time.Time) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	u := t.URL
	if u == "" {
		u = TorListURL
	}
	body, err := fetch(ctx, client, u, agent)
	if err != nil {
		return fmt.Errorf("tor exit list: %w", err)
	}
	exits := map[netip.Addr]struct{}{}
	for _, line := range strings.Split(string(body), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		ip, err := netip.ParseAddr(line)
		if err != nil {
			return fmt.Errorf("tor exit list: not a list of addresses")
		}
		exits[ip.Unmap()] = struct{}{}
	}
	if len(exits) < torMin || len(exits) > torMax {
		return fmt.Errorf("tor exit list: %d addresses, want %d to %d", len(exits), torMin, torMax)
	}
	t.set.Store(&torSet{exits: exits, at: now.Unix()})
	return nil
}

package server

import (
	"context"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
)

// POST /api/admin/network-check: "Verbinding testen" in Server inrichten.
// Only when an admin asks: one HEAD to the root of every fixed host the
// server may contact (catalogue datasets, song lookup, push services),
// concurrently, with a short timeout. Nothing about members, bands or songs
// is sent. One test at a time.
func (s *server) adminNetworkCheck(w http.ResponseWriter, r *http.Request) {
	if !s.probing.TryLock() {
		writeErr(w, 409, "network check running")
		return
	}
	defer s.probing.Unlock()
	c := s.probeClient
	if c == nil {
		c = netcheck.Client(6 * time.Second)
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	results := netcheck.ProbeAll(ctx, c, netcheck.Hosts, s.probeBase)
	writeJSON(w, 200, map[string]any{"results": results, "checked": time.Now().Unix()})
}

package server

import (
	"context"
	"net/http"
	"net/url"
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
	// Include only an active connector, using the same API operation
	// and transport as its health check (including the in-memory fake).
	if cfg, err := s.st.Frameworks(ctx); err == nil && cfg.On {
		if u, e := url.Parse(cfg.Endpoint); e == nil {
			start := time.Now()
			result := netcheck.Result{Host: netcheck.Host{Host: u.Host, Group: "frameworks", Label: "FrameWorks", Use: "frameworks"}, Cause: "ok", Text: "Bereikbaar."}
			api, _, e := s.fwClient(cfg, "")
			if e == nil {
				_, e = api.Facts(ctx)
			}
			if e != nil {
				result.Cause = "other"
				result.Text = "FrameWorks kan de verbinding niet bevestigen."
			}
			result.Ms = time.Since(start).Milliseconds()
			results = append(results, result)
		}
	}
	writeJSON(w, 200, map[string]any{"results": results, "checked": time.Now().Unix()})
}

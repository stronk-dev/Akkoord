package server

// The basics check: Beheer → Overzicht → Server inrichten → Basis (DESIGN
// §6.4, SELFHOST "Eenvoudig"). Whether people reach this server at its
// public address over HTTPS through a proxy that passes the right headers,
// takes an upload chunk and leaves the live stream unbuffered. Only the
// request itself can tell: the browser asks, the server says what it saw.
//
//	GET  /api/admin/basics                       the request as Akkoord saw it, and the last proxy test
//	GET  /api/admin/basics/stream                a short event stream: one event now, one a second later
//	POST /api/admin/basics/check?stream=1|0[&status=N]   an upload chunk (or none after a refused one); keeps the result

import (
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// basicsChunk is what one recording or media upload chunk sends (the
// browser's chunk size); a proxy that refuses it leaves uploads stuck at 0 %.
const basicsChunk = 16 << 20

// basicsGap is the pause between the two events of the stream test; a proxy
// that buffers delivers both at the end, together.
var basicsGap = 1500 * time.Millisecond

type basicsView struct {
	PublicURL    string             `json:"public_url"`    // the configured address ("" when unset)
	Host         string             `json:"host"`          // the Host header this request arrived with
	Secure       bool               `json:"secure"`        // TLS, X-Forwarded-Proto https or Cloudflare's visitor scheme
	Proto        string             `json:"proto"`         // X-Forwarded-Proto as received
	Forwarded    bool               `json:"forwarded"`     // the request carries a proxy's headers
	RealIP       bool               `json:"real_ip"`       // X-Real-IP is present
	Peer         string             `json:"peer"`          // the address that connected to Akkoord (the proxy, behind one)
	TrustedProxy string             `json:"trusted_proxy"` // AKKOORD_TRUSTED_PROXY ("" when unset)
	Trusted      bool               `json:"trusted"`       // the peer is that proxy, so X-Real-IP counts
	Chunk        int                `json:"chunk"`         // the size the upload test sends
	Last         *store.BasicsCheck `json:"last,omitempty"`
}

func (s *server) adminBasics(w http.ResponseWriter, r *http.Request) {
	v := basicsView{Host: r.Host, Secure: secure(r), Proto: r.Header.Get("X-Forwarded-Proto"), Chunk: basicsChunk,
		RealIP: r.Header.Get("X-Real-IP") != "", Last: s.st.LastBasicsCheck(r.Context())}
	for _, h := range []string{"X-Forwarded-Proto", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP", "Forwarded", "CF-Visitor", "CF-Connecting-IP"} {
		v.Forwarded = v.Forwarded || r.Header.Get(h) != ""
	}
	if s.rp != nil {
		v.PublicURL = s.rp.Origin
	}
	peer, _ := netip.ParseAddrPort(r.RemoteAddr)
	if ip := peer.Addr().Unmap(); ip.IsValid() {
		v.Peer = ip.String()
	}
	if s.limits != nil && s.limits.proxy.IsValid() {
		v.TrustedProxy = s.limits.proxy.String()
		v.Trusted = peer.Addr().Unmap() == s.limits.proxy.Unmap()
	}
	writeJSON(w, http.StatusOK, v)
}

// adminBasicsStream answers like /api/live (the same headers), so what the
// browser measures is what the live stream gets through this proxy.
func (s *server) adminBasicsStream(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store, no-transform")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	fmt.Fprint(w, "event: first\ndata: 1\n\n")
	fl.Flush()
	select {
	case <-time.After(basicsGap):
	case <-r.Context().Done():
		return
	}
	fmt.Fprint(w, "event: second\ndata: 2\n\n")
	fl.Flush()
}

// adminBasicsCheck receives the upload test and keeps the result. A chunk
// that arrives whole proves the upload; a browser whose chunk the proxy
// refused sends an empty body with the status it got.
func (s *server) adminBasicsCheck(w http.ResponseWriter, r *http.Request) {
	n, err := io.Copy(io.Discard, io.LimitReader(r.Body, basicsChunk+1))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "upload interrupted")
		return
	}
	c := store.BasicsCheck{Upload: n >= basicsChunk, Stream: r.URL.Query().Get("stream") == "1"}
	if !c.Upload {
		c.Status, _ = strconv.Atoi(r.URL.Query().Get("status"))
	}
	c, err = s.st.SaveBasicsCheck(r.Context(), c)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

package server

import (
	"context"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

type publicLiveRow struct {
	Upcoming      bool   `json:"-"`
	Band          int64  `json:"-"`
	Stream        int64  `json:"-"`
	Host          int64  `json:"-"`
	Scheduled     int64  `json:"-"`
	Start         string `json:"-"`
	Short         string `json:"-"` // a short day for a phone button ("di 22 dec")
	Part          string `json:"-"`
	Stopped       int64  `json:"stopped,omitempty"`
	Started       int64  `json:"started,omitempty"`
	Until         int64  `json:"until,omitempty"`
	Recording     bool   `json:"recording,omitempty"`
	Conversation  bool   `json:"-"`
	PremiereStart int64  `json:"premiere_start,omitempty"`
	PremiereUntil int64  `json:"premiere_until,omitempty"`
	ServerNow     int64  `json:"server_now,omitempty"`
	Key           string `json:"-"`
	Link          string `json:"-"` // the night's watch key, when it has one
	Date          string `json:"-"`
	Replay        bool   `json:"replay"`
	Event         int64  `json:"-"`
	Title         string `json:"title"`
	Parts         int    `json:"parts"`
}

type publicLiveGrant struct {
	URL     string `json:"url"`
	Expires int64  `json:"expires"`
	Replay  bool   `json:"replay"`
	Part    int    `json:"part"`
	Parts   int    `json:"parts"`
}

func (s *server) publicLiveLimit(limits *attempts, next http.HandlerFunc) http.HandlerFunc {
	s.fw.publicRate.proxy = limits.proxy
	return s.fw.publicRate.every(next)
}

func (s *server) publicLiveRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /api/kijken/{key}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		v, ok := s.publicLiveFor(r, s.watchAlias(r, r.PathValue("key")))
		if !ok {
			writeErr(w, 404, "not found")
			return
		}
		writeJSON(w, 200, v)
	})
	mux.HandleFunc("POST /api/kijken/{key}/play", s.publicLiveLimit(limits, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		q := r.URL.Query()
		part := 0
		if q.Has("part") {
			n, err := strconv.Atoi(q.Get("part"))
			if err != nil || n < 0 {
				writeErr(w, 400, "part")
				return
			}
			part = n
		}
		v, err := s.publicLiveGrant(r, s.watchAlias(r, r.PathValue("key")), q.Get("protocol"), part)
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeErr(w, 404, "not found")
		case errors.Is(err, store.ErrBadChoice):
			writeErr(w, 400, "invalid choice")
		case err != nil:
			writeErr(w, 503, "Afspelen lukt even niet.")
		default:
			writeJSON(w, 200, v)
		}
	}))
	mux.Handle("DELETE /api/live/streams/{id}/replay", s.auth(s.stopPublicReplay))
}

func (s *server) publicLiveRows(ctx context.Context, workspace, event int64) []publicLiveRow {
	if s.publicOff {
		return nil
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return nil
	}
	rows, err := s.st.PublicLive(ctx, workspace, event, "", !s.st.PublicAgendaOff(ctx))
	if err != nil {
		return nil
	}
	out := make([]publicLiveRow, 0, len(rows))
	for _, r := range rows {
		s.nameHomeStream(ctx, &r)
		row := projectLive(r)
		if row.Event != 0 {
			row.Link = s.st.NightWatchKey(ctx, row.Event)
		}
		out = append(out, row)
	}
	return out
}

// Href: public pages link a night by its one watch link, so the link a
// visitor copies works before, during and after; otherwise the item's key.
func (r publicLiveRow) Href() string {
	if r.Link != "" {
		return "/kijken/" + r.Link
	}
	return "/kijken/" + r.Key
}

// nameHomeStream: a public home stream carries the musician's card name.
// A stream that is in these rows is Openbaar by the musician's own choice,
// so it (and its public replay) carries the card's name even without a
// public page; nothing else from the card (P0-35).
func (s *server) nameHomeStream(ctx context.Context, v *store.PublicLive) {
	if v.Event != 0 || v.Workspace != 0 || v.Media != 0 || v.Owner == 0 || !s.st.CardChannelVisible(ctx, 0, v.Owner) {
		return
	}
	if c, err := s.st.Card(ctx, v.Owner); err == nil && c.On && c.Name != "" {
		v.Title = c.Name
	}
}

// publicCardName: the name on the account's public musician page, or "".
func (s *server) publicCardName(ctx context.Context, acct int64) string {
	if p := s.st.CardPage(ctx, acct); p.On && p.Slug != "" {
		if owner, card, _, ok := s.publicMusician(ctx, p.Slug); ok && owner == acct {
			return card.Name
		}
	}
	return ""
}

func projectLive(v store.PublicLive) publicLiveRow {
	return publicLiveRow{Stream: v.Stream, Band: v.Workspace, Host: v.Owner, Conversation: v.Stream > 0 && v.Media == 0, Key: v.Key, Replay: v.Replay, Event: v.Event, Title: v.Title, Parts: v.Parts, Date: v.Date}
}

func (s *server) publicLiveItem(ctx context.Context, key string) (publicLiveRow, bool) {
	v, _, ok := s.publicSource(ctx, key, 0)
	return projectLive(v), ok
}

func (s *server) publicLiveFor(r *http.Request, key string) (publicLiveRow, bool) {
	v, _, ok := s.publicRequest(r, key)
	row := projectLive(v)
	if ok && row.Conversation {
		row.Started, row.Stopped, row.Until, row.Recording = v.Started, v.Stopped, v.Until, v.Record
		row.ServerNow = s.now().UnixMilli()
	}
	if now := s.now().UnixMilli(); ok && v.PremiereStart > 0 && v.PremiereStart <= now && now < v.PremiereUntil {
		row.PremiereStart, row.PremiereUntil, row.ServerNow = v.PremiereStart, v.PremiereUntil, now
	}
	return row, ok
}

// A browser with a stale session or a blocked viewer does not fall back
// to the logged-out route.
func (s *server) publicRequest(r *http.Request, key string) (store.PublicLive, store.FWConfig, bool) {
	acct, ok := s.publicViewer(r)
	if !ok {
		return store.PublicLive{}, store.FWConfig{}, false
	}
	return s.publicSource(r.Context(), key, acct)
}

func (s *server) publicViewer(r *http.Request) (int64, bool) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		m, e := s.st.SessionMember(r.Context(), c.Value)
		if e != nil && !errors.Is(e, store.ErrNoMembership) || m.Account == 0 {
			return 0, false
		}
		return m.Account, true
	}
	return 0, true
}

func (s *server) publicSource(ctx context.Context, key string, acct int64) (store.PublicLive, store.FWConfig, bool) {
	var zero store.PublicLive
	if s.publicOff || len(key) != 32 {
		return zero, store.FWConfig{}, false
	}
	if _, err := hex.DecodeString(key); err != nil {
		return zero, store.FWConfig{}, false
	}
	// A kijklink (E79) plays the night's stream for whoever holds it.
	if v, c, ok, kijk := s.kijkSource(ctx, key, acct); kijk {
		return v, c, ok
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return zero, c, false
	}
	rows, err := s.st.PublicLive(ctx, 0, 0, key, !s.st.PublicAgendaOff(ctx))
	if err == nil && len(rows) == 0 {
		v, ok := s.releasedVideo(ctx, key, acct)
		return v, c, ok
	}
	if err != nil || len(rows) != 1 {
		return zero, c, false
	}
	v := rows[0]
	s.nameHomeStream(ctx, &v)
	if v.Media != 0 {
		if acct != 0 && (s.st.ReleaseBlocked(ctx, v.Workspace, acct) || s.st.BlockedBy(ctx, v.Owner, acct) || s.st.BlockedBy(ctx, acct, v.Owner) || s.st.BlockedBy(ctx, v.Uploader, acct) || s.st.BlockedBy(ctx, acct, v.Uploader)) {
			return zero, c, false
		}
		return v, c, true
	}
	b, err := s.st.LiveStream(ctx, v.Stream)
	if err != nil || b.Trial || b.Audience != "public" || !b.Rights {
		return zero, c, false
	}
	v.Started, v.Stopped, v.Until, v.Record = b.Started, b.Stopped, b.ReplayUntil, b.Record
	if !v.Replay {
		return v, c, b.State == "live" && s.mayWatch(ctx, c, b, acct)
	}
	// A replay outlives the event's start window. It does not outlive
	// the host's public permission or the term chosen when going live.
	o, err := s.broadcastOptions(ctx, c, b.Streamer, b.Event)
	return v, c, err == nil && o.Settings.Enabled && (b.Event == 0 || o.Settings.Audience == "public") && o.permitted(b.LiveSettings) && b.Record && b.State == "ended" && b.Replay != "none" && s.broadcastAudience(ctx, b, acct)
}

// No provider lookup happens on discovery or status requests. An explicit
// play action obtains a single edge URL. Never follow it here or return
// credentials, policy IDs or source metadata alongside it.
func (s *server) publicLiveGrant(r *http.Request, key, protocol string, part int) (publicLiveGrant, error) {
	var zero publicLiveGrant
	if protocol == "" {
		protocol = "HLS"
	}
	if protocol != "HLS" && protocol != "WHEP" || part < 0 {
		return zero, store.ErrBadChoice
	}
	v, c, ok := s.publicRequest(r, key)
	if !ok {
		return zero, store.ErrNotFound
	}
	if part >= v.Parts || v.Replay && protocol != "HLS" {
		return zero, store.ErrBadChoice
	}
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()
	var raw, token string
	var expires int64
	if v.Media != 0 {
		video, err := s.st.PublicFWVideo(ctx, v.Media)
		if err != nil {
			return zero, store.ErrNotFound
		}
		grant := s.videoGrant(ctx, c, video)
		raw, token, expires = grant.HLS, grant.Token, grant.Expires
	} else {
		b, err := s.st.LiveStream(ctx, v.Stream)
		if err != nil {
			return zero, store.ErrNotFound
		}
		name, play := b.Object.Name, b.Playback
		if v.Replay {
			parts, err := s.st.BroadcastParts(ctx, v.Stream)
			if err != nil {
				return zero, err
			}
			name, play = "", ""
			index := 0
			for _, p := range parts {
				if p.State != "ready" {
					continue
				}
				if index == part {
					name, play = p.Name, p.Playback
					break
				}
				index++
			}
		}
		if name == "" || play == "" {
			return zero, store.ErrNotFound
		}
		api, k, err := s.broadcastClient(ctx, c)
		if err != nil {
			return zero, err
		}
		now := time.Now()
		token, err = k.Signing.Mint(name, now)
		if err != nil {
			return zero, err
		}
		expires = now.Unix() + 300
		origin := ""
		if s.rp != nil {
			origin = s.rp.Origin
		}
		raw, err = api.Viewer(ctx, play, protocol, token, origin)
		if err != nil {
			return zero, err
		}
	}
	if raw == "" || token == "" {
		return zero, fw.Invalid
	}
	edge, err := url.Parse(raw)
	if err != nil || edge.Scheme != "https" || edge.Hostname() == "" || edge.User != nil || edge.Fragment != "" {
		return zero, fw.Invalid
	}
	q := edge.Query()
	q.Set("fwjwt", token)
	edge.RawQuery = q.Encode()
	// Permission or connector changes during the remote lookup invalidate
	// the response, including a stop followed by a switch to replay.
	after, fresh, ok := s.publicRequest(r.WithContext(ctx), key)
	if !ok || fresh.Rev != c.Rev || after != v {
		return zero, store.ErrNotFound
	}
	return publicLiveGrant{URL: edge.String(), Expires: expires, Part: part, Parts: v.Parts, Replay: v.Replay}, nil
}

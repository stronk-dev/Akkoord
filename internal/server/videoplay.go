package server

import (
	"context"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type videoGrant struct {
	Via     string `json:"via"`
	HLS     string `json:"hls,omitempty"`
	Token   string `json:"token,omitempty"`
	Expires int64  `json:"expires,omitempty"`
}

// Band and personal playback use exactly the media file's own visibility
// rule. Card visitors enter through the musician route, including its gate.
func (s *server) videoPlay(w http.ResponseWriter, r *http.Request) {
	s.resolveVideo(w, r, func() (store.Media, bool) {
		it, _, ok := s.item(w, r)
		return it, ok
	})
}

// The local source is already on the item. On any failure leave it alone.
// Never issue a new URL for a private tray, even with remote-only storage.
func (s *server) resolveVideo(w http.ResponseWriter, r *http.Request, read func() (store.Media, bool)) {
	w.Header().Set("Cache-Control", "private, no-store")
	it, ok := read()
	if !ok {
		return
	}
	if it.Kind != "video" || it.State != "ready" {
		writeErr(w, 404, "not found")
		return
	}
	if grant, ok := s.checkedVideoGrant(r.Context(), it, read); ok {
		writeJSON(w, 200, grant)
	}
}

func (s *server) checkedVideoGrant(ctx context.Context, it store.Media, read func() (store.Media, bool)) (videoGrant, bool) {
	local := videoGrant{Via: "akkoord"}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return local, true
	}
	v, ok := s.st.FWPlayable(ctx, it.ID)
	if !ok {
		return local, true
	}
	grant := s.videoGrant(ctx, c, v)
	if grant.Token == "" {
		return local, true
	}
	// A band might remove an item, a musician withdraw their card, or an
	// operator change the target while routing the request to an edge.
	current, ok := read()
	if !ok {
		return videoGrant{}, false
	}
	fresh, err := s.st.Frameworks(ctx)
	now, ok := s.st.FWPlayable(ctx, current.ID)
	if err != nil || !fresh.Ready() || c.Rev != fresh.Rev || !ok || v.ID != now.ID || v.Name != now.Name || v.Remote != now.Remote || v.Workspace != now.Workspace || v.Account != now.Account {
		return local, true
	}
	return grant, true
}

func (s *server) videoGrant(parent context.Context, c store.FWConfig, v store.FWVideo) videoGrant {
	ctx, cancel := context.WithTimeout(parent, 4*time.Second)
	defer cancel()
	api, k, err := s.videoClient(ctx, c)
	if err != nil {
		return videoGrant{}
	}
	playback, err := api.VideoPlayback(ctx, v.Remote)
	if err != nil {
		return videoGrant{}
	}
	now := time.Now()
	token, err := k.Signing.Mint(v.Name, now)
	if err != nil {
		return videoGrant{}
	}
	origin := ""
	if s.rp != nil {
		origin = s.rp.Origin
	}
	edge, err := api.Viewer(ctx, playback, "HLS", token, origin)
	if err != nil {
		return videoGrant{}
	}
	return videoGrant{Via: "frameworks", HLS: edge, Token: token, Expires: now.Unix() + 300}
}

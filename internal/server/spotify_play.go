package server

// Whole songs through the member's own Spotify (band leader's decision,
// 19 Dec 2026; DESIGN §7.0c). The embedded iFrame player plays whole tracks
// only where the browser lets Spotify's frame use its login cookie; with a
// linked account Akkoord plays them two other ways, chosen in the browser
// (web/src/app/spotifyplay.ts):
//
//   - the Web Playback SDK (sdk.scdn.co): this page becomes a Spotify
//     Connect device. The SDK asks the page for an access token; the page
//     gets a short-lived one from GET /api/spotify/play/token.
//   - Spotify Connect remote control: the server starts, pauses and seeks
//     the track on the member's own active Spotify device, and reads its
//     position while it plays.
//
// Calls to Spotify happen only when the member acts (play, pause, seek, the
// position while playing, and opening the device list or picking a device). They carry a track id that is in one of the
// band's songs, a position and a device id; never lyrics, chords, band or
// member data. Nothing from Spotify's answers is stored: device names and
// ids go back to the page and are forgotten.
//
//	GET /api/spotify/play/token           this member's access token (no-store) → {access_token, expires_in}
//	PUT /api/spotify/player/play {track, position_ms, device_id?}
//	PUT /api/spotify/player/resume {device_id?}
//	PUT /api/spotify/player/pause {device_id?}
//	PUT /api/spotify/player/seek {position_ms, device_id?}
//	GET /api/spotify/player               → {active, playing, position_ms, duration_ms, track, device, name, artists}
//	GET /api/spotify/player/devices       → {devices: [{id, name, type, active, restricted}]}
//	PUT /api/spotify/player/transfer {device_id, play}  move playback to that device
//
// name and artists are the playing track as Spotify names it: the dock shows
// them beside Spotify's logo while it plays (Developer Policy II.4.2, II.5;
// web/src/app/spotifybrand.ts) and forgets them, like the device name.
// Cover art is not passed on: showing it would make the browser ask
// Spotify's image host, which AGENTS rule 5 does not allow.

import (
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// scopesPlay: what whole songs need, asked together when first used.
var scopesPlay = []string{scopeStreaming, "user-read-email", "user-read-private", "user-modify-playback-state", "user-read-playback-state"}

func hasPlayScopes(scopes string) bool {
	for _, s := range scopesPlay {
		if !hasScope(scopes, s) {
			return false
		}
	}
	return true
}

var spotifyDeviceID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func (s *server) spotifyPlayRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/spotify/play/token", s.auth(s.spotifyPlayToken))
	mux.Handle("PUT /api/spotify/player/{cmd}", s.auth(s.spotifyPlayerCommand))
	mux.Handle("GET /api/spotify/player", s.auth(s.spotifyPlayerState))
	mux.Handle("GET /api/spotify/player/devices", s.auth(s.spotifyPlayerDevices))
}

// spotifyPlayReady: the feature is on and this member granted whole songs.
func (s *server) spotifyPlayReady(w http.ResponseWriter, r *http.Request) (int64, bool) {
	ctx := r.Context()
	if c, _ := s.spotifyConfig(ctx); !c.On {
		writeErr(w, 404, "not found")
		return 0, false
	}
	acct := member(r).Account
	row := s.spotifyRow(ctx, acct)
	if !row.linked {
		writeJSON(w, 409, map[string]any{"error": "not linked", "relink": true})
		return 0, false
	}
	if !hasPlayScopes(row.scopes) {
		writeJSON(w, 409, map[string]any{"error": "needs consent", "consent": true})
		return 0, false
	}
	return acct, true
}

// spotifyPlayToken hands the member's own session a short-lived access
// token for the Web Playback SDK. Never cached, never logged; the refresh
// token stays here.
func (s *server) spotifyPlayToken(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Pragma", "no-cache")
	acct, ok := s.spotifyPlayReady(w, r)
	if !ok {
		return
	}
	tok, err := s.spotifyBearer(r.Context(), acct, false)
	if err != nil {
		s.spotifyFailed(w, acct, err)
		return
	}
	s.spotify.mu.Lock()
	left := int(time.Until(s.spotify.access[acct].until).Seconds())
	s.spotify.mu.Unlock()
	writeJSON(w, 200, map[string]any{"access_token": tok, "expires_in": max(0, left)})
}

type playerCmd struct {
	Track    string `json:"track"`
	Position *int64 `json:"position_ms"`
	Device   string `json:"device_id"`
	Play     bool   `json:"play"`
}

func (s *server) spotifyPlayerCommand(w http.ResponseWriter, r *http.Request) {
	acct, ok := s.spotifyPlayReady(w, r)
	if !ok {
		return
	}
	var p playerCmd
	if !decodeLookup(w, r, &p) {
		return
	}
	if p.Device != "" && !spotifyDeviceID.MatchString(p.Device) || p.Position != nil && (*p.Position < 0 || *p.Position > 24*3600*1000) {
		writeErr(w, 400, "invalid request")
		return
	}
	q := url.Values{}
	if p.Device != "" {
		q.Set("device_id", p.Device)
	}
	var method, path string
	var body any
	switch r.PathValue("cmd") {
	case "play":
		// Only a track that is in one of this band's songs.
		if !spotifyTrackID.MatchString(p.Track) || !s.bandHasTrack(r, p.Track) {
			writeErr(w, 404, "unknown track")
			return
		}
		pos := int64(0)
		if p.Position != nil {
			pos = *p.Position
		}
		method, path, body = "PUT", "/v1/me/player/play", map[string]any{"uris": []string{"spotify:track:" + p.Track}, "position_ms": pos}
	case "resume":
		method, path = "PUT", "/v1/me/player/play"
	case "pause":
		method, path = "PUT", "/v1/me/player/pause"
	case "transfer":
		// Transfer Playback: only the picked device, and whether it plays on.
		if p.Device == "" {
			writeErr(w, 400, "invalid request")
			return
		}
		q.Del("device_id")
		method, path, body = "PUT", "/v1/me/player", map[string]any{"device_ids": []string{p.Device}, "play": p.Play}
	case "seek":
		if p.Position == nil {
			writeErr(w, 400, "invalid request")
			return
		}
		q.Set("position_ms", strconv.FormatInt(*p.Position, 10))
		method, path = "PUT", "/v1/me/player/seek"
	default:
		writeErr(w, 404, "not found")
		return
	}
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	if _, err := s.spotifyCall(r.Context(), acct, method, path, body, nil); err != nil {
		s.spotifyFailed(w, acct, err)
		return
	}
	w.WriteHeader(204)
}

// bandHasTrack: the track id is in the current text of a song of this band.
func (s *server) bandHasTrack(r *http.Request, track string) bool {
	ws := member(r).Workspace.ID
	if ws == 0 {
		return false
	}
	var one int
	return s.st.DB.QueryRowContext(r.Context(), `SELECT 1 FROM songs s JOIN revisions v ON v.id = s.head_revision_id
 WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND instr(v.body, ?) > 0 LIMIT 1`, ws, track).Scan(&one) == nil
}

// spotifyPlayerState: what plays on the member's active device, reduced to
// what the play-along clock needs and the device's name for the dock.
func (s *server) spotifyPlayerState(w http.ResponseWriter, r *http.Request) {
	acct, ok := s.spotifyPlayReady(w, r)
	if !ok {
		return
	}
	var st struct {
		Playing  bool  `json:"is_playing"`
		Progress int64 `json:"progress_ms"`
		Device   *struct {
			Name string `json:"name"`
			Type string `json:"type"`
		} `json:"device"`
		Item *struct {
			ID       string `json:"id"`
			Duration int64  `json:"duration_ms"`
			Name     string `json:"name"`
			Artists  []struct {
				Name string `json:"name"`
			} `json:"artists"`
		} `json:"item"`
	}
	code, err := s.spotifyCall(r.Context(), acct, "GET", "/v1/me/player", nil, &st)
	if err != nil {
		s.spotifyFailed(w, acct, err)
		return
	}
	if code == 204 || st.Device == nil {
		writeJSON(w, 200, map[string]any{"active": false})
		return
	}
	out := map[string]any{"active": true, "playing": st.Playing, "position_ms": st.Progress, "device": shortName(st.Device.Name), "device_type": strings.ToLower(st.Device.Type)}
	if st.Item != nil {
		out["track"], out["duration_ms"] = st.Item.ID, st.Item.Duration
		if n := shortName(st.Item.Name); n != "" {
			out["name"] = n
		}
		var who []string
		for _, a := range st.Item.Artists {
			if n := shortName(a.Name); n != "" && len(who) < 8 {
				who = append(who, n)
			}
		}
		if len(who) > 0 {
			out["artists"] = who
		}
	}
	writeJSON(w, 200, out)
}

// spotifyPlayerDevices lists the member's own open Spotify apps, live, for
// the device picker in the dock: what the picker needs and nothing more.
// Spotify's answer is not kept; ids that the player commands would refuse
// are left out.
func (s *server) spotifyPlayerDevices(w http.ResponseWriter, r *http.Request) {
	acct, ok := s.spotifyPlayReady(w, r)
	if !ok {
		return
	}
	var st struct {
		Devices []struct {
			ID         *string `json:"id"`
			Name       string  `json:"name"`
			Type       string  `json:"type"`
			Active     bool    `json:"is_active"`
			Restricted bool    `json:"is_restricted"`
		} `json:"devices"`
	}
	if _, err := s.spotifyCall(r.Context(), acct, "GET", "/v1/me/player/devices", nil, &st); err != nil {
		s.spotifyFailed(w, acct, err)
		return
	}
	out := []map[string]any{}
	for _, d := range st.Devices {
		if d.ID == nil || !spotifyDeviceID.MatchString(*d.ID) || len(out) == 20 {
			continue
		}
		out = append(out, map[string]any{"id": *d.ID, "name": shortName(d.Name), "type": strings.ToLower(d.Type), "active": d.Active, "restricted": d.Restricted})
	}
	writeJSON(w, 200, map[string]any{"devices": out})
}

// shortName: a device, track or artist name for the dock, printable and short.
func shortName(n string) string {
	m := []rune(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, n))
	if len(m) > 60 {
		m = m[:60]
	}
	return string(m)
}

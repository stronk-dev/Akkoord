package server

// Naar Spotify: a setlist, or the member's werklijst, as a private playlist
// in the member's own Spotify account (DESIGN §7.0c). The server resolves the
// songs' Spotify track links itself and never takes track ids from the
// client. Spotify receives the playlist name the member saw, a fixed
// description and track URIs already in the band's songs; nothing else.
//
//	GET  /api/spotify/playlist?kind=setlist&id=N|kind=werklijst  what would be sent, the playlist made before
//	POST /api/spotify/playlist {kind, id, name, new}              make or update; → {id, url, count} or {relink|consent|gone|…}
//	POST /api/spotify/playlist/share {id, shared}                 Deel met de band: the member's set playlist on the set, or off it
//	GET  /api/spotify/playlist/shared?id=N                        the playlists members shared on this set, for every member

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A song's Spotify track: the first open.spotify.com/track link on a line of
// its own or after a link key (song.meta.link, web/src/song/parse.ts).
// Album, playlist and episode links do not count: a playlist holds tracks.
var spotifyLine = regexp.MustCompile(`(?i)^\s*(?:(?:link|links|url|spotify|youtube|luister|listen)\s*:\s*)?(https?://\S+)\s*$`)
var spotifyTrackID = regexp.MustCompile(`^[A-Za-z0-9]{10,40}$`)

func spotifyTrackOf(body string) string {
	for _, line := range strings.Split(body, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "[") {
			break // the header ends at the first section
		}
		m := spotifyLine.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		u, err := url.Parse(m[1])
		if err != nil || u.User != nil || strings.TrimPrefix(u.Hostname(), "www.") != "open.spotify.com" {
			continue
		}
		var parts []string
		for _, p := range strings.Split(u.Path, "/") {
			if p != "" && p != "embed" && !strings.HasPrefix(p, "intl-") {
				parts = append(parts, p)
			}
		}
		if len(parts) >= 2 && parts[0] == "track" && spotifyTrackID.MatchString(parts[1]) {
			return parts[1]
		}
	}
	return ""
}

type playlistSong struct {
	Song  int64  `json:"song"`
	Title string `json:"title"`
	Track string `json:"track"` // "" when the song has no Spotify track link
	// Reserve: the evening's Achter de hand (M44), after the set's songs.
	Reserve bool `json:"reserve,omitempty"`
}

type playlistList struct {
	kind  string
	id    int64
	name  string // the default playlist name
	songs []playlistSong
}

// spotifyList resolves the list in the member's own band, or ErrNotFound.
func (s *server) spotifyList(ctx context.Context, m store.Member, kind string, id int64) (playlistList, error) {
	out := playlistList{kind: kind, id: id}
	var ids, extra []int64
	switch kind {
	case "setlist":
		sl, err := s.st.Setlist(ctx, m.Workspace.ID, id)
		if err != nil {
			return out, err
		}
		var b setBody
		if err := json.Unmarshal(sl.Body, &b); err != nil {
			return out, err
		}
		onSet := map[int64]bool{}
		for _, it := range b.Items {
			if it.Song <= 0 {
				continue
			}
			ids = append(ids, it.Song)
			onSet[it.Song] = true
		}
		// The evening's Achter de hand (M44, A2 BC-9): the band's list with the
		// set's own adds, minus its leave-outs and the songs on the set.
		band, err := s.st.Reserve(ctx, m.Workspace.ID)
		if err != nil {
			return out, err
		}
		skip := map[int64]bool{}
		if b.Reserve != nil {
			for _, id := range b.Reserve.Skip {
				skip[id] = true
			}
		}
		for _, r := range band {
			if !skip[r.Song] && !onSet[r.Song] {
				onSet[r.Song] = true
				extra = append(extra, r.Song)
			}
		}
		if b.Reserve != nil {
			for _, id := range b.Reserve.Add {
				if !onSet[id] {
					onSet[id] = true
					extra = append(extra, id)
				}
			}
		}
		name := strings.TrimSpace(sl.Name)
		if name == "" {
			name = "Setlijst"
		}
		out.name = "Akkoord · " + name
		if d, err := time.Parse("2006-01-02", b.Date); err == nil {
			out.name += " · " + strconv.Itoa(d.Day()) + " " + monthsShort[d.Month()-1]
		}
	case "werklijst":
		out.id = m.ID
		rows, err := s.st.DB.QueryContext(ctx, `SELECT song_id FROM work_items WHERE member_id=? AND workspace_id=? AND done_at IS NULL AND song_id IS NOT NULL ORDER BY learn_list IS NULL, pos, id`, m.ID, m.Workspace.ID)
		if err != nil {
			return out, err
		}
		seen := map[int64]bool{}
		for rows.Next() {
			var sid int64
			if rows.Scan(&sid) == nil && !seen[sid] {
				seen[sid] = true
				ids = append(ids, sid)
			}
		}
		rows.Close()
		out.name = "Akkoord · Werklijst"
	default:
		return out, store.ErrNotFound
	}
	var reserve []playlistSong
	for i, sid := range append(ids, extra...) {
		doc, err := s.st.Song(ctx, m.Workspace.ID, sid)
		if errors.Is(err, store.ErrNotFound) {
			continue
		}
		if err != nil {
			return out, err
		}
		p := playlistSong{Song: sid, Title: doc.Title, Track: spotifyTrackOf(doc.Body)}
		if i < len(ids) {
			out.songs = append(out.songs, p)
		} else if doc.Status != store.StatusNietMeer {
			p.Reserve = true
			reserve = append(reserve, p)
		}
	}
	// By title, as under the set (reserve.ts evening).
	slices.SortStableFunc(reserve, func(a, b playlistSong) int {
		return strings.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title))
	})
	out.songs = append(out.songs, reserve...)
	if out.songs == nil {
		out.songs = []playlistSong{}
	}
	return out, nil
}

func (l playlistList) tracks() []string {
	var t []string
	for _, s := range l.songs {
		if s.Track != "" {
			t = append(t, s.Track)
		}
	}
	return t
}

type madePlaylist struct {
	ID     string   `json:"id"`
	URL    string   `json:"url"`
	Tracks []string `json:"tracks"`
	At     int64    `json:"updated_at"`
	Shared bool     `json:"shared"` // on the set for the band (Deel met de band)
}

func (s *server) madePlaylist(ctx context.Context, acct int64, kind string, id int64) *madePlaylist {
	var p madePlaylist
	var tracks string
	if s.st.DB.QueryRowContext(ctx, `SELECT playlist_id, tracks, updated_at, shared_at IS NOT NULL FROM provider_playlists WHERE account_id=? AND provider='spotify' AND list_kind=? AND list_id=?`,
		acct, kind, id).Scan(&p.ID, &tracks, &p.At, &p.Shared) != nil {
		return nil
	}
	p.URL, p.Tracks = "https://open.spotify.com/playlist/"+p.ID, strings.Fields(tracks)
	if p.Tracks == nil {
		p.Tracks = []string{}
	}
	return &p
}

func listRequest(kind, rawID string) (string, int64, bool) {
	if kind == "werklijst" {
		return kind, 0, true
	}
	id, err := strconv.ParseInt(rawID, 10, 64)
	return kind, id, kind == "setlist" && err == nil && id > 0
}

func (s *server) spotifyPlaylistPreview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if c, _ := s.spotifyConfig(ctx); !c.On {
		writeErr(w, 404, "not found")
		return
	}
	kind, id, ok := listRequest(r.URL.Query().Get("kind"), r.URL.Query().Get("id"))
	if !ok {
		writeErr(w, 400, "bad list")
		return
	}
	m := member(r)
	l, err := s.spotifyList(ctx, m, kind, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"name": l.name, "songs": l.songs, "state": s.spotifyState(ctx, m.Account),
		"playlist": s.madePlaylist(ctx, m.Account, l.kind, l.id)})
}

func (s *server) spotifyPlaylistSave(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if c, _ := s.spotifyConfig(ctx); !c.On {
		writeErr(w, 404, "not found")
		return
	}
	var req struct {
		Kind string `json:"kind"`
		ID   int64  `json:"id"`
		Name string `json:"name"`
		New  bool   `json:"new"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	kind, id, ok := listRequest(req.Kind, strconv.FormatInt(req.ID, 10))
	if !ok {
		writeErr(w, 400, "bad list")
		return
	}
	m := member(r)
	// The list first: no Spotify call for a list this member cannot open.
	l, err := s.spotifyList(ctx, m, kind, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	tracks := l.tracks()
	if len(tracks) == 0 {
		writeJSON(w, 400, map[string]any{"error": "no spotify tracks", "empty": true})
		return
	}
	row := s.spotifyRow(ctx, m.Account)
	if !row.linked {
		writeJSON(w, 409, map[string]any{"error": "not linked", "relink": true})
		return
	}
	if !hasScope(row.scopes, scopePlaylists) {
		writeJSON(w, 409, map[string]any{"error": "needs consent", "consent": true})
		return
	}
	name := cleanName(req.Name, 100)
	if name == "" {
		name = l.name
	}
	acct := m.Account
	made := s.madePlaylist(ctx, acct, l.kind, l.id)
	created := false
	pid := ""
	// What Spotify says about the profile flag: from the GET for an update,
	// from the create answer for a new one (verified below).
	public, verified := false, false
	if made != nil && !req.New {
		// Still there? A playlist removed in Spotify asks before a new one.
		var p struct {
			Public *bool `json:"public"`
		}
		if _, err := s.spotifyCall(ctx, acct, "GET", "/v1/playlists/"+url.PathEscape(made.ID)+"?fields=id,public", nil, &p); err != nil {
			s.spotifyFailed(w, acct, err)
			return
		}
		pid = made.ID
		public, verified = p.Public != nil && *p.Public, p.Public != nil
	} else {
		var p struct {
			ID     string `json:"id"`
			Public *bool  `json:"public"`
		}
		if _, err := s.spotifyCall(ctx, acct, "POST", "/v1/me/playlists", map[string]any{"name": name, "public": false, "description": "Gemaakt met Akkoord"}, &p); err != nil {
			s.spotifyFailed(w, acct, err)
			return
		}
		if !spotifyTrackID.MatchString(p.ID) {
			s.spotifyFailed(w, acct, spDown)
			return
		}
		pid, created = p.ID, true
		public = p.Public != nil && *p.Public
	}
	// Replace with the first hundred, then add the rest in hundreds.
	path := "/v1/playlists/" + url.PathEscape(pid) + "/items"
	for i := 0; i < len(tracks); i += 100 {
		uris := []string{}
		for _, t := range tracks[i:min(i+100, len(tracks))] {
			uris = append(uris, "spotify:track:"+t)
		}
		method := "POST"
		if i == 0 {
			method = "PUT"
		}
		if _, err := s.spotifyCall(ctx, acct, method, path, map[string]any{"uris": uris}, nil); err != nil {
			s.spotifyFailed(w, acct, err)
			return
		}
	}
	now := time.Now().Unix()
	if _, err := s.st.DB.ExecContext(ctx, `INSERT INTO provider_playlists(account_id,provider,list_kind,list_id,playlist_id,tracks,updated_at)
 VALUES(?,'spotify',?,?,?,?,?) ON CONFLICT(account_id,provider,list_kind,list_id) DO UPDATE SET playlist_id=excluded.playlist_id,
 tracks=excluded.tracks, updated_at=excluded.updated_at`, acct, l.kind, l.id, pid, strings.Join(tracks, " "), now); err != nil {
		serverErr(w, err)
		return
	}
	listed := s.spotifyOffProfile(ctx, acct, pid, public, verified)
	slog.Info("spotify playlist saved", "account", acct, "kind", l.kind, "tracks", len(tracks), "created", created, "on_profile", listed)
	writeJSON(w, 200, map[string]any{"id": pid, "url": "https://open.spotify.com/playlist/" + pid, "count": len(tracks), "created": created, "profile": listed})
}

// spotifyPlaylistShare is Deel met de band: the member puts the playlist
// Akkoord made for this set on the set, or takes it off. No Spotify call:
// the playlist exists in the member's account and anyone with its link can
// open it (Spotify's rule, said in the sheet). Only a set: a werklijst is
// the member's own and goes to the group app through Delen alone.
func (s *server) spotifyPlaylistShare(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if c, _ := s.spotifyConfig(ctx); !c.On {
		writeErr(w, 404, "not found")
		return
	}
	var req struct {
		ID     int64 `json:"id"`
		Shared bool  `json:"shared"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.ID <= 0 {
		writeErr(w, 400, "bad list")
		return
	}
	m := member(r)
	if _, err := s.st.Setlist(ctx, m.Workspace.ID, req.ID); errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	var at any
	if req.Shared {
		at = time.Now().Unix()
	}
	res, err := s.st.DB.ExecContext(ctx, `UPDATE provider_playlists SET shared_at=? WHERE account_id=? AND provider='spotify' AND list_kind='setlist' AND list_id=?`,
		at, m.Account, req.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSON(w, 409, map[string]any{"error": "no playlist", "none": true})
		return
	}
	slog.Info("spotify playlist shared", "account", m.Account, "shared", req.Shared)
	writeJSON(w, 200, map[string]any{"shared": req.Shared})
}

type sharedPlaylist struct {
	URL   string `json:"url"`
	By    string `json:"by"`
	Mine  bool   `json:"mine"`
	At    int64  `json:"updated_at"`
	Stale bool   `json:"stale"` // the set's tracks differ from the ones last sent
}

// spotifyPlaylistShared lists the playlists members of this band shared on
// the set, for every member who can open the set, linked or not. Nothing is
// kept up to date by hand: stale is derived from the set as it is now and
// the tracks the sharer last sent, and a share disappears with the sharer's
// playlist row (unlink, ended link, deletion) or membership.
func (s *server) spotifyPlaylistShared(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id, err := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "bad list")
		return
	}
	out := []sharedPlaylist{}
	if c, _ := s.spotifyConfig(ctx); !c.On {
		writeJSON(w, 200, out)
		return
	}
	m := member(r)
	l, err := s.spotifyList(ctx, m, "setlist", id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	now := strings.Join(l.tracks(), " ")
	rows, err := s.st.DB.QueryContext(ctx, `SELECT p.playlist_id, p.tracks, p.updated_at, p.account_id,
 (SELECT mm.display_name FROM members mm WHERE mm.account_id=p.account_id AND mm.workspace_id=? AND mm.removed_at IS NULL ORDER BY mm.id LIMIT 1)
 FROM provider_playlists p WHERE p.provider='spotify' AND p.list_kind='setlist' AND p.list_id=? AND p.shared_at IS NOT NULL
 ORDER BY p.updated_at DESC`, m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var pid, tracks string
		var at, acct int64
		var by *string
		if err := rows.Scan(&pid, &tracks, &at, &acct, &by); err != nil {
			serverErr(w, err)
			return
		}
		if by == nil || !spotifyTrackID.MatchString(pid) {
			continue // no longer in this band
		}
		out = append(out, sharedPlaylist{URL: "https://open.spotify.com/playlist/" + pid, By: *by, Mine: acct == m.Account, At: at, Stale: tracks != now})
	}
	if err := rows.Err(); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, out)
}

// spotifyOffProfile keeps a playlist Akkoord made off the member's Spotify
// profile and reports whether Spotify still lists it there. The Web API's
// `public` flag is the profile listing ("Toevoegen aan profiel"), not who
// can open the playlist: anyone with the link can, and only the Spotify app
// makes a playlist private ("Privé maken"). Spotify has been seen to answer
// `public: true` despite `public: false` on create, so the flag is read back
// (Get Playlist, fields=public), set with Change Playlist Details when it is
// on, and read back once more. Nothing of the answers is kept. A failure here
// never undoes the saved playlist: the member is told to check instead.
// public: what Spotify last said; verified: that came from a Get Playlist.
func (s *server) spotifyOffProfile(ctx context.Context, acct int64, pid string, public, verified bool) bool {
	path := "/v1/playlists/" + url.PathEscape(pid)
	read := func() (bool, bool) {
		var p struct {
			Public *bool `json:"public"`
		}
		if _, err := s.spotifyCall(ctx, acct, "GET", path+"?fields=public", nil, &p); err != nil || p.Public == nil {
			return false, false
		}
		return *p.Public, true
	}
	if !public && !verified {
		got, ok := read()
		if !ok {
			return false // the save stands; nothing says it is listed
		}
		public = got
	}
	if !public {
		return false
	}
	if _, err := s.spotifyCall(ctx, acct, "PUT", path, map[string]any{"public": false}, nil); err != nil {
		slog.Info("spotify playlist still on profile", "account", acct, "step", "details")
		return true
	}
	got, ok := read()
	return !ok || got
}

// spotifyFailed answers with what the member can do; never Spotify's text.
func (s *server) spotifyFailed(w http.ResponseWriter, acct int64, err error) {
	var e errSpotify
	if !errors.As(err, &e) {
		e = spDown
	}
	slog.Info("spotify call failed", "account", acct, "cause", string(e))
	code := map[errSpotify]int{spRelink: 409, spConsent: 409, spGone: 409, spPlek: 403, spQuota: 429, spDevice: 409, spPremium: 403, spOwner: 403, spRefused: 403}[e]
	if code == 0 {
		code = 502
	}
	writeJSON(w, code, map[string]any{"error": string(e), string(e): true})
}

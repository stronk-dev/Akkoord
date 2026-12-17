package server

import (
	"context"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

type lookupQuery struct {
	Artist, Title, URL, ISRC string
	Selected                 bool
	Duration                 float64
	Deezer                   int64
}
type lookupResult struct {
	Title    string `json:"title"`
	Artist   string `json:"artist"`
	Source   string `json:"source"`
	Album    string `json:"album,omitempty"`
	Duration int    `json:"duration,omitempty"`
	Year     int    `json:"year,omitempty"`
	ISRC     string `json:"isrc,omitempty"`
	Deezer   int64  `json:"deezer,omitempty"`
	Spotify  string `json:"spotify,omitempty"`
	YouTube  string `json:"youtube,omitempty"`
	Cover    string `json:"cover,omitempty"`
	Art      string `json:"art,omitempty"`
}
type lookupResponse struct {
	Results  []lookupResult `json:"results"`
	Warnings []string       `json:"warnings,omitempty"`
}

var validISRC = regexp.MustCompile(`^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$`)
var videoCode = regexp.MustCompile(`^[a-zA-Z0-9_-]{11}$`)
var trackCode = regexp.MustCompile(`^[a-zA-Z0-9]{22}$`)

// Return IDs only, so no pasted link, playlist, private token or unrelated
// MusicBrainz relationship can turn into an arbitrary outbound request.
func lookupIDs(raw string) (spotify, youtube string) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil {
		return
	}
	switch strings.ToLower(u.Host) {
	case "open.spotify.com":
		if id, ok := strings.CutPrefix(u.Path, "/track/"); ok && trackCode.MatchString(id) {
			spotify = id
		}
	case "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be":
		var id string
		if u.Host == "youtu.be" {
			id = strings.TrimPrefix(u.Path, "/")
		} else if u.Path == "/watch" {
			id = u.Query().Get("v")
		}
		if videoCode.MatchString(id) {
			youtube = id
		}
	}
	return
}
func trackLink(id string) string {
	if trackCode.MatchString(id) {
		return "https://open.spotify.com/track/" + id
	}
	return ""
}
func videoLink(id string) string {
	if videoCode.MatchString(id) {
		return "https://www.youtube.com/watch?v=" + id
	}
	return ""
}

func lookupText(s string) string { return strings.Join(strings.Fields(s), " ") }
func lookupMatch(a, b string) bool {
	norm := func(s string) string {
		return strings.Map(func(r rune) rune {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				return unicode.ToLower(r)
			}
			return -1
		}, s)
	}
	left := norm(a)
	return left != "" && left == norm(b)
}
func (q lookupQuery) valid() bool {
	if q.URL != "" {
		a, b := lookupIDs(q.URL)
		return len(q.URL) <= 2048 && (a != "" || b != "") && q.Title == "" && q.Artist == "" && !q.Selected && q.ISRC == "" && q.Deezer == 0
	}
	for _, v := range []string{q.Title, q.Artist} {
		if utf8.RuneCountInString(v) > 160 || strings.IndexFunc(v, unicode.IsControl) >= 0 || strings.Contains(v, "://") {
			return false
		}
	}
	return strings.TrimSpace(q.Title) != "" && (q.ISRC == "" || validISRC.MatchString(q.ISRC)) &&
		q.Deezer >= 0 && q.Deezer < 1<<53 && q.Duration >= 0 && q.Duration <= 86400 && (q.Selected || q.ISRC == "" && q.Deezer == 0)
}

func (s *server) songLookupRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/admin/song-lookup", s.adminOnly(s.adminSongLookup))
	mux.Handle("PUT /api/admin/song-lookup", s.adminOnly(s.adminSongLookup))
	// An independent bucket keeps a band search from spending sign-in attempts.
	var requests postLimit
	slots := make(chan struct{}, 6)
	providers := &lookupClient{}
	mux.Handle("POST /api/song-lookup", s.auth(func(w http.ResponseWriter, r *http.Request) {
		var q lookupQuery
		if !decodeLookup(w, r, &q) {
			return
		}
		if !q.valid() {
			writeErr(w, 400, "invalid recording query")
			return
		}
		q.Title, q.Artist = lookupText(q.Title), lookupText(q.Artist)
		if !requests.allow(member(r).Account) {
			writeErr(w, 429, "slow down")
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			writeErr(w, 429, "lookup busy")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 13*time.Second)
		defer cancel()
		writeJSON(w, 200, s.findSong(ctx, providers, q))
	}))
}

func (s *server) findSong(ctx context.Context, c *lookupClient, q lookupQuery) lookupResponse {
	out := lookupResponse{Results: []lookupResult{}}
	track, video := lookupIDs(q.URL)
	// Exact catalogue hits short-circuit external discovery. A selected
	// recording can still request missing links and art explicitly.
	if !q.Selected && video == "" {
		for _, row := range s.catalogueResults(ctx, q.Artist, q.Title, track) {
			if track != "" || lookupMatch(row.Artist, q.Artist) && lookupMatch(row.Title, q.Title) {
				out.Results = append(out.Results, lookupResult{Title: row.Title, Artist: row.Artist, Source: row.Source, ISRC: row.ISRC, Spotify: row.Spotify, YouTube: row.YouTube, Duration: row.Duration})
				if len(out.Results) >= 5 {
					break
				}
			}
		}
		if len(out.Results) > 0 {
			return out
		}
	}
	keys, _, err := s.lookupKeys(ctx)
	if err != nil {
		out.Warnings = append(out.Warnings, "Zoekinstellingen niet beschikbaar.")
		keys = songLookupKeys{}
	}
	if !s.st.CatalogueNonCommercial(ctx) {
		keys.SpotifyID = ""
		keys.Deezer = false
	}
	if video != "" {
		if item, ok := c.oEmbed(ctx, video); ok {
			out.Results = append(out.Results, item)
		} else {
			out.Warnings = append(out.Warnings, "YouTube kon deze video niet herkennen.")
		}
	} else if track != "" {
		if keys.SpotifyID != "" {
			out.Results, _ = c.spotify(ctx, keys, q, track)
		}
		if len(out.Results) == 0 {
			if item, ok := c.bySpotify(ctx, track); ok {
				out.Results = append(out.Results, item)
			} else {
				out.Warnings = append(out.Warnings, "Geen gegevens bij deze Spotify-link gevonden.")
			}
		}
	} else if q.Selected {
		out = c.selected(ctx, q, keys, s.spendYouTube)
	} else {
		out = c.search(ctx, q, keys)
	}
	return out
}

func (q lookupQuery) score(r lookupResult) int {
	score := 0
	if lookupMatch(q.Title, r.Title) {
		score += 20
	}
	if lookupMatch(q.Artist, r.Artist) {
		score += 40
	}
	if r.ISRC != "" {
		score += 4
	}
	if r.Spotify != "" || r.YouTube != "" {
		score += 8
	}
	if r.Duration > 0 {
		score++
	}
	return score
}

func sameLookup(a, b lookupResult) bool {
	if !lookupMatch(a.Artist, b.Artist) || !lookupMatch(a.Title, b.Title) {
		return false
	}
	if a.ISRC != "" && b.ISRC != "" {
		return a.ISRC == b.ISRC
	}
	return a.Duration > 0 && b.Duration > 0 && a.Duration-b.Duration <= 2 && b.Duration-a.Duration <= 2 && lookupMatch(a.Album, b.Album)
}

func (c *lookupClient) search(ctx context.Context, q lookupQuery, k songLookupKeys) lookupResponse {
	type source struct {
		name string
		call func() ([]lookupResult, error)
		rows []lookupResult
		err  error
	}
	providers := []source{
		{name: "iTunes", call: func() ([]lookupResult, error) { return c.itunes(ctx, q) }},
		{name: "MusicBrainz", call: func() ([]lookupResult, error) { return c.mbSearch(ctx, q) }},
	}
	if k.Deezer {
		providers = append(providers, source{name: "Deezer", call: func() ([]lookupResult, error) { return c.deezer(ctx, q) }})
	}
	if k.SpotifyID != "" {
		providers = append(providers, source{name: "Spotify", call: func() ([]lookupResult, error) { return c.spotify(ctx, k, q, "") }})
	}
	// The fixed list bounds fan-out. Merge in deterministic order even when
	// MusicBrainz and a commercial catalogue answer at different speeds.
	done := make(chan struct{}, len(providers))
	for i := range providers {
		go func() { p := &providers[i]; p.rows, p.err = p.call(); done <- struct{}{} }()
	}
	for range providers {
		<-done
	}
	var rows []lookupResult
	out := lookupResponse{Results: []lookupResult{}}
	for _, p := range providers {
		if p.err != nil {
			out.Warnings = append(out.Warnings, p.name+" tijdelijk niet beschikbaar.")
			continue
		}
		for _, r := range p.rows {
			r.Title, r.Artist, r.Album = lookupText(r.Title), lookupText(r.Artist), lookupText(r.Album)
			if r.Title == "" || r.Artist == "" || utf8.RuneCountInString(r.Title) > 160 || utf8.RuneCountInString(r.Artist) > 160 || len(r.Album) > 800 {
				continue
			}
			if !validISRC.MatchString(r.ISRC) {
				r.ISRC = ""
			}
			if r.Duration < 0 || r.Duration > 86400 {
				r.Duration = 0
			}
			rows = append(rows, r)
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return q.score(rows[i]) > q.score(rows[j]) })
next:
	for _, r := range rows {
		for _, prev := range out.Results {
			if sameLookup(prev, r) {
				continue next
			}
		}
		out.Results = append(out.Results, r)
		if len(out.Results) == 5 {
			break
		}
	}
	return out
}

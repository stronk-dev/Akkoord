package server

import (
	"context"
	"encoding/base64"
	"html"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"
)

func releaseYear(date string) int {
	if len(date) < 4 {
		return 0
	}
	y, _ := strconv.Atoi(date[:4])
	if y < 1000 || y > 2999 {
		return 0
	}
	return y
}

func (c *lookupClient) itunes(ctx context.Context, q lookupQuery) ([]lookupResult, error) {
	var resp struct {
		Results []struct {
			TrackName, ArtistName, CollectionName, ReleaseDate string
			TrackTimeMillis                                    int
		}
	}
	params := url.Values{"term": {strings.TrimSpace(q.Artist + " " + q.Title)}, "entity": {"song"}, "limit": {"10"}}
	err := c.json(ctx, "https://itunes.apple.com/search", params, nil, &resp)
	var rows []lookupResult
	for _, r := range resp.Results {
		// Apple artwork and audio previews are promotional assets. Never proxy them.
		rows = append(rows, lookupResult{Source: "iTunes", Title: r.TrackName, Artist: r.ArtistName, Album: r.CollectionName, Year: releaseYear(r.ReleaseDate), Duration: (r.TrackTimeMillis + 500) / 1000})
	}
	return rows, err
}

type deezerTrack struct {
	ID          int64
	Title, ISRC string
	Duration    int
	Artist      struct{ Name string }
	Album       struct{ Title string }
	ReleaseDate string `json:"release_date"`
}

func (c *lookupClient) deezer(ctx context.Context, q lookupQuery) ([]lookupResult, error) {
	var resp struct {
		Data  []deezerTrack
		Error any
	}
	params := url.Values{"q": {strings.TrimSpace(q.Artist + " " + q.Title)}, "limit": {"10"}}
	err := c.json(ctx, "https://api.deezer.com/search/track", params, nil, &resp)
	if resp.Error != nil {
		return nil, errProvider
	}
	var rows []lookupResult
	for _, r := range resp.Data {
		if r.ID <= 0 || r.ID >= 1<<53 {
			continue
		}
		rows = append(rows, lookupResult{Source: "Deezer", Title: r.Title, Artist: r.Artist.Name, Album: r.Album.Title, Year: releaseYear(r.ReleaseDate), Duration: r.Duration, ISRC: r.ISRC, Deezer: r.ID})
	}
	return rows, err
}

func (c *lookupClient) oEmbed(ctx context.Context, id string) (lookupResult, bool) {
	var resp struct {
		Title  string
		Author string `json:"author_name"`
	}
	link := videoLink(id)
	err := c.json(ctx, "https://www.youtube.com/oembed", url.Values{"url": {link}, "format": {"json"}}, nil, &resp)
	title, artist := lookupText(resp.Title), lookupText(resp.Author)
	return lookupResult{Source: "YouTube", YouTube: link, Title: title, Artist: artist}, err == nil && title != "" && utf8.RuneCountInString(title) <= 160 && utf8.RuneCountInString(artist) <= 160
}

// Do not pass an API key in the URL or store search responses. Only try a
// video search after explicit selection if MusicBrainz has no linked video.
func (c *lookupClient) youtube(ctx context.Context, q lookupQuery, key string) string {
	var resp struct {
		Items []struct {
			ID      struct{ VideoID string }
			Snippet struct{ Title, ChannelTitle string }
		}
	}
	params := url.Values{"q": {q.Artist + " " + q.Title}, "type": {"video"}, "part": {"snippet"}, "videoEmbeddable": {"true"}, "maxResults": {"5"}}
	if c.json(ctx, "https://www.googleapis.com/youtube/v3/search", params, http.Header{"X-Goog-Api-Key": {key}}, &resp) != nil {
		return ""
	}
	normalize := func(s string) string {
		return strings.Join(strings.Fields(strings.ToLower(html.UnescapeString(s))), " ")
	}
	for _, item := range resp.Items {
		title := normalize(item.Snippet.Title)
		if !strings.Contains(title, normalize(q.Title)) || !strings.Contains(title+" "+normalize(item.Snippet.ChannelTitle), normalize(q.Artist)) {
			continue
		}
		if link := videoLink(item.ID.VideoID); link != "" {
			return link
		}
	}
	return ""
}

type spotifyTrack struct {
	ID, Name string
	Duration int `json:"duration_ms"`
	Artists  []struct{ Name string }
	Album    struct {
		Name        string
		ReleaseDate string `json:"release_date"`
	}
	External struct{ ISRC string } `json:"external_ids"`
}

func (c *lookupClient) spotify(ctx context.Context, k songLookupKeys, q lookupQuery, id string) ([]lookupResult, error) {
	var auth struct {
		Token string `json:"access_token"`
	}
	creds := base64.StdEncoding.EncodeToString([]byte(k.SpotifyID + ":" + k.SpotifySecret))
	if c.json(ctx, "https://accounts.spotify.com/api/token", url.Values{"grant_type": {"client_credentials"}},
		http.Header{"Authorization": {"Basic " + creds}, "Content-Type": {"application/x-www-form-urlencoded"}}, &auth) != nil || auth.Token == "" || len(auth.Token) > 8192 {
		return nil, errProvider
	}
	headers := http.Header{"Authorization": {"Bearer " + auth.Token}}
	var tracks []spotifyTrack
	if id != "" {
		var item spotifyTrack
		if c.json(ctx, "https://api.spotify.com/v1/tracks/"+id, nil, headers, &item) != nil || item.ID != id {
			return nil, errProvider
		}
		tracks = append(tracks, item)
	} else {
		var resp struct {
			Tracks struct{ Items []spotifyTrack }
		}
		term := strings.TrimSpace(q.Artist + " " + q.Title)
		if utf8.RuneCountInString(term) > 250 {
			return nil, errProvider
		}
		if c.json(ctx, "https://api.spotify.com/v1/search", url.Values{"q": {term}, "limit": {"5"}, "type": {"track"}}, headers, &resp) != nil {
			return nil, errProvider
		}
		tracks = resp.Tracks.Items
	}
	var rows []lookupResult
	for _, t := range tracks {
		if len(t.Artists) == 0 || trackLink(t.ID) == "" {
			continue
		}
		rows = append(rows, lookupResult{Title: lookupText(t.Name), Artist: lookupText(t.Artists[0].Name), Album: lookupText(t.Album.Name), Duration: (t.Duration + 500) / 1000, ISRC: t.External.ISRC, Year: releaseYear(t.Album.ReleaseDate), Spotify: trackLink(t.ID), Source: "Spotify"})
	}
	return rows, nil
}

func (c *lookupClient) selected(ctx context.Context, q lookupQuery, k songLookupKeys, spend func(context.Context) bool) lookupResponse {
	out := lookupResponse{Results: []lookupResult{}}
	if q.ISRC == "" && q.Deezer != 0 && k.Deezer {
		var track deezerTrack
		if c.json(ctx, "https://api.deezer.com/track/"+strconv.FormatInt(q.Deezer, 10), nil, nil, &track) == nil && track.ID == q.Deezer &&
			lookupMatch(track.Title, q.Title) && lookupMatch(track.Artist.Name, q.Artist) && validISRC.MatchString(track.ISRC) {
			q.ISRC = track.ISRC
		}
	}
	item, release, err := c.mbEnrich(ctx, q)
	if err != nil {
		out.Warnings = append(out.Warnings, "MusicBrainz tijdelijk niet beschikbaar.")
	}
	if item.YouTube == "" && k.YouTubeKey != "" && q.Artist != "" && ctx.Err() == nil {
		if !spend(ctx) {
			out.Warnings = append(out.Warnings, "Het dagelijkse YouTube-budget is op of niet beschikbaar.")
		} else if link := c.youtube(ctx, q, k.YouTubeKey); link != "" {
			if item.Title == "" {
				item = lookupResult{Title: q.Title, Artist: q.Artist, Duration: int(math.Round(q.Duration)), ISRC: q.ISRC, Source: "YouTube"}
			} else {
				item.Source += " + YouTube"
			}
			item.YouTube = link
		}
	}
	if item.Title != "" {
		c.artwork(ctx, release, &item)
		out.Results = append(out.Results, item)
	}
	return out
}

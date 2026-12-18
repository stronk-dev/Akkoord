package server

import (
	"context"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/catalogue"
)

// byService searches exactly one provider by artist and title, once. Only
// this path may search YouTube, and every such search spends the budget.
func (s *server) byService(ctx context.Context, c *lookupClient, q lookupQuery, k songLookupKeys) lookupResponse {
	out := lookupResponse{Results: []lookupResult{}}
	var rows []lookupResult
	var err error
	switch q.Service {
	case "musicbrainz":
		// The local index first: no provider request when it already knows.
		for _, row := range s.catalogueResults(ctx, q.Artist, q.Title, "") {
			if lookupMatch(row.Title, q.Title) && (q.Artist == "" || lookupMatch(row.Artist, q.Artist)) {
				rows = append(rows, lookupResult{Title: row.Title, Artist: row.Artist, Source: row.Source, ISRC: row.ISRC, MBID: row.MBID,
					Spotify: row.Spotify, YouTube: row.YouTube, Duration: row.Duration})
			}
		}
		if len(rows) == 0 {
			rows, err = c.mbSearch(ctx, q)
		}
	case "deezer":
		if !k.Deezer {
			out.Warnings = append(out.Warnings, "Zoeken via Deezer staat uit op deze server.")
			return out
		}
		rows, err = c.deezer(ctx, q)
	case "spotify":
		if k.SpotifyID == "" {
			out.Warnings = append(out.Warnings, "Zoeken via Spotify staat niet aan op deze server.")
			return out
		}
		rows, err = c.spotify(ctx, k, q, "")
	case "youtube":
		switch {
		case k.YouTubeKey == "":
			out.Warnings = append(out.Warnings, "Zoeken op YouTube staat niet aan op deze server.")
		case !s.spendYouTube(ctx):
			out.Warnings = append(out.Warnings, "YouTube-zoeken is op voor vandaag. Plak een link of zoek in een nieuw tabblad.")
		default:
			rows, err = c.youtube(ctx, q, k.YouTubeKey)
			// Keep YouTube's own order: a video title rarely equals the song title.
			out.Results = append(out.Results, rows[:min(len(rows), 5)]...)
			if err != nil {
				out.Warnings = append(out.Warnings, "YouTube tijdelijk niet beschikbaar.")
			}
		}
		left := s.lookupStatus(ctx, k).YouTubeRemaining
		out.YouTubeRemaining = &left
		return out
	}
	if err != nil {
		out.Warnings = append(out.Warnings, serviceName[q.Service]+" tijdelijk niet beschikbaar.")
	}
	out.Results = q.ranked(rows)
	return out
}

var serviceName = map[string]string{"youtube": "YouTube", "spotify": "Spotify", "deezer": "Deezer", "musicbrainz": "MusicBrainz"}

// byIDs suggests the song's other sources from the ids it already has. It
// never searches by title and never searches YouTube. The local index comes
// first; each provider is asked at most once, with one id.
func (s *server) byIDs(ctx context.Context, c *lookupClient, ids sourceIDs, k songLookupKeys) lookupResponse {
	out := lookupResponse{Results: []lookupResult{}}
	isrc, isrcVia := ids.ISRC, ""
	var mb lookupResult
	var release, mbVia string
	mbMatch := "zeker"
	learn := func(code, via string) {
		if isrc == "" && validISRC.MatchString(code) {
			isrc, isrcVia = code, via
		}
	}
	// 1. A Spotify id: the local MusicBrainz index and Chordonomicon.
	if ids.Spotify != "" {
		if conf, err := s.st.Catalogue(ctx); err == nil {
			if q := (catalogue.Query{Spotify: ids.Spotify}); q.Valid() {
				recs, charts, _ := s.catalogueSearch(ctx, conf, q, true)
				for _, r := range recs {
					if r.MBID != "" && (ids.MBID == "" || r.MBID == ids.MBID) {
						mb = lookupResult{Source: "MusicBrainz", Title: r.Title, Artist: r.Artist, Duration: r.Duration, ISRC: r.ISRC, MBID: r.MBID, Spotify: r.Spotify, YouTube: r.YouTube}
						mbVia = "spotify"
						learn(r.ISRC, "spotify")
						break
					}
				}
				for _, ch := range charts {
					if ch.Source == "Chordonomicon" {
						out.Charts = append(out.Charts, ch)
					}
				}
			}
		}
	}
	// 2. A known MusicBrainz recording: its relations, ISRC and release.
	if ids.MBID != "" && ctx.Err() == nil {
		if item, rel, err := c.recording(ctx, ids.MBID); err == nil {
			mb, release, mbVia = item, rel, "musicbrainz"
			learn(item.ISRC, "musicbrainz")
		} else {
			out.Warnings = append(out.Warnings, "MusicBrainz tijdelijk niet beschikbaar.")
		}
	}
	// 3. The ISRC of a Spotify or Deezer track, by its id.
	if isrc == "" && ids.Spotify != "" && k.SpotifyID != "" && ctx.Err() == nil {
		if rows, err := c.spotify(ctx, k, lookupQuery{}, ids.Spotify); err == nil && len(rows) == 1 {
			learn(rows[0].ISRC, "spotify")
		}
	}
	if isrc == "" && ids.Deezer != 0 && k.Deezer && ctx.Err() == nil {
		if track, ok := c.deezerTrack(ctx, strconv.FormatInt(ids.Deezer, 10)); ok && track.Deezer == ids.Deezer {
			learn(track.ISRC, "deezer")
		}
	}
	// 4. MusicBrainz by ISRC, else by the exact Spotify or YouTube link.
	if mb.MBID == "" && isrc != "" && ctx.Err() == nil {
		records, err := c.recordings(ctx, lookupQuery{ISRC: isrc})
		if err != nil {
			out.Warnings = append(out.Warnings, "MusicBrainz tijdelijk niet beschikbaar.")
		} else if len(records) > 0 {
			via := "isrc"
			if len(records) > 1 {
				mbMatch = "waarschijnlijk"
			}
			if item, rel, err := c.recording(ctx, records[0].ID); err == nil {
				mb, release = item, rel
			} else {
				mb, _ = records[0].result()
			}
			mbVia = via
		}
	}
	if mb.MBID == "" && ctx.Err() == nil {
		for _, ref := range []struct{ link, via string }{{trackLink(ids.Spotify), "spotify"}, {videoLink(ids.YouTube), "youtube"}} {
			if ref.link == "" {
				continue
			}
			if item, rel, ok := c.byLink(ctx, ref.link); ok {
				mb, release, mbVia = item, rel, ref.via
				learn(item.ISRC, ref.via)
				break
			}
		}
	}
	if mb.ISRC == "" {
		mb.ISRC = isrc
	}
	// 5. Deezer and Spotify by ISRC.
	if isrc != "" && ids.Deezer == 0 && k.Deezer && ctx.Err() == nil {
		if track, ok := c.deezerTrack(ctx, "isrc:"+isrc); ok && track.ISRC == isrc {
			track.Via, track.Match = viaISRC(isrcVia), "zeker"
			out.Results = append(out.Results, track)
		}
	}
	spotify := ""
	if isrc != "" && ids.Spotify == "" && k.SpotifyID != "" && ctx.Err() == nil {
		if rows, err := c.spotify(ctx, k, lookupQuery{ISRC: isrc}, ""); err == nil {
			for _, r := range rows {
				if r.ISRC == isrc {
					r.Via, r.Match = viaISRC(isrcVia), "zeker"
					out.Results = append(out.Results, r)
					spotify = r.Spotify
					break
				}
			}
		}
	}
	// 6. What the MusicBrainz recording itself links to.
	if mb.MBID != "" {
		if ids.Spotify == "" && spotify == "" && mb.Spotify != "" {
			out.Results = append(out.Results, lookupResult{Source: "Spotify", Title: mb.Title, Artist: mb.Artist, Duration: mb.Duration,
				Spotify: mb.Spotify, ISRC: mb.ISRC, Via: "musicbrainz", Match: mbMatch})
		}
		if ids.YouTube == "" && mb.YouTube != "" {
			out.Results = append(out.Results, lookupResult{Source: "YouTube", Title: mb.Title, Artist: mb.Artist, YouTube: mb.YouTube, Via: "musicbrainz", Match: mbMatch})
		}
		if mb.MBID != ids.MBID || ids.ISRC == "" && mb.ISRC != "" {
			c.artwork(ctx, release, &mb)
			mb.Source, mb.Via, mb.Match = "MusicBrainz", mbVia, mbMatch
			out.Results = append(out.Results, mb)
		}
	}
	for i := range out.Results {
		r := &out.Results[i]
		r.Title, r.Artist, r.Album = lookupText(r.Title), lookupText(r.Artist), lookupText(r.Album)
		if !validISRC.MatchString(r.ISRC) {
			r.ISRC = ""
		}
	}
	return out
}

// viaISRC names the song's own id the ISRC came from: the ISRC itself, or
// the Spotify, Deezer or MusicBrainz id it was found through.
func viaISRC(from string) string {
	if from == "" {
		return "isrc"
	}
	return from
}

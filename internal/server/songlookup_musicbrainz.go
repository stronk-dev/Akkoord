package server

import (
	"context"
	"math"
	"net/url"
	"sort"
	"strings"
)

const musicBrainz = "https://musicbrainz.org/ws/2/"

type mbRecording struct {
	ID, Title string
	Length    int
	Artist    []struct{ Name, JoinPhrase string } `json:"artist-credit"`
	First     string                              `json:"first-release-date"`
	Releases  []struct{ ID, Title, Date, Status string }
	ISRCs     []string
	Relations []struct{ URL struct{ Resource string } }
}

func (r mbRecording) result() (item lookupResult, release string) {
	item = lookupResult{Title: lookupText(r.Title), Duration: (r.Length + 500) / 1000, Year: releaseYear(r.First), Source: "MusicBrainz"}
	if mbID.MatchString(r.ID) {
		item.MBID = r.ID
	}
	for _, a := range r.Artist {
		item.Artist += a.Name + a.JoinPhrase
	}
	item.Artist = lookupText(item.Artist)
	for _, link := range r.Relations {
		track, video := lookupIDs(link.URL.Resource)
		if track != "" && item.Spotify == "" {
			item.Spotify = trackLink(track)
		}
		if video != "" && item.YouTube == "" {
			item.YouTube = videoLink(video)
		}
	}
	for _, isrc := range r.ISRCs {
		if validISRC.MatchString(isrc) {
			item.ISRC = isrc
			break
		}
	}
	for _, album := range r.Releases {
		if !mbID.MatchString(album.ID) || album.Status != "" && album.Status != "Official" {
			continue
		}
		item.Album = lookupText(album.Title)
		if item.Year == 0 {
			item.Year = releaseYear(album.Date)
		}
		release = album.ID
		break
	}
	return
}

func (c *lookupClient) recordings(ctx context.Context, q lookupQuery) ([]mbRecording, error) {
	var response struct{ Recordings []mbRecording }
	endpoint := musicBrainz + "recording"
	params := url.Values{"fmt": {"json"}}
	if q.ISRC != "" {
		endpoint = musicBrainz + "isrc/" + q.ISRC
		params.Set("inc", "artists url-rels")
	} else {
		quote := func(v string) string { return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(v) + `"` }
		expr := "recording:" + quote(q.Title)
		if q.Artist != "" {
			expr += " AND artist:" + quote(q.Artist)
		}
		params.Set("query", expr)
		params.Set("limit", "10")
	}
	err := c.json(ctx, endpoint, params, nil, &response)
	return response.Recordings, err
}

func (c *lookupClient) mbSearch(ctx context.Context, q lookupQuery) ([]lookupResult, error) {
	records, err := c.recordings(ctx, q)
	var rows []lookupResult
	for _, record := range records {
		item, _ := record.result()
		rows = append(rows, item)
	}
	return rows, err
}

func (c *lookupClient) recording(ctx context.Context, id string) (lookupResult, string, error) {
	var recording mbRecording
	if !mbID.MatchString(id) || c.json(ctx, musicBrainz+"recording/"+id, url.Values{"inc": {"artists url-rels releases isrcs"}, "fmt": {"json"}}, nil, &recording) != nil || recording.ID != id {
		return lookupResult{}, "", errProvider
	}
	item, release := recording.result()
	return item, release, nil
}

// ISRC lookups return recording relations, but no release list. Use the
// recording ID for album art and for the links absent from text search.
func (c *lookupClient) mbEnrich(ctx context.Context, q lookupQuery) (lookupResult, string, error) {
	records, err := c.recordings(ctx, q)
	if err != nil {
		return lookupResult{}, "", err
	}
	sort.SliceStable(records, func(i, j int) bool {
		a, _ := records[i].result()
		b, _ := records[j].result()
		return q.score(a) > q.score(b)
	})
	match := func(row lookupResult) bool {
		return lookupMatch(row.Title, q.Title) && lookupMatch(row.Artist, q.Artist) &&
			(q.Duration == 0 || row.Duration == 0 || math.Abs(float64(row.Duration)-q.Duration) <= 3)
	}
	for _, record := range records {
		candidate, release := record.result()
		if !match(candidate) {
			continue
		}
		if q.ISRC != "" {
			candidate.ISRC = q.ISRC
		}
		detail, cover, err := c.recording(ctx, record.ID)
		if err != nil || !match(detail) {
			return candidate, release, err
		}
		if q.ISRC != "" {
			detail.ISRC = q.ISRC
		}
		if detail.Spotify == "" {
			detail.Spotify = candidate.Spotify
		}
		if detail.YouTube == "" {
			detail.YouTube = candidate.YouTube
		}
		if cover == "" {
			cover = release
		}
		return detail, cover, nil
	}
	return lookupResult{}, "", nil
}

func (c *lookupClient) bySpotify(ctx context.Context, id string) (lookupResult, bool) {
	link := trackLink(id)
	item, release, ok := c.byLink(ctx, link)
	if !ok {
		return lookupResult{}, false
	}
	item.Spotify = link
	c.artwork(ctx, release, &item)
	return item, true
}

// byLink finds the MusicBrainz recording a canonical Spotify or YouTube link
// belongs to. Only the rebuilt link is sent, never a pasted one.
func (c *lookupClient) byLink(ctx context.Context, link string) (lookupResult, string, bool) {
	var resp struct {
		Relations []struct{ Recording struct{ ID string } }
	}
	if link == "" || c.json(ctx, musicBrainz+"url", url.Values{"resource": {link}, "inc": {"recording-rels"}, "fmt": {"json"}}, nil, &resp) != nil {
		return lookupResult{}, "", false
	}
	for _, rel := range resp.Relations {
		if mbID.MatchString(rel.Recording.ID) {
			item, release, err := c.recording(ctx, rel.Recording.ID)
			if err != nil || item.Title == "" {
				break
			}
			return item, release, true
		}
	}
	return lookupResult{}, "", false
}

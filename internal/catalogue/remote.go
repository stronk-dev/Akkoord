package catalogue

import (
	"context"
	"database/sql"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Query is everything a remote search carries: the typed artist and title
// or a Spotify track id, and the configuration revision it was asked under.
// No member, band or song data.
type Query struct {
	Rev     int64  `json:"rev"`
	Artist  string `json:"artist,omitempty"`
	Title   string `json:"title,omitempty"`
	Spotify string `json:"spotify,omitempty"`
}

// Valid applies the same limits as the app's search endpoint.
func (q Query) Valid() bool {
	return q.Rev >= 0 && len(q.Artist) <= 640 && len(q.Title) <= 640 && len(q.Spotify) <= 1024 &&
		(q.Title != "" || q.Spotify != "") && (q.Spotify == "" || SpotifyID(q.Spotify) != "")
}

var (
	mbidPattern  = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	isrcPattern  = regexp.MustCompile(`^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$`)
	chartID      = regexp.MustCompile(`^[A-Za-z0-9_.:/-]{1,96}$`)
	chordPattern = regexp.MustCompile(`^[^\s<>"'&]{1,16}$`)
)

const youtubeBase = "https://www.youtube.com/watch?v="

func text(s string) string {
	s = strings.ToValidUTF8(strings.TrimSpace(s), "")
	for len(s) > 640 {
		_, n := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-n]
	}
	return s
}

// CleanRecords re-checks rows that came from a remote index. Only datasets
// the app's current configuration enables survive, and links are rebuilt
// from validated ids rather than passed through.
func CleanRecords(c Config, in []Recording) []Recording {
	if !c.MusicBrainz {
		return nil
	}
	var out []Recording
	for _, r := range in {
		if len(out) == 5 {
			break
		}
		if !mbidPattern.MatchString(r.MBID) {
			continue
		}
		v := Recording{Artist: text(r.Artist), Title: text(r.Title), MBID: r.MBID, Source: "MusicBrainz"}
		if v.Title == "" {
			continue
		}
		if isrcPattern.MatchString(r.ISRC) {
			v.ISRC = r.ISRC
		}
		if r.Duration > 0 && r.Duration < 86400 {
			v.Duration = r.Duration
		}
		if id := strings.TrimPrefix(r.Spotify, spotifyBase); spotifyID.MatchString(id) {
			v.Spotify = spotifyBase + id
		}
		if id := strings.TrimPrefix(r.YouTube, youtubeBase); youtubeID.MatchString(id) {
			v.YouTube = youtubeBase + id
		}
		out = append(out, v)
	}
	return out
}

// CleanCharts does the same for chord sequences. The licence is the app's
// own text, never the remote's.
func CleanCharts(c Config, in []Chart) []Chart {
	var out []Chart
	per := map[string]int{}
	for _, r := range in {
		var license string
		switch {
		case r.Source == "Chordonomicon" && c.Enabled("chordonomicon") && per[r.Source] < 1:
			license = "CC BY-NC 4.0"
		case r.Source == "ChoCo" && c.ChoCo && per[r.Source] < 3:
			license = "CC BY 4.0"
		default:
			continue
		}
		if !chartID.MatchString(r.ID) || len(r.Chords) == 0 || len(r.Chords) > 1024 {
			continue
		}
		v := Chart{Source: r.Source, Artist: text(r.Artist), Title: text(r.Title), ID: r.ID, License: license}
		ok := true
		for _, ch := range r.Chords {
			if !chordPattern.MatchString(ch) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		v.Chords = append([]string(nil), r.Chords...)
		if id := strings.TrimPrefix(r.Spotify, spotifyBase); spotifyID.MatchString(id) {
			v.Spotify = spotifyBase + id
		} else if r.Source == "Chordonomicon" {
			continue
		}
		per[r.Source]++
		out = append(out, v)
	}
	return out
}

// Probe is one canary query taken from an installed index, with the id a
// healthy copy of the same release must return.
type Probe struct {
	Op      string `json:"op"`
	Artist  string `json:"artist,omitempty"`
	Title   string `json:"title,omitempty"`
	Spotify string `json:"spotify,omitempty"`
	Want    string `json:"want"`
}

// Probes samples up to five recordings and three charts from the indexes in
// dir. Rows with a Spotify id come first: they identify one recording.
func Probes(ctx context.Context, dir string, c Config) []Probe {
	var out []Probe
	if db := readerIf(c.MusicBrainz, dir, "musicbrainz"); db != nil {
		rows, err := db.QueryContext(ctx, "SELECT artist,title,mbid,spotify FROM records ORDER BY (spotify!='') DESC,id LIMIT 5")
		if err == nil {
			for rows.Next() {
				var p Probe
				if rows.Scan(&p.Artist, &p.Title, &p.Want, &p.Spotify) == nil {
					p.Op = "records"
					out = append(out, p)
				}
			}
			rows.Close()
		}
		db.Close()
	}
	if db := readerIf(c.Enabled("chordonomicon"), dir, "chordonomicon"); db != nil {
		var p Probe
		if db.QueryRowContext(ctx, "SELECT spotify,id FROM charts LIMIT 1").Scan(&p.Spotify, &p.Want) == nil {
			p.Op = "charts"
			out = append(out, p)
		}
		db.Close()
	}
	if db := readerIf(c.ChoCo, dir, "choco"); db != nil {
		rows, err := db.QueryContext(ctx, "SELECT artist,title,id FROM charts ORDER BY id LIMIT 2")
		if err == nil {
			for rows.Next() {
				var p Probe
				if rows.Scan(&p.Artist, &p.Title, &p.Want) == nil {
					p.Op = "charts"
					out = append(out, p)
				}
			}
			rows.Close()
		}
		db.Close()
	}
	return out
}

func readerIf(enabled bool, dir, id string) *sql.DB {
	if !enabled {
		return nil
	}
	return reader(dir, id)
}

// Hit reports whether a reply to the probe contains the expected row.
func (p Probe) Hit(records []Recording, charts []Chart) bool {
	for _, r := range records {
		if p.Op == "records" && r.MBID == p.Want {
			return true
		}
	}
	for _, c := range charts {
		if p.Op == "charts" && c.ID == p.Want {
			return true
		}
	}
	return false
}

// Package catalogue indexes public recording identifiers and chord sequences.
// Each optional index is disposable, stored outside the band's SQLite database.
package catalogue

import (
	"context"
	"database/sql"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"

	_ "modernc.org/sqlite"
)

type Config struct {
	Rev           int64  `json:"rev"`
	MusicBrainz   bool   `json:"musicbrainz"`
	Scope         string `json:"scope"`
	Chordonomicon bool   `json:"chordonomicon"`
	ChoCo         bool   `json:"choco"`
	NonCommercial bool   `json:"noncommercial"`
	Cadence       string `json:"cadence"`
}

func (c Config) Valid() bool {
	return c.Rev >= 0 && (c.Scope == "links" || c.Scope == "all") &&
		(c.Cadence == "weekly" || c.Cadence == "monthly") && (!c.Chordonomicon || c.NonCommercial)
}
func (c Config) Enabled(id string) bool {
	switch id {
	case "musicbrainz":
		return c.MusicBrainz
	case "chordonomicon":
		return c.Chordonomicon && c.NonCommercial
	case "choco":
		return c.ChoCo
	}
	return false
}

type Recording struct {
	Artist   string `json:"artist"`
	Title    string `json:"title"`
	ISRC     string `json:"isrc,omitempty"`
	Spotify  string `json:"spotify,omitempty"`
	YouTube  string `json:"youtube,omitempty"`
	MBID     string `json:"mbid"`
	Duration int    `json:"duration"`
	Source   string `json:"source"`
}

type Chart struct {
	Source  string   `json:"source"`
	Artist  string   `json:"artist"`
	Title   string   `json:"title"`
	Spotify string   `json:"spotify,omitempty"`
	Chords  []string `json:"chords"`
	ID      string   `json:"id"`
	License string   `json:"license"`
}

const spotifyBase = "https://open.spotify.com/track/"

var spotifyID = regexp.MustCompile(`^[A-Za-z0-9]{22}$`)
var youtubeID = regexp.MustCompile(`^[a-zA-Z0-9_-]{11}$`)

func SpotifyID(raw string) string {
	raw = strings.TrimSpace(raw)
	if spotifyID.MatchString(raw) {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "open.spotify.com" || u.User != nil {
		return ""
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) == 3 && strings.HasPrefix(parts[0], "intl-") {
		parts = parts[1:]
	}
	if len(parts) != 2 || parts[0] != "track" || !spotifyID.MatchString(parts[1]) {
		return ""
	}
	return parts[1]
}

func open(path, mode string) (*sql.DB, error) {
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: mode}
	db, err := sql.Open("sqlite", u.String())
	if err == nil {
		db.SetMaxOpenConns(1)
	}
	return db, err
}

func reader(dir, id string) *sql.DB {
	path := filepath.Join(dir, id+".db")
	if dir == "" {
		return nil
	}
	if _, err := os.Stat(path); err != nil {
		return nil
	}
	db, _ := open(path, "mode=ro&immutable=1")
	return db
}

// Restrict query syntax to individual token literals. No provider data or
// SQL/FTS operators come through from the user's free-text query.
func terms(column, raw string) string {
	var out []string
	for _, word := range strings.FieldsFunc(raw, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		out = append(out, column+`:"`+word+`"`)
		if len(out) == 16 {
			break
		}
	}
	return strings.Join(out, " ")
}
func Records(ctx context.Context, dir string, c Config, artist, title, spotify string) []Recording {
	if !c.MusicBrainz {
		return nil
	}
	db := reader(dir, "musicbrainz")
	if db == nil {
		return nil
	}
	defer db.Close()
	var rows *sql.Rows
	var err error
	if id := SpotifyID(spotify); id != "" {
		rows, err = db.QueryContext(ctx, "SELECT artist,title,length,mbid,isrc,spotify,youtube FROM records WHERE spotify!='' AND spotify=? LIMIT 5", id)
	} else {
		q := terms("title", title)
		if q == "" {
			return nil
		}
		q += " " + terms("artist", artist)
		rows, err = db.QueryContext(ctx, `WITH candidates AS MATERIALIZED
   (SELECT rowid FROM titles WHERE titles MATCH ? LIMIT 150)
   SELECT artist,title,length,mbid,isrc,spotify,youtube FROM candidates c JOIN records r ON c.rowid=r.id
   ORDER BY (title=? COLLATE NOCASE) DESC,(artist=? COLLATE NOCASE) DESC, (spotify!='')+(youtube!='') DESC, (isrc!='') DESC,r.id LIMIT 5`, q, title, artist)
	}
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []Recording
	for rows.Next() {
		var rec Recording
		if rows.Scan(&rec.Artist, &rec.Title, &rec.Duration, &rec.MBID, &rec.ISRC, &rec.Spotify, &rec.YouTube) != nil {
			return nil
		}
		rec.Source = "MusicBrainz"
		if rec.Spotify != "" {
			rec.Spotify = spotifyBase + rec.Spotify
		}
		if rec.YouTube != "" {
			rec.YouTube = "https://www.youtube.com/watch?v=" + rec.YouTube
		}
		out = append(out, rec)
	}
	return out
}

func Charts(ctx context.Context, dir string, c Config, artist, title, spotify string) []Chart {
	var out []Chart
	if key := SpotifyID(spotify); key != "" && c.Enabled("chordonomicon") {
		if db := reader(dir, "chordonomicon"); db != nil {
			defer db.Close()
			var id, chords string
			if db.QueryRowContext(ctx, "SELECT id,chords FROM charts WHERE spotify=?", key).Scan(&id, &chords) == nil {
				out = append(out, Chart{Source: "Chordonomicon", Artist: artist, Title: title, ID: id, Spotify: spotifyBase + key, Chords: strings.Fields(chords), License: "CC BY-NC 4.0"})
			}
		}
	}
	if c.ChoCo && title != "" {
		if db := reader(dir, "choco"); db != nil {
			defer db.Close()
			rows, err := db.QueryContext(ctx, `SELECT artist,title,id,chords FROM charts WHERE title=? COLLATE NOCASE AND (?='' OR artist=? COLLATE NOCASE) ORDER BY id LIMIT 3`, title, artist, artist)
			if err != nil {
				return out
			}
			defer rows.Close()
			for rows.Next() {
				var r Chart
				var chords string
				if rows.Scan(&r.Artist, &r.Title, &r.ID, &chords) == nil {
					r.Source = "ChoCo"
					r.License = "CC BY 4.0"
					r.Chords = strings.Fields(chords)
					out = append(out, r)
				}
			}
		}
	}
	return out
}

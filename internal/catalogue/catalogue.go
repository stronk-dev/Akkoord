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
	"strconv"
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
	Cadence       string `json:"cadence"`
}

func (c Config) Valid() bool {
	return c.Rev >= 0 && (c.Scope == "links" || c.Scope == "all") &&
		(c.Cadence == "weekly" || c.Cadence == "monthly")
}
func (c Config) Enabled(id string) bool {
	switch id {
	case "musicbrainz":
		return c.MusicBrainz
	case "chordonomicon":
		return c.Chordonomicon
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
	// Parts are the chart's own sections (Chordonomicon's <verse_1>), in
	// order; empty when the source has none.
	Parts []Part `json:"parts,omitempty"`
	// Via says how the chart was matched to the song: "spotify" (the
	// song's own Spotify track), "musicbrainz" (a MusicBrainz recording
	// with the same title and artist links that track), "spotify-search"
	// (Spotify's catalogue lists that track under the same title and
	// artist) or "title" (ChoCo, same title).
	Via string `json:"via,omitempty"`
	// Match is "zeker" only for the song's own track; a title or artist
	// match is "waarschijnlijk", a title alone "twijfel".
	Match string `json:"match,omitempty"`
}

// Part is one section of a chart: its kind, its number and its chords.
type Part struct {
	Kind   string   `json:"kind"`
	N      int      `json:"n"`
	Chords []string `json:"chords"`
}

// ChartQuery asks for charts for one song: its own Spotify track, the
// typed artist and title, and candidate tracks the app already proved to
// be this song (Spotify's own search). Nothing else.
type ChartQuery struct {
	Artist     string
	Title      string
	Spotify    string
	Candidates []string
}

// Tried says which paths a chart search could use, so an empty answer can
// say why.
type Tried struct {
	Own           bool `json:"own"`
	MusicBrainz   int  `json:"musicbrainz"`
	Search        int  `json:"search"`
	Title         bool `json:"title"`
	Chordonomicon bool `json:"chordonomicon"`
	ChoCo         bool `json:"choco"`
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
		// Every link of a recording counts; the row shows the asked track.
		rows, err = db.QueryContext(ctx, "SELECT artist,title,length,mbid,isrc,k.spotify,youtube FROM spotify_links k JOIN records r ON r.id=k.rec WHERE k.spotify=? ORDER BY r.id LIMIT 5", id)
		if err != nil { // an index built before spotify_links: its one link per recording
			rows, err = db.QueryContext(ctx, "SELECT artist,title,length,mbid,isrc,spotify,youtube FROM records WHERE spotify!='' AND spotify=? LIMIT 5", id)
		}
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

// Charts answers the plain search: the song's own Spotify track and the
// typed title.
func Charts(ctx context.Context, dir string, c Config, artist, title, spotify string) []Chart {
	out, _ := SearchCharts(ctx, dir, c, ChartQuery{Artist: artist, Title: title, Spotify: spotify})
	return out
}

// Norm folds a title or artist for comparison: letters and digits only,
// lower case, without a leading "the" and without what follows a
// bracket or " - " (remaster, live, single version).
func Norm(s string, title bool) string {
	if title {
		s = baseTitle(s)
	}
	out := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		if r == '&' {
			return 'n'
		}
		return -1
	}, strings.ReplaceAll(strings.ToLower(s), " and ", " & "))
	if !title {
		out = strings.TrimPrefix(out, "the")
	}
	return out
}

// baseTitle cuts what follows a bracket or " - ": "Karma Police - 2017
// Remaster" is "Karma Police".
func baseTitle(s string) string {
	for _, sep := range []string{" - ", " – ", "(", "["} {
		if i := strings.Index(s, sep); i > 0 && Norm(s[:i], false) != "" {
			s = s[:i]
		}
	}
	return s
}

// sameSong: a recording counts as this song when title and artist fold to
// the same text. A missing artist never counts.
func sameSong(artist, title, wantArtist, wantTitle string) bool {
	t, a := Norm(wantTitle, true), Norm(wantArtist, false)
	return t != "" && a != "" && Norm(title, true) == t && Norm(artist, false) == a
}

// tracksByTitle lists Spotify tracks that MusicBrainz recordings with the
// same title and artist link to. A recording is the proof: the track
// belongs to it.
func tracksByTitle(ctx context.Context, dir string, artist, title string) []string {
	db := reader(dir, "musicbrainz")
	if db == nil {
		return nil
	}
	defer db.Close()
	q := terms("title", baseTitle(title))
	if q == "" || Norm(artist, false) == "" {
		return nil
	}
	// "The" may be missing on either side; the fold below compares it away.
	q += " " + terms("artist", strings.TrimPrefix(strings.ToLower(strings.TrimSpace(artist)), "the "))
	// Every Spotify track of each recording, not only the one records shows.
	rows, err := db.QueryContext(ctx, `WITH candidates AS MATERIALIZED
   (SELECT rowid FROM titles WHERE titles MATCH ? LIMIT 2000)
   SELECT artist,title,k.spotify FROM candidates c JOIN records r ON c.rowid=r.id JOIN spotify_links k ON k.rec=r.id ORDER BY r.id,k.spotify`, q)
	if err != nil { // an index built before spotify_links
		rows, err = db.QueryContext(ctx, `WITH candidates AS MATERIALIZED
   (SELECT rowid FROM titles WHERE titles MATCH ? LIMIT 2000)
   SELECT artist,title,spotify FROM candidates c JOIN records r ON c.rowid=r.id WHERE r.spotify!=''`, q)
	}
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []string
	seen := map[string]bool{}
	for rows.Next() {
		var a, t, sp string
		if rows.Scan(&a, &t, &sp) != nil {
			return out
		}
		if spotifyID.MatchString(sp) && !seen[sp] && sameSong(a, t, artist, title) {
			seen[sp] = true
			out = append(out, sp)
			if len(out) == 50 {
				break
			}
		}
	}
	return out
}

// parts splits a stored chart ("<verse_1> G D <chorus_1> C") into its flat
// chords and its parts.
func parts(stored string) (chords []string, out []Part) {
	lead := 0
	for _, tok := range strings.Fields(stored) {
		if m := storedTag.FindStringSubmatch(tok); m != nil {
			n, _ := strconv.Atoi(m[2])
			out = append(out, Part{Kind: m[1], N: n})
			continue
		}
		chords = append(chords, tok)
		if len(out) > 0 {
			out[len(out)-1].Chords = append(out[len(out)-1].Chords, tok)
		} else {
			lead++
		}
	}
	if len(out) > 0 && lead > 0 {
		// Chords before the first tag: an unnamed opening.
		out = append([]Part{{Kind: "intro", N: 0, Chords: chords[:lead:lead]}}, out...)
	}
	return chords, out
}

var storedTag = regexp.MustCompile(`^<([a-z]+)_([0-9]{1,2})>$`)

// SearchCharts tries every proven path to a chart for one song. Chordonomicon
// is only ever matched by a Spotify track that belongs to this recording:
// the song's own link, a MusicBrainz recording with the same title and
// artist that links the track, or a track Spotify lists under that title
// and artist. ChoCo has no ids and matches by title.
func SearchCharts(ctx context.Context, dir string, c Config, q ChartQuery) ([]Chart, Tried) {
	var out []Chart
	var tried Tried
	type candidate struct{ id, via, match string }
	var cands []candidate
	seen := map[string]bool{}
	add := func(id, via, match string) {
		if id != "" && spotifyID.MatchString(id) && !seen[id] {
			seen[id] = true
			cands = append(cands, candidate{id, via, match})
		}
	}
	if c.Enabled("chordonomicon") {
		if own := SpotifyID(q.Spotify); own != "" {
			tried.Own = true
			add(own, "spotify", "zeker")
		}
		if c.MusicBrainz && q.Title != "" {
			ids := tracksByTitle(ctx, dir, q.Artist, q.Title)
			tried.MusicBrainz = len(ids)
			for _, id := range ids {
				add(id, "musicbrainz", "waarschijnlijk")
			}
		}
		tried.Search = len(q.Candidates)
		for _, id := range q.Candidates {
			add(id, "spotify-search", "waarschijnlijk")
		}
	}
	if len(cands) > 0 {
		if db := reader(dir, "chordonomicon"); db != nil {
			tried.Chordonomicon = true
			defer db.Close()
			for _, cd := range cands {
				if len(out) == 5 || ctx.Err() != nil {
					break
				}
				var id, stored string
				if db.QueryRowContext(ctx, "SELECT id,chords FROM charts WHERE spotify=?", cd.id).Scan(&id, &stored) != nil {
					continue
				}
				chords, ps := parts(stored)
				if len(chords) == 0 {
					continue
				}
				out = append(out, Chart{Source: "Chordonomicon", Artist: q.Artist, Title: q.Title, ID: id, Spotify: spotifyBase + cd.id,
					Chords: chords, Parts: ps, License: "CC BY-NC 4.0", Via: cd.via, Match: cd.match})
			}
		}
	}
	if c.ChoCo && q.Title != "" {
		tried.Title = true
		out = append(out, chocoCharts(ctx, dir, q.Artist, q.Title)...)
		tried.ChoCo = true
	}
	return out, tried
}

// chocoCharts matches by folded title. The same artist makes it waarschijnlijk;
// a chart without an artist (the BiaB corpus) stays twijfel.
func chocoCharts(ctx context.Context, dir, artist, title string) []Chart {
	db := reader(dir, "choco")
	if db == nil {
		return nil
	}
	defer db.Close()
	want := Norm(title, true)
	if want == "" {
		return nil
	}
	// The index holds titles as written; the first word narrows the scan.
	first := ""
	for _, w := range strings.Fields(title) {
		if len(w) > len(first) {
			first = w
		}
	}
	rows, err := db.QueryContext(ctx, `SELECT artist,title,id,chords FROM charts WHERE title LIKE ? ESCAPE '\' ORDER BY id LIMIT 400`,
		"%"+strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(first)+"%")
	if err != nil {
		return nil
	}
	defer rows.Close()
	var sure, unsure []Chart
	for rows.Next() {
		var r Chart
		var chords string
		if rows.Scan(&r.Artist, &r.Title, &r.ID, &chords) != nil {
			break
		}
		if Norm(r.Title, true) != want {
			continue
		}
		r.Source, r.License, r.Via, r.Chords = "ChoCo", "CC BY 4.0", "title", strings.Fields(chords)
		switch {
		case r.Artist != "" && artist != "" && Norm(r.Artist, false) == Norm(artist, false):
			r.Match = "waarschijnlijk"
			sure = append(sure, r)
		case r.Artist == "" || artist == "":
			r.Match = "twijfel"
			unsure = append(unsure, r)
		}
	}
	return append(sure, unsure...)[:min(3, len(sure)+len(unsure))]
}

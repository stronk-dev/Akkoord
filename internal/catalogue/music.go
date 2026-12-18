package catalogue

import (
	"archive/tar"
	"bufio"
	"compress/bzip2"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strconv"
	"strings"
)

// Join COPY tables on disk, independent of their order inside the core
// archive. Only derived recording metadata is persisted in the live index.
const scratchSchema = `
 CREATE TABLE stage.credit(id INTEGER PRIMARY KEY,name TEXT);
 CREATE TABLE stage.rec(id INTEGER PRIMARY KEY,mbid TEXT,title TEXT,artist INTEGER,length INTEGER);
 CREATE TABLE stage.code(id INTEGER PRIMARY KEY,isrc TEXT);
 CREATE TABLE stage.relation(rec INTEGER,url INTEGER);
 CREATE TABLE stage.link(id INTEGER PRIMARY KEY,spotify TEXT,youtube TEXT);
`
const mergeSchema = `
 CREATE TABLE stage.stream AS SELECT rec,max(spotify) spotify,max(youtube) youtube FROM stage.relation JOIN stage.link ON url=id GROUP BY rec;
 CREATE UNIQUE INDEX stage.by_record ON stream(rec);
 CREATE TABLE records(id INTEGER PRIMARY KEY,artist TEXT,title TEXT,length INTEGER,mbid TEXT,isrc TEXT,spotify TEXT,youtube TEXT);
 INSERT INTO records SELECT r.id,a.name,r.title,r.length,r.mbid,coalesce(c.isrc,''),coalesce(s.spotify,''),coalesce(s.youtube,'')
 FROM stage.rec r JOIN stage.credit a ON a.id=r.artist
 LEFT JOIN stage.code c ON c.id=r.id LEFT JOIN stage.stream s ON s.rec=r.id
`

// spotify_links keeps every Spotify track a recording links to (records
// shows one): a song's own track id finds its recording, and a recording
// found by title offers all its tracks to the Chordonomicon match.
const indexSchema = `
 CREATE TABLE spotify_links(spotify TEXT NOT NULL,rec INTEGER NOT NULL,PRIMARY KEY(spotify,rec)) WITHOUT ROWID;
 INSERT OR IGNORE INTO spotify_links SELECT l.spotify,x.rec FROM stage.relation x JOIN stage.link l ON l.id=x.url JOIN records r ON r.id=x.rec WHERE l.spotify!='';
 CREATE INDEX spotify_by_record ON spotify_links(rec);
 CREATE VIRTUAL TABLE titles USING fts5(title,artist,content='records',content_rowid='id',columnsize=0,detail=column);
 INSERT INTO titles(titles) VALUES('rebuild');
`

var copyUnescape = strings.NewReplacer(`\\`, `\`, `\n`, " ", `\t`, " ", `\r`, " ")

func links(raw string) (spotify, youtube string) {
	if strings.Contains(raw, "open.spotify.com/track/") {
		return SpotifyID(raw), ""
	}
	if !strings.Contains(raw, "youtu") {
		return "", ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return "", ""
	}
	switch u.Host {
	case "youtube.com", "www.youtube.com", "music.youtube.com", "m.youtube.com":
		if u.Path == "/watch" {
			youtube = u.Query().Get("v")
		}
	case "youtu.be":
		youtube = strings.TrimPrefix(u.Path, "/")
	}
	if youtubeID.MatchString(youtube) {
		return "", youtube
	}
	return "", ""
}

type copyTable struct {
	count  int
	insert string
	args   func([]string) []any
}

var copies = map[string]copyTable{
	"artist_credit":   {2, "INSERT INTO stage.credit VALUES(?,?)", func(f []string) []any { return []any{f[0], copyUnescape.Replace(f[1])} }},
	"isrc":            {3, "INSERT OR IGNORE INTO stage.code VALUES(?,?)", func(f []string) []any { return []any{f[1], f[2]} }},
	"l_recording_url": {4, "INSERT INTO stage.relation VALUES(?,?)", func(f []string) []any { return []any{f[2], f[3]} }},
	"url": {3, "INSERT INTO stage.link VALUES(?,?,?)", func(f []string) []any {
		sp, yt := links(f[2])
		if sp == "" && yt == "" {
			return nil
		}
		return []any{f[0], sp, yt}
	}},
	"recording": {5, "INSERT INTO stage.rec VALUES(?,?,?,?,?)", func(f []string) []any {
		ms, _ := strconv.Atoi(f[4])
		return []any{f[0], f[1], copyUnescape.Replace(f[2]), f[3], (ms + 500) / 1000}
	}},
}

func ingest(ctx context.Context, tx *sql.Tx, t copyTable, r io.Reader, tr *tracker) error {
	stmt, err := tx.PrepareContext(ctx, t.insert)
	if err != nil {
		return err
	}
	defer stmt.Close()
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 65536), 2<<20)
	for scanner.Scan() {
		f := strings.SplitN(scanner.Text(), "\t", t.count+1)
		if len(f) < t.count {
			return formatError("incomplete MusicBrainz row")
		}
		tr.row()
		if args := t.args(f); args != nil {
			if _, err = stmt.ExecContext(ctx, args...); err != nil {
				return err
			}
		}
	}
	return scanner.Err()
}

func music(ctx context.Context, tx *sql.Tx, archive io.Reader, scope string, t *tracker) error {
	if _, err := tx.ExecContext(ctx, scratchSchema); err != nil {
		return err
	}
	seen := map[string]bool{}
	tr := tar.NewReader(io.LimitReader(boundedReader{ctx, archive}, 160<<30))
	for {
		header, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		if header.Typeflag != tar.TypeReg {
			continue
		}
		name := strings.TrimPrefix(strings.TrimPrefix(header.Name, "./"), "mbdump/")
		spec, ok := copies[name]
		if !ok {
			continue
		}
		if seen[name] {
			return formatError("duplicate MusicBrainz table")
		}
		t.table(name)
		if err := ingest(ctx, tx, spec, tr, t); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
		seen[name] = true
	}
	if len(seen) != len(copies) {
		return formatError("missing MusicBrainz core tables")
	}
	t.phase("merge", t.written(), 0)
	if testMerge != nil {
		testMerge(ctx, t.files)
	}
	merge := mergeSchema
	if scopeKind(scope) == "links" {
		merge += " WHERE c.id IS NOT NULL OR s.rec IS NOT NULL"
	}
	if _, err := tx.ExecContext(ctx, merge); err != nil {
		return err
	}
	t.phase("index", t.written(), 0)
	_, err := tx.ExecContext(ctx, indexSchema)
	return err
}

// The archive's uncompressed size is unknown; progress counts the
// compressed bytes read, which is honest and ends at 100 %.
// testMerge stands in for a long merge in tests. Nil in production.
var testMerge func(ctx context.Context, files []string)

func importMusic(ctx context.Context, tx *sql.Tx, path, scope string, t *tracker) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	if info, err := f.Stat(); err == nil {
		t.phase("import", 0, info.Size())
	}
	return music(ctx, tx, bzip2.NewReader(bufio.NewReaderSize(counting{f, t}, 1<<20)), scope, t)
}

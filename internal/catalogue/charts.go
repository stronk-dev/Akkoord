package catalogue

import (
	"archive/zip"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"os"
	"regexp"
	"strings"
)

// Never use arbitrary source text as song text. Keep a conservative subset
// of chord symbols. Chordonomicon writes Cs for C# and Amin for Am.
var symbol = regexp.MustCompile(`^([A-G])([s#b]?)(maj|min|m|dim|aug|sus|add|M)?(2|4|5|6|7|9|11|13)?(/[A-G][s#b]?)?$`)

func chord(raw string) string {
	raw = strings.Replace(raw, ":", "", 1)
	parts := symbol.FindStringSubmatch(raw)
	if parts == nil {
		return ""
	}
	if parts[3] == "min" {
		parts[3] = "m"
	}
	if parts[3] == "maj" && parts[4] == "" {
		parts[3] = ""
	}
	return parts[1] + strings.ReplaceAll(parts[2], "s", "#") + parts[3] + parts[4] + strings.ReplaceAll(parts[5], "s", "#")
}
func progression(tokens []string) string {
	var out []string
	for _, s := range tokens {
		if raw := chord(s); raw != "" {
			if len(out) == 1024 {
				return ""
			}
			out = append(out, raw)
		}
	}
	return strings.Join(out, " ")
}

// Chordonomicon marks its parts with tags such as <verse_1> or <chorus_2>.
// Only the known part names survive, normalised; any other tag is dropped.
var partTag = regexp.MustCompile(`^<(intro|verse|chorus|bridge|outro|solo|instrumental|interlude)(?:_([0-9]{1,2}))?>$`)

// tagged keeps the part tags in front of their chords. A tag without
// chords is dropped; a chart without chords is empty.
func tagged(tokens []string) string {
	var out []string
	chords, tags := 0, 0
	pending := ""
	for _, s := range tokens {
		if m := partTag.FindStringSubmatch(s); m != nil {
			n := m[2]
			if n == "" || n == "0" {
				n = "1"
			}
			pending = "<" + m[1] + "_" + strings.TrimLeft(n, "0") + ">"
			continue
		}
		raw := chord(s)
		if raw == "" {
			continue
		}
		if chords == 1024 {
			return ""
		}
		if pending != "" && tags < 64 {
			out = append(out, pending)
			tags++
		}
		pending = ""
		out = append(out, raw)
		chords++
	}
	if chords == 0 {
		return ""
	}
	return strings.Join(out, " ")
}
func chordonomicon(ctx context.Context, tx *sql.Tx, r io.Reader, t *tracker) error {
	if _, err := tx.ExecContext(ctx, "CREATE TABLE charts(spotify TEXT PRIMARY KEY,id TEXT,chords TEXT) WITHOUT ROWID"); err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx, "INSERT OR IGNORE INTO charts VALUES(?,?,?)")
	if err != nil {
		return err
	}
	defer stmt.Close()
	// Allow quoted line breaks, with an independent byte budget per row.
	const maxRow = 1 << 20
	limit := &io.LimitedReader{R: r, N: maxRow}
	reader := csv.NewReader(limit)
	reader.ReuseRecord = true
	cols := map[string]int{}
	header := false
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		begin := reader.InputOffset()
		row, err := reader.Read()
		if limit.N == 0 && reader.InputOffset()-begin >= maxRow {
			return formatError("oversized Chordonomicon row")
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		limit.N += reader.InputOffset() - begin
		if !header {
			for i, col := range row {
				cols[col] = i
			}
			for _, col := range []string{"spotify_song_id", "id", "chords"} {
				if _, ok := cols[col]; !ok {
					return formatError("unknown Chordonomicon schema")
				}
			}
			header = true
			continue
		}
		if len(row) != len(cols) {
			return formatError("invalid Chordonomicon row")
		}
		t.row()
		sp := row[cols["spotify_song_id"]]
		if !spotifyID.MatchString(sp) {
			continue
		}
		seq := tagged(strings.Fields(row[cols["chords"]]))
		if seq == "" {
			continue
		}
		if _, err := stmt.ExecContext(ctx, sp, row[cols["id"]], seq); err != nil {
			return err
		}
	}
}

// Frozen release v1.0.0. Only its named CC BY collections are eligible.
// New, unrecognised, CC BY-NC-SA or otherwise ambiguous partitions stay out.
var jamsPath = regexp.MustCompile(`^[^/]+/partitions/(biab-internet-corpus|billboard|ireal-pro|isophonics|jazz-corpus|nottingham|real-book|robbie-williams|rock-corpus|rwc-pop|schubert-winterreise|uspop2002|weimar|when-in-rome|wikifonia)/choco/jams/([A-Za-z0-9_-]+)\.jams$`)

func jam(file *zip.File) (artist, title, sequence string, err error) {
	f, err := file.Open()
	if err != nil {
		return "", "", "", err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 2<<20+1))
	if err != nil || len(b) > 2<<20 {
		return "", "", "", formatError("invalid JAMS file")
	}
	var data struct {
		Meta        struct{ Artist, Title string } `json:"file_metadata"`
		Sandbox     struct{ Performers, Composers []string }
		Annotations []struct {
			Namespace string
			Data      []struct{ Value json.RawMessage }
		}
	}
	if json.Unmarshal(b, &data) != nil {
		return "", "", "", nil
	}
	artist = strings.TrimSpace(data.Meta.Artist)
	if artist == "" && len(data.Sandbox.Performers) > 0 {
		artist = data.Sandbox.Performers[0]
	}
	if artist == "" && len(data.Sandbox.Composers) > 0 {
		artist = data.Sandbox.Composers[0]
	}
	title = strings.TrimSpace(data.Meta.Title)
	if title == "" || len(artist) > 640 || len(title) > 640 {
		return "", "", "", nil
	}
	for _, a := range data.Annotations {
		if a.Namespace != "chord" && a.Namespace != "chord_harte" {
			continue
		}
		var tokens []string
		for _, ob := range a.Data {
			var raw string
			if json.Unmarshal(ob.Value, &raw) == nil {
				tokens = append(tokens, raw)
			}
		}
		if seq := progression(tokens); seq != "" {
			return artist, title, seq, nil
		}
	}
	return "", "", "", nil
}
func choco(ctx context.Context, tx *sql.Tx, path string, t *tracker) error {
	archive, err := zip.OpenReader(path)
	if err != nil {
		return err
	}
	defer archive.Close()
	if _, err = tx.ExecContext(ctx, `CREATE TABLE charts(id TEXT PRIMARY KEY,artist TEXT,title TEXT,chords TEXT); CREATE INDEX by_title ON charts(title COLLATE NOCASE)`); err != nil {
		return err
	}
	var size uint64
	var total int64
	for _, f := range archive.File {
		total += int64(f.CompressedSize64)
	}
	t.phase("import", 0, total)
	for _, f := range archive.File {
		t.add(int64(f.CompressedSize64))
		if err := ctx.Err(); err != nil {
			return err
		}
		m := jamsPath.FindStringSubmatch(f.Name)
		if m == nil || f.UncompressedSize64 > 2<<20 {
			continue
		}
		size += f.UncompressedSize64
		if size > 6<<30 {
			return formatError("JAMS extraction limit reached")
		}
		artist, title, seq, err := jam(f)
		if err != nil {
			return err
		}
		if seq == "" {
			continue
		}
		t.row()
		if _, err = tx.ExecContext(ctx, "INSERT INTO charts VALUES(?,?,?,?)", m[1]+"/"+m[2], artist, title, seq); err != nil {
			return err
		}
	}
	return nil
}
func importCharts(ctx context.Context, tx *sql.Tx, id, path string, t *tracker) error {
	if id == "choco" {
		return choco(ctx, tx, path, t)
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	if info, err := f.Stat(); err == nil {
		t.phase("import", 0, info.Size())
	}
	return chordonomicon(ctx, tx, counting{f, t}, t)
}

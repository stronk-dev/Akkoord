package transfer

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

// importReport is all import-band prints: counts and ids of the target, never
// names, song text, paths, tokens or codes.
type importReport struct {
	Status    string     `json:"status"` // imported | rejected
	Workspace int64      `json:"workspace,omitempty"`
	Digest    string     `json:"manifest_sha256,omitempty"`
	Schema    int        `json:"schema,omitempty"`
	Counts    *counts    `json:"counts,omitempty"`
	Seats     int        `json:"seats_to_claim,omitempty"`
	Restored  *restored  `json:"restored,omitempty"`
	Omitted   *omissions `json:"source_omissions,omitempty"`
	Policy    []string   `json:"policy"`
	Error     string     `json:"error,omitempty"`
}

// restored counts the assets written (V07) and what the server still does
// with them: derive files, remove a location it could not remove here, and
// move originals to where the placement table keeps them.
type restored struct {
	Attachments     int `json:"attachments"`
	Recordings      int `json:"recordings"`
	Photos          int `json:"photos"`
	Videos          int `json:"videos"`
	DerivePending   int `json:"derive_pending"`
	LocationPending int `json:"location_pending"`
	PlacementQueued int `json:"placement_queued"`
}

// ImportBand restores a band bundle into a new, isolated band on this
// server (V06). The manifest digest, obtained independently from the
// source, is required: a write is never "unverified". The bundle is checked
// exactly as preview-band checks it, every blob is hashed again as it is
// read, and everything is written in one transaction.
func ImportBand(args []string, out io.Writer) error {
	r := importReport{Status: "rejected", Policy: append([]string{
		"Import into a new band only. Never merged into an existing band.",
		"Seats stay unclaimed. No account, session, passkey, invite, share link or key is imported or created.",
		"Only shared band material is restored, shared with the band and never wider. Locations are removed as at upload; what this server cannot clean here stays hidden until its media processing does.",
		"Derived files are never imported: this server makes them again.",
		"Shared links arrive as intents a lid may share again; they grant nothing. The band page arrives switched off.",
	}, transferPolicy...)}
	ws, err := r.run(args)
	if err != nil {
		r.Error = err.Error()
	} else {
		r.Status, r.Workspace = "imported", ws
	}
	if e := json.NewEncoder(out).Encode(r); e != nil {
		return errors.New("could not write import report")
	}
	return err
}

func (r *importReport) run(args []string) (int64, error) {
	const usage = "usage: akkoord import-band -data akkoord.db -sha256 HEX [-recordings DIR] [-media DIR] bundle.zip"
	var data, expected, recDir, mediaDir string
	for len(args) > 1 && strings.HasPrefix(args[0], "-") {
		switch args[0] {
		case "-data":
			data = args[1]
		case "-sha256":
			expected = strings.ToLower(args[1])
		case "-recordings":
			recDir = args[1]
		case "-media":
			mediaDir = args[1]
		default:
			return 0, errors.New(usage)
		}
		args = args[2:]
	}
	if len(args) != 1 || args[0] == "" || strings.HasPrefix(args[0], "-") || data == "" {
		return 0, errors.New(usage)
	}
	if !hexDigest(expected) {
		return 0, errors.New("pass -sha256 with the 64-digit SHA-256 of manifest.json, obtained from the source separately")
	}
	if info, err := os.Stat(data); err != nil || !info.Mode().IsRegular() {
		return 0, errors.New("choose this server's existing database with -data")
	}
	if recDir == "" {
		recDir = filepath.Join(filepath.Dir(data), "recordings")
	}
	if mediaDir == "" {
		mediaDir = filepath.Join(filepath.Dir(data), "media")
	}
	ctx := context.Background()
	conn, err := db.Open(ctx, data)
	if err != nil {
		return 0, errors.New("cannot open this server's database")
	}
	defer conn.Close()
	return r.load(ctx, &store.Store{DB: conn}, args[0], expected, "", recDir, mediaDir, nil)
}

// load checks the bundle at path against the manifest digest expected (and,
// for a move, the content digest), restores it in one transaction and runs
// then inside that transaction (a received move, transfer/move.go).
func (r *importReport) load(ctx context.Context, st *store.Store, path, expected, content, recDir, mediaDir string,
	then func(*sql.Tx, int64, map[string]map[int64]int64) error) (int64, error) {
	conn := st.DB
	f, size, err := openBundle(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	var p report
	if err := p.inspect(f, size, expected); err != nil {
		return 0, err
	}
	r.Digest, r.Schema, r.Counts, r.Omitted = p.Digest, p.Schema, p.Counts, p.Omitted
	g, err := p.graph()
	if err != nil {
		return 0, err
	}
	r.Seats = len(g.People)
	if content != "" && g.Content != content {
		return 0, errors.New("the bundle's content is not the one the offer names")
	}
	var prior int64
	if conn.QueryRowContext(ctx, `SELECT workspace_id FROM band_imports WHERE manifest_sha256 = ? OR content_sha256 = ?`, p.Digest, g.Content).Scan(&prior) == nil {
		return 0, store.ErrImported{Workspace: prior}
	}
	s := newStager(p.Digest, recDir, mediaDir)
	s.sweep()
	if err := p.assets(&g, s); err != nil {
		s.undo()
		return 0, err
	}
	g.Install, g.Then = s.install, then
	ws, err := st.ImportBand(ctx, g)
	if err != nil {
		s.undo()
		var already store.ErrImported
		if errors.As(err, &already) {
			return 0, err
		}
		// Database errors may quote values; say only that nothing was written.
		return 0, errors.New("import failed and was rolled back: nothing was written")
	}
	s.sweep()
	r.Restored = &restored{Attachments: len(g.Files), Recordings: s.recordings, Photos: s.photos, Videos: s.videos,
		DerivePending: s.derive, LocationPending: s.waiting}
	// Placement follows the table, as for an upload; the server's periodic
	// reconcile does the same if this process stops here.
	for _, id := range s.rows["recording"] {
		st.ScheduleStorage(ctx, id)
	}
	for _, id := range s.rows["media"] {
		st.ScheduleMediaStorage(ctx, id)
	}
	conn.QueryRowContext(ctx, `SELECT count(*) FROM jobs WHERE workspace_id = ? AND kind = 'storage'`, ws).Scan(&r.Restored.PlacementQueued)
	return ws, nil
}

// graph reads every graph blob again, checks its digest as read, and maps
// the manifest onto the store's import graph.
func (p *report) graph() (store.BandImport, error) {
	m := p.m
	read := func(id int64, b blob) (string, error) {
		f := p.files[b.Path]
		if f == nil || b.Size > maxText {
			return "", fmt.Errorf("object %d: missing or over 4 MiB", id)
		}
		var buf bytes.Buffer
		h := sha256.New()
		if err := readEntry(f, io.MultiWriter(&buf, h)); err != nil || hex.EncodeToString(h.Sum(nil)) != b.SHA256 {
			return "", fmt.Errorf("object %d: changed while importing, obtain a fresh bundle", id)
		}
		if !utf8.Valid(buf.Bytes()) {
			return "", fmt.Errorf("object %d: not UTF-8 text", id)
		}
		return buf.String(), nil
	}
	readJSON := func(id int64, b blob, open byte) (string, error) {
		s, err := read(id, b)
		if err != nil {
			return "", err
		}
		t := strings.TrimSpace(s)
		if !json.Valid([]byte(t)) || t == "" || t[0] != open {
			return "", fmt.Errorf("object %d: expected a JSON document of its kind", id)
		}
		return s, nil
	}
	g := store.BandImport{Digest: p.Digest, Content: contentDigest(m), Band: m.Band}
	for _, x := range m.People {
		pp := store.ImportPerson{Key: x.ID, Name: x.Name, Tier: x.Tier, Instrument: x.Instrument}
		for _, ro := range x.Roles {
			pp.Roles = append(pp.Roles, store.ImportRole{Role: ro.Role, Usual: ro.Usual})
		}
		g.People = append(g.People, pp)
	}
	for _, s := range m.Songs {
		g.Songs = append(g.Songs, store.ImportSong{Key: s.ID, Head: s.Head, VersionOf: s.VersionOf, BandRow: s.BandRow, ForkRow: s.ForkRow,
			ForkRev: s.ForkRev, Grips: s.Grips, VersionName: s.VersionName, Status: s.Status, Old: s.Old})
	}
	sheets := map[int64]string{}
	for _, s := range m.Snapshots {
		body, err := readJSON(s.ID, s.File, '{')
		if err != nil {
			return g, err
		}
		sheets[s.ID] = body
	}
	for _, v := range m.Revisions {
		body, err := read(v.ID, v.File)
		if err != nil {
			return g, err
		}
		g.Revisions = append(g.Revisions, store.ImportRevision{Key: v.ID, Song: v.Song, Parent: v.Parent, Author: v.Author,
			Kind: v.Kind, Label: v.Label, Body: body, Sheet: sheets[v.Sheet], At: v.At})
	}
	for _, x := range m.Grips {
		body, err := readJSON(x.ID, x.File, '{')
		if err != nil {
			return g, err
		}
		g.Grips = append(g.Grips, store.ImportGrips{Key: x.ID, Song: x.Song, Name: x.Name, Body: body})
	}
	for _, l := range m.Ink {
		strokes, err := readJSON(l.ID, l.File, '[')
		if err != nil {
			return g, err
		}
		g.Ink = append(g.Ink, store.ImportInk{Song: l.Song, Layer: l.Layer, UpdatedBy: l.UpdatedBy, Strokes: strokes, At: l.At})
	}
	for _, sl := range m.Setlists {
		set := store.ImportSetlist{Key: sl.ID, Name: sl.Name, Date: sl.Date, Place: sl.Place, Items: []store.ImportSlot{}}
		for _, it := range sl.Items {
			set.Items = append(set.Items, store.ImportSlot{Song: it.Song, Version: it.Version, Break: it.Break, Join: it.Join,
				Medley: it.Medley, Note: it.Note, Transpose: it.Transpose, Capo: it.Capo, BPM: it.BPM})
		}
		g.Setlists = append(g.Setlists, set)
	}
	rest, err := restGraph(m)
	if err != nil {
		return g, err
	}
	g.Rest = rest
	// Own grips and pen (V14), held for their person's seat; own recordings
	// are staged with the assets.
	for _, o := range m.Own {
		var open byte
		switch o.Kind {
		case "grips":
			open = '{'
		case "ink":
			open = '['
		default:
			continue
		}
		body, err := readJSON(o.ID, o.File, open)
		if err != nil {
			return g, err
		}
		g.Own = append(g.Own, store.ImportOwn{Person: o.Person, Song: o.Song, At: o.At, Kind: o.Kind, Name: o.Name, Body: body})
	}
	return g, nil
}

// contentDigest is the SHA-256 of the manifest without the source's own
// counts of what stayed behind (V08): the same band content gives the same
// digest, whether it came from the source again or from a re-export of a
// band imported from it. The blobs' digests are part of it.
func contentDigest(m manifest) string {
	m.Omitted = omissions{}
	b, err := json.Marshal(m)
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

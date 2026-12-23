package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
)

// A band restored from a band bundle (import-band, DESIGN §9f). The transfer package validates the bundle, its bytes and its graph
// and hands over this plain graph with bundle-local keys. ImportBand writes
// it into a NEW band in one transaction: no source id survives, no account
// is bound to a seat (only an explicit claim on the target may do that,
// V05), and no access link, invite, session or secret exists in the model.

// BandImport is one validated band graph. Keys are bundle-local.
type BandImport struct {
	Digest    string // SHA-256 of the bundle's manifest: one import per server
	Band      string
	People    []ImportPerson
	Songs     []ImportSong
	Revisions []ImportRevision // any order: parents are written first
	Grips     []ImportGrips
	Ink       []ImportInk
	Setlists  []ImportSetlist
}

type ImportPerson struct {
	Key                    int64
	Name, Tier, Instrument string
	Roles                  []ImportRole
}

type ImportRole struct {
	Role  string
	Usual bool
}

// ImportSong is a song root or one of its versions (arrangements).
type ImportSong struct {
	Key, Head, VersionOf, BandRow, ForkRow, ForkRev, Grips int64
	VersionName, Status                                    string
	Old                                                    bool
}

type ImportRevision struct {
	Key, Song, Parent, Author int64
	Kind, Label, Body         string
	Sheet                     string // the grips snapshot; "" for none
	At                        int64  // unix s
}

type ImportGrips struct {
	Key, Song  int64 // Song 0: band grips without a song
	Name, Body string
}

type ImportInk struct {
	Song, Layer, UpdatedBy int64 // Layer 0: the band's layer, else a person's key
	Strokes                string
	At                     int64
}

type ImportSetlist struct {
	Name, Date, Place string
	Items             []ImportSlot
}

// ImportSlot is one set item; its JSON is the set body's own item shape.
type ImportSlot struct {
	Song      int64  `json:"song,omitempty"`
	Version   int64  `json:"version,omitempty"`
	Break     bool   `json:"break,omitempty"`
	Join      bool   `json:"join,omitempty"`
	Medley    string `json:"medley,omitempty"`
	Note      string `json:"note,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	Capo      int    `json:"capo,omitempty"`
	BPM       int    `json:"bpm,omitempty"`
}

// ErrImported: this bundle was already imported on this server.
type ErrImported struct{ Workspace int64 }

func (e ErrImported) Error() string {
	return fmt.Sprintf("already imported as band %d: delete that band first to import this bundle again", e.Workspace)
}

// ImportBand writes g into a new band and returns its id. Any error rolls
// everything back.
func (s *Store) ImportBand(ctx context.Context, g BandImport) (int64, error) {
	var prior int64
	err := s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM band_imports WHERE manifest_sha256 = ?`, g.Digest).Scan(&prior)
	if err == nil {
		return 0, ErrImported{prior}
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	slug := s.freeSlug(ctx, g.Band) // before the transaction: it reads through s.DB
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	t := now()
	exec := func(q string, args ...any) (int64, error) {
		res, err := tx.ExecContext(ctx, q, args...)
		if err != nil {
			return 0, err
		}
		return res.LastInsertId()
	}
	ws, err := exec(`INSERT INTO workspaces(name, slug, plan) VALUES (?, ?, `+defaultPlanSQL+`)`, g.Band, slug)
	if err != nil {
		return 0, err
	}
	at := nowMS()
	for _, c := range DefaultChannels {
		if _, err := exec(`INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES (?, ?, 'channel', ?, ?, ?)`, c[1], ws, c[0], at, at); err != nil {
			return 0, err
		}
	}
	// Seats: named members without an account, recovery or inviter.
	seat := map[int64]int64{}
	for _, p := range g.People {
		id, err := exec(`INSERT INTO members(workspace_id, display_name, tier, instrument) VALUES (?,?,?,?)`, ws, p.Name, p.Tier, p.Instrument)
		if err != nil {
			return 0, err
		}
		seat[p.Key] = id
		for _, r := range p.Roles {
			if _, err := exec(`INSERT INTO member_roles(member_id, role, usual) VALUES (?,?,?)`, id, r.Role, r.Usual); err != nil {
				return 0, err
			}
		}
	}
	nullable := func(m map[int64]int64, k int64) any {
		if v, ok := m[k]; ok && k != 0 {
			return v
		}
		return nil
	}
	// Songs first (no head yet), then grips, then revisions parent first.
	born := map[int64]int64{} // song key → earliest revision time of its arrangement
	headAt := map[int64]int64{}
	for _, r := range g.Revisions {
		if b, ok := born[r.Song]; !ok || r.At < b {
			born[r.Song] = r.At
		}
	}
	for _, sg := range g.Songs {
		if sg.BandRow != 0 {
			born[sg.Key] = born[sg.BandRow]
		}
	}
	song := map[int64]int64{}
	for _, sg := range g.Songs {
		c := born[sg.Key]
		if c == 0 {
			c = t
		}
		id, err := exec(`INSERT INTO songs(workspace_id, status, version_name, created_at, updated_at) VALUES (?,?,?,?,?)`, ws, sg.Status, sg.VersionName, c, c)
		if err != nil {
			return 0, err
		}
		song[sg.Key] = id
	}
	grips := map[int64]int64{}
	for _, gr := range g.Grips {
		id, err := exec(`INSERT INTO voicing_sheets(workspace_id, song_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?,?)`,
			ws, nullable(song, gr.Song), gr.Name, gr.Body, t, t)
		if err != nil {
			return 0, err
		}
		grips[gr.Key] = id
	}
	rev := map[int64]int64{}
	revBody := map[int64]string{}
	for pending := g.Revisions; len(pending) > 0; {
		var next []ImportRevision
		for _, r := range pending {
			if _, ok := rev[r.Parent]; r.Parent != 0 && !ok {
				next = append(next, r)
				continue
			}
			sheet := r.Sheet
			if sheet == "" {
				sheet = emptySheet
			}
			id, err := exec(`INSERT INTO revisions(song_id, parent_id, author_id, body, created_at, kind, label, sheet_json) VALUES (?,?,?,?,?,?,?,?)`,
				song[r.Song], nullable(rev, r.Parent), nullable(seat, r.Author), r.Body, r.At, r.Kind, r.Label, sheet)
			if err != nil {
				return 0, err
			}
			rev[r.Key], revBody[r.Key] = id, r.Body
			headAt[r.Key] = r.At
		}
		if len(next) == len(pending) {
			return 0, errors.New("revision parents do not resolve") // validated before; never guess
		}
		pending = next
	}
	// Links between arrangements, then heads (setHead derives title, key and
	// facts from the text and mirrors a Bandversie onto its root).
	for _, sg := range g.Songs {
		var old, manual any
		if sg.Old {
			old = t
		}
		if sg.VersionOf == 0 && (sg.Status == "oefenen" || sg.Status == "klaar") {
			manual = t * 1000 // DESIGN §4e: holds until a gig after it or a change on the chip
		}
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_of = ?, band_row = ?, fork_row = ?, fork_rev = ?, version_old = ?, voicing_sheet_id = ?, status_manual = ? WHERE id = ?`,
			nullable(song, sg.VersionOf), nullable(song, sg.BandRow), nullable(song, sg.ForkRow), nullable(rev, sg.ForkRev), old, nullable(grips, sg.Grips), manual, song[sg.Key]); err != nil {
			return 0, err
		}
	}
	for _, sg := range g.Songs {
		if sg.BandRow != 0 {
			continue // mirrors its Bandversie through syncBand
		}
		if err := setHead(ctx, tx, song[sg.Key], rev[sg.Head], revBody[sg.Head], headAt[sg.Head]); err != nil {
			return 0, err
		}
	}
	for _, l := range g.Ink {
		layer := int64(0)
		if l.Layer != 0 {
			layer = seat[l.Layer]
		}
		if _, err := exec(`INSERT INTO ink(song_id, layer, strokes, rev, updated_by, updated_at) VALUES (?,?,?,1,?,?)`,
			song[l.Song], layer, l.Strokes, nullable(seat, l.UpdatedBy), l.At); err != nil {
			return 0, err
		}
	}
	for _, sl := range g.Setlists {
		items := make([]ImportSlot, len(sl.Items))
		for i, it := range sl.Items {
			it.Song, it.Version = song[it.Song], song[it.Version]
			items[i] = it
		}
		body, err := json.Marshal(struct {
			Date  string       `json:"date,omitempty"`
			Place string       `json:"place,omitempty"`
			Items []ImportSlot `json:"items"`
		}{sl.Date, sl.Place, items})
		if err != nil {
			return 0, err
		}
		if _, err := exec(`INSERT INTO setlists(workspace_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?)`, ws, sl.Name, string(body), t, t); err != nil {
			return 0, err
		}
	}
	if _, err := exec(`INSERT INTO band_imports(workspace_id, manifest_sha256, imported_at) VALUES (?,?,?)`, ws, g.Digest, t); err != nil {
		return 0, err
	}
	return ws, tx.Commit()
}

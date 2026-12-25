package store

import (
	"cmp"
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
	Content   string // SHA-256 of the manifest without the source's omission counts: one import of the same band (V08)
	Band      string
	People    []ImportPerson
	Songs     []ImportSong
	Revisions []ImportRevision // any order: parents are written first
	Grips     []ImportGrips
	Ink       []ImportInk
	Setlists  []ImportSetlist
	// Assets (V07). Install moves an asset's verified, prepared files to
	// their final names for row id; it runs inside the transaction, so the
	// rows and their files appear together. kind: recording | media.
	Files      []ImportFile
	Recordings []ImportRecording // originals before the takes cut from them
	Media      []ImportMedia
	Install    func(kind string, key, id int64) error
	Rest       ImportRest // V13
	// Own grips and pen a member took by their own consent (V14): held in
	// seat_carry for their seat until its claim is settled (carry.go). Own
	// recordings are Recordings with Own set.
	Own []ImportOwn
	// Then, when set, runs inside the same transaction once every row is
	// written, with the bundle key → new row id of each kind (person, song,
	// revision, setlist, recording, media): a received move marks the band
	// and keeps the map with it (moves.go).
	Then func(tx *sql.Tx, ws int64, ids map[string]map[int64]int64) error
}

// ImportOwn is a personal grip collectie (kind grips, Body the sheet JSON)
// or private pen on a song (kind ink, Body the strokes) of one person.
type ImportOwn struct {
	Person, Song, At int64
	Kind, Name, Body string
}

// ImportFile is a PDF on a song.
type ImportFile struct {
	Song, Owner, At int64
	Name            string
	Mime            string // "" is a PDF (bundles before M48)
	Data            []byte
}

// ImportRecording is a recording the band shared on the source: it arrives
// shared with the band (never wider), with its uploader's seat, its night,
// links and edit document. Derived files are not part of it.
type ImportRecording struct {
	Key, Owner, Song, Version, Setlist, Source, At, Size int64
	Event                                                int64 // V13
	Name, Day, Part, Kind, State, Origin, Ext, Mime      string
	SourceChapter, StemGroup, StemLabel                  string
	Duration, Gain                                       float64
	Norm, Take, OwnWork, Aanhang, Kept                   bool
	Chapters                                             []ImportChapter
	Skips                                                json.RawMessage
	// Own: a private recording its uploader took by their own consent
	// (V14). It arrives held for that seat: private, with no uploader and no
	// owner account, so nobody sees it until the seat's claim is settled.
	Own bool
}

// ImportChapter is a chapter in the app's own JSON shape (server.recChapter),
// with bundle song keys until written.
type ImportChapter struct {
	ID      string          `json:"id,omitempty"`
	Start   float64         `json:"start"`
	End     float64         `json:"end"`
	Title   string          `json:"title"`
	Song    int64           `json:"song,omitempty"`
	Version int64           `json:"version,omitempty"`
	Item    *int            `json:"item,omitempty"`
	Marks   json.RawMessage `json:"marks,omitempty"`
	Gain    float64         `json:"gain,omitempty"`
	Omit    bool            `json:"omit,omitempty"`
	Keep    bool            `json:"keep,omitempty"`
}

// ImportMedia is a shared photo or video. State and Warn come from the
// offline preparation: an item that may still hold its location arrives
// hidden (processing, warn meta) until this server's mclean removes it.
type ImportMedia struct {
	Key, Owner, Song, At, TakenAt, Size, Bytes int64
	Event                                      int64 // V13
	Day, Part, Kind, State, Warn, Name, Ext    string
	Mime, SHA, TakenSrc                        string
	Width, Height                              int
	Duration                                   float64
	Thumb, Display                             bool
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
	Key               int64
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
	Capo      *int   `json:"capo,omitempty"` // nil: the song's own capo; 0: none
	BPM       *int   `json:"bpm,omitempty"`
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
	err := s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM band_imports WHERE manifest_sha256 = ? OR content_sha256 = ?`, g.Digest, g.Content).Scan(&prior)
	if err == nil {
		return 0, ErrImported{prior}
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	if g.Install == nil && len(g.Recordings)+len(g.Media) > 0 {
		return 0, errors.New("assets need their files installed")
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
		layer, strokes := int64(0), l.Strokes
		if l.Layer != 0 {
			layer = seat[l.Layer]
		} else {
			strokes = MapInkAuthors(strokes, func(p int64) int64 { return seat[p] }) // drawers (S59)
		}
		if _, err := exec(`INSERT INTO ink(song_id, layer, strokes, rev, updated_by, updated_at) VALUES (?,?,?,1,?,?)`,
			song[l.Song], layer, strokes, nullable(seat, l.UpdatedBy), l.At); err != nil {
			return 0, err
		}
	}
	set := map[int64]int64{}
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
		id, err := exec(`INSERT INTO setlists(workspace_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?)`, ws, sl.Name, string(body), t, t)
		if err != nil {
			return 0, err
		}
		set[sl.Key] = id
	}
	event, err := importAgenda(ctx, tx, ws, g.Rest, seat, set)
	if err != nil {
		return 0, err
	}
	rec, media, err := importAssets(ctx, tx, ws, g, seat, song, set, event)
	if err != nil {
		return 0, err
	}
	if err := importRest(ctx, tx, ws, g.Rest, seat, song, rev, grips, set, event, rec, media); err != nil {
		return 0, err
	}
	for _, o := range g.Own {
		if _, err := exec(`INSERT INTO seat_carry(member_id, kind, song_id, name, body, at) VALUES (?,?,?,?,?,?)`,
			seat[o.Person], o.Kind, nullable(song, o.Song), o.Name, o.Body, o.At); err != nil {
			return 0, err
		}
	}
	if _, err := exec(`INSERT INTO band_imports(workspace_id, manifest_sha256, content_sha256, imported_at) VALUES (?,?,nullif(?,''),?)`, ws, g.Digest, g.Content, t); err != nil {
		return 0, err
	}
	if g.Then != nil {
		ids := map[string]map[int64]int64{"person": seat, "song": song, "revision": rev, "setlist": set, "recording": rec, "media": media}
		if err := g.Then(tx, ws, ids); err != nil {
			return 0, err
		}
	}
	return ws, tx.Commit()
}

// importAssets writes the band's PDFs, recordings, photos and videos (V07)
// and has their files installed under the new ids, all in tx.
func importAssets(ctx context.Context, tx *sql.Tx, ws int64, g BandImport, seat, song, set, event map[int64]int64) (rec, media map[int64]int64, err error) {
	rec, media = map[int64]int64{}, map[int64]int64{}
	err = writeAssets(ctx, tx, ws, g, seat, song, set, event, rec, media)
	return rec, media, err
}

func writeAssets(ctx context.Context, tx *sql.Tx, ws int64, g BandImport, seat, song, set, event, rec, media map[int64]int64) error {
	ref := func(m map[int64]int64, k int64) any {
		if v, ok := m[k]; ok && k != 0 {
			return v
		}
		return nil
	}
	text := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	for _, f := range g.Files {
		if _, err := tx.ExecContext(ctx, `INSERT INTO song_files(workspace_id, song_id, name, mime, size, data, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
			ws, song[f.Song], f.Name, cmp.Or(f.Mime, MimePDF), len(f.Data), f.Data, ref(seat, f.Owner), f.At); err != nil {
			return err
		}
	}
	for _, r := range g.Recordings {
		chs := make([]ImportChapter, len(r.Chapters))
		for i, c := range r.Chapters {
			if c.Song != 0 {
				c.Song = song[c.Song]
			}
			if c.Version != 0 {
				c.Version = song[c.Version]
			}
			chs[i] = c
		}
		chapters, err := json.Marshal(chs)
		if err != nil {
			return err
		}
		origin := r.Origin
		if origin == "" {
			origin = DefaultOrigin(r.Kind, r.Song != 0, "")
		}
		sourceRev := 0
		if r.Take {
			sourceRev = 1 // in step with its source, which starts at rev 1 too
		}
		var id int64
		// Shared with the band since it was shared on the source; never an
		// event link (events stay behind), never a release or a helper. An
		// own recording (V14) is private, unshared and has no uploader yet.
		visibility, shared, uploader := "band", any(r.At), ref(seat, r.Owner)
		if r.Own {
			visibility, shared, uploader = "private", nil, nil
		}
		if err := tx.QueryRowContext(ctx, `INSERT INTO recordings(id, workspace_id, name, day, part, setlist_id, uploaded_by, ext, mime, size, received, state, duration,
			chapters_json, skips_json, created_at, updated_at, visibility, shared_at, gain, norm, source_id, source_chapter, source_rev, kept, for_aanhang,
			kind, song_id, stem_group, stem_label, own_work, version_id, origin, event_id)
			VALUES ((SELECT last_id+1 FROM recording_id_clock),?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
			ws, r.Name, r.Day, text(r.Part), ref(set, r.Setlist), uploader, r.Ext, r.Mime, r.Size, r.Size, r.State, r.Duration,
			string(chapters), string(r.Skips), r.At, r.At, visibility, shared, r.Gain, r.Norm, ref(rec, r.Source), r.SourceChapter, sourceRev, r.Kept, r.Aanhang,
			r.Kind, ref(song, r.Song), text(r.StemGroup), r.StemLabel, r.OwnWork, ref(song, r.Version), origin, ref(event, r.Event)).Scan(&id); err != nil {
			return err
		}
		if r.Own {
			if _, err := tx.ExecContext(ctx, `INSERT INTO seat_carry(member_id, kind, recording_id, at) VALUES (?, 'recording', ?, ?)`, seat[r.Owner], id, r.At); err != nil {
				return err
			}
		}
		if r.Source != 0 && rec[r.Source] == 0 {
			return errors.New("a take came before its source") // ordered by the caller; never guess
		}
		rec[r.Key] = id
		if err := g.Install("recording", r.Key, id); err != nil {
			return err
		}
	}
	for _, m := range g.Media {
		var id int64
		if err := tx.QueryRowContext(ctx, `INSERT INTO media(workspace_id, day, part, uploader_id, kind, state, shared_at, name, ext, mime, size, received,
			sha256, taken_at, taken_src, width, height, duration, thumb, display, bytes, warn, created_at, updated_at, song_id, event_id)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
			ws, m.Day, m.Part, ref(seat, m.Owner), m.Kind, m.State, m.At*1000, m.Name, m.Ext, m.Mime, m.Size, m.Size,
			m.SHA, m.TakenAt, m.TakenSrc, m.Width, m.Height, m.Duration, m.Thumb, m.Display, m.Bytes, m.Warn, m.At*1000, m.At*1000, ref(song, m.Song), event[m.Event]).Scan(&id); err != nil {
			return err
		}
		media[m.Key] = id
		if err := g.Install("media", m.Key, id); err != nil {
			return err
		}
	}
	return nil
}

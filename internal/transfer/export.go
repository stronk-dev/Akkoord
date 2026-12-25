package transfer

import (
	"archive/zip"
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
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// export-band writes the band bundle import-band restores (V08, DESIGN §9f):
// the same typed manifest, numbered in a canonical order so a band exported,
// imported elsewhere and exported again gives the same manifest after the
// documented normalisation (product/V08/README.md). It reads one snapshot
// of the database and the local recordings and media folders; it writes one
// file, readable only by the operator, because it holds the band's lyrics.
// Nothing outside the typed manifest can be written: no account, session,
// passkey, invite, share link, token, code or key has a field.

// exportReport is all export-band prints: counts and the manifest digest,
// never names, song text or paths.
type exportReport struct {
	Status  string     `json:"status"` // exported | rejected
	Digest  string     `json:"manifest_sha256,omitempty"`
	Schema  int        `json:"schema,omitempty"`
	Counts  *counts    `json:"counts,omitempty"`
	Omitted *omissions `json:"source_omissions,omitempty"`
	Blocked *conflicts `json:"source_conflicts,omitempty"`
	Policy  []string   `json:"policy"`
	Error   string     `json:"error,omitempty"`
}

// ExportBand writes a band bundle of one band of this server.
func ExportBand(args []string, out io.Writer) error {
	r := exportReport{Status: "rejected", Policy: []string{
		"The bundle holds the band's song texts: keep it with the operator, pass the manifest digest by a separate channel.",
		"Only shared band material travels. Private recordings, unshared media, personal grips and ink, accounts, sessions, passkeys, invites, share links, tokens and keys stay behind.",
		"What the band shared by link travels as an intent to share again, never the link; the band page travels switched off.",
		"Open uploads, joins, departures, reclaims, closures, storage moves and missing files block a bundle: finish them first.",
	}}
	err := r.run(args)
	if err == nil {
		r.Status = "exported"
	} else {
		r.Error = err.Error()
	}
	if e := json.NewEncoder(out).Encode(r); e != nil {
		return errors.New("could not write export report")
	}
	return err
}

func (r *exportReport) run(args []string) error {
	const usage = "usage: akkoord export-band -data akkoord.db -workspace-id N [-recordings DIR] [-media DIR] -out bundle.zip"
	var data, recDir, mediaDir, dest string
	var ws int64
	for len(args) > 1 && strings.HasPrefix(args[0], "-") {
		switch args[0] {
		case "-data":
			data = args[1]
		case "-workspace-id":
			ws, _ = strconv.ParseInt(args[1], 10, 64)
		case "-recordings":
			recDir = args[1]
		case "-media":
			mediaDir = args[1]
		case "-out":
			dest = args[1]
		default:
			return errors.New(usage)
		}
		args = args[2:]
	}
	if len(args) != 0 || data == "" || dest == "" || ws <= 0 {
		return errors.New(usage)
	}
	if info, err := os.Stat(data); err != nil || !info.Mode().IsRegular() {
		return errors.New("choose this server's existing database with -data")
	}
	if _, err := os.Lstat(dest); err == nil {
		return errors.New("the -out file exists: choose a new name")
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
		return errors.New("cannot open this server's database")
	}
	defer conn.Close()
	_, err = r.export(ctx, conn, ws, recDir, mediaDir, dest, nil)
	return err
}

// export writes the bundle of band ws to dest from one read snapshot and
// returns the exporter (its manifest and the row → bundle id map).
func (r *exportReport) export(ctx context.Context, conn *sql.DB, ws int64, recDir, mediaDir, dest string, elsewhere server.OriginalSource) (*exporter, error) {
	// One read snapshot: every row of the bundle comes from the same moment.
	tx, err := conn.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, errors.New("cannot read this server's database")
	}
	defer tx.Rollback()
	e := &exporter{ctx: ctx, tx: tx, ws: ws, recDir: recDir, mediaDir: mediaDir, elsewhere: elsewhere}
	if err := e.collect(); err != nil {
		return nil, err
	}
	r.Omitted, r.Blocked = &e.m.Omitted, &e.m.Blocked
	if e.m.Blocked != (conflicts{}) {
		return nil, errors.New("source conflicts: finish open uploads, joins, departures, reclaims, closures and storage moves, bring missing files home, and export again")
	}
	tx.Rollback()
	digest, c, err := e.write(dest)
	if err != nil {
		return nil, err
	}
	r.Digest, r.Schema, r.Counts = digest, e.m.Schema, c
	return e, nil
}

// exporter maps one band's rows onto the manifest. Row ids never leave it:
// bundle ids are assigned in a fixed order of kinds and, within a kind, in
// the order import-band writes them, so they come back the same.
type exporter struct {
	ctx              context.Context
	tx               *sql.Tx
	ws               int64
	recDir, mediaDir string
	m                manifest
	next             int64
	text             map[string][]byte     // blob path → bytes held in memory
	files            map[string]string     // blob path → a local file
	remote           map[string]remoteBlob // blob path → an original kept elsewhere
	elsewhere        server.OriginalSource // reads originals kept elsewhere (nil: the CLI; they count as missing)
	// Row id → bundle id of what travels (V13 refers to them).
	people, songs, revs, sets, grips, events, recs, media map[int64]int64
	recOrigin                                             map[int64]string          // bundle recording → judge origin (originals only)
	recChapters                                           map[int64]map[string]bool // bundle recording → its chapter ids
	mapped                                                []store.MoveMap           // row id → bundle id, kept by a move (moves.go)
}

// keep records which row became which bundle id.
func (e *exporter) keep(kind string, row, bundle int64) {
	e.mapped = append(e.mapped, store.MoveMap{Kind: kind, Bundle: bundle, RowID: row})
}

func (e *exporter) id() int64 { e.next++; return e.next }

func (e *exporter) textBlob(id int64, b []byte) blob {
	p := "blobs/" + strconv.FormatInt(id, 10)
	e.text[p] = b
	return blob{Path: p}
}

func (e *exporter) fileBlob(id int64, path string) blob {
	p := "blobs/" + strconv.FormatInt(id, 10)
	e.files[p] = path
	return blob{Path: p}
}

// remoteBlob is an original read from where its placement keeps it.
type remoteBlob struct {
	size   int64
	digest string
	open   func(context.Context) (io.ReadCloser, error)
}

// original is the blob of an original (kind "rec" or "media", row id):
// the file on this host, else the copy kept elsewhere when this server can
// read it (the way the backup does), else missing: bring it home first.
func (e *exporter) original(id int64, kind string, row int64, path string) blob {
	if regular(path) {
		return e.fileBlob(id, path)
	}
	if e.elsewhere != nil {
		if size, digest, open, ok := e.elsewhere.Original(e.ctx, kind, row); ok {
			p := "blobs/" + strconv.FormatInt(id, 10)
			e.remote[p] = remoteBlob{size: size, digest: digest, open: open}
			return blob{Path: p}
		}
	}
	e.m.Blocked.Missing++ // kept elsewhere out of reach, or lost
	return e.fileBlob(id, path)
}

// query runs q and calls scan for every row.
func (e *exporter) query(q string, scan func(*sql.Rows) error, args ...any) error {
	rows, err := e.tx.QueryContext(e.ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (e *exporter) count(q string, args ...any) int64 {
	var n int64
	if err := e.tx.QueryRowContext(e.ctx, q, args...).Scan(&n); err != nil {
		return 0
	}
	return n
}

func (e *exporter) collect() error {
	e.text, e.files, e.remote = map[string][]byte{}, map[string]string{}, map[string]remoteBlob{}
	m := &e.m
	m.Format, m.Version, m.Schema = format, version, db.Latest()
	if err := e.tx.QueryRowContext(e.ctx, `SELECT name FROM workspaces WHERE id = ?`, e.ws).Scan(&m.Band); err != nil {
		return errors.New("no band with that id on this server")
	}
	m.People, m.Songs, m.Revisions, m.Setlists = []person{}, []song{}, []revision{}, []setlist{}
	m.Grips, m.Snapshots, m.Ink, m.Assets = []grip{}, []snapshot{}, []ink{}, []asset{}
	m.Series, m.Events, m.Available, m.Agreements, m.Refs, m.Roles = []series{}, []event{}, []answer{}, []agreement{}, []songRef{}, []songRoles{}
	m.Played, m.Gear, m.Comments, m.Ratings, m.Nights, m.Shares = []playedDay{}, []gearItem{}, []thread{}, []rating{}, []night{}, []share{}
	b := &m.Blocked
	ws := e.ws
	// Open activity blocks a transferable snapshot (V02).
	b.Departures = e.count(`SELECT count(*) FROM departures WHERE workspace_id = ? AND done_at IS NULL`, ws)
	b.Reclaims = e.count(`SELECT count(*) FROM reclaims WHERE workspace_id = ? AND state IN ('approving','code','waiting')`, ws)
	b.Closures = e.count(`SELECT count(*) FROM band_closures WHERE workspace_id = ?`, ws)
	b.TierChanges = e.count(`SELECT (SELECT count(*) FROM tier_requests WHERE workspace_id = ?1) + (SELECT count(*) FROM members WHERE workspace_id = ?1 AND tier = 'wacht' AND removed_at IS NULL)`, ws)
	b.Uploads = e.count(`SELECT (SELECT count(*) FROM recordings WHERE workspace_id = ?1 AND state = 'uploading' AND visibility = 'band' AND parent_id IS NULL)
		+ (SELECT count(*) FROM media WHERE workspace_id = ?1 AND state = 'uploading' AND shared_at IS NOT NULL)`, ws)
	b.Jobs = e.count(`SELECT count(*) FROM jobs WHERE workspace_id = ? AND kind = 'storage' AND state IN ('queued','leased')`, ws)

	// People: current members; a removed member or a waiting joiner is no
	// seat. Their revisions and uploads travel without a person (0).
	people := map[int64]int64{}
	var members []int64
	err := e.query(`SELECT id, display_name, tier, instrument FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier != 'wacht' ORDER BY id`, func(rows *sql.Rows) error {
		var id int64
		var p person
		if err := rows.Scan(&id, &p.Name, &p.Tier, &p.Instrument); err != nil {
			return err
		}
		p.ID = e.id()
		people[id] = p.ID
		e.keep("person", id, p.ID)
		members = append(members, id)
		m.People = append(m.People, p)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	for i, member := range members {
		err := e.query(`SELECT role, usual FROM member_roles WHERE member_id = ? ORDER BY role`, func(rows *sql.Rows) error {
			var ro role
			if err := rows.Scan(&ro.Role, &ro.Usual); err != nil {
				return err
			}
			m.People[i].Roles = append(m.People[i].Roles, ro)
			return nil
		}, member)
		if err != nil {
			return err
		}
	}
	e.people = people
	person := func(id sql.NullInt64) int64 { return people[id.Int64] }

	// Songs not in the trash (a root and its versions go to the trash together).
	type songRow struct {
		id, head                                       int64
		versionOf, bandRow, forkRow, forkRev, old, grp sql.NullInt64
		title, name, status                            string
	}
	var rows []songRow
	songs := map[int64]int64{}
	err = e.query(`SELECT id, coalesce(head_revision_id,0), version_of, band_row, fork_row, fork_rev, version_old, voicing_sheet_id, title, version_name, status
		FROM songs WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY id`, func(r *sql.Rows) error {
		var s songRow
		if err := r.Scan(&s.id, &s.head, &s.versionOf, &s.bandRow, &s.forkRow, &s.forkRev, &s.old, &s.grp, &s.title, &s.name, &s.status); err != nil {
			return err
		}
		songs[s.id] = e.id()
		e.keep("song", s.id, songs[s.id])
		rows = append(rows, s)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	bandRow := map[int64]int64{}
	for _, s := range rows {
		if s.bandRow.Valid {
			bandRow[s.id] = s.bandRow.Int64
		}
	}
	// Revisions of every arrangement, oldest first: a parent always comes
	// before its children, so import-band writes them in this order.
	revs := map[int64]int64{}
	revSong := map[int64]int64{}
	sheets := map[string]int64{}
	var sheetBodies []string
	type revRow struct {
		id, song, at      int64
		parent, author    sql.NullInt64
		kind, label, body string
		sheet             sql.NullString
	}
	var revRows []revRow
	err = e.query(`SELECT r.id, r.song_id, r.created_at, r.parent_id, r.author_id, r.kind, r.label, r.body, r.sheet_json
		FROM revisions r JOIN songs s ON s.id = r.song_id WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.band_row IS NULL ORDER BY r.id`, func(r *sql.Rows) error {
		var v revRow
		if err := r.Scan(&v.id, &v.song, &v.at, &v.parent, &v.author, &v.kind, &v.label, &v.body, &v.sheet); err != nil {
			return err
		}
		revs[v.id], revSong[v.id] = e.id(), v.song
		e.keep("revision", v.id, revs[v.id])
		revRows = append(revRows, v)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	for _, v := range revRows {
		x := revision{ID: revs[v.id], Song: songs[v.song], Author: person(v.author), Kind: v.kind, Label: v.label, At: v.at}
		// A parent in another arrangement is the fork base, which the fork
		// edge carries; the chain stays inside one arrangement.
		if v.parent.Valid && revSong[v.parent.Int64] == v.song {
			x.Parent = revs[v.parent.Int64]
		}
		x.File = e.textBlob(x.ID, []byte(v.body))
		if sh := v.sheet.String; v.sheet.Valid && sh != "" && sh != `{"chords":[]}` {
			if _, ok := sheets[sh]; !ok {
				sheets[sh] = 0 // numbered below, after every revision
				sheetBodies = append(sheetBodies, sh)
			}
		}
		m.Revisions = append(m.Revisions, x)
	}
	for _, body := range sheetBodies {
		sn := snapshot{ID: e.id()}
		sheets[body] = sn.ID
		sn.File = e.textBlob(sn.ID, []byte(body))
		m.Snapshots = append(m.Snapshots, sn)
	}
	for i, v := range revRows {
		if v.sheet.Valid {
			m.Revisions[i].Sheet = sheets[v.sheet.String]
		}
	}
	// Band grips; personal grip sets stay with their owner.
	grips := map[int64]int64{}
	m.Omitted.Personal += e.count(`SELECT count(*) FROM voicing_sheets WHERE workspace_id = ? AND (owner_id IS NOT NULL OR owner_account IS NOT NULL)`, ws)
	err = e.query(`SELECT g.id, g.song_id, g.name, g.body_json FROM voicing_sheets g LEFT JOIN songs s ON s.id = g.song_id
		WHERE g.workspace_id = ? AND g.owner_id IS NULL AND g.owner_account IS NULL AND (g.song_id IS NULL OR s.deleted_at IS NULL) ORDER BY g.id`, func(r *sql.Rows) error {
		var id int64
		var sg sql.NullInt64
		var x grip
		var body string
		if err := r.Scan(&id, &sg, &x.Name, &body); err != nil {
			return err
		}
		x.ID = e.id()
		grips[id] = x.ID
		if sg.Valid {
			s := sg.Int64
			if br, ok := bandRow[s]; ok {
				s = br // a root's grips are its Bandversie's
			}
			x.Song = songs[s]
		}
		x.File = e.textBlob(x.ID, []byte(body))
		m.Grips = append(m.Grips, x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	e.songs, e.revs, e.grips = songs, revs, grips
	for _, s := range rows {
		x := song{ID: songs[s.id], Title: s.title, Head: revs[s.head], Status: s.status, VersionName: s.name, Old: s.old.Valid}
		if strings.TrimSpace(x.Title) == "" {
			x.Title = "Zonder titel"
		}
		if s.versionOf.Valid {
			x.VersionOf = songs[s.versionOf.Int64]
			if x.VersionOf == 0 {
				b.Missing++
			}
		}
		if s.bandRow.Valid {
			x.BandRow = songs[s.bandRow.Int64]
			x.Head = 0 // the Bandversie's head, below
		}
		if s.forkRow.Valid {
			x.ForkRow, x.ForkRev = songs[s.forkRow.Int64], revs[s.forkRev.Int64]
		}
		if s.grp.Valid {
			x.Grips = grips[s.grp.Int64]
		}
		m.Songs = append(m.Songs, x)
	}
	byID := map[int64]*song{}
	for i := range m.Songs {
		byID[m.Songs[i].ID] = &m.Songs[i]
	}
	for i := range m.Songs {
		if br := m.Songs[i].BandRow; br != 0 {
			m.Songs[i].Head = byID[br].Head
		}
	}
	// Shared ink layers; private ink and the layer of someone no longer in
	// the band stay behind.
	m.Omitted.Personal += e.count(`SELECT count(*) FROM ink_private p JOIN songs s ON s.id = p.song_id WHERE s.workspace_id = ?`, ws)
	err = e.query(`SELECT i.song_id, i.layer, i.updated_by, i.updated_at, i.strokes FROM ink i JOIN songs s ON s.id = i.song_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL ORDER BY i.song_id, i.layer`, func(r *sql.Rows) error {
		var sg, layer, at int64
		var by sql.NullInt64
		var strokes string
		if err := r.Scan(&sg, &layer, &by, &at, &strokes); err != nil {
			return err
		}
		x := ink{Song: songs[sg], UpdatedBy: person(by), At: at}
		if layer != 0 {
			if x.Layer = people[layer]; x.Layer == 0 {
				m.Omitted.Personal++
				return nil
			}
		}
		if layer == 0 {
			strokes = store.MapInkAuthors(strokes, func(a int64) int64 { return people[a] }) // drawers as person keys (S59)
		}
		x.ID = e.id()
		x.File = e.textBlob(x.ID, []byte(strokes))
		m.Ink = append(m.Ink, x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	// Sets: the set body's own fields.
	sets := map[int64]int64{}
	items := map[int64]int{}
	err = e.query(`SELECT id, name, body_json FROM setlists WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var id int64
		var x setlist
		var body string
		if err := r.Scan(&id, &x.Name, &body); err != nil {
			return err
		}
		var sb struct {
			Date  string `json:"date"`
			Place string `json:"place"`
			Items []slot `json:"items"`
		}
		if err := json.Unmarshal([]byte(body), &sb); err != nil {
			b.Unsupported++
			return nil
		}
		x.ID, x.Date, x.Place, x.Items = e.id(), sb.Date, sb.Place, []slot{}
		for _, it := range sb.Items {
			if !it.Break {
				if it.Song = songs[it.Song]; it.Song == 0 {
					b.Missing++ // a song in the trash or gone: restore it or take it off the set
				}
				if it.Version != 0 {
					if it.Version = songs[it.Version]; it.Version == 0 {
						b.Missing++
					}
				}
			}
			x.Items = append(x.Items, it)
		}
		sets[id], items[x.ID] = x.ID, len(x.Items)
		e.keep("setlist", id, x.ID)
		m.Setlists = append(m.Setlists, x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	e.sets = sets
	if err := e.agenda(); err != nil {
		return err
	}
	if err := e.assets(songs, people, sets, items); err != nil {
		return err
	}
	if err := e.rest(); err != nil {
		return err
	}
	return e.own(songs, people, members)
}

func (e *exporter) assets(songs, people, sets map[int64]int64, items map[int64]int) error {
	m, b, ws := &e.m, &e.m.Blocked, e.ws
	person := func(id sql.NullInt64) int64 { return people[id.Int64] }
	// PDFs on songs: bytes in the database.
	err := e.query(`SELECT f.created_by, f.created_at, f.name, f.data, f.song_id FROM song_files f JOIN songs s ON s.id = f.song_id
		WHERE f.workspace_id = ? AND s.deleted_at IS NULL ORDER BY f.id`, func(r *sql.Rows) error {
		var by sql.NullInt64
		var sg int64
		a := asset{Kind: "attachment", Scope: "band"}
		var data []byte
		if err := r.Scan(&by, &a.At, &a.Name, &data, &sg); err != nil {
			return err
		}
		a.ID, a.Owner, a.Song = e.id(), person(by), songs[sg]
		a.File = e.textBlob(a.ID, data)
		m.Assets = append(m.Assets, a)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	// Recordings: what the band shared. Originals before takes, as
	// import-band writes them (a take needs its source's new id).
	m.Omitted.PrivateRecordings = e.count(`SELECT count(*) FROM recordings WHERE workspace_id = ? AND visibility != 'band' AND parent_id IS NULL`, ws)
	m.Omitted.Derived = e.count(`SELECT (SELECT count(*) FROM recordings WHERE workspace_id = ?1 AND parent_id IS NOT NULL)
		+ (SELECT count(*) FROM recordings WHERE workspace_id = ?1 AND proxy_ext != '')
		+ (SELECT coalesce(sum(display + thumb + poster), 0) FROM media WHERE workspace_id = ?1)`, ws)
	m.Omitted.Personal += e.count(`SELECT count(*) FROM recordings WHERE workspace_id = ? AND visibility = 'band' AND parent_id IS NULL AND state != 'uploading'
		AND (release_master = 1 OR origin = 'les')`, ws)
	type recRow struct {
		id, at, sourceRev                            int64
		by, song, version, setlist, source, event    sql.NullInt64
		origin2                                      string
		name, day, ext, state, kind, origin, srcChap string
		part, group                                  sql.NullString
		label, chapters, skips                       string
		duration, gain                               float64
		norm, kept, aanhang, own                     bool
	}
	var recs []recRow
	err = e.query(`SELECT id, created_at, source_rev, uploaded_by, song_id, version_id, setlist_id, source_id, name, day, ext, state, kind, origin, source_chapter,
		part, stem_group, stem_label, chapters_json, skips_json, duration, gain, norm, kept, for_aanhang, own_work, event_id, judge_origin
		FROM recordings WHERE workspace_id = ? AND visibility = 'band' AND parent_id IS NULL AND state != 'uploading' AND release_master = 0 AND origin != 'les'
		ORDER BY source_rev > 0, id`, func(r *sql.Rows) error {
		var x recRow
		if err := r.Scan(&x.id, &x.at, &x.sourceRev, &x.by, &x.song, &x.version, &x.setlist, &x.source, &x.name, &x.day, &x.ext, &x.state, &x.kind, &x.origin, &x.srcChap,
			&x.part, &x.group, &x.label, &x.chapters, &x.skips, &x.duration, &x.gain, &x.norm, &x.kept, &x.aanhang, &x.own, &x.event, &x.origin2); err != nil {
			return err
		}
		recs = append(recs, x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	recIDs := map[int64]int64{}
	e.recs, e.recOrigin, e.recChapters = recIDs, map[int64]string{}, map[int64]map[string]bool{}
	for _, x := range recs {
		a := asset{ID: e.id(), Kind: "recording", Owner: person(x.by), Scope: "band", Name: x.name, At: x.at, Day: x.day, Part: x.part.String, Event: e.events[x.event.Int64]}
		recIDs[x.id] = a.ID
		e.keep("recording", x.id, a.ID)
		take := x.sourceRev > 0
		d := &recDetail{Kind: x.kind, State: x.state, Duration: x.duration, Gain: x.gain, Norm: x.norm, Take: take, StemGroup: x.group.String,
			StemLabel: x.label, OwnWork: x.own, Kept: x.kept, Aanhang: x.aanhang && take && x.state == "published", Chapters: []chapter{}, Skips: []span{}}
		if x.origin != store.DefaultOrigin(x.kind, x.song.Valid, "") {
			d.Origin = x.origin // import-band fills the default again
		}
		if x.song.Valid {
			if a.Song = songs[x.song.Int64]; a.Song == 0 {
				b.Missing++
			}
		}
		if x.version.Valid && a.Song != 0 {
			d.Version = songs[x.version.Int64]
		}
		if x.setlist.Valid {
			d.Setlist = sets[x.setlist.Int64]
		}
		// A take keeps its source only when that source travels too; a take
		// cut from a private round stands alone, as on the target.
		if src, ok := recIDs[x.source.Int64]; take && x.source.Valid && ok {
			d.Source, d.SourceChapter = src, x.srcChap
		}
		if json.Unmarshal([]byte(x.chapters), &d.Chapters) != nil || json.Unmarshal([]byte(x.skips), &d.Skips) != nil {
			b.Unsupported++
		}
		for i := range d.Chapters {
			c := &d.Chapters[i]
			if c.Song != 0 {
				if c.Song = songs[c.Song]; c.Song == 0 {
					b.Missing++
				}
			}
			if c.Version != 0 {
				if c.Version = songs[c.Version]; c.Version == 0 {
					b.Missing++
				}
			}
			if c.Item != nil && (d.Setlist == 0 || *c.Item < 0 || *c.Item >= items[d.Setlist]) {
				c.Item = nil // the set it pointed into is gone
			}
		}
		chs := map[string]bool{}
		for _, c := range d.Chapters {
			chs[c.ID] = true
		}
		e.recChapters[a.ID] = chs
		if !take {
			e.recOrigin[a.ID] = x.origin2
		}
		if d.History, err = e.history(x.id); err != nil {
			return err
		}
		a.File = e.original(a.ID, "rec", x.id, filepath.Join(e.recDir, strconv.FormatInt(x.id, 10)+"."+x.ext))
		a.Rec = d
		m.Assets = append(m.Assets, a)
	}
	// A take whose source is itself a take keeps no source (an original
	// is never a take in the bundle).
	for i := range m.Assets {
		if d := m.Assets[i].Rec; d != nil && d.Source != 0 {
			for _, s := range m.Assets {
				if s.ID == d.Source && s.Rec.Take {
					d.Source, d.SourceChapter = 0, ""
				}
			}
		}
	}
	// Photos and videos shown to the band. One that waits for this server to
	// remove its location is not shown yet, so it stays behind like an
	// unshared one.
	m.Omitted.CrossBand = e.count(`SELECT count(*) FROM band_connections WHERE from_ws = ?1 OR to_ws = ?1`, ws)
	m.Omitted.ActiveLinks = e.count(`SELECT count(*) FROM share_links WHERE workspace_id = ? AND (expires_at IS NULL OR expires_at > unixepoch())`, ws)
	m.Omitted.UnsharedMedia = e.count(`SELECT count(*) FROM media WHERE workspace_id = ? AND kind IN ('photo','video') AND (shared_at IS NULL OR state IN ('processing','failed'))`, ws)
	e.media = map[int64]int64{}
	return e.query(`SELECT id, uploader_id, song_id, kind, ext, name, day, part, created_at, taken_at, taken_src, event_id FROM media
		WHERE workspace_id = ? AND kind IN ('photo','video') AND shared_at IS NOT NULL AND state = 'ready' ORDER BY id`, func(r *sql.Rows) error {
		var id, created, taken, event int64
		var by, sg sql.NullInt64
		var ext, src string
		a := asset{Scope: "band"}
		if err := r.Scan(&id, &by, &sg, &a.Kind, &ext, &a.Name, &a.Day, &a.Part, &created, &taken, &src, &event); err != nil {
			return err
		}
		a.ID, a.Owner, a.At, a.Event = e.id(), person(by), created/1000, e.events[event]
		e.media[id] = a.ID
		e.keep("media", id, a.ID)
		if src != "upload" {
			a.Taken = taken
		}
		if a.Kind == "video" && sg.Valid {
			if a.Song = songs[sg.Int64]; a.Song == 0 {
				b.Missing++
			}
		}
		a.File = e.original(a.ID, "media", id, filepath.Join(e.mediaDir, server.MediaFile(id, ext, ".o")))
		m.Assets = append(m.Assets, a)
		return nil
	}, ws)
}

func regular(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular()
}

// write streams every blob into a new ZIP next to dest, hashing as it
// goes, adds the manifest, checks the result exactly as import-band will,
// and only then gives it its name.
func (e *exporter) write(dest string) (string, *counts, error) {
	f, err := os.CreateTemp(filepath.Dir(dest), ".export-*")
	if err != nil {
		return "", nil, errors.New("cannot write next to the -out file")
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	done := map[string]blob{}
	z := zip.NewWriter(f)
	put := func(name string, method uint16, src io.Reader) (blob, error) {
		w, err := z.CreateHeader(&zip.FileHeader{Name: name, Method: method})
		if err != nil {
			return blob{}, err
		}
		h := sha256.New()
		n, err := io.Copy(io.MultiWriter(w, h), src)
		return blob{Path: name, Size: n, SHA256: hex.EncodeToString(h.Sum(nil))}, err
	}
	for i := int64(1); i <= e.next; i++ {
		p := "blobs/" + strconv.FormatInt(i, 10)
		var bl blob
		if data, ok := e.text[p]; ok {
			bl, err = put(p, zip.Deflate, bytes.NewReader(data))
		} else if rb, ok := e.remote[p]; ok {
			// Read where it is kept and checked against the recorded size
			// and SHA-256, as the backup does.
			var rc io.ReadCloser
			if rc, err = rb.open(e.ctx); err == nil {
				bl, err = put(p, zip.Store, io.LimitReader(rc, rb.size+1))
				rc.Close()
				if err == nil && (bl.Size != rb.size || bl.SHA256 != rb.digest) {
					f.Close()
					return "", nil, fmt.Errorf("object %d: the original kept elsewhere does not match its checksum", i)
				}
			}
			if err != nil {
				f.Close()
				return "", nil, fmt.Errorf("object %d: the original kept elsewhere could not be read (%v)", i, err)
			}
		} else if path, ok := e.files[p]; ok {
			var src *os.File
			if src, err = os.Open(path); err == nil {
				bl, err = put(p, zip.Store, src)
				src.Close()
			}
		} else {
			continue
		}
		if err != nil {
			f.Close()
			return "", nil, fmt.Errorf("object %d: could not be read or written (disk full?)", i)
		}
		done[p] = bl
	}
	fill := func(b *blob) { *b = done[b.Path] }
	m := &e.m
	for i := range m.Revisions {
		fill(&m.Revisions[i].File)
	}
	for i := range m.Snapshots {
		fill(&m.Snapshots[i].File)
	}
	for i := range m.Grips {
		fill(&m.Grips[i].File)
	}
	for i := range m.Ink {
		fill(&m.Ink[i].File)
	}
	for i := range m.Assets {
		fill(&m.Assets[i].File)
	}
	for i := range m.Own {
		fill(&m.Own[i].File)
	}
	raw, err := json.Marshal(m)
	if err == nil {
		_, err = put("manifest.json", zip.Deflate, bytes.NewReader(raw))
	}
	if err == nil {
		err = z.Close()
	}
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", nil, errors.New("could not write the bundle (disk full?)")
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(raw))
	// The bundle must pass the same check import-band runs.
	in, size, err := openBundle(tmp)
	if err != nil {
		return "", nil, err
	}
	var p report
	err = p.inspect(in, size, digest)
	in.Close()
	if err != nil {
		return "", nil, fmt.Errorf("the band cannot be bundled yet: %v", err)
	}
	if _, err := os.Lstat(dest); err == nil {
		return "", nil, errors.New("the -out file exists: choose a new name")
	}
	if err := os.Rename(tmp, dest); err != nil {
		return "", nil, errors.New("cannot name the bundle")
	}
	return digest, p.Counts, nil
}

// own adds what members take along by their own consent (V14): for each
// person, their private recordings, personal grip collecties made in this
// band and private pen on its songs, when they ticked it themselves
// (members.carry_own_at); and what an earlier bundle still holds for an
// unclaimed seat (seat_carry), which travels on with the consent it came
// with. Anything else personal stays behind and is counted, as before.
func (e *exporter) own(songs, people map[int64]int64, members []int64) error {
	m, b, ws := &e.m, &e.m.Blocked, e.ws
	const recCols = `r.id, r.created_at, r.song_id, r.version_id, r.name, r.day, r.ext, r.state, r.kind, r.origin, r.part, r.stem_group, r.stem_label,
		r.chapters_json, r.skips_json, r.duration, r.gain, r.norm, r.kept, r.own_work`
	for _, member := range members {
		person := people[member]
		var consent bool
		if err := e.tx.QueryRowContext(e.ctx, `SELECT carry_own_at IS NOT NULL AND account_id IS NOT NULL FROM members WHERE id = ?`, member).Scan(&consent); err != nil {
			return err
		}
		// Recordings: the member's own private ones, then any held for the seat.
		var queries []string
		if consent {
			queries = append(queries, `SELECT `+recCols+`, 0 FROM recordings r WHERE r.workspace_id = ?1 AND r.uploaded_by = ?2 AND r.visibility = 'private'
				AND r.parent_id IS NULL AND r.state != 'uploading' AND r.release_master = 0
				AND NOT EXISTS (SELECT 1 FROM lesson_pupil_takes pt WHERE pt.recording_id = r.id) ORDER BY r.id`) // a pupil's take never travels (S98)
		}
		queries = append(queries, `SELECT `+recCols+`, 1 FROM recordings r JOIN seat_carry c ON c.recording_id = r.id
			WHERE r.workspace_id = ?1 AND c.member_id = ?2 ORDER BY c.id`)
		for _, q := range queries {
			err := e.query(q, func(rows *sql.Rows) error {
				var id, at int64
				var song, version sql.NullInt64
				var name, day, ext, state, kind, origin, label, chapters, skips string
				var part, group sql.NullString
				var duration, gain float64
				var norm, kept, ownWork, held bool
				if err := rows.Scan(&id, &at, &song, &version, &name, &day, &ext, &state, &kind, &origin, &part, &group, &label,
					&chapters, &skips, &duration, &gain, &norm, &kept, &ownWork, &held); err != nil {
					return err
				}
				o := own{Person: person, Kind: "recording", Name: name, At: at, Day: day, Part: part.String}
				d := &recDetail{Kind: kind, State: state, Duration: duration, Gain: gain, Norm: norm, Kept: kept, OwnWork: ownWork,
					StemGroup: group.String, StemLabel: label, Chapters: []chapter{}, Skips: []span{}}
				if origin != store.DefaultOrigin(kind, song.Valid, "") {
					d.Origin = origin
				}
				if song.Valid {
					if o.Song = songs[song.Int64]; o.Song == 0 {
						return nil // its song is in the trash: it stays behind, counted
					}
					if version.Valid {
						d.Version = songs[version.Int64]
					}
				}
				if json.Unmarshal([]byte(chapters), &d.Chapters) != nil || json.Unmarshal([]byte(skips), &d.Skips) != nil {
					b.Unsupported++
				}
				for i := range d.Chapters {
					c := &d.Chapters[i]
					c.Song, c.Version, c.Item = songs[c.Song], songs[c.Version], nil // no set travels with a private recording
					if c.Song == 0 {
						c.Version = 0
					}
				}
				o.ID = e.id()
				o.File, o.Rec = e.original(o.ID, "rec", id, filepath.Join(e.recDir, strconv.FormatInt(id, 10)+"."+ext)), d
				m.Own = append(m.Own, o)
				m.Omitted.PrivateRecordings--
				return nil
			}, ws, member)
			if err != nil {
				return err
			}
		}
		// Grip collecties and pen: the member's own, then the seat's held ones.
		type text struct {
			kind, q string
			held    bool
		}
		var texts []text
		if consent {
			texts = append(texts, text{"grips", `SELECT 0, g.name, g.body_json, g.created_at FROM voicing_sheets g WHERE g.workspace_id = ?1 AND g.song_id IS NULL
				AND (g.owner_id = ?2 OR g.owner_account = (SELECT account_id FROM members WHERE id = ?2)) ORDER BY g.id`, false})
		}
		texts = append(texts, text{"grips", `SELECT 0, name, body, at FROM seat_carry WHERE member_id = ?2 AND kind = 'grips' AND ?1 > 0 ORDER BY id`, true})
		if consent {
			texts = append(texts, text{"ink", `SELECT p.song_id, '', p.strokes, p.updated_at FROM ink_private p JOIN songs s ON s.id = p.song_id
				WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL AND p.member_id = ?2 ORDER BY p.song_id`, false})
		}
		texts = append(texts, text{"ink", `SELECT coalesce(song_id, 0), '', body, at FROM seat_carry WHERE member_id = ?2 AND kind = 'ink' AND ?1 > 0 ORDER BY id`, true})
		for _, x := range texts {
			err := e.query(x.q, func(rows *sql.Rows) error {
				var song, at int64
				var name, body string
				if err := rows.Scan(&song, &name, &body, &at); err != nil {
					return err
				}
				o := own{Person: person, Kind: x.kind, Name: name, At: max(at, 1)}
				if x.kind == "ink" {
					if o.Song = songs[song]; o.Song == 0 {
						return nil
					}
				}
				o.ID = e.id()
				o.File = e.textBlob(o.ID, []byte(body))
				m.Own = append(m.Own, o)
				if !x.held {
					m.Omitted.Personal--
				}
				return nil
			}, ws, member)
			if err != nil {
				return err
			}
		}
	}
	return nil
}

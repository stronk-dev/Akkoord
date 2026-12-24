package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
)

// Song versions (migration 0049, DESIGN §4b). A version is a songs row with
// version_of set. A song with versions keeps no revisions of its own: its
// band_row names the Bandversie and the song row mirrors that version's head
// and grips (syncBand), so every reader by song id gets the Bandversie.

// Version is one version of a song.
type Version struct {
	ID        int64  `json:"id"` // the version's own song row: GET /api/songs/{id} reads and saves it
	Name      string `json:"name"`
	Band      bool   `json:"band"`          // the Bandversie
	Old       int64  `json:"old,omitempty"` // unix seconds: under Oude versies
	Rev       int64  `json:"rev"`
	Title     string `json:"title"`
	Key       string `json:"key"`
	UpdatedAt int64  `json:"updated_at"`
	UpdatedBy string `json:"updated_by"`
	ForkOf    int64  `json:"fork_of,omitempty"` // Nieuwe versie: the version it was copied from
	ForkRev   int64  `json:"fork_rev,omitempty"`
	CreatedAt int64  `json:"created_at"`
}

var (
	// ErrBandVersion: the Bandversie cannot go under Oude versies or be deleted.
	ErrBandVersion = errors.New("that is the band version")
	// ErrHasVersions: a song with versions cannot become a version of another.
	ErrHasVersions = errors.New("song has versions")
)

// FirstVersionName names a song's own text when it gets its first other version.
const FirstVersionName = "Origineel"

// Versions lists a song's versions, the current ones first ([] without versions).
func (s *Store) Versions(ctx context.Context, ws, song int64) ([]Version, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT v.id, v.version_name, v.id = s.band_row, coalesce(v.version_old, 0), coalesce(v.head_revision_id, 0),
		v.title, v.key, v.updated_at, COALESCE((SELECT m.display_name FROM revisions r JOIN members m ON m.id = r.author_id WHERE r.id = v.head_revision_id), ''),
		coalesce(v.fork_row, 0), coalesce(v.fork_rev, 0), v.created_at
		FROM songs v JOIN songs s ON s.id = v.version_of
		WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL AND v.deleted_at IS NULL
		ORDER BY v.version_old IS NOT NULL, v.id != s.band_row, v.created_at, v.id`, ws, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Version{}
	for rows.Next() {
		var v Version
		if err := rows.Scan(&v.ID, &v.Name, &v.Band, &v.Old, &v.Rev, &v.Title, &v.Key, &v.UpdatedAt, &v.UpdatedBy, &v.ForkOf, &v.ForkRev, &v.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// VersionMap: per band, each song's Bandversie (song -> version row) and
// each version's song (version row -> song), for validating version tags.
type VersionMap struct {
	Band map[int64]int64
	Of   map[int64]int64
}

// Tag answers the version tag to store for a link to song: v when it is a
// version of song, else the Bandversie (0 for a song without versions).
func (m VersionMap) Tag(song, v int64) int64 {
	if v != 0 && m.Of[v] == song {
		return v
	}
	return m.Band[song]
}

func (s *Store) Versioning(ctx context.Context, ws int64) (VersionMap, error) {
	m := VersionMap{Band: map[int64]int64{}, Of: map[int64]int64{}}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, coalesce(band_row, 0), coalesce(version_of, 0) FROM songs
		WHERE workspace_id = ? AND deleted_at IS NULL AND (band_row IS NOT NULL OR version_of IS NOT NULL)`, ws)
	if err != nil {
		return m, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, band, of int64
		if err := rows.Scan(&id, &band, &of); err != nil {
			return m, err
		}
		if band != 0 {
			m.Band[id] = band
		}
		if of != 0 {
			m.Of[id] = of
		}
	}
	return m, rows.Err()
}

// isVersionOf: v is a live version of song.
func isVersionOf(ctx context.Context, tx *sql.Tx, v, song int64) bool {
	var ok bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND version_of = ? AND deleted_at IS NULL)`, v, song).Scan(&ok)
	return ok
}

// songRoot reads a song (not a version) of the band in tx: its Bandversie (0: no versions).
func songRoot(ctx context.Context, tx *sql.Tx, ws, song int64) (band int64, title string, err error) {
	err = tx.QueryRowContext(ctx, `SELECT coalesce(band_row, 0), title FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND version_of IS NULL`,
		ws, song).Scan(&band, &title)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// ensureVersions gives a song without versions its first version row: its
// own text, revisions and grips move there and it becomes the Bandversie.
func ensureVersions(ctx context.Context, tx *sql.Tx, song int64, name string) (band int64, converted bool, err error) {
	var b sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT band_row FROM songs WHERE id = ?`, song).Scan(&b); err != nil {
		return 0, false, err
	}
	if b.Valid {
		return b.Int64, false, nil
	}
	if name == "" {
		name = FirstVersionName
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO songs(workspace_id, title, artist, key, capo, tempo, duration, voicing_sheet_id, head_revision_id, created_at, updated_at, status, version_of, version_name)
		SELECT workspace_id, title, artist, key, capo, tempo, duration, voicing_sheet_id, head_revision_id, created_at, updated_at, status, id, ? FROM songs WHERE id = ?`, name, song)
	if err != nil {
		return 0, false, err
	}
	row, _ := res.LastInsertId()
	for _, q := range []string{
		`UPDATE revisions SET song_id = ?1 WHERE song_id = ?2`,
		`UPDATE voicing_sheets SET song_id = ?1 WHERE song_id = ?2`,
		`UPDATE songs SET band_row = ?1 WHERE id = ?2`,
	} {
		if _, err := tx.ExecContext(ctx, q, row, song); err != nil {
			return 0, false, err
		}
	}
	return row, true, nil
}

// unconvert is ensureVersions undone: the song's only version (its
// Bandversie) moves back into the song row and the version row goes.
func unconvert(ctx context.Context, tx *sql.Tx, song, row int64) error {
	for _, q := range []string{
		`UPDATE revisions SET song_id = ?2 WHERE song_id = ?1`,
		`UPDATE voicing_sheets SET song_id = ?2 WHERE song_id = ?1`,
		`UPDATE songs SET band_row = NULL WHERE id = ?2`,
	} {
		if _, err := tx.ExecContext(ctx, q, row, song); err != nil {
			return err
		}
	}
	if err := clearTags(ctx, tx, song, row); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM songs WHERE id = ?`, row)
	return err
}

// versionRow checks that row is a live version of song in tx.
func versionRow(ctx context.Context, tx *sql.Tx, song, row int64) (name string, old sql.NullInt64, err error) {
	err = tx.QueryRowContext(ctx, `SELECT version_name, version_old FROM songs WHERE id = ? AND version_of = ? AND deleted_at IS NULL`, row, song).Scan(&name, &old)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// mark records a version change as a revision of row (kind version, merge):
// the text and grips stay, the history shows the label.
func mark(ctx context.Context, tx *sql.Tx, ws, row, author int64, kind, label string) error {
	h, err := readHead(ctx, tx, ws, row)
	if err != nil {
		return err
	}
	return commitRevision(ctx, tx, row, h, author, h.body, kind, cleanLabel(label), true)
}

// ForkVersion is Nieuwe versie: a copy of version from (0: the Bandversie)
// at its head base, text and grips, as a new named version of song. The
// Bandversie does not change. A stale base answers ErrStale.
func (s *Store) ForkVersion(ctx context.Context, ws, song, from, base, author int64, name string) (Version, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Version{}, err
	}
	defer tx.Rollback()
	if _, _, err := songRoot(ctx, tx, ws, song); err != nil {
		return Version{}, err
	}
	band, _, err := ensureVersions(ctx, tx, song, "")
	if err != nil {
		return Version{}, err
	}
	if from == 0 {
		from = band
	}
	fromName, _, err := versionRow(ctx, tx, song, from)
	if err != nil {
		return Version{}, err
	}
	h, err := readHead(ctx, tx, ws, from)
	if err != nil {
		return Version{}, err
	}
	if h.id != base {
		return Version{}, ErrStale
	}
	if name == "" {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE version_of = ? AND deleted_at IS NULL`, song).Scan(&n); err != nil {
			return Version{}, err
		}
		name = "Versie " + strconv.Itoa(n+1)
	}
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO songs(workspace_id, status, version_of, version_name, fork_row, fork_rev, created_at, updated_at)
		SELECT workspace_id, status, ?, ?, ?, ?, ?, ? FROM songs WHERE id = ?`, song, name, from, base, t, t, song)
	if err != nil {
		return Version{}, err
	}
	row, _ := res.LastInsertId()
	if h.sheetID.Valid {
		res, err := tx.ExecContext(ctx, `INSERT INTO voicing_sheets(workspace_id, song_id, name, body_json, created_at, updated_at)
			SELECT workspace_id, ?, name, body_json, ?, ? FROM voicing_sheets WHERE id = ?`, row, t, t, h.sheetID.Int64)
		if err != nil {
			return Version{}, err
		}
		sid, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET voicing_sheet_id = ? WHERE id = ?`, sid, row); err != nil {
			return Version{}, err
		}
	}
	snap, err := sheetSnapshot(ctx, tx, row)
	if err != nil {
		return Version{}, err
	}
	res, err = tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at, kind, label, sheet_json) VALUES (?,NULL,?,?,?,'fork',?,?)`,
		row, author, h.body, t, cleanLabel("Nieuwe versie van "+fromName), snap)
	if err != nil {
		return Version{}, err
	}
	rid, _ := res.LastInsertId()
	if err := setHead(ctx, tx, row, rid, h.body, t); err != nil {
		return Version{}, err
	}
	// Only explicit arrangement-level exceptions fork. The defaults for the
	// whole song and substitutions on earlier nights remain independent.
	if _, err := tx.ExecContext(ctx, `INSERT INTO song_role_revisions(workspace_id,song_id,version_id,author_id,base,part_key,body)
	SELECT workspace_id,song_id,?1,?2,'fork','',body FROM song_role_revisions
	WHERE song_id=?3 AND version_id=?4 AND setlist_id IS NULL AND event_id IS NULL AND retired=0 ORDER BY id DESC LIMIT 1`, row, author, song, from); err != nil {
		return Version{}, err
	}
	if err := tx.Commit(); err != nil {
		return Version{}, err
	}
	return s.version(ctx, ws, song, row)
}

func (s *Store) version(ctx context.Context, ws, song, row int64) (Version, error) {
	vs, err := s.Versions(ctx, ws, song)
	if err != nil {
		return Version{}, err
	}
	for _, v := range vs {
		if v.ID == row {
			return v, nil
		}
	}
	return Version{}, ErrNotFound
}

// MakeBandVersion is Maak dit de bandversie: row becomes the song's
// Bandversie if base is still the current one (else ErrStale). With retire
// the previous one moves under Oude versies. Both get a revision ("version").
// It answers whether row was under Oude versies (for undo).
func (s *Store) MakeBandVersion(ctx context.Context, ws, song, row, base, author int64, retire bool) (wasOld bool, err error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	band, _, err := songRoot(ctx, tx, ws, song)
	if err != nil {
		return false, err
	}
	if band == 0 {
		return false, ErrNotFound
	}
	name, old, err := versionRow(ctx, tx, song, row)
	if err != nil {
		return false, err
	}
	if band != base {
		return old.Valid, ErrStale
	}
	if row == band {
		return false, nil
	}
	t := now()
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET band_row = ? WHERE id = ?`, row, song); err != nil {
		return false, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_old = NULL WHERE id = ?`, row); err != nil {
		return false, err
	}
	label := "Geen bandversie meer (nu " + name + ")"
	if retire {
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_old = ? WHERE id = ?`, t, band); err != nil {
			return false, err
		}
		label = "Naar oude versies (bandversie is nu " + name + ")"
	}
	if err := mark(ctx, tx, ws, band, author, "version", label); err != nil {
		return false, err
	}
	if err := mark(ctx, tx, ws, row, author, "version", "Bandversie geworden"); err != nil {
		return false, err
	}
	if err := syncBand(ctx, tx, row); err != nil {
		return false, err
	}
	return old.Valid, tx.Commit()
}

// SetVersion renames a version (name non-nil) and/or moves it under Oude
// versies or back (old non-nil). The Bandversie never goes under Oude versies.
func (s *Store) SetVersion(ctx context.Context, ws, song, row, author int64, name *string, old *bool) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	band, _, err := songRoot(ctx, tx, ws, song)
	if err != nil {
		return err
	}
	_, was, err := versionRow(ctx, tx, song, row)
	if err != nil {
		return err
	}
	if name != nil {
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_name = ? WHERE id = ?`, *name, row); err != nil {
			return err
		}
	}
	if old != nil && *old != was.Valid {
		if *old && row == band {
			return ErrBandVersion
		}
		label, at := "Teruggehaald uit oude versies", any(nil)
		if *old {
			label, at = "Naar oude versies", now()
		}
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_old = ? WHERE id = ?`, at, row); err != nil {
			return err
		}
		if err := mark(ctx, tx, ws, row, author, "version", label); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// PinnedSet is a set that plays a version (W69): named before that version
// is deleted.
type PinnedSet struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// ErrPinned: the version is pinned in a set and the delete was not confirmed.
var ErrPinned = errors.New("version pinned in a set")

// DeleteVersion removes a version that is not the Bandversie (soft, like a
// song). While a set pins it, an unconfirmed delete changes nothing and
// answers those sets with ErrPinned. A confirmed delete keeps each such pin
// as gone ({"gone":{"id","name"}}: the set plays the Bandversie and says so,
// never silently, J10/W69), and a remark about the version keeps its name
// (the conversation keeps version_id; readers see the name, marked gone).
// Other links tagged with it lose the tag.
func (s *Store) DeleteVersion(ctx context.Context, ws, song, row int64, confirmed bool) ([]PinnedSet, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	band, _, err := songRoot(ctx, tx, ws, song)
	if err != nil {
		return nil, err
	}
	name, _, err := versionRow(ctx, tx, song, row)
	if err != nil {
		return nil, err
	}
	if row == band {
		return nil, ErrBandVersion
	}
	pinned, err := pinnedSets(ctx, tx, song, row)
	if err != nil {
		return nil, err
	}
	if len(pinned) > 0 && !confirmed {
		return pinned, ErrPinned
	}
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET deleted_at = ? WHERE id = ?`, now(), row); err != nil {
		return nil, err
	}
	if err := goneTags(ctx, tx, song, row, name); err != nil {
		return nil, err
	}
	return pinned, tx.Commit()
}

// pinnedSets: the sets with an item pinned to version row of song.
func pinnedSets(ctx context.Context, tx *sql.Tx, song, row int64) ([]PinnedSet, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id, name FROM setlists l WHERE EXISTS (SELECT 1 FROM json_each(l.body_json, '$.items') j
		WHERE json_extract(j.value, '$.song') = ? AND json_extract(j.value, '$.version') = ?) ORDER BY id`, song, row)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PinnedSet{}
	for rows.Next() {
		var p PinnedSet
		if err := rows.Scan(&p.ID, &p.Name); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// GoneVersion: a deleted version of a song, by id and name, for a set pin or
// a remark that still names it.
type GoneVersion struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// GoneVersions lists the deleted versions of song.
func (s *Store) GoneVersions(ctx context.Context, ws, song int64) ([]GoneVersion, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT v.id, v.version_name FROM songs v JOIN songs s ON s.id = v.version_of
		WHERE s.workspace_id = ? AND s.id = ? AND v.deleted_at IS NOT NULL ORDER BY v.id`, ws, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []GoneVersion{}
	for rows.Next() {
		var g GoneVersion
		if err := rows.Scan(&g.ID, &g.Name); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// ---------- tags and links ----------

// tagTables: links to a song with a version_id column (share links: target_id).
var tagTables = []struct{ table, col, where string }{
	{"recordings", "song_id", ""},
	{"recording_takes", "song_id", ""},
	{"song_refs", "song_id", ""},
	{"played_songs", "song_id", ""},
	{"conversations", "song_id", ""},
	{"share_links", "target_id", " AND kind = 'song'"},
}

// clearTags drops version tag row from every link of song.
func clearTags(ctx context.Context, tx *sql.Tx, song, row int64) error {
	for _, t := range tagTables {
		if _, err := tx.ExecContext(ctx, `UPDATE `+t.table+` SET version_id = NULL WHERE `+t.col+` = ? AND version_id = ?`+t.where, song, row); err != nil {
			return err
		}
	}
	return rewriteJSONLinks(ctx, tx, song, func(o map[string]any, songKey, verKey string) bool {
		if num(o[songKey]) == song && num(o[verKey]) == row {
			delete(o, verKey)
			return true
		}
		return false
	}, nil)
}

// goneTags is clearTags for a deleted version: a set item pinned to it keeps
// the pin as gone (id and name) and a conversation keeps its version_id, so
// neither loses what it was about; every other link loses the tag.
func goneTags(ctx context.Context, tx *sql.Tx, song, row int64, name string) error {
	for _, t := range tagTables {
		if t.table == "conversations" {
			continue
		}
		if _, err := tx.ExecContext(ctx, `UPDATE `+t.table+` SET version_id = NULL WHERE `+t.col+` = ? AND version_id = ?`+t.where, song, row); err != nil {
			return err
		}
	}
	drop := func(o map[string]any, songKey, verKey string) bool {
		if num(o[songKey]) == song && num(o[verKey]) == row {
			delete(o, verKey)
			return true
		}
		return false
	}
	mark := func(o map[string]any, songKey, verKey string) bool {
		if !drop(o, songKey, verKey) {
			return false
		}
		o["gone"] = map[string]any{"id": row, "name": name}
		return true
	}
	return rewriteJSONLinksSets(ctx, tx, song, drop, mark, nil)
}

func num(v any) int64 {
	switch x := v.(type) {
	case json.Number:
		n, _ := x.Int64()
		return n
	case float64:
		return int64(x)
	}
	return 0
}

// jsonTouched: what rewriteJSONLinks changed, for counting.
type jsonTouched struct {
	Chapters, Takes, SetItems int
	Recordings, Setlists      []int64
}

// rewriteJSONLinks applies f to every song link in JSON that mentions song:
// chapters of recordings (and a take's source spec, keys s/v) and setlist
// items. f answers whether it changed the object. Changed rows get rev + 1
// so nobody saves over them unknowingly.
func rewriteJSONLinks(ctx context.Context, tx *sql.Tx, song int64, f func(o map[string]any, songKey, verKey string) bool, touched *jsonTouched) error {
	return rewriteJSONLinksSets(ctx, tx, song, f, f, touched)
}

// rewriteJSONLinksSets is rewriteJSONLinks with its own f for setlist items (fSet).
func rewriteJSONLinksSets(ctx context.Context, tx *sql.Tx, song int64, f, fSet func(o map[string]any, songKey, verKey string) bool, touched *jsonTouched) error {
	if touched == nil {
		touched = &jsonTouched{}
	}
	type rec struct {
		id       int64
		ws       int64
		chapters string
		spec     string
		take     bool
	}
	rows, err := tx.QueryContext(ctx, `SELECT id, workspace_id, chapters_json, source_spec, source_rev > 0 FROM recordings
		WHERE workspace_id IS NOT NULL AND (EXISTS (SELECT 1 FROM json_each(chapters_json) j WHERE json_extract(j.value, '$.song') = ?1)
		   OR (source_spec != '' AND json_valid(source_spec) AND json_extract(source_spec, '$.s') = ?1))`, song)
	if err != nil {
		return err
	}
	var recs []rec
	for rows.Next() {
		var r rec
		if err := rows.Scan(&r.id, &r.ws, &r.chapters, &r.spec, &r.take); err != nil {
			rows.Close()
			return err
		}
		recs = append(recs, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, r := range recs {
		var chs []map[string]any
		if err := decode(r.chapters, &chs); err != nil {
			continue
		}
		n := 0
		for _, c := range chs {
			if f(c, "song", "version") {
				n++
			}
		}
		spec, specChanged := r.spec, false
		if r.spec != "" {
			var o map[string]any
			if decode(r.spec, &o) == nil && f(o, "s", "v") {
				b, _ := json.Marshal(o)
				spec, specChanged = string(b), true
			}
		}
		if n == 0 && !specChanged {
			continue
		}
		b, _ := json.Marshal(chs)
		// Song merges and version removal may also rewrite a recording.
		// Do not attribute an automatic rewrite to its uploader.
		if err := snapshotEdit(ctx, tx, r.ws, r.id, 0, true); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE recordings SET chapters_json = ?, source_spec = ?, rev = rev + 1, updated_at = ? WHERE id = ?`, string(b), spec, now(), r.id); err != nil {
			return err
		}
		if err := snapshotEdit(ctx, tx, r.ws, r.id, -1, false); err != nil {
			return err
		}
		touched.Recordings = append(touched.Recordings, r.id)
		if r.take {
			touched.Takes++
		} else {
			touched.Chapters += n
		}
	}
	srows, err := tx.QueryContext(ctx, `SELECT id, body_json FROM setlists
		WHERE EXISTS (SELECT 1 FROM json_each(body_json, '$.items') j WHERE json_extract(j.value, '$.song') = ?)`, song)
	if err != nil {
		return err
	}
	type set struct {
		id   int64
		body string
	}
	var sets []set
	for srows.Next() {
		var x set
		if err := srows.Scan(&x.id, &x.body); err != nil {
			srows.Close()
			return err
		}
		sets = append(sets, x)
	}
	srows.Close()
	if err := srows.Err(); err != nil {
		return err
	}
	for _, x := range sets {
		var body map[string]any
		if err := decode(x.body, &body); err != nil {
			continue
		}
		items, _ := body["items"].([]any)
		n := 0
		for _, it := range items {
			if o, ok := it.(map[string]any); ok && fSet(o, "song", "version") {
				n++
			}
		}
		if n == 0 {
			continue
		}
		b, _ := json.Marshal(body)
		if _, err := tx.ExecContext(ctx, `UPDATE setlists SET body_json = ?, rev = rev + 1 WHERE id = ?`, string(b), x.id); err != nil {
			return err
		}
		touched.Setlists = append(touched.Setlists, x.id)
		touched.SetItems += n
	}
	return nil
}

func decode(s string, v any) error {
	d := json.NewDecoder(bytes.NewReader([]byte(s)))
	d.UseNumber()
	return d.Decode(v)
}

// ---------- Samenvoegen als versies ----------

// MergeCounts: what moves from one song to the other.
type MergeCounts struct {
	Chapters   int `json:"chapters"`      // song parts in session recordings
	Takes      int `json:"takes"`         // takes of the song
	Tracks     int `json:"tracks"`        // Sporen and loose recordings
	Threads    int `json:"threads"`       // Overleg
	SetItems   int `json:"setlist_items"` // in setlists
	Played     int `json:"played"`        // Gespeeld entries
	Favourites int `json:"favourites"`    // members' favourite takes
	Refs       int `json:"refs"`          // the reference take
	ShareLinks int `json:"share_links"`
	Versions   int `json:"versions"` // versions the target has now
}

// MergePreview counts what MergeSongs(into, from) would move.
func (s *Store) MergePreview(ctx context.Context, ws, into, from int64) (MergeCounts, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return MergeCounts{}, err
	}
	defer tx.Rollback() // a dry run: everything is rolled back
	c, _, err := mergeTx(ctx, tx, ws, into, from, 0, "", "")
	return c, err
}

// mergeRecord is song_merges.moved_json.
type mergeRecord struct {
	IntoName     string         `json:"into_name"` // the target's Bandversie name before (when it had versions)
	Recordings   []int64        `json:"recordings"`
	Setlists     []int64        `json:"setlists"`
	Tracks       []int64        `json:"tracks"`
	Threads      []int64        `json:"threads"`
	Favourites   []int64        `json:"favourites"` // member ids
	Links        []string       `json:"links"`      // share link token hashes, hex
	DroppedTakes []droppedTake  `json:"dropped_takes,omitempty"`
	DroppedRef   *droppedRef    `json:"dropped_ref,omitempty"`
	Played       int            `json:"played"`
	Extra        map[string]any `json:"extra,omitempty"`
}

// A member's favourite take of the merged song where they had one of the
// target too (one per member and song): kept here so undo puts it back.
type droppedTake struct {
	Member, Recording int64
	Chapter           string
	At                int64
}

type droppedRef struct {
	Recording, SetBy, At int64
	Chapter              string
}

// MergeResult: the merge record and the version the merged song became.
type MergeResult struct {
	ID      int64       `json:"id"`
	Version int64       `json:"version"`
	Counts  MergeCounts `json:"counts"`
}

// MergeSongs is Samenvoegen als versies: song from becomes a version of
// song into (named fromName; intoName names into's Bandversie). Every link
// of from moves to into, tagged with that version. from must not have
// versions itself. Undo: UndoMerge.
func (s *Store) MergeSongs(ctx context.Context, ws, into, from, author int64, intoName, fromName string) (MergeResult, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return MergeResult{}, err
	}
	defer tx.Rollback()
	c, id, err := mergeTx(ctx, tx, ws, into, from, author, intoName, fromName)
	if err != nil {
		return MergeResult{}, err
	}
	return MergeResult{ID: id, Version: from, Counts: c}, tx.Commit()
}

func mergeTx(ctx context.Context, tx *sql.Tx, ws, into, from, author int64, intoName, fromName string) (MergeCounts, int64, error) {
	var c MergeCounts
	if into == from {
		return c, 0, ErrConflict
	}
	_, intoTitle, err := songRoot(ctx, tx, ws, into)
	if err != nil {
		return c, 0, err
	}
	fromBand, _, err := songRoot(ctx, tx, ws, from)
	if err != nil {
		return c, 0, err
	}
	if fromBand != 0 {
		return c, 0, ErrHasVersions
	}
	// The old root becomes an arrangement, keeping its exception history
	// and scoped substitutions before setlist rewrites check membership.
	if _, err := tx.ExecContext(ctx, `UPDATE song_role_revisions SET song_id=?,version_id=? WHERE song_id=? AND workspace_id=?`, into, from, from, ws); err != nil {
		return c, 0, err
	}
	// The band's labels of the old song join the song it now belongs to (E87);
	// the old row keeps its own, for an undo.
	if _, err := tx.ExecContext(ctx, `INSERT INTO song_tags(song_id, fold, tag, created_at) SELECT ?, fold, tag, created_at FROM song_tags WHERE song_id = ? ON CONFLICT DO NOTHING`, into, from); err != nil {
		return c, 0, err
	}
	if err := moveReserve(ctx, tx, into, from); err != nil {
		return c, 0, err
	}
	rec := mergeRecord{}
	var prevName string
	tx.QueryRowContext(ctx, `SELECT v.version_name FROM songs s JOIN songs v ON v.id = s.band_row WHERE s.id = ?`, into).Scan(&prevName)
	rec.IntoName = prevName
	band, converted, err := ensureVersions(ctx, tx, into, intoName)
	if err != nil {
		return c, 0, err
	}
	if !converted && intoName != "" {
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_name = ? WHERE id = ?`, intoName, band); err != nil {
			return c, 0, err
		}
	}
	if fromName == "" {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE version_of = ? AND deleted_at IS NULL`, into).Scan(&n); err != nil {
			return c, 0, err
		}
		fromName = "Versie " + strconv.Itoa(n+1)
	}
	// The target's own links belong to its first version once it has one.
	if converted {
		for _, t := range tagTables {
			if t.table == "share_links" {
				continue // a share link follows the Bandversie
			}
			if _, err := tx.ExecContext(ctx, `UPDATE `+t.table+` SET version_id = ? WHERE `+t.col+` = ? AND version_id IS NULL`, band, into); err != nil {
				return c, 0, err
			}
		}
		if err := rewriteJSONLinks(ctx, tx, into, func(o map[string]any, sk, vk string) bool {
			if num(o[sk]) != into || num(o[vk]) != 0 {
				return false
			}
			if _, chapter := o["start"]; sk == "song" && !chapter {
				return false // a setlist item keeps following the Bandversie
			}
			o[vk] = json.Number(strconv.FormatInt(band, 10))
			return true
		}, nil); err != nil {
			return c, 0, err
		}
	}
	// Favourites and the reference: one per member (band) and song.
	trows, err := tx.QueryContext(ctx, `SELECT member_id, recording_id, chapter, updated_at FROM recording_takes f
		WHERE song_id = ? AND EXISTS (SELECT 1 FROM recording_takes g WHERE g.member_id = f.member_id AND g.song_id = ?)`, from, into)
	if err != nil {
		return c, 0, err
	}
	for trows.Next() {
		var d droppedTake
		if err := trows.Scan(&d.Member, &d.Recording, &d.Chapter, &d.At); err != nil {
			trows.Close()
			return c, 0, err
		}
		rec.DroppedTakes = append(rec.DroppedTakes, d)
	}
	trows.Close()
	for _, d := range rec.DroppedTakes {
		if _, err := tx.ExecContext(ctx, `DELETE FROM recording_takes WHERE member_id = ? AND song_id = ?`, d.Member, from); err != nil {
			return c, 0, err
		}
	}
	var dr droppedRef
	err = tx.QueryRowContext(ctx, `SELECT recording_id, coalesce(set_by, 0), set_at, chapter FROM song_refs f WHERE workspace_id = ? AND song_id = ?
		AND EXISTS (SELECT 1 FROM song_refs g WHERE g.workspace_id = f.workspace_id AND g.song_id = ?)`, ws, from, into).Scan(&dr.Recording, &dr.SetBy, &dr.At, &dr.Chapter)
	if err == nil {
		rec.DroppedRef = &dr
		if _, err := tx.ExecContext(ctx, `DELETE FROM song_refs WHERE workspace_id = ? AND song_id = ?`, ws, from); err != nil {
			return c, 0, err
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return c, 0, err
	}
	ids := func(q string, args ...any) ([]int64, error) {
		rows, err := tx.QueryContext(ctx, q, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := []int64{}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				return nil, err
			}
			out = append(out, id)
		}
		return out, rows.Err()
	}
	if rec.Tracks, err = ids(`SELECT id FROM recordings WHERE song_id = ?`, from); err != nil {
		return c, 0, err
	}
	if rec.Threads, err = ids(`SELECT id FROM conversations WHERE song_id = ?`, from); err != nil {
		return c, 0, err
	}
	if rec.Favourites, err = ids(`SELECT member_id FROM recording_takes WHERE song_id = ?`, from); err != nil {
		return c, 0, err
	}
	lrows, err := tx.QueryContext(ctx, `SELECT lower(hex(token_hash)) FROM share_links WHERE kind = 'song' AND target_id = ?`, from)
	if err != nil {
		return c, 0, err
	}
	for lrows.Next() {
		var h string
		if err := lrows.Scan(&h); err != nil {
			lrows.Close()
			return c, 0, err
		}
		rec.Links = append(rec.Links, h)
	}
	lrows.Close()
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM played_songs WHERE song_id = ?`, from).Scan(&rec.Played); err != nil {
		return c, 0, err
	}
	var refs int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM song_refs WHERE song_id = ?`, from).Scan(&refs); err != nil {
		return c, 0, err
	}
	for _, t := range tagTables {
		if _, err := tx.ExecContext(ctx, `UPDATE `+t.table+` SET `+t.col+` = ?, version_id = ? WHERE `+t.col+` = ?`+t.where, into, from, from); err != nil {
			return c, 0, err
		}
	}
	var touched jsonTouched
	if err := rewriteJSONLinks(ctx, tx, from, func(o map[string]any, sk, vk string) bool {
		if num(o[sk]) != from {
			return false
		}
		o[sk] = json.Number(strconv.FormatInt(into, 10))
		o[vk] = json.Number(strconv.FormatInt(from, 10))
		return true
	}, &touched); err != nil {
		return c, 0, err
	}
	rec.Recordings, rec.Setlists = touched.Recordings, touched.Setlists
	c = MergeCounts{Chapters: touched.Chapters, Takes: touched.Takes, Tracks: len(rec.Tracks), Threads: len(rec.Threads), SetItems: touched.SetItems,
		Played: rec.Played, Favourites: len(rec.Favourites) + len(rec.DroppedTakes), Refs: refs, ShareLinks: len(rec.Links)}
	if rec.DroppedRef != nil {
		c.Refs++
	}
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_of = ?, version_name = ?, version_old = NULL WHERE id = ?`, into, fromName, from); err != nil {
		return c, 0, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE version_of = ? AND deleted_at IS NULL`, into).Scan(&c.Versions); err != nil {
		return c, 0, err
	}
	if author == 0 { // a preview
		return c, 0, nil
	}
	if err := mark(ctx, tx, ws, from, author, "merge", "Samengevoegd met "+intoTitle+" als versie "+fromName); err != nil {
		return c, 0, err
	}
	b, _ := json.Marshal(rec)
	res, err := tx.ExecContext(ctx, `INSERT INTO song_merges(workspace_id, song_id, from_song, converted, moved_json, created_by, created_at) VALUES (?,?,?,?,?,?,?)`,
		ws, into, from, converted, string(b), author, now())
	if err != nil {
		return c, 0, err
	}
	id, _ := res.LastInsertId()
	return c, id, nil
}

// Merge is one Samenvoegen als versies, for the history and undo.
type Merge struct {
	ID       int64  `json:"id"`
	Song     int64  `json:"song"`
	From     int64  `json:"from"`
	Name     string `json:"name"` // the version from became
	By       string `json:"by"`
	At       int64  `json:"at"`
	Undoable bool   `json:"undoable"`
}

// Merges lists the merges into song that were not undone, newest first.
func (s *Store) Merges(ctx context.Context, ws, song int64) ([]Merge, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT g.id, g.song_id, g.from_song, f.version_name, coalesce(m.display_name, ''), g.created_at,
		f.version_of = g.song_id AND f.deleted_at IS NULL AND coalesce(s.band_row, 0) != f.id
		FROM song_merges g JOIN songs f ON f.id = g.from_song JOIN songs s ON s.id = g.song_id LEFT JOIN members m ON m.id = g.created_by
		WHERE g.workspace_id = ? AND g.song_id = ? AND g.undone_at IS NULL ORDER BY g.id DESC`, ws, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Merge{}
	for rows.Next() {
		var g Merge
		var ok sql.NullBool
		if err := rows.Scan(&g.ID, &g.Song, &g.From, &g.Name, &g.By, &g.At, &ok); err != nil {
			return nil, err
		}
		g.Undoable = ok.Valid && ok.Bool
		out = append(out, g)
	}
	return out, rows.Err()
}

// MovedSong: where an old song id lives now, if it became a version
// (GET /api/songs/{id} answers a version; old URLs redirect here).
func (s *Store) MovedSong(ctx context.Context, ws, id int64) (song int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT version_of FROM songs WHERE workspace_id = ? AND id = ? AND version_of IS NOT NULL AND deleted_at IS NULL`, ws, id).Scan(&song)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// UndoMerge splits a merge back: the version becomes its own song again with
// every link that is tagged with it, what the merge dropped comes back, and
// a target that got its first version in the merge (and has no other
// version now) is a plain song again. It answers the two songs. Not when the
// merged version is the Bandversie (ErrBandVersion) or was undone (ErrConflict).
func (s *Store) UndoMerge(ctx context.Context, ws, id, author int64) (into, from int64, err error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()
	var moved string
	var converted bool
	var undone sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT song_id, from_song, converted, moved_json, undone_at FROM song_merges WHERE workspace_id = ? AND id = ?`, ws, id).
		Scan(&into, &from, &converted, &moved, &undone)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, ErrNotFound
	}
	if err != nil {
		return 0, 0, err
	}
	if undone.Valid {
		return into, from, ErrConflict
	}
	band, _, err := songRoot(ctx, tx, ws, into)
	if err != nil {
		return into, from, err
	}
	if _, _, err := versionRow(ctx, tx, into, from); err != nil {
		return into, from, ErrConflict
	}
	if band == from {
		return into, from, ErrBandVersion
	}
	var rec mergeRecord
	if err := json.Unmarshal([]byte(moved), &rec); err != nil {
		return into, from, fmt.Errorf("merge %d: %w", id, err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE song_role_revisions SET song_id=?,version_id=NULL WHERE song_id=? AND version_id=? AND workspace_id=?`, from, into, from, ws); err != nil {
		return 0, 0, err
	}
	for _, t := range tagTables {
		q := `UPDATE ` + t.table + ` SET ` + t.col + ` = ?, version_id = NULL WHERE ` + t.col + ` = ? AND version_id = ?` + t.where
		if t.table == "recording_takes" {
			q = `UPDATE OR IGNORE recording_takes SET song_id = ?, version_id = NULL WHERE song_id = ? AND version_id = ?`
		}
		if t.table == "song_refs" {
			q = `UPDATE OR IGNORE song_refs SET song_id = ?, version_id = NULL WHERE song_id = ? AND version_id = ?`
		}
		if _, err := tx.ExecContext(ctx, q, from, into, from); err != nil {
			return into, from, err
		}
	}
	if err := rewriteJSONLinks(ctx, tx, into, func(o map[string]any, sk, vk string) bool {
		if num(o[sk]) != into || num(o[vk]) != from {
			return false
		}
		o[sk] = json.Number(strconv.FormatInt(from, 10))
		delete(o, vk)
		return true
	}, nil); err != nil {
		return into, from, err
	}
	for _, d := range rec.DroppedTakes {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO recording_takes(member_id, song_id, workspace_id, recording_id, chapter, updated_at)
			SELECT ?, ?, ?, id, ?, ? FROM recordings WHERE id = ?`, d.Member, from, ws, d.Chapter, d.At, d.Recording); err != nil {
			return into, from, err
		}
	}
	if d := rec.DroppedRef; d != nil {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO song_refs(workspace_id, song_id, recording_id, set_by, set_at, chapter)
			SELECT ?, ?, id, nullif(?, 0), ?, ? FROM recordings WHERE id = ?`, ws, from, d.SetBy, d.At, d.Chapter, d.Recording); err != nil {
			return into, from, err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_of = NULL, version_name = '', version_old = NULL WHERE id = ?`, from); err != nil {
		return into, from, err
	}
	if err := mark(ctx, tx, ws, from, author, "merge", "Samenvoegen ongedaan gemaakt: weer een eigen liedje"); err != nil {
		return into, from, err
	}
	var left int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE version_of = ? AND deleted_at IS NULL`, into).Scan(&left); err != nil {
		return into, from, err
	}
	if converted && left == 1 {
		if err := unconvert(ctx, tx, into, band); err != nil {
			return into, from, err
		}
	} else if rec.IntoName != "" {
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET version_name = ? WHERE id = ?`, rec.IntoName, band); err != nil {
			return into, from, err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE song_merges SET undone_at = ? WHERE id = ?`, now(), id); err != nil {
		return into, from, err
	}
	return into, from, tx.Commit()
}

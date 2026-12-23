package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/songfacts"
)

// SongMeta is the cached metadata of a song's head revision.
type SongMeta struct {
	Title, Artist, Key string
	Capo               int
}

var (
	reHeader = regexp.MustCompile(`^\s*\[[^\]]{1,60}\](?:\s+[^\[\]]*)?\s*$`) // a header, also with a comment after it
	reKV     = regexp.MustCompile(`^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$`)
	reRule   = regexp.MustCompile(`^[\s\-=_*~#.]+$`)
	reBy     = regexp.MustCompile(`(?i)^(.*?)\s+(?:chords|tab|tabs|akkoorden)?\s*(?:by|door|van)\s+(.+)$`)
	reDash   = regexp.MustCompile(`^(.*?)\s+[-–—]\s+(.+)$`)
	// A grip line, with or without suggested versieringen ("Am  x02210  + B3", "Am  + B3"; DESIGN §4).
	reGrip = regexp.MustCompile(`^\s*\S+\s*[=:]?\s+(?:(?:[xX\d]{6}|(?:(?:[xX]|\d{1,2})[\s-]){5}(?:[xX]|\d{1,2}))(?:\s+\+\s*[EADGBe]\d{1,2}(?:[\s,]+[EADGBe]\d{1,2})*)?|\+\s*[EADGBe]\d{1,2}(?:[\s,]+[EADGBe]\d{1,2})*)\s*$`)
)

// ExtractMeta mirrors the metadata rules of web/src/song/parse.ts closely
// enough for list views; the client parser stays authoritative.
func ExtractMeta(body string) SongMeta {
	var m SongMeta
	lines := strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n")
	first := ""
	for _, l := range lines {
		if reHeader.MatchString(l) {
			break
		}
		if strings.TrimSpace(l) == "" || reRule.MatchString(l) || reGrip.MatchString(l) {
			continue
		}
		if kv := reKV.FindStringSubmatch(l); kv != nil && !strings.EqualFold(kv[1], "http") && !strings.EqualFold(kv[1], "https") {
			switch strings.ToLower(strings.TrimSpace(kv[1])) {
			case "title":
				m.Title = kv[2]
			case "artist":
				m.Artist = kv[2]
			case "key":
				m.Key = kv[2]
			case "capo":
				m.Capo, _ = strconv.Atoi(strings.TrimSpace(kv[2]))
			}
			continue
		}
		if first == "" {
			first = strings.TrimSpace(l)
		}
	}
	if first != "" {
		t, a := first, ""
		if x := reBy.FindStringSubmatch(first); x != nil {
			t, a = x[1], x[2]
		} else if x := reDash.FindStringSubmatch(first); x != nil {
			t, a = x[2], x[1]
		}
		if m.Title == "" {
			m.Title = strings.TrimSpace(t)
		}
		if m.Artist == "" {
			m.Artist = strings.TrimSpace(a)
		}
	}
	return m
}

type SongWork struct {
	Work   string `json:"work"`
	Makers string `json:"makers"`
}

// OwnWork: the song is marked eigen werk (songs.work, the song part of
// takeWorkSQL). Only eigen werk may carry real lyrics to another band.
func (w SongWork) OwnWork() bool { return w.Work == "own" }

type SongInfo struct {
	SongWork
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	Artist     string `json:"artist"`
	Key        string `json:"key"`
	Capo       int    `json:"capo"`
	Rev        int64  `json:"rev"` // head revision id
	UpdatedAt  int64  `json:"updated_at"`
	UpdatedBy  string `json:"updated_by"`
	VoicingRef *int64 `json:"voicing_sheet_id"`
	Status     string `json:"status"`
	// StatusFrom: where the status comes from (songstatus.go), set by the
	// song routes after SyncSongStatus; nil on Suggestie and Niet meer.
	StatusFrom *StatusWhy `json:"status_from,omitempty"`
	Archived   int64      `json:"archived_at,omitempty"` // unix seconds; out of the repertoire
	// A copy from another band: its name then and when (display only, no link).
	Origin   string `json:"origin,omitempty"`
	OriginAt int64  `json:"origin_at,omitempty"`
	// A sample song ("Voorbeeld", migration 0045, samples.go): removed together.
	Sample bool `json:"sample,omitempty"`
	// Versions (migration 0049, versions.go). On a song: Versions counts its
	// versions that are not under Oude versies (0 without versions) and
	// BandVersion is the version row that is the Bandversie. On a version:
	// VersionOf is its song, VersionName its name, VersionOld when it moved
	// under Oude versies.
	Versions    int    `json:"versions,omitempty"`
	BandVersion int64  `json:"band_version,omitempty"`
	VersionOf   int64  `json:"version_of,omitempty"`
	VersionName string `json:"version_name,omitempty"`
	VersionOld  int64  `json:"version_old,omitempty"`
	// What the repertoire filters read (E87, migration song_tags): tempo
	// (bpm) and length (seconds) of the head text, 0 when it has none, and
	// the band's labels (lists only; never in the text, no revision).
	Tempo    int      `json:"tempo"`
	Duration int      `json:"duration"`
	Tags     []string `json:"tags,omitempty"`
}

type SongDoc struct {
	SongInfo
	Body  string `json:"body"`
	Sheet *Sheet `json:"sheet"` // the song's grepenset, nil until a grip is picked
}

// Statuses, in workflow order, then "nietmeer": out of the repertoire but
// still in Liedjes (migration 0133). A song on nietmeer carries archived_at
// (since when), so lists that leave archived songs out leave it out too.
var Statuses = []string{"suggestie", "uitzoeken", "oefenen", "klaar", StatusNietMeer}

// StatusNietMeer: the band no longer plays the song (UI "Niet meer").
const StatusNietMeer = "nietmeer"

const songCols = `s.id, s.title, s.artist, s.work, s.makers, s.key, s.capo, s.head_revision_id, s.updated_at,
	COALESCE((SELECT m.display_name FROM revisions r JOIN members m ON m.id = r.author_id WHERE r.id = s.head_revision_id), ''),
	s.voicing_sheet_id, s.status, coalesce(s.archived_at, 0), s.origin_band, coalesce(s.origin_at, 0), s.sample IS NOT NULL,
	CASE WHEN s.band_row IS NULL THEN 0 ELSE (SELECT count(*) FROM songs v WHERE v.version_of = s.id AND v.deleted_at IS NULL AND v.version_old IS NULL) END,
	coalesce(s.band_row, 0), coalesce(s.version_of, 0), s.version_name, coalesce(s.version_old, 0), s.tempo, s.duration`

func scanSong(sc interface{ Scan(...any) error }, extra ...any) (SongInfo, error) {
	var s SongInfo
	err := sc.Scan(append([]any{&s.ID, &s.Title, &s.Artist, &s.Work, &s.Makers, &s.Key, &s.Capo, &s.Rev, &s.UpdatedAt, &s.UpdatedBy, &s.VoicingRef, &s.Status, &s.Archived, &s.Origin, &s.OriginAt, &s.Sample,
		&s.Versions, &s.BandVersion, &s.VersionOf, &s.VersionName, &s.VersionOld, &s.Tempo, &s.Duration}, extra...)...)
	return s, err
}

// Songs lists the band's repertoire (every status but nietmeer); archived:
// only the songs on nietmeer.
func (s *Store) Songs(ctx context.Context, workspaceID int64, archived bool) ([]SongInfo, error) {
	return s.songList(ctx, workspaceID, `AND (s.archived_at IS NOT NULL) = ?`, archived)
}

// AllSongs lists every song in Liedjes, nietmeer included (the library;
// pickers use Songs).
func (s *Store) AllSongs(ctx context.Context, workspaceID int64) ([]SongInfo, error) {
	return s.songList(ctx, workspaceID, ``)
}

func (s *Store) songList(ctx context.Context, workspaceID int64, where string, args ...any) ([]SongInfo, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+songCols+` FROM songs s
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL `+where+` ORDER BY s.title COLLATE NOCASE, s.id`, append([]any{workspaceID}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SongInfo{}
	for rows.Next() {
		si, err := scanSong(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, si)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	return out, s.withTags(ctx, workspaceID, out)
}

func (s *Store) Song(ctx context.Context, workspaceID, id int64) (SongDoc, error) {
	var d SongDoc
	si, err := scanSong(s.DB.QueryRowContext(ctx, `SELECT `+songCols+`, r.body FROM songs s
		JOIN revisions r ON r.id = s.head_revision_id
		WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL`, workspaceID, id), &d.Body)
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	if err != nil {
		return d, err
	}
	d.SongInfo = si
	// The band's labels (E87) are the song's; a version row has none of its own.
	if si.VersionOf == 0 {
		if d.Tags, err = s.tagsOf(ctx, si.ID); err != nil {
			return d, err
		}
	}
	if si.VoicingRef != nil {
		if sh, err := s.Sheet(ctx, workspaceID, *si.VoicingRef); err == nil {
			d.Sheet = &sh
		}
	}
	return d, nil
}

// SetSongStatus sets a song's status without touching its proposals (the
// server uses ChangeSongStatus, kiezen.go).
func (s *Store) SetSongStatus(ctx context.Context, workspaceID, id int64, status string) error {
	_, err := setStatus(ctx, s.DB, workspaceID, id, status)
	return err
}

type queryExec interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// setStatus keeps nietmeer and archived_at together: nietmeer stamps
// archived_at and remembers the status before it (status_before); any other
// status clears archived_at. The status it sets is the band's decision or the
// facts (songstatus.go), never a member's manual choice: that is
// ChangeSongStatus. It returns the status the song had.
func setStatus(ctx context.Context, q queryExec, ws, id int64, status string) (string, error) {
	var prev string
	err := q.QueryRowContext(ctx, `SELECT status FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND version_of IS NULL`, ws, id).Scan(&prev)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	_, err = q.ExecContext(ctx, `UPDATE songs SET
		status_before = CASE WHEN ?1 = 'nietmeer' AND status != 'nietmeer' THEN status ELSE status_before END,
		archived_at = CASE WHEN ?1 = 'nietmeer' THEN coalesce(archived_at, ?4) ELSE NULL END,
		status = ?1, status_manual = NULL, status_manual_by = NULL
		WHERE workspace_id = ?2 AND id = ?3`, status, ws, id, now())
	return prev, err
}

func (s *Store) CreateSong(ctx context.Context, workspaceID, authorID int64, body string) (SongDoc, error) {
	return s.createChart(ctx, workspaceID, authorID, body, false)
}

// CreateUnlistedSong checks again inside the save transaction. Two musicians
// preparing the same request must not silently add two copies. Ordinary
// editing and intentionally separate charts keep the existing create path.
func (s *Store) CreateUnlistedSong(ctx context.Context, workspaceID, authorID int64, body string) (SongDoc, error) {
	return s.createChart(ctx, workspaceID, authorID, body, true)
}

func (s *Store) createChart(ctx context.Context, workspaceID, authorID int64, body string, unique bool) (SongDoc, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return SongDoc{}, err
	}
	defer tx.Rollback()
	if unique {
		meta := ExtractMeta(body)
		rows, err := tx.QueryContext(ctx, `SELECT id,title,artist FROM songs WHERE workspace_id=? AND version_of IS NULL AND deleted_at IS NULL AND archived_at IS NULL ORDER BY id`, workspaceID)
		if err != nil {
			return SongDoc{}, err
		}
		defer rows.Close()
		normalized := func(s string) string { return strings.Join(strings.Fields(s), " ") }
		for rows.Next() {
			var id int64
			var title, artist string
			if err := rows.Scan(&id, &title, &artist); err != nil {
				return SongDoc{}, err
			}
			if strings.EqualFold(normalized(title), normalized(meta.Title)) && strings.EqualFold(normalized(artist), normalized(meta.Artist)) {
				return SongDoc{SongInfo: SongInfo{ID: id}}, ErrConflict
			}
		}
		if err := rows.Err(); err != nil {
			return SongDoc{}, err
		}
	}
	id, err := createSong(ctx, tx, workspaceID, authorID, body)
	if err != nil {
		return SongDoc{}, err
	}
	if err := tx.Commit(); err != nil {
		return SongDoc{}, err
	}
	return s.Song(ctx, workspaceID, id)
}

func createSong(ctx context.Context, tx *sql.Tx, workspaceID, authorID int64, body string) (int64, error) {
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO songs(workspace_id, created_at, updated_at) VALUES (?,?,?)`, workspaceID, t, t)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	return id, writeRevision(ctx, tx, id, nil, authorID, body, t)
}

func writeRevision(ctx context.Context, tx *sql.Tx, songID int64, parent *int64, authorID int64, body string, t int64) error {
	snap, err := sheetSnapshot(ctx, tx, songID)
	if err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at, kind, label, sheet_json) VALUES (?,?,?,?,?,'text','',?)`,
		songID, parent, authorID, body, t, snap)
	if err != nil {
		return err
	}
	rid, _ := res.LastInsertId()
	return setHead(ctx, tx, songID, rid, body, t)
}

func setHead(ctx context.Context, tx *sql.Tx, songID, rid int64, body string, t int64) error {
	m := ExtractMeta(body)
	tempo, duration := songfacts.Facts(body)
	_, err := tx.ExecContext(ctx, `UPDATE songs SET head_revision_id = ?, title = ?, artist = ?, key = ?, capo = ?, tempo = ?, duration = ?, updated_at = ? WHERE id = ?`,
		rid, m.Title, m.Artist, m.Key, m.Capo, tempo, duration, t, songID)
	if err != nil {
		return err
	}
	return syncBand(ctx, tx, songID)
}

// syncBand: if row is a song's Bandversie, the song row mirrors its head,
// grips and cached metadata (migration 0049), in the same transaction.
func syncBand(ctx context.Context, tx *sql.Tx, row int64) error {
	_, err := tx.ExecContext(ctx, `UPDATE songs SET head_revision_id = v.head_revision_id, voicing_sheet_id = v.voicing_sheet_id,
		title = v.title, artist = v.artist, key = v.key, capo = v.capo, tempo = v.tempo, duration = v.duration, updated_at = max(songs.updated_at, v.updated_at)
		FROM songs v WHERE v.id = ? AND songs.band_row = v.id`, row)
	return err
}

// contentRow: the row that holds the text of song id: its Bandversie once it
// has versions, else itself (a version row is its own content).
func contentRow(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, workspaceID, id int64) (int64, error) {
	var row int64
	err := q.QueryRowContext(ctx, `SELECT coalesce(band_row, id) FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`, workspaceID, id).Scan(&row)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return row, err
}

// emptySheet is the snapshot of a song without a grepenset.
const emptySheet = `{"chords":[]}`

// sheetSnapshot: the song's grepenset as it is now in tx, for a revision.
func sheetSnapshot(ctx context.Context, tx *sql.Tx, songID int64) (string, error) {
	var body sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT v.body_json FROM songs s LEFT JOIN voicing_sheets v ON v.id = s.voicing_sheet_id WHERE s.id = ?`, songID).Scan(&body)
	if err != nil {
		return "", err
	}
	if !body.Valid || body.String == "" {
		return emptySheet, nil
	}
	return body.String, nil
}

// CoalesceWindow: consecutive saves by the same member within this window
// update their head revision instead of adding one per autosave, as long as
// the kind stays the same and neither carries a label.
const CoalesceWindow = 10 * time.Minute

// RevisionKinds: what a revision changed (migration 0046).
var RevisionKinds = []string{"text", "transpose", "grips", "status", "restore", "import"}

// VersionKinds: revision kinds of versions (migration 0049), written by the
// versions API only: fork (Nieuwe versie), version (Maak dit de bandversie,
// Oude versies) and merge (Samenvoegen als versies).
var VersionKinds = []string{"fork", "version", "merge"}

// Edit is one band change to a song: its text and, optionally, its grips,
// saved as one revision.
type Edit struct {
	Attribution  *SongWork
	MetadataOnly bool
	Body         string
	Checkpoint   bool   // never merge into the head (imports, restores)
	Kind         string // one of RevisionKinds; "" derives it (import, text or grips)
	Label        string // optional summary shown in the history
	Sheet        *Sheet // the grips: ID 0 creates the song's sheet; Rev is the base it was edited on
}

// SaveSong stores body as a new head revision if base is still the head.
// Otherwise it returns ErrStale with the current document; nothing is overwritten.
func (s *Store) SaveSong(ctx context.Context, workspaceID, id, base, authorID int64, body string, checkpoint bool) (SongDoc, error) {
	return s.SaveSongEdit(ctx, workspaceID, id, base, authorID, Edit{Body: body, Checkpoint: checkpoint})
}

// SaveSongWithSheet applies an optional sheet change in the same transaction.
func (s *Store) SaveSongWithSheet(ctx context.Context, workspaceID, id, base, authorID int64, body string, checkpoint bool, sheet *Sheet) (SongDoc, error) {
	return s.SaveSongEdit(ctx, workspaceID, id, base, authorID, Edit{Body: body, Checkpoint: checkpoint, Sheet: sheet})
}

// songHead is the head revision of a song, read inside a transaction.
type songHead struct {
	id        int64
	author    sql.NullInt64
	body      string
	at        int64
	hasParent bool
	kind      string
	label     string
	sheetID   sql.NullInt64
}

func readHead(ctx context.Context, tx *sql.Tx, workspaceID, id int64) (songHead, error) {
	var h songHead
	err := tx.QueryRowContext(ctx, `SELECT s.head_revision_id, r.author_id, r.body, r.created_at, r.parent_id IS NOT NULL, r.kind, r.label, s.voicing_sheet_id
		FROM songs s JOIN revisions r ON r.id = s.head_revision_id
		WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL`, workspaceID, id).
		Scan(&h.id, &h.author, &h.body, &h.at, &h.hasParent, &h.kind, &h.label, &h.sheetID)
	if errors.Is(err, sql.ErrNoRows) {
		return h, ErrNotFound
	}
	return h, err
}

// applySheet writes the song's grips in tx. stale: the sheet is not the one
// the edit was made on (another rev, or created meanwhile).
func applySheet(ctx context.Context, tx *sql.Tx, workspaceID, songID int64, cur sql.NullInt64, sh *Sheet) (changed, stale bool, err error) {
	t := now()
	if sh.ID == 0 {
		if cur.Valid {
			return false, true, nil
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO voicing_sheets(workspace_id, song_id, name, body_json, created_at, updated_at) VALUES (?,?,'',?,?,?)`,
			workspaceID, songID, string(sh.Body), t, t)
		if err != nil {
			return false, false, err
		}
		sid, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET voicing_sheet_id = ? WHERE id = ?`, sid, songID); err != nil {
			return false, false, err
		}
		return string(sh.Body) != emptySheet, false, nil
	}
	if !cur.Valid || cur.Int64 != sh.ID {
		return false, true, nil
	}
	var rev int64
	var body string
	if err := tx.QueryRowContext(ctx, `SELECT rev, body_json FROM voicing_sheets WHERE id = ?`, sh.ID).Scan(&rev, &body); err != nil {
		return false, false, err
	}
	if rev != sh.Rev {
		return false, true, nil
	}
	if body == string(sh.Body) {
		return false, false, nil
	}
	_, err = tx.ExecContext(ctx, `UPDATE voicing_sheets SET body_json = ?, rev = rev + 1, updated_at = ? WHERE id = ?`, string(sh.Body), t, sh.ID)
	return err == nil, false, err
}

// commitRevision makes body, with the song's grips as they are now in tx,
// the new head on top of h. Saves by the same member within CoalesceWindow
// replace the head instead, unless the kind changes, either has a label,
// checkpoint is set, or the head is the song's first revision.
func commitRevision(ctx context.Context, tx *sql.Tx, songID int64, h songHead, authorID int64, body, kind, label string, checkpoint bool) error {
	snap, err := sheetSnapshot(ctx, tx, songID)
	if err != nil {
		return err
	}
	t := now()
	var moves []anchorMove
	coalesce := !checkpoint && h.hasParent && h.author.Valid && h.author.Int64 == authorID && t-h.at < int64(CoalesceWindow/time.Second) &&
		h.kind == kind && h.label == "" && label == ""
	if coalesce {
		// Opmerkingen anchored on the head go along to its replacement; when
		// one cannot for certain, the head stays a revision of its own, so
		// the remark keeps the words it was made on (G25 B4).
		var ok bool
		if moves, ok, err = planAnchorMoves(ctx, tx, h.id, body); err != nil {
			return err
		}
		coalesce = ok
	}
	if coalesce {
		// Replace the head with a new row rather than updating it in place:
		// the revision id is the version token clients save against, so it
		// must change with every save, or a member holding the old id could
		// overwrite this edit without a conflict.
		res, err := tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at, kind, label, sheet_json)
			SELECT song_id, parent_id, author_id, ?, created_at, ?, '', ? FROM revisions WHERE id = ?`, body, kind, snap, h.id)
		if err != nil {
			return err
		}
		rid, _ := res.LastInsertId()
		if err := setHead(ctx, tx, songID, rid, body, t); err != nil {
			return err
		}
		if err := applyAnchorMoves(ctx, tx, moves, rid); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM revisions WHERE id = ?`, h.id)
		return err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at, kind, label, sheet_json) VALUES (?,?,?,?,?,?,?,?)`,
		songID, h.id, authorID, body, t, kind, label, snap)
	if err != nil {
		return err
	}
	rid, _ := res.LastInsertId()
	return setHead(ctx, tx, songID, rid, body, t)
}

// cleanLabel trims a revision label to one short line.
func cleanLabel(l string) string {
	l = strings.Join(strings.Fields(l), " ")
	if r := []rune(l); len(r) > 80 {
		l = string(r[:80])
	}
	return l
}

// SaveSongEdit saves the text and the grips of e as one revision on top of
// base. If base is no longer the head, or the grips were changed meanwhile,
// it returns ErrStale with the current document and writes nothing (rule 4).
func (s *Store) SaveSongEdit(ctx context.Context, workspaceID, id, base, authorID int64, e Edit) (SongDoc, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return SongDoc{}, err
	}
	defer tx.Rollback()
	song := id
	if id, err = contentRow(ctx, tx, workspaceID, id); err != nil {
		return SongDoc{}, err
	}
	h, err := readHead(ctx, tx, workspaceID, id)
	if err != nil {
		return SongDoc{}, err
	}
	stale, gripsChanged := h.id != base, false
	if !stale && e.Sheet != nil {
		gripsChanged, stale, err = applySheet(ctx, tx, workspaceID, id, h.sheetID, e.Sheet)
		if err != nil {
			return SongDoc{}, err
		}
	}
	if stale {
		tx.Rollback()
		cur, err := s.Song(ctx, workspaceID, song)
		if err != nil {
			return SongDoc{}, err
		}
		return cur, ErrStale
	}
	if e.MetadataOnly {
		e.Body = h.body
	}
	workChanged := false
	if a := e.Attribution; a != nil {
		// Attribution belongs to the song. Its band version holds the revision.
		res, err := tx.ExecContext(ctx, `UPDATE songs SET work=?,makers=? WHERE workspace_id=? AND id=? AND version_of IS NULL AND (work<>? OR makers<>?)`, a.Work, a.Makers, workspaceID, song, a.Work, a.Makers)
		if err != nil {
			return SongDoc{}, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return SongDoc{}, err
		}
		workChanged = n > 0
		if workChanged {
			e.Kind, e.Checkpoint, e.Label = "text", true, "Gegevens"
		}
	}
	if e.Body != h.body || gripsChanged || workChanged {
		kind := e.Kind
		switch {
		case kind != "":
		case e.Checkpoint:
			kind = "import"
		case e.Body == h.body:
			kind = "grips"
		default:
			kind = "text"
		}
		if err := commitRevision(ctx, tx, id, h, authorID, e.Body, kind, cleanLabel(e.Label), e.Checkpoint); err != nil {
			return SongDoc{}, err
		}
	}
	if err := syncBand(ctx, tx, id); err != nil {
		return SongDoc{}, err
	}
	if err := tx.Commit(); err != nil {
		return SongDoc{}, err
	}
	return s.Song(ctx, workspaceID, song)
}

// songSheetRevision records a grips change made through the sheet API
// (PUT /api/sheets, POST /api/songs/{id}/sheet) as a "grips" revision of the
// song the sheet belongs to, so no grip change escapes history. It returns
// the head before and after (0, 0 for a sheet that is not a song's).
func songSheetRevision(ctx context.Context, tx *sql.Tx, workspaceID, sheetID, authorID int64) (before, after int64, err error) {
	var songID sql.NullInt64
	// A song with versions shares its Bandversie's sheet: the version row owns it.
	err = tx.QueryRowContext(ctx, `SELECT s.id FROM songs s WHERE s.voicing_sheet_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL
		ORDER BY s.version_of IS NULL LIMIT 1`, sheetID, workspaceID).Scan(&songID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, nil
	}
	if err != nil {
		return 0, 0, err
	}
	h, err := readHead(ctx, tx, workspaceID, songID.Int64)
	if err != nil {
		return 0, 0, err
	}
	if err := commitRevision(ctx, tx, songID.Int64, h, authorID, h.body, "grips", "", false); err != nil {
		return 0, 0, err
	}
	err = tx.QueryRowContext(ctx, `SELECT head_revision_id FROM songs WHERE id = ?`, songID.Int64).Scan(&after)
	return h.id, after, err
}

// RestoreRevision saves revision revID as the new head (kind "restore"),
// on top of base, with its grips. A revision from before grips were kept
// (sheet_json NULL) restores the text only: gripsKnown is false and the
// current grips stay.
func (s *Store) RestoreRevision(ctx context.Context, workspaceID, id, revID, base, authorID int64, label string) (doc SongDoc, gripsKnown bool, err error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return SongDoc{}, false, err
	}
	defer tx.Rollback()
	song := id
	if id, err = contentRow(ctx, tx, workspaceID, id); err != nil {
		return SongDoc{}, false, err
	}
	h, err := readHead(ctx, tx, workspaceID, id)
	if err != nil {
		return SongDoc{}, false, err
	}
	var body string
	var grips sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT body, sheet_json FROM revisions WHERE id = ? AND song_id = ?`, revID, id).Scan(&body, &grips)
	if errors.Is(err, sql.ErrNoRows) {
		return SongDoc{}, false, ErrNotFound
	}
	if err != nil {
		return SongDoc{}, false, err
	}
	if h.id != base {
		tx.Rollback()
		cur, err := s.Song(ctx, workspaceID, song)
		if err != nil {
			return SongDoc{}, false, err
		}
		return cur, grips.Valid, ErrStale
	}
	changed := body != h.body
	if grips.Valid {
		sh := &Sheet{Body: json.RawMessage(grips.String)}
		if h.sheetID.Valid {
			sh.ID = h.sheetID.Int64
			if err := tx.QueryRowContext(ctx, `SELECT rev FROM voicing_sheets WHERE id = ?`, sh.ID).Scan(&sh.Rev); err != nil {
				return SongDoc{}, false, err
			}
		}
		if h.sheetID.Valid || grips.String != emptySheet {
			c, _, err := applySheet(ctx, tx, workspaceID, id, h.sheetID, sh)
			if err != nil {
				return SongDoc{}, false, err
			}
			changed = changed || c
		}
	}
	if changed {
		if label = cleanLabel(label); label == "" {
			label = "Teruggezet"
		}
		if err := commitRevision(ctx, tx, id, h, authorID, body, "restore", label, true); err != nil {
			return SongDoc{}, false, err
		}
	}
	if err := syncBand(ctx, tx, id); err != nil {
		return SongDoc{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return SongDoc{}, false, err
	}
	doc, err = s.Song(ctx, workspaceID, song)
	return doc, grips.Valid, err
}

func (s *Store) DeleteSong(ctx context.Context, workspaceID, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE songs SET deleted_at = ? WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND version_of IS NULL`, now(), workspaceID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE songs SET deleted_at = ? WHERE workspace_id = ? AND version_of = ? AND deleted_at IS NULL`, now(), workspaceID, id); err != nil {
		return err
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM share_links WHERE workspace_id = ? AND kind = 'song' AND target_id = ?`, workspaceID, id)
	return err
}

type Revision struct {
	ID        int64  `json:"id"`
	ParentID  *int64 `json:"parent_id"`
	Author    string `json:"author"`
	CreatedAt int64  `json:"created_at"`
	Size      int    `json:"size"`
	Kind      string `json:"kind"`
	Label     string `json:"label"`
	Grips     bool   `json:"grips"` // the grips of that time are known (saved since migration 0046)
}

func (s *Store) Revisions(ctx context.Context, workspaceID, songID int64) ([]Revision, error) {
	songID, err := contentRow(ctx, s.DB, workspaceID, songID)
	if errors.Is(err, ErrNotFound) {
		return []Revision{}, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.parent_id, COALESCE(m.display_name, ''), r.created_at, length(r.body), r.kind, r.label, r.sheet_json IS NOT NULL
		FROM revisions r JOIN songs s ON s.id = r.song_id LEFT JOIN members m ON m.id = r.author_id
		WHERE s.workspace_id = ? AND s.id = ? ORDER BY r.id DESC LIMIT 500`, workspaceID, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Revision{}
	for rows.Next() {
		var r Revision
		if err := rows.Scan(&r.ID, &r.ParentID, &r.Author, &r.CreatedAt, &r.Size, &r.Kind, &r.Label, &r.Grips); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RevisionDoc is one revision with its text and grips (Sheet nil: unknown).
type RevisionDoc struct {
	Revision
	Body  string
	Sheet json.RawMessage
}

func (s *Store) RevisionBody(ctx context.Context, workspaceID, songID, revID int64) (string, error) {
	d, err := s.RevisionAt(ctx, workspaceID, songID, revID)
	return d.Body, err
}

func (s *Store) RevisionAt(ctx context.Context, workspaceID, songID, revID int64) (RevisionDoc, error) {
	var d RevisionDoc
	var sheet sql.NullString
	songID, err := contentRow(ctx, s.DB, workspaceID, songID)
	if err != nil {
		return d, err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT r.id, r.parent_id, COALESCE(m.display_name, ''), r.created_at, length(r.body), r.kind, r.label, r.sheet_json IS NOT NULL, r.body, r.sheet_json
		FROM revisions r JOIN songs s ON s.id = r.song_id LEFT JOIN members m ON m.id = r.author_id
		WHERE s.workspace_id = ? AND s.id = ? AND r.id = ?`, workspaceID, songID, revID).
		Scan(&d.ID, &d.ParentID, &d.Author, &d.CreatedAt, &d.Size, &d.Kind, &d.Label, &d.Grips, &d.Body, &sheet)
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	if sheet.Valid {
		d.Sheet = json.RawMessage(sheet.String)
	}
	return d, err
}

// legacySongWork converts an older take or release checkbox into a normal
// song revision. Unticked means unanswered. A declared cover cannot be
// reclassified by a checkbox on a different screen.
func legacySongWork(ctx context.Context, tx *sql.Tx, ws, song, base, author int64, own bool) error {
	row, err := contentRow(ctx, tx, ws, song)
	if err != nil {
		return err
	}
	h, err := readHead(ctx, tx, ws, row)
	if err != nil {
		return err
	}
	if base != 0 && h.id != base {
		return ErrConflict
	}
	var work string
	if err := tx.QueryRowContext(ctx, "SELECT work FROM songs WHERE id=? AND workspace_id=?", song, ws).Scan(&work); err != nil {
		return err
	}
	if own == (work == "own") {
		return nil
	}
	if work == "cover" {
		return ErrConflict
	}
	work = ""
	if own {
		work = "own"
	}
	if _, err := tx.ExecContext(ctx, "UPDATE songs SET work=?,makers='' WHERE id=?", work, song); err != nil {
		return err
	}
	if err := commitRevision(ctx, tx, row, h, author, h.body, "text", "Gegevens", true); err != nil {
		return err
	}
	return syncBand(ctx, tx, row)
}

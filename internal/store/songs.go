package store

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// SongMeta is the cached metadata of a song's head revision.
type SongMeta struct {
	Title, Artist, Key string
	Capo               int
}

var (
	reHeader = regexp.MustCompile(`^\s*\[[^\]]{1,60}\]\s*$`)
	reKV     = regexp.MustCompile(`^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$`)
	reRule   = regexp.MustCompile(`^[\s\-=_*~#.]+$`)
	reBy     = regexp.MustCompile(`(?i)^(.*?)\s+(?:chords|tab|tabs|akkoorden)?\s*(?:by|door|van)\s+(.+)$`)
	reDash   = regexp.MustCompile(`^(.*?)\s+[-–—]\s+(.+)$`)
	reGrip   = regexp.MustCompile(`^\s*\S+\s*[=:]?\s+(?:[xX\d]{6}|(?:(?:[xX]|\d{1,2})[\s-]){5}(?:[xX]|\d{1,2}))\s*$`)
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

type SongInfo struct {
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
	Archived   int64  `json:"archived_at,omitempty"` // unix seconds; out of the repertoire
	// A copy from another band: its name then and when (display only, no link).
	Origin   string `json:"origin,omitempty"`
	OriginAt int64  `json:"origin_at,omitempty"`
}

type SongDoc struct {
	SongInfo
	Body  string `json:"body"`
	Sheet *Sheet `json:"sheet"` // the song's grepenset, nil until a grip is picked
}

// Statuses, in workflow order.
var Statuses = []string{"suggestie", "uitzoeken", "oefenen", "klaar"}

const songCols = `s.id, s.title, s.artist, s.key, s.capo, s.head_revision_id, s.updated_at,
	COALESCE((SELECT m.display_name FROM revisions r JOIN members m ON m.id = r.author_id WHERE r.id = s.head_revision_id), ''),
	s.voicing_sheet_id, s.status, coalesce(s.archived_at, 0), s.origin_band, coalesce(s.origin_at, 0)`

func scanSong(sc interface{ Scan(...any) error }, extra ...any) (SongInfo, error) {
	var s SongInfo
	err := sc.Scan(append([]any{&s.ID, &s.Title, &s.Artist, &s.Key, &s.Capo, &s.Rev, &s.UpdatedAt, &s.UpdatedBy, &s.VoicingRef, &s.Status, &s.Archived, &s.Origin, &s.OriginAt}, extra...)...)
	return s, err
}

// Songs lists the band's repertoire; archived: only the songs taken out of it.
func (s *Store) Songs(ctx context.Context, workspaceID int64, archived bool) ([]SongInfo, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+songCols+` FROM songs s
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND (s.archived_at IS NOT NULL) = ? ORDER BY s.title COLLATE NOCASE, s.id`, workspaceID, archived)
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
	return out, rows.Err()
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
	if si.VoicingRef != nil {
		if sh, err := s.Sheet(ctx, workspaceID, *si.VoicingRef); err == nil {
			d.Sheet = &sh
		}
	}
	return d, nil
}

func (s *Store) SetSongStatus(ctx context.Context, workspaceID, id int64, status string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE songs SET status = ? WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`, status, workspaceID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) CreateSong(ctx context.Context, workspaceID, authorID int64, body string) (SongDoc, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return SongDoc{}, err
	}
	defer tx.Rollback()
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
	return writeLabelled(ctx, tx, songID, parent, authorID, body, t, "")
}

func writeLabelled(ctx context.Context, tx *sql.Tx, songID int64, parent *int64, authorID int64, body string, t int64, label string) error {
	res, err := tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at, label) VALUES (?,?,?,?,?,?)`,
		songID, parent, authorID, body, t, label)
	if err != nil {
		return err
	}
	rid, _ := res.LastInsertId()
	return setHead(ctx, tx, songID, rid, body, t)
}

func setHead(ctx context.Context, tx *sql.Tx, songID, rid int64, body string, t int64) error {
	m := ExtractMeta(body)
	_, err := tx.ExecContext(ctx, `UPDATE songs SET head_revision_id = ?, title = ?, artist = ?, key = ?, capo = ?, updated_at = ? WHERE id = ?`,
		rid, m.Title, m.Artist, m.Key, m.Capo, t, songID)
	return err
}

// CoalesceWindow: consecutive saves by the same member within this window
// update their head revision instead of adding one per autosave.
const CoalesceWindow = 10 * time.Minute

// SaveSong stores body as a new head revision if base is still the head.
// Otherwise it returns ErrStale with the current document; nothing is overwritten.
func (s *Store) SaveSong(ctx context.Context, workspaceID, id, base, authorID int64, body string, checkpoint bool) (SongDoc, error) {
	return s.SaveSongWithSheet(ctx, workspaceID, id, base, authorID, body, checkpoint, nil, "")
}

// SaveSongWithSheet applies an optional existing sheet change in the same
// transaction. Either stale revision aborts both parts of the edit.
// A label ("Getransponeerd −2") names the change in the history; a labelled
// save is its own revision, and the next unlabelled one does not merge into it.
func (s *Store) SaveSongWithSheet(ctx context.Context, workspaceID, id, base, authorID int64, body string, checkpoint bool, sheet *Sheet, label string) (SongDoc, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return SongDoc{}, err
	}
	defer tx.Rollback()
	var head int64
	var headAuthor sql.NullInt64
	var headBody string
	var headAt int64
	var hasParent bool
	var headLabel string
	err = tx.QueryRowContext(ctx, `SELECT s.head_revision_id, r.author_id, r.body, r.created_at, r.parent_id IS NOT NULL, r.label
		FROM songs s JOIN revisions r ON r.id = s.head_revision_id
		WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL`, workspaceID, id).
		Scan(&head, &headAuthor, &headBody, &headAt, &hasParent, &headLabel)
	if errors.Is(err, sql.ErrNoRows) {
		return SongDoc{}, ErrNotFound
	}
	if err != nil {
		return SongDoc{}, err
	}
	stale := head != base
	if !stale && sheet != nil && body != headBody {
		res, err := tx.ExecContext(ctx, `UPDATE voicing_sheets SET body_json=?, rev=rev+1, updated_at=?
			WHERE id=? AND workspace_id=? AND owner_id IS NULL AND rev=? AND id=(
				SELECT voicing_sheet_id FROM songs WHERE id=? AND workspace_id=?)`,
			[]byte(sheet.Body), now(), sheet.ID, workspaceID, sheet.Rev, id, workspaceID)
		if err != nil {
			return SongDoc{}, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return SongDoc{}, err
		}
		stale = n != 1
	}
	if stale {
		tx.Rollback()
		cur, err := s.Song(ctx, workspaceID, id)
		if err != nil {
			return SongDoc{}, err
		}
		return cur, ErrStale
	}
	if body != headBody {
		t := now()
		// Coalesce an edit session, but never into the song's first revision,
		// so the original text always stays retrievable.
		// Imported text must leave the pre-import state in history.
		if !checkpoint && label == "" && headLabel == "" && hasParent && headAuthor.Valid && headAuthor.Int64 == authorID && t-headAt < int64(CoalesceWindow/time.Second) {
			// Replace the head with a new row rather than updating it in place:
			// the revision id is the version token clients save against, so it
			// must change with every saved body, or a member holding the old id
			// could overwrite this edit without a conflict.
			res, err := tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at)
				SELECT song_id, parent_id, author_id, ?, created_at FROM revisions WHERE id = ?`, body, head)
			if err != nil {
				return SongDoc{}, err
			}
			rid, _ := res.LastInsertId()
			if err := setHead(ctx, tx, id, rid, body, t); err != nil {
				return SongDoc{}, err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM revisions WHERE id = ?`, head); err != nil {
				return SongDoc{}, err
			}
		} else if err := writeLabelled(ctx, tx, id, &head, authorID, body, t, label); err != nil {
			return SongDoc{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return SongDoc{}, err
	}
	return s.Song(ctx, workspaceID, id)
}

func (s *Store) DeleteSong(ctx context.Context, workspaceID, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE songs SET deleted_at = ? WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`, now(), workspaceID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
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
	Label     string `json:"label,omitempty"`
}

func (s *Store) Revisions(ctx context.Context, workspaceID, songID int64) ([]Revision, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.parent_id, COALESCE(m.display_name, ''), r.created_at, length(r.body), r.label
		FROM revisions r JOIN songs s ON s.id = r.song_id LEFT JOIN members m ON m.id = r.author_id
		WHERE s.workspace_id = ? AND s.id = ? ORDER BY r.id DESC LIMIT 500`, workspaceID, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Revision{}
	for rows.Next() {
		var r Revision
		if err := rows.Scan(&r.ID, &r.ParentID, &r.Author, &r.CreatedAt, &r.Size, &r.Label); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) RevisionBody(ctx context.Context, workspaceID, songID, revID int64) (string, error) {
	var body string
	err := s.DB.QueryRowContext(ctx, `SELECT r.body FROM revisions r JOIN songs s ON s.id = r.song_id
		WHERE s.workspace_id = ? AND s.id = ? AND r.id = ?`, workspaceID, songID, revID).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return body, err
}

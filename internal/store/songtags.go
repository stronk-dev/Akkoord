package store

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Band labels on songs (E87; DESIGN §4 "Labels and filters"; migration
// song_tags). A label is the band's own word for a song: band data beside
// it, like its status, never in the text, so no revision (AGENTS rules 3
// and 4 untouched). A band member who plays (lid or invaller; aanhang never
// reaches a song route) sets them. Never in scat, share codes, public pages,
// repertoire answers or a copy to another band; in the band's export.

// ErrTag: an empty label, one longer than MaxTagLen, or more than MaxTags.
var ErrTag = errors.New("invalid label")

const (
	MaxTagLen = 30
	MaxTags   = 12
)

// NormTag trims a label and folds its inner spaces; "" when nothing is left
// or it carries a control character.
func NormTag(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	for _, r := range s {
		if unicode.IsControl(r) {
			return ""
		}
	}
	return s
}

func foldTag(s string) string { return strings.ToLower(NormTag(s)) }

func checkTag(s string) (string, error) {
	t := NormTag(s)
	if t == "" || utf8.RuneCountInString(t) > MaxTagLen {
		return "", ErrTag
	}
	return t, nil
}

func sortTags(tags []string) {
	sort.SliceStable(tags, func(i, j int) bool { return foldTag(tags[i]) < foldTag(tags[j]) })
}

// withTags fills Tags on every song of the list (one query for the band).
func (s *Store) withTags(ctx context.Context, ws int64, list []SongInfo) error {
	rows, err := s.DB.QueryContext(ctx, `SELECT t.song_id, t.tag FROM song_tags t JOIN songs s ON s.id = t.song_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL`, ws)
	if err != nil {
		return err
	}
	defer rows.Close()
	by := map[int64][]string{}
	for rows.Next() {
		var id int64
		var tag string
		if err := rows.Scan(&id, &tag); err != nil {
			return err
		}
		by[id] = append(by[id], tag)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range list {
		t := by[list[i].ID]
		if t == nil {
			t = []string{}
		}
		sortTags(t)
		list[i].Tags = t
	}
	return nil
}

// tagsOf: one song's labels, sorted.
func (s *Store) tagsOf(ctx context.Context, id int64) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT tag FROM song_tags WHERE song_id = ?`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	sortTags(out)
	return out, rows.Err()
}

// bandSpelling: the spelling the band already uses for this label, else
// the one typed (so "VLOERVULLER" joins "Vloervuller").
func bandSpelling(ctx context.Context, tx *sql.Tx, ws int64, tag string) (string, error) {
	var have string
	err := tx.QueryRowContext(ctx, `SELECT t.tag FROM song_tags t JOIN songs s ON s.id = t.song_id
		WHERE s.workspace_id = ? AND t.fold = ? ORDER BY t.created_at, t.song_id LIMIT 1`, ws, foldTag(tag)).Scan(&have)
	if errors.Is(err, sql.ErrNoRows) {
		return tag, nil
	}
	return have, err
}

// labelSong: a song of this band that can carry labels (the song, not one
// of its versions; not deleted).
func labelSong(ctx context.Context, tx *sql.Tx, ws, id int64) error {
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL`, id, ws).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func songTags(ctx context.Context, tx *sql.Tx, id int64) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT tag FROM song_tags WHERE song_id = ?`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	sortTags(out)
	return out, rows.Err()
}

// SetSongTags replaces a song's labels and returns them as saved, sorted.
func (s *Store) SetSongTags(ctx context.Context, ws, id int64, tags []string) ([]string, error) {
	clean := []string{}
	seen := map[string]bool{}
	for _, raw := range tags {
		t, err := checkTag(raw)
		if err != nil {
			return nil, err
		}
		if !seen[foldTag(t)] {
			seen[foldTag(t)] = true
			clean = append(clean, t)
		}
	}
	if len(clean) > MaxTags {
		return nil, ErrTag
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := labelSong(ctx, tx, ws, id); err != nil {
		return nil, err
	}
	keep := []any{id}
	marks := []string{}
	for _, t := range clean {
		keep = append(keep, foldTag(t))
		marks = append(marks, "?")
	}
	q := `DELETE FROM song_tags WHERE song_id = ?`
	if len(marks) > 0 {
		q += ` AND fold NOT IN (` + strings.Join(marks, ",") + `)`
	}
	if _, err := tx.ExecContext(ctx, q, keep...); err != nil {
		return nil, err
	}
	for _, t := range clean {
		if err := addTag(ctx, tx, ws, id, t); err != nil {
			return nil, err
		}
	}
	out, err := songTags(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	return out, tx.Commit()
}

func addTag(ctx context.Context, tx *sql.Tx, ws, id int64, t string) error {
	sp, err := bandSpelling(ctx, tx, ws, t)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO song_tags(song_id, fold, tag, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING`, id, foldTag(sp), sp, now())
	return err
}

// ApplySongTag gives one label to the songs in add and takes it off the
// songs in remove (Labels beheren: many songs at once). Every id must be a
// song of this band. A song that would get more than MaxTags is refused.
func (s *Store) ApplySongTag(ctx context.Context, ws int64, tag string, add, remove []int64) error {
	t, err := checkTag(tag)
	if err != nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range append(append([]int64{}, add...), remove...) {
		if err := labelSong(ctx, tx, ws, id); err != nil {
			return err
		}
	}
	for _, id := range remove {
		if _, err := tx.ExecContext(ctx, `DELETE FROM song_tags WHERE song_id = ? AND fold = ?`, id, foldTag(t)); err != nil {
			return err
		}
	}
	for _, id := range add {
		if err := addTag(ctx, tx, ws, id, t); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM song_tags WHERE song_id = ?`, id).Scan(&n); err != nil {
			return err
		}
		if n > MaxTags {
			return ErrTag
		}
	}
	return tx.Commit()
}

// RenameSongTag renames a label on every song of the band, merging into a
// label the song already has; to "" takes it off every song. It returns
// how many songs carried it.
func (s *Store) RenameSongTag(ctx context.Context, ws int64, from, to string) (int, error) {
	f := foldTag(from)
	if f == "" {
		return 0, ErrTag
	}
	nt := ""
	if NormTag(to) != "" {
		var err error
		if nt, err = checkTag(to); err != nil {
			return 0, err
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT t.song_id FROM song_tags t JOIN songs s ON s.id = t.song_id WHERE s.workspace_id = ? AND t.fold = ?`, ws, f)
	if err != nil {
		return 0, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `DELETE FROM song_tags WHERE song_id = ? AND fold = ?`, id, f); err != nil {
			return 0, err
		}
	}
	if nt != "" {
		if foldTag(nt) != f {
			// Into another label the band has: that one keeps its spelling (a merge).
			if nt, err = bandSpelling(ctx, tx, ws, nt); err != nil {
				return 0, err
			}
		}
		for _, id := range ids {
			if _, err := tx.ExecContext(ctx, `INSERT INTO song_tags(song_id, fold, tag, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING`, id, foldTag(nt), nt, now()); err != nil {
				return 0, err
			}
		}
	}
	return len(ids), tx.Commit()
}

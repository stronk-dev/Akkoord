// Package db opens the SQLite database and applies schema migrations.
package db

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"io/fs"
	"path"
	"sort"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
	_ "modernc.org/sqlite" // pure-Go driver, registers "sqlite"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// Open opens (creating if needed) the database at path and migrates it to the
// latest schema. WAL mode is required for Litestream backups.
func Open(ctx context.Context, dbPath string) (*sql.DB, error) {
	dsn := "file:" + dbPath + "?_pragma=journal_mode(WAL)" +
		"&_pragma=foreign_keys(1)" +
		"&_pragma=busy_timeout(5000)" +
		"&_pragma=synchronous(NORMAL)"
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	if err := conn.PingContext(ctx); err != nil {
		conn.Close()
		return nil, fmt.Errorf("open %s: %w", dbPath, err)
	}
	if err := Migrate(ctx, conn); err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

type migration struct {
	version int
	name    string
}

func migrations() ([]migration, error) {
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return nil, err
	}
	var ms []migration
	seen := map[int]string{}
	for _, e := range entries {
		n := e.Name()
		num, _, ok := strings.Cut(n, "_")
		v, err := strconv.Atoi(num)
		if !ok || err != nil || v <= 0 {
			return nil, fmt.Errorf("migration %q: name must be NNNN_description.sql", n)
		}
		if prev, dup := seen[v]; dup {
			return nil, fmt.Errorf("migrations %q and %q share version %d", prev, n, v)
		}
		seen[v] = n
		ms = append(ms, migration{v, n})
	}
	sort.Slice(ms, func(i, j int) bool { return ms[i].version < ms[j].version })
	for i, m := range ms {
		if m.version != i+1 {
			return nil, fmt.Errorf("migration %q: versions must be contiguous from 1", m.name)
		}
	}
	return ms, nil
}

// Migrate applies every migration newer than PRAGMA user_version, each in its
// own transaction together with the version bump.
func Migrate(ctx context.Context, conn *sql.DB) error {
	return migrateTo(ctx, conn, 0)
}

// migrateTo migrates up to version upto (0: the latest).
func migrateTo(ctx context.Context, conn *sql.DB, upto int) error {
	ms, err := migrations()
	if err != nil {
		return err
	}
	if upto > 0 && upto < len(ms) {
		ms = ms[:upto]
	}
	var cur int
	if err := conn.QueryRowContext(ctx, "PRAGMA user_version").Scan(&cur); err != nil {
		return err
	}
	if cur > len(ms) {
		return fmt.Errorf("database schema version %d is newer than this binary (%d)", cur, len(ms))
	}
	for _, m := range ms[cur:] {
		tx, err := conn.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if err := applyMigration(ctx, tx, m); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %s: %w", m.name, err)
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", m.version)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("migration %s: %w", m.name, err)
		}
	}
	return nil
}

// Recovery shipped as version 8 before the played log took that slot.
// On that branch versions 9–12 apply normally, then 13 must install the
// missing played log. Reject partial layouts instead of ignoring DDL errors.
func applyMigration(ctx context.Context, tx *sql.Tx, m migration) error {
	name := m.name
	if name == "0013_recovery.sql" {
		var recovery, complete bool
		var played int
		err := tx.QueryRowContext(ctx, `
 SELECT EXISTS(SELECT 1 FROM pragma_table_info('members') WHERE name='recovery_hash' AND type='BLOB'),
 (SELECT count(*) FROM pragma_table_info('sessions') WHERE name IN
  ('ref','device','seen','draft_hash','draft_until','merge_hash','merge_into','merge_until'))=8
 AND (SELECT count(*) FROM sqlite_schema WHERE type='index' AND name IN ('recovery_lookup','session_ref'))=2,
 (SELECT count(*) FROM sqlite_schema WHERE name IN ('played','played_songs','played_day','played_songs_song'))`).Scan(&recovery, &complete, &played)
		if err != nil {
			return err
		}
		if recovery && complete && played == 0 {
			name = "0008_played.sql"
		} else if recovery || played != 4 {
			return fmt.Errorf("unexpected played/recovery schema at version 12")
		}
	}
	if name == "0018_conversations.sql" {
		if err := repairEditions(ctx, tx); err != nil {
			return err
		}
	}
	body, err := migrationFS.ReadFile(path.Join("migrations", name))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, string(body)); err != nil {
		return err
	}
	if strings.HasSuffix(name, "_accounts.sql") {
		return backfillSlugs(ctx, tx)
	}
	return nil
}

// backfillSlugs gives every band its URL name (/b/{slug}/…), unique, from
// its name, then makes the column unique.
func backfillSlugs(ctx context.Context, tx *sql.Tx) error {
	rows, err := tx.QueryContext(ctx, `SELECT id, name FROM workspaces ORDER BY id`)
	if err != nil {
		return err
	}
	type ws struct {
		id   int64
		name string
	}
	var all []ws
	for rows.Next() {
		var w ws
		if err := rows.Scan(&w.id, &w.name); err != nil {
			rows.Close()
			return err
		}
		all = append(all, w)
	}
	rows.Close()
	taken := map[string]bool{}
	for _, w := range all {
		slug := UniqueSlug(invite.Slug(w.name), func(s string) bool { return taken[s] })
		taken[slug] = true
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET slug = ? WHERE id = ?`, slug, w.id); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `CREATE UNIQUE INDEX workspace_slug ON workspaces(slug)`)
	return err
}

// UniqueSlug returns base, or base-2, base-3… the first that is not taken.
// Reserved words that are app routes are never used as they are.
func UniqueSlug(base string, taken func(string) bool) string {
	if base == "" {
		base = "band"
	}
	for i := 1; ; i++ {
		s := base
		if i > 1 {
			s = fmt.Sprintf("%s-%d", base, i)
		}
		if !taken(s) {
			return s
		}
	}
}

// The editions model shipped as version 17 (0017_recording_editions) before
// recording rounds took that slot. A database on that branch is at version 17
// with recordings.source_id/source_rev, an index and a trigger, and without the
// rounds schema. Undo the editions DDL (published editions stay as ordinary
// band recordings with their own audio), then install the missing rounds so
// 0018 onwards apply normally. Reject partial layouts.
func repairEditions(ctx context.Context, tx *sql.Tx) error {
	var editions, rounds int
	err := tx.QueryRowContext(ctx, `
 SELECT (SELECT count(*) FROM pragma_table_info('recordings') WHERE name IN ('source_id','source_rev')),
 (SELECT count(*) FROM pragma_table_info('recordings') WHERE name = 'visibility')`).Scan(&editions, &rounds)
	if err != nil {
		return err
	}
	switch {
	case editions == 0 && rounds == 1:
		return nil // the normal path
	case editions != 2 || rounds != 0:
		return fmt.Errorf("unexpected recordings schema at version 17")
	}
	for _, q := range []string{
		`DROP TRIGGER IF EXISTS no_raw_publication`,
		`DROP INDEX IF EXISTS recording_edition`,
		`ALTER TABLE recordings DROP COLUMN source_id`,
		`ALTER TABLE recordings DROP COLUMN source_rev`,
	} {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("undo editions: %w", err)
		}
	}
	body, err := migrationFS.ReadFile(path.Join("migrations", "0017_recording_rounds.sql"))
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, string(body))
	return err
}

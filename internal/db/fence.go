package db

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
)

// The move fence (DESIGN §9f, "Moving a band"). While a band is moving to
// another server its source copy is read-only: the routes answer 403
// (server.go), and no write of any kind may reach the band's rows, also not
// from a background worker that has no route (the proposal worker,
// reminders, publish batches, storage moves, mclean, departure timers, the
// band-pause check). The guard is here, under every writer: one trigger per
// table and statement over the band side of the ownership manifest
// (scopes.go), so a worker forgotten in the code cannot write. A new row
// fails with FenceError; an UPDATE or DELETE skips the fenced band's rows
// (RAISE IGNORE), so a sweep over all bands keeps working for the others
// instead of failing as a whole while one band moves. A table a migration
// adds is fenced as soon as TestTableScopes makes it name its scope.
//
// What reading a band writes stays possible (the person's own read marks),
// listed in fenceFree and fenceFreeColumns. The move code itself first moves
// band_moves out of a fenced state and then changes the band in the same
// transaction (store/moves.go).

// FenceError is the message every fence trigger raises.
const FenceError = "akkoord: band fenced for a move"

// fencedMove: a band_moves row m that fences its band.
const fencedMove = `m.role = 'source' AND m.state IN ('fenced', 'released')`

// Read marks: rows a person's reading writes. They change nothing of the
// band and nothing that travels.
var fenceFree = map[string]bool{
	"song_views": true, "own_sounds": true, "own_sound_words": true, "song_readings": true, "recording_seen": true, "setlist_seen": true, "recording_review_seen": true,
	"quiet_told": true, "begin_hidden": true, "judge_progress": true,
}

// Columns a read stamps on a fenced table (UPDATE of only these passes).
var fenceFreeColumns = map[string][]string{
	"members": {"opened_at", "catchup_seen", "planner_seen_at", "drift_noticed_at"},
	"notices": {"read_at", "path"}, // path: where the notice lands, stored at its first read (noticepath.go)
}

// fenceTargets lists every fenced table with the SQL that names its band
// for a row alias (NEW or OLD): direct tables by workspace_id, a band child
// through its required parent.
func fenceTargets() map[string]func(row string) string {
	out := map[string]func(string) string{}
	direct := func(col string) func(string) string {
		return func(row string) string {
			return fmt.Sprintf(`EXISTS (SELECT 1 FROM band_moves m WHERE m.workspace_id = %s.%s AND %s)`, row, col, fencedMove)
		}
	}
	for _, t := range strings.Fields(bandTables + " " + ownedTables + " jobs") {
		if !fenceFree[t] {
			out[t] = direct("workspace_id")
		}
	}
	out["workspaces"] = direct("id")
	for t, k := range bandChildren {
		if fenceFree[t] {
			continue
		}
		out[t] = func(row string) string {
			return fmt.Sprintf(`EXISTS (SELECT 1 FROM %s p JOIN band_moves m ON m.workspace_id = p.workspace_id WHERE p.%s = %s.%s AND %s)`,
				k.parent, k.target, row, k.column, fencedMove)
		}
	}
	return out
}

// FencedTables is every table the fence guards (for tests).
func FencedTables() []string {
	var out []string
	for t := range fenceTargets() {
		out = append(out, t)
	}
	sort.Strings(out)
	return out
}

type querier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// fenceTriggers is the wanted trigger set: name → CREATE statement.
func fenceTriggers(ctx context.Context, q querier) (map[string]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT name FROM sqlite_schema WHERE type = 'table'`)
	if err != nil {
		return nil, err
	}
	have := map[string]bool{}
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			rows.Close()
			return nil, err
		}
		have[n] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if !have["band_moves"] {
		return map[string]string{}, nil
	}
	want := map[string]string{}
	raise := `SELECT RAISE(ABORT, '` + FenceError + `');`
	skip := `SELECT RAISE(IGNORE);`
	for t, band := range fenceTargets() {
		if !have[t] {
			continue
		}
		update := ""
		if free := fenceFreeColumns[t]; len(free) > 0 {
			cols, err := columns(ctx, q, t)
			if err != nil {
				return nil, err
			}
			var fenced []string
			for _, c := range cols {
				if !contains(free, c) {
					fenced = append(fenced, `"`+c+`"`)
				}
			}
			update = " OF " + strings.Join(fenced, ", ")
		}
		want["move_fence_"+t+"_i"] = fmt.Sprintf("CREATE TRIGGER move_fence_%s_i BEFORE INSERT ON %s WHEN %s BEGIN %s END", t, t, band("NEW"), raise)
		want["move_fence_"+t+"_u"] = fmt.Sprintf("CREATE TRIGGER move_fence_%s_u BEFORE UPDATE%s ON %s WHEN %s OR %s BEGIN %s END", t, update, t, band("OLD"), band("NEW"), skip)
		want["move_fence_"+t+"_d"] = fmt.Sprintf("CREATE TRIGGER move_fence_%s_d BEFORE DELETE ON %s WHEN %s BEGIN %s END", t, t, band("OLD"), skip)
	}
	return want, nil
}

func columns(ctx context.Context, q querier, table string) ([]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT name FROM pragma_table_info(?) ORDER BY cid`, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var c string
		if err := rows.Scan(&c); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func existingFence(ctx context.Context, q querier) (map[string]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND name GLOB 'move_fence_*'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var n, s string
		if err := rows.Scan(&n, &s); err != nil {
			return nil, err
		}
		out[n] = s
	}
	return out, rows.Err()
}

// installFence brings the fence triggers in line with the schema: after
// every migration run and at every start, cheap when nothing changed.
func installFence(ctx context.Context, conn *sql.DB) error {
	want, err := fenceTriggers(ctx, conn)
	if err != nil {
		return err
	}
	have, err := existingFence(ctx, conn)
	if err != nil {
		return err
	}
	if sameSet(want, have) {
		return nil
	}
	c, err := conn.Conn(ctx)
	if err != nil {
		return err
	}
	defer c.Close()
	if _, err := c.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return err
	}
	done := false
	defer func() {
		if !done {
			c.ExecContext(context.Background(), "ROLLBACK")
		}
	}()
	// Read again under the write lock: another process may have done it.
	if want, err = fenceTriggers(ctx, c); err != nil {
		return err
	}
	if have, err = existingFence(ctx, c); err != nil {
		return err
	}
	for n, s := range have {
		if want[n] != s {
			if _, err := c.ExecContext(ctx, `DROP TRIGGER "`+n+`"`); err != nil {
				return err
			}
		}
	}
	for n, s := range want {
		if have[n] != s {
			if _, err := c.ExecContext(ctx, s); err != nil {
				return fmt.Errorf("fence %s: %w", n, err)
			}
		}
	}
	if _, err := c.ExecContext(ctx, "COMMIT"); err != nil {
		return err
	}
	done = true
	return nil
}

// dropFence removes the fence before migrations run: a migration that
// rebuilds a table must not trip over a trigger naming it. installFence
// puts it back when they are done.
func dropFence(ctx context.Context, c *sql.Conn) error {
	have, err := existingFence(ctx, c)
	if err != nil || len(have) == 0 {
		return err
	}
	if _, err := c.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return err
	}
	for n := range have {
		if _, err := c.ExecContext(ctx, `DROP TRIGGER IF EXISTS "`+n+`"`); err != nil {
			c.ExecContext(context.Background(), "ROLLBACK")
			return err
		}
	}
	_, err = c.ExecContext(ctx, "COMMIT")
	return err
}

func sameSet(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

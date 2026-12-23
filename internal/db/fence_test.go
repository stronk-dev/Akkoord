package db

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
)

// The move fence covers the whole band side of the scope partition: every
// band table, owned table and band child is fenced or is a read mark, and
// each fenced table carries its three triggers.
func TestMoveFenceCoversPartition(t *testing.T) {
	ctx := context.Background()
	conn, err := Open(ctx, filepath.Join(t.TempDir(), "fence.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fenced := map[string]bool{}
	for _, table := range FencedTables() {
		fenced[table] = true
	}
	partition := strings.Fields(bandTables + " " + ownedTables + " jobs workspaces")
	for c := range bandChildren {
		partition = append(partition, c)
	}
	for _, table := range partition {
		if !fenced[table] && !fenceFree[table] {
			t.Errorf("%s is band-scoped but neither fenced nor a read mark", table)
		}
		if fenced[table] && fenceFree[table] {
			t.Errorf("%s is both fenced and free", table)
		}
		var exists bool
		conn.QueryRow(`SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?)`, table).Scan(&exists)
		if !exists || !fenced[table] {
			continue
		}
		var n int
		if err := conn.QueryRow(`SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND tbl_name=? AND name IN (?,?,?)`,
			table, "move_fence_"+table+"_i", "move_fence_"+table+"_u", "move_fence_"+table+"_d").Scan(&n); err != nil || n != 3 {
			t.Errorf("%s: %d fence triggers (%v)", table, n, err)
		}
	}
	// Opening again changes nothing (no churn at every start).
	var before int
	conn.QueryRow(`PRAGMA schema_version`).Scan(&before)
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var after int
	conn.QueryRow(`PRAGMA schema_version`).Scan(&after)
	if before != after {
		t.Fatalf("reopening rewrote the fence (%d → %d)", before, after)
	}
}

// A fenced band refuses every write; the band beside it, a read mark and a
// read stamp still pass; leaving the fence state lets the band write again.
func TestMoveFenceRefuses(t *testing.T) {
	ctx := context.Background()
	conn, err := Open(ctx, filepath.Join(t.TempDir(), "fence.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	exec := func(q string, args ...any) error { _, err := conn.Exec(q, args...); return err }
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	refused := func(what string, err error) {
		t.Helper()
		if err == nil || !strings.Contains(err.Error(), FenceError) {
			t.Fatalf("%s on a fenced band: %v", what, err)
		}
	}
	must(exec(`INSERT INTO workspaces(id, name, slug) VALUES (1, 'Moving', 'moving'), (2, 'Staying', 'staying')`))
	must(exec(`INSERT INTO members(id, workspace_id, display_name, tier) VALUES (1, 1, 'A', 'lid'), (2, 2, 'B', 'lid')`))
	must(exec(`INSERT INTO songs(id, workspace_id, title) VALUES (1, 1, 'Licht'), (2, 2, 'Warm')`))
	must(exec(`INSERT INTO band_moves(move, role, workspace_id, state, peer_origin) VALUES (?, 'source', 1, 'fenced', 'https://nieuw.example')`, strings.Repeat("a", 32)))

	count := func(q string, args ...any) int {
		t.Helper()
		var n int
		must(conn.QueryRow(q, args...).Scan(&n))
		return n
	}
	refused("insert song", exec(`INSERT INTO songs(workspace_id, title) VALUES (1, 'Nieuw')`))
	refused("child row", exec(`INSERT INTO revisions(song_id, body, created_at) VALUES (1, 'x', 1)`))
	refused("job", exec(`INSERT INTO jobs(workspace_id, kind, state, created_at) VALUES (1, 'storage', 'queued', 1)`))
	// Updates and deletes skip the fenced band's rows; the band beside it
	// changes in the same statement (a sweep over all bands goes on).
	must(exec(`UPDATE songs SET title = title || '!'`))
	must(exec(`DELETE FROM songs WHERE title = 'nothing'`))
	if count(`SELECT count(*) FROM songs WHERE title = 'Licht'`) != 1 || count(`SELECT count(*) FROM songs WHERE title = 'Warm!'`) != 1 {
		t.Fatal("a sweep changed the fenced band, or skipped the other one")
	}
	must(exec(`DELETE FROM songs WHERE id = 1`))
	must(exec(`UPDATE members SET tier = 'aanhang' WHERE id = 1`))
	must(exec(`UPDATE workspaces SET name = 'Y' WHERE id = 1`))
	must(exec(`DELETE FROM workspaces WHERE id = 1`))
	if count(`SELECT count(*) FROM songs WHERE id = 1`) != 1 || count(`SELECT count(*) FROM members WHERE id = 1 AND tier = 'lid'`) != 1 ||
		count(`SELECT count(*) FROM workspaces WHERE id = 1 AND name = 'Moving'`) != 1 {
		t.Fatal("a write reached the fenced band")
	}

	must(exec(`INSERT INTO songs(workspace_id, title) VALUES (2, 'Ander')`))
	must(exec(`UPDATE members SET opened_at = 5 WHERE id = 1`))
	must(exec(`INSERT INTO song_views(song_id, member_id, updated_at) VALUES (1, 1, 1)`))

	must(exec(`UPDATE band_moves SET state = 'released'`))
	refused("released", exec(`INSERT INTO songs(workspace_id, title) VALUES (1, 'Nieuw')`))
	must(exec(`UPDATE band_moves SET state = 'active'`))
	must(exec(`UPDATE songs SET title = 'Weer' WHERE id = 1`))
	// The target's copy is read-only through its routes, not by the fence.
	must(exec(`UPDATE band_moves SET role = 'target', state = 'received'`))
	must(exec(`UPDATE songs SET title = 'Doel' WHERE id = 1`))
}

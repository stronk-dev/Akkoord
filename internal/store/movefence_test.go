package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
)

// bandRows dumps every row of band ws in every fenced table (the scope
// partition, db.FencedTables) that carries a workspace_id: what a move
// carries, compared before and after. Mixed global tables (release drafts,
// conversations) are outside the bundle and the fence.
func bandRows(t *testing.T, conn *sql.DB, ws int64) string {
	t.Helper()
	rows, err := conn.Query(`SELECT m.name FROM sqlite_schema m JOIN pragma_table_info(m.name) c
		WHERE m.type = 'table' AND c.name = 'workspace_id' ORDER BY m.name`)
	if err != nil {
		t.Fatal(err)
	}
	var tables []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		tables = append(tables, n)
	}
	rows.Close()
	fenced := map[string]bool{}
	for _, tb := range db.FencedTables() {
		fenced[tb] = true
	}
	var b strings.Builder
	for _, tb := range tables {
		if !fenced[tb] {
			continue
		}
		r, err := conn.Query(`SELECT * FROM "`+tb+`" WHERE workspace_id = ? ORDER BY rowid`, ws)
		if err != nil {
			r, err = conn.Query(`SELECT * FROM "`+tb+`" WHERE workspace_id = ?`, ws)
			if err != nil {
				t.Fatal(tb, err)
			}
		}
		cols, _ := r.Columns()
		for r.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			r.Scan(ptrs...)
			fmt.Fprintf(&b, "%s %v\n", tb, vals)
		}
		r.Close()
	}
	var ws1 string
	conn.QueryRow(`SELECT status || '/' || coalesce(status_reason, '') FROM workspaces WHERE id = ?`, ws).Scan(&ws1)
	return b.String() + ws1
}

// No worker writes to a fenced band (V10): the background sweeps and the
// job queue run as they do on a live server, a year later on the clock;
// the fenced band stays exactly as it was and the other band's due work
// is done.
func TestWorkersLeaveFencedBand(t *testing.T) {
	ctx := context.Background()
	s, r, _ := jobFixture(t)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.DB.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(q, err)
		}
	}
	old := time.Now().Add(-90 * 24 * time.Hour)
	for ws := int64(1); ws <= 2; ws++ {
		exec(`INSERT INTO members(workspace_id, display_name) VALUES (?, 'Lid')`, ws)
		exec(`INSERT INTO members(workspace_id, display_name, tier, invaller_until) VALUES (?, 'Invaller', 'invaller', '2026-01-01')`, ws)
		exec(`INSERT INTO release_drafts(workspace_id, source_kind, source_id, fields, updated_at) VALUES (?, 'file', 1, '{}', ?)`, ws, old.UnixMilli())
		exec(`INSERT INTO band_questions(workspace_id, name, contact, body, created_at) VALUES (?, 'Vrager', 'x', 'vraag', 1)`, ws)
		mustJob(t, s, JobSpec{Workspace: ws, Recording: ws*2 - 1, Kind: "proxy"})
	}
	if _, err := s.FenceForMove(ctx, 1, strings.Repeat("ab", 16), "https://nieuw.example", false); err != nil {
		t.Fatal(err)
	}
	before := bandRows(t, s.DB, 1)

	late := &Store{DB: s.DB, Now: func() time.Time { return time.Now().Add(365 * 24 * time.Hour) }}
	r.Store = late
	for range 4 {
		j, err := r.Claim(ctx)
		if errors.Is(err, sql.ErrNoRows) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if j.Workspace == 1 {
			t.Fatal("a fenced band's job was claimed")
		}
	}
	if _, err := late.ExpireInvallers(ctx); err != nil {
		t.Fatal("invaller sweep:", err)
	}
	if err := late.ExpireReleaseDrafts(ctx); err != nil {
		t.Fatal("drafts sweep:", err)
	}
	if _, err := late.SweepOwnNotes(ctx); err != nil {
		t.Fatal("own notes:", err)
	}
	if _, err := late.ExpirePlans(ctx); err != nil {
		t.Fatal("plans:", err)
	}
	if _, err := late.DueClosures(ctx); err != nil {
		t.Fatal("closures:", err)
	}
	late.PurgeBandQuestions(ctx)
	late.PurgePublicNotices(ctx)
	late.PurgeWalkIns(ctx)
	if err := late.PurgeLiveChat(ctx); err != nil {
		t.Fatal("live chat:", err)
	}
	if _, err := late.PurgeEveningRequests(ctx); err != nil {
		t.Fatal("evening requests:", err)
	}
	if _, _, err := late.SweepPleinOrphans(ctx); err != nil {
		t.Fatal("plein:", err)
	}

	if after := bandRows(t, s.DB, 1); after != before {
		t.Fatalf("a worker wrote to the fenced band:\n%s\n---\n%s", before, after)
	}
	var tier string
	var drafts, claimed, asks int
	s.DB.QueryRow(`SELECT count(*) FROM band_questions WHERE workspace_id = 2`).Scan(&asks)
	s.DB.QueryRow(`SELECT tier FROM members WHERE workspace_id = 2 AND display_name = 'Invaller'`).Scan(&tier)
	s.DB.QueryRow(`SELECT count(*) FROM release_drafts WHERE workspace_id = 2`).Scan(&drafts)
	s.DB.QueryRow(`SELECT count(*) FROM jobs WHERE workspace_id = 2 AND state != 'queued'`).Scan(&claimed)
	if tier == "invaller" || drafts != 0 || claimed == 0 || asks != 0 {
		t.Fatalf("the other band's work was not done: tier %s, drafts %d, claimed %d, questions %d", tier, drafts, claimed, asks)
	}
}

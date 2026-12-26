package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

func cellStore(t *testing.T) *Store {
	t.Helper()
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "cells.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return &Store{DB: conn}
}

func TestCellOf(t *testing.T) {
	ctx := context.Background()
	s := cellStore(t)
	for _, name := range []string{"Brass", "Bass"} {
		id, err := s.CreateWorkspace(ctx, name)
		if err != nil {
			t.Fatal(err)
		}
		if got, err := s.CellOf(ctx, id); err != nil || got != "local" {
			t.Fatalf("home of %s is %q: %v", name, got, err)
		}
		if _, err := s.DB.Exec(`INSERT INTO band_cells VALUES(?,'local')`, id); err == nil {
			t.Fatal("band has two routes")
		}
		if _, err := s.DB.Exec(`UPDATE band_cells SET cell_id='away' WHERE workspace_id=?`, id); err == nil {
			t.Fatal("band was routed off this node")
		}
	}
	if _, err := s.DB.Exec(`DELETE FROM workspaces WHERE name='Brass'`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CellOf(ctx, 1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted band resolved: %v", err)
	}
	if _, err := s.CellOf(ctx, 99); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown band resolved: %v", err)
	}
	if _, err := s.DB.Exec(`INSERT INTO cells(id) VALUES('remote')`); err == nil {
		t.Fatal("second node unexpectedly supported")
	}
}

func TestCellRoutingRequiresHomeAndMembership(t *testing.T) {
	ctx := context.Background()
	s := cellStore(t)
	if _, err := s.DB.Exec(`INSERT INTO accounts DEFAULT VALUES`); err != nil {
		t.Fatal(err)
	}
	m, err := s.CreateBand(ctx, 1, "Brass", "Player", true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateWorkspace(ctx, "Bass"); err != nil {
		t.Fatal(err)
	}
	token, h := NewToken()
	if _, err := s.DB.Exec(`INSERT INTO sessions(account_id,token_hash) VALUES(1,?)`, h); err != nil {
		t.Fatal(err)
	}
	if got, _, err := s.SessionMemberBand(ctx, token, "", m.Workspace.Slug); err != nil || got.ID != m.ID {
		t.Fatalf("home band: %+v %v", got, err)
	}
	if _, _, err := s.SessionMemberBand(ctx, token, "", "bass"); !errors.Is(err, ErrNoBand) {
		t.Fatalf("a mapping cannot grant membership: %v", err)
	}
	if _, err := s.DB.Exec(`DELETE FROM band_cells WHERE workspace_id=?`, m.Workspace.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.SessionMemberBand(ctx, token, "", m.Workspace.Slug); !errors.Is(err, ErrNoBand) {
		t.Fatalf("band without a route: %v", err)
	}
}

// Prove that the public planner and account APIs use the provider. The
// pretend cell's member, bookings and notices do not exist on this node.
type otherCell struct {
	cellBoundary
	seen bool
}

func (c *otherCell) busyDays(ctx context.Context, ws int64, from, to string) ([]busyDay, error) {
	return []busyDay{{Member: 5, Busy: Busy{Band: 2, Name: "Jazz", State: "bevestigd"}, Day: from, Part: "avond", Since: 1234, Answer: "niet"}}, nil
}

func (c *otherCell) accountMembers(ctx context.Context, acct int64) ([]Member, error) {
	return []Member{{ID: 5, Account: acct, Workspace: Workspace{ID: 1, Name: "Brass", Slug: "brass"}}}, nil
}

func (c *otherCell) Notices(ctx context.Context, m Member) ([]Notice, error) {
	if m.Account != 3 || m.ID != 5 {
		return nil, ErrNotFound
	}
	return []Notice{{ID: 7, Kind: "mention"}}, nil
}

func (c *otherCell) seenAccountNotices(ctx context.Context, acct int64, ids []int64) error {
	c.seen = acct == 3 && len(ids) == 1 && ids[0] == 7
	return nil
}

func TestCellBoundary(t *testing.T) {
	ctx := context.Background()
	s := cellStore(t)
	c := &otherCell{cellBoundary: localCells{s}}
	s.cross = c
	const day = "2026-12-16"
	answers, err := s.withAuto(ctx, 1, 5, day, day, nil, 1235)
	if err != nil || len(answers) != 1 || !answers[0].Auto || answers[0].Answer != "niet" || len(answers[0].Busy) != 1 || answers[0].Busy[0].Name != "Jazz" {
		t.Fatalf("planner: %+v %v", answers, err)
	}
	hand := []Availability{{Member: 5, Day: day, Part: "avond", Answer: "ja", setMS: 1234}}
	answers, err = s.withAuto(ctx, 1, 5, day, day, hand, 1235)
	if err != nil || len(answers) != 1 || !answers[0].Override || answers[0].Answer != "ja" {
		t.Fatalf("manual answer: %+v %v", answers, err)
	}
	ns, err := s.AccountNotices(ctx, 3)
	if err != nil || len(ns) != 1 || ns[0].ID != 7 || ns[0].HomeSlug != "brass" {
		t.Fatalf("bell: %+v %v", ns, err)
	}
	if err := s.SeenAccountNotices(ctx, 3, []int64{7}); err != nil || !c.seen {
		t.Fatalf("did not mark the notice read: %v", err)
	}
}

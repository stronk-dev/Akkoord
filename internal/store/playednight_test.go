package store

import (
	"context"
	"testing"
	"time"
)

// A background recording job can hold the SQLite writer while a bandmate
// first opens Gespeeld. A deferred read transaction cannot upgrade then.
func TestReconcileDuringRecordingWrite(t *testing.T) {
	s, _, _ := jobFixture(t)
	ctx := context.Background()
	for _, stmt := range []string{
		"INSERT INTO songs(id, workspace_id, title) VALUES(1,1,'Intro')",
		"INSERT INTO events(id,workspace_id,day,part,kind) VALUES(1,1,'2026-01-02','avond','repetitie')",
	} {
		if _, err := s.DB.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	other, err := s.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer other.Rollback()
	if _, err = other.Exec("UPDATE recordings SET name='Repetitie' WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		time.Sleep(100 * time.Millisecond)
		done <- other.Commit()
	}()
	ev := nightEvent{ID: 1, Day: "2026-01-02", Part: "avond", Kind: "repetitie"}
	_, err = s.reconcile(ctx, 1, ev, []PlayedItem{{Song: 1}})
	if e := <-done; e != nil {
		t.Fatal(e)
	}
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.playedRow(ctx, 1, 1)
	if err != nil || len(p.Items) != 1 || p.Items[0].Title != "Intro" {
		t.Fatalf("played entry: %+v, %v", p, err)
	}
}

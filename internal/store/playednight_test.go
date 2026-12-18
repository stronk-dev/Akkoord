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

func TestPlayedNightRepeats(t *testing.T) {
	capo := 2
	plan := []nightArrangement{{Song: 1, Version: 7, Capo: &capo}, {Song: 2, Transpose: -1}, {Song: 1, Version: 8, Transpose: 3}}
	items := []PlayedItem{{Song: 1, Take: 5}, {Title: "Tussendoor"}, {Song: 2}, {Song: 1, Take: 6}}
	applyNightPlan(items, plan)
	if items[0].Version != 7 || items[0].Capo == nil || *items[0].Capo != 2 || items[0].Take != 5 ||
		items[2].Transpose != -1 || items[3].Take != 6 || items[3].Version != 8 || items[3].Transpose != 3 || items[3].Capo != nil {
		t.Fatalf("arrangements by occurrence: %+v", items)
	}
	missing := []PlayedItem{{Song: 1}, {Song: 2}, {Song: 2}}
	applyNightPlan(missing, plan)
	if missing[0] != (PlayedItem{Song: 1}) || missing[1].Transpose != -1 || missing[2].Transpose != -1 {
		t.Fatalf("ambiguous repeat guessed: %+v", missing)
	}
}

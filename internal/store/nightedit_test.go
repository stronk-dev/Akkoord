package store

import (
	"context"
	"errors"
	"testing"
)

// A loose recording on a day with two afspraken: Bij een afspraak zetten,
// Loshalen, each a revision on its base, and content arriving after
// Loshalen stays with the night someone took loose.
func TestMergeAndUnmergeNight(t *testing.T) {
	ctx := context.Background()
	s, noor, bram := nightFixture(t)
	ws := noor.Workspace.ID
	ev, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-17", Part: "avond", Kind: "repetitie", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-17", Part: "middag", Kind: "studio", State: "bevestigd"}); err != nil {
		t.Fatal(err)
	}
	other, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-18", Part: "avond", Kind: "repetitie", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	rec, err := s.CreateRecording(ctx, bram, Recording{Name: "Telefoon", Day: "2026-12-17", Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	nightExec(t, s, `UPDATE recordings SET state='published', visibility='band' WHERE id=?`, rec.ID)
	id := nightIDOf(t, s, "recordings", rec.ID)
	n, err := s.NightByID(ctx, ws, id)
	if err != nil || n.MergedInto != 0 {
		t.Fatalf("loose night %+v (%v)", n, err)
	}
	if _, err := s.MergeNight(ctx, noor, id, n.Rev, other.ID, seeAll); !errors.Is(err, ErrConflict) {
		t.Errorf("merge into another day's afspraak: %v", err)
	}
	fan := Member{ID: nightExec(t, s, `INSERT INTO members(workspace_id, display_name, tier) VALUES (?,'Fan','aanhang')`, ws), Tier: "aanhang", Workspace: Workspace{ID: ws}}
	if _, err := s.MergeNight(ctx, fan, id, n.Rev, ev.ID, seeAll); !errors.Is(err, ErrNotFound) {
		t.Errorf("aanhang merged: %v", err)
	}
	merged, err := s.MergeNight(ctx, noor, id, n.Rev, ev.ID, seeAll)
	if err != nil {
		t.Fatal(err)
	}
	home, _ := s.NightOf(ctx, ws, ev.ID, noor.ID)
	if merged.MergedInto != home || merged.Rev != n.Rev+1 || merged.Home() != home {
		t.Fatalf("merged %+v, home %d", merged, home)
	}
	if cur, err := s.MergeNight(ctx, noor, id, n.Rev, ev.ID, seeAll); !errors.Is(err, ErrStale) || cur.Rev != merged.Rev {
		t.Errorf("stale merge: %+v %v", cur, err)
	}
	if c := nightCount(t, s, `SELECT count(*) FROM night_revisions WHERE night_id=? AND rev=? AND merged_into=? AND by_member=?`, id, merged.Rev, home, noor.ID); c != 1 {
		t.Error("merge left no revision")
	}
	loose, err := s.UnmergeNight(ctx, bram, id, merged.Rev, seeAll)
	if err != nil {
		t.Fatal(err)
	}
	if loose.MergedInto != 0 || loose.Rev != merged.Rev+1 {
		t.Fatalf("after Loshalen %+v", loose)
	}
	if _, err := s.UnmergeNight(ctx, bram, id, loose.Rev, seeAll); !errors.Is(err, ErrConflict) {
		t.Errorf("Loshalen twice: %v", err)
	}
	// The next file of that evening joins the night taken loose, even once
	// the day has one afspraak only.
	nightExec(t, s, `DELETE FROM events WHERE workspace_id=? AND day='2026-12-17' AND part='middag'`, ws)
	again, err := s.CreateRecording(ctx, bram, Recording{Name: "Tweede", Day: "2026-12-17", Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := nightIDOf(t, s, "recordings", again.ID); got != id {
		t.Errorf("content after Loshalen went to night %d, want %d", got, id)
	}
}

// Afspraak van maken by night id: one night row takes the new afspraak, as a
// revision; a stale base is refused; the legacy columns go along.
func TestMakeAfspraakByNight(t *testing.T) {
	ctx := context.Background()
	s, noor, bram := nightFixture(t)
	ws := noor.Workspace.ID
	rec, err := s.CreateRecording(ctx, bram, Recording{Name: "Jam", Day: "2026-12-05", Part: "avond", Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	nightExec(t, s, `UPDATE recordings SET state='published', visibility='band' WHERE id=?`, rec.ID)
	photo := publicPhoto(t, s, bram, "2026-12-05", "avond", 0)
	id := nightIDOf(t, s, "recordings", rec.ID)
	n, _ := s.NightByID(ctx, ws, id)
	if _, _, err := s.MakeAfspraak(ctx, noor, id, n.Rev+5, Event{Day: n.Day, Part: "avond", Kind: "repetitie"}, seeAll); !errors.Is(err, ErrStale) {
		t.Errorf("stale base: %v", err)
	}
	next, row, err := s.MakeAfspraak(ctx, noor, id, n.Rev, Event{Day: n.Day, Part: "avond", Kind: "repetitie"}, seeAll)
	if err != nil {
		t.Fatal(err)
	}
	if row.ID != id || row.Event != next.Event || row.Rev != n.Rev+1 {
		t.Fatalf("night after Afspraak van maken %+v, %+v", row, next)
	}
	if got := nightIDOf(t, s, "recordings", rec.ID); got != id {
		t.Errorf("recording moved to night %d", got)
	}
	if c := nightCount(t, s, `SELECT count(*) FROM recordings WHERE id=? AND event_id=?`, rec.ID, next.Event); c != 1 {
		t.Error("legacy event of the recording not written")
	}
	if c := nightCount(t, s, `SELECT count(*) FROM media WHERE id=? AND event_id=? AND night_id=?`, photo, next.Event, id); c != 1 {
		t.Error("photo did not go along")
	}
	if c := nightCount(t, s, `SELECT count(*) FROM night_revisions WHERE night_id=? AND rev=? AND event_id=?`, id, row.Rev, next.Event); c != 1 {
		t.Error("no revision for Afspraak van maken")
	}
	if _, _, err := s.MakeAfspraak(ctx, noor, id, row.Rev, Event{Day: n.Day, Part: "avond", Kind: "repetitie"}, seeAll); !errors.Is(err, ErrConflict) {
		t.Errorf("second Afspraak van maken: %v", err)
	}
}

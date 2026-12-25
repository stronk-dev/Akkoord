package store

import (
	"context"
	"encoding/json"
	"testing"
)

// One set per gig (M18): the second appointment that links a set gets a copy
// without this evening's reserve changes; the first keeps the set, and an
// appointment that already holds the set keeps it on every later save.
func TestLinkingAHeldSetMakesACopy(t *testing.T) {
	s, noor, _ := nightFixture(t)
	ctx := context.Background()
	set, err := s.CreateSetlist(ctx, noor.Workspace.ID, "Zomerset", []byte(`{"items":[{"song":1,"transpose":2}],"reserve":{"add":[9]}}`))
	if err != nil {
		t.Fatal(err)
	}
	first, err := s.CreateEvent(ctx, noor, Event{Day: "2090-06-05", Part: "avond", Kind: "optreden", Setlist: set.ID})
	if err != nil {
		t.Fatal(err)
	}
	if first.Setlist != set.ID || first.SetCopied != 0 {
		t.Fatalf("the first gig holds the set itself: %+v", first)
	}
	first, err = s.UpdateEvent(ctx, noor, first.Rev, Event{ID: first.ID, Day: first.Day, Part: "avond", Kind: "optreden", Place: "De Kelder", Setlist: set.ID})
	if err != nil || first.Setlist != set.ID || first.SetCopied != 0 {
		t.Fatalf("saving a gig with its own set copies nothing: %+v %v", first, err)
	}
	second, err := s.CreateEvent(ctx, noor, Event{Day: "2090-07-12", Part: "avond", Kind: "optreden"})
	if err != nil {
		t.Fatal(err)
	}
	second, err = s.UpdateEvent(ctx, noor, second.Rev, Event{ID: second.ID, Day: second.Day, Part: "avond", Kind: "optreden", Setlist: set.ID})
	if err != nil {
		t.Fatal(err)
	}
	if second.Setlist == set.ID || second.Setlist == 0 || second.SetCopied != set.ID {
		t.Fatalf("the second gig gets a copy: %+v", second)
	}
	cp, err := s.Setlist(ctx, noor.Workspace.ID, second.Setlist)
	if err != nil {
		t.Fatal(err)
	}
	var body map[string]json.RawMessage
	json.Unmarshal(cp.Body, &body)
	if cp.Name != "Zomerset" || string(body["items"]) != `[{"song":1,"transpose":2}]` || body["reserve"] != nil {
		t.Fatalf("copy keeps the order and keys, drops the evening's reserve: %s %s", cp.Name, cp.Body)
	}
	// A stale save makes no copy.
	third, _ := s.CreateEvent(ctx, noor, Event{Day: "2090-08-01", Part: "avond", Kind: "optreden"})
	before := nightCount(t, s, `SELECT count(*) FROM setlists`)
	if _, err := s.UpdateEvent(ctx, noor, third.Rev+5, Event{ID: third.ID, Day: third.Day, Part: "avond", Kind: "optreden", Setlist: set.ID}); err != ErrStale {
		t.Fatalf("stale: %v", err)
	}
	if n := nightCount(t, s, `SELECT count(*) FROM setlists`); n != before {
		t.Fatalf("a stale save left a copy: %d sets, was %d", n, before)
	}
	// A weekly series links the set to its first date only.
	ser, err := s.CreateWeekly(ctx, noor, Event{Day: "2090-09-01", Part: "avond", Kind: "repetitie", Setlist: set.ID}, []string{"2090-09-01", "2090-09-08", "2090-09-15"})
	if err != nil {
		t.Fatal(err)
	}
	if ser.Setlist == 0 || ser.Setlist == set.ID {
		t.Fatalf("the series' first date gets its own copy: %+v", ser)
	}
	if n := nightCount(t, s, `SELECT count(*) FROM events WHERE day IN ('2090-09-08','2090-09-15') AND setlist_id IS NOT NULL`); n != 0 {
		t.Fatalf("later dates of the series hold no set: %d", n)
	}
}

// Kopie als nieuwe set (M19): the order, breaks, medleys and targets, a new
// name; the evening's reserve changes are not copied.
func TestCopySetlist(t *testing.T) {
	s, noor, _ := nightFixture(t)
	ctx := context.Background()
	set, _ := s.CreateSetlist(ctx, noor.Workspace.ID, "Zomerset", []byte(`{"items":[{"song":1},{"break":true},{"song":2,"join":true}],"targets":[50],"reserve":{"skip":[4]}}`))
	cp, err := s.CopySetlist(ctx, noor.Workspace.ID, set.ID, "Zomerset (kopie)")
	if err != nil {
		t.Fatal(err)
	}
	var body map[string]json.RawMessage
	json.Unmarshal(cp.Body, &body)
	if cp.ID == set.ID || cp.Name != "Zomerset (kopie)" || cp.Rev != 1 || body["reserve"] != nil || string(body["targets"]) != `[50]` || string(body["items"]) != `[{"song":1},{"break":true},{"song":2,"join":true}]` {
		t.Fatalf("copy: %+v %s", cp, cp.Body)
	}
	if _, err := s.CopySetlist(ctx, noor.Workspace.ID+1, set.ID, "x"); err != ErrNotFound {
		t.Fatalf("another band's set: %v", err)
	}
}

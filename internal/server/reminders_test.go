package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func reminderCount(t *testing.T, c *client, n int) {
	t.Helper()
	if got := notices(t, c, "reminder"); len(got) != n {
		t.Fatalf("got %d reminders, want %d: %+v", len(got), n, got)
	}
}

func TestReminderAvailability(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, ws, "Cor")
	inv, fan, x := joined(t, ts, st, ws, "Inv"), joined(t, ts, st, ws, "Fan"), joined(t, ts, st, other, "X")
	setTierDB(t, st, inv, store.TierInvaller)
	// An invaller is waited for only on a date the band asked them for (asked.go).
	spare := joined(t, ts, st, ws, "Spare")
	setTierDB(t, st, spare, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)
	day := time.Now().AddDate(0, 0, 5).Format(time.DateOnly)
	busy := joined(t, ts, st, ws, "Dani")
	want(t, joinWith(t, busy, st, other, "Dani"), 200)
	mkEvent(t, x, day, "avond", "optreden") // automatic answer in the first band
	ev := mkEvent(t, a, day, "avond", "repetitie")
	ev2 := mkEvent(t, a, day, "avond", "optreden")
	forgetAsks(t, st) // the asks the new dates sent (askDate): this test is about Herinner
	if _, err := st.DB.Exec(`INSERT INTO learn_lists(workspace_id, member_id, event_id, created_at) VALUES (?,?,?,1)`, ws, memberID(t, inv), ev.ID); err != nil {
		t.Fatal(err)
	}
	q := store.Reminder{Event: ev.ID, Day: day, Part: "avond"}
	const path = "/api/reminders"
	want(t, x.do("POST", path, q, nil), 404)
	want(t, inv.do("POST", path, q, nil), 403)
	want(t, fan.do("POST", path, q, nil), 403)
	q.Part = "middag"
	want(t, a.do("POST", path, q, nil), 404)
	q.Part = "avond"
	want(t, b.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "misschien"}, nil), 204)
	reminderCount(t, c, 0)
	var out struct{ Already bool }
	want(t, a.do("POST", path, q, &out), 200)
	if out.Already {
		t.Fatal("first reminder discarded")
	}
	q.Event = ev2.ID
	want(t, b.do("POST", path, q, &out), 200)
	if !out.Already {
		t.Fatal("second sender or second event bypassed slot cooldown")
	}
	for _, cl := range []*client{a, b, fan, x, busy, spare} {
		reminderCount(t, cl, 0)
	}
	reminderCount(t, c, 1)
	reminderCount(t, inv, 1)
	var counts store.Counts
	want(t, c.do("GET", "/api/convs/counts", nil, &counts), 200)
	before := counts.Notices
	want(t, c.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "niet"}, nil), 204)
	reminderCount(t, c, 0)
	want(t, c.do("GET", "/api/convs/counts", nil, &counts), 200)
	if counts.Notices != before-1 {
		t.Fatalf("stale reminder still counted: %d -> %d", before, counts.Notices)
	}
	if _, err := st.DB.Exec("UPDATE events SET state='geschrapt' WHERE id=?", ev.ID); err != nil {
		t.Fatal(err)
	}
	reminderCount(t, inv, 0)
	q.Event = ev.ID
	want(t, b.do("POST", path, q, nil), 404)

	// Another day can be claimed, but only members who still need an
	// answer and want a reminder may receive it.
	if _, err := st.DB.Exec("UPDATE reminder_days SET day='2000-01-01'"); err != nil {
		t.Fatal(err)
	}
	q.Event = ev2.ID
	mute := func(enabled bool) {
		t.Helper()
		want(t, inv.do("PUT", path, map[string]any{"member": memberID(t, inv), "enabled": enabled}, nil), 200)
	}
	mute(false)
	want(t, b.do("POST", path, q, &out), 200)
	if out.Already {
		t.Fatal("yesterday blocked today")
	}
	reminderCount(t, a, 1)
	reminderCount(t, inv, 0)
	mute(true)
	reminderCount(t, inv, 0)
	if _, err := st.DB.Exec("UPDATE members SET removed_at=unixepoch() WHERE id=?", memberID(t, b)); err != nil {
		t.Fatal(err)
	}
	reminderCount(t, a, 0)
}

func TestReminderVotes(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, ws, "Cor")
	inv := joined(t, ts, st, ws, "Inv")
	setTierDB(t, st, inv, store.TierInvaller)
	var private store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Onder ons", "people": []int64{memberID(t, b)}}, &private), 201)
	const path = "/api/reminders"
	want(t, a.do("POST", path, store.Reminder{Conv: private.ID}, nil), 404)
	prop := mkThread(t, a, map[string]any{"kind": "add", "title": "Zon"})
	if prop.Members != 3 {
		t.Fatalf("ineligible voters counted: %d", prop.Members)
	}
	vote := func(cl *client, choice string) {
		t.Helper()
		want(t, cl.do("POST", "/api/threads/"+itoa(prop.ID)+"/vote", map[string]string{"choice": choice}, nil), 200)
	}
	vote(b, "neutraal")
	q := store.Reminder{Conv: prop.ID}
	want(t, a.do("POST", path, q, nil), 200)
	want(t, b.do("POST", path, q, nil), 200)
	reminderCount(t, a, 0)
	reminderCount(t, b, 0)
	reminderCount(t, inv, 0)
	reminderCount(t, c, 1)
	vote(c, "ja")
	reminderCount(t, c, 0)
	vote(a, "ja")
	want(t, b.do("POST", path, q, nil), 404)
	prop = mkThread(t, a, map[string]any{"kind": "add", "title": "Maan"})
	q.Conv = prop.ID
	want(t, a.do("POST", path, q, nil), 200)
	reminderCount(t, c, 1)
	setTierDB(t, st, c, store.TierInvaller)
	reminderCount(t, c, 0)
	reminderCount(t, b, 1)
	want(t, a.do("POST", "/api/threads/"+itoa(prop.ID)+"/close", nil, nil), 200)
	reminderCount(t, b, 0)
	want(t, a.do("POST", path, q, nil), 404)
	prop = mkThread(t, a, map[string]any{"kind": "add", "title": "Ster"})
	q.Conv = prop.ID
	want(t, a.do("POST", path, q, nil), 200)
	reminderCount(t, b, 1)
	want(t, b.do("POST", "/api/person-blocks", map[string]any{"member": memberID(t, a)}, nil), 201)
	reminderCount(t, b, 0)
}

// Whoever may edit an event may remind for it: a lid, and the invaller who
// planned it (store.MayManageEvent); still once a day per slot.
func TestReminderByInvallerWhoPlanned(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	inv := joined(t, ts, st, ws, "Inv")
	setTierDB(t, st, inv, store.TierInvaller)
	day := time.Now().AddDate(0, 0, 6).Format(time.DateOnly)
	theirs := mkEvent(t, a, day, "middag", "repetitie")
	mine := mkEvent(t, inv, day, "avond", "repetitie")
	forgetAsks(t, st)
	const path = "/api/reminders"
	want(t, inv.do("POST", path, store.Reminder{Event: theirs.ID, Day: day, Part: "middag"}, nil), 403)
	var out struct{ Already bool }
	want(t, inv.do("POST", path, store.Reminder{Event: mine.ID, Day: day, Part: "avond"}, &out), 200)
	if out.Already {
		t.Fatal("first reminder discarded")
	}
	reminderCount(t, a, 1)
	reminderCount(t, b, 1)
	reminderCount(t, inv, 0)
	// A lid on the same slot the same day: already sent, nobody gets a second.
	want(t, a.do("POST", path, store.Reminder{Event: mine.ID, Day: day, Part: "avond"}, &out), 200)
	if !out.Already {
		t.Fatal("a second sender bypassed the slot's daily limit")
	}
	reminderCount(t, b, 1)
	// The invaller becomes aanhang: the notice no longer stands.
	setTierDB(t, st, inv, store.TierAanhang)
	reminderCount(t, b, 0)
}

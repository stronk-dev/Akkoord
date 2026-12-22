package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Voor een bandgenoot invullen (E12): a lid records the answer a bandmate
// gave elsewhere. Only a lid of the same band, only for a lid or invaller of
// it; the member's own answer always wins; the answer counts everywhere and
// the trail names who gave it.
func TestAvailabilityForBandmate(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	sam, noor, finn := joined(t, ts, st, ws, "Sam"), joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Finn")
	inv, fan := joined(t, ts, st, ws, "Ivo"), joined(t, ts, st, ws, "Fenna")
	x := joined(t, ts, st, other, "Xander")
	setTierDB(t, st, inv, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)
	samID, noorID, finnID, invID, fanID, xID := memberID(t, sam), memberID(t, noor), memberID(t, finn), memberID(t, inv), memberID(t, fan), memberID(t, x)
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	ev := mkEvent(t, sam, day, "avond", "repetitie")

	put := func(c *client, body map[string]any) int {
		t.Helper()
		return c.do("PUT", "/api/planner/availability", body, nil)
	}
	forBody := func(target int64, ans any) map[string]any {
		return map[string]any{"day": day, "part": "avond", "answer": ans, "for": target}
	}
	get := func(c *client, member int64) store.Availability {
		t.Helper()
		var p store.Planner
		want(t, c.do("GET", "/api/planner?from="+day+"&to="+day, nil, &p), 200)
		for _, a := range p.Availability {
			if a.Member == member && a.Day == day && a.Part == "avond" {
				return a
			}
		}
		return store.Availability{}
	}

	// Refusals: aanhang (route), an invaller for someone else, another band,
	// a member of another band, aanhang as the target, removed, mixed requests.
	want(t, put(fan, forBody(noorID, "kan")), 403)
	want(t, put(inv, forBody(noorID, "kan")), 403)
	want(t, put(x, forBody(noorID, "kan")), 404)
	want(t, put(sam, forBody(xID, "kan")), 404)
	want(t, put(sam, forBody(fanID, "kan")), 404)
	want(t, put(sam, map[string]any{"day": day, "part": "avond", "answer": "kan", "for": noorID, "weekly": true}), 400)
	want(t, put(sam, forBody(noorID, "ja")), 400)
	want(t, put(sam, map[string]any{"day": day, "part": "middag", "answer": "kan", "for": noorID}), 400) // nothing asks that afternoon
	want(t, put(sam, map[string]any{"day": time.Now().AddDate(0, 0, -3).Format(time.DateOnly), "part": "avond", "answer": "kan", "for": noorID}), 400)
	if a := get(sam, noorID); a.Answer != "" {
		t.Fatalf("a refused request still answered: %+v", a)
	}
	// "for" oneself is the ordinary own answer.
	want(t, put(finn, forBody(finnID, "misschien")), 204)
	if a := get(sam, finnID); a.Answer != "misschien" || a.By != 0 {
		t.Fatalf("own answer through for = %+v", a)
	}

	// Noor was reminded; Sam records her "ik kan" from the group app.
	want(t, sam.do("POST", "/api/reminders", store.Reminder{Event: ev.ID, Day: day, Part: "avond"}, nil), 200)
	reminderCount(t, noor, 1)
	var open struct{ Count int }
	want(t, noor.do("GET", "/api/planner/open?today="+time.Now().Format(time.DateOnly), nil, &open), 200)
	if open.Count != 1 {
		t.Fatalf("Noor's open asks before = %d", open.Count)
	}
	want(t, put(sam, forBody(noorID, "kan")), 204)
	a := get(finn, noorID)
	if a.Answer != "kan" || a.By != samID || a.ByName != "Sam" {
		t.Fatalf("via answer seen by the band = %+v", a)
	}
	// It counts: the reminder and Noor's open ask stop.
	reminderCount(t, noor, 0)
	want(t, noor.do("GET", "/api/planner/open?today="+time.Now().Format(time.DateOnly), nil, &open), 200)
	if open.Count != 0 {
		t.Fatalf("Noor's open asks after a via answer = %d", open.Count)
	}
	// The trail names who answered for whom, and Noor sees it as a change by someone else.
	var pn struct{ Changes []store.Change }
	want(t, noor.do("GET", "/api/planner?from="+day+"&to="+day, nil, &pn), 200)
	found := false
	for _, c := range pn.Changes {
		if c.Member == noorID && c.What == "kan" && c.By == samID && c.ByName == "Sam" {
			found = true
		}
	}
	if !found {
		t.Fatalf("Noor's trail lacks the via answer: %+v", pn.Changes)
	}
	var ps struct{ Changes []store.Change }
	want(t, sam.do("GET", "/api/planner?from="+day+"&to="+day, nil, &ps), 200)
	for _, c := range ps.Changes {
		if c.Member == noorID && c.By == samID {
			t.Fatalf("Sam's own act shows as someone else's change: %+v", c)
		}
	}
	// Another lid may correct a via answer, or take it back.
	want(t, put(finn, forBody(noorID, "misschien")), 204)
	if a := get(sam, noorID); a.Answer != "misschien" || a.By != finnID {
		t.Fatalf("corrected via answer = %+v", a)
	}
	// An invaller of the band can be answered for too.
	want(t, put(sam, forBody(invID, "niet")), 204)
	if a := get(sam, invID); a.Answer != "niet" || a.By != samID {
		t.Fatalf("invaller via answer = %+v", a)
	}
	want(t, put(sam, forBody(invID, nil)), 204)
	if a := get(sam, invID); a.Answer != "" {
		t.Fatalf("taken back = %+v", a)
	}

	// Noor confirms with her own tap (the same answer): now it is hers.
	want(t, put(noor, map[string]any{"day": day, "part": "avond", "answer": "misschien"}), 204)
	if a := get(sam, noorID); a.Answer != "misschien" || a.By != 0 {
		t.Fatalf("Klopt did not make it her own: %+v", a)
	}
	ps.Changes = nil
	want(t, sam.do("GET", "/api/planner?from="+day+"&to="+day, nil, &ps), 200)
	for _, c := range ps.Changes {
		if c.Member == noorID && c.By != 0 {
			t.Fatalf("the trail still says via after her own Klopt: %+v", c)
		}
	}
	// Her own answer wins over any later via answer, and cannot be cleared by others.
	want(t, put(sam, forBody(noorID, "niet")), 409)
	want(t, put(sam, forBody(noorID, nil)), 409)
	want(t, put(finn, forBody(finnID, "kan")), 204) // own, through "for" oneself
	want(t, put(sam, forBody(finnID, "niet")), 409)
	if a := get(sam, noorID); a.Answer != "misschien" || a.By != 0 {
		t.Fatalf("own answer overwritten: %+v", a)
	}
	// Unless she changes it: cleared, a bandmate may fill it in again.
	want(t, put(noor, map[string]any{"day": day, "part": "avond", "answer": nil}), 204)
	want(t, put(sam, forBody(noorID, "kan")), 204)
	// And her own different answer replaces the via one.
	want(t, put(noor, map[string]any{"day": day, "part": "avond", "answer": "niet"}), 204)
	if a := get(sam, noorID); a.Answer != "niet" || a.By != 0 {
		t.Fatalf("her own change = %+v", a)
	}

	// Never across bands: the other band's planner shows nothing of it.
	if a := get(x, noorID); a.Answer != "" {
		t.Fatalf("other band sees %+v", a)
	}
	// A removed member is no target.
	if _, err := st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE id = ?`, finnID); err != nil {
		t.Fatal(err)
	}
	want(t, put(sam, forBody(finnID, "kan")), 404)
}

// Compleet (K24) and Klaar voor count an answer given via a bandmate.
func TestAvailabilityForCountsForReadiness(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	sam, noor := joined(t, ts, st, ws, "Sam"), joined(t, ts, st, ws, "Noor")
	day := time.Now().AddDate(0, 0, 4).Format(time.DateOnly)
	ev := mkEvent(t, sam, day, "avond", "optreden")
	if _, err := st.DB.Exec(`UPDATE events SET state = 'bevestigd' WHERE id = ?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	open := func() int {
		var out struct{ Ready *store.Readiness }
		want(t, sam.do("GET", "/api/band/klaar", nil, &out), 200)
		if out.Ready == nil {
			t.Fatal("no readiness")
		}
		return out.Ready.Avail.Open
	}
	want(t, sam.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	if n := open(); n != 1 {
		t.Fatalf("waiting for %d, want Noor", n)
	}
	want(t, sam.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan", "for": memberID(t, noor)}, nil), 204)
	if n := open(); n != 0 {
		t.Fatalf("still waiting for %d after the via answer", n)
	}
}

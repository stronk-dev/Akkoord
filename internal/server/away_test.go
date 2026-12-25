package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One personal afwezig (M27, band leader 25 Dec 2026: "Ja, voor al je
// bands"): Anna enters her holiday once in Ik → Mijn agenda; it counts as
// kan niet in every band and for invalwerk, each band sees only that she is
// away (no period, no other band), one band can be switched off (Telt hier
// niet), a hand answer given after it wins for one date, and removing the
// period lifts it at once.
func TestOnePersonalAfwezig(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sw, sk := slugOf(t, st, wolven), slugOf(t, st, koper)
	lars := joined(t, ts, st, wolven, "Lars")
	noor := joined(t, ts, st, koper, "Noor")
	anna := joined(t, ts, st, wolven, "Anna")
	want(t, joinWith(t, anna, st, koper, "Anna"), 200)
	annaW, annaK := meIDin(anna, sw), meIDin(anna, sk)
	var acct int64
	if err := st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, annaW).Scan(&acct); err != nil {
		t.Fatal(err)
	}
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format(time.DateOnly) }
	planFor := func(c *client, slug string) plan {
		var p plan
		want(t, c.do("GET", "/api/b/"+slug+"/planner?from="+day(0)+"&to="+day(30), nil, &p), 200)
		return p
	}

	// Validation: from today on, the end not before the start.
	want(t, anna.do("POST", "/api/me/afwezig", map[string]any{"from": day(-1), "to": day(3)}, nil), 400)
	want(t, anna.do("POST", "/api/me/afwezig", map[string]any{"from": day(9), "to": day(5)}, nil), 400)

	var got struct {
		Away []struct {
			ID       int64
			From, To string
		}
		Bands []struct {
			Member int64
			Band   string
			Counts bool
		}
	}
	want(t, anna.do("POST", "/api/me/afwezig", map[string]any{"from": day(5), "to": day(12)}, &got), 200)
	if len(got.Away) != 1 || got.Away[0].From != day(5) || got.Away[0].To != day(12) {
		t.Fatalf("saved: %+v", got)
	}
	// A touching range merges into one period.
	want(t, anna.do("POST", "/api/me/afwezig", map[string]any{"from": day(13), "to": day(14)}, &got), 200)
	if len(got.Away) != 1 || got.Away[0].To != day(14) {
		t.Fatalf("merged: %+v", got)
	}
	want(t, anna.do("GET", "/api/me/afwezig", nil, &got), 200)
	if len(got.Bands) != 2 || !got.Bands[0].Counts || !got.Bands[1].Counts {
		t.Fatalf("bands: %+v", got.Bands)
	}

	// Both bands: kan niet, automatic, shown only as afwezig.
	for _, x := range []struct {
		c      *client
		slug   string
		member int64
	}{{lars, sw, annaW}, {noor, sk, annaK}} {
		for _, part := range []string{"middag", "avond"} {
			a := slotOf(planFor(x.c, x.slug), x.member, day(7), part)
			if a == nil || a.Answer != "niet" || !a.Auto || len(a.Busy) != 1 || a.Busy[0].State != "afwezig" || a.Busy[0].Band != 0 || a.Busy[0].Name != "" {
				t.Fatalf("%s %s: %+v", x.slug, part, a)
			}
		}
		if a := slotOf(planFor(x.c, x.slug), x.member, day(4), "avond"); a != nil {
			t.Fatalf("the day before: %+v", a)
		}
	}
	// Nothing about the period or the other band crosses.
	if res, err := noor.c.Do(mustReq(t, noor, "/api/b/"+sk+"/planner?from="+day(0)+"&to="+day(30))); err == nil {
		raw := new(strings.Builder)
		buf := make([]byte, 4096)
		for {
			n, e := res.Body.Read(buf)
			raw.Write(buf[:n])
			if e != nil {
				break
			}
		}
		res.Body.Close()
		if strings.Contains(raw.String(), "De Wolven") {
			t.Fatalf("Koperkapel learns of De Wolven: %s", raw.String())
		}
	}

	// Invalwerk: an afwezig day is never free.
	if st.FreeOn(ctx, acct, day(7), "avond") {
		t.Fatal("afwezig day counted free for invalwerk")
	}
	if !st.FreeOn(ctx, acct, day(20), "avond") {
		t.Fatal("a day outside the period is not free")
	}

	// Nog jouw antwoord does not ask her for a date she is away.
	for _, d := range []int{7, 20} {
		want(t, noor.do("POST", "/api/b/"+sk+"/planner/events", map[string]any{"day": day(d), "part": "avond", "kind": "repetitie", "start": "20:00", "state": "bevestigd"}, nil), 201)
	}
	var asks []store.AgendaAsk
	want(t, anna.do("GET", "/api/me/agenda?open="+day(0), nil, &asks), 200)
	if len(asks) != 1 || asks[0].Day != day(20) {
		t.Fatalf("open asks while away: %+v", asks)
	}

	// She flies back for one Koperkapel date: her hand answer after the period wins there.
	time.Sleep(3 * time.Millisecond)
	want(t, anna.do("PUT", "/api/b/"+sk+"/planner/availability", map[string]any{"day": day(8), "part": "avond", "answer": "kan"}, nil), 204)
	if a := slotOf(planFor(noor, sk), annaK, day(8), "avond"); a == nil || a.Answer != "kan" || !a.Override {
		t.Fatalf("override: %+v", a)
	}

	// Telt hier niet: only another member's own membership is refused.
	want(t, anna.do("PUT", "/api/me/afwezig/band", map[string]any{"member": meIDin(lars, sw), "counts": false}, nil), 404)
	want(t, anna.do("PUT", "/api/me/afwezig/band", map[string]any{"member": annaW, "counts": false}, &got), 200)
	// (Koperkapel's rehearsal that day still shows as bezet, as any booking does.)
	if a := slotOf(planFor(lars, sw), annaW, day(7), "avond"); a == nil || a.Answer != "misschien" || a.Busy[0].State == "afwezig" {
		t.Fatalf("switched off in De Wolven: %+v", a)
	}
	if a := slotOf(planFor(noor, sk), annaK, day(7), "avond"); a == nil || a.Busy[0].State != "afwezig" {
		t.Fatalf("still on in Koperkapel: %+v", a)
	}
	// Invalwerk keeps counting it.
	if st.FreeOn(ctx, acct, day(7), "avond") {
		t.Fatal("switch-off of a band leaked into invalwerk")
	}

	// Removing the period lifts it at once.
	want(t, anna.do("DELETE", "/api/me/afwezig/"+itoa(got.Away[0].ID), nil, &got), 200)
	if len(got.Away) != 0 {
		t.Fatalf("after delete: %+v", got)
	}
	if a := slotOf(planFor(noor, sk), annaK, day(7), "avond"); a != nil {
		t.Fatalf("after delete: %+v", a)
	}
	want(t, anna.do("GET", "/api/me/agenda?open="+day(0), nil, &asks), 200)
	if len(asks) != 2 {
		t.Fatalf("open asks after the period went: %+v", asks)
	}
	// Someone else's period is not theirs to delete.
	want(t, anna.do("POST", "/api/me/afwezig", map[string]any{"from": day(5)}, &got), 200)
	want(t, noor.do("DELETE", "/api/me/afwezig/"+itoa(got.Away[0].ID), nil, nil), 404)
}

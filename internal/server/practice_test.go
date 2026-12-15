package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type practiceRes struct {
	Items []store.PracticeItem
	Log   []store.PracticeEntry
	Gig   *store.Gig
}

func TestScheduleGrowsAndLapses(t *testing.T) {
	const d = 86400
	at := int64(1_800_000_000)
	it := store.Schedule(nil, store.Good, at)
	if it.Interval != 2 || it.Due != at+2*d || it.Reps != 1 || it.Ease != 2.5 {
		t.Fatalf("first good = %+v", it)
	}
	// On time, good: grows with the ease.
	it2 := store.Schedule(&it, store.Good, at+2*d)
	if it2.Interval != 5 || it2.Reps != 2 {
		t.Fatalf("second good = %+v", it2)
	}
	// Practising again the same day proves little: the interval does not shrink or jump.
	same := store.Schedule(&it2, store.Good, at+2*d+600)
	if same.Interval < it2.Interval || same.Interval > it2.Interval*1.1 {
		t.Fatalf("same-day good = %+v", same)
	}
	// Opnieuw: back tomorrow, ease down, a lapse.
	again := store.Schedule(&it2, store.Again, at+7*d)
	if again.Interval != 1 || again.Reps != 0 || again.Lapses != 1 || again.Ease != 2.3 {
		t.Fatalf("again = %+v", again)
	}
	// Moeilijk comes back sooner than goed; makkelijk later.
	hard := store.Schedule(&it2, store.Hard, at+7*d)
	good := store.Schedule(&it2, store.Good, at+7*d)
	easy := store.Schedule(&it2, store.Easy, at+7*d)
	if !(hard.Interval < good.Interval && good.Interval < easy.Interval) {
		t.Fatalf("hard %v good %v easy %v", hard.Interval, good.Interval, easy.Interval)
	}
	// Ease stays within bounds and intervals are capped.
	x := it
	for i := 0; i < 40; i++ {
		x = store.Schedule(&x, store.Easy, x.Due)
	}
	if x.Ease > 3 || x.Interval > 180 {
		t.Fatalf("capped = %+v", x)
	}
	for i := 0; i < 20; i++ {
		x = store.Schedule(&x, store.Again, x.Due)
	}
	if x.Ease < 1.3 {
		t.Fatalf("min ease = %+v", x)
	}
}

func TestPracticeRatingsPrivateAndScoped(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var song, xsong struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Oefen\n[Couplet]\nAm F\nla\n[Refrein]\nC G\nla\n"}, &song)
	x.do("POST", "/api/songs", map[string]string{"body": "Title: Theirs\n"}, &xsong)

	rate := func(c *client, song int64, sec string, r int) (int, struct {
		Item store.PracticeItem
		ID   int64
	}) {
		var out struct {
			Item store.PracticeItem
			ID   int64
		}
		code := c.do("POST", "/api/practice/ratings", map[string]any{"song": song, "section": sec, "rating": r}, &out)
		return code, out
	}
	code, r1 := rate(a, song.ID, "", store.Good)
	if code != 200 || r1.Item.Interval != 2 || r1.Item.Section != "" || r1.ID == 0 {
		t.Fatalf("rate song = %d %+v", code, r1)
	}
	code, r2 := rate(a, song.ID, " Refrein ", store.Again)
	if code != 200 || r2.Item.Section != "Refrein" || r2.Item.Interval != 1 {
		t.Fatalf("rate section = %d %+v", code, r2)
	}
	var did struct{ ID int64 }
	if code := a.do("POST", "/api/practice/drills", map[string]any{"song": song.ID, "section": "Couplet", "change": "Am>F", "bpm": 80, "count": 31, "seconds": 60}, &did); code != 200 || did.ID == 0 {
		t.Fatalf("drill = %d", code)
	}

	// Bad input.
	for _, bad := range []map[string]any{
		{"song": song.ID, "rating": 0}, {"song": song.ID, "rating": 5}, {"song": song.ID, "rating": 3, "section": string(make([]byte, 61))},
	} {
		if code := a.do("POST", "/api/practice/ratings", bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}
	if code := a.do("POST", "/api/practice/drills", map[string]any{"song": song.ID, "change": "AmF", "seconds": 60}, nil); code != 400 {
		t.Fatalf("bad change = %d", code)
	}
	// Another band's song: not found, nothing stored.
	if code, _ := rate(a, xsong.ID, "", store.Good); code != 404 {
		t.Fatalf("other band's song = %d", code)
	}
	if code := x.do("POST", "/api/practice/ratings", map[string]any{"song": song.ID, "rating": 3}, nil); code != 404 {
		t.Fatalf("x rates our song = %d", code)
	}

	var pa, pb, px practiceRes
	a.do("GET", "/api/practice", nil, &pa)
	if len(pa.Items) != 2 || len(pa.Log) != 3 || pa.Items[0].Section != "Refrein" {
		t.Fatalf("A sees %+v", pa)
	}
	// Bas is in the same band but sees none of Anna's practice.
	b.do("GET", "/api/practice", nil, &pb)
	if len(pb.Items) != 0 || len(pb.Log) != 0 {
		t.Fatalf("B sees A's practice: %+v", pb)
	}
	x.do("GET", "/api/practice", nil, &px)
	if len(px.Items) != 0 || len(px.Log) != 0 {
		t.Fatalf("X sees %+v", px)
	}
	// Bas can't undo Anna's rating.
	if code := b.do("DELETE", "/api/practice/log/"+itoa(r2.ID), nil, nil); code != 404 {
		t.Fatalf("B undo = %d", code)
	}
	// Anna can: the section item disappears (no ratings left).
	if code := a.do("DELETE", "/api/practice/log/"+itoa(r2.ID), nil, nil); code != 204 {
		t.Fatalf("undo = %d", code)
	}
	a.do("GET", "/api/practice", nil, &pa)
	if len(pa.Items) != 1 || pa.Items[0].Section != "" || len(pa.Log) != 2 {
		t.Fatalf("after undo %+v", pa)
	}
	// A late (offline) rating is replayed in time order.
	at := time.Now().Unix() - 3*86400
	if code := a.do("POST", "/api/practice/ratings", map[string]any{"song": song.ID, "rating": store.Again, "at": at}, nil); code != 200 {
		t.Fatalf("late = %d", code)
	}
	a.do("GET", "/api/practice", nil, &pa)
	if pa.Items[0].Lapses != 1 || pa.Items[0].LastRating != store.Good {
		t.Fatalf("replayed %+v", pa.Items[0])
	}
	// Practice data does not leave the API unauthenticated.
	if code := newClient(t, ts.URL).do("GET", "/api/practice", nil, nil); code != 401 {
		t.Fatalf("anon = %d", code)
	}
	// A deleted song drops out.
	a.do("DELETE", "/api/songs/"+itoa(song.ID), nil, nil)
	a.do("GET", "/api/practice", nil, &pa)
	if len(pa.Items) != 0 || len(pa.Log) != 0 {
		t.Fatalf("deleted song still there: %+v", pa)
	}
}

func TestPracticeNextGig(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	x := joined(t, ts, st, ws2, "X")
	var s1, s2 struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n"}, &s1)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Twee\n"}, &s2)
	var sl, later, xsl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Kerst", "items": []any{map[string]any{"song": s2.ID}, map[string]any{"break": true}, map[string]any{"song": s1.ID}}}, &sl)
	a.do("POST", "/api/setlists", map[string]any{"name": "Later", "items": []any{map[string]any{"song": s1.ID}}}, &later)
	x.do("POST", "/api/setlists", map[string]any{"name": "Theirs", "items": []any{}}, &xsl)
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	ev := func(c *client, d, kind string, setlist int64) {
		e := map[string]any{"day": d, "part": "avond", "kind": kind}
		if setlist > 0 {
			e["setlist"] = setlist
		}
		if code := c.do("POST", "/api/planner/events", e, nil); code != 201 {
			t.Fatalf("event = %d", code)
		}
	}
	ev(a, day(-2), "optreden", sl.ID)   // past
	ev(a, day(1), "repetitie", sl.ID)   // not a gig
	ev(a, day(2), "optreden", 0)        // no setlist
	ev(a, day(5), "optreden", sl.ID)    // this one
	ev(a, day(9), "optreden", later.ID) // later
	ev(x, day(3), "optreden", xsl.ID)   // other band
	var p practiceRes
	a.do("GET", "/api/practice?today="+day(0), nil, &p)
	if p.Gig == nil || p.Gig.Day != day(5) || p.Gig.Name != "Kerst" || len(p.Gig.Songs) != 2 || p.Gig.Songs[0] != s2.ID {
		t.Fatalf("gig = %+v", p.Gig)
	}
	a.do("GET", "/api/practice?today="+day(6), nil, &p)
	if p.Gig == nil || p.Gig.Name != "Later" {
		t.Fatalf("gig from day 6 = %+v", p.Gig)
	}
	a.do("GET", "/api/practice?today="+day(10), nil, &p)
	if p.Gig != nil {
		t.Fatalf("no gig = %+v", p.Gig)
	}
	if code := a.do("GET", "/api/practice?today=morgen", nil, nil); code != 400 {
		t.Fatalf("bad today = %d", code)
	}
}

func TestMergeMovesPractice(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	a2 := joined(t, ts, st, ws, "Anna 2")
	var s struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n"}, &s)
	a2.do("POST", "/api/practice/ratings", map[string]any{"song": s.ID, "rating": 4}, nil)
	var proof struct{ Proof string }
	a2.do("POST", "/api/account/merge-proof", map[string]any{"into": meID(a)}, &proof)
	if code := a.do("POST", "/api/members/"+itoa(meID(a2))+"/merge", map[string]any{"into": meID(a), "proof": proof.Proof}, nil); code != 204 && code != 200 {
		t.Fatalf("merge = %d", code)
	}
	var p practiceRes
	a.do("GET", "/api/practice", nil, &p)
	if len(p.Items) != 1 || len(p.Log) != 1 || p.Items[0].Interval != 4 {
		t.Fatalf("merged practice = %+v", p)
	}
}

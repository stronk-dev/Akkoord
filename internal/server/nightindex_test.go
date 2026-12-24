package server

import (
	"context"
	"slices"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestNightIndex(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De sluis")
	other, _ := st.CreateWorkspace(ctx, "Overkant")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, ws, "Claire")
	outsider := joined(t, ts, st, other, "Dirk")
	A, B, C := meID(a), meID(b), meID(c)
	exec := func(sql string, args ...any) int64 {
		t.Helper()
		res, err := st.DB.ExecContext(ctx, sql, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	const route = "/api/sessions?today=2026-12-17&hour=19"
	list := func(who *client, filter string) store.NightIndexPage {
		t.Helper()
		var p store.NightIndexPage
		want(t, who.do("GET", route+filter, nil, &p), 200)
		if p.Next == nil || p.Past == nil {
			t.Fatal("missing session arrays")
		}
		return p
	}
	want(t, a.do("GET", route+"&limit=0", nil, nil), 400)
	want(t, a.do("GET", route+"&offset=-1", nil, nil), 400)
	want(t, a.do("GET", "/api/sessions?today=2026-02-31", nil, nil), 400)
	// A media-only night, a private round, and a past and upcoming event
	// on the same day. No night is visible just because its key exists.
	exec("UPDATE accounts SET probation_off=unixepoch()")
	exec("INSERT INTO media(workspace_id,day,part,uploader_id,kind,state,size,created_at,updated_at) VALUES(?,'2026-12-15','avond',?,'photo','ready',1,1,1)", ws, A)
	exec("INSERT INTO recordings(workspace_id,day,part,uploaded_by,name,size,state,visibility) VALUES(?,'2026-12-16','middag',?,'Verborgen ronde',1,'draft','private')", ws, A)
	if p := list(b, ""); len(p.Past) != 0 {
		t.Fatalf("private keys leaked: %+v", p)
	}
	if p := list(a, ""); len(p.Past) != 2 || p.Past[0].Recordings != 1 || p.Past[1].Photos != 1 {
		t.Fatalf("own tray/round: %+v", p)
	}
	exec("UPDATE media SET shared_at=2 WHERE uploader_id=?", A)
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]string{"day": "2026-12-17", "part": "middag", "kind": "repetitie", "place": "Pakhuis"}, &ev), 201)
	for _, day := range []string{"2026-12-17", "2026-12-18", "2026-12-19"} {
		want(t, a.do("POST", "/api/planner/events", map[string]string{"day": day, "part": "avond", "kind": "optreden"}, nil), 201)
	}
	if p := list(outsider, ""); len(p.Past)+len(p.Next) != 0 {
		t.Fatal("cross-band sessions")
	}
	if p := list(b, "&limit=1"); !p.More || len(p.Next) != 2 || p.Next[0].Part != "avond" || len(p.Past) != 1 || p.Past[0].Event != ev.ID || !eq(p.Past[0].Open, "gespeeld") {
		t.Fatalf("first page: %+v", p)
	}
	if p := list(b, "&limit=1&offset=1"); p.More || len(p.Past) != 1 || p.Past[0].Key != "n2026-12-15_avond_0" {
		t.Fatalf("second page: %+v", p)
	}
	if p := list(b, "&q=verborgen"); len(p.Past) != 0 {
		t.Fatal("private recording searchable")
	}
	exec("INSERT INTO availability(workspace_id,member_id,day,part,answer) VALUES(?,?,'2026-12-17','middag','kan')", ws, B)
	exec(`INSERT INTO agendas(event_id,workspace_id,body_json) VALUES(?,?,'{"items":[{"id":"a","topic":"Eindig samen"}]}')`, ev.ID, ws)
	if p := list(b, "&place=pak&who=bas"); len(p.Past) != 1 || p.Past[0].AgendaOpen != 1 || !eq(p.Past[0].Open, "gespeeld", "notities") {
		t.Fatalf("filter: %+v", p)
	}
	// Count automatic plays before the first log visit. Neither a published
	// copy nor an analysis placeholder adds a second song. Revoking visibility
	// must remove even the search hit from a previously reconciled log.
	src := exec(`INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility,chapters_json)
 VALUES(?,'2026-12-17','middag',?,?,1,'published','band','[{"id":"a","title":"Blauwe lucht"},{"title":"Nummer 2"}]')`, ws, ev.ID, A)
	take := exec(`INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility,source_id,source_rev,source_chapter,chapters_json)
 VALUES(?,'2026-12-17','middag',?,?,1,'published','band',?,1,'a','[{"title":"Blauwe lucht"}]')`, ws, ev.ID, A, src)
	if p := list(b, "&song=lucht"); len(p.Past) != 1 || p.Past[0].Played != 1 || p.Past[0].Takes != 1 || !eq(p.Past[0].Open, "notities") {
		t.Fatalf("automatic songs: %+v", p)
	}
	if eventPlayed(t, b, ev.ID) == nil {
		t.Fatal("missing automatic history")
	}
	exec("UPDATE recordings SET visibility='private' WHERE id IN (?,?)", src, take)
	if p := list(b, "&song=lucht"); len(p.Past) != 0 {
		t.Fatalf("stale auto history: %+v", p)
	}
	// An uninvolved bandmate cannot infer even the number of expenses.
	want(t, a.do("POST", "/api/wbw/events/"+itoa(ev.ID)+"/expenses", map[string]any{"payer": A, "amount": 800, "description": "Lunch", "mode": "weights", "parts": parts(A, 2, B, 2)}, nil), 201)
	if p := list(c, ""); p.Past[0].Costs != 0 || p.Past[0].CostsOpen {
		t.Fatal("expense leaked")
	}
	if p := list(b, ""); p.Past[0].Costs != 1 || !p.Past[0].CostsOpen {
		t.Fatal("missing open balance")
	}
	want(t, b.do("POST", "/api/wbw/payments", map[string]any{"other": A, "i_pay": true, "amount": 400}, nil), 201)
	if p := list(b, ""); p.Past[0].Costs != 1 || p.Past[0].CostsOpen {
		t.Fatal("payment ignored")
	}
	// A ledger badge on the date page must not reveal a band's finances to a substitute.
	gig := list(a, "").Next[0].Event
	exec(`INSERT INTO pot_entries(workspace_id,kind,category,day,event_id,amount,created_at,updated_at)
	VALUES(?1,'inkomst','gage','2026-12-17',?2,10000,1,1),(?1,'kosten','gear','2026-12-17',?2,3000,1,1)`, ws, gig)
	exec("UPDATE members SET tier='invaller' WHERE id=?", C)
	if p := list(a, ""); p.Next[0].PotCosts != 1 || !p.Next[0].Fee || p.Past[0].PotCosts != 0 {
		t.Fatal("ledger status on wrong night")
	}
	if p := list(c, ""); p.Next[0].PotCosts != 0 || p.Next[0].Fee {
		t.Fatal("ledger status visible to a substitute")
	}
	exec("UPDATE members SET tier='aanhang' WHERE id=?", C)
	want(t, c.do("GET", route, nil, nil), 403)
}

// A band uploads the recorder separately, after playing the planned set.
// The log already counts these chapters. The list and the detail must agree.
func TestSessionGroups(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Repetitie")
	other, _ := st.CreateWorkspace(ctx, "Anders")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	outsider := joined(t, ts, st, other, "Dirk")
	owner := meID(a)
	const day = "2026-12-13"
	const loose = "n2026-12-13_middag_0"
	event := func(part string) int64 {
		return nightExec(t, st, `INSERT INTO events(workspace_id,day,part,kind,place) VALUES(?,?,?,'repetitie','Hal')`, ws, day, part)
	}
	ev := event("middag")
	key := store.NightKey(day, "middag", ev)
	recorded := func(c *client, expect bool) {
		t.Helper()
		var p store.Planner
		want(t, c.do("GET", "/api/planner?from="+day+"&to="+day+"&maat=1", nil, &p), 200)
		for _, e := range p.Events {
			if e.ID == ev {
				if e.Recorded != expect {
					t.Fatalf("recording marker for event %d = %v, want %v", ev, e.Recorded, expect)
				}
				return
			}
		}
		t.Fatal("event missing from planner")
	}
	page := func(c *client, filter string) []store.NightIndexRow {
		var p store.NightIndexPage
		want(t, c.do("GET", "/api/sessions?today=2026-12-17"+filter, nil, &p), 200)
		return p.Past
	}
	// at: where the address opens (S96: a losse opname that joined an
	// afspraak opens the afspraak); the address itself when empty.
	checkAt := func(c *client, k, at, plan string, groups ...string) {
		t.Helper()
		var result struct {
			Key, Plan string
			Groups    []string
		}
		want(t, c.do("GET", "/api/sessions/resolve?groups=1&key="+k, nil, &result), 200)
		if at == "" {
			at = k
		}
		if result.Key != at || result.Plan != plan || !eq(result.Groups, groups...) {
			t.Fatalf("groups for %s: %+v", k, result)
		}
	}
	check := func(c *client, k, plan string, groups ...string) { t.Helper(); checkAt(c, k, "", plan, groups...) }
	src := nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state,visibility,chapters_json)
 VALUES(?,?,'middag',?,1,'published','private','[{"id":"a","title":"Blauw"}]')`, ws, day, owner)
	checkAt(a, loose, key, "") // S96 Q1: her round is on the day's only afspraak
	check(b, key, "")
	recorded(a, true)
	recorded(b, false)
	// S96 Q1: the round joins the day's only afspraak, for its uploader
	// alone; Bas sees the evening without it.
	if aRows, bRows := page(a, ""), page(b, ""); len(aRows) != 1 || aRows[0].Recordings != 1 || len(bRows) != 1 || bRows[0].Recordings != 0 {
		t.Fatal("private round exposed, or not on its evening for its uploader")
	}
	nightExec(t, st, "UPDATE recordings SET visibility='band' WHERE id=?", src)
	nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state,visibility,source_id,source_rev,source_chapter,chapters_json)
 VALUES(?,?,'middag',?,1,'published','band',?,1,'a','[{"title":"Blauw"}]')`, ws, day, owner, src)
	nightExec(t, st, `INSERT INTO media(workspace_id,day,part,uploader_id,kind,state,size,created_at,updated_at) VALUES(?,?,'middag',?,'photo','ready',1,1,1)`, ws, day, owner)
	// S96: the losse opname joined the afspraak, so the afspraak's own group
	// holds what Bas sees of it.
	check(b, key, key, key, loose)
	checkAt(b, loose, key, key, key, loose)
	check(outsider, loose, "")
	check(outsider, key, "")
	for _, filter := range []string{"", "&place=Hal&song=Blauw&limit=1"} {
		p := page(b, filter)
		if len(p) != 1 || p[0].Key != key || p[0].Takes != 1 || p[0].Recordings != 1 || p[0].Played != 1 || p[0].Photos != 0 {
			t.Fatalf("projected session: %+v", p)
		}
	}
	if p := page(a, ""); len(p) != 1 || p[0].Photos != 1 {
		t.Fatalf("own tray: %+v", p)
	}
	nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility)
 VALUES(?,?,'middag',?,?,1,'draft','private')`, ws, day, ev, owner)
	checkAt(a, loose, key, key, key, loose)
	checkAt(b, loose, key, key, key, loose)
	recorded(b, true)
	if p := eventPlayed(t, b, ev); p == nil || len(p.Items) != 1 {
		t.Fatal("missing automatic play")
	}
	// Address matching (a part, a unique day) ended with nights: what a
	// losse opname joins is TestLooseJoinsSoleAfspraak's.
}

// S96 Q1 (leader 23 Dec 2026): a losse opname joins the only confirmed
// afspraak of its day part when that afspraak is planned or moved there;
// with two afspraken it stays loose, and one taken loose stays loose.
func TestLooseJoinsSoleAfspraak(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Samen")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	rec := func(day string) {
		nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state,visibility,kind,chapters_json)
 VALUES(?,?,'avond',?,1,'published','band','session','[]')`, ws, day, meID(a))
	}
	home := func(day string) (loose, event int) {
		t.Helper()
		var p store.NightIndexPage
		want(t, b.do("GET", "/api/nights?today=2026-12-20&limit=50", nil, &p), 200)
		for _, r := range p.Past {
			if r.Day == day && r.Recordings > 0 {
				if r.Event != 0 {
					event++
				} else {
					loose++
				}
			}
		}
		return
	}
	plan := func(day string) int64 {
		var ev struct{ ID, Rev int64 }
		if code := a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "state": "bevestigd"}, &ev); code != 201 && code != 200 {
			t.Fatalf("plan %s = %d", day, code)
		}
		return ev.ID
	}
	rec("2026-12-10")
	if l, e := home("2026-12-10"); l != 1 || e != 0 {
		t.Fatalf("before the afspraak: loose %d, event %d", l, e)
	}
	ev := plan("2026-12-10")
	if l, e := home("2026-12-10"); l != 0 || e != 1 {
		t.Fatalf("planned afterwards, the recording joins it: loose %d, event %d", l, e)
	}
	// Loshalen keeps it loose, also when the afspraak is saved again.
	var pg store.NightPage
	want(t, b.do("GET", "/api/nights/afspraak/"+itoa(ev), nil, &pg), 200)
	if len(pg.Merged) != 1 {
		t.Fatalf("merged: %+v", pg.Merged)
	}
	want(t, b.do("POST", "/api/nights/"+itoa(pg.Merged[0].ID)+"/unmerge", map[string]any{"base": pg.Merged[0].Rev}, nil), 200)
	var cur struct{ Rev int64 }
	a.do("GET", "/api/planner/events/"+itoa(ev), nil, &cur)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev), map[string]any{"day": "2026-12-11", "part": "avond", "kind": "repetitie", "rev": cur.Rev}, nil), 200)
	a.do("GET", "/api/planner/events/"+itoa(ev), nil, &cur)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev), map[string]any{"day": "2026-12-10", "part": "avond", "kind": "repetitie", "rev": cur.Rev}, nil), 200)
	if l, _ := home("2026-12-10"); l != 1 {
		t.Fatalf("taken loose, it stays loose: loose %d", l)
	}
	// Two afspraken that evening: nothing joins.
	rec("2026-12-12")
	home("2026-12-12")
	nightExec(t, st, `INSERT INTO events(workspace_id,day,part,kind,place,state) VALUES(?,'2026-12-12','avond','repetitie','Hal','bevestigd')`, ws)
	plan("2026-12-12")
	if l, _ := home("2026-12-12"); l != 1 {
		t.Fatalf("two afspraken: loose %d", l)
	}
}

// The Sessies timeline: faces of who said "kan", the songs played and a
// waveform thumbnail of a whole recording the viewer sees; ?key= narrows
// to one night (the Afronden checklist). Another member's private round
// never lends its waveform.
func TestNightIndexTimeline(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De sluis")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	A, B := meID(a), meID(b)
	ev := nightExec(t, st, `INSERT INTO events(workspace_id,day,part,kind,place,state) VALUES(?,'2026-12-10','avond','repetitie','Hal','bevestigd')`, ws)
	nightExec(t, st, `INSERT INTO events(workspace_id,day,part,kind,place,state) VALUES(?,'2026-12-03','avond','repetitie','Hal','bevestigd')`, ws)
	nightExec(t, st, "INSERT INTO availability(workspace_id,member_id,day,part,answer) VALUES(?,?,'2026-12-10','avond','kan')", ws, A)
	nightExec(t, st, "INSERT INTO availability(workspace_id,member_id,day,part,answer) VALUES(?,?,'2026-12-10','avond','kan')", ws, B)
	nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility,duration,peaks_json,chapters_json)
 VALUES(?,'2026-12-10','avond',?,?,1,'published','private',99,'[-100,100,-100,100]','[]')`, ws, ev, A)
	key := store.NightKey("2026-12-10", "avond", ev)
	one := func(c *client) store.NightIndexRow {
		t.Helper()
		var p store.NightIndexPage
		want(t, c.do("GET", "/api/sessions?today=2026-12-17&key="+key, nil, &p), 200)
		if len(p.Past) != 1 || p.Past[0].Key != key {
			t.Fatalf("one night: %+v", p)
		}
		return p.Past[0]
	}
	if r := one(b); r.Thumb != nil || !slices.Equal(r.Faces, []store.NightFace{{ID: A, Name: "Anna"}, {ID: B, Name: "Bas"}}) {
		t.Fatalf("private round lent its waveform, or faces wrong: %+v", r)
	}
	if r := one(a); len(r.Thumb) != 2 {
		t.Fatalf("own round: %+v", r)
	}
	nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility,duration,peaks_json,chapters_json)
 VALUES(?,'2026-12-10','avond',?,?,1,'published','band',60,'[0,10,0,50,0,100,0,0]','[{"id":"a","title":"Blauwe lucht"}]')`, ws, ev, A)
	if r := one(b); !slices.Equal(r.Thumb, []int{9, 49, 99, 0}) || len(r.Songs) != 1 || r.Songs[0].Title != "Blauwe lucht" {
		t.Fatalf("band recording: %+v", r)
	}
	want(t, b.do("GET", "/api/sessions?key=nope", nil, nil), 400)
	var all store.NightIndexPage
	want(t, b.do("GET", "/api/sessions?today=2026-12-17", nil, &all), 200)
	if len(all.Past) != 2 || all.Past[1].Faces != nil || all.Past[1].Thumb != nil {
		t.Fatalf("whole index: %+v", all)
	}
}

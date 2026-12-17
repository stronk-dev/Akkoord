package server

import (
	"context"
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
	want(t, a.do("GET", route+"&open=yes", nil, nil), 400)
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
	if p := list(b, "&place=pak&who=bas&open=1"); len(p.Past) != 1 || !eq(p.Past[0].Open, "gespeeld", "notities") {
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
	exec("UPDATE members SET tier='aanhang' WHERE id=?", C)
	want(t, c.do("GET", route, nil, nil), 403)
}

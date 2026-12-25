package server

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Compleet asks who a date waits for: every lid, and an invaller only when
// the band asked them for that date (a leerlijst for it, the evening's own
// Bezetting, or the event they planned). A found substitute counts with
// their instrument. The planner gets the facts; quorum.ts decides.
func TestPlannerAsksAndReadiness(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	v, w := joined(t, ts, st, ws, "Vera"), joined(t, ts, st, ws, "Wim")
	setTierDB(t, st, v, store.TierInvaller)
	setTierDB(t, st, w, store.TierInvaller)
	day := time.Now().AddDate(0, 0, 4).Format(time.DateOnly)
	ev := mkEvent(t, a, day, "avond", "optreden")
	if _, err := st.DB.Exec(`UPDATE events SET state = 'bevestigd' WHERE id = ?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	// A second lid who can: a band's only lid counts as covered (E95), and
	// this test is about who else the date waits for.
	b := joined(t, ts, st, ws, "Bas")
	want(t, b.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	plan := func() store.Planner {
		var p store.Planner
		want(t, a.do("GET", "/api/planner?from="+day+"&to="+day, nil, &p), 200)
		return p
	}
	open := func() int {
		var out struct{ Ready *store.Readiness }
		want(t, a.do("GET", "/api/band/klaar", nil, &out), 200)
		if out.Ready == nil || out.Ready.Event.ID != ev.ID {
			t.Fatalf("readiness for the wrong event: %+v", out.Ready)
		}
		return out.Ready.Avail.Open
	}

	p := plan()
	tiers := map[string]string{}
	for _, m := range p.Members {
		tiers[m.Name] = m.Tier
	}
	if tiers["Anna"] != store.TierLid || tiers["Bas"] != store.TierLid || tiers["Vera"] != store.TierInvaller || tiers["Wim"] != store.TierInvaller {
		t.Fatalf("tiers = %v", tiers)
	}
	if len(p.Events) != 1 || len(p.Events[0].Asked) != 0 || len(p.Events[0].Subs) != 0 {
		t.Fatalf("nobody asked yet: %+v", p.Events)
	}
	if n := open(); n != 1 {
		t.Fatalf("Klaar voor waits for %d people, want only the lid", n)
	}

	vid, wid := memberID(t, v), memberID(t, w)
	if _, err := st.DB.Exec(`INSERT INTO learn_lists(workspace_id, member_id, event_id, created_at) VALUES (?,?,?,1)`, ws, vid, ev.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO invaller_requests(workspace_id, event_id, kind, instrument, region, day, part, state, created_at)
		VALUES (?,?,'invaller','Basgitaar','nl-ut',?,'avond','found',1)`, ws, ev.ID, day); err != nil {
		t.Fatal(err)
	}
	song, _ := mkSong(t, a, "Title: Zomerregen\n\n[Refrein]\nAm G\n")
	body := fmt.Sprintf(`[{"key":"toetsen","label":"Toetsen","instrument":"toetsen","state":"assigned","players":[{"id":%d}]}]`, wid)
	if _, err := st.DB.Exec(`INSERT INTO song_role_revisions(workspace_id, song_id, event_id, author_id, base, part_key, body) VALUES (?,?,?,?,'','toetsen',?)`,
		ws, song, ev.ID, memberID(t, a), body); err != nil {
		t.Fatal(err)
	}
	p = plan()
	e := p.Events[0]
	if !slices.Contains(e.Asked, vid) || !slices.Contains(e.Asked, wid) || len(e.Asked) != 2 {
		t.Fatalf("asked = %v, want Vera (leerlijst) and Wim (Bezetting)", e.Asked)
	}
	if !slices.Equal(e.Subs, []string{"basgitaar"}) {
		t.Fatalf("subs = %v", e.Subs)
	}
	if n := open(); n != 3 {
		t.Fatalf("Klaar voor waits for %d people, want the lid and both asked invallers", n)
	}

	var set struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Avond", "items": []map[string]int64{{"song": song}, {"song": song}}}, &set), 201)
	if _, err := st.DB.Exec("UPDATE events SET setlist_id=? WHERE id=?", set.ID, ev.ID); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid, "song": song}, nil), 204)
	link := "/api/planner?from=" + day + "&to=" + day + "&upcoming=1"
	for _, who := range []*client{a, v, w} {
		var got struct{ Gigs map[int64]store.GigProgress }
		want(t, who.do("GET", link, nil, &got), 200)
		g := got.Gigs[ev.ID]
		if g.Total != 1 || (who == v) != (g.ToLearn != nil) || (who == v && *g.ToLearn != 1) {
			t.Fatalf("set totals or private learning progress: %+v", g)
		}
	}
	setTierDB(t, st, w, store.TierAanhang)
	if _, body := raw(t, w, link); strings.Contains(body, `"gigs"`) {
		t.Fatal("fan received player readiness")
	}

}

// A2 BC-19: a picked scene sub fills the part by name on the date. The
// planner carries the name next to the instrument (sub_names, same order);
// aanhang never get either.
func TestSceneSubByName(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Elders")
	a := joined(t, ts, st, ws, "Anna")
	fan := joined(t, ts, st, ws, "Fenna")
	setTierDB(t, st, fan, store.TierAanhang)
	sub := joined(t, ts, st, other, "Sanne")
	day := time.Now().AddDate(0, 0, 4).Format(time.DateOnly)
	ev := mkEvent(t, a, day, "avond", "optreden")
	if _, err := st.DB.Exec(`UPDATE events SET state = 'bevestigd' WHERE id = ?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	res, err := st.DB.Exec(`INSERT INTO invaller_requests(workspace_id, event_id, kind, instrument, region, day, part, state, created_at)
		VALUES (?,?,'invaller','Basgitaar','nl-ut',?,'avond','found',1)`, ws, ev.ID, day)
	if err != nil {
		t.Fatal(err)
	}
	req, _ := res.LastInsertId()
	if _, err := st.DB.Exec(`INSERT INTO invaller_asks(request_id, account_id, answer, answered_at, picked, picked_by) VALUES (?,?,'kan',1,1,?)`,
		req, accountOf(t, sub), memberID(t, a)); err != nil {
		t.Fatal(err)
	}
	var p store.Planner
	want(t, a.do("GET", "/api/planner?from="+day+"&to="+day, nil, &p), 200)
	if len(p.Events) != 1 || !slices.Equal(p.Events[0].Subs, []string{"basgitaar"}) || !slices.Equal(p.Events[0].SubNames, []string{"Sanne"}) {
		t.Fatalf("subs %v names %v, want basgitaar by Sanne", p.Events[0].Subs, p.Events[0].SubNames)
	}
	if _, body := raw(t, fan, "/api/planner?from="+day+"&to="+day); strings.Contains(body, "Sanne") || strings.Contains(body, "sub_names") {
		t.Fatal("aanhang received the sub's name")
	}
}

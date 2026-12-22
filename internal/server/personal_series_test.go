package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A host without a band runs a vaste avond too (E60 review): the same
// Herhalen in the one form, the same follow button for a musician, the same
// weekly question in the bell, under the host's own name.
func TestPersonalJamSeries(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	a, _ := st.CreateWorkspace(ctx, "De Maan")
	b, _ := st.CreateWorkspace(ctx, "De Zon")
	host := joined(t, ts, st, a, "Iris")
	guest := joined(t, ts, st, b, "Bo")
	want(t, host.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Iris", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	endMembership(t, st, host)
	trusted(t, st, host, guest)
	now := time.Now()
	day := now.Format(time.DateOnly)
	data := map[string]any{"visibility": "hub", "day": day, "part": "avond", "start": "20:00", "region": "utrecht", "venue": "Het Podium", "city": "Zeist",
		"kind": "open", "instruments": map[string]int{"bas": 1}, "monthly_count": 3}
	// Only a jam repeats, as for a band.
	want(t, host.do("POST", "/api/scene/avonden", data, nil), 400)
	data["kind"] = "jam"
	data["monthly_count"] = 13
	want(t, host.do("POST", "/api/scene/avonden", data, nil), 400)
	data["monthly_count"] = 3
	var e store.SceneEvent
	want(t, host.do("POST", "/api/scene/avonden", data, &e), 201)
	if e.Series == nil || e.Band != 0 || e.BandName != "Iris" {
		t.Fatalf("first date %+v", e)
	}
	var n, owners int
	if err := st.DB.QueryRow(`SELECT count(*), count(DISTINCT e.owner_account) FROM events e JOIN event_series s ON s.id=e.series_id
        WHERE s.workspace_id IS NULL AND s.owner_account=e.owner_account AND e.venue='Het Podium' AND e.city='Zeist' AND e.host_name='Iris'`).Scan(&n, &owners); err != nil || n != 3 || owners != 1 {
		t.Fatalf("dates %d owners %d %v", n, owners, err)
	}
	path := "/api/scene/events/" + itoa(e.ID)
	follow := func(c *client, on bool, code int) {
		t.Helper()
		want(t, c.do("PUT", path+"/series-follow", map[string]bool{"on": on}, nil), code)
	}
	follow(host, true, 403)
	follow(guest, true, 200)
	var agenda struct{ Items []store.AgendaItem }
	want(t, guest.do("GET", "/api/scene/agenda", nil, &agenda), 200)
	if len(agenda.Items) != 3 {
		t.Fatalf("agenda %+v", agenda.Items)
	}
	for _, it := range agenda.Items {
		if it.Series == nil || !it.Series.Following || it.BandName != "Iris" {
			t.Fatalf("series item %+v", it)
		}
	}
	var ns []store.BandNotice
	var counts struct{ Notices int }
	if guest.do("GET", "/api/convs/counts", nil, &counts) != 200 || counts.Notices != 1 || guest.do("GET", "/api/notices", nil, &ns) != 200 || len(ns) != 1 || ns[0].What != "series" || ns[0].Event != e.ID {
		t.Fatalf("weekly question %+v", ns)
	}
	// The host edits one date afterwards; Herhalen is not offered twice.
	p, _, _ := sceneOf(t, host, e.ID)
	edit := map[string]any{"visibility": "hub", "region": "utrecht", "venue": "Het Podium", "city": "Zeist", "kind": "jam", "rev": p.Event.Rev, "scene_rev": p.Event.SceneRev, "monthly_count": 2}
	want(t, host.do("PUT", "/api/scene/avonden/"+itoa(e.ID), edit, nil), 409)
	// An existing single evening becomes a vaste avond from its own form.
	data["monthly_count"] = 0
	data["day"] = now.AddDate(0, 0, 1).Format(time.DateOnly)
	var single store.SceneEvent
	want(t, host.do("POST", "/api/scene/avonden", data, &single), 201)
	edit["rev"], edit["scene_rev"], edit["day"] = single.Rev, single.SceneRev, single.Day
	var made store.SceneEvent
	want(t, host.do("PUT", "/api/scene/avonden/"+itoa(single.ID), edit, &made), 200)
	if made.Series == nil {
		t.Fatalf("single evening did not become a series %+v", made)
	}
	// Deleting the account takes the schedule with it.
	if _, err := st.DB.Exec("DELETE FROM accounts WHERE id=?", accountOf(t, host)); err != nil {
		t.Fatal(err)
	}
	if err := st.DB.QueryRow("SELECT count(*) FROM event_series").Scan(&n); err != nil || n != 0 {
		t.Fatalf("series left %d %v", n, err)
	}
}

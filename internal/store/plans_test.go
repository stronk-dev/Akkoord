package store

import (
	"database/sql"
	"errors"
	"testing"
	"time"
)

func TestPlanDefaultsAndPeriod(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	now := time.Unix(1_800_000_000, 0)
	s.Now = func() time.Time { return now }
	check(s.SavePlan(ctx, CLI, Plan{Key: "proef", Rank: 30, Label: "Proef", Parts: "off", Offered: false}))
	check(s.SavePlan(ctx, CLI, Plan{Key: "plus", Rank: 10, Label: "Plus", Parts: "auto", Video: true, StorageMB: 100, Description: "Meer opslag. Zie de site van de beheerder.", Offered: true}))

	// The default plan reaches new bands and cannot be deleted meanwhile.
	if s.DefaultPlan(ctx) != BasePlan {
		t.Fatal("default", s.DefaultPlan(ctx))
	}
	key := "proef"
	check(s.SetPlanDefaults(ctx, CLI, &key, nil))
	ws, err := s.CreateWorkspace(ctx, "Nieuwe band")
	check(err)
	if l, _ := s.BandLimits(ctx, ws); l.Plan.Key != "proef" {
		t.Fatal("new band plan", l.Plan.Key)
	}
	check(s.SavePlan(ctx, CLI, Plan{Key: "leeg", Parts: "off"}))
	leeg := "leeg"
	check(s.SetPlanDefaults(ctx, CLI, &leeg, nil))
	if err := s.DeletePlan(ctx, CLI, "leeg"); !errors.Is(err, ErrPlanInUse) {
		t.Fatal("deleted the default plan", err)
	}
	if missing := "nope"; !errors.Is(s.SetPlanDefaults(ctx, CLI, &missing, nil), ErrPlan) {
		t.Fatal("unknown default accepted")
	}

	// A band asks for an offered plan; one open request at a time.
	m := Member{ID: 1, DisplayName: "Anna", Workspace: Workspace{ID: 1}}
	_, err = s.DB.ExecContext(ctx, `INSERT INTO members(id,workspace_id,display_name,tier) VALUES(1,1,'Anna','lid')`)
	check(err)
	if _, err := s.RequestPlan(ctx, m, "proef", ""); !errors.Is(err, ErrPlan) {
		t.Fatal("a plan that is not offered", err)
	}
	id, err := s.RequestPlan(ctx, m, "plus", "We nemen meer op")
	check(err)
	if _, err := s.RequestPlan(ctx, m, "plus", ""); !errors.Is(err, ErrPlanRequestOpen) {
		t.Fatal("second open request", err)
	}
	if s.OpenPlanRequests(ctx) != 1 {
		t.Fatal("queue count")
	}
	until := now.Add(-24 * time.Hour).Unix()
	band, err := s.DecidePlanRequest(ctx, CLI, id, true, "", &until)
	check(err)
	if band != 1 {
		t.Fatal(band)
	}
	// The band's lids hear of the decision; an invaller does not.
	_, err = s.DB.ExecContext(ctx, `INSERT INTO members(id,workspace_id,display_name,tier) VALUES(7,1,'Kees','invaller')`)
	check(err)
	planNotices := func(member int64) []Notice {
		t.Helper()
		ns, err := s.Notices(ctx, Member{ID: member, DisplayName: "x", Workspace: Workspace{ID: 1}})
		check(err)
		var out []Notice
		for _, n := range ns {
			if n.Kind == "plan" {
				out = append(out, n)
			}
		}
		return out
	}
	if ns := planNotices(1); len(ns) != 1 || ns[0].What != "approved" || ns[0].PlanLabel != "Plus" {
		t.Fatalf("decision notice %+v", ns)
	}
	if ns := planNotices(7); len(ns) != 0 {
		t.Fatal("an invaller got a plan notice", ns)
	}
	v, err := s.BandPlanOf(ctx, 1, 0)
	check(err)
	if v.Plan.Key != "plus" || v.Plan.Description == "" || v.Request == nil || v.Request.State != "approved" || v.StorageMax != 100<<20 || v.Until != until {
		t.Fatalf("band view %+v", v)
	}

	// The end date passed: grace, still on plus. Renewing lifts it.
	changed, err := s.ExpirePlans(ctx)
	check(err)
	if len(changed) != 1 || s.BandStatusOf(ctx, 1).State != BandGrace {
		t.Fatal("grace", changed, s.BandStatusOf(ctx, 1))
	}
	if l, _ := s.BandLimits(ctx, 1); l.Plan.Key != "plus" {
		t.Fatal("plan dropped during grace", l.Plan.Key)
	}
	later := now.Add(30 * 24 * time.Hour).Unix()
	check(s.SetPlanUntil(ctx, CLI, 1, &later))
	// A week before the end: one reminder per lid and end date, also when
	// the tick runs again (as after a restart).
	if told, err := s.RemindPlanEnds(ctx); err != nil || len(told) != 0 {
		t.Fatal("reminded a month ahead", told, err)
	}
	soon := now.Add(6 * 24 * time.Hour).Unix()
	check(s.SetPlanUntil(ctx, CLI, 1, &soon))
	for i, want := range []int{1, 0} {
		if told, err := s.RemindPlanEnds(ctx); err != nil || len(told) != want {
			t.Fatal("reminder run", i, told, err)
		}
	}
	if ns := planNotices(1); len(ns) != 2 || ns[0].What != "ending" || ns[0].Day != time.Unix(soon-1, 0).Format(time.DateOnly) {
		t.Fatalf("reminder notice %+v", ns)
	}
	// Renewed: the old reminder says nothing any more.
	check(s.SetPlanUntil(ctx, CLI, 1, &later))
	if ns := planNotices(1); len(ns) != 1 || ns[0].What != "approved" {
		t.Fatalf("stale reminder kept %+v", ns)
	}
	if s.BandStatusOf(ctx, 1).State != BandActive {
		t.Fatal("renewal kept grace")
	}
	check(s.SetPlanUntil(ctx, CLI, 1, &until))
	if _, err := s.ExpirePlans(ctx); err != nil {
		t.Fatal(err)
	}

	// After the grace days: back on basis, active, nothing locked.
	now = now.Add(time.Duration(DefaultGraceDays) * 24 * time.Hour)
	changed, err = s.ExpirePlans(ctx)
	check(err)
	l, _ := s.BandLimits(ctx, 1)
	if len(changed) != 1 || l.Plan.Key != BasePlan || l.Status.State != BandActive {
		t.Fatal("fallback", changed, l)
	}
	var left sql.NullInt64
	check(s.DB.QueryRowContext(ctx, `SELECT plan_until FROM workspaces WHERE id=1`).Scan(&left))
	if left.Valid {
		t.Fatal("period kept after fallback")
	}
	if changed, _ := s.ExpirePlans(ctx); len(changed) != 0 {
		t.Fatal("repeated", changed)
	}
	// A manual read-only stays manual: the period never sets it.
	check(s.SetBandStatus(ctx, CLI, 2, BandStatus{State: BandReadonly}))
	plus := "plus"
	check(s.SetBandPlan(ctx, CLI, 2, plus))
	check(s.SetPlanUntil(ctx, CLI, 2, &until))
	if _, err := s.ExpirePlans(ctx); err != nil {
		t.Fatal(err)
	}
	if st := s.BandStatusOf(ctx, 2); st.State != BandReadonly {
		t.Fatal(st)
	}
}

// Partijen output counts against the band's storage: a full band gets no
// new separation work until it has room again.
func TestPartsWaitForStorage(t *testing.T) {
	ctx := t.Context()
	s, r, _ := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(q string, args ...any) { t.Helper(); _, err := s.DB.ExecContext(ctx, q, args...); check(err) }
	exec(`INSERT INTO members(workspace_id,display_name,tier) VALUES(1,'Anna','lid');
 UPDATE recordings SET uploaded_by=1,duration=10,size=2097152 WHERE workspace_id=1`)
	song, err := s.CreateSong(ctx, 1, 1, "Title: Maanlicht\n[Vers]\nOnder de maan\n")
	check(err)
	exec("UPDATE recordings SET kind='original',song_id=? WHERE id=1", song.ID)
	check(s.SavePlan(ctx, CLI, Plan{Key: "klein", Parts: "auto", StorageMB: 4}))
	check(s.SetBandPlan(ctx, CLI, 1, "klein"))
	exec("DELETE FROM recordings WHERE workspace_id=2") // one band's queue
	r.Kinds = []string{"parts"}
	check(s.SetPartsPolicy(ctx, CLI, 1, "takes", 1, 1))
	if full, err := s.StorageFull(ctx, 1); err != nil || !full {
		t.Fatal("4 MB of recordings on a 4 MB plan", full, err)
	}
	if j, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("parts leased for a full band", j, err)
	}
	check(s.SavePlan(ctx, CLI, Plan{Key: "klein", Parts: "auto", StorageMB: 8}))
	j, err := r.Claim(ctx)
	check(err)
	if j.Kind != "parts" || j.Workspace != 1 {
		t.Fatal(j)
	}
}

func TestPlanOrderAndExpiry(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range []Plan{{Key: "alpha", Rank: 40}, {Key: "delta", Label: "Middle", Rank: 20}, {Key: "plus", Rank: 10}} {
		check(s.SavePlan(ctx, CLI, p))
	}
	check(s.SetBandPlan(ctx, CLI, 1, "alpha"))
	expired := s.clock() - 86400*(DefaultGraceDays+2)
	expire := func(want string) {
		t.Helper()
		check(s.SetPlanUntil(ctx, CLI, 1, &expired))
		v, err := s.BandPlanOf(ctx, 1, 0)
		check(err)
		if v.Fallback != want || v.FallbackLabel == "" {
			t.Fatalf("preview %+v", v)
		}
		_, err = s.ExpirePlans(ctx)
		check(err)
		v, err = s.BandPlanOf(ctx, 1, 0)
		check(err)
		if v.Plan.Key != want || v.Until != 0 {
			t.Fatalf("wanted %s, got %+v", want, v)
		}
	}
	expire("delta")
	expire("plus")
	expire(BasePlan)
	expire(BasePlan)
	check(s.SetBandPlan(ctx, CLI, 1, "alpha"))
	check(s.SetPlanUntil(ctx, CLI, 1, &expired))
	check(s.DeletePlan(ctx, CLI, "delta"))
	expire("plus")
	// An expiry queued before a renewal cannot change the renewed plan.
	later := s.clock() + 86400
	check(s.SetPlanUntil(ctx, CLI, 1, &later))
	check(s.fallBack(ctx, 1, expired))
	v, err := s.BandPlanOf(ctx, 1, 0)
	check(err)
	if v.Until != later || v.Plan.Key != "plus" {
		t.Fatalf("renewal lost %+v", v)
	}
}

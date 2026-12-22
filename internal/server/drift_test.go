package server

import (
	"context"
	"sort"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// quietNotices: the 'stil' notices in c's bell, as the API sends them.
func quietNotices(t *testing.T, c *client) []map[string]any {
	t.Helper()
	var ns []map[string]any
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	var out []map[string]any
	for _, n := range ns {
		if n["kind"] == "stil" {
			out = append(out, n)
		}
	}
	return out
}

// quietExport: the days a quiet notice went out about acct, from their own
// export (bands.json), checking nothing in that row names who got it.
func quietExport(t *testing.T, st *store.Store, acct int64) string {
	t.Helper()
	x, err := st.MyData(context.Background(), acct)
	if err != nil {
		t.Fatal(err)
	}
	rows, _ := x.Docs["memberships"].([]map[string]any)
	got := ""
	for _, r := range rows {
		for k, v := range r {
			if s, ok := v.(string); ok && (strings.Contains(s, "Anna") || strings.Contains(s, "Bram")) {
				t.Fatalf("export names a lid in %s: %v", k, r)
			}
		}
		if d, ok := r["quiet_notices"].(string); ok && d != "" {
			got = d
		}
	}
	return got
}

func quietSubjects(ns []map[string]any) string {
	var names []string
	for _, n := range ns {
		names = append(names, n["subject"].(string))
	}
	sort.Strings(names)
	return strings.Join(names, ",")
}

// Stil geworden (store/drift.go): the six-week clock, one notice per quiet
// spell to the other lids who use the band, never to the member, never
// pushed, gone once the member is back, and a new spell told again.
func TestQuietMember(t *testing.T) {
	ctx := context.Background()
	var now atomic.Int64
	now.Store(time.Now().Unix())
	var srv *server
	ts, st := setupWith(t, withNow(func() time.Time { return time.Unix(now.Load(), 0) }), func(s *server) { srv = s })
	st.Now = srv.st.Now
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	s := joined(t, ts, st, ws, "Sanne")
	k := joined(t, ts, st, ws, "Kees")
	f := joined(t, ts, st, ws, "Fenna")
	id := func(c *client) int64 {
		var me struct{ ID int64 }
		want(t, c.do("GET", "/api/me", nil, &me), 200)
		return me.ID
	}
	sanne, kees, fenna := id(s), id(k), id(f)
	var sanneAcct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, sanne).Scan(&sanneAcct)
	// Kees plays along as invaller without an end date; Fenna is aanhang
	// (she follows, she is not expected to answer).
	if _, err := st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, kees); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, fenna); err != nil {
		t.Fatal(err)
	}
	// Members join "before" the clock starts; their own stamps follow the clock.
	if _, err := st.DB.Exec(`UPDATE members SET created_at = ? WHERE workspace_id = ?`, now.Load()-86400, ws); err != nil {
		t.Fatal(err)
	}
	day := int64(86400)
	open := func(cs ...*client) {
		for _, c := range cs {
			want(t, c.do("GET", "/api/me", nil, nil), 200)
		}
	}
	sweep := func() { srv.runInvallerSweep(ctx) }

	// weekly: the band is in use (DriftAfter counts only then), cs open it
	// about every week for d days.
	weekly := func(d int64, cs ...*client) {
		for ; d > 0; d -= 7 {
			now.Add(min(d, 7) * day)
			open(cs...)
		}
	}

	// 41 days quiet while Anna and Bram use the band: nothing yet.
	weekly(41, a, b)
	sweep()
	if n := quietNotices(t, a); len(n) != 0 {
		t.Fatalf("41 days: %v", n)
	}

	// 43 days: Anna and Bram hear of Sanne and Kees, once; not of Fenna.
	now.Add(2 * day)
	sweep()
	for _, c := range []*client{a, b} {
		ns := quietNotices(t, c)
		if got := quietSubjects(ns); got != "Kees,Sanne" {
			t.Fatalf("lid hears of %q", got)
		}
		for _, n := range ns {
			if n["alert"] != nil {
				t.Fatalf("a quiet notice is never pushed or mailed: %v", n)
			}
			if n["subject"] == "Sanne" && (int64(n["subject_id"].(float64)) != sanne || n["tier"] != "lid" || n["day"] == "") {
				t.Fatalf("notice about Sanne: %v", n)
			}
		}
	}
	// Sanne's own export says a quiet notice went out about her: the day,
	// never who got it.
	first := time.Unix(now.Load(), 0).Format(time.DateOnly)
	if got := quietExport(t, st, sanneAcct); got != first {
		t.Fatalf("Sanne's export: quiet notices %q, want %q", got, first)
	}
	sweep()
	sweep()
	var rows int
	st.DB.QueryRow(`SELECT count(*) FROM notices WHERE kind = 'stil'`).Scan(&rows)
	if rows != 4 {
		t.Fatalf("once per spell: %d notices, want 4", rows)
	}
	// Never to the member: Kees has nothing (asking also opens his band, so he is back).
	if n := quietNotices(t, k); len(n) != 0 {
		t.Fatalf("Kees sees %v", n)
	}
	if got := quietSubjects(quietNotices(t, a)); got != "Sanne" {
		t.Fatalf("Kees opened Akkoord: his notice must go, got %q", got)
	}

	// Sanne answers by an answer link from a mail (no session): she is back,
	// the notice leaves the bell by itself.
	if _, err := st.DB.Exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at) VALUES (?, ?, '2030-01-01', 'avond', 'kan', ?, ?)`, ws, sanne, now.Load(), now.Load()); err != nil {
		t.Fatal(err)
	}
	if n := quietNotices(t, a); len(n) != 0 {
		t.Fatalf("Sanne answered: %v", n)
	}
	sweep()
	if n := quietNotices(t, a); len(n) != 0 {
		t.Fatalf("Sanne answered, no new spell yet: %v", n)
	}
	// A standing weekly answer filling a date is no sign of life.
	if _, err := st.DB.Exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer, weekly, updated_at, confirmed_at) VALUES (?, ?, '2030-02-01', 'avond', 'kan', 1, ?, ?)`, ws, sanne, now.Load()+30*day, now.Load()+30*day); err != nil {
		t.Fatal(err)
	}

	// A new spell, 43 days later: told again, to Anna only (Bram did not use
	// the band in those six weeks, so he is quiet himself).
	weekly(43, a)
	sweep()
	if got := quietSubjects(quietNotices(t, a)); got != "Bram,Kees,Sanne" {
		t.Fatalf("second spell: Anna hears of %q", got)
	}
	var toBram int
	st.DB.QueryRow(`SELECT count(*) FROM notices n JOIN members m ON m.id = n.member_id WHERE n.kind = 'stil' AND m.display_name = 'Bram'`).Scan(&toBram)
	if toBram != 2 {
		t.Fatalf("Bram, quiet himself, got %d notices, want only the first two", toBram)
	}
	second := time.Unix(now.Load(), 0).Format(time.DateOnly)
	if got := quietExport(t, st, sanneAcct); got != first+", "+second {
		t.Fatalf("Sanne's export after two spells: %q", got)
	}

	// An invaller past their end date (before the sweep ends the period) and
	// a member In memoriam never count.
	st.DB.Exec(`DELETE FROM notices WHERE kind = 'stil'`)
	st.DB.Exec(`UPDATE members SET drift_noticed_at = NULL`)
	yesterday := time.Unix(now.Load()-day, 0).Format(time.DateOnly)
	st.DB.Exec(`UPDATE members SET invaller_until = ? WHERE id = ?`, yesterday, kees)
	st.DB.Exec(`INSERT INTO memoriam(workspace_id, member_id, prev_tier, asked_at, set_at) VALUES (?, ?, 'lid', ?, ?)`, ws, sanne, now.Load(), now.Load())
	told, err := st.RemindQuiet(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got := quietSubjects(quietNotices(t, a)); got != "Bram" || len(told) != 1 {
		t.Fatalf("past end date / In memoriam: Anna hears of %q (%d told)", got, len(told))
	}
	// A lowered tier ends it too: Bram aanhang, the notice goes.
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Bram'`)
	if n := quietNotices(t, a); len(n) != 0 {
		t.Fatalf("Bram is aanhang now: %v", n)
	}
	_ = store.DriftAfter
}

// The six weeks count only while the band is in use: after a whole-band
// pause (nobody opened Akkoord), the clock starts again when the band is
// opened again, so a summer break tells nobody about anybody.
func TestQuietBandPause(t *testing.T) {
	ctx := context.Background()
	var now atomic.Int64
	now.Store(time.Now().Unix())
	var srv *server
	ts, st := setupWith(t, withNow(func() time.Time { return time.Unix(now.Load(), 0) }), func(s *server) { srv = s })
	st.Now = srv.st.Now
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	joined(t, ts, st, ws, "Sanne")
	if _, err := st.DB.Exec(`UPDATE members SET created_at = ? WHERE workspace_id = ?`, now.Load()-86400, ws); err != nil {
		t.Fatal(err)
	}
	day := int64(86400)
	sweep := func() { srv.runInvallerSweep(ctx) }
	open := func() { want(t, a.do("GET", "/api/me", nil, nil), 200) }

	// A summer break: nobody opens the band for 90 days. Anna comes back.
	now.Add(90 * day)
	open()
	sweep()
	if n := quietNotices(t, a); len(n) != 0 {
		t.Fatalf("back from a pause: %v", n)
	}
	// 41 days of use after the pause (Anna opens it weekly): still nothing.
	for _, d := range []int64{7, 7, 7, 7, 7, 6} {
		now.Add(d * day)
		open()
	}
	sweep()
	if n := quietNotices(t, a); len(n) != 0 {
		t.Fatalf("41 days after the pause: %v", n)
	}
	// Six weeks of use since the band came back: Anna hears of Sanne, with
	// the day Sanne really last showed a sign of life.
	now.Add(2 * day)
	open()
	sweep()
	ns := quietNotices(t, a)
	if got := quietSubjects(ns); got != "Sanne" {
		t.Fatalf("six weeks in use: %q", got)
	}
	if want := time.Unix(now.Load()-(90+43)*day, 0).Format(time.DateOnly); ns[0]["day"] != want {
		t.Fatalf("since %v, want %s", ns[0]["day"], want)
	}
}

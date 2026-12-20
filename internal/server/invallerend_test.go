package server

import (
	"context"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// invallerClock: a server whose clock the test moves, and the server itself
// (to run the sweep and look at open streams).
func invallerClock(t *testing.T, start time.Time) (*client, *server, *atomic.Int64, func(*client, string, store.InvallerEnd) int64, *store.Store) {
	t.Helper()
	var now atomic.Int64
	now.Store(start.Unix())
	var srv *server
	ts, st := setupWith(t, withNow(func() time.Time { return time.Unix(now.Load(), 0) }), func(s *server) { srv = s })
	st.Now = srv.st.Now
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	// invite: Anna invites nb as invaller with end e; nb joins.
	invite := func(nb *client, name string, e store.InvallerEnd) int64 {
		t.Helper()
		var link struct{ Token, Until, After string }
		want(t, a.do("POST", "/api/invites", map[string]string{"tier": "invaller", "until": e.Until, "after": e.After}, &link), 200)
		if link.Until != e.Until {
			t.Fatalf("invite until = %q, want %q", link.Until, e.Until)
		}
		var info store.InviteInfo
		want(t, nb.do("GET", "/api/invites/"+link.Token, nil, &info), 200)
		if info.Until != e.Until || (e.Until != "" && info.After == "") {
			t.Fatalf("invite lookup = %+v", info)
		}
		p, path := requestJoin(t, a, nb, link.Token, name)
		want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
		want(t, nb.do("POST", "/api/claim", p, nil), 200)
		var me struct{ ID int64 }
		want(t, nb.do("GET", "/api/me", nil, &me), 200)
		return me.ID
	}
	return a, srv, &now, invite, st
}

func at(s string) time.Time {
	d, err := time.ParseInLocation("2006-01-02 15:04:05", s, time.Local)
	if err != nil {
		panic(err)
	}
	return d
}

func membersOf(t *testing.T, c *client) map[int64]store.Member {
	t.Helper()
	var ms []store.Member
	want(t, c.do("GET", "/api/members", nil, &ms), 200)
	out := map[int64]store.Member{}
	for _, m := range ms {
		out[m.ID] = m
	}
	return out
}

func invallerNotices(t *testing.T, c *client) []store.Notice {
	t.Helper()
	var ns []store.Notice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	var out []store.Notice
	for _, n := range ns {
		if n.Kind == "invaller" {
			out = append(out, n)
		}
	}
	return out
}

func streamTier(srv *server, member int64) string {
	srv.streams.mu.Lock()
	defer srv.streams.mu.Unlock()
	for c := range srv.streams.conns {
		if c.pres.Member == member {
			return c.tier
		}
	}
	return ""
}

// An invaller invited until a date: who sees the date, the notices three
// days before (once, to the invaller and the lids), moving the date, the
// end at midnight in server time (on the next request, before any sweep),
// the open stream's tier, and oud-lid through the Overdracht.
func TestInvallerUntilADate(t *testing.T) {
	a, srv, now, invite, st := invallerClock(t, at("2027-03-10 12:00:00"))
	ctx := context.Background()

	// A date in the past or a broken one is refused; no date is fine.
	want(t, a.do("POST", "/api/invites", map[string]string{"tier": "invaller", "until": "2027-03-09"}, nil), 400)
	want(t, a.do("POST", "/api/invites", map[string]string{"tier": "invaller", "until": "2027-02-30"}, nil), 400)

	j := newClient(t, a.url)
	jesse := invite(j, "Jesse", store.InvallerEnd{Until: "2027-03-20"})
	if got := tierOf(t, j); got != store.TierInvaller {
		t.Fatalf("Jesse tier = %q", got)
	}
	k := newClient(t, a.url)
	kees := invite(k, "Kees", store.InvallerEnd{}) // no end date: nothing changes
	// The lid sees the date; the invaller sees their own; another invaller not.
	if m := membersOf(t, a)[jesse]; m.InvallerUntil != "2027-03-20" || m.InvallerAfter != "aanhang" {
		t.Fatalf("lid sees %+v", m)
	}
	if m := membersOf(t, j)[jesse]; m.InvallerUntil != "2027-03-20" {
		t.Fatalf("Jesse sees %+v", m)
	}
	if m := membersOf(t, k)[jesse]; m.InvallerUntil != "" {
		t.Fatalf("Kees sees Jesse's date: %+v", m)
	}
	if m := membersOf(t, a)[kees]; m.InvallerUntil != "" {
		t.Fatalf("Kees has a date: %+v", m)
	}
	// Only a lid sets it; only on an invaller.
	want(t, j.do("PUT", "/api/members/"+itoa(jesse)+"/invaller", store.InvallerEnd{Until: "2027-04-01"}, nil), 403)
	var me struct{ ID int64 }
	a.do("GET", "/api/me", nil, &me)
	want(t, a.do("PUT", "/api/members/"+itoa(me.ID)+"/invaller", store.InvallerEnd{Until: "2027-04-01"}, nil), 409)

	// Jesse's page is open: its stream carries the tier.
	sse, stop := context.WithCancel(ctx)
	defer stop()
	go func() {
		req, _ := http.NewRequestWithContext(sse, "GET", j.url+"/api/live", nil)
		if res, err := j.c.Do(req); err == nil {
			defer res.Body.Close()
			buf := make([]byte, 512)
			for {
				if _, err := res.Body.Read(buf); err != nil {
					return
				}
			}
		}
	}()
	for i := 0; streamTier(srv, jesse) == "" && i < 100; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if got := streamTier(srv, jesse); got != store.TierInvaller {
		t.Fatalf("stream tier = %q", got)
	}

	// Four days before: nothing yet. Three days before: once each.
	now.Store(at("2027-03-16 23:59:59").Unix())
	srv.runInvallerSweep(ctx)
	if ns := invallerNotices(t, j); len(ns) != 0 {
		t.Fatalf("notice four days before: %+v", ns)
	}
	now.Store(at("2027-03-17 00:00:00").Unix())
	srv.runInvallerSweep(ctx)
	srv.runInvallerSweep(ctx)
	ns := invallerNotices(t, j)
	if len(ns) != 1 || ns[0].What != "self" || ns[0].Day != "2027-03-20" || ns[0].Tier != store.TierAanhang {
		t.Fatalf("Jesse's notices = %+v", ns)
	}
	ns = invallerNotices(t, a)
	if len(ns) != 1 || ns[0].What != "member" || ns[0].Subject != "Jesse" {
		t.Fatalf("lid's notices = %+v", ns)
	}
	if ns := invallerNotices(t, k); len(ns) != 0 {
		t.Fatalf("another invaller got a notice: %+v", ns)
	}

	// The lid extends: the old notice says nothing any more; the new date
	// reminds again three days before.
	want(t, a.do("PUT", "/api/members/"+itoa(jesse)+"/invaller", store.InvallerEnd{Until: "2027-03-25"}, nil), 200)
	if ns := invallerNotices(t, a); len(ns) != 0 {
		t.Fatalf("stale notice after extending: %+v", ns)
	}
	now.Store(at("2027-03-22 08:00:00").Unix())
	srv.runInvallerSweep(ctx)
	if ns := invallerNotices(t, j); len(ns) != 1 || ns[0].Day != "2027-03-25" {
		t.Fatalf("notice for the new date = %+v", ns)
	}

	// The last day still counts, to the second.
	now.Store(at("2027-03-25 23:59:59").Unix())
	want(t, j.do("GET", "/api/songs", nil, nil), 200)
	if got := tierOf(t, j); got != store.TierInvaller {
		t.Fatalf("on the last day: %q", got)
	}
	// At midnight in server time the next request already has the new
	// tier, before any sweep; the open stream follows.
	now.Store(at("2027-03-26 00:00:00").Unix())
	want(t, j.do("GET", "/api/songs", nil, nil), 403)
	if got := tierOf(t, j); got != store.TierAanhang {
		t.Fatalf("after the end date: %q", got)
	}
	if got := streamTier(srv, jesse); got != store.TierAanhang {
		t.Fatalf("stream tier after the end = %q", got)
	}
	if m := membersOf(t, a)[jesse]; m.InvallerUntil != "" || m.Tier != store.TierAanhang {
		t.Fatalf("after the end the lid sees %+v", m)
	}
	// The reminder is gone; the lids get one "is nu aanhang", the ex-invaller none.
	srv.runInvallerSweep(ctx)
	ns = invallerNotices(t, a)
	if len(ns) != 1 || ns[0].What != "ended" || ns[0].Subject != "Jesse" || ns[0].Tier != store.TierAanhang || ns[0].Day != "2027-03-25" {
		t.Fatalf("lid's notices after the end: %+v", ns)
	}
	if ns := invallerNotices(t, j); len(ns) != 0 {
		t.Fatalf("ex-invaller's notices after the end: %+v", ns)
	}

	// Kees gets a date later, on the member, and becomes oud-lid: through the
	// Overdracht (the sweep), with the afscheid and no band material.
	want(t, a.do("PUT", "/api/members/"+itoa(kees)+"/invaller", store.InvallerEnd{Until: "2027-03-27", After: "oud-lid"}, nil), 200)
	if m := membersOf(t, a)[kees]; m.InvallerUntil != "2027-03-27" || m.InvallerAfter != "oud-lid" {
		t.Fatalf("Kees's date = %+v", m)
	}
	// Notified at once: the date is within three days.
	if ns := invallerNotices(t, k); len(ns) != 1 || ns[0].Tier != store.TierOudLid {
		t.Fatalf("Kees's notices = %+v", ns)
	}
	now.Store(at("2027-03-28 00:00:30").Unix())
	srv.runInvallerSweep(ctx)
	if tier, _ := st.TierOf(ctx, kees); tier != store.TierOudLid {
		t.Fatalf("Kees after the end = %q", tier)
	}
	want(t, k.do("GET", "/api/songs", nil, nil), 403)
	want(t, k.do("GET", "/api/afscheid", nil, nil), 200)
	var done int
	st.DB.QueryRow(`SELECT count(*) FROM departures WHERE member_id=? AND done_at IS NOT NULL AND prev_tier='invaller'`, kees).Scan(&done)
	if done != 1 {
		t.Fatalf("Kees's departures = %d", done)
	}
	// Nothing changes on another sweep.
	if ended, err := st.ExpireInvallers(ctx); err != nil || len(ended) != 0 {
		t.Fatalf("second sweep = %v %v", ended, err)
	}
	// The lid now has both ends, once each.
	ns = invallerNotices(t, a)
	if len(ns) != 2 || ns[0].Subject != "Kees" || ns[0].Tier != store.TierOudLid || ns[0].What != "ended" || ns[1].Subject != "Jesse" {
		t.Fatalf("lid's end notices = %+v", ns)
	}
}

// Raising an invaller drops their end date: lowering them again later never
// revives it.
func TestInvallerEndDropsWithTheTier(t *testing.T) {
	a, _, _, invite, _ := invallerClock(t, at("2027-03-10 12:00:00"))
	j := newClient(t, a.url)
	jesse := invite(j, "Jesse", store.InvallerEnd{Until: "2027-03-12"})
	want(t, a.do("PUT", "/api/members/"+itoa(jesse)+"/tier", map[string]string{"tier": "lid"}, nil), 200)
	want(t, a.do("PUT", "/api/members/"+itoa(jesse)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	if m := membersOf(t, a)[jesse]; m.InvallerUntil != "" {
		t.Fatalf("date after raising and lowering: %+v", m)
	}
	// Aanhang and lid invites carry no date.
	var link struct{ Until string }
	want(t, a.do("POST", "/api/invites", map[string]string{"tier": "aanhang", "until": "2027-03-12"}, &link), 200)
	if link.Until != "" {
		t.Fatalf("aanhang invite until = %q", link.Until)
	}
}

// An invaller whose date passed (now aanhang) and who is raised to invaller
// again a year later plays along without an end date: the old date never
// sends them back to aanhang. The same holds through oud-lid.
func TestInvallerEndNeverRevives(t *testing.T) {
	a, srv, now, invite, st := invallerClock(t, at("2027-03-10 12:00:00"))
	ctx := context.Background()
	j := newClient(t, a.url)
	jesse := invite(j, "Jesse", store.InvallerEnd{Until: "2027-03-12"})
	now.Store(at("2027-03-13 00:00:30").Unix())
	srv.runInvallerSweep(ctx)
	if got := tierOf(t, j); got != store.TierAanhang {
		t.Fatalf("after the end: %q", got)
	}
	now.Store(at("2028-03-01 12:00:00").Unix())
	want(t, a.do("PUT", "/api/members/"+itoa(jesse)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	var until any
	st.DB.QueryRow(`SELECT invaller_until FROM members WHERE id=?`, jesse).Scan(&until)
	if until != nil {
		t.Fatalf("old end date kept: %v", until)
	}
	now.Store(at("2028-03-01 12:01:30").Unix())
	srv.runInvallerSweep(ctx)
	want(t, j.do("GET", "/api/songs", nil, nil), 200)
	if got := tierOf(t, j); got != store.TierInvaller {
		t.Fatalf("raised again, then swept: %q", got)
	}
}

// With "Een tweede lid keurt goed": an invaller who waits past the last day
// of their invite and is then approved plays along without that old date
// (it would send them to aanhang at the next sweep).
func TestInvallerApprovedAfterTheDate(t *testing.T) {
	a, srv, now, invite, st := invallerClock(t, at("2027-03-10 12:00:00"))
	ctx := context.Background()
	b := newClient(t, a.url)
	if got := inviteAs(t, a, a, b, "lid", "Bas"); got != store.TierLid {
		t.Fatalf("Bas = %q", got)
	}
	fourEyes(t, a)
	j := newClient(t, a.url)
	jesse := invite(j, "Jesse", store.InvallerEnd{Until: "2027-03-12"})
	if got := tierOf(t, j); got != store.TierWacht {
		t.Fatalf("Jesse waits: %q", got)
	}
	var until string
	st.DB.QueryRow(`SELECT coalesce(invaller_until, '') FROM members WHERE id=?`, jesse).Scan(&until)
	if until != "2027-03-12" {
		t.Fatalf("waiting with date %q", until)
	}
	now.Store(at("2027-03-14 10:00:00").Unix())
	v := approvals(t, b)
	if len(v) != 1 {
		t.Fatalf("Bas's approvals = %+v", v)
	}
	want(t, b.do("POST", "/api/approvals/"+itoa(v[0].ID), map[string]bool{"approve": true}, nil), 204)
	srv.runInvallerSweep(ctx)
	if got := tierOf(t, j); got != store.TierInvaller {
		t.Fatalf("approved after the date, then swept: %q", got)
	}
	// A date still ahead stays with the approval.
	k := newClient(t, a.url)
	kees := invite(k, "Kees", store.InvallerEnd{Until: "2027-03-20"})
	v = approvals(t, b)
	want(t, b.do("POST", "/api/approvals/"+itoa(v[0].ID), map[string]bool{"approve": true}, nil), 204)
	if m := membersOf(t, a)[kees]; m.Tier != store.TierInvaller || m.InvallerUntil != "2027-03-20" {
		t.Fatalf("approved before the date: %+v", m)
	}
}

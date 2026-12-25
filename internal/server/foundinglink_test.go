package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// M20 (band leader's decision 25 Dec 2026, "Eerste week meteen binnen"): in
// the first week of a band founded in the app, anyone with the group link is
// a member at once at the link's tier; the lids see who joined and can refuse
// within 24 hours, which removes the member and tells them in one line.
// After the week, or in a band an admin made, the link asks as before.
func TestFoundingLinkAdmitsAtOnce(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Vonk")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	// Founded in the app by Anna (Band aanvragen or Band beginnen).
	if _, err := st.DB.Exec(`UPDATE workspaces SET created_by_account = (SELECT account_id FROM members WHERE display_name = 'Anna'), created_at = unixepoch() - 86400 WHERE id = ?`, ws); err != nil {
		t.Fatal(err)
	}

	var link struct {
		Token   string
		Founded int64 `json:"founding_until"`
	}
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "lid"}, &link), 200)
	if link.Founded < time.Now().Unix()+5*86400 || link.Founded > time.Now().Unix()+6*86400+60 {
		t.Fatalf("the new group link says until when it admits at once: %d", link.Founded)
	}
	var info store.InviteInfo
	anon := newClient(t, ts.URL)
	want(t, anon.do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if info.Approval || !info.Founding || info.Tier != "lid" {
		t.Fatalf("lookup = %+v", info)
	}

	// Two bandmates from the group chat: in at once, as lid, a session, no request.
	pim := newClient(t, ts.URL)
	want(t, pim.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Pim", "age16": true}, nil), 200)
	if got := tierOf(t, pim); got != store.TierLid {
		t.Fatalf("Pim = %q", got)
	}
	noor := newClient(t, ts.URL)
	want(t, noor.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Noor", "age16": true}, nil), 200)
	var reqs []store.Request
	want(t, anna.do("GET", "/api/requests", nil, &reqs), 200)
	if len(reqs) != 0 {
		t.Fatalf("the founding link makes no request: %+v", reqs)
	}

	// Every lid but the newcomer gets a notice naming the group link, with the window.
	pid := memberID(t, pim)
	type groupNotice struct {
		Kind, What, Subject, Tier string
		Group                     bool
		Request, Until            int64
	}
	notices := func(c *client) []groupNotice {
		var ns []groupNotice
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		out := []groupNotice{}
		for _, n := range ns {
			if n.Kind == "aanvraag" && n.Request == pid {
				out = append(out, n)
			}
		}
		return out
	}
	for _, c := range []*client{anna, bas} { // Noor came in after Pim: no notice about him
		ns := notices(c)
		if len(ns) != 1 || ns[0].What != "binnen" || !ns[0].Group || ns[0].Subject != "Pim" || ns[0].Tier != "lid" || ns[0].Until == 0 {
			t.Fatalf("lid notice = %+v (member %d, about %d)", ns, memberID(t, c), pid)
		}
	}
	if ns := notices(pim); len(ns) != 0 {
		t.Fatal("the newcomer gets no notice about themselves")
	}
	var joins []store.PersonalJoin
	want(t, bas.do("GET", "/api/personal-joins", nil, &joins), 200)
	if len(joins) != 2 || !joins[0].Group || joins[0].For != "" {
		t.Fatalf("Net binnen = %+v", joins)
	}

	// Toch weigeren: Pim leaves the band and is told in one line, signed in to no band, without a home.
	want(t, bas.do("POST", "/api/personal-joins/"+itoa(pid)+"/refuse", nil, nil), 204)
	var me struct {
		Tier    string
		Home    bool
		Refused *store.Refusal
	}
	want(t, pim.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone || me.Home || me.Refused == nil || me.Refused.Band != "Vonk" {
		t.Fatalf("refused newcomer = %+v", me)
	}
	want(t, pim.do("GET", "/api/songs", nil, nil), 403)
	if ns := notices(anna); len(ns) != 1 || ns[0].What != "geweigerd" {
		t.Fatalf("after refusing = %+v", ns)
	}

	// The week is over: the same link asks again, and a lid compares the number.
	if _, err := st.DB.Exec(`UPDATE workspaces SET created_at = unixepoch() - 8*86400 WHERE id = ?`, ws); err != nil {
		t.Fatal(err)
	}
	info = store.InviteInfo{}
	want(t, anon.do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if !info.Approval || info.Founding {
		t.Fatalf("after the week = %+v", info)
	}
	late := newClient(t, ts.URL)
	want(t, late.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Laat", "age16": true}, nil), 202)
}

// A band an admin made on the command line has no founding week: its group
// link asks from the start; so does a group link while joining is paused or
// the band may not grow.
func TestFoundingLinkOnlyForBandsFoundedInTheApp(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Kelder")
	anna := joined(t, ts, st, ws, "Anna")
	var link struct{ Token string }
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "lid"}, &link), 200)
	var info store.InviteInfo
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if !info.Approval || info.Founding {
		t.Fatalf("admin-made band = %+v", info)
	}
	// Founded in the app, but the admin paused joining: held back like a personal link.
	st.DB.Exec(`UPDATE workspaces SET created_by_account = (SELECT account_id FROM members WHERE display_name = 'Anna') WHERE id = ?`, ws)
	info = store.InviteInfo{}
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if info.Approval || !info.Founding {
		t.Fatalf("founded in the app = %+v", info)
	}
	if err := st.SetPause(ctx, store.Actor{Name: "Beheer"}, store.PauseJoin, true, ""); err != nil {
		t.Fatal(err)
	}
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Pim", "age16": true}, nil), 423)
}

// Begin hier's invite row says which way the group link admits.
func TestBeginInviteHintFollowsTheFoundingWeek(t *testing.T) {
	now0 := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)
	f := store.BeginFacts{Tier: store.TierLid, Founder: true}
	b, _ := beginRows(f, store.MyBand{}, now0)
	hint := func(b *startBegin) (string, int64) {
		for _, r := range b.Rows {
			if r.Kind == "begin_invite" {
				if r.Details != nil {
					return r.Hint, r.Details.Until
				}
				return r.Hint, 0
			}
		}
		t.Fatal("no invite row")
		return "", 0
	}
	if h, u := hint(b); u != 0 || !strings.Contains(h, "een lid laat hem binnen") {
		t.Fatalf("after the week: %q %d", h, u)
	}
	f.FoundingUntil = now0.Add(72 * time.Hour)
	b, _ = beginRows(f, store.MyBand{}, now0)
	if h, u := hint(b); u != f.FoundingUntil.Unix() || !strings.Contains(h, "meteen binnen") {
		t.Fatalf("in the week: %q %d", h, u)
	}
}

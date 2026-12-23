package server

import (
	"context"
	"fmt"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A coach across bands, adults only (band leader's decision C25, 22 Dec
// 2026; DESIGN §10.2 "Coach"): a label on the invaller tier. A coach reads
// the band's songs, sets and the recordings shared with it and comments, but
// never votes, sees no money and changes no line-up or roles.
func TestCoachTier(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Lantaarns")
	a := joined(t, ts, st, ws, "Anna")

	// Anna invites Dirk as coach in Band → Leden.
	d := newClient(t, ts.URL)
	var link struct{ Token, Tier string }
	want(t, a.do("POST", "/api/invites", map[string]string{"tier": "coach"}, &link), 200)
	if link.Tier != "coach" {
		t.Fatalf("invite tier = %q, want coach", link.Tier)
	}
	var info struct {
		Tier  string
		Coach bool
	}
	want(t, d.do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if info.Tier != store.TierInvaller || !info.Coach {
		t.Fatalf("invite lookup = %+v, want an invaller invite as coach", info)
	}
	p, path := requestJoin(t, a, d, link.Token, "Dirk")
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, d.do("POST", "/api/claim", p, nil), 200)

	var me struct {
		ID    int64
		Tier  string
		Coach bool
		May   []string
	}
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierInvaller || !me.Coach || strings.Join(me.May, ",") != ruleMuziek+","+ruleLesbrief {
		t.Fatalf("/api/me = tier %q coach %v may %v; want invaller, coach, muziek and lesbrief", me.Tier, me.Coach, me.May)
	}

	// Reads and comments like an invaller.
	for _, rt := range []string{"GET /api/songs", "GET /api/setlists", "GET /api/members", "GET /api/me/start"} {
		method, p, _ := strings.Cut(rt, " ")
		if code := d.do(method, p, nil, nil); code != 200 {
			t.Errorf("coach %s = %d, want 200", rt, code)
		}
	}
	var song struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Avondrood\n\n[Couplet]\nC G\nla la la\n"}, &song), 201)
	if code := d.do("POST", "/api/threads", map[string]any{"kind": "topic", "title": "Het refrein", "song": song.ID, "text": "Het refrein mag rustiger."}, nil); code >= 400 {
		t.Fatalf("coach comment on a song = %d", code)
	}

	// Votes, money, room booking and line-up are refused, also by URL.
	refused := []string{
		"POST /api/threads/1/vote", "POST /api/convs/1/vote",
		"GET /api/pot", "POST /api/pot/settlements/1/paid", "GET /api/pot/gage",
		"GET /api/rooms", "POST /api/rooms/1/bookings",
		"PUT /api/planner/roles", "PUT /api/planner/events/1/lineup", "POST /api/planner/events/1/lineup/take", "PUT /api/songroles/1",
	}
	for _, rt := range refused {
		method, p, _ := strings.Cut(rt, " ")
		if code := d.do(method, p, map[string]any{}, nil); code != 403 {
			t.Errorf("coach %s = %d, want 403", rt, code)
		}
	}

	// The band's lids see the label; the coach is no candidate in the pot.
	var ms []store.Member
	want(t, a.do("GET", "/api/members", nil, &ms), 200)
	found := false
	for _, m := range ms {
		if m.ID == me.ID {
			found = m.Coach && m.Tier == store.TierInvaller
		}
	}
	if !found {
		t.Fatalf("members: Dirk not listed as an invaller with the coach label: %+v", ms)
	}
	var pot struct{ Members []store.PlanMember }
	want(t, a.do("GET", "/api/pot", nil, &pot), 200)
	for _, m := range pot.Members {
		if m.ID == me.ID {
			t.Fatalf("the coach is a candidate in the pot: %+v", pot.Members)
		}
	}

	// A lid makes the coach an ordinary invaller (a raise: one lid decides
	// by default) and back (lower: immediate).
	want(t, a.do("PUT", fmt.Sprintf("/api/members/%d/tier", me.ID), map[string]string{"tier": "invaller"}, nil), 200)
	me.Coach = false
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if me.Coach || me.Tier != store.TierInvaller || d.do("GET", "/api/pot", nil, nil) != 200 {
		t.Fatalf("after the raise: tier %q coach %v", me.Tier, me.Coach)
	}
	want(t, a.do("PUT", fmt.Sprintf("/api/members/%d/tier", me.ID), map[string]string{"tier": "coach"}, nil), 200)
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if !me.Coach || d.do("GET", "/api/pot", nil, nil) != 403 {
		t.Fatalf("after the lowering: coach %v", me.Coach)
	}
	// A lid cannot be a coach: the label lives on the invaller tier only.
	var lid store.Member
	want(t, a.do("GET", "/api/me", nil, &lid), 200)
	if lid.Coach {
		t.Fatal("a lid carries the coach label")
	}
}

// With "Een tweede lid keurt goed", a coach invite waits for a second lid
// like any invaller invite and keeps the label once approved; raising a
// coach to invaller is a request too, and approving it drops the label.
func TestCoachFourEyes(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Twee")
	a := joined(t, ts, st, ws, "Anna")
	b := newClient(t, ts.URL)
	inviteAs(t, a, a, b, "lid", "Bram")
	fourEyes(t, a)

	d := newClient(t, ts.URL)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/invites", map[string]string{"tier": "coach"}, &link), 200)
	p, path := requestJoin(t, a, d, link.Token, "Dirk")
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, d.do("POST", "/api/claim", p, nil), 200)
	if tierOf(t, d) != store.TierWacht {
		t.Fatalf("coach with four eyes: tier %q, want wacht", tierOf(t, d))
	}
	var reqs []store.TierRequest
	want(t, b.do("GET", "/api/approvals", nil, &reqs), 200)
	if len(reqs) != 1 || !reqs[0].Coach || reqs[0].Tier != store.TierInvaller {
		t.Fatalf("approvals = %+v, want one invaller request as coach", reqs)
	}
	want(t, b.do("POST", fmt.Sprintf("/api/approvals/%d", reqs[0].ID), map[string]bool{"approve": true}, nil), 204)
	var me struct {
		ID    int64
		Tier  string
		Coach bool
	}
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierInvaller || !me.Coach {
		t.Fatalf("approved coach: %+v", me)
	}

	// Raising the coach to invaller waits for Bram.
	want(t, a.do("PUT", fmt.Sprintf("/api/members/%d/tier", me.ID), map[string]string{"tier": "invaller"}, nil), 202)
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if !me.Coach {
		t.Fatal("a pending raise already dropped the label")
	}
	reqs = nil
	want(t, b.do("GET", "/api/approvals", nil, &reqs), 200)
	if len(reqs) != 1 || reqs[0].Coach || !reqs[0].FromCoach {
		t.Fatalf("raise request = %+v", reqs)
	}
	want(t, b.do("POST", fmt.Sprintf("/api/approvals/%d", reqs[0].ID), map[string]bool{"approve": true}, nil), 204)
	me.Coach = false
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if me.Coach || me.Tier != store.TierInvaller {
		t.Fatalf("after approval: %+v", me)
	}
}

// The coach's rules come from the one table: every route of a rule a coach
// lacks is refused to a coach and still open to an invaller that has it.
func TestCoachRulesOneList(t *testing.T) {
	param := regexp.MustCompile(`\{[^}]+\}`)
	lacks := 0
	for _, rule := range tierRules {
		// Lid-only rules a coach has (lesbrief): refused to a plain invaller.
		if rule.Coach && !rule.Invaller && rule.Key != ruleLesbrief {
			t.Fatalf("rule %s: a lid-only rule a coach has needs the leader's decision", rule.Key)
		}
		for _, rt := range rule.Routes {
			method, path, _ := strings.Cut(rt, " ")
			req := httptest.NewRequest(method, param.ReplaceAllString(path, "1"), nil)
			if got := memberAllows(store.Member{Tier: store.TierInvaller, Coach: true}, req); got != rule.Coach {
				t.Errorf("coach %s (%s): allowed %v, the rule says %v", rt, rule.Key, got, rule.Coach)
			}
			if !rule.Coach {
				lacks++
			}
		}
		if memberMay(store.Member{Tier: store.TierInvaller, Coach: true}, rule.Key) != rule.Coach {
			t.Errorf("memberMay disagrees with rule %s for a coach", rule.Key)
		}
	}
	for _, k := range []string{ruleStemmen, ruleGeld, ruleBezetting} {
		if !tierMay(store.TierInvaller, k) || memberMay(store.Member{Tier: store.TierInvaller, Coach: true}, k) {
			t.Errorf("rule %s: an invaller has it, a coach does not", k)
		}
	}
	if lacks == 0 {
		t.Fatal("no route refused to a coach")
	}
}

// One overview for a coach across bands (UX §4af, the widget "coach"): each
// band they coach with its next date and what is new, and never a vote to
// cast or roles to pick, while a lid of the same band gets the vote row.
func TestCoachStartOverview(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	d := newClient(t, ts.URL)
	var lids []*client
	for i, name := range []string{"De Lantaarns", "Koperwerk"} {
		ws, _ := st.CreateWorkspace(ctx, name)
		a := joined(t, ts, st, ws, fmt.Sprintf("Lid%d", i))
		lids = append(lids, a)
		var link struct{ Token string }
		want(t, a.do("POST", "/api/invites", map[string]string{"tier": "coach"}, &link), 200)
		var p store.Pending
		var path string
		if i == 0 {
			p, path = requestJoin(t, a, d, link.Token, "Dirk")
			want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
			want(t, d.do("POST", "/api/claim", p, nil), 200)
		} else { // signed in: the band is added to the same account
			want(t, d.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Dirk"}, &p), 202)
			var reqs []struct {
				ID    int64
				Check string
			}
			want(t, a.do("GET", "/api/requests", nil, &reqs), 200)
			want(t, a.do("POST", fmt.Sprintf("/api/requests/%d", reqs[0].ID), map[string]any{"approve": true, "check": p.Check}, nil), 204)
			want(t, d.do("POST", "/api/claim", p, nil), 200)
		}
	}
	// The first band plans a rehearsal and a lid proposes a song.
	a := lids[0]
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "state": "bevestigd"}, nil), 201)
	want(t, a.do("POST", "/api/threads", map[string]any{"kind": "add", "title": "Zomerlicht"}, nil), 201)

	type start struct {
		Coach   []startCoach
		Todo    []startTodo
		Widgets []struct {
			ID   string
			Mine bool
		}
	}
	var sd, sv start
	want(t, d.do("GET", "/api/me/start", nil, &sd), 200)
	want(t, a.do("GET", "/api/me/start", nil, &sv), 200)
	if len(sd.Coach) != 2 || sd.Coach[0].Band != "De Lantaarns" || sd.Coach[0].Day != day || sd.Coach[1].Band != "Koperwerk" || sd.Coach[1].Day != "" {
		t.Fatalf("coach rows = %+v, want both bands, the one with a date first", sd.Coach)
	}
	has := func(s start, id string) bool {
		for _, w := range s.Widgets {
			if w.ID == id {
				return true
			}
		}
		return false
	}
	var si start
	want(t, v.do("GET", "/api/me/start", nil, &si), 200)
	if !has(sd, "coach") || has(si, "coach") || has(sv, "coach") {
		t.Fatalf("the coach widget: coach %v, invaller %v, lid %v", has(sd, "coach"), has(si, "coach"), has(sv, "coach"))
	}
	vote := func(s start) bool {
		for _, r := range s.Todo {
			if r.Kind == "vote" {
				return true
			}
		}
		return false
	}
	if vote(sd) || !vote(sv) {
		t.Fatalf("vote rows: coach %v (want none), lid %v (want one): %+v", vote(sd), vote(sv), sv.Todo)
	}
	for _, r := range sd.Todo {
		if r.Kind == "roles" {
			t.Fatalf("the coach is asked to pick roles: %+v", r)
		}
	}
}

// The Coaching rows: dated bands first, by day and then by the slot's start, so
// the earlier band of the same evening comes first; undated bands by name.
func TestCoachRowsOrder(t *testing.T) {
	out := startOut{
		Coach: []startCoach{{Slug: "a", Band: "Avondrood"}, {Slug: "b", Band: "Blauwe Uur"}, {Slug: "c", Band: "Cirkel"}},
		agenda: []store.MyEvent{
			{ID: 1, Slug: "a", Day: "2027-01-05", Start: "20:00", Kind: "repetitie"},
			{ID: 2, Slug: "c", Day: "2027-01-05", Start: "19:00", Kind: "repetitie"},
		},
	}
	coachRows(&out, time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC))
	var got []string
	for _, c := range out.Coach {
		got = append(got, c.Slug+c.Start)
	}
	if strings.Join(got, ",") != "c19:00,a20:00,b" {
		t.Fatalf("coach rows = %v", got)
	}
}

// A coach makes a Lesbrief (band leader's decision, 23 Dec 2026; DESIGN
// §10.2 "Coach"): of a set of the band, with only the coach's own complete
// recordings, and withdraws only the links the coach made. A plain invaller
// still may not.
func TestCoachLessonBrief(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Lantaarns")
	a := joined(t, ts, st, ws, "Anna")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Vera")
	d := newClient(t, ts.URL)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/invites", map[string]string{"tier": "coach"}, &link), 200)
	p, path := requestJoin(t, a, d, link.Token, "Dirk")
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, d.do("POST", "/api/claim", p, nil), 200)

	var me struct{ May []string }
	want(t, d.do("GET", "/api/me", nil, &me), 200)
	if strings.Join(me.May, ",") != ruleMuziek+","+ruleLesbrief {
		t.Fatalf("coach may = %v, want muziek and lesbrief", me.May)
	}
	want(t, inv.do("GET", "/api/me", nil, &me), 200)
	if slices.Contains(me.May, ruleLesbrief) {
		t.Fatalf("invaller may = %v, want no lesbrief", me.May)
	}

	song := newSong(t, a, "Title: Kadelicht\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts in de straat\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	base := "/api/setlists/" + itoa(sl.ID) + "/lesbrief"
	mine := uploadRec(t, d, "Les van de coach", false)
	theirs := uploadRec(t, a, "Take van Anna", false)

	want(t, inv.do("GET", base, nil, nil), 403)
	want(t, inv.do("POST", base, map[string]any{}, nil), 403)
	var list struct {
		Takes []struct{ ID int64 }
	}
	want(t, d.do("GET", base, nil, &list), 200)
	if len(list.Takes) != 1 || list.Takes[0].ID != mine {
		t.Fatalf("coach's takes = %+v, want only the coach's own", list.Takes)
	}
	want(t, d.do("POST", base, map[string]any{"takes": []any{map[string]any{"recording": theirs, "kind": "docent"}}}, nil), 400)
	var made struct{ Ref, Path string }
	want(t, d.do("POST", base, map[string]any{"takes": []any{map[string]any{"recording": mine, "kind": "docent"}}}, &made), 201)
	var lids struct{ Ref string }
	want(t, a.do("POST", base, map[string]any{}, &lids), 201)
	want(t, d.do("PUT", base+"/"+lids.Ref+"/oefenen", map[string]any{"practice": []any{}}, nil), 404) // nor its practice list
	var cur struct{ Rev int64 }
	want(t, d.do("GET", base, nil, &cur), 200)
	want(t, d.do("PUT", base+"/"+made.Ref+"/oefenen", map[string]any{"practice": []any{}, "rev": cur.Rev}, nil), 204)
	want(t, d.do("DELETE", base+"/"+lids.Ref, nil, nil), 404)
	want(t, d.do("DELETE", base+"/"+made.Ref, nil, nil), 204)
	want(t, a.do("DELETE", base+"/"+lids.Ref, nil, nil), 204)
}

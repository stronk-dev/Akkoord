package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type personalLink struct {
	Token, Ref, Path, Tier, For string
	Expires                     int64
	Days                        int `json:"expires_in_days"`
}

func personalInvite(t *testing.T, c *client, tier, name string) personalLink {
	t.Helper()
	var l personalLink
	want(t, c.do("POST", "/api/invites", map[string]string{"tier": tier, "for": name}, &l), 200)
	// A personal link works for 7 days (band leader, 22 Dec 2026).
	if l.For != name || l.Tier != tier || l.Token == "" || l.Days != 7 || l.Expires < time.Now().Add(7*24*time.Hour-time.Minute).Unix() || l.Expires > time.Now().Add(7*24*time.Hour+time.Minute).Unix() {
		t.Fatalf("personal invite = %+v", l)
	}
	return l
}

type personalNoticeDoc struct {
	Kind, What, Subject, For, Tier, By, Refuser string
	Request, Until                              int64
}

func personalNotices(t *testing.T, c *client) []personalNoticeDoc {
	t.Helper()
	var ns []personalNoticeDoc
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	out := []personalNoticeDoc{}
	for _, n := range ns {
		if n.Kind == "aanvraag" && (n.What == "binnen" || n.What == "geweigerd") {
			out = append(out, n)
		}
	}
	return out
}

// A personal invite (DESIGN §6.1, E16): single use, for one named person,
// admits on use without the number comparison; the other lids get a notice
// and may refuse (Toch weigeren) within 24 hours, which removes the member
// and keeps the trail. A multi-use link still waits for a lid.
func TestPersonalInviteAdmitsAtOnce(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")

	l := personalInvite(t, anna, "invaller", "Vera")
	var info store.InviteInfo
	anon := newClient(t, ts.URL)
	want(t, anon.do("GET", "/api/invites/"+l.Token, nil, &info), 200)
	if info.Approval || info.For != "Vera" || info.Tier != "invaller" {
		t.Fatalf("lookup = %+v", info)
	}
	// Listed under Links with its name, revocable like any invite.
	var links []store.Link
	want(t, anna.do("GET", "/api/links", nil, &links), 200)
	found := false
	for _, x := range links {
		found = found || (x.Ref == l.Ref && x.Kind == "personal" && x.Name == "Vera")
	}
	if !found {
		t.Fatalf("links = %+v", links)
	}

	// Vera opens it signed out: in at once, a session, no request.
	vera := newClient(t, ts.URL)
	want(t, vera.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Vera V", "age16": true}, nil), 200)
	if got := tierOf(t, vera); got != store.TierInvaller {
		t.Fatalf("Vera = %q", got)
	}
	want(t, vera.do("GET", "/api/songs", nil, nil), 200)
	var reqs []store.Request
	want(t, anna.do("GET", "/api/requests", nil, &reqs), 200)
	if len(reqs) != 0 {
		t.Fatalf("a personal invite makes no request: %+v", reqs)
	}
	// Single use: the link is spent, whoever tries next.
	other := newClient(t, ts.URL)
	want(t, other.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Iemand", "age16": true}, nil), 404)
	want(t, other.do("GET", "/api/invites/"+l.Token, nil, nil), 404)

	// Both lids (the maker too) get the notice, with the name on the link and the window.
	vid := memberID(t, vera)
	for _, c := range []*client{anna, bas} {
		ns := personalNotices(t, c)
		if len(ns) != 1 || ns[0].What != "binnen" || ns[0].Subject != "Vera V" || ns[0].For != "Vera" || ns[0].Tier != "invaller" || ns[0].Until == 0 || ns[0].Request != vid || ns[0].By != "Anna" {
			t.Fatalf("lid notice = %+v", ns)
		}
	}
	if ns := personalNotices(t, vera); len(ns) != 0 {
		t.Fatal("the newcomer gets no notice about themselves")
	}
	var joins []store.PersonalJoin
	want(t, bas.do("GET", "/api/personal-joins", nil, &joins), 200)
	if len(joins) != 1 || joins[0].Member != vid || joins[0].For != "Vera" || joins[0].By != "Anna" {
		t.Fatalf("personal joins = %+v", joins)
	}

	// Refusal paths: not for the newcomer, not for a non-lid, not twice.
	refuse := "/api/personal-joins/" + itoa(vid) + "/refuse"
	want(t, vera.do("POST", refuse, nil, nil), 403)
	want(t, vera.do("GET", "/api/personal-joins", nil, nil), 403)
	want(t, bas.do("POST", "/api/personal-joins/"+itoa(memberID(t, anna))+"/refuse", nil, nil), 409) // not let in by a personal link
	want(t, bas.do("POST", refuse, nil, nil), 204)
	// M20: still signed in, to no band, and told so in one line (no longer signed out without a word).
	var vme struct {
		Tier    string
		Refused *store.Refusal
	}
	if code := vera.do("GET", "/api/me", nil, &vme); code != 200 || vme.Tier != store.TierNone || vme.Refused == nil || vme.Refused.Band != "Wolven" {
		t.Fatalf("a refused newcomer: %d %+v", code, vme)
	}
	want(t, vera.do("GET", "/api/songs", nil, nil), 403)
	want(t, anna.do("POST", refuse, nil, nil), 409)
	// The trail: the notice says who refused; the row stays with refused_by.
	ns := personalNotices(t, anna)
	if len(ns) != 1 || ns[0].What != "geweigerd" || ns[0].Refuser != "Bas" {
		t.Fatalf("after refusing = %+v", ns)
	}
	var by, removed int64
	if err := st.DB.QueryRow(`SELECT refused_by, removed_at FROM members WHERE id = ?`, vid).Scan(&by, &removed); err != nil || by != memberID(t, bas) || removed == 0 {
		t.Fatalf("trail: refused_by %d removed_at %d (%v)", by, removed, err)
	}

	// Its own end: 7 days, then the link no longer opens; an ordinary invite keeps 14 days.
	var days int64
	st.DB.QueryRow(`SELECT (expires_at - unixepoch() + 60) / 86400 FROM invites WHERE ref = ?`, personalInvite(t, anna, "aanhang", "Eva").Ref).Scan(&days)
	if days != 7 {
		t.Fatalf("personal invite lives %d days, want 7", days)
	}
	late := personalInvite(t, anna, "aanhang", "Laat")
	st.DB.Exec(`UPDATE invites SET expires_at = unixepoch() - 1 WHERE ref = ?`, late.Ref)
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": late.Token, "name": "Laat", "age16": true}, nil), 404)

	// After 24 hours Toch weigeren is closed; the member stays.
	l2 := personalInvite(t, anna, "lid", "Wim")
	wim := newClient(t, ts.URL)
	want(t, wim.do("POST", "/api/join", map[string]any{"token": l2.Token, "name": "Wim", "age16": true}, nil), 200)
	wid := memberID(t, wim)
	st.DB.Exec(`UPDATE members SET refuse_until = unixepoch() - 1 WHERE id = ?`, wid)
	want(t, bas.do("POST", "/api/personal-joins/"+itoa(wid)+"/refuse", nil, nil), 409)
	if got := tierOf(t, wim); got != store.TierLid {
		t.Fatalf("Wim after the window = %q", got)
	}
	want(t, bas.do("GET", "/api/personal-joins", nil, &joins), 200)
	if len(joins) != 0 {
		t.Fatalf("closed window still listed: %+v", joins)
	}
	if ns := personalNotices(t, bas); len(ns) != 2 || ns[0].Until != 0 && ns[1].Until != 0 {
		t.Fatalf("closed notice = %+v", ns)
	}

	// A multi-use link (also when forwarded) still waits for a lid's number check.
	var multi struct{ Token string }
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "lid"}, &multi), 200)
	fw := newClient(t, ts.URL)
	p, path := requestJoin(t, bas, fw, multi.Token, "Doorgestuurd")
	want(t, fw.do("POST", "/api/claim", p, nil), 202)
	want(t, bas.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, fw.do("POST", "/api/claim", p, nil), 200)

	// Signed in to another band: a personal invite adds this band to the account at once.
	ws2, _ := st.CreateWorkspace(ctx, "Uilen")
	uil := joined(t, ts, st, ws2, "Uma")
	l3 := personalInvite(t, uil, "aanhang", "Anna")
	want(t, anna.do("POST", "/api/join", map[string]any{"token": l3.Token, "name": "Anna", "expected_account": accountOf(t, anna)}, nil), 200)
}

// Four eyes still holds: with "Een tweede lid keurt goed" on, an invaller or
// lid from a personal invite waits for a lid other than the maker (no
// refusal window then); aanhang is in at once with a window.
func TestPersonalInviteFourEyes(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	fourEyes(t, anna)

	l := personalInvite(t, anna, "lid", "Lotte")
	lotte := newClient(t, ts.URL)
	want(t, lotte.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Lotte", "age16": true}, nil), 200)
	if got := tierOf(t, lotte); got != store.TierWacht {
		t.Fatalf("four eyes: Lotte = %q, want wacht", got)
	}
	want(t, lotte.do("GET", "/api/songs", nil, nil), 403)
	if ns := personalNotices(t, bas); len(ns) != 0 {
		t.Fatalf("a waiting member has no refusal notice: %+v", ns)
	}
	want(t, bas.do("POST", "/api/personal-joins/"+itoa(memberID(t, lotte))+"/refuse", nil, nil), 409)
	va := approvals(t, bas)
	if len(va) != 1 || !va[0].CanDecide || !va[0].Joining {
		t.Fatalf("Bas decides = %+v", va)
	}
	want(t, bas.do("POST", "/api/approvals/"+itoa(va[0].ID), map[string]bool{"approve": true}, nil), 204)
	if got := tierOf(t, lotte); got != store.TierLid {
		t.Fatalf("after Bas' OK = %q", got)
	}

	f := personalInvite(t, anna, "aanhang", "Fien")
	fien := newClient(t, ts.URL)
	want(t, fien.do("POST", "/api/join", map[string]any{"token": f.Token, "name": "Fien", "age16": true}, nil), 200)
	if got := tierOf(t, fien); got != store.TierAanhang {
		t.Fatalf("aanhang = %q", got)
	}
	if ns := personalNotices(t, bas); len(ns) != 1 || ns[0].Subject != "Fien" || ns[0].Until == 0 {
		t.Fatalf("aanhang notice = %+v", ns)
	}
}

// The existing guards: only a lid makes a personal invite; the name is
// required for nothing else and capped; the server's join pause, a paused
// or full band and invite review hold a personal invite like any other.
func TestPersonalInviteGuards(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	var v struct{ Token string }
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "aanhang"}, &v), 200)
	x := newClient(t, ts.URL)
	p, path := requestJoin(t, anna, x, v.Token, "Xandra")
	want(t, anna.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, x.do("POST", "/api/claim", p, nil), 200)
	want(t, x.do("POST", "/api/invites", map[string]string{"tier": "aanhang", "for": "Iemand"}, nil), 403)
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "lid", "for": strings.Repeat("a", 41)}, nil), 400)
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "baas", "for": "Iemand"}, nil), 400)

	// The admin's pause on joining holds it; the link is not used up.
	l := personalInvite(t, anna, "lid", "Pim")
	if err := st.SetPause(ctx, store.Actor{Name: "test"}, store.PauseJoin, true, "Even niet"); err != nil {
		t.Fatal(err)
	}
	pim := newClient(t, ts.URL)
	want(t, pim.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Pim", "age16": true}, nil), 423)
	st.SetPause(ctx, store.Actor{Name: "test"}, store.PauseJoin, false, "")
	// A new account still needs the 16+ declaration.
	want(t, pim.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Pim"}, nil), 400)
	want(t, pim.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Pim", "age16": true}, nil), 200)

	// Removing the maker kills their personal links.
	bas := joined(t, ts, st, ws, "Bas")
	l2 := personalInvite(t, bas, "lid", "Kim")
	want(t, anna.do("DELETE", "/api/members/"+itoa(memberID(t, bas)), nil, nil), 204)
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+l2.Token, nil, nil), 404)

	// Revoking it (Intrekken) works like any invite.
	l3 := personalInvite(t, anna, "invaller", "Rik")
	want(t, anna.do("DELETE", "/api/links/"+l3.Ref, nil, nil), 204)
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": l3.Token, "name": "Rik", "age16": true}, nil), 404)
}

// The lid who is not online hears of it: a push under requests, in their
// language, naming who came in, as what and the name on the link; never more.
func TestPersonalInvitePush(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	if code := fp.subscribe(bas, "/bas", "requests"); code != 200 {
		t.Fatalf("subscribe = %d", code)
	}
	l := personalInvite(t, anna, "invaller", "Vera")
	vera := newClient(t, ts.URL)
	want(t, vera.do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Vera V", "age16": true}, nil), 200)
	m := fp.waitFor(t, "/bas", 1)[0]
	if m.Kind != "requests" || !strings.Contains(m.Body, "Vera V is binnen als invaller") || !strings.Contains(m.Body, "voor Vera") ||
		!strings.Contains(m.Body, "24 uur") || !strings.HasSuffix(m.Path, "/band/leden#wacht") {
		t.Fatalf("push = %+v", m)
	}
}

// Invite review (a band whose invitees got two moderation actions) holds a
// personal invite until an admin approves it, like any band invite.
func TestPersonalInviteHeld(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	l := personalInvite(t, anna, "lid", "Hans")
	if err := st.HoldInvite(ctx, ws, l.Ref); err != nil {
		t.Fatal(err)
	}
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": l.Token, "name": "Hans", "age16": true}, nil), 404)
}

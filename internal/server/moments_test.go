package server

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Moment cards (moments.go, store/moments.go): each trigger, the day-after
// delay, one card per kind per week, Niet nu for 30 days, the global
// switch, under-16, export and deletion. Time is injected (withNow).

type momentRes struct {
	On   bool              `json:"on"`
	Card *store.MomentCard `json:"card"`
}

type momentBand struct {
	t      *testing.T
	ts     *httptest.Server
	st     *store.Store
	clock  *time.Time
	ws     int64
	slug   string
	lars   *client          // lid
	kees   *client          // lid, drums
	jeroen *client          // lid, bas: leaves
	ids    map[string]int64 // member ids
}

func newMomentBand(t *testing.T) *momentBand {
	clock := time.Now()
	ts, st := setupWith(t, withNow(func() time.Time { return clock }))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	b := &momentBand{t: t, ts: ts, st: st, clock: &clock, ws: ws, slug: slugOf(t, st, ws), ids: map[string]int64{}}
	b.lars = joined(t, ts, st, ws, "Lars")
	b.kees = joined(t, ts, st, ws, "Kees")
	b.jeroen = joined(t, ts, st, ws, "Jeroen")
	// A band of 3 weeks (old enough to ask invallers, not yet 4 weeks), nobody on probation.
	st.DB.Exec(`UPDATE workspaces SET created_at = unixepoch() - 21*86400`)
	st.DB.Exec(`UPDATE members SET created_at = unixepoch() - 21*86400`)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	for n, c := range map[string]*client{"Lars": b.lars, "Kees": b.kees, "Jeroen": b.jeroen} {
		var me store.Member
		c.do("GET", "/api/me", nil, &me)
		b.ids[n] = me.ID
	}
	b.kees.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"drums"}}, nil)
	b.jeroen.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil)
	return b
}

func (b *momentBand) later(d time.Duration) { *b.clock = b.clock.Add(d) }

func (b *momentBand) card(c *client) *store.MomentCard {
	b.t.Helper()
	var r momentRes
	if code := c.do("GET", "/api/momenten", nil, &r); code != 200 {
		b.t.Fatalf("momenten = %d", code)
	}
	return r.Card
}

func (b *momentBand) done(c *client, m *store.MomentCard, how string) {
	b.t.Helper()
	if code := c.do("POST", "/api/momenten/done", map[string]any{"kind": m.Kind, "subject": m.Subject, "how": how}, nil); code != 200 {
		b.t.Fatalf("done %s = %d", how, code)
	}
}

// leave: Jeroen leaves (a lid removes him).
func (b *momentBand) leave() {
	b.t.Helper()
	if code := b.lars.do("DELETE", "/api/members/"+itoa(b.ids["Jeroen"]), nil, nil); code != 204 && code != 200 {
		b.t.Fatalf("remove = %d", code)
	}
}

func TestMomentMemberLeftNamesake(t *testing.T) {
	b := newMomentBand(t)
	b.leave()
	if _, err := b.st.DB.Exec(`UPDATE members SET display_name = 'Lars' WHERE id = ?`, b.ids["Jeroen"]); err != nil {
		t.Fatal(err)
	}
	b.later(25 * time.Hour)
	c := b.card(b.lars)
	if c == nil || c.Kind != "member_left" || c.Subject != "m"+itoa(b.ids["Jeroen"]) || c.Name != "Lars" || strings.Join(c.Instruments, ",") != "basgitaar" {
		t.Fatalf("the departing bassist shares the viewer's name: %+v", c)
	}
}

func TestMomentMemberLeftNotForDuplicatesOrDeclinedJoins(t *testing.T) {
	b := newMomentBand(t)
	b.leave()
	if _, err := b.st.DB.Exec(`UPDATE members SET account_id = (SELECT account_id FROM members WHERE id = ?) WHERE id = ?`, b.ids["Lars"], b.ids["Jeroen"]); err != nil {
		t.Fatal(err)
	}
	b.later(25 * time.Hour)
	if c := b.card(b.lars); c != nil && c.Kind == "member_left" {
		t.Fatalf("a card for a second profile of someone still in the band: %+v", c)
	}
	b2 := newMomentBand(t)
	b2.st.DB.Exec(`UPDATE members SET created_at = ? WHERE id = ?`, b2.clock.Add(-2*time.Hour).Unix(), b2.ids["Jeroen"])
	b2.leave()
	b2.later(25 * time.Hour)
	if c := b2.card(b2.lars); c != nil && c.Kind == "member_left" {
		t.Fatalf("a card for a membership of two hours: %+v", c)
	}
}

func TestMomentMemberLeftDayAfter(t *testing.T) {
	b := newMomentBand(t)
	// A confirmed gig in three weeks: the card's second action.
	var gig store.Event
	day := b.clock.AddDate(0, 0, 21).Format("2006-01-02")
	b.lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd"}, &gig)
	b.leave()
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card on the day itself: %+v", c)
	}
	b.later(23 * time.Hour)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card after 23 hours: %+v", c)
	}
	b.later(2 * time.Hour)
	c := b.card(b.lars)
	if c == nil || c.Kind != "member_left" || c.Name != "Jeroen" || strings.Join(c.Instruments, ",") != "basgitaar" || c.Event != gig.ID || c.Band != "De Wolven" {
		t.Fatalf("member_left = %+v", c)
	}
	// It stays until it is done.
	if again := b.card(b.lars); again == nil || again.Subject != c.Subject {
		t.Fatalf("the card went away by itself: %+v", again)
	}
	// Only for lids: an invaller of the band does not get it.
	b.st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, b.ids["Kees"])
	if k := b.card(b.kees); k != nil && k.Kind == "member_left" {
		t.Fatalf("an invaller got member_left: %+v", k)
	}
	b.st.DB.Exec(`UPDATE members SET tier = 'lid' WHERE id = ?`, b.ids["Kees"])
	b.done(b.lars, c, "act")
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card after acting: %+v", c)
	}
	// After the window (14 days) Kees, who never saw it, gets nothing.
	b.later(14 * 24 * time.Hour)
	if k := b.card(b.kees); k != nil && k.Kind == "member_left" {
		t.Fatalf("member_left after the window: %+v", k)
	}
	// Someone who joined after the departure never gets it.
	var n int
	b.st.DB.QueryRow(`SELECT count(*) FROM moment_cards WHERE kind = 'member_left'`).Scan(&n)
	if n != 1 {
		t.Fatalf("%d member_left rows", n)
	}
	// Done with an unknown card or a bad how.
	if code := b.lars.do("POST", "/api/momenten/done", map[string]any{"kind": "member_left", "subject": "m999", "how": "act"}, nil); code != 404 {
		t.Fatalf("unknown card = %d", code)
	}
	if code := b.lars.do("POST", "/api/momenten/done", map[string]any{"kind": "nope", "subject": "x", "how": "act"}, nil); code != 400 {
		t.Fatalf("unknown kind = %d", code)
	}
}

func TestMomentOnePerKindPerWeekAndMute(t *testing.T) {
	b := newMomentBand(t)
	// Listed in the bandgids, so the band growing older brings no be_found card here.
	b.lars.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil)
	// Two more lids, who will leave one after the other.
	for _, n := range []string{"Piet", "Anna", "Sanne"} {
		c := joined(t, b.ts, b.st, b.ws, n)
		var me store.Member
		c.do("GET", "/api/me", nil, &me)
		b.ids[n] = me.ID
	}
	b.st.DB.Exec(`UPDATE members SET created_at = unixepoch() - 21*86400`)
	gone := func(name string, daysAgo float64) {
		b.st.DB.Exec(`UPDATE members SET removed_at = ? WHERE id = ?`, b.clock.Add(-time.Duration(daysAgo*24)*time.Hour).Unix(), b.ids[name])
	}
	gone("Jeroen", 2)
	gone("Piet", 1.5)
	first := b.card(b.lars)
	if first == nil || first.Kind != "member_left" {
		t.Fatalf("first = %+v", first)
	}
	b.done(b.lars, first, "dismiss")
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a second card of the kind within the week: %+v", c)
	}
	b.later(6 * 24 * time.Hour)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a second card after 6 days: %+v", c)
	}
	b.later(24*time.Hour + time.Minute)
	second := b.card(b.lars)
	if second == nil || second.Kind != "member_left" || second.Subject == first.Subject {
		t.Fatalf("second after a week = %+v (first %+v)", second, first)
	}
	// Niet nu: the kind is muted for 30 days, also for a fresh departure.
	b.done(b.lars, second, "mute")
	gone("Anna", 2)
	b.later(8 * 24 * time.Hour)
	gone("Sanne", 2)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card while muted: %+v", c)
	}
	b.later(22*24*time.Hour + time.Hour) // 30 days and an hour after Niet nu
	gone("Sanne", 2)
	if c := b.card(b.lars); c == nil || c.Name != "Sanne" {
		t.Fatalf("after the mute = %+v", c)
	}
	// A dismissed subject never comes back.
	var n int
	b.st.DB.QueryRow(`SELECT count(*) FROM moment_cards WHERE subject = ?`, first.Subject).Scan(&n)
	if n != 1 {
		t.Fatalf("first subject rows = %d", n)
	}
}

func TestMomentGigGap(t *testing.T) {
	b := newMomentBand(t)
	b.lars.do("PUT", "/api/planner/required", map[string]any{"roles": []string{"drums", "bas"}}, nil)
	day := b.clock.AddDate(0, 0, 5).Format("2006-01-02")
	var gig store.Event
	b.lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd"}, &gig)
	// Jeroen (bas) can; Kees (drums) has not answered: not settled.
	b.jeroen.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil)
	b.later(2 * 24 * time.Hour)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card while drums may still come: %+v", c)
	}
	b.kees.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "misschien"}, nil)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card with a misschien: %+v", c)
	}
	// Kees says kan niet: the hole is there, but only a day later.
	b.kees.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "niet"}, nil)
	b.st.DB.Exec(`UPDATE availability SET updated_at = ? WHERE member_id = ?`, b.clock.Unix(), b.ids["Kees"])
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card on the day of the answer: %+v", c)
	}
	b.later(25 * time.Hour)
	c := b.card(b.jeroen)
	if c == nil || c.Kind != "gig_gap" || c.Event != gig.ID || strings.Join(c.Roles, ",") != "drums" || strings.Join(c.Instruments, ",") != "drums" || c.Day != day {
		t.Fatalf("gig_gap = %+v", c)
	}
	// Asking an invaller for drums on the event ends the moment for others.
	b.st.DB.Exec(`INSERT INTO invaller_requests(workspace_id, event_id, kind, instrument, region, day, part, created_at) VALUES (?, ?, 'invaller', 'drums', 'utrecht', ?, 'avond', ?)`,
		b.ws, gig.ID, day, b.clock.UnixMilli())
	if c := b.card(b.lars); c != nil && c.Kind == "gig_gap" {
		t.Fatalf("gig_gap with a request running: %+v", c)
	}
	// Beyond 10 days: nothing.
	b.st.DB.Exec(`DELETE FROM invaller_requests`)
	b.st.DB.Exec(`DELETE FROM moment_cards`)
	b.st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, b.clock.AddDate(0, 0, 12).Format("2006-01-02"), gig.ID)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("gig_gap 12 days out: %+v", c)
	}
}

func TestMomentBeFoundOnce(t *testing.T) {
	b := newMomentBand(t)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("a card in week 3: %+v", c)
	}
	b.st.DB.Exec(`UPDATE workspaces SET created_at = ?`, b.clock.Add(-29*24*time.Hour-time.Hour).Unix())
	c := b.card(b.lars)
	if c == nil || c.Kind != "be_found" || c.Band != "De Wolven" {
		t.Fatalf("be_found = %+v", c)
	}
	b.done(b.lars, c, "dismiss")
	b.later(60 * 24 * time.Hour)
	if c := b.card(b.lars); c != nil {
		t.Fatalf("be_found again: %+v", c)
	}
	// Listed in the bandgids: Kees never gets it.
	b.lars.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil)
	if c := b.card(b.kees); c != nil {
		t.Fatalf("be_found for a listed band: %+v", c)
	}
	// An old "jonger dan 16" mark (before U12) changes nothing.
	b.lars.do("PUT", "/api/directory/profile", map[string]any{"listed": false}, nil)
	b.st.DB.Exec(`UPDATE members SET minor = 1 WHERE id = ?`, b.ids["Jeroen"])
	if c := b.card(b.jeroen); c == nil || c.Kind != "be_found" {
		t.Fatalf("be_found for Jeroen = %+v", c)
	}
}

func TestMomentSubListDemand(t *testing.T) {
	b := newMomentBand(t)
	ctx := context.Background()
	other, _ := b.st.CreateWorkspace(ctx, "Koperkapel")
	var acct int64
	b.st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, b.ids["Kees"]).Scan(&acct)
	b.st.DB.Exec(`INSERT INTO musician_cards(account_id, shown, region, updated_at) VALUES (?, 1, 'utrecht', 0)`, acct)
	if c := b.card(b.kees); c != nil {
		t.Fatalf("sub_list without demand: %+v", c)
	}
	req := func(ws int64, region string, ago time.Duration) {
		b.st.DB.Exec(`INSERT INTO invaller_requests(workspace_id, kind, instrument, region, day, part, state, created_at) VALUES (?, 'invaller', 'drums', ?, '2026-01-01', 'avond', 'closed', ?)`,
			ws, region, b.clock.Add(-ago).UnixMilli())
	}
	req(b.ws, "utrecht", 3*24*time.Hour)    // own band: no demand
	req(other, "amsterdam", 3*24*time.Hour) // another region
	req(other, "utrecht", 61*24*time.Hour)  // too long ago
	req(other, "utrecht", 2*time.Hour)      // not a day old yet
	if c := b.card(b.kees); c != nil {
		t.Fatalf("sub_list without real demand: %+v", c)
	}
	b.later(23 * time.Hour)
	c := b.card(b.kees)
	if c == nil || c.Kind != "sub_list" || c.Region != "Utrecht e.o." && !strings.Contains(c.Region, "Utrecht") {
		t.Fatalf("sub_list = %+v", c)
	}
	// An old "jonger dan 16" mark (before U12) changes nothing.
	b.st.DB.Exec(`UPDATE members SET minor = 1 WHERE id = ?`, b.ids["Kees"])
	if c := b.card(b.kees); c == nil || c.Kind != "sub_list" {
		t.Fatalf("sub_list with an old mark = %+v", c)
	}
	// On the list: gone.
	b.st.DB.Exec(`INSERT INTO invaller_instruments(account_id, instrument) VALUES (?, 'drums')`, acct)
	if c := b.card(b.kees); c != nil {
		t.Fatalf("sub_list while on the list: %+v", c)
	}
}

func TestMomentSwitch(t *testing.T) {
	b := newMomentBand(t)
	b.leave()
	b.later(25 * time.Hour)
	// The global switch.
	var sw struct{ On bool }
	if b.lars.do("GET", "/api/me/momenten", nil, &sw); !sw.On {
		t.Fatal("the switch is on by default")
	}
	if code := b.lars.do("PUT", "/api/me/momenten", map[string]any{"on": false}, &sw); code != 200 || sw.On {
		t.Fatalf("switch off = %d %+v", code, sw)
	}
	var r momentRes
	b.lars.do("GET", "/api/momenten", nil, &r)
	if r.On || r.Card != nil {
		t.Fatalf("a card with the switch off: %+v", r)
	}
	var n int
	b.st.DB.QueryRow(`SELECT count(*) FROM moment_cards`).Scan(&n)
	if n != 0 {
		t.Fatal("a card recorded as shown while off")
	}
	if code := b.lars.do("PUT", "/api/me/momenten", map[string]any{}, nil); code != 400 {
		t.Fatalf("switch without on = %d", code)
	}
	b.lars.do("PUT", "/api/me/momenten", map[string]any{"on": true}, nil)
	if c := b.card(b.lars); c == nil || c.Kind != "member_left" {
		t.Fatalf("back on = %+v", c)
	}
}

func TestMomentAfterJam(t *testing.T) {
	j := newSamenJam(t)
	var r momentRes
	j.sanne.do("GET", "/api/momenten", nil, &r)
	if r.Card != nil {
		t.Fatalf("after_jam on the day itself: %+v", r.Card)
	}
	j.day(1)
	j.sanne.do("GET", "/api/momenten", nil, &r)
	if r.Card == nil || r.Card.Kind != "after_jam" || r.Card.Event != j.ev.ID || r.Card.Band != "De Wolven" {
		t.Fatalf("after_jam = %+v", r.Card)
	}
	// Mia (did not play) has no round, so no card; Lars (host, did not play) neither.
	for _, c := range []*client{j.mia, j.lars} {
		var x momentRes
		c.do("GET", "/api/momenten", nil, &x)
		if x.Card != nil && x.Card.Kind == "after_jam" {
			t.Fatalf("after_jam for someone without a round: %+v", x.Card)
		}
	}
	// Four days later it is no longer "yesterday".
	j.day(4)
	var p momentRes
	j.piet.do("GET", "/api/momenten", nil, &p)
	if p.Card != nil && p.Card.Kind == "after_jam" {
		t.Fatalf("after_jam four days on: %+v", p.Card)
	}
}

func TestMomentExportAndDeletion(t *testing.T) {
	b := newMomentBand(t)
	b.leave()
	b.later(25 * time.Hour)
	c := b.card(b.kees)
	if c == nil {
		t.Fatal("no card")
	}
	b.done(b.kees, c, "mute")
	b.kees.do("PUT", "/api/me/momenten", map[string]any{"on": false}, nil)
	code, body, _ := b.kees.raw("GET", "/api/account/export", nil, nil)
	if code != 200 {
		t.Fatalf("export = %d", code)
	}
	tips := string(unzip(t, body)["tips.json"])
	for _, want := range []string{"getoond", "niet_nu", "\"tips_op_het_juiste_moment\": \"uit\"", "member_left", "mute"} {
		if !strings.Contains(tips, want) {
			t.Fatalf("tips.json lacks %s: %s", want, tips)
		}
	}
	var acct int64
	b.st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, b.ids["Kees"]).Scan(&acct)
	if code := b.kees.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil); code != 200 {
		t.Fatalf("delete = %d", code)
	}
	for _, tbl := range []string{"moment_cards", "moment_mutes", "moment_off"} {
		var n int
		b.st.DB.QueryRow(`SELECT count(*) FROM `+tbl+` WHERE account_id = ?`, acct).Scan(&n)
		if n != 0 {
			t.Fatalf("%s kept %d rows after deletion", tbl, n)
		}
	}
}

package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// "Nog eens samen spelen?" (samen.go, store/samen.go): the round opens the
// day after a jam, a one-sided tick is invisible through every endpoint,
// mutual ticks reveal to both, the 14-day window, blocks, under-16, the
// "Speelde al met je" hint, export and deletion.

type samenPage struct {
	Samen *struct {
		Open   bool                `json:"open"`
		Closes string              `json:"closes"`
		People []store.SamenPerson `json:"people"`
	} `json:"samen"`
	People []scenePerson `json:"people"`
}

type samenJam struct {
	t     *testing.T
	st    *store.Store
	ev    store.Event
	sanne *client // Koperkapel, gitaar
	kees  *client // Koperkapel, drums (Sanne's bandmate: never a pair)
	piet  *client // Derde Band, bas
	anna  *client // Vijfde, zang
	mia   *client // Vierde, gitaar, jonger dan 16
	lars  *client // the host (De Wolven)
	ids   map[string]int64
}

func newSamenJam(t *testing.T) *samenJam {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	derde, _ := st.CreateWorkspace(ctx, "Derde Band")
	vierde, _ := st.CreateWorkspace(ctx, "Vierde")
	vijfde, _ := st.CreateWorkspace(ctx, "Vijfde")
	j := &samenJam{t: t, st: st, ids: map[string]int64{}}
	j.lars = joined(t, ts, st, wolven, "Lars")
	j.sanne = joined(t, ts, st, koper, "Sanne")
	j.kees = joined(t, ts, st, koper, "Kees")
	j.piet = joined(t, ts, st, derde, "Piet")
	j.mia = joined(t, ts, st, vierde, "Mia")
	j.anna = joined(t, ts, st, vijfde, "Anna")
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	st.DB.Exec(`UPDATE members SET minor = 1 WHERE display_name = 'Mia'`)
	for n, c := range map[string]*client{"Lars": j.lars, "Sanne": j.sanne, "Kees": j.kees, "Piet": j.piet, "Mia": j.mia, "Anna": j.anna} {
		var me store.Member
		c.do("GET", "/api/me", nil, &me)
		j.ids[n] = me.ID
	}
	today := time.Now().Format("2006-01-02")
	if code := j.lars.do("POST", "/api/planner/events", map[string]any{"day": today, "part": "avond", "kind": "optreden", "start": "20:00", "state": "optie"}, &j.ev); code != 201 {
		t.Fatalf("event = %d", code)
	}
	setState(t, j.lars, slugOf(t, st, wolven), &j.ev, "bevestigd")
	if code := j.lars.do("PUT", "/api/scene/events/"+itoa(j.ev.ID), map[string]any{"visibility": "hub", "kind": "jam", "region": "Utrecht",
		"instruments": map[string]int{"gitaar": 0, "drums": 0, "bas": 0, "zang": 0}}, nil); code != 200 {
		t.Fatalf("jam = %d", code)
	}
	for _, x := range []struct {
		c    *client
		inst string
	}{{j.sanne, "gitaar"}, {j.kees, "drums"}, {j.piet, "bas"}, {j.anna, "zang"}, {j.mia, "gitaar"}} {
		if code := x.c.do("PUT", "/api/scene/events/"+itoa(j.ev.ID)+"/rsvp", map[string]any{"category": "meespelen", "instrument": x.inst, "show_name": true, "rules": true}, nil); code != 200 {
			t.Fatalf("signup %s = %d", x.inst, code)
		}
	}
	// Two songs: Sanne and Mia take turns on gitaar; the others play both.
	for _, title := range []string{"Stormy Monday", "Sweet Home Chicago"} {
		if code := j.lars.do("POST", "/api/scene/events/"+itoa(j.ev.ID)+"/pool", map[string]any{"title": title}, nil); code != 201 && code != 200 {
			t.Fatalf("pool = %d", code)
		}
	}
	return j
}

// day moves the jam (and its round, once made) n days back from today.
func (j *samenJam) day(n int) {
	d := time.Now().AddDate(0, 0, -n).Format("2006-01-02")
	j.st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, d, j.ev.ID)
	j.st.DB.Exec(`UPDATE samen_rounds SET day = ? WHERE event_id = ?`, d, j.ev.ID)
}

func (j *samenJam) page(c *client) (samenPage, string) {
	var raw json.RawMessage
	if code := c.do("GET", "/api/scene/events/"+itoa(j.ev.ID), nil, &raw); code != 200 {
		j.t.Fatalf("page = %d", code)
	}
	var p samenPage
	json.Unmarshal(raw, &p)
	return p, string(raw)
}

// samenJSON: only the card, as JSON (to compare before and after).
func (j *samenJam) card(c *client) string {
	var raw map[string]json.RawMessage
	c.do("GET", "/api/scene/events/"+itoa(j.ev.ID), nil, &raw)
	return string(raw["samen"])
}

func (j *samenJam) tick(c *client, who string, on bool) (store.SamenPerson, int) {
	var p store.SamenPerson
	code := c.do("PUT", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids[who]), map[string]any{"tick": on}, &p)
	return p, code
}

func bellOf(c *client) []store.BandNotice {
	var counts struct{ Notices int }
	c.do("GET", "/api/convs/counts", nil, &counts)
	var ns []store.BandNotice
	c.do("GET", "/api/notices", nil, &ns)
	return ns
}

func samenNotices(c *client, what string) []store.BandNotice {
	var out []store.BandNotice
	for _, n := range bellOf(c) {
		if n.Kind == "scene-samen" && n.What == what {
			out = append(out, n)
		}
	}
	return out
}

func samenNames(ppl []store.SamenPerson) string {
	var v []string
	for _, p := range ppl {
		v = append(v, p.Name)
	}
	return strings.Join(v, ",")
}

func TestSamenRoundAndPrivacy(t *testing.T) {
	j := newSamenJam(t)
	// The night itself: no card, no prompt.
	if p, _ := j.page(j.sanne); p.Samen != nil {
		t.Fatal("no card on the night itself")
	}
	if len(samenNotices(j.sanne, "prompt")) != 0 {
		t.Fatal("no prompt on the night itself")
	}
	// The day after: one prompt, made when the bell is counted.
	j.day(1)
	ps := samenNotices(j.sanne, "prompt")
	if len(ps) != 1 || ps[0].Count != 2 || ps[0].Event != j.ev.ID || ps[0].Band != "De Wolven" {
		t.Fatalf("prompt: %+v", ps)
	}
	if len(samenNotices(j.sanne, "prompt")) != 1 {
		t.Fatal("the prompt comes once")
	}
	p, _ := j.page(j.sanne)
	if p.Samen == nil || !p.Samen.Open || samenNames(p.Samen.People) != "Piet,Anna" && samenNames(p.Samen.People) != "Anna,Piet" {
		t.Fatalf("Sanne's people: %+v", p.Samen)
	}
	if p.Samen.Closes != time.Now().AddDate(0, 0, 13).Format("2006-01-02") {
		t.Fatalf("closes %s", p.Samen.Closes)
	}
	// Bandmates never; a minor never, on either side.
	if p, _ := j.page(j.mia); p.Samen != nil {
		t.Fatalf("a minor gets no card: %+v", p.Samen)
	}
	if len(samenNotices(j.mia, "prompt")) != 0 {
		t.Fatal("a minor gets no prompt")
	}
	if _, code := j.tick(j.sanne, "Kees", true); code != 404 {
		t.Fatalf("tick a bandmate = %d", code)
	}
	if _, code := j.tick(j.sanne, "Mia", true); code != 404 {
		t.Fatalf("tick a minor = %d", code)
	}
	if _, code := j.tick(j.lars, "Sanne", true); code != 404 {
		t.Fatalf("the host (not a player) ticks = %d", code)
	}

	// ---- a one-sided tick is invisible through every endpoint ----
	pietCard, annaCard, keesCard := j.card(j.piet), j.card(j.anna), j.card(j.kees)
	_, pietPage := j.page(j.piet)
	pietNotices := len(bellOf(j.piet))
	var cardsBefore, cardsAfter json.RawMessage
	j.piet.do("GET", "/api/muzikanten", nil, &cardsBefore)
	if r, code := j.tick(j.sanne, "Piet", true); code != 200 || !r.Ticked || r.Mutual {
		t.Fatalf("Sanne ticks Piet = %d %+v", code, r)
	}
	if j.card(j.piet) != pietCard || j.card(j.anna) != annaCard || j.card(j.kees) != keesCard {
		t.Fatal("a one-sided tick changed someone else's card")
	}
	if _, after := j.page(j.piet); after != pietPage {
		t.Fatalf("a one-sided tick changed Piet's page:\n%s\n%s", pietPage, after)
	}
	if len(bellOf(j.piet)) != pietNotices {
		t.Fatal("a one-sided tick made a notice")
	}
	j.piet.do("GET", "/api/muzikanten", nil, &cardsAfter)
	if string(cardsBefore) != string(cardsAfter) {
		t.Fatal("a one-sided tick changed the directory")
	}
	_, body, _ := j.piet.raw("GET", "/api/account/export", nil, nil)
	if f := unzip(t, body)["samen-spelen.json"]; f == nil || strings.Contains(string(f), "Sanne") {
		t.Fatalf("Piet's export shows Sanne's tick: %s", f)
	}
	_, body, _ = j.sanne.raw("GET", "/api/account/export", nil, nil)
	if f := string(unzip(t, body)["samen-spelen.json"]); !strings.Contains(f, "Piet · Derde Band") || !strings.Contains(strings.Join(strings.Fields(f), ""), `"allebei":[]`) {
		t.Fatalf("Sanne's export holds her own tick: %s", f)
	}
	// Withdraw and tick again: free until mutual.
	if r, code := j.tick(j.sanne, "Piet", false); code != 200 || r.Ticked {
		t.Fatalf("withdraw = %d %+v", code, r)
	}
	j.tick(j.sanne, "Piet", true)

	// ---- mutual: both learn it ----
	r, code := j.tick(j.piet, "Sanne", true)
	if code != 200 || !r.Mutual {
		t.Fatalf("Piet ticks back = %d %+v", code, r)
	}
	ms := samenNotices(j.sanne, "mutual")
	if len(ms) != 1 || ms[0].Band != "Piet · Derde Band" {
		t.Fatalf("Sanne's mutual notice: %+v", ms)
	}
	if ms := samenNotices(j.piet, "mutual"); len(ms) != 1 || ms[0].Band != "Sanne · Koperkapel" {
		t.Fatalf("Piet's mutual notice: %+v", ms)
	}
	if _, code := j.tick(j.sanne, "Piet", false); code != 409 {
		t.Fatalf("withdraw a mutual tick = %d", code)
	}
	if p, _ := j.page(j.sanne); !p.Samen.People[func() int {
		for i, x := range p.Samen.People {
			if x.Name == "Piet" {
				return i
			}
		}
		return 0
	}()].Mutual {
		t.Fatal("Sanne sees the mutual")
	}
	// Nobody else learns anything.
	if j.card(j.anna) != annaCard || j.card(j.kees) != keesCard {
		t.Fatal("a mutual pair changed someone else's card")
	}

	// ---- the hint: jam sign-ups and the Muzikantkaart directory ----
	played := func(c *client, who string) bool {
		p, _ := j.page(c)
		for _, x := range p.People {
			if x.Name == who {
				return x.PlayedWith
			}
		}
		t.Fatalf("%s not listed", who)
		return false
	}
	if !played(j.sanne, "Piet") || !played(j.piet, "Sanne") || played(j.sanne, "Anna") || played(j.anna, "Sanne") {
		t.Fatal("Speelde al met je in Wie komt er")
	}
	j.piet.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Piet", "instruments": []string{"bas"}}, nil)
	j.anna.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Anna", "instruments": []string{"zang"}}, nil)
	cardPlayed := func(c *client, who string) bool {
		var cs []store.PublicCard
		c.do("GET", "/api/muzikanten", nil, &cs)
		for _, x := range cs {
			if x.Name == who {
				return x.PlayedWith
			}
		}
		t.Fatalf("no card for %s", who)
		return false
	}
	if !cardPlayed(j.sanne, "Piet") || cardPlayed(j.sanne, "Anna") || cardPlayed(j.kees, "Piet") {
		t.Fatal("Speelde al met je on the Muzikantkaart")
	}
	// Either can hide the hint, for themselves only.
	if code := j.piet.do("PUT", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Sanne"]), map[string]any{"hidden": true}, nil); code != 200 {
		t.Fatalf("hide = %d", code)
	}
	if played(j.piet, "Sanne") || !played(j.sanne, "Piet") {
		t.Fatal("hiding is per person")
	}
	if code := j.anna.do("PUT", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Sanne"]), map[string]any{"hidden": true}, nil); code != 404 {
		t.Fatalf("hide a one-sided pair = %d", code)
	}

	// ---- getting in touch: no request step ----
	var out struct {
		Space int64  `json:"space"`
		Band  string `json:"band"`
	}
	if code := j.anna.do("POST", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Sanne"])+"/contact", map[string]any{"text": "hoi"}, nil); code != 404 {
		t.Fatalf("contact without a mutual = %d", code)
	}
	if code := j.sanne.do("POST", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Piet"])+"/contact", map[string]any{"text": "Zin in een sessie?", "mode": "bands"}, &out); code != 200 || out.Space == 0 || out.Band == "" {
		t.Fatalf("contact = %d %+v", code, out)
	}
	var again struct{ Space int64 }
	j.piet.do("POST", "/api/scene/events/"+itoa(j.ev.ID)+"/samen/"+itoa(j.ids["Sanne"])+"/contact", map[string]any{"text": "Ja!"}, &again)
	if again.Space != out.Space {
		t.Fatalf("the second contact uses the same space: %d %d", again.Space, out.Space)
	}
	var reqs int
	j.st.DB.QueryRow(`SELECT count(*) FROM contact_requests WHERE state = 'pending'`).Scan(&reqs)
	var msgs int
	j.st.DB.QueryRow(`SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.space_id = ? AND m.body = 'Zin in een sessie?'`, out.Space).Scan(&msgs)
	if reqs != 0 || msgs != 1 {
		t.Fatalf("no request step: %d pending, %d messages", reqs, msgs)
	}
	_, body, _ = j.piet.raw("GET", "/api/account/export", nil, nil)
	if f := string(unzip(t, body)["samen-spelen.json"]); !strings.Contains(f, "Sanne · Koperkapel") {
		t.Fatalf("Piet's export holds the mutual: %s", f)
	}
}

func TestSamenWindowBlocksMinorsDeletion(t *testing.T) {
	j := newSamenJam(t)
	j.day(1)
	bellOf(j.sanne) // the round
	// Anna ticks Piet (one-sided), Sanne and Anna and Sanne and Piet go mutual.
	j.tick(j.anna, "Piet", true)
	j.tick(j.sanne, "Anna", true)
	if r, _ := j.tick(j.anna, "Sanne", true); !r.Mutual {
		t.Fatal("Sanne and Anna mutual")
	}
	j.tick(j.sanne, "Piet", true)
	j.tick(j.piet, "Sanne", true)

	// ---- the 14-day window ----
	j.day(14) // the last day to tick
	if _, code := j.tick(j.piet, "Anna", false); code != 200 {
		t.Fatalf("day 14 still open = %d", code)
	}
	j.tick(j.piet, "Anna", false)
	j.day(15)
	if _, code := j.tick(j.piet, "Anna", true); code != 409 {
		t.Fatalf("tick after the window = %d", code)
	}
	bellOf(j.kees) // anyone's visit sweeps closed rounds
	var left int
	j.st.DB.QueryRow(`SELECT count(*) FROM samen_ticks t WHERE NOT EXISTS(SELECT 1 FROM samen_matches m WHERE m.a = min(t.from_account, t.to_account) AND m.b = max(t.from_account, t.to_account))`).Scan(&left)
	if left != 0 {
		t.Fatalf("%d one-sided ticks kept after the window", left)
	}
	p, _ := j.page(j.sanne)
	if p.Samen == nil || p.Samen.Open || samenNames(p.Samen.People) != "Piet,Anna" && samenNames(p.Samen.People) != "Anna,Piet" {
		t.Fatalf("after the window: only the mutual ones: %+v", p.Samen)
	}
	if p, _ := j.page(j.kees); p.Samen != nil {
		t.Fatal("after the window: nothing for someone without a mutual")
	}

	// ---- blocks remove everything, both ways ----
	if code := j.anna.do("POST", "/api/person-blocks", map[string]any{"member": j.ids["Sanne"]}, nil); code != 201 {
		t.Fatalf("Anna blocks Sanne, a co-player = %d", code)
	}
	if p, _ := j.page(j.sanne); p.Samen == nil || samenNames(p.Samen.People) != "Piet" {
		t.Fatalf("Sanne's card after Anna's block: %+v", p.Samen)
	}
	if p, _ := j.page(j.anna); p.Samen != nil {
		t.Fatalf("Anna's card after her block: %+v", p.Samen)
	}
	for _, c := range []*client{j.sanne, j.anna} {
		for _, n := range samenNotices(c, "mutual") {
			if strings.Contains(n.Band, "Anna") || strings.Contains(n.Band, "Sanne") {
				t.Fatalf("a block leaves the mutual notice: %+v", n)
			}
		}
		p, _ := j.page(c)
		for _, x := range p.People {
			if x.PlayedWith && (x.Name == "Anna" || x.Name == "Sanne") {
				t.Fatal("a block leaves the hint")
			}
		}
	}
	var n int
	j.st.DB.QueryRow(`SELECT count(*) FROM samen_matches m JOIN members x ON x.account_id IN (m.a, m.b) WHERE x.display_name = 'Anna'`).Scan(&n)
	if n != 0 {
		t.Fatal("the block deleted the match")
	}

	// ---- under-16, marked later: nothing shows ----
	j.st.DB.Exec(`UPDATE members SET minor = 1 WHERE display_name = 'Piet'`)
	if p, _ := j.page(j.sanne); p.Samen != nil {
		t.Fatalf("a minor's pair stays hidden: %+v", p.Samen)
	}
	for _, x := range func() []scenePerson { p, _ := j.page(j.sanne); return p.People }() {
		if x.PlayedWith {
			t.Fatal("no hint for a minor")
		}
	}
	j.st.DB.Exec(`UPDATE members SET minor = 0 WHERE display_name = 'Piet'`)
	if p, _ := j.page(j.sanne); p.Samen == nil {
		t.Fatal("unmarked: back")
	}

	// ---- account deletion takes it all, both sides ----
	if code := j.piet.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil); code != 200 {
		t.Fatalf("delete = %d", code)
	}
	for _, q := range []string{`SELECT count(*) FROM samen_ticks`, `SELECT count(*) FROM samen_matches`, `SELECT count(*) FROM samen_pairs p JOIN members m ON m.account_id IN (p.a, p.b) WHERE m.display_name = 'Piet'`,
		`SELECT count(*) FROM scene_notices WHERE kind = 'samen' AND what = 'mutual'`} {
		j.st.DB.QueryRow(q).Scan(&n)
		if n != 0 {
			t.Fatalf("%s = %d after deleting Piet", q, n)
		}
	}
	if p, _ := j.page(j.sanne); p.Samen != nil {
		t.Fatalf("Sanne's card after Piet left: %+v", p.Samen)
	}
}

// 0053 rebuilt scene_notices: the prikbord's kind and post_id (0052) survive.
func TestSamenKeepsPrikbordNotices(t *testing.T) {
	j := newSamenJam(t)
	for _, k := range []string{"prikbord", "samen", "wbw", "digest"} {
		if _, err := j.st.DB.Exec(`INSERT INTO scene_notices(account_id, kind, post_id, created_at) VALUES ((SELECT min(id) FROM accounts), ?, NULL, 1)`, k); err != nil {
			t.Fatalf("kind %s: %v", k, err)
		}
	}
	if _, err := j.st.DB.Exec(`INSERT INTO scene_notices(account_id, kind, created_at) VALUES ((SELECT min(id) FROM accounts), 'nope', 1)`); err == nil {
		t.Fatal("an unknown kind is refused")
	}
}

func TestSamenGroups(t *testing.T) {
	rows := []store.LineupRow{{Slots: []store.Slot{{Player: 1}, {Player: 2}}}, {Slots: []store.Slot{{Player: 3}}}}
	if g := store.SamenGroups(rows, []int64{1, 2, 3}); len(g) != 1 || len(g[0]) != 2 {
		t.Fatalf("line-up rows: %v", g)
	}
	if g := store.SamenGroups(nil, []int64{1, 2, 3}); len(g) != 1 || len(g[0]) != 3 {
		t.Fatalf("no line-up: one group: %v", g)
	}
	if g := store.SamenGroups(nil, []int64{1}); len(g) != 0 {
		t.Fatalf("alone: %v", g)
	}
	d := time.Now().Format("2006-01-02")
	if store.SamenOpen(d, time.Now()) || !store.SamenOpen(d, time.Now().AddDate(0, 0, 1)) || !store.SamenOpen(d, time.Now().AddDate(0, 0, 14)) || store.SamenOpen(d, time.Now().AddDate(0, 0, 15)) {
		t.Fatal("window: the day after, for 14 days")
	}
}

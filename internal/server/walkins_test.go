package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Walk-ins on a jam's night list (walkins.go): the host puts someone who
// walked in on the list with a name and an instrument (both needed); only the host sees
// them; "Nodig uit voor de volgende keer" makes a musician invite on the
// host's own quota and probation, filled in with the walk-in's name and
// instrument; the account it makes lands on the series' next date; the
// list says who joined; walk-ins go 30 days after the night.

type walkInPage struct {
	Walkins      []store.WalkIn `json:"walkins"`
	WalkinInvite *struct {
		OK      bool           `json:"ok"`
		Free    int            `json:"free"`
		Refusal map[string]any `json:"refusal"`
	} `json:"walkin_invite"`
	Lineup []store.LineupRow `json:"lineup"`
}

func walkInsOf(t *testing.T, c *client, id int64) (walkInPage, string) {
	t.Helper()
	var raw json.RawMessage
	want(t, c.do("GET", "/api/scene/events/"+itoa(id), nil, &raw), 200)
	var p walkInPage
	json.Unmarshal(raw, &p)
	return p, string(raw)
}

func TestWalkInsAndInvite(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	maan, _ := st.CreateWorkspace(ctx, "De Maan")
	zon, _ := st.CreateWorkspace(ctx, "De Zon")
	iris := joined(t, ts, st, maan, "Iris") // the host
	bo := joined(t, ts, st, zon, "Bo")      // signed up to play
	trusted(t, st, bo)
	today := time.Now().Format(time.DateOnly)
	var ev store.Event
	if code := iris.do("POST", "/api/planner/events", map[string]any{"kind": "optreden", "part": "avond", "day": today, "start": "20:00"}, &ev); code != 201 {
		t.Fatal(code)
	}
	path := "/api/scene/events/" + itoa(ev.ID)
	if code := iris.do("PUT", path, map[string]any{"visibility": "hub", "kind": "jam", "instruments": map[string]int{"gitaar": 0, "drums": 0},
		"monthly_count": 3, "rev": ev.Rev, "scene_rev": 0}, nil); code != 200 {
		t.Fatalf("jam = %d", code)
	}
	want(t, bo.do("PUT", path+"/rsvp", map[string]any{"category": "meespelen", "instrument": "gitaar", "show_name": true, "rules": true}, nil), 200)
	var next int64
	if err := st.DB.QueryRow(`SELECT id FROM events WHERE series_id IS NOT NULL AND day > ? ORDER BY day LIMIT 1`, today).Scan(&next); err != nil {
		t.Fatal("no next date", err)
	}

	// Only the host puts walk-ins on the list; a name is needed.
	want(t, bo.do("POST", path+"/walkins", map[string]any{"name": "Femke", "instrument": "gitaar"}, nil), 403)
	want(t, iris.do("POST", path+"/walkins", map[string]any{"name": "  ", "instrument": "gitaar"}, nil), 400)
	want(t, iris.do("POST", path+"/walkins", map[string]any{"name": "Femke"}, nil), 400)
	var femke, pim store.WalkIn
	want(t, iris.do("POST", path+"/walkins", map[string]any{"name": "Femke", "instrument": "gitaar"}, &femke), 200)
	want(t, iris.do("POST", path+"/walkins", map[string]any{"name": "Pim", "instrument": "drums"}, &pim), 200)
	p, _ := walkInsOf(t, iris, ev.ID)
	if len(p.Walkins) != 2 || p.Walkins[0].Name != "Femke" || p.Walkins[0].Instrument != "gitaar" || p.Walkins[1].Name != "Pim" {
		t.Fatalf("host list = %+v", p.Walkins)
	}
	// The host is on probation: the list says so before a tap, and the tap is refused.
	if p.WalkinInvite == nil || p.WalkinInvite.OK || p.WalkinInvite.Refusal["reach"] != "probation" {
		t.Fatalf("invite state on probation = %+v", p.WalkinInvite)
	}
	want(t, iris.do("POST", path+"/walkins/"+itoa(femke.ID)+"/invite", nil, nil), 403)

	// A player never sees a walk-in: not on the page, not in the line-up.
	_, raw := walkInsOf(t, bo, ev.ID)
	if strings.Contains(raw, "Femke") || strings.Contains(raw, "walkin") {
		t.Fatalf("a player sees walk-ins: %s", raw)
	}

	// The walk-ins play in the line-up the host sees.
	want(t, iris.do("POST", path+"/pool", map[string]any{"title": "Stormy Monday"}, nil), 201)
	p, _ = walkInsOf(t, iris, ev.ID)
	if len(p.Lineup) == 0 || !strings.Contains(func() string { b, _ := json.Marshal(p.Lineup); return string(b) }(), "Pim") {
		t.Fatalf("host line-up without the walk-in: %+v", p.Lineup)
	}
	_, raw = walkInsOf(t, bo, ev.ID)
	if strings.Contains(raw, "Pim") {
		t.Fatalf("a player sees a walk-in in the line-up: %s", raw)
	}

	// Off probation: one invite per walk-in, on the host's quota.
	trusted(t, st, iris)
	p, _ = walkInsOf(t, iris, ev.ID)
	if !p.WalkinInvite.OK || p.WalkinInvite.Free != 3 {
		t.Fatalf("invite state = %+v", p.WalkinInvite)
	}
	var made madeInvite
	want(t, iris.do("POST", path+"/walkins/"+itoa(femke.ID)+"/invite", nil, &made), 200)
	if !isMusicianCode(made.Token) || made.Path != "/i/"+made.Token || made.Invite.Note != "Femke · gitaar" {
		t.Fatalf("made = %+v", made)
	}
	want(t, iris.do("POST", path+"/walkins/"+itoa(femke.ID)+"/invite", nil, nil), 409)
	var mi myInvites
	want(t, iris.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if mi.Invites.Free != 2 || len(mi.Invites.Open) != 1 || mi.Invites.Open[0].Note != "Femke · gitaar" {
		t.Fatalf("Ik → Uitnodigen = %+v", mi.Invites)
	}
	p, _ = walkInsOf(t, iris, ev.ID)
	if p.Walkins[0].Invited == 0 || p.Walkins[0].Joined || p.WalkinInvite.Free != 2 {
		t.Fatalf("after the invite = %+v %+v", p.Walkins[0], p.WalkinInvite)
	}

	// The link's page fills in the walk-in's name and instrument.
	var info store.MusicianInviteInfo
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+made.Token, nil, &info), 200)
	if !info.Night || info.Name != "Femke" || info.Instrument != "gitaar" || info.Inviter != "Iris" {
		t.Fatalf("invite page = %+v", info)
	}
	// Femke signs up and lands on the series' next date, which she may see.
	f := newClient(t, ts.URL)
	var joinedMe map[string]any
	want(t, f.do("POST", "/api/join", map[string]any{"token": made.Token, "name": "Femke", "instruments": []string{"gitaar"}, "age16": true}, &joinedMe), 200)
	if joinedMe["land"] != "/scene/"+itoa(next) {
		t.Fatalf("land = %v, want the next date %d", joinedMe["land"], next)
	}
	want(t, f.do("GET", "/api/scene/events/"+itoa(next), nil, nil), 200)
	p, _ = walkInsOf(t, iris, ev.ID)
	if !p.Walkins[0].Joined || p.Walkins[0].Invited != 0 {
		t.Fatalf("after joining = %+v", p.Walkins[0])
	}

	// Without a series date it may see, the account lands on the night itself.
	st.DB.Exec(`UPDATE events SET state = 'optie' WHERE series_id IS NOT NULL AND id != ?`, ev.ID)
	var pimInvite madeInvite
	want(t, iris.do("POST", path+"/walkins/"+itoa(pim.ID)+"/invite", nil, &pimInvite), 200)
	joinedMe = nil
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": pimInvite.Token, "name": "Pim", "age16": true}, &joinedMe), 200)
	if joinedMe["land"] != "/scene/"+itoa(ev.ID) {
		t.Fatalf("land without a next date = %v", joinedMe["land"])
	}
	// A plain musician invite lands on Vandaag as before.
	plain := makeMusicianInvite(t, iris, "Joost")
	joinedMe = nil
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": plain.Token, "name": "Joost", "age16": true}, &joinedMe), 200)
	if _, ok := joinedMe["land"]; ok {
		t.Fatalf("a plain invite got a landing: %v", joinedMe["land"])
	}

	// Taking a walk-in off; the quota still holds (the three slots are in use).
	var ilse store.WalkIn
	want(t, iris.do("POST", path+"/walkins", map[string]any{"name": "Ilse", "instrument": "zang"}, &ilse), 200)
	want(t, iris.do("POST", path+"/walkins/"+itoa(ilse.ID)+"/invite", nil, nil), 409)
	p, _ = walkInsOf(t, iris, ev.ID)
	if p.WalkinInvite.OK || p.WalkinInvite.Free != 0 {
		t.Fatalf("full quota = %+v", p.WalkinInvite)
	}
	want(t, bo.do("DELETE", path+"/walkins/"+itoa(ilse.ID), nil, nil), 403)
	want(t, iris.do("DELETE", path+"/walkins/"+itoa(ilse.ID), nil, nil), 204)
	want(t, iris.do("DELETE", path+"/walkins/"+itoa(ilse.ID), nil, nil), 404)

	// Nobody has to clean up: walk-ins go 30 days after the night.
	st.PurgeWalkIns(ctx)
	if p, _ = walkInsOf(t, iris, ev.ID); len(p.Walkins) != 2 {
		t.Fatalf("purged too early: %+v", p.Walkins)
	}
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, time.Now().AddDate(0, 0, -store.WalkInKeepDays-1).Format(time.DateOnly), ev.ID)
	st.PurgeWalkIns(ctx)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM event_walkins`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d walk-ins outlived their night", n)
	}
}

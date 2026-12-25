package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type lineupPlan struct {
	Lineup    []store.LineupSlot
	LineupSet bool `json:"lineup_set"`
	Events    []store.Event
}

// The line-up (K47 step 2): the standing one is automatic until a lid saves
// one; a date follows it until it gets its own copy; only who may manage the
// event changes that copy; aanhang never see who plays.
func TestEventLineup(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	vera := joined(t, ts, st, ws, "Vera")
	nid, bid, vid := meID(noor), meID(bram), meID(vera)
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, vid)
	noor.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil)
	bram.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil)

	var p lineupPlan
	noor.do("GET", dec, nil, &p)
	if p.LineupSet || len(p.Lineup) != 2 || p.Lineup[0] != (store.LineupSlot{Role: "zang", Member: nid, OwnPart: true}) || p.Lineup[1] != (store.LineupSlot{Role: "bas", Member: bid}) {
		t.Fatalf("automatic line-up = %+v set=%v", p.Lineup, p.LineupSet)
	}
	var ev store.Event
	if code := noor.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-19", "part": "avond", "kind": "optreden"}, &ev); code != 201 {
		t.Fatalf("event = %d", code)
	}
	// The standing line-up: a lid saves it; an invaller may not.
	band := []store.LineupSlot{{Role: "zang", Member: nid, OwnPart: true}, {Role: "bas", Member: bid}, {Role: "drums"}}
	if code := vera.do("PUT", "/api/planner/lineup", map[string]any{"slots": band}, nil); code != 403 {
		t.Fatalf("invaller saves the band line-up = %d", code)
	}
	if code := noor.do("PUT", "/api/planner/lineup", map[string]any{"slots": band}, nil); code != 200 {
		t.Fatalf("band line-up = %d", code)
	}
	noor.do("GET", dec, nil, &p)
	if !p.LineupSet || len(p.Lineup) != 3 || len(p.Events) != 1 || len(p.Events[0].Lineup) != 3 || p.Events[0].LineupOwn {
		t.Fatalf("saved line-up = %+v, event follows = %+v", p.Lineup, p.Events)
	}
	// One date: Vera on bass, no drums (an acoustic set). Someone outside the band is refused.
	date := []store.LineupSlot{{Role: "zang", Member: nid, OwnPart: true}, {Role: "bas", Member: vid}}
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: 99999}}}, nil); code != 400 {
		t.Fatalf("a stranger in the line-up = %d", code)
	}
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{}}, nil); code != 400 {
		t.Fatalf("an empty line-up = %d", code)
	}
	if code := vera.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": date}, nil); code != 403 {
		t.Fatalf("an invaller changes a date she did not plan = %d", code)
	}
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": date}, nil); code != 200 {
		t.Fatalf("date line-up = %d", code)
	}
	noor.do("GET", dec, nil, &p)
	if e := p.Events[0]; !e.LineupOwn || len(e.Lineup) != 2 || e.Lineup[1].Member != vid || len(p.Lineup) != 3 {
		t.Fatalf("own copy = %+v, standing = %+v", e, p.Lineup)
	}
	// Readiness reads it: Vera has not answered, so bas is not played yet.
	noor.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-12-19", "part": "avond", "answer": "kan"}, nil)
	r, err := st.Readiness(ctx, mustMember(t, st, ws, nid), "2026-12-01")
	if err != nil || r == nil || r.Lineup.Complete || r.Lineup.Parts != 2 || len(r.Lineup.Missing) != 1 || r.Lineup.Missing[0] != "bas" {
		t.Fatalf("readiness line-up = %+v %v", r, err)
	}
	vera.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-12-19", "part": "avond", "answer": "kan"}, nil)
	if r, _ = st.Readiness(ctx, mustMember(t, st, ws, nid), "2026-12-01"); !r.Lineup.Complete {
		t.Fatalf("with Vera's kan the date is complete: %+v", r.Lineup)
	}
	// Back to the standing line-up.
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": nil}, nil); code != 200 {
		t.Fatalf("reset = %d", code)
	}
	p = lineupPlan{}
	noor.do("GET", dec, nil, &p)
	if p.Events[0].LineupOwn || len(p.Events[0].Lineup) != 3 {
		t.Fatalf("after reset = %+v", p.Events[0])
	}
	// The former Vereist API writes the standing line-up; none goes back to automatic.
	noor.do("PUT", "/api/planner/required", map[string]any{"roles": []string{}}, nil)
	p = lineupPlan{}
	noor.do("GET", dec, nil, &p)
	if p.LineupSet || len(p.Lineup) != 2 {
		t.Fatalf("back to automatic = %+v", p)
	}
}

func mustMember(t *testing.T, st *store.Store, ws, id int64) store.Member {
	t.Helper()
	m, err := st.MemberByID(context.Background(), ws, id)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

// An invaller for one date (K47 step 3): an invite for a date ends the day
// after it; joining puts her on the part in that date's line-up and makes her
// leerlijst from the set; the evening's Bezetting follows (a song decision
// for Bram on bass names Vera that night, not elsewhere). "Ik neem over":
// someone who plays the part takes it once its player cannot.
func TestInvallerForOneDate(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	nid, bid := meID(noor), meID(bram)
	noor.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil)
	bram.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil)
	want(t, noor.do("PUT", "/api/planner/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "zang", Member: nid, OwnPart: true}, {Role: "bas", Member: bid}}}, nil), 200)
	song, _ := mkSong(t, noor, "Title: Avondlicht\n\n[Vers]\nC\n")
	var sl store.Setlist
	want(t, noor.do("POST", "/api/setlists", map[string]any{"name": "Kade", "items": []SetItem{{Song: song}}}, &sl), 201)
	var ev, other store.Event
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": "2030-07-12", "part": "avond", "kind": "optreden", "setlist": sl.ID}, &ev), 201)
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": "2030-07-19", "part": "avond", "kind": "optreden", "setlist": sl.ID}, &other), 201)
	// A song decision for the band: Bram plays bass with a cue.
	root := "/api/songroles/" + itoa(song)
	var r store.SongRoles
	want(t, noor.do("GET", root, nil, &r), 200)
	bas := store.SongPart{Key: "role:bas", Label: "bas", Instrument: "bas", Cue: "Slap", State: "assigned", Players: []store.SongPlayer{{ID: bid}}}
	want(t, noor.do("PUT", root, store.RoleEdit{Base: r.Base, Key: "role:bas", Part: &bas}, nil), 200)

	// The invite: for a cancelled or someone else's date it is refused.
	want(t, noor.do("POST", "/api/invites", map[string]any{"tier": "lid", "event": ev.ID, "role": "bas"}, nil), 400)
	want(t, noor.do("POST", "/api/invites", map[string]any{"tier": "invaller", "event": 99999, "role": "bas"}, nil), 400)
	var link struct{ Token, Until string }
	want(t, noor.do("POST", "/api/invites", map[string]any{"tier": "invaller", "event": ev.ID, "role": "bas"}, &link), 200)
	if link.Until != "2030-07-13" {
		t.Fatalf("until = %q, want the day after the date", link.Until)
	}
	vera := newClient(t, noor.url)
	p, path := requestJoin(t, noor, vera, link.Token, "Vera")
	want(t, noor.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, vera.do("POST", "/api/claim", p, nil), 200)
	vid := meID(vera)
	// A second lid lets the invaller in (the band's usual rule).
	var pend []store.TierRequest
	want(t, bram.do("GET", "/api/approvals", nil, &pend), 200)
	for _, q := range pend {
		want(t, bram.do("POST", "/api/approvals/"+itoa(q.ID), map[string]bool{"approve": true}, nil), 200)
	}
	var until, tier string
	st.DB.QueryRow(`SELECT coalesce(invaller_until,''), tier FROM members WHERE id=?`, vid).Scan(&until, &tier)
	if until != "2030-07-13" || tier != "invaller" {
		t.Fatalf("member until = %q (tier %s)", until, tier)
	}
	slots, own, err := st.EventLineup(ctx, ws, ev.ID)
	if err != nil || !own || len(slots) != 2 || slots[1] != (store.LineupSlot{Role: "bas", Member: vid}) {
		t.Fatalf("date line-up = %+v own=%v %v", slots, own, err)
	}
	if s2, own2, _ := st.EventLineup(ctx, ws, other.ID); own2 || s2[1].Member != bid {
		t.Fatalf("another date changed: %+v", s2)
	}
	var list, items int64
	st.DB.QueryRow(`SELECT coalesce(event_id,0), (SELECT count(*) FROM work_items WHERE learn_list = l.id) FROM learn_lists l WHERE member_id = ?`, vid).Scan(&list, &items)
	if list != ev.ID || items != 1 {
		t.Fatalf("leerlijst event=%d items=%d", list, items)
	}
	// The evening's Bezetting follows the date: Vera plays bass, the cue stays.
	partOf := func(path string) store.SongPart {
		t.Helper()
		var r store.SongRoles
		want(t, noor.do("GET", path, nil, &r), 200)
		for _, x := range r.Parts {
			if x.Key == "role:bas" {
				return x
			}
		}
		t.Fatalf("no bass part at %s: %+v", path, r.Parts)
		return store.SongPart{}
	}
	if x := partOf(root + "?set=" + itoa(sl.ID) + "&event=" + itoa(ev.ID)); len(x.Players) != 1 || x.Players[0].ID != vid || x.Cue != "Slap" {
		t.Fatalf("that evening's bass = %+v", x)
	}
	if x := partOf(root + "?set=" + itoa(other.Setlist) + "&event=" + itoa(other.ID)); len(x.Players) != 1 || x.Players[0].ID != bid {
		t.Fatalf("another evening's bass = %+v", x)
	}
	if x := partOf(root); x.Players[0].ID != bid {
		t.Fatalf("the song's bass = %+v", x)
	}

	// Ik neem over: not while Vera may play, not a part you do not play.
	take := "/api/planner/events/" + itoa(ev.ID) + "/lineup/take"
	want(t, bram.do("POST", take, map[string]string{"role": "bas"}, nil), 409)
	want(t, vera.do("PUT", "/api/planner/availability", map[string]any{"day": ev.Day, "part": "avond", "answer": "niet"}, nil), 204)
	want(t, noor.do("POST", take, map[string]string{"role": "bas"}, nil), 400)
	// ROB-3: the answer fails after the line-up was written (a dropped connection, a busy
	// writer): neither lands, so the line-up never names Bram while his answer disagrees.
	if _, err := st.DB.Exec(`CREATE TRIGGER rob3_take BEFORE INSERT ON availability WHEN NEW.answer = 'kan' BEGIN SELECT RAISE(ABORT, 'dropped'); END`); err != nil {
		t.Fatal(err)
	}
	want(t, bram.do("POST", take, map[string]string{"role": "bas"}, nil), 500)
	if slots, _, _ = st.EventLineup(ctx, ws, ev.ID); slots[1].Member == bid {
		t.Fatalf("half a take-over: the line-up names Bram without his answer: %+v", slots)
	}
	st.DB.Exec(`DROP TRIGGER rob3_take`)
	want(t, bram.do("POST", take, map[string]string{"role": "bas"}, nil), 200)
	// The same tap again (its answer lost on the way): the same result, one slot.
	want(t, bram.do("POST", take, map[string]string{"role": "bas"}, nil), 200)
	if slots, _, _ = st.EventLineup(ctx, ws, ev.ID); slots[1].Member != bid || countMember(slots, bid) != 1 {
		t.Fatalf("after take-over = %+v", slots)
	}
	var ans string
	st.DB.QueryRow(`SELECT answer FROM availability WHERE member_id=? AND day=?`, bid, ev.Day).Scan(&ans)
	if ans != "kan" {
		t.Fatalf("Bram's answer = %q", ans)
	}
}

func TestPersonRoles(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	n, b := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram")
	nid, bid := meID(n), meID(b)
	want(t, b.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas", "gitaar"}, "usual": []string{"bas"}}, nil), 200)
	var orig, line lineupPlan
	want(t, n.do("GET", dec, nil, &orig), 200)
	path := "/api/planner/lineup"
	slots := []store.LineupSlot{{Member: nid, Role: "zang", OwnPart: true}, {Member: bid, Role: "bas", Lead: true}, {Member: bid, Role: "tweede stem"}}
	body := map[string]any{"base": orig.Lineup, "slots": slots}
	want(t, n.do("PUT", path, body, &line), 200)
	want(t, n.do("PUT", path, body, nil), 409)
	var notices []store.Notice
	want(t, b.do("GET", "/api/notices", nil, &notices), 200)
	roles := 0
	for _, x := range notices {
		if x.Kind == "roles" && x.By == "Noor" {
			roles++
		}
	}
	var audits int
	st.DB.QueryRow(`SELECT COUNT(*) FROM admin_log WHERE action='roles'`).Scan(&audits)
	if roles != 1 || audits != 1 {
		t.Fatalf("expected one notice and audit row, got %v and %d", notices, audits)
	}
	var me store.Member
	want(t, b.do("GET", "/api/me", nil, &me), 200)
	if len(me.Usual) != 2 || len(me.Roles) != 3 {
		t.Fatalf("usual and occasional roles: %+v", me.MemberRoles)
	}
	var ev store.Event
	want(t, n.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-19", "part": "avond", "kind": "optreden"}, &ev), 201)
	want(t, n.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": slots, "base": line.Lineup}, nil), 200)
	want(t, b.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas", "piano"}}, nil), 200)
	band, _, err := st.BandLineup(ctx, ws)
	if err != nil || len(band) != 3 || band[2].Role == "tweede stem" || !band[1].Lead {
		t.Fatalf("profile edits update the band: %+v %v", band, err)
	}
	date, own, err := st.EventLineup(ctx, ws, ev.ID)
	if err != nil || !own || len(date) != 3 || date[2].Role != "tweede stem" || date[2].OwnPart {
		t.Fatalf("date copy changed: %+v %v", date, err)
	}
}

func countMember(slots []store.LineupSlot, id int64) (n int) {
	for _, x := range slots {
		if x.Member == id {
			n++
		}
	}
	return
}

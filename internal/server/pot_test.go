package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func potShares(ids ...int64) []map[string]any {
	out := []map[string]any{}
	for _, id := range ids {
		out = append(out, map[string]any{"member": id})
	}
	return out
}

func balances(p store.Pot) map[int64]int64 {
	out := map[int64]int64{}
	for _, b := range p.Balances {
		out[b.Member] = b.Balance
	}
	return out
}

// The café gig scenario: €300 cash (Sanne has it), split
// equally among the four who played, minus a €40 room cost (Jan paid) and
// Sanne's 80 km at €0.21. Then a verrekend, the CSV and the stale guard.
func TestPotGigSplitAndExport(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Wolven")
	sc, jc, ec, bc := joined(t, ts, st, ws, "Sanne"), joined(t, ts, st, ws, "Jan"), joined(t, ts, st, ws, "Eva"), joined(t, ts, st, ws, "Bas")
	sanne, jan, eva, bas := meID(sc), meID(jc), meID(ec), meID(bc)
	var ev store.Event
	want(t, sc.do("POST", "/api/planner/events", map[string]any{"day": "2026-11-14", "part": "avond", "kind": "optreden", "place": "Café De Ster"}, &ev), 201)

	var gage store.PotEntry
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "day": "2026-11-14", "event": ev.ID, "description": "Gage", "amount": 30000,
		"holder": sanne, "split": "equal", "shares": potShares(sanne, jan, eva, bas)}, &gage), 201)
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "category": "oefenruimte", "day": "2026-11-14", "event": ev.ID, "description": "Zaalhuur",
		"amount": 4000, "holder": jan, "shares": potShares(sanne, jan, eva, bas)}, nil), 201)
	var km store.PotEntry
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "category": "rijden", "day": "2026-11-14", "event": ev.ID, "description": "Rijden",
		"amount": 1, "km": 80, "rate": 21, "seats": 3, "holder": sanne, "shares": potShares(sanne, jan, eva, bas)}, &km), 201)
	if km.Amount != 1680 || km.CoveredBy != gage.ID {
		t.Fatalf("km entry = %+v", km)
	}
	var p store.Pot
	want(t, jc.do("GET", "/api/pot?year=2026", nil, &p), 200)
	if len(p.Entries) != 3 || p.Entries[0].Net != 30000-4000-1680 || p.Summary == nil || p.Summary.Income != 30000 || p.Summary.Km != 80 || p.Summary.ByCat["oefenruimte"] != 4000 {
		t.Fatalf("pot = %+v", p)
	}
	b := balances(p)
	if b[sanne] != 6080+1680-30000 || b[jan] != 6080+4000 || b[eva] != 6080 || b[bas] != 6080 {
		t.Fatalf("balances = %v", b)
	}

	// Verrekend: Sanne pays Jan out (cash, outside the app).
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "verrekend", "day": "2026-11-15", "amount": 10080, "holder": sanne, "to": jan}, nil), 201)
	want(t, sc.do("GET", "/api/pot?year=2026", nil, &p), 200)
	if b := balances(p); b[jan] != 0 || b[sanne] != 6080+1680-30000+10080 {
		t.Fatalf("after verrekend = %v", b)
	}
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "verrekend", "day": "2026-11-15", "amount": 100, "holder": jan, "to": jan}, nil), 400)

	// Invaller on a fixed fee first; a custom split with only zero weights does not work out.
	fee := int64(5000)
	var fx store.PotEntry
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "day": "2026-12-01", "amount": 20000, "holder": 0, "split": "fixed",
		"shares": []map[string]any{{"member": sanne}, {"member": bas, "fee": fee}, {"member": jan}}}, &fx), 201)
	if fx.Shares[0].Amount != 7500 || fx.Shares[1].Amount != 7500 || fx.Shares[2].Amount != 5000 {
		t.Fatalf("fixed split = %+v", fx.Shares)
	}
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "day": "2026-12-01", "amount": 100, "split": "custom",
		"shares": []map[string]any{{"member": sanne, "weight": 0}}}, nil), 400)
	want(t, sc.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "day": "2026-12-01", "amount": 100, "shares": potShares()}, nil), 400)

	// Stale rev: no silent overwrite.
	upd := map[string]any{"kind": "inkomst", "day": "2026-11-14", "event": ev.ID, "description": "Gage (contant)", "amount": 30000, "holder": sanne, "shares": potShares(sanne, jan, eva, bas), "rev": gage.Rev}
	want(t, sc.do("PUT", "/api/pot/entries/"+itoa(gage.ID), upd, nil), 200)
	want(t, jc.do("PUT", "/api/pot/entries/"+itoa(gage.ID), upd, nil), 409)

	// CSV: a header, one row per entry, Dutch decimals, a column per account.
	code, csv, hdr := sc.raw("GET", "/api/pot/export?year=2026", nil, nil)
	text := string(csv)
	if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "text/csv") || !strings.Contains(text, "Datum;Soort;Categorie") ||
		!strings.Contains(text, "300,00") || !strings.Contains(text, "80 x 0,21") || !strings.Contains(text, "Sanne -> Jan") || strings.Count(text, "\r\n") != 6 {
		t.Fatalf("csv = %d %q", code, text)
	}
}

// Money is band-internal: an invaller sees only the lines they are in (only
// their own part), aanhang nothing, another band never this pot.
func TestPotPrivacy(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	v := newClient(t, ts.URL)
	inviteAs(t, a, b, v, "invaller", "Vera")
	g := newClient(t, ts.URL)
	inviteAs(t, a, b, g, "aanhang", "Groupie")
	x := joined(t, ts, st, ws2, "Xander")
	aid, bid, vid := meID(a), meID(b), meID(v)

	want(t, a.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "day": "2026-10-03", "amount": 30000, "holder": aid, "shares": potShares(aid, bid, vid), "description": "Bruiloft"}, nil), 201)
	want(t, a.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "category": "gear", "day": "2026-10-04", "amount": 9000, "holder": bid, "shares": potShares(aid, bid), "description": "Snaren en kabels"}, nil), 201)

	var p store.Pot
	want(t, v.do("GET", "/api/pot?year=2026", nil, &p), 200)
	if !p.Limited || len(p.Entries) != 1 || p.Entries[0].Amount != 0 || p.Entries[0].Holder != -1 || len(p.Entries[0].Shares) != 1 ||
		p.Entries[0].Shares[0].Member != vid || p.Entries[0].Mine != 10000 || p.Summary != nil || p.Kas != 0 {
		t.Fatalf("invaller pot = %+v", p)
	}
	if len(p.Balances) != 1 || p.Balances[0].Member != vid || p.Balances[0].Balance != 10000 || len(p.Names) != 1 {
		t.Fatalf("invaller balances = %+v names %v", p.Balances, p.Names)
	}
	_, raw, _ := v.raw("GET", "/api/pot?year=2026", nil, nil)
	for _, leak := range []string{"Snaren", "Anna", "Bas", "30000", "9000"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("invaller sees %q: %s", leak, raw)
		}
	}
	want(t, v.do("POST", "/api/pot/entries", map[string]any{"kind": "verrekend", "day": "2026-10-05", "amount": 100, "holder": vid, "to": aid}, nil), 403)
	want(t, v.do("GET", "/api/pot/export?year=2026", nil, nil), 403)
	want(t, g.do("GET", "/api/pot?year=2026", nil, nil), 403)

	// Another band: its own (empty) pot, and no way to touch this one.
	want(t, x.do("GET", "/api/pot?year=2026", nil, &p), 200)
	if len(p.Entries) != 0 || len(p.Balances) != 0 {
		t.Fatalf("other band sees = %+v", p)
	}
	_, raw, _ = x.raw("GET", "/api/pot?year=2026", nil, nil)
	if strings.Contains(string(raw), "Bruiloft") || strings.Contains(string(raw), "Anna") {
		t.Fatalf("other band leak: %s", raw)
	}
	want(t, x.do("POST", "/api/pot/entries", map[string]any{"kind": "verrekend", "day": "2026-10-05", "amount": 100, "holder": aid, "to": 0}, nil), 400)
	var ent store.Pot
	a.do("GET", "/api/pot?year=2026", nil, &ent)
	want(t, x.do("DELETE", "/api/pot/entries/"+itoa(ent.Entries[0].ID), nil, nil), 404)
}

// A jam room cost shared between two bands: each band's share is a
// proposal in its own pot; a lid accepts it (a cost entry) or declines it.
// The other band sees the item and its split, never the pot.
func TestSharedCostAcceptance(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	ws3, _ := st.CreateWorkspace(ctx, "Drie")
	a := joined(t, ts, st, ws, "Anna")
	x := joined(t, ts, st, ws2, "Xander")
	z := joined(t, ts, st, ws3, "Zoe")
	space(t, a, x)
	aid, xid := meID(a), meID(x)
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-11-20", "part": "avond", "kind": "optreden", "place": "Jamzaal"}, &ev), 201)
	want(t, a.do("POST", "/api/pot/entries", map[string]any{"kind": "inkomst", "day": "2026-11-20", "event": ev.ID, "amount": 20000, "holder": aid, "shares": potShares(aid)}, nil), 201)

	var cands []store.BandRef
	want(t, a.do("GET", "/api/shared-costs/candidates", nil, &cands), 200)
	if len(cands) != 1 || cands[0].ID != ws2 {
		t.Fatalf("candidates = %+v", cands)
	}
	// Drie shares no space with Een: it can't be put on the bill.
	want(t, a.do("POST", "/api/shared-costs", map[string]any{"event": ev.ID, "description": "Zaalhuur jam", "amount": 15000, "split": "band",
		"bands": []map[string]any{{"band": ws3, "players": 1}}}, nil), 403)
	var c store.SharedCost
	want(t, a.do("POST", "/api/shared-costs", map[string]any{"event": ev.ID, "description": "Zaalhuur jam", "amount": 15001, "split": "players",
		"bands": []map[string]any{{"band": ws, "players": 4}, {"band": ws2, "players": 2}}}, &c), 201)
	if len(c.Bands) != 2 || c.Bands[0].Amount != 10001 || c.Bands[1].Amount != 5000 || c.Day != "2026-11-20" {
		t.Fatalf("split = %+v", c)
	}
	// Twee sees the proposal in its pot, without Een's event or pot.
	var p2 store.Pot
	want(t, x.do("GET", "/api/pot?year=2026", nil, &p2), 200)
	if len(p2.Proposals) != 1 || p2.Proposals[0].Event != 0 || p2.Proposals[0].OriginName != "Een" || len(p2.Entries) != 0 {
		t.Fatalf("Twee's pot = %+v", p2)
	}
	_, raw, _ := x.raw("GET", "/api/shared-costs", nil, nil)
	if strings.Contains(string(raw), "20000") || strings.Contains(string(raw), "inkomst") {
		t.Fatalf("Twee sees Een's pot: %s", raw)
	}
	want(t, z.do("POST", "/api/shared-costs/"+itoa(c.ID)+"/accept", map[string]any{"holder": 0, "shares": []int64{meID(z)}}, nil), 404)
	// ROB-3: the status flip fails after the entry was written (a dropped connection, a
	// busy writer): nothing is booked and the proposal still asks.
	if _, err := st.DB.Exec(`CREATE TRIGGER rob3_flip BEFORE UPDATE OF status ON shared_cost_bands WHEN NEW.status = 'geaccepteerd' BEGIN SELECT RAISE(ABORT, 'dropped'); END`); err != nil {
		t.Fatal(err)
	}
	want(t, x.do("POST", "/api/shared-costs/"+itoa(c.ID)+"/accept", map[string]any{"holder": xid, "shares": []int64{xid}}, nil), 500)
	want(t, x.do("GET", "/api/pot?year=2026", nil, &p2), 200)
	if len(p2.Proposals) != 1 || len(p2.Entries) != 0 {
		t.Fatalf("half an accept left behind: %+v", p2)
	}
	st.DB.Exec(`DROP TRIGGER rob3_flip`)
	// Twee accepts: its share becomes a cost in its pot.
	var acc struct {
		Cost  store.SharedCost
		Entry store.PotEntry
	}
	want(t, x.do("POST", "/api/shared-costs/"+itoa(c.ID)+"/accept", map[string]any{"holder": xid, "shares": []int64{xid}}, &acc), 200)
	if acc.Entry.Amount != 5000 || acc.Entry.Category != "gedeeld" || acc.Entry.Event != 0 || !strings.Contains(acc.Entry.Description, "gedeeld met Een") {
		t.Fatalf("Twee's entry = %+v", acc.Entry)
	}
	// The same tap again (its answer lost on the way): the same entry, never a second one.
	first := acc.Entry.ID
	acc.Entry = store.PotEntry{}
	want(t, x.do("POST", "/api/shared-costs/"+itoa(c.ID)+"/accept", map[string]any{"holder": xid, "shares": []int64{xid}}, &acc), 200)
	if acc.Entry.ID != first {
		t.Fatalf("retry entry = %d, want %d", acc.Entry.ID, first)
	}
	want(t, x.do("GET", "/api/pot?year=2026", nil, &p2), 200)
	if len(p2.Proposals) != 0 || len(p2.Entries) != 1 || balances(p2)[xid] != 0 {
		t.Fatalf("Twee after accepting = %+v", p2)
	}
	// Een accepts: its share keeps the event and comes off the gage first.
	want(t, a.do("POST", "/api/shared-costs/"+itoa(c.ID)+"/accept", map[string]any{"holder": aid, "shares": []int64{aid}}, &acc), 200)
	if acc.Entry.Event != ev.ID || acc.Entry.CoveredBy == 0 {
		t.Fatalf("Een's entry = %+v", acc.Entry)
	}
	var p1 store.Pot
	a.do("GET", "/api/pot?year=2026", nil, &p1)
	if p1.Entries[0].Net != 20000-10001 {
		t.Fatalf("Een's gage net = %+v", p1.Entries[0])
	}
	// Een can't withdraw it now that Twee accepted; Twee can't delete Een's item.
	want(t, a.do("DELETE", "/api/shared-costs/"+itoa(c.ID), nil, nil), 409)
	want(t, x.do("DELETE", "/api/shared-costs/"+itoa(c.ID), nil, nil), 403)
	// Declining a fresh proposal.
	var c2 store.SharedCost
	want(t, a.do("POST", "/api/shared-costs", map[string]any{"day": "2026-11-21", "description": "PA huur", "amount": 6000, "split": "band",
		"bands": []map[string]any{{"band": ws2}}}, &c2), 201)
	want(t, x.do("POST", "/api/shared-costs/"+itoa(c2.ID)+"/decline", nil, &c2), 200)
	if c2.Bands[1].Status != "afgewezen" || c2.Bands[1].DecidedBy != "Xander" {
		t.Fatalf("declined = %+v", c2.Bands)
	}
	want(t, a.do("DELETE", "/api/shared-costs/"+itoa(c2.ID), nil, nil), 204)
}

// A shared rehearsal room: lid-to-lid join code, rent split by the agreed
// shares, and a booking calendar that shows conflicts.
func TestRoomRentAndBookings(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	ws3, _ := st.CreateWorkspace(ctx, "Drie")
	a := joined(t, ts, st, ws, "Anna")
	x := joined(t, ts, st, ws2, "Xander")
	z := joined(t, ts, st, ws3, "Zoe")
	var room store.Room
	want(t, a.do("POST", "/api/rooms", map[string]any{"name": "De Kelder", "rent": 30000}, &room), 201)
	want(t, x.do("GET", "/api/rooms/"+itoa(room.ID), nil, nil), 404)
	var code struct{ Code string }
	want(t, a.do("POST", "/api/rooms/"+itoa(room.ID)+"/code", nil, &code), 200)
	// Joining links two bands: a new account (probation, trust.go) cannot yet.
	want(t, z.do("POST", "/api/rooms/join", map[string]any{"code": code.Code}, nil), 403)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	want(t, z.do("POST", "/api/rooms/join", map[string]any{"code": "ZZZZ-ZZZZ"}, nil), 404)
	want(t, x.do("POST", "/api/rooms/join", map[string]any{"code": strings.ToLower(strings.ReplaceAll(code.Code, "-", " "))}, &room), 200)
	want(t, z.do("POST", "/api/rooms/join", map[string]any{"code": code.Code}, nil), 404) // single use
	if len(room.Bands) != 2 || room.Bands[1].JoinedBy != "Xander" {
		t.Fatalf("room = %+v", room)
	}
	want(t, x.do("PUT", "/api/rooms/"+itoa(room.ID), map[string]any{"name": "De Kelder", "rent": 30000, "shares": map[string]int64{itoa(ws): 2, itoa(ws2): 1}}, &room), 200)
	var c store.SharedCost
	want(t, a.do("POST", "/api/rooms/"+itoa(room.ID)+"/rent", map[string]any{"month": "2026-12"}, &c), 201)
	if c.Split != "shares" || c.Bands[0].Amount != 20000 || c.Bands[1].Amount != 10000 || c.RoomName != "De Kelder" {
		t.Fatalf("rent split = %+v", c)
	}
	want(t, x.do("POST", "/api/rooms/"+itoa(room.ID)+"/rent", map[string]any{"month": "2026-12"}, nil), 409)
	var acc struct{ Entry store.PotEntry }
	want(t, x.do("POST", "/api/shared-costs/"+itoa(c.ID)+"/accept", map[string]any{"holder": 0, "shares": []int64{0}}, &acc), 200)
	if acc.Entry.Category != "oefenruimte" || acc.Entry.Amount != 10000 {
		t.Fatalf("rent entry = %+v", acc.Entry)
	}

	// Bookings: an overlap is allowed and shown to both bands; notes stay with their band.
	var b1, b2, b3 store.Booking
	want(t, a.do("POST", "/api/rooms/"+itoa(room.ID)+"/bookings", map[string]any{"day": "2026-12-08", "start": "19:00", "until": "22:00", "note": "sleutel bij de bar"}, &b1), 201)
	want(t, x.do("POST", "/api/rooms/"+itoa(room.ID)+"/bookings", map[string]any{"day": "2026-12-08", "start": "21:00", "until": "23:00"}, &b2), 201)
	want(t, x.do("POST", "/api/rooms/"+itoa(room.ID)+"/bookings", map[string]any{"day": "2026-12-08", "start": "22:00", "until": "23:30"}, &b3), 201)
	if len(b2.Conflicts) != 1 || b2.Conflicts[0] != b1.ID || len(b3.Conflicts) != 1 || b3.Conflicts[0] != b2.ID {
		t.Fatalf("conflicts = %+v %+v", b2, b3)
	}
	want(t, x.do("POST", "/api/rooms/"+itoa(room.ID)+"/bookings", map[string]any{"day": "2026-12-08", "start": "23:00", "until": "22:00"}, nil), 400)
	var slots []store.Room
	want(t, x.do("GET", "/api/rooms?day=2026-12-08", nil, &slots), 200)
	if len(slots) != 1 || len(slots[0].Bookings) != 3 || slots[0].Bookings[0].Note != "" || len(slots[0].Bookings[0].Conflicts) != 1 {
		t.Fatalf("shared rehearsal day = %+v", slots)
	}
	slots = nil
	want(t, x.do("GET", "/api/rooms?day=2026-12-09", nil, &slots), 200)
	if len(slots) != 1 || len(slots[0].Bookings) != 0 {
		t.Fatal("other day's bookings")
	}
	want(t, z.do("GET", "/api/rooms?day=2026-12-08", nil, &slots), 200)
	if len(slots) != 0 {
		t.Fatal("outside room")
	}
	want(t, x.do("GET", "/api/rooms?day=invalid", nil, nil), 400)
	var seen store.Room
	want(t, x.do("GET", "/api/rooms/"+itoa(room.ID)+"?from=2026-12-01&to=2026-12-31", nil, &seen), 200)
	if len(seen.Bookings) != 3 || seen.Bookings[0].Note != "" || seen.Bookings[0].BandName != "Een" || len(seen.Bookings[0].Conflicts) != 1 {
		t.Fatalf("Twee's calendar = %+v", seen.Bookings)
	}
	want(t, x.do("DELETE", "/api/rooms/"+itoa(room.ID)+"/bookings/"+itoa(b1.ID), nil, nil), 404)
	want(t, a.do("DELETE", "/api/rooms/"+itoa(room.ID)+"/bookings/"+itoa(b1.ID), nil, nil), 204)
	want(t, x.do("POST", "/api/rooms/"+itoa(room.ID)+"/leave", nil, nil), 204)
	want(t, x.do("GET", "/api/rooms/"+itoa(room.ID), nil, nil), 404)
	var rs []store.Room
	want(t, a.do("GET", "/api/rooms", nil, &rs), 200)
	if len(rs) != 1 || len(rs[0].Bands) != 1 {
		t.Fatalf("rooms after leaving = %+v", rs)
	}
}

package server

import (
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Invalwerk (E92): a dep's own ledger. Kees is asked through Invaller zoeken
// with a fee, joins De Wolven for one gig and plays it: the job and the
// band's fee appear by themselves. He ticks Betaald, sets his own amount and
// a note, and types a job of a band off Akkoord. Nobody else sees any of
// it: not Lars (a lid of that band, also a server admin), not the band's
// Pot or export. The job stays his after the membership ends; a cancelled
// gig is marked, never dropped silently once touched; Weghalen sticks.

type invalwerkRes struct {
	Jobs    []store.DepJob   `json:"jobs"`
	Summary store.DepSummary `json:"summary"`
	Today   string           `json:"today"`
}

func ledger(t *testing.T, c *client) invalwerkRes {
	t.Helper()
	var out invalwerkRes
	want(t, c.do("GET", "/api/me/invalwerk", nil, &out), 200)
	return out
}

// keesPlaysOneGig: Lars asks with € 125,50, picks Kees, Kees joins De Wolven
// as an invaller for that date (on the basgitaar part) and is let in.
func keesPlaysOneGig(t *testing.T, w *invalWorld) store.Event {
	t.Helper()
	var ev store.Event
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(invalDay), "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "20:30", "place": "West"}, &ev), 201)
	var asked struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht", "fee": 12550}, &asked), 201)
	req := asked.Requests[0]
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "kan"}, nil), 200)
	page, _ := w.page(w.lars, ev.ID)
	want(t, w.lars.do("POST", "/api/invaller/verzoeken/"+itoa(req.ID)+"/pick", map[string]any{"ask": page.Requests[0].Answers[0].ID, "text": "Welkom"}, nil), 200)
	var link struct{ Token string }
	want(t, w.lars.do("POST", "/api/invites", map[string]any{"tier": "invaller", "event": ev.ID, "role": req.Instrument, "after": "aanhang"}, &link), 200)
	var pending store.Pending
	want(t, w.kees.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Kees", "age16": true}, &pending), 202)
	var list []store.Request
	want(t, w.lars.do("GET", "/api/requests", nil, &list), 200)
	want(t, w.lars.do("POST", "/api/requests/"+itoa(list[0].ID), map[string]bool{"approve": true}, nil), 204)
	want(t, w.kees.do("POST", "/api/claim", pending, nil), 200)
	var approvals []store.TierRequest
	want(t, w.piet.do("GET", "/api/approvals", nil, &approvals), 200)
	for _, a := range approvals {
		want(t, w.piet.do("POST", "/api/approvals/"+itoa(a.ID), map[string]bool{"approve": true}, nil), 200)
	}
	return ev
}

func TestInvalwerkDerivesFromTheBand(t *testing.T) {
	w := newInvalWorld(t)
	before := ledger(t, w.kees)
	if len(before.Jobs) != 0 {
		t.Fatalf("no jobs before he plays: %+v", before.Jobs)
	}
	ev := keesPlaysOneGig(t, w)
	got := ledger(t, w.kees)
	if len(got.Jobs) != 1 {
		t.Fatalf("one job from De Wolven: %+v", got.Jobs)
	}
	j := got.Jobs[0]
	if j.Source != "band" || j.Band != "De Wolven" || j.Day != ev.Day || j.Part != "basgitaar" || j.Place != "West" ||
		j.BandFee == nil || *j.BandFee != 12550 || j.Fee == nil || *j.Fee != 12550 || j.Paid != 0 || j.Stale != "" || j.BandSlug != w.sw {
		t.Fatalf("derived job: %+v", j)
	}
	if got.Summary.Coming != 1 || got.Summary.Open != 0 {
		t.Fatalf("a job still to come is not owed yet: %+v", got.Summary)
	}
	// The band books the gage with his fixed fee: the band's figure is his share in the Pot.
	var guest int64
	w.st.DB.QueryRow(`SELECT id FROM members WHERE display_name = 'Kees' AND workspace_id = (SELECT workspace_id FROM events WHERE id = ?)`, ev.ID).Scan(&guest)
	want(t, w.lars.do("POST", "/api/pot/entries", map[string]any{"event": ev.ID, "day": ev.Day, "kind": "inkomst", "category": "gage", "amount": 30000, "split": "fixed",
		"description": "Strandconcert", "shares": []map[string]int64{{"member": guest, "fee": 15000}, {"member": 0}}}, nil), 201)
	if j := ledger(t, w.kees).Jobs[0]; *j.BandFee != 15000 || *j.Fee != 15000 {
		t.Fatalf("the Pot's share is the band's fee: %+v", j)
	}

	// His own: Betaald, an own amount and a note. The band's figure stays beside it.
	var upd store.DepJob
	want(t, w.kees.do("PUT", "/api/me/invalwerk/"+itoa(j.ID), map[string]any{"paid": true, "fee": 16000, "note": "Tankgeld Zeist erbij"}, &upd), 200)
	if upd.Paid == 0 || *upd.Fee != 16000 || *upd.BandFee != 15000 || upd.Note != "Tankgeld Zeist erbij" {
		t.Fatalf("own fee, note, paid: %+v", upd)
	}
	want(t, w.kees.do("PUT", "/api/me/invalwerk/"+itoa(j.ID), map[string]any{"band": "Iets anders"}, nil), 400)
	// Fee null: back to the band's figure; leaving the rest out keeps it.
	upd = store.DepJob{}
	want(t, w.kees.do("PUT", "/api/me/invalwerk/"+itoa(j.ID), map[string]any{"fee": nil}, &upd), 200)
	if upd.OwnFee != nil || *upd.Fee != 15000 || upd.Paid == 0 || upd.Note != "Tankgeld Zeist erbij" {
		t.Fatalf("fee back to the band's: %+v", upd)
	}

	// A lid's own gigs are never dep jobs.
	if l := ledger(t, w.lars); len(l.Jobs) != 0 {
		t.Fatalf("Lars plays his own band's gig, not a dep job: %+v", l.Jobs)
	}

	// The one-gig membership ends (the day after): the job stays his.
	if _, err := w.st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, guest); err != nil {
		t.Fatal(err)
	}
	var to string
	w.st.DB.QueryRow(`SELECT coalesce(to_day, '') FROM invaller_spells WHERE member_id = ?`, guest).Scan(&to)
	if to == "" {
		t.Fatal("the end of the invaller period is recorded")
	}
	if l := ledger(t, w.kees); len(l.Jobs) != 1 || l.Jobs[0].Stale != "" || l.Jobs[0].Paid == 0 {
		t.Fatalf("kept after the membership ended: %+v", l.Jobs)
	}

	// The band cancels the gig: kept (he touched it), marked, never shown as fact.
	if _, err := w.st.DB.Exec(`UPDATE events SET state = 'geschrapt' WHERE id = ?`, ev.ID); err != nil {
		t.Fatal(err)
	}
	if l := ledger(t, w.kees); len(l.Jobs) != 1 || l.Jobs[0].Stale != "geschrapt" {
		t.Fatalf("a cancelled gig is marked: %+v", l.Jobs)
	}
	// Weghalen: gone for good, also when the band restores the date.
	want(t, w.kees.do("DELETE", "/api/me/invalwerk/"+itoa(j.ID), nil, nil), 204)
	w.st.DB.Exec(`UPDATE events SET state = 'bevestigd' WHERE id = ?`, ev.ID)
	if l := ledger(t, w.kees); len(l.Jobs) != 0 {
		t.Fatalf("Weghalen sticks: %+v", l.Jobs)
	}
}

func TestInvalwerkUntouchedFutureJobGoes(t *testing.T) {
	w := newInvalWorld(t)
	ev := keesPlaysOneGig(t, w)
	if l := ledger(t, w.kees); len(l.Jobs) != 1 {
		t.Fatalf("setup: %+v", l.Jobs)
	}
	// He is taken off the line-up and the fee offer is withdrawn: a job still to come that he never touched goes.
	w.st.DB.Exec(`UPDATE event_lineup SET member_id = NULL WHERE event_id = ?`, ev.ID)
	w.st.DB.Exec(`DELETE FROM event_invaller_fees WHERE event_id = ?`, ev.ID)
	w.st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Kees' AND workspace_id = (SELECT workspace_id FROM events WHERE id = ?)`, ev.ID)
	if l := ledger(t, w.kees); len(l.Jobs) != 0 {
		t.Fatalf("an untouched job still to come follows the band: %+v", l.Jobs)
	}
}

func TestInvalwerkOwnJobsAndPrivacy(t *testing.T) {
	w := newInvalWorld(t)
	ev := keesPlaysOneGig(t, w)
	for _, bad := range []map[string]any{
		{"day": "2027-02-30", "band": "Partyband Polder"},
		{"day": "2027-02-14", "band": "  "},
		{"day": "2027-02-14", "band": "Partyband Polder", "fee": -1},
		{"day": "2027-02-14", "band": "Partyband Polder", "fee": 10000001},
		{"day": "2027-02-14", "band": "Partyband Polder", "note": strings.Repeat("x", 501)},
	} {
		want(t, w.kees.do("POST", "/api/me/invalwerk", bad, nil), 400)
	}
	var own store.DepJob
	want(t, w.kees.do("POST", "/api/me/invalwerk", map[string]any{"day": "2027-02-14", "band": "Partyband Polder", "place": "Zeist", "fee": 18000, "note": "Bruiloft, pak aan"}, &own), 201)
	if own.Source != "own" || own.Band != "Partyband Polder" || *own.Fee != 18000 || own.Paid != 0 {
		t.Fatalf("own job: %+v", own)
	}
	var moved store.DepJob
	want(t, w.kees.do("PUT", "/api/me/invalwerk/"+itoa(own.ID), map[string]any{"day": "2027-02-15", "paid": true}, &moved), 200)
	if moved.Day != "2027-02-15" || moved.Paid == 0 || moved.Note != "Bruiloft, pak aan" || *moved.Fee != 18000 {
		t.Fatalf("own job moved and paid, the rest kept: %+v", moved)
	}
	if l := ledger(t, w.kees); len(l.Jobs) != 2 {
		t.Fatalf("one from the band, one typed: %+v", l.Jobs)
	}

	// Nobody else: not Lars (lid of the band and a server admin), not the band's Pot or export.
	w.st.DB.Exec(`UPDATE accounts SET admin_at = unixepoch() WHERE id = ?`, w.accts["Lars"])
	if l := ledger(t, w.lars); len(l.Jobs) != 0 {
		t.Fatalf("Lars sees only his own: %+v", l.Jobs)
	}
	want(t, w.lars.do("PUT", "/api/me/invalwerk/"+itoa(own.ID), map[string]any{"paid": false}, nil), 404)
	want(t, w.lars.do("DELETE", "/api/me/invalwerk/"+itoa(own.ID), nil, nil), 404)
	for _, path := range []string{"/api/pot?year=" + ev.Day[:4], "/api/members", "/api/admin/accounts"} {
		if _, body := raw(t, w.lars, path); strings.Contains(body, "Partyband Polder") || strings.Contains(body, "Bruiloft") {
			t.Fatalf("%s shows Kees's ledger: %s", path, body)
		}
	}
	_, zip, _ := w.lars.raw("GET", "/api/band/export", nil, nil)
	for name, f := range unzip(t, zip) {
		if strings.Contains(string(f), "Partyband Polder") || strings.Contains(string(f), "Bruiloft") {
			t.Fatalf("the band export holds Kees's ledger in %s", name)
		}
	}
	var pot store.Pot
	want(t, w.lars.do("GET", "/api/pot?year="+ev.Day[:4], nil, &pot), 200)
	if len(pot.Entries) != 0 {
		t.Fatalf("a dep's tick or job is never a Pot entry: %+v", pot.Entries)
	}

	// His own export has it.
	_, body, _ := w.kees.raw("GET", "/api/account/export", nil, nil)
	f := string(unzip(t, body)["invalwerk.json"])
	if !strings.Contains(f, "Partyband Polder") || !strings.Contains(f, "De Wolven") || !strings.Contains(f, "Bruiloft, pak aan") {
		t.Fatalf("Kees's export: %s", f)
	}
	// Ik → Overzicht sums it: one job still to come from the band; the typed one is paid.
	var ov struct {
		Deps *store.DepSummary `json:"deps"`
	}
	want(t, w.kees.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.Deps == nil || ov.Deps.Coming != 2 {
		t.Fatalf("overzicht deps: %+v", ov.Deps)
	}
	// Deleting the account deletes the ledger.
	want(t, w.kees.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	var n int
	w.st.DB.QueryRow(`SELECT count(*) FROM dep_jobs WHERE account_id = ?`, w.accts["Kees"]).Scan(&n)
	if n != 0 {
		t.Fatalf("%d jobs left after deleting the account", n)
	}
}

func TestSumDepJobs(t *testing.T) {
	c := func(v int64) *int64 { return &v }
	js := []store.DepJob{
		{Day: "2026-11-01", Band: "De Wolven", Fee: c(12000)},
		{Day: "2026-11-08", Band: "Koperkapel", Fee: c(10000), Paid: 1},
		{Day: "2026-12-01", Band: "Koperkapel", Fee: c(9000)},
		{Day: "2026-12-05", Band: "De Wolven", Fee: c(5000), Stale: "geschrapt"},
		{Day: "2026-12-06", Band: "Uilen", Fee: c(7000), Stale: "los", Paid: 1},
		{Day: "2026-12-30", Band: "Raven", Fee: c(20000)},
		{Day: "2025-06-01", Band: "Raven", Fee: c(1000)},
		{Day: "2026-12-10", Band: "Eksters"},
	}
	var s store.DepSummary
	store.SumDepJobs(js, "2026-12-22", &s)
	if s.Open != 12000+9000+1000 || s.OpenJobs != 3 || strings.Join(s.OpenBands, ",") != "De Wolven,Koperkapel,Raven" {
		t.Fatalf("open: %+v", s)
	}
	if s.Coming != 1 || s.Year != 12000+10000+9000+7000 || s.YearJobs != 5 {
		t.Fatalf("coming and year: %+v", s)
	}
}

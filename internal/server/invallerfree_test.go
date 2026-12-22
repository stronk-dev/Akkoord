package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Vrij voor invalwerk (invallerfree.go, store/invallerfree.go, E94): a dep
// on the invallerlijst marks dates free for dep work. Off by default; a lid
// of another band sees only the marked days that are still free in all of
// the dep's bands (never "bezet", never which band); the dep sees how many
// days dropped off; blocks and tiers hide it; Invaller zoeken asks people
// who marked the date first; export and deletion.

type freeOwn struct {
	Optin store.InvalOptIn  `json:"optin"`
	Free  []store.FreeRange `json:"free"`
}

func (w *invalWorld) cardOn(c *client, name string) int64 {
	want(w.t, c.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": name, "instruments": []string{"bas"}, "region": "utrecht", "genres": []string{}}, nil), 200)
	var mine struct {
		Card struct{ ID int64 } `json:"card"`
	}
	want(w.t, c.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	return mine.Card.ID
}

// seen: the free days viewer v gets on card id, from the list and the page.
func (w *invalWorld) seen(v *client, id int64) ([]string, string) {
	w.t.Helper()
	var list []json.RawMessage
	want(w.t, v.do("GET", "/api/muzikanten", nil, &list), 200)
	var fromList []string
	raw := ""
	for _, x := range list {
		var c store.PublicCard
		json.Unmarshal(x, &c)
		if c.ID == id {
			fromList, raw = c.Free, string(x)
		}
	}
	var page struct {
		Card store.PublicCard `json:"card"`
	}
	want(w.t, v.do("GET", "/api/muzikanten/"+itoa(id), nil, &page), 200)
	if strings.Join(page.Card.Free, ",") != strings.Join(fromList, ",") {
		w.t.Fatalf("list and page differ: %v vs %v", fromList, page.Card.Free)
	}
	return fromList, raw
}

func (w *invalWorld) own(c *client) freeOwn {
	w.t.Helper()
	var o freeOwn
	want(w.t, c.do("GET", "/api/me/invaller", nil, &o), 200)
	return o
}

func TestInvallerFreeDatesOptInAndDerivation(t *testing.T) {
	w := newInvalWorld(t)
	kees := w.cardOn(w.kees, "Kees")

	// Off by default: nothing to see, nothing stored.
	if f, raw := w.seen(w.lars, kees); len(f) != 0 || strings.Contains(raw, `"free"`) {
		t.Fatalf("free days without an opt-in: %s", raw)
	}
	if o := w.own(w.kees); len(o.Free) != 0 {
		t.Fatalf("own free days by default: %+v", o.Free)
	}

	// Kees marks four days free.
	var out struct{ Free []store.FreeRange }
	want(t, w.kees.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(3), "to": dayAhead(6)}, &out), 200)
	if len(out.Free) != 1 || out.Free[0].From != dayAhead(3) || out.Free[0].To != dayAhead(6) || out.Free[0].Busy != 0 {
		t.Fatalf("saved: %+v", out.Free)
	}
	wantDays := []string{dayAhead(3), dayAhead(4), dayAhead(5), dayAhead(6)}
	if f, _ := w.seen(w.lars, kees); strings.Join(f, ",") != strings.Join(wantDays, ",") {
		t.Fatalf("Lars sees %v", f)
	}
	// His own card shows them too.
	if f, _ := w.seen(w.kees, kees); len(f) != 4 {
		t.Fatalf("own card: %v", f)
	}

	// Koperkapel takes day 4 (an optie): it drops off by itself; Lars never
	// sees bezet or the band; Kees sees one busy day, no band name.
	want(t, w.kees.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(4), "part": "middag", "kind": "repetitie", "state": "optie"}, nil), 201)
	f, raw := w.seen(w.lars, kees)
	if strings.Join(f, ",") != strings.Join([]string{dayAhead(3), dayAhead(5), dayAhead(6)}, ",") {
		t.Fatalf("after a booking Lars sees %v", f)
	}
	for _, bad := range []string{"bezet", "busy", "Koperkapel"} {
		if strings.Contains(raw, bad) {
			t.Fatalf("Lars's card holds %q: %s", bad, raw)
		}
	}
	if o := w.own(w.kees); len(o.Free) != 1 || o.Free[0].Busy != 1 {
		t.Fatalf("own view after a booking: %+v", o.Free)
	}
	// A hand-given "niet" in his band drops a day too.
	want(t, w.kees.do("PUT", "/api/planner/availability", map[string]any{"day": dayAhead(6), "part": "avond", "answer": "niet"}, nil), 204)
	if f, _ := w.seen(w.lars, kees); strings.Join(f, ",") != dayAhead(3)+","+dayAhead(5) {
		t.Fatalf("after a niet Lars sees %v", f)
	}

	// Touching ranges merge into one row.
	want(t, w.kees.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(7), "to": dayAhead(8)}, &out), 200)
	if len(out.Free) != 1 || out.Free[0].From != dayAhead(3) || out.Free[0].To != dayAhead(8) {
		t.Fatalf("merge: %+v", out.Free)
	}
	// One day alone (no to).
	want(t, w.kees.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(20)}, &out), 200)
	if len(out.Free) != 2 || out.Free[1].From != dayAhead(20) || out.Free[1].To != dayAhead(20) {
		t.Fatalf("single day: %+v", out.Free)
	}

	// Refusals: the past, the wrong order, too long, too far.
	for _, bad := range []map[string]any{{"from": dayAhead(-1)}, {"from": dayAhead(5), "to": dayAhead(4)}, {"from": dayAhead(1), "to": dayAhead(70)},
		{"from": dayAhead(400)}, {"from": "morgen"}} {
		want(t, w.kees.do("POST", "/api/me/invaller/vrij", bad, nil), 400)
	}

	// Only a lid sees them (the tier that may ask): an invaller or an
	// aanhang of De Wolven does not.
	w.st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Piet'`)
	if f, raw := w.seen(w.piet, kees); len(f) != 0 {
		t.Fatalf("an invaller sees free days: %s", raw)
	}

	// Off the list (no instrument): hidden, not deleted.
	want(t, w.kees.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{}, "region": "utrecht"}, nil), 200)
	if f, _ := w.seen(w.lars, kees); len(f) != 0 {
		t.Fatalf("off the list, still shown: %v", f)
	}
	if o := w.own(w.kees); len(o.Free) != 2 {
		t.Fatalf("off the list deleted the days: %+v", o.Free)
	}
	// ... and no new days while off the list.
	want(t, w.kees.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(30)}, nil), 409)
	want(t, w.kees.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 200)

	// Removable at once: one row, then all.
	o := w.own(w.kees)
	want(t, w.kees.do("DELETE", "/api/me/invaller/vrij/"+itoa(o.Free[0].ID), nil, &out), 200)
	if len(out.Free) != 1 || out.Free[0].From != dayAhead(20) {
		t.Fatalf("after removing one: %+v", out.Free)
	}
	if f, _ := w.seen(w.lars, kees); strings.Join(f, ",") != dayAhead(20) {
		t.Fatalf("after removing one Lars sees %v", f)
	}
	// Someone else's row is not theirs to remove.
	want(t, w.lars.do("DELETE", "/api/me/invaller/vrij/"+itoa(out.Free[0].ID), nil, nil), 404)
	want(t, w.kees.do("DELETE", "/api/me/invaller/vrij", nil, &out), 200)
	if len(out.Free) != 0 {
		t.Fatalf("after removing all: %+v", out.Free)
	}
	if f, _ := w.seen(w.lars, kees); len(f) != 0 {
		t.Fatalf("after removing all Lars sees %v", f)
	}
}

func TestInvallerFreeDatesBlocksLimitsAndRights(t *testing.T) {
	w := newInvalWorld(t)
	bram := w.cardOn(w.bram, "Bram")
	want(t, w.bram.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(3), "to": dayAhead(4)}, nil), 200)
	// Bram blocked Lars: Lars does not see his days; Kees (a lid elsewhere) does.
	if f, _ := w.seen(w.lars, bram); len(f) != 0 {
		t.Fatalf("a blocked viewer sees free days: %v", f)
	}
	if f, _ := w.seen(w.kees, bram); len(f) != 2 {
		t.Fatalf("Kees sees %v", f)
	}
	// Mia is not on the list: she cannot mark days.
	var refused map[string]any
	want(t, w.mia.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(3)}, &refused), 409)
	if refused["code"] != "list" {
		t.Fatalf("refusal: %v", refused)
	}
	// At most FreeRowsMax rows.
	for i := 0; i < store.FreeRowsMax-1; i++ {
		want(t, w.bram.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(10 + 2*i)}, nil), 200)
	}
	want(t, w.bram.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(200)}, &refused), 409)
	if refused["code"] != "max" {
		t.Fatalf("refusal at the limit: %v", refused)
	}
	// The export has them; deleting the account removes them.
	var n int
	w.st.DB.QueryRow(`SELECT count(*) FROM invaller_free WHERE account_id = ?`, w.accts["Bram"]).Scan(&n)
	if n != store.FreeRowsMax {
		t.Fatalf("rows: %d", n)
	}
	_, body, _ := w.bram.raw("GET", "/api/account/export", nil, nil)
	if f := string(unzip(t, body)["invallen.json"]); !strings.Contains(f, `"vrij"`) || !strings.Contains(f, dayAhead(3)) {
		t.Fatalf("export: %s", f)
	}
	want(t, w.bram.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	w.st.DB.QueryRow(`SELECT count(*) FROM invaller_free WHERE account_id = ?`, w.accts["Bram"]).Scan(&n)
	if n != 0 {
		t.Fatalf("rows after deleting the account: %d", n)
	}
}

// Invaller zoeken asks the people who marked the date free first.
func TestInvallerFreeDatesAskedFirst(t *testing.T) {
	w := newInvalWorld(t)
	// Candidates on these dates: Kees, Sanne and Eva (Bram blocked Lars, Piet is a bandmate).
	days := []int{20, 21, 22}
	for _, d := range days {
		want(t, w.sanne.do("POST", "/api/me/invaller/vrij", map[string]any{"from": dayAhead(d)}, nil), 200)
	}
	for _, d := range days {
		ev := w.gig(d, "20:30")
		var res struct{ Requests []store.InvalRequest }
		want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
		var first string
		w.st.DB.QueryRow(`SELECT m.display_name FROM invaller_asks k JOIN members m ON m.account_id = k.account_id AND m.removed_at IS NULL
			WHERE k.request_id = ? ORDER BY k.id LIMIT 1`, res.Requests[0].ID).Scan(&first)
		if got := w.asked(res.Requests[0].ID); len(got) != 3 || first != "Sanne" {
			t.Fatalf("day %d: asked %v, first %s", d, got, first)
		}
	}
}

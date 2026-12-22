package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// importedBand makes a band the way import-band leaves it (V06): seats
// with a tier, roles, a revision and an ink layer, and no account.
func importedBand(t *testing.T, st *store.Store, seats ...[2]string) (ws int64, ids []int64) {
	t.Helper()
	ctx := context.Background()
	ws, err := st.CreateWorkspace(ctx, "Avondrood")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE workspaces SET second_lid = 0 WHERE id = ?`, ws); err != nil {
		t.Fatal(err)
	}
	var song int64
	if err := st.DB.QueryRow(`INSERT INTO songs(workspace_id, created_at, updated_at) VALUES (?, 1, 1) RETURNING id`, ws).Scan(&song); err != nil {
		t.Fatal(err)
	}
	for i, s := range seats {
		var id int64
		if err := st.DB.QueryRow(`INSERT INTO members(workspace_id, display_name, tier) VALUES (?,?,?) RETURNING id`, ws, s[0], s[1]).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(`INSERT INTO member_roles(member_id, role, usual) VALUES (?, 'zang', 1)`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(`INSERT INTO revisions(song_id, author_id, body, created_at) VALUES (?,?,?,?)`, song, id, "[Couplet]\nla la", 1000+i); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(`INSERT INTO ink(song_id, layer, strokes, updated_by, updated_at) VALUES (?,?,'[]',?,1)`, song, id, id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	return ws, ids
}

func seatAccount(t *testing.T, st *store.Store, id int64) int64 {
	t.Helper()
	var a *int64
	if err := st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, id).Scan(&a); err != nil {
		t.Fatal(err)
	}
	if a == nil {
		return 0
	}
	return *a
}

func meOf(t *testing.T, c *client) (me struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Tier    string `json:"tier"`
	Account int64  `json:"account"`
}) {
	t.Helper()
	if code := c.do("GET", "/api/me", nil, &me); code != 200 {
		t.Fatalf("/api/me = %d", code)
	}
	return me
}

// TestSeatClaimOperator: the first person in an imported band claims their
// seat with the operator's single-use code and finds their own history.
func TestSeatClaimOperator(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, seats := importedBand(t, st, [2]string{"Ruben", "lid"}, [2]string{"Jules", "lid"}, [2]string{"Ruben", "invaller"})

	// A seat of another band, or a seat that does not exist, gets no code.
	other, _ := st.CreateWorkspace(ctx, "Ander")
	if _, err := st.CreateSeatClaim(ctx, other, 0, seats[0], time.Hour); err == nil {
		t.Fatal("a code for a seat of another band")
	}

	tok, err := st.CreateSeatClaim(ctx, ws, 0, seats[0], time.Hour)
	if err != nil || tok == "" {
		t.Fatalf("claim code = %q %v", tok, err)
	}
	anon := newClient(t, ts.URL)
	var inv struct {
		Seat string `json:"seat"`
		Tier string `json:"tier"`
		For  string `json:"for"`
	}
	if code := anon.do("GET", "/api/invites/"+tok, nil, &inv); code != 200 || inv.Seat != "Ruben" || inv.Tier != "lid" {
		t.Fatalf("claim lookup = %d %+v", code, inv)
	}
	// A new account still needs the 16+ declaration.
	if code := anon.do("POST", "/api/join", map[string]any{"token": tok}, nil); code != 400 {
		t.Fatalf("claim without age16 = %d", code)
	}
	// The typed name plays no part: the seat keeps its own.
	if code := anon.do("POST", "/api/join", map[string]any{"token": tok, "name": "Iemand anders", "age16": true}, nil); code != 200 {
		t.Fatalf("claim = %d", code)
	}
	me := meOf(t, anon)
	if me.ID != seats[0] || me.Name != "Ruben" || me.Tier != "lid" {
		t.Fatalf("claimed as %+v, want seat %d (Ruben, lid)", me, seats[0])
	}
	acct := seatAccount(t, st, seats[0])
	if acct == 0 {
		t.Fatal("seat has no account after the claim")
	}
	// Revision authorship follows the seat to the account; roles and ink stay on the seat.
	var authored, roles, ink int
	st.DB.QueryRow(`SELECT count(*) FROM revisions WHERE author_id = ? AND author_account = ?`, seats[0], acct).Scan(&authored)
	st.DB.QueryRow(`SELECT count(*) FROM member_roles WHERE member_id = ?`, seats[0]).Scan(&roles)
	st.DB.QueryRow(`SELECT count(*) FROM ink WHERE layer = ?`, seats[0]).Scan(&ink)
	if authored != 1 || roles != 1 || ink != 1 {
		t.Fatalf("history after claim: revisions %d roles %d ink %d", authored, roles, ink)
	}
	// No other seat moved and nobody matched by name (the other Ruben stays a seat).
	if seatAccount(t, st, seats[1]) != 0 || seatAccount(t, st, seats[2]) != 0 {
		t.Fatal("another seat was bound")
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL`, ws).Scan(&n)
	if n != 3 {
		t.Fatalf("members = %d, want the 3 seats (no new member)", n)
	}
	// Single use.
	again := newClient(t, ts.URL)
	if code := again.do("POST", "/api/join", map[string]any{"token": tok, "age16": true}, nil); code != 404 {
		t.Fatalf("second use = %d", code)
	}
	// Expired codes are refused.
	exp, _ := st.CreateSeatClaim(ctx, ws, 0, seats[1], time.Hour)
	st.DB.Exec(`UPDATE invites SET expires_at = 1 WHERE token_hash = ?`, store.HashToken(exp))
	if code := again.do("POST", "/api/join", map[string]any{"token": exp, "age16": true}, nil); code != 404 {
		t.Fatalf("expired claim = %d", code)
	}
	// A claimed seat gets no new code.
	if _, err := st.CreateSeatClaim(ctx, ws, 0, seats[0], time.Hour); err == nil {
		t.Fatal("a code for a claimed seat")
	}
	// The members list tells a seat from a member with an account.
	var ms []struct {
		ID   int64 `json:"id"`
		Seat bool  `json:"seat"`
	}
	anon.do("GET", "/api/members", nil, &ms)
	for _, m := range ms {
		if m.Seat != (m.ID != seats[0]) {
			t.Fatalf("members list seat flags = %+v", ms)
		}
	}
}

// TestSeatClaimByLid: a claimed lid hands out the next seat from the app.
// Only a lid, only with a fresh session, the code only in that one answer,
// a new code stops the old one, an account in the band cannot take a
// second seat, and Toch weigeren gives the seat back.
func TestSeatClaimByLid(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, seats := importedBand(t, st, [2]string{"Ruben", "lid"}, [2]string{"Jules", "lid"}, [2]string{"Mila", "aanhang"})
	tok, _ := st.CreateSeatClaim(ctx, ws, 0, seats[0], time.Hour)
	ruben := newClient(t, ts.URL)
	if code := ruben.do("POST", "/api/join", map[string]any{"token": tok, "age16": true}, nil); code != 200 {
		t.Fatalf("operator claim = %d", code)
	}
	path := func(id int64) string { return "/api/members/" + itoa(id) + "/seat-claim" }

	// Not fresh: the app must ask for a re-auth first.
	st.DB.Exec(`UPDATE accounts SET password_hash = 'x' WHERE id = ?`, meOf(t, ruben).Account)
	st.DB.Exec(`UPDATE sessions SET auth_at = 0`)
	var stale map[string]any
	if code := ruben.do("POST", path(seats[1]), nil, &stale); code != 403 || stale["reauth"] != true {
		t.Fatalf("stale session = %d %v", code, stale)
	}
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)

	var first, second struct {
		Token   string `json:"token"`
		Path    string `json:"path"`
		Expires int64  `json:"expires"`
	}
	if code := ruben.do("POST", path(seats[1]), nil, &first); code != 200 || first.Token == "" || !strings.HasPrefix(first.Path, "/i/") {
		t.Fatalf("lid claim = %d %+v", code, first)
	}
	if code := ruben.do("POST", path(seats[1]), nil, &second); code != 200 || second.Token == first.Token {
		t.Fatalf("second lid claim = %d", code)
	}
	// A seat with an account, and Ruben's own seat, get no code.
	if code := ruben.do("POST", path(seats[0]), nil, nil); code != 409 {
		t.Fatalf("claim for a claimed seat = %d", code)
	}
	// The code never shows up again: not in the invites list, not in an export.
	for _, p := range []string{"/api/links", "/api/members", "/api/export", "/api/account/export"} {
		res := rawGet(t, ruben, p)
		if strings.Contains(res, second.Token) || strings.Contains(res, first.Token) {
			t.Fatalf("%s carries a claim code", p)
		}
	}
	// The old code stopped working when the new one was made.
	jules := newClient(t, ts.URL)
	if code := jules.do("POST", "/api/join", map[string]any{"token": first.Token, "age16": true}, nil); code != 404 {
		t.Fatalf("replaced code = %d", code)
	}
	// Ruben, already in the band, cannot take Jules's seat as well.
	if code := ruben.do("POST", "/api/join", map[string]any{"token": second.Token, "name": "Ruben", "expected_account": meOf(t, ruben).Account}, nil); code != 409 {
		t.Fatalf("second seat for one account = %d", code)
	}
	if code := jules.do("POST", "/api/join", map[string]any{"token": second.Token, "age16": true}, nil); code != 200 {
		t.Fatalf("Jules claims = %d", code)
	}
	if me := meOf(t, jules); me.ID != seats[1] || me.Tier != "lid" {
		t.Fatalf("Jules = %+v", me)
	}
	// Ruben got the notice and may still refuse: the seat comes back, unclaimed.
	var joins []store.PersonalJoin
	ruben.do("GET", "/api/personal-joins", nil, &joins)
	if len(joins) != 1 || joins[0].Member != seats[1] || !joins[0].Seat {
		t.Fatalf("personal joins = %+v", joins)
	}
	if code := ruben.do("POST", "/api/personal-joins/"+itoa(seats[1])+"/refuse", nil, nil); code != 204 {
		t.Fatalf("refuse = %d", code)
	}
	if seatAccount(t, st, seats[1]) != 0 {
		t.Fatal("refused seat still bound")
	}
	var removed *int64
	var tier string
	st.DB.QueryRow(`SELECT removed_at, tier FROM members WHERE id = ?`, seats[1]).Scan(&removed, &tier)
	if removed != nil || tier != "lid" {
		t.Fatalf("refused seat removed=%v tier=%s, want kept as lid", removed, tier)
	}
	var authored int
	st.DB.QueryRow(`SELECT count(*) FROM revisions WHERE author_id = ? AND author_account IS NOT NULL`, seats[1]).Scan(&authored)
	if authored != 0 {
		t.Fatal("refused seat's history still names the refused account")
	}
	// A new code works again after the refusal.
	if code := ruben.do("POST", path(seats[1]), nil, &first); code != 200 {
		t.Fatalf("claim after refusal = %d", code)
	}
	// Mila, aanhang, may not hand out seats.
	mtok, _ := st.CreateSeatClaim(ctx, ws, 0, seats[2], time.Hour)
	mila := newClient(t, ts.URL)
	mila.do("POST", "/api/join", map[string]any{"token": mtok, "age16": true}, nil)
	if code := mila.do("POST", path(seats[1]), nil, nil); code != 403 && code != 404 {
		t.Fatalf("aanhang hands out a seat = %d", code)
	}
}

// TestSeatClaimSecondLid: with Een tweede lid keurt goed on, a lid seat
// taken through a lid's link waits for a second claimed lid; unclaimed
// lid seats neither approve nor block, and a rejection gives the seat back.
func TestSeatClaimSecondLid(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, seats := importedBand(t, st, [2]string{"Ruben", "lid"}, [2]string{"Jules", "lid"}, [2]string{"Sara", "lid"}, [2]string{"Noor", "lid"})
	st.DB.Exec(`UPDATE workspaces SET second_lid = 1 WHERE id = ?`, ws)
	claim := func(c *client, tok string) {
		t.Helper()
		if code := c.do("POST", "/api/join", map[string]any{"token": tok, "age16": true}, nil); code != 200 {
			t.Fatalf("claim = %d", code)
		}
	}
	// The operator's claim does not wait.
	tok, _ := st.CreateSeatClaim(ctx, ws, 0, seats[0], time.Hour)
	ruben := newClient(t, ts.URL)
	claim(ruben, tok)
	// Ruben is the only claimed lid: Jules's seat does not wait for the unclaimed seats.
	var c struct{ Token string }
	ruben.do("POST", "/api/members/"+itoa(seats[1])+"/seat-claim", nil, &c)
	jules := newClient(t, ts.URL)
	claim(jules, c.Token)
	if me := meOf(t, jules); me.Tier != "lid" {
		t.Fatalf("Jules = %+v, want lid (no other claimed lid)", me)
	}
	// Now Jules is a second claimed lid: Sara's seat from Ruben's link waits for Jules.
	ruben.do("POST", "/api/members/"+itoa(seats[2])+"/seat-claim", nil, &c)
	sara := newClient(t, ts.URL)
	claim(sara, c.Token)
	if me := meOf(t, sara); me.Tier != "wacht" {
		t.Fatalf("Sara = %+v, want wacht", me)
	}
	var reqs []store.TierRequest
	jules.do("GET", "/api/approvals", nil, &reqs)
	if len(reqs) != 1 || reqs[0].Member != seats[2] {
		t.Fatalf("Jules's requests = %+v", reqs)
	}
	if code := jules.do("POST", "/api/approvals/"+itoa(reqs[0].ID), map[string]any{"approve": false}, nil); code != 200 && code != 204 {
		t.Fatalf("reject = %d", code)
	}
	var removed *int64
	var tier string
	st.DB.QueryRow(`SELECT removed_at, tier FROM members WHERE id = ?`, seats[2]).Scan(&removed, &tier)
	if seatAccount(t, st, seats[2]) != 0 || removed != nil || tier != "lid" {
		t.Fatalf("rejected seat: account %d removed %v tier %s, want an unclaimed lid seat", seatAccount(t, st, seats[2]), removed, tier)
	}
}

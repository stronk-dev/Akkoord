package server

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// heldFor puts what a bundle brought for seat (V14) into an imported band:
// a private recording with no uploader, a personal collectie and private
// pen, all waiting in seat_carry.
func heldFor(t *testing.T, st *store.Store, ws, seat int64) (song int64) {
	t.Helper()
	if err := st.DB.QueryRow(`SELECT id FROM songs WHERE workspace_id = ?`, ws).Scan(&song); err != nil {
		t.Fatal(err)
	}
	var rec int64
	if err := st.DB.QueryRow(`INSERT INTO recordings(id, workspace_id, name, day, ext, size, received, state, visibility, duration, chapters_json, skips_json, kind, created_at, updated_at)
		VALUES ((SELECT last_id+1 FROM recording_id_clock), ?, 'Eigen oefenronde', '2026-01-03', 'wav', 4, 4, 'draft', 'private', 3, '[]', '[]', 'home', 1, 1) RETURNING id`, ws).Scan(&rec); err != nil {
		t.Fatal(err)
	}
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO seat_carry(member_id, kind, recording_id, at) VALUES (?, 'recording', ?, 1)`, []any{seat, rec}},
		{`INSERT INTO seat_carry(member_id, kind, name, body, at) VALUES (?, 'grips', 'Mijn vullers', '{"chords":[]}', 1)`, []any{seat}},
		{`INSERT INTO seat_carry(member_id, kind, song_id, body, at) VALUES (?, 'ink', ?, '[{"c":"#0wn1nk"}]', 1)`, []any{seat, song}},
	} {
		if _, err := st.DB.Exec(q.sql, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	return song
}

// TestCarryHTTP: the consent is the member's own act, and what a bundle
// holds for a seat reaches nobody but whoever holds that seat once the
// claim is settled.
func TestCarryHTTP(t *testing.T) {
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 64<<20))
	ctx := context.Background()
	ws, seats := importedBand(t, st, [2]string{"Ruben", "lid"}, [2]string{"Jules", "lid"})
	heldFor(t, st, ws, seats[1])

	claimAs := func(seat int64, by *client) *client {
		t.Helper()
		var tok string
		if by == nil {
			var err error
			if tok, err = st.CreateSeatClaim(ctx, ws, 0, seat, time.Hour); err != nil {
				t.Fatal(err)
			}
		} else {
			var out struct {
				Token string `json:"token"`
				Link  string `json:"link"`
			}
			if code := by.do("POST", "/api/members/"+strconv.FormatInt(seat, 10)+"/seat-claim", map[string]any{}, &out); code != 200 {
				t.Fatalf("seat claim = %d", code)
			}
			tok = out.Token
			if tok == "" {
				tok = out.Link[strings.LastIndex(out.Link, "/")+1:]
			}
		}
		c := newClient(t, ts.URL)
		if code := c.do("POST", "/api/join", map[string]any{"token": tok, "age16": true}, nil); code != 200 {
			t.Fatalf("claim = %d", code)
		}
		return c
	}
	sees := func(c *client) (recs, sheets bool) {
		t.Helper()
		var raw json.RawMessage
		if code := c.do("GET", "/api/recordings", nil, &raw); code != 200 {
			t.Fatalf("recordings = %d", code)
		}
		recs = strings.Contains(string(raw), "Eigen oefenronde")
		raw = nil
		if code := c.do("GET", "/api/sheets", nil, &raw); code != 200 {
			t.Fatalf("sheets = %d", code)
		}
		return recs, strings.Contains(string(raw), "Mijn vullers")
	}
	carry := func(c *client) store.Carry {
		t.Helper()
		var out store.Carry
		if code := c.do("GET", "/api/me/carry", nil, &out); code != 200 {
			t.Fatalf("carry = %d", code)
		}
		return out
	}

	ruben := claimAs(seats[0], nil)
	if r, s := sees(ruben); r || s {
		t.Fatal("the lid sees what is held for another seat")
	}
	if c := carry(ruben); c.Held != nil || c.On {
		t.Fatalf("the lid's own carry %+v", c)
	}

	// Ruben ticks: only Ruben's own consent changes; there is no member to name.
	var out store.Carry
	if code := ruben.do("PUT", "/api/me/carry", map[string]any{"on": true, "member": seats[1]}, &out); code != 200 && code != 400 {
		t.Fatalf("put carry = %d", code)
	}
	ruben.do("PUT", "/api/me/carry", map[string]any{"on": true}, &out)
	var mine, theirs *int64
	st.DB.QueryRow(`SELECT carry_own_at FROM members WHERE id = ?`, seats[0]).Scan(&mine)
	st.DB.QueryRow(`SELECT carry_own_at FROM members WHERE id = ?`, seats[1]).Scan(&theirs)
	if mine == nil || theirs != nil || !out.On {
		t.Fatal("consent must be the member's own act, for themselves only")
	}
	if code := ruben.do("PUT", "/api/me/carry", map[string]any{}, nil); code != 400 {
		t.Fatalf("put without a choice = %d", code)
	}

	// Jules takes over the seat through Ruben's code: held for the refusal day.
	jules := claimAs(seats[1], ruben)
	c := carry(jules)
	if c.Held == nil || c.Held.Recordings != 1 || c.Held.Grips != 1 || c.Held.Ink != 1 || c.Held.From <= time.Now().Unix() {
		t.Fatalf("held for the claimer %+v", c.Held)
	}
	if r, s := sees(jules); r || s {
		t.Fatal("held material shown inside the refusal day")
	}
	// The day passes: it is Jules's alone.
	if _, err := st.DB.Exec(`UPDATE members SET refuse_until = ? WHERE id = ?`, time.Now().Unix()-1, seats[1]); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SettleCarry(ctx); err != nil {
		t.Fatal(err)
	}
	if r, s := sees(jules); !r || !s {
		t.Fatalf("the claimer does not see their own material: recordings %v sheets %v", r, s)
	}
	if r, s := sees(ruben); r || s {
		t.Fatal("the lid sees the claimer's own material")
	}
	if c := carry(jules); c.Held != nil || c.Recordings != 1 || c.Grips != 1 || c.Ink != 1 || c.On {
		t.Fatalf("after settling %+v", c)
	}
}

package transfer

import (
	"bytes"
	"database/sql"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Personal material by the owner's consent (V14, DESIGN §9f): a member's
// own private recordings, personal grip collecties and private pen travel
// only when that member ticked it themselves, arrive held for their seat,
// and appear only to whoever claimed that seat once nobody can refuse the
// claim any more. Without the tick not one byte of it is in the bundle.

// bundleHas reports whether any blob of the bundle holds s.
func bundleHas(files map[string][]byte, s string) bool {
	for _, data := range files {
		if bytes.Contains(data, []byte(s)) {
			return true
		}
	}
	return false
}

func TestCarry(t *testing.T) {
	ctx := t.Context()
	t.Run("no consent, no bytes", func(t *testing.T) {
		src := newSource(t)
		var b int64
		check(t, src.st.DB.QueryRow(`SELECT member_id FROM ink_private WHERE strokes LIKE ?`, "%"+ownInk+"%").Scan(&b))
		check(t, src.st.SetCarry(ctx, src.ws, b, false))
		bundle, _, rep := exportBand(t, src.root, src.ws, "")
		m, _, files := unzip(t, bundle)
		if len(m.Own) != 0 || rep.Counts.Own != 0 {
			t.Fatalf("own material without consent: %d items", len(m.Own))
		}
		for _, s := range []string{ownTake, ownInk, ownGrips, privateMix, privateInk, personalGrips} {
			if bundleHas(files, s) {
				t.Fatalf("%q travelled without its owner's consent", s)
			}
		}
		// Withdrawn consent counts as what stays behind, as before.
		if m.Omitted.PrivateRecordings != 2 || m.Omitted.Personal < 6 {
			t.Fatalf("omissions %+v", m.Omitted)
		}
	})

	src := newSource(t)
	bundle, digest, rep := exportBand(t, src.root, src.ws, "")
	m, _, files := unzip(t, bundle)

	t.Run("consent carries only the owner's own items", func(t *testing.T) {
		if len(m.Own) != 3 || rep.Counts.Own != 3 {
			t.Fatalf("%d own items", len(m.Own))
		}
		person := m.Own[0].Person
		kinds := map[string]int{}
		for _, o := range m.Own {
			if o.Person != person {
				t.Fatal("own material of someone who did not tick")
			}
			kinds[o.Kind]++
		}
		if kinds["recording"] != 1 || kinds["grips"] != 1 || kinds["ink"] != 1 {
			t.Fatalf("kinds %v", kinds)
		}
		for _, s := range []string{ownTake, ownInk, ownGrips} {
			if !bundleHas(files, s) {
				t.Fatalf("%q did not travel although its owner ticked", s)
			}
		}
		// The first Robin did not tick: nothing of theirs.
		for _, s := range []string{privateMix, privateInk, personalGrips} {
			if bundleHas(files, s) {
				t.Fatalf("%q travelled without its owner's consent", s)
			}
		}
		if m.Omitted.PrivateRecordings != 1 {
			t.Fatalf("omissions %+v", m.Omitted)
		}
	})

	target, tst := instance(t)
	check(t, tst.DB.Close())
	conn := openDB(t, target)
	st := &store.Store{DB: conn}
	ws := importBundle(t, target, bundle, digest, "").Workspace
	var aSeat, bSeat int64
	check(t, conn.QueryRow(`SELECT id FROM members WHERE workspace_id=? AND instrument='gitaar'`, ws).Scan(&aSeat))
	check(t, conn.QueryRow(`SELECT id FROM members WHERE workspace_id=? AND display_name='Robin' AND id!=?`, ws, aSeat).Scan(&bSeat))
	q := func(query string, args ...any) int {
		t.Helper()
		var n int
		check(t, conn.QueryRow(query, args...).Scan(&n))
		return n
	}
	// visible: what of the second Robin's material any account can reach.
	visible := func() int {
		t.Helper()
		return q(`SELECT (SELECT count(*) FROM ink_private WHERE member_id=?1)
			+ (SELECT count(*) FROM voicing_sheets WHERE workspace_id=?2 AND (owner_account IS NOT NULL OR owner_id IS NOT NULL))
			+ (SELECT count(*) FROM recordings WHERE workspace_id=?2 AND visibility='private' AND (uploaded_by IS NOT NULL OR owner_account IS NOT NULL))`, bSeat, ws)
	}
	held := func() int { t.Helper(); return q(`SELECT count(*) FROM seat_carry WHERE member_id=?`, bSeat) }
	claim := func(seat, creator int64) int64 {
		t.Helper()
		tok, err := st.CreateSeatClaim(ctx, ws, creator, seat, time.Hour)
		check(t, err)
		_, _, _, err = st.Join(ctx, tok, "", 0, true)
		check(t, err)
		var acct int64
		check(t, conn.QueryRow(`SELECT account_id FROM members WHERE id=?`, seat).Scan(&acct))
		return acct
	}
	settle := func() { t.Helper(); _, err := st.SettleCarry(ctx); check(t, err) }

	t.Run("held while the seat is unclaimed", func(t *testing.T) {
		settle()
		if held() != 3 || visible() != 0 {
			t.Fatalf("held %d, visible %d", held(), visible())
		}
		c, err := st.Carry(ctx, ws, bSeat)
		check(t, err)
		if c.Held == nil || c.Held.Recordings != 1 || c.Held.Grips != 1 || c.Held.Ink != 1 || c.On {
			t.Fatalf("carry state %+v", c)
		}
	})

	aAcct := claim(aSeat, 0) // the first lid in, by the operator's code
	t.Run("another member's claim sees nothing", func(t *testing.T) {
		settle()
		if held() != 3 || visible() != 0 {
			t.Fatalf("held %d, visible %d", held(), visible())
		}
		sheets, err := st.Sheets(ctx, ws, aAcct)
		check(t, err)
		for _, sh := range sheets {
			if sh.Name == ownGrips {
				t.Fatal("the lid sees the second Robin's collectie")
			}
		}
		if q(`SELECT count(*) FROM recordings WHERE owner_account=? AND visibility='private'`, aAcct) != 0 {
			t.Fatal("a held recording reached the lid")
		}
	})

	t.Run("a refused claim takes nothing", func(t *testing.T) {
		wrong := claim(bSeat, aSeat) // the lid's code, to the wrong person
		settle()
		if held() != 3 || visible() != 0 {
			t.Fatalf("within the refusal day: held %d, visible %d", held(), visible())
		}
		c, err := st.Carry(ctx, ws, bSeat)
		check(t, err)
		if c.Held == nil || c.Held.From <= time.Now().Unix() {
			t.Fatalf("the claimer is told when it arrives: %+v", c.Held)
		}
		lid, err := st.MemberByID(ctx, ws, aSeat)
		check(t, err)
		check(t, st.RefusePersonal(ctx, lid, bSeat))
		settle()
		if held() != 3 || visible() != 0 {
			t.Fatalf("after the refusal: held %d, visible %d", held(), visible())
		}
		if q(`SELECT (SELECT count(*) FROM recordings WHERE owner_account=?1) + (SELECT count(*) FROM media WHERE owner_account=?1)
			+ (SELECT count(*) FROM voicing_sheets WHERE owner_account=?1) + (SELECT count(*) FROM ink_private WHERE member_id=?2)`, wrong, bSeat) != 0 {
			t.Fatal("the refused account left with the seat's material")
		}
	})

	t.Run("the claimer gets it once nobody can refuse", func(t *testing.T) {
		acct := claim(bSeat, aSeat)
		settle()
		if held() != 3 {
			t.Fatal("settled inside the refusal day")
		}
		_, err := conn.Exec(`UPDATE members SET refuse_until=? WHERE id=?`, time.Now().Unix()-1, bSeat)
		check(t, err)
		settle()
		if held() != 0 {
			t.Fatalf("still held: %d", held())
		}
		if q(`SELECT count(*) FROM recordings WHERE workspace_id=? AND visibility='private' AND uploaded_by=? AND owner_account=? AND shared_at IS NULL`, ws, bSeat, acct) != 1 ||
			q(`SELECT count(*) FROM ink_private WHERE member_id=? AND strokes LIKE ?`, bSeat, "%"+ownInk+"%") != 1 ||
			q(`SELECT count(*) FROM voicing_sheets WHERE owner_account=? AND name=?`, acct, ownGrips) != 1 {
			t.Fatal("the claimer did not get their own material")
		}
		// Still nobody else's.
		sheets, err := st.Sheets(ctx, ws, aAcct)
		check(t, err)
		for _, sh := range sheets {
			if sh.Name == ownGrips {
				t.Fatal("the lid sees the claimer's collectie")
			}
		}
		var by sql.NullInt64
		check(t, conn.QueryRow(`SELECT uploaded_by FROM recordings WHERE workspace_id=? AND visibility='private'`, ws).Scan(&by))
		if by.Int64 != bSeat {
			t.Fatal("the recording is not the claimer's")
		}
		// On the new server the switch starts off again: a new move takes it
		// only after a new tick.
		c, err := st.Carry(ctx, ws, bSeat)
		check(t, err)
		if c.On || c.Held != nil || c.Recordings != 1 || c.Grips != 1 || c.Ink != 1 {
			t.Fatalf("carry state after settling %+v", c)
		}
		orphans(t, conn, target)
	})
}

// TestCarryFirstIn: the first person in has nobody who could refuse the
// claim, so their own material arrives at once.
func TestCarryFirstIn(t *testing.T) {
	ctx := t.Context()
	src := newSource(t)
	bundle, digest, _ := exportBand(t, src.root, src.ws, "")
	target, tst := instance(t)
	check(t, tst.DB.Close())
	conn := openDB(t, target)
	st := &store.Store{DB: conn}
	ws := importBundle(t, target, bundle, digest, "").Workspace
	var seat int64
	check(t, conn.QueryRow(`SELECT member_id FROM seat_carry LIMIT 1`).Scan(&seat))
	tok, err := st.CreateSeatClaim(ctx, ws, 0, seat, time.Hour)
	check(t, err)
	_, _, _, err = st.Join(ctx, tok, "", 0, true) // the claim itself settles it: no sweep needed
	check(t, err)
	var n int
	check(t, conn.QueryRow(`SELECT count(*) FROM seat_carry`).Scan(&n))
	if n != 0 {
		t.Fatalf("%d items still held for the first one in", n)
	}
}

package server

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type memoriamDoc struct {
	ID      int64
	Member  int64
	AskedBy int64 `json:"asked_by"`
	SetAt   int64 `json:"set_at"`
	Need    int
}

type alertDoc struct {
	ID       int64
	Kind     string
	Memoriam *store.MemoriamAlert
}

func memoriamAlertOf(t *testing.T, c *client) *store.MemoriamAlert {
	t.Helper()
	var as []alertDoc
	want(t, c.do("GET", "/api/account/alerts", nil, &as), 200)
	for _, a := range as {
		if a.Kind == "memoriam" {
			return a.Memoriam
		}
	}
	return nil
}

// In memoriam (U13): one lid asks, a second confirms; the member becomes
// oud-lid with the name, ink and recordings kept and a quiet mark; nothing
// asks them anything; their own devices get an alert and can undo it for
// 30 days, nobody else can.
func TestMemoriam(t *testing.T) {
	var later time.Duration
	ts, st := setupWith(t, withNow(func() time.Time { return time.Now().Add(later) }))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	sa := joined(t, ts, st, ws, "Sanne")
	iv := newClient(t, ts.URL)
	inviteAs(t, a, a, iv, "invaller", "Ivo")
	aid, bid, sid := meID(a), meID(b), meID(sa)
	sAcct := meAccount(t, sa)
	song := newSong(t, a, "Title: Havenlicht\n\n[Couplet]\nC\nla la\n")
	want(t, sa.do("PUT", "/api/ink/"+itoa(song)+"/"+itoa(sid), map[string]any{"base": 0, "strokes": []any{inkStrokeOf("s1")}}, nil), 200)

	// Only a lid asks; never for themselves or someone outside the band.
	want(t, iv.do("POST", "/api/memoriam", map[string]any{"member": sid}, nil), 403)
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": aid}, nil), 404)
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": 999999}, nil), 404)

	// Anna asks: it waits for a second lid, Sanne is still lid.
	var res struct{ Set bool }
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": sid}, &res), 200)
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": sid}, &res), 200) // asking twice is no confirmation
	if res.Set || tierOf(t, sa) != store.TierLid {
		t.Fatalf("one lid set it: %+v, tier %s", res, tierOf(t, sa))
	}
	var open []memoriamDoc
	want(t, b.do("GET", "/api/memoriam", nil, &open), 200)
	if len(open) != 1 || open[0].Member != sid || open[0].AskedBy != aid || open[0].SetAt != 0 || open[0].Need != 2 {
		t.Fatalf("open asks = %+v", open)
	}
	want(t, iv.do("GET", "/api/memoriam", nil, nil), 403)
	if memoriamAlertOf(t, sa) != nil {
		t.Fatal("an ask alone alerted the person")
	}

	// Bas confirms: Sanne is oud-lid in memoriam.
	want(t, b.do("POST", "/api/memoriam", map[string]any{"member": sid}, &res), 200)
	if !res.Set || tierOf(t, sa) != store.TierOudLid {
		t.Fatalf("confirmed: %+v, tier %s", res, tierOf(t, sa))
	}
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": sid}, nil), 409)
	var ms []store.Member
	want(t, b.do("GET", "/api/members", nil, &ms), 200)
	var mark *store.Member
	for i := range ms {
		if ms[i].ID == sid {
			mark = &ms[i]
		}
	}
	if mark == nil || !mark.Memoriam || mark.DisplayName != "Sanne" || mark.Tier != store.TierOudLid {
		t.Fatalf("Sanne in Leden = %+v", mark)
	}
	// Her ink stays as a read-only part under her name.
	var ls []struct {
		Layer int64
		Part  string
	}
	want(t, b.do("GET", "/api/ink/"+itoa(song), nil, &ls), 200)
	if len(ls) != 1 || ls[0].Layer != sid || ls[0].Part != "Partij van Sanne" {
		t.Fatalf("kept layer = %+v", ls)
	}
	// Nothing scene-wide asks her any more, and she cannot vote to wake.
	if !st.InMemoriam(ctx, sAcct) {
		t.Fatal("InMemoriam = false")
	}

	// Her own devices get the alert; another person cannot undo it.
	al := memoriamAlertOf(t, sa)
	if al == nil || !al.Active || al.Band != "Wolven" || al.Until < time.Now().Unix()+29*86400 {
		t.Fatalf("alert = %+v", al)
	}
	want(t, b.do("POST", "/api/account/memoriam/"+itoa(al.ID)+"/undo", nil, nil), 404)
	// After 30 days it can no longer be undone.
	later = 31 * 24 * time.Hour
	want(t, sa.do("POST", "/api/account/memoriam/"+itoa(al.ID)+"/undo", nil, nil), 409)
	later = 0
	// Within 30 days, from her own signed-in device: everything back.
	want(t, sa.do("POST", "/api/account/memoriam/"+itoa(al.ID)+"/undo", nil, nil), 200)
	if tierOf(t, sa) != store.TierLid || st.InMemoriam(ctx, sAcct) {
		t.Fatalf("undone: tier %s", tierOf(t, sa))
	}
	ls = nil // omitempty: a fresh slice, so the old label does not linger
	want(t, b.do("GET", "/api/ink/"+itoa(song), nil, &ls), 200)
	if len(ls) != 1 || ls[0].Part != "" {
		t.Fatalf("after undo the layer is hers again = %+v", ls)
	}
	if al := memoriamAlertOf(t, sa); al == nil || al.Active {
		t.Fatalf("alert after undo = %+v", al)
	}
	want(t, sa.do("POST", "/api/account/memoriam/"+itoa(al.ID)+"/undo", nil, nil), 404)

	// A waiting ask can be withdrawn by a lid; the member stays.
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": bid}, nil), 200)
	want(t, sa.do("DELETE", "/api/memoriam/"+itoa(bid), nil, nil), 204)
	want(t, sa.do("DELETE", "/api/memoriam/"+itoa(bid), nil, nil), 404)
	if tierOf(t, b) != store.TierLid {
		t.Fatal("withdrawn ask changed Bas")
	}

	// A band with one lid: that lid alone is enough.
	ws2, _ := st.CreateWorkspace(ctx, "Solo")
	o := joined(t, ts, st, ws2, "Olga")
	y := newClient(t, ts.URL)
	inviteAs(t, o, o, y, "aanhang", "Yuri")
	want(t, o.do("POST", "/api/memoriam", map[string]any{"member": meID(y)}, &res), 200)
	if !res.Set || tierOf(t, y) != store.TierOudLid {
		t.Fatalf("one-lid band: %+v, tier %s", res, tierOf(t, y))
	}
}

// Account verwijderen runs the farewell per band (U15): the ink choices of
// the Overdracht, and the name in the band's history kept or "Oud-lid".
func TestDeleteAccountFarewell(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	aid := meID(a)
	lyric := "vlinderkoorts"
	keep := newSong(t, a, "Title: Houden\n\n[Couplet]\nC\n"+lyric+" in de straat\n")
	give := newSong(t, a, "Title: Geven\n\n[Couplet]\nG\nla la\n")
	take := newSong(t, a, "Title: Meenemen\n\n[Couplet]\nAm\nna na\n")
	for i, song := range []int64{keep, give, take} {
		want(t, a.do("PUT", "/api/ink/"+itoa(song)+"/"+itoa(aid), map[string]any{"base": 0, "strokes": []any{inkStrokeOf("a" + itoa(int64(i)))}}, nil), 200)
	}
	a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Onderwerp", "text": "Bericht van Anna"}, nil)

	// "Mijn gegevens" holds the ink to take along: titles and strokes, no song text.
	_, body, _ := a.raw("GET", "/api/account/export", nil, nil)
	files := unzip(t, body)
	var ink []map[string]any
	json.Unmarshal(files["inkt.json"], &ink)
	if len(ink) != 3 || bytes.Contains(files["inkt.json"], []byte(lyric)) {
		t.Fatalf("inkt.json = %s", files["inkt.json"])
	}

	// The dialog's question: per band, the songs with ink.
	var check struct {
		Bands []store.FarewellBand
	}
	want(t, a.do("GET", "/api/account/delete", nil, &check), 200)
	if len(check.Bands) != 1 || check.Bands[0].ID != ws || check.Bands[0].As != "Anna" || len(check.Bands[0].Items) != 3 || check.Bands[0].Items[0].Choice != "keep" {
		t.Fatalf("farewell = %+v", check.Bands)
	}

	// Choices about someone else's band, a song without her ink or a bad choice: refused, nothing happens.
	for _, bad := range []map[string]any{
		{"999999": map[string]any{}},
		{itoa(ws): map[string]any{"ink": map[string]string{"999999": "take"}}},
		{itoa(ws): map[string]any{"ink": map[string]string{itoa(take): "steal"}}},
		{itoa(ws): map[string]any{"name": "weg"}},
	} {
		want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "bands": bad}, nil), 400)
	}
	want(t, a.do("GET", "/api/me", nil, nil), 200)

	choice := map[string]any{itoa(ws): map[string]any{"name": "oud-lid", "ink": map[string]string{itoa(give): "give", itoa(take): "take"}}}
	want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "bands": choice}, nil), 200)
	want(t, a.do("GET", "/api/me", nil, nil), 401)

	// She left like any leaver (a finished departure, oud-lid), now named
	// "Oud-lid", and a deleted account is in no band any more.
	var ms []store.Member
	want(t, b.do("GET", "/api/members", nil, &ms), 200)
	if len(ms) != 1 || ms[0].DisplayName != "Bas" {
		t.Fatalf("members = %+v", ms)
	}
	var prev, name, tier string
	st.DB.QueryRow(`SELECT d.prev_tier, m.display_name, m.tier FROM departures d JOIN members m ON m.id = d.member_id WHERE d.member_id = ? AND d.done_at IS NOT NULL`, aid).Scan(&prev, &name, &tier)
	if prev != store.TierLid || name != store.OudLidName || tier != store.TierOudLid {
		t.Fatalf("departure = %q %q %q", prev, name, tier)
	}
	var kron struct{ Entries []struct{ Kind, Text string } }
	want(t, b.do("GET", "/api/kroniek", nil, &kron), 200)
	if k, _ := json.Marshal(kron.Entries); bytes.Contains(k, []byte("Anna")) || !bytes.Contains(k, []byte("Oud-lid neemt afscheid")) {
		t.Fatalf("kroniek = %s", k)
	}
	var revs []store.Revision
	want(t, b.do("GET", "/api/songs/"+itoa(keep)+"/revisions", nil, &revs), 200)
	if len(revs) == 0 || revs[0].Author != store.OudLidName {
		t.Fatalf("revision author = %+v", revs)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM messages WHERE body = 'Bericht van Anna' AND author_id = ?`, aid).Scan(&n)
	if n != 1 {
		t.Fatal("the message is gone")
	}
	// Ink: kept as a part (named after an oud-lid), given to the band layer, taken away.
	type layer struct {
		Layer   int64
		Part    string
		Strokes []map[string]any
	}
	var ls []layer
	want(t, b.do("GET", "/api/ink/"+itoa(keep), nil, &ls), 200)
	if len(ls) != 1 || ls[0].Layer != aid || ls[0].Part != "Partij van een oud-lid" {
		t.Fatalf("kept layer = %+v", ls)
	}
	want(t, b.do("GET", "/api/ink/"+itoa(give), nil, &ls), 200)
	if len(ls) != 1 || ls[0].Layer != 0 || len(ls[0].Strokes) != 1 {
		t.Fatalf("given layer = %+v", ls)
	}
	want(t, b.do("GET", "/api/ink/"+itoa(take), nil, &ls), 200)
	if len(ls) != 0 {
		t.Fatalf("taken layer stayed = %+v", ls)
	}
	// Nobody takes over a deleted account's place.
	want(t, b.do("POST", "/api/members/"+itoa(aid)+"/reclaim", nil, nil), 404)
}

// An admin deletes an account at the request of next of kin: a fresh admin
// session, the typed word and a note; the audit log keeps the note; the
// person's name and ink stay.
func TestAdminDeleteKin(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	sa := joined(t, ts, st, ws, "Sanne")
	aAcct := makeAdmin(t, st, a)
	sAcct, sid := meAccount(t, sa), meID(sa)
	path := "/api/admin/accounts/" + itoa(sAcct) + "/delete"

	want(t, sa.do("POST", path, map[string]any{"confirm": "verwijderen", "note": "x"}, nil), 404) // not an admin
	want(t, a.do("POST", path, map[string]any{"confirm": "verwijderen"}, nil), 400)              // no note
	want(t, a.do("POST", path, map[string]any{"confirm": "ja", "note": "x"}, nil), 400)
	want(t, a.do("POST", "/api/admin/accounts/"+itoa(aAcct)+"/delete", map[string]any{"confirm": "verwijderen", "note": "x"}, nil), 409)
	want(t, a.do("POST", path, map[string]any{"confirm": "verwijderen", "note": "Haar broer vroeg het, via de band bevestigd"}, nil), 200)
	want(t, sa.do("GET", "/api/me", nil, nil), 401)
	want(t, a.do("POST", path, map[string]any{"confirm": "verwijderen", "note": "x"}, nil), 404) // gone already

	var name, tier string
	st.DB.QueryRow(`SELECT display_name, tier FROM members WHERE id = ?`, sid).Scan(&name, &tier)
	if name != "Sanne" || tier != store.TierOudLid {
		t.Fatalf("Sanne after deletion = %q %q", name, tier)
	}
	var actor, detail string
	st.DB.QueryRow(`SELECT actor_name, detail FROM admin_log WHERE action = 'account_delete_kin'`).Scan(&actor, &detail)
	if actor != "Anna" || detail != "Haar broer vroeg het, via de band bevestigd" {
		t.Fatalf("audit = %q %q", actor, detail)
	}
}

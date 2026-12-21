package server

import (
	"bytes"
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// An evening request that simply passes keeps the organiser's details for
// store.EveningKeepDays after the evening date, then the purge erases them
// as the organiser's own delete does (U73): blanked, gone from the database
// file, the code stops working. The band that answered sees "verlopen" and
// keeps its gig and its card; nothing is cancelled.
func TestEveningRequestPurgedAfterTerm(t *testing.T) {
	w := newMedWorld(t)
	st, ctx := w.st, context.Background()
	skip := testClock(st)
	code, out := w.organiser(map[string]any{"name": "Olga Verloopvoorbeeld", "org": "Stichting Verloopproef", "phone": "06 1357 2468",
		"place": "Feestkeet Verloopplek", "wishes": "Dansbaar verloopverzoek", "via": "Verloopposter"})
	want(t, code, 201)
	w.code = out["code"].(string)
	st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)
	st.DB.Exec(`UPDATE accounts SET mediator_at = unixepoch() WHERE id = (SELECT account_id FROM members WHERE display_name = 'Marit')`)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/gebeld", map[string]string{"note": "Gebeld met Olga Verloopvoorbeeld"}, nil), 200)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/vragen", map[string]any{"bands": []int64{w.ws["De Kraaien"]}}, nil), 200)
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	var event int64
	st.DB.QueryRow(`SELECT event_id FROM evening_asks WHERE request_id = ?`, w.request).Scan(&event)
	if event == 0 {
		t.Fatal("no gig in the planner to begin with")
	}

	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/voorstel", map[string]any{"bands": []map[string]any{{"band": w.ws["De Kraaien"], "set_start": "21:15"}}}, nil), 200)
	if gig, err := st.Event(ctx, w.ws["De Kraaien"], event); err != nil || gig.Place != "Feestkeet Verloopplek" {
		t.Fatalf("before expiry: %+v %v", gig, err)
	}
	// The evening is 40 days ahead. On the last day of the term nothing goes.
	day, _ := time.ParseInLocation(time.DateOnly, w.day, time.Local)
	skip(time.Until(day.AddDate(0, 0, store.EveningKeepDays)) + time.Hour)
	if bands, err := st.PurgeEveningRequests(ctx); err != nil || len(bands) != 0 {
		t.Fatalf("purge within the term = %v %v", bands, err)
	}
	var name string
	st.DB.QueryRow(`SELECT name FROM evening_requests WHERE id = ?`, w.request).Scan(&name)
	if name != "Olga Verloopvoorbeeld" {
		t.Fatalf("name within the term = %q", name)
	}

	// The day after: erased.
	skip(25 * time.Hour)
	bands, err := st.PurgeEveningRequests(ctx)
	if err != nil || len(bands) != 1 || bands[0] != w.ws["De Kraaien"] {
		t.Fatalf("purge after the term = %v %v", bands, err)
	}
	var org, phone, place, wishes, via, client, callNote, state string
	var deleted, purged sql.NullInt64
	st.DB.QueryRow(`SELECT name, org, phone, place, wishes, via, client, call_note, state, deleted_at, purged_at FROM evening_requests WHERE id = ?`, w.request).
		Scan(&name, &org, &phone, &place, &wishes, &via, &client, &callNote, &state, &deleted, &purged)
	if name+org+phone+place+wishes+via+client+callNote != "" || state == "afgezegd" || !deleted.Valid || !purged.Valid {
		t.Fatalf("after purge: %q %q %q %q %q %q %q %q %s %v %v", name, org, phone, place, wishes, via, client, callNote, state, deleted, purged)
	}
	raw := dbBytes(t, st.DB)
	for _, s := range []string{"Olga Verloopvoorbeeld", "Stichting Verloopproef", "06 1357 2468", "Feestkeet Verloopplek", "Dansbaar verloopverzoek", "Verloopposter"} {
		if bytes.Contains(raw, []byte(s)) {
			t.Errorf("%q is still in the database file", s)
		}
	}
	if _, err := st.EveningIDByCode(ctx, w.code); err == nil {
		t.Fatal("the code still works after the purge")
	}
	// The gig stays where it was, not struck.
	var evState string
	st.DB.QueryRow(`SELECT state FROM events WHERE id = ?`, event).Scan(&evState)
	if evState == "" || evState == "geschrapt" {
		t.Fatalf("the gig after the purge = %q", evState)
	}
	if gig, err := st.Event(ctx, w.ws["De Kraaien"], event); err != nil || gig.Place != "Houten" || gig.Agreement != "verlopen" || gig.Start != "21:15" {
		t.Fatalf("after expiry: %+v %v", gig, err)
	}
	// De Kraaien sees it as expired, with its details gone.
	var kees int64
	st.DB.QueryRow(`SELECT id FROM members WHERE display_name = 'Kees'`).Scan(&kees)
	m, err := st.MemberByID(ctx, w.ws["De Kraaien"], kees)
	if err != nil {
		t.Fatal(err)
	}
	asks, err := st.BandAsks(ctx, m)
	if err != nil || len(asks) != 1 || asks[0].State != "verlopen" || asks[0].Place != "" || len(asks[0].Wishes) != 0 {
		t.Fatalf("Kraaien asks after purge: %+v %v", asks, err)
	}
	// A second sweep finds nothing.
	if bands, _ := st.PurgeEveningRequests(ctx); len(bands) != 0 {
		t.Fatalf("second purge = %v", bands)
	}
}

// A request that never got a date counts the term from its expiry or its
// last activity, whichever is later.
func TestEveningRequestWithoutDatePurged(t *testing.T) {
	w := newMedWorld(t)
	st, ctx := w.st, context.Background()
	skip := testClock(st)
	code, out := w.organiser(map[string]any{"name": "Pim Zonderdatum"})
	want(t, code, 201)
	w.code = out["code"].(string)
	st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)
	now := time.Now().Unix()
	st.DB.Exec(`UPDATE evening_requests SET day = '', expires_at = ? WHERE id = ?`, now+30*86400, w.request)

	keep := time.Duration(store.EveningKeepDays) * 24 * time.Hour
	skip(30*24*time.Hour + keep - 3*time.Hour) // the term counts calendar days: a DST change shifts it by an hour
	st.PurgeEveningRequests(ctx)
	var name string
	st.DB.QueryRow(`SELECT name FROM evening_requests WHERE id = ?`, w.request).Scan(&name)
	if name == "" {
		t.Fatal("purged before the term from its expiry")
	}
	// The mediator called after the expiry: the term runs from then.
	st.DB.Exec(`UPDATE evening_requests SET called_at = ? WHERE id = ?`, now+60*86400, w.request)
	skip(4 * time.Hour)
	st.PurgeEveningRequests(ctx)
	st.DB.QueryRow(`SELECT name FROM evening_requests WHERE id = ?`, w.request).Scan(&name)
	if name == "" {
		t.Fatal("purged before the term from its last activity")
	}
	skip(30 * 24 * time.Hour)
	st.PurgeEveningRequests(ctx)
	st.DB.QueryRow(`SELECT name FROM evening_requests WHERE id = ?`, w.request).Scan(&name)
	if name != "" {
		t.Fatalf("not purged after the term from its last activity: %q", name)
	}
}

// testClock moves the test's own store (the one the purge runs on) forward.
func testClock(st *store.Store) func(time.Duration) {
	var off time.Duration
	st.Now = func() time.Time { return time.Now().Add(off) }
	return func(d time.Duration) { off += d }
}

// The privacy template states the term from the constant.
func TestPrivacyStatesEveningTerm(t *testing.T) {
	w := newMedWorld(t)
	_, body, _ := w.anon.raw("GET", "/privacy", nil, nil)
	if !bytes.Contains(body, []byte("Weg "+itoa(store.EveningKeepDays)+" dagen na de avond")) || bytes.Contains(body, []byte("{{avonddagen}}")) {
		t.Fatal("the privacy page does not state the evening request term")
	}
}

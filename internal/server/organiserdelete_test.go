package server

import (
	"bytes"
	"database/sql"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// dbBytes: the database file and its WAL as they are on disk, to prove an
// erased value is gone from both, not only from the rows.
func dbBytes(t *testing.T, db *sql.DB) []byte {
	t.Helper()
	var seq int
	var name, file string
	if err := db.QueryRow(`PRAGMA database_list`).Scan(&seq, &name, &file); err != nil {
		t.Fatal(err)
	}
	var out []byte
	for _, p := range []string{file, file + "-wal"} {
		b, err := os.ReadFile(p)
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		out = append(out, b...)
	}
	return out
}

// The organiser deletes their own request (U39, PERSONAS 2.12): the code
// stops working, the evening still ahead is cancelled (the bands' gigs are
// struck), everything that names or reaches the organiser is erased from
// the database file, the band that answered sees "verwijderd" and the band
// that never answered no longer sees the request.
func TestOrganiserDeletesRequest(t *testing.T) {
	w := newMedWorld(t)
	st := w.st
	code, out := w.organiser(map[string]any{"name": "Olga Wisvoorbeeld", "org": "Stichting Wisproef", "phone": "06 9876 5432",
		"place": "Feestkeet Wisplek", "wishes": "Dansbaar wisverzoek", "via": "Wisposter"})
	want(t, code, 201)
	w.code = out["code"].(string)
	st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)
	st.DB.Exec(`UPDATE accounts SET mediator_at = unixepoch() WHERE id = (SELECT account_id FROM members WHERE display_name = 'Marit')`)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/gebeld", map[string]string{"note": "Gebeld met Olga Wisvoorbeeld"}, nil), 200)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/vragen", map[string]any{"bands": []int64{w.ws["De Kraaien"], w.ws["Bluesbus"]}}, nil), 200)
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	var plan store.Planner
	want(t, w.kees.do("GET", "/api/planner?from="+w.day+"&to="+w.day, nil, &plan), 200)
	if len(plan.Events) != 1 || plan.Events[0].State != "voorstel" {
		t.Fatalf("Kraaien planner before: %+v", plan.Events)
	}
	ev := plan.Events[0].ID

	// A wrong code deletes nothing.
	want(t, w.anon.do("POST", "/api/avond/delete", map[string]string{"code": "AAAA-BBBB-CCCC-DDDD"}, nil), 404)
	var res map[string]string
	want(t, w.anon.do("POST", "/api/avond/delete", map[string]string{"code": w.code}, &res), 200)
	if res["state"] != "verwijderd" {
		t.Fatalf("delete = %v", res)
	}
	want(t, w.anon.do("POST", "/api/avond/status", map[string]string{"code": w.code}, nil), 404)
	want(t, w.anon.do("POST", "/api/avond/delete", map[string]string{"code": w.code}, nil), 404)

	// The rows: blanked, cancelled, marked.
	var name, org, phone, place, wishes, via, client, callNote, state string
	var deleted sql.NullInt64
	st.DB.QueryRow(`SELECT name, org, phone, place, wishes, via, client, call_note, state, deleted_at FROM evening_requests WHERE id = ?`, w.request).
		Scan(&name, &org, &phone, &place, &wishes, &via, &client, &callNote, &state, &deleted)
	if name+org+phone+place+wishes+via+client+callNote != "" || state != "afgezegd" || !deleted.Valid {
		t.Fatalf("after delete: %q %q %q %q %q %q %q %q %s %v", name, org, phone, place, wishes, via, client, callNote, state, deleted)
	}
	// And gone from the file: not on a free page, not in the WAL.
	raw := dbBytes(t, st.DB)
	for _, s := range []string{"Olga Wisvoorbeeld", "Stichting Wisproef", "06 9876 5432", "Feestkeet Wisplek", "Dansbaar wisverzoek", "Wisposter"} {
		if bytes.Contains(raw, []byte(s)) {
			t.Errorf("%q is still in the database file", s)
		}
	}

	// De Kraaien answered: the request says so, its gig is struck.
	var list struct{ Asks []store.BandAsk }
	want(t, w.kees.do("GET", "/api/band/bemiddeling", nil, &list), 200)
	asks := list.Asks
	if len(asks) != 1 || asks[0].State != "verwijderd" || asks[0].EveningCard || asks[0].Place != "" || len(asks[0].Wishes) != 0 {
		t.Fatalf("Kraaien asks after delete: %+v", asks)
	}
	plan = store.Planner{}
	want(t, w.kees.do("GET", "/api/planner?from="+w.day+"&to="+w.day, nil, &plan), 200)
	for _, e := range plan.Events {
		if e.ID == ev && e.State != "geschrapt" {
			t.Fatalf("the gig of a deleted request = %s", e.State)
		}
	}
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 409)
	// Bluesbus never answered: the request is gone from its list.
	list.Asks = nil
	want(t, w.bo.do("GET", "/api/band/bemiddeling", nil, &list), 200)
	if len(list.Asks) != 0 {
		t.Fatalf("Bluesbus still sees %+v", list.Asks)
	}
	// The mediator: the request without the organiser.
	var v store.MediatorView
	want(t, w.mediatorView(&v), 200)
	if v.Request.Deleted == 0 || v.Request.Name != "" || v.Request.Phone != "" || v.Request.CallNote != "" {
		t.Fatalf("mediator view after delete: %+v", v.Request)
	}
}

// A request for an evening that already took place keeps the bands' gigs:
// only the organiser's details go.
func TestOrganiserDeletesPastRequest(t *testing.T) {
	w := newMedWorld(t)
	code, out := w.organiser(nil)
	want(t, code, 201)
	w.code = out["code"].(string)
	w.st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)
	past := time.Now().AddDate(0, 0, -2).Format(time.DateOnly)
	w.st.DB.Exec(`UPDATE evening_requests SET day = ?, state = 'rond', rond_at = 1 WHERE id = ?`, past, w.request)
	want(t, w.anon.do("POST", "/api/avond/delete", map[string]string{"code": w.code}, nil), 200)
	var state, name string
	w.st.DB.QueryRow(`SELECT state, name FROM evening_requests WHERE id = ?`, w.request).Scan(&state, &name)
	if state != "rond" || name != "" {
		t.Fatalf("past request after delete: %s %q", state, name)
	}
}

// Nu weghalen on a visitor's question (U63) erases the visitor's name,
// contact and question from the database file too, not only from the row.
func TestBandQuestionErased(t *testing.T) {
	f := newPublicFixture(t)
	secret := f.st.RequestSecret(t.Context())
	form := url.Values{"t": {askFormToken(secret, time.Now().Add(-20*time.Second).Unix())}, "name": {"Mila Wisvraag"}, "contact": {"06 5555 0123"},
		"period": {"wisperiode maart"}, "body": {"Spelen jullie op ons wisfeest?"}}
	if code, loc, _ := postAsk(t, f.ts.URL, f.slug, form); code != 303 || loc == "" {
		t.Fatalf("question = %d %s", code, loc)
	}
	var id int64
	f.st.DB.QueryRow(`SELECT id FROM band_questions`).Scan(&id)
	if !bytes.Contains(dbBytes(t, f.st.DB), []byte("Mila Wisvraag")) {
		t.Fatal("the question is not stored to begin with")
	}
	want(t, f.a.do("DELETE", "/api/band/vragen/"+itoa(id), nil, nil), 204)
	var n int
	f.st.DB.QueryRow(`SELECT count(*) FROM band_questions`).Scan(&n)
	if n != 0 {
		t.Fatalf("questions after Nu weghalen = %d", n)
	}
	raw := dbBytes(t, f.st.DB)
	for _, s := range []string{"Mila Wisvraag", "06 5555 0123", "wisperiode maart", "Spelen jullie op ons wisfeest?"} {
		if bytes.Contains(raw, []byte(s)) {
			t.Errorf("%q is still in the database file", s)
		}
	}
}

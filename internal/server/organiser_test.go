package server

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func testEvening(t *testing.T, st *store.Store, code string) (string, int64) {
	t.Helper()
	standingMediator(t, st)
	q := store.EveningRequest{Day: time.Now().AddDate(0, 0, 45).Format(time.DateOnly), Start: "20:00", End: "01:00", Kind: "feest", Town: "Bergen", Name: "Oud bestuur", Phone: "0600000001", Wishes: "Private wish"}
	code, id, err := st.SubmitEvening(context.Background(), q, code)
	if err != nil {
		t.Fatal(err)
	}
	return code, id
}

func TestOrganiserHandover(t *testing.T) {
	ts, st := setupWith(t)
	c := newClient(t, ts.URL)
	ctx := context.Background()
	code, id := testEvening(t, st, "")
	other, foreign := testEvening(t, st, "")
	first, err := st.OfferEvenings(ctx, code, false)
	if err != nil {
		t.Fatal(err)
	}
	_, second := testEvening(t, st, code)
	if _, err := st.AcceptEvenings(ctx, first, "Next", "0600000002"); err == nil {
		t.Fatal("addition did not invalidate handover")
	}
	var view organiserView
	want(t, c.do("POST", "/api/avond/status", organiserKey{code, id}, &view), 200)
	if len(view.Requests) != 2 || view.Request != id {
		t.Fatal("wrong request group")
	}
	for _, path := range []string{"status", "answer", "confirm", "delete"} {
		want(t, c.do("POST", "/api/avond/"+path, organiserKey{code, foreign}, nil), 404)
	}
	want(t, c.do("POST", "/api/avond/delete", organiserKey{code, 0}, nil), 404)
	if _, err := st.BeginOrganiserMail(ctx, id, "old@example.org"); err != nil {
		t.Fatal(err)
	}
	verify, err := st.BeginOrganiserMail(ctx, second, "old@example.org")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.VerifyOrganiserMail(ctx, verify); err != nil {
		t.Fatal(err)
	}
	if err = st.MarkCalled(ctx, store.CLI, second, "Private call"); err != nil {
		t.Fatal(err)
	}
	notice, err := st.OrganiserNotice(ctx, second, false)
	if err != nil {
		t.Fatal(err)
	}
	var offer struct{ Claim string }
	want(t, c.do("POST", "/api/avond/offer", map[string]string{"code": code}, &offer), 200)
	want(t, c.do("POST", "/api/avond/status", organiserKey{offer.Claim, 0}, nil), 404)
	newContact := map[string]any{"claim": offer.Claim, "name": "Next", "phone": "0600000002"}
	next := newClient(t, ts.URL)
	want(t, next.do("POST", "/api/avond/accept", newContact, nil), 400)
	newContact["adult"] = true
	var access struct{ Code string }
	want(t, next.do("POST", "/api/avond/accept", newContact, &access), 200)
	want(t, next.do("POST", "/api/avond/accept", newContact, nil), 404)
	want(t, c.do("POST", "/api/avond/status", organiserKey{code, id}, nil), 404)
	want(t, c.do("POST", "/api/avond/delete", organiserKey{code, second}, nil), 404)
	want(t, c.do("POST", "/api/avond/news", map[string]string{"token": notice.Read}, nil), 404)
	want(t, next.do("POST", "/api/avond/status", organiserKey{access.Code, second}, &view), 200)
	if len(view.Requests) != 2 || view.Request != second {
		t.Fatal("new contact did not receive group")
	}
	for _, rid := range []int64{id, second} {
		v, err := st.Evening(ctx, rid)
		if err != nil || v.Request.Name != "Next" || v.Request.Phone != "0600000002" || v.Request.CallNote != "" {
			t.Fatal("stale contact")
		}
		if _, sub := st.OrganiserContact(ctx, rid); sub != "" {
			t.Fatal("consent carried over")
		}
	}
	want(t, next.do("POST", "/api/avond/delete", organiserKey{access.Code, id}, nil), 200)
	want(t, next.do("POST", "/api/avond/status", organiserKey{access.Code, second}, &view), 200)
	if len(view.Requests) != 1 {
		t.Fatal("deleted request in switcher")
	}
	want(t, next.do("POST", "/api/avond/status", organiserKey{other, foreign}, nil), 200)
}

func TestOrganiserMessages(t *testing.T) {
	ctx := context.Background()
	e := setupMail(t, nil, nil)
	ws, _ := e.st.CreateWorkspace(ctx, "De Kometen")
	admin := joined(t, e.ts, e.st, ws, "Mira")
	makeAdmin(t, e.st, admin)
	e.relayOn(t, admin, "smtp.example.org", 587, "starttls")
	c := newClient(t, e.ts.URL)
	code, id := testEvening(t, e.st, "")
	testEvening(t, e.st, code)
	const address = "club@example.org"
	req := map[string]any{"code": code, "request": id, "email": address, "consent": true}
	want(t, c.do("POST", "/api/avond/mail", req, nil), 400) // operator off
	var st struct{ Rev int64 }
	want(t, admin.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, admin.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "organisers": true}, nil), 200)
	req["consent"] = false
	want(t, c.do("POST", "/api/avond/mail", req, nil), 400)
	req["consent"] = true
	n := len(e.box.all())
	want(t, c.do("POST", "/api/avond/mail", req, nil), 200)
	m := e.box.wait(t, n+1)[n].msg
	if m.To != address || strings.Contains(m.Body, code) || !strings.Contains(m.Body, "/m/avond/") {
		t.Fatal("wrong verification mail")
	}
	verify := strings.TrimPrefix(m.Page.Action.URL, "https://akkoord.example")
	status, _ := c.page(verify)
	want(t, status, 200)
	if addr, state := e.st.OrganiserContact(ctx, id); addr != "" || state != "pending" {
		t.Fatal("GET confirmed or exposed an address")
	}
	if err := e.st.MarkCalled(ctx, store.CLI, id, "Private call"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.OrganiserNotice(ctx, id, false); err == nil {
		t.Fatal("unconfirmed notice")
	}
	status, _ = c.form(verify, map[string]string{"Sec-Fetch-Site": "cross-site"}, nil)
	want(t, status, 403)
	status, _ = c.form(verify, nil, nil)
	want(t, status, 200)
	status, _ = c.form(verify, nil, nil)
	want(t, status, 404)
	m = e.box.wait(t, n+2)[n+1].msg
	if !strings.Contains(m.Subject, "behandeling") || !strings.Contains(m.Body, "/avond#nieuws=") || m.Unsubscribe == "" {
		t.Fatal("missing status or unsubscribe link")
	}
	v, err := e.st.Evening(ctx, id)
	if err != nil || v.Request.Email != address {
		t.Fatal("mediator cannot reach confirmed organiser")
	}
	token := strings.Split(m.Page.Action.URL, "#nieuws=")[1]
	body := medRaw(t, c, "POST", "/api/avond/news", map[string]string{"token": token})
	if !strings.Contains(body, "gebeld") || strings.Contains(body, "requests") {
		t.Fatal("wrong read-only projection")
	}
	for _, secret := range []string{"Private call", "Private wish", address, "0600000001", code} {
		if strings.Contains(body+m.Body, secret) {
			t.Fatal("private details leaked")
		}
	}
	if _, err = e.st.OrganiserNotice(ctx, id, false); err == nil {
		t.Fatal("duplicate reminder")
	}
	want(t, c.do("POST", "/api/avond/delete", organiserKey{token, id}, nil), 404)
	stop := strings.TrimPrefix(m.Unsubscribe, "https://akkoord.example")
	status, _ = c.page(stop)
	want(t, status, 200)
	if _, state := e.st.OrganiserContact(ctx, id); state != "verified" {
		t.Fatal("GET unsubscribed")
	}
	status, _ = c.form(stop, nil, url.Values{"List-Unsubscribe": {"One-Click"}})
	want(t, status, 200)
	want(t, c.do("POST", "/api/avond/news", map[string]string{"token": token}, nil), 404)
	if _, state := e.st.OrganiserContact(ctx, id); state != "" {
		t.Fatal("address retained")
	}
}

func TestOrganiserContactTerm(t *testing.T) {
	_, st := setupWith(t)
	ctx := context.Background()
	code, id := testEvening(t, st, "")
	_, second := testEvening(t, st, code)
	claim, err := st.OfferEvenings(ctx, code, false)
	if err != nil {
		t.Fatal(err)
	}
	pending, err := st.BeginOrganiserMail(ctx, id, "club@example.org")
	if err != nil {
		t.Fatal(err)
	}
	verified, _ := st.BeginOrganiserMail(ctx, second, "club@example.org")
	if _, err = st.VerifyOrganiserMail(ctx, verified); err != nil {
		t.Fatal(err)
	}
	if _, err = st.DB.Exec(`UPDATE evening_mail SET added_at=1;UPDATE evening_handover SET until_at=1;UPDATE evening_requests SET expires_at=1 WHERE id=?`, second); err != nil {
		t.Fatal(err)
	}
	if _, err = st.VerifyOrganiserMail(ctx, pending); err == nil {
		t.Fatal("verified past 24 hours")
	}
	if _, err = st.AcceptEvenings(ctx, claim, "Next", "0600000002"); err == nil {
		t.Fatal("handover past 24 hours")
	}
	if _, err = st.PurgeEveningRequests(ctx); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = st.DB.QueryRow(`SELECT (SELECT count(*) FROM evening_mail)+(SELECT count(*) FROM evening_handover)`).Scan(&n); err != nil || n != 0 {
		t.Fatal("expired contacts retained")
	}
}

func TestOrganiserMilestones(t *testing.T) {
	_, st := setupWith(t)
	ctx := context.Background()
	code, id := testEvening(t, st, "")
	claim, err := st.OfferEvenings(ctx, code, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.OfferEvenings(ctx, code, true); err != nil {
		t.Fatal(err)
	}
	if _, err = st.AcceptEvenings(ctx, claim, "Next", "0600000002"); err == nil {
		t.Fatal("withdrawn offer accepted")
	}
	token, err := st.BeginOrganiserMail(ctx, id, "club@example.org")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.VerifyOrganiserMail(ctx, token); err != nil {
		t.Fatal(err)
	}
	var old string
	for _, step := range []struct {
		state, kind string
		edit        bool
	}{
		{"gebeld", "gebeld", false}, {"voorstel", "voorstel", false}, {"afspraken", "gewijzigd", true}, {"rond", "rond", false}, {"afgewezen", "afgewezen", false},
	} {
		if _, err := st.DB.Exec(`UPDATE evening_requests SET state=?,card_rev=card_rev+1 WHERE id=?`, step.state, id); err != nil {
			t.Fatal(err)
		}
		n, err := st.OrganiserNotice(ctx, id, step.edit)
		if err != nil || n.Kind != step.kind {
			t.Fatalf("%s: %v", step.kind, err)
		}
		if _, err = st.OrganiserNotice(ctx, id, step.edit); err == nil {
			t.Fatalf("duplicate %s", step.kind)
		}
		if step.state == "gebeld" {
			old = n.Read
			st.OrganiserDelivery(ctx, id, n.Read, true)
			v, err := st.Evening(ctx, id)
			if err != nil || !v.CallOrganiser {
				t.Fatal("mediator needs the phone fallback")
			}
		}
	}
	if _, err := st.OrganiserMailView(ctx, old); err == nil {
		t.Fatal("old mail still works after rejection")
	}
	if _, state := st.OrganiserContact(ctx, id); state != "" {
		t.Fatal("rejected contact retained")
	}
}

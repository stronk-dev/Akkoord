package server

import (
	"strings"
	"testing"
)

func establishPublisher(t *testing.T, f *releaseFixture) {
	t.Helper()
	if _, err := f.st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(f.a)); err != nil {
		t.Fatal(err)
	}
}

func TestReleasePageOptIn(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	const page = "/api/band/releases/public-page"
	var info struct {
		URL, Reason string
		On          bool
		Days        int
		Previous    string `json:"previous_audience"`
	}
	want(t, f.fan.do("GET", page, nil, nil), 403)
	if _, err := f.st.DB.Exec("UPDATE accounts SET created_at=unixepoch(),probation_off=NULL,admin_at=NULL WHERE id=?", account(f.a)); err != nil {
		t.Fatal(err)
	}
	want(t, f.a.do("GET", page, nil, &info), 200)
	if info.Reason != "probation" || info.Days < 1 {
		t.Fatal(info)
	}
	body := obj{"title": "Zonsopgang", "recording": f.take, "audience": "public", "enable_page": true, "rights": true, "own_work": true}
	code, j := f.release(body)
	if code != 400 || j["probation"] != true {
		t.Fatalf("probation %d %v", code, j)
	}
	establishPublisher(t, f)
	var proposal struct {
		URL, Reason string
		On          bool
	}
	want(t, f.a.do("GET", page, nil, &proposal), 200)
	if proposal.On || proposal.Reason != "" || !strings.HasPrefix(proposal.URL, "/p/") {
		t.Fatal(proposal)
	}
	inactive := func() {
		t.Helper()
		if code, _, _ := pubGet(t, f.ts.URL+proposal.URL, nil); code != 404 {
			t.Fatalf("public before consent: %d", code)
		}
	}
	inactive()
	body["page_url"] = "/p/bad-choice"
	code, _ = f.release(body)
	want(t, code, 400)
	body["page_url"] = proposal.URL
	body["rights"] = false
	code, _ = f.release(body)
	want(t, code, 400)
	inactive()
	body["rights"] = true
	code, j = f.release(body)
	want(t, code, 201)
	if j["public_url"] != proposal.URL+"/r/"+relID(j) {
		t.Fatal(j)
	}
	p, err := f.st.BandPageOf(t.Context(), f.ws)
	if err != nil || !p.Public.On || p.Public.Bio || p.Public.Gigs || p.Public.Takes || p.Public.Logo || p.Public.Links || p.Public.Indexable {
		t.Fatalf("minimal page %+v %v", p, err)
	}
	want(t, f.a.do("GET", page, nil, &info), 200)
	if !info.On || info.Previous != "public" {
		t.Fatal(info)
	}
	want(t, f.a.do("PUT", "/api/band/page", obj{"public": obj{"on": false, "gigs": true, "links": true}}, nil), 200)
	code, _ = f.release(body)
	want(t, code, 409)
	inactive()
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(j), body, nil), 200)
	p, err = f.st.BandPageOf(t.Context(), f.ws)
	if err != nil || !p.Public.On || !p.Public.Gigs || !p.Public.Links || p.Public.Takes {
		t.Fatal(p, err)
	}
}

func TestReleasePageMusician(t *testing.T) {
	f := newReleaseFixture(t)
	establishPublisher(t, f)
	type obj = map[string]any
	const page = "/api/me/releases/public-page"
	var off struct{ URL, Reason string }
	want(t, f.a.do("GET", page, nil, &off), 200)
	if off.Reason != "" || !strings.HasPrefix(off.URL, "/muzikant/") {
		t.Fatal(off)
	}
	var current struct{ Card struct{ Name string } }
	want(t, f.a.do("GET", "/api/me/muzikantkaart", nil, &current), 200)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": true, "name": current.Card.Name, "instruments": []string{"zang"}, "bands": []int64{}}, nil), 200)
	var created struct{ URL string }
	want(t, f.a.do("GET", page, nil, &created), 200)
	if created.URL != off.URL {
		t.Fatalf("first card changed the offered address: %s to %s", off.URL, created.URL)
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": false, "name": current.Card.Name}, nil), 200)
	want(t, f.a.do("GET", page, nil, &off), 200)
	if off.Reason != "profile" {
		t.Fatal("hidden card must remain hidden", off)
	}
	var candidate struct{ URL, Reason string }
	want(t, f.a.do("GET", page+"?with_card=1", nil, &candidate), 200)
	if candidate.URL != created.URL || candidate.Reason != "" {
		t.Fatal("previewing card reactivation must not expose it", candidate)
	}
	var hidden struct{ Card struct{ On bool } }
	want(t, f.a.do("GET", "/api/me/muzikantkaart", nil, &hidden), 200)
	if hidden.Card.On {
		t.Fatal("reactivation preview enabled hidden card")
	}
	rec := cardUpload(t, f.a, "Private file name", fakeMP3(1000))
	cardRecReady(t, f.a, rec.ID)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": true, "name": "Avondlicht", "instruments": []string{"zang"}, "bands": []int64{}}, nil), 200)
	var proposal struct {
		URL string
		On  bool
	}
	want(t, f.a.do("GET", page, nil, &proposal), 200)
	if proposal.On || !strings.HasPrefix(proposal.URL, "/muzikant/avondlicht-") {
		t.Fatal(proposal)
	}
	body := obj{"recording": rec.ID, "title": "Golfslag", "own_work": true, "audience": "public", "rights": true, "enable_page": true, "page_url": proposal.URL}
	body["links"] = []string{"invalid"}
	want(t, f.a.do("POST", "/api/me/releases", body, nil), 400)
	if code, _, _ := pubGet(t, f.ts.URL+proposal.URL, nil); code != 404 {
		t.Fatal("failed save enabled page")
	}
	delete(body, "links")
	var x releaseView
	want(t, f.a.do("POST", "/api/me/releases", body, &x), 201)
	if x.Public != proposal.URL+"/r/"+itoa(x.ID) {
		t.Fatal(x)
	}
	if page := f.st.CardPage(t.Context(), account(f.a)); !page.On || page.Photo || page.Indexable {
		t.Fatal(page)
	}
}

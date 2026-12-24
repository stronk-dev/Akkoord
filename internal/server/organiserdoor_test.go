package server

import (
	"context"
	"errors"
	"io"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The organiser's door reaches someone (E59). Without a Bemiddelaar the
// server takes no evening request (the form, the API and the store refuse
// it, nothing is stored); /avond lists the bands and musicians to ask
// directly, the band page drops "Deze band vragen voor een avond" and the
// uitagenda says "Vraag een band of muzikant". With a Bemiddelaar it all
// works as before. A deleted mediator account counts as none.
func TestEveningNeedsMediator(t *testing.T) {
	w := newMedWorld(t)
	ctx := context.Background()
	st := w.st
	mila := standingMediator(t, st)
	setMediator := func(on bool) {
		t.Helper()
		if err := st.SetMediator(ctx, store.CLI, mila, on); err != nil {
			t.Fatal(err)
		}
	}
	// De Kraaien (Boekbaar) and Bluesbus put their public page on, Bluesbus without the question form.
	var page struct {
		Public store.PublicPage `json:"public"`
	}
	want(t, w.kees.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "public": map[string]any{"on": true, "ask": true}}, &page), 200)
	kraaien := page.Public.Slug
	want(t, w.bo.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "ask": false}}, nil), 200)

	setMediator(false)
	if st.HasMediator(ctx) {
		t.Fatal("a mediator without anyone holding the role")
	}
	var form struct {
		Mediator  *bool
		Challenge string
		Bands     []store.AskTarget
		Musicians []store.AskTarget
	}
	want(t, w.anon.do("GET", "/api/avond/form", nil, &form), 200)
	// A committee's programme needs no mediator (S39): the proof of work stays
	// on the door; a mediated request is still refused below.
	if form.Mediator == nil || *form.Mediator || form.Challenge == "" || len(form.Bands) != 1 || form.Bands[0].Slug != kraaien || !form.Bands[0].Boekbaar || form.Bands[0].Region != "utrecht" {
		t.Fatalf("form without a mediator: %+v", form)
	}
	// The request is refused before anything is stored, also at the store.
	code, out := w.organiser(nil)
	if code != 409 || out["code"] != "no_mediator" {
		t.Fatalf("request without a mediator = %d %v", code, out)
	}
	if _, _, err := st.SubmitEvening(ctx, store.EveningRequest{Kind: "feest", Day: w.day, Start: "20:00", End: "23:00", Town: "Houten", Region: "utrecht", Bands: 1, Name: "Olga", Phone: "0612345678"}, ""); !errors.Is(err, store.ErrNoMediator) {
		t.Fatalf("store: %v", err)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM evening_requests`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d requests stored without anyone to read them", n)
	}
	// The doors: the band page has Vraag het de band but no mediated evening; the uitagenda and the landing say so.
	_, html, _ := pubGet(t, w.ts+"/p/"+kraaien, nil)
	if strings.Contains(html, `id="avond"`) || !strings.Contains(html, `id="askJump"`) {
		t.Fatal("band page without a mediator: still the mediated door, or no Vraag het de band")
	}
	if _, agenda, _ := pubGet(t, w.ts+"/uitagenda", nil); !strings.Contains(agenda, "Vraag een band of muzikant") {
		t.Fatal("uitagenda: the door does not say it leads to the bands")
	}
	var about map[string]any
	want(t, w.anon.do("GET", "/api/about", nil, &about), 200)
	if about["mediator"] != false {
		t.Fatalf("about: %v", about["mediator"])
	}

	// A mediator again: the form, the request and the band page's door are back.
	setMediator(true)
	want(t, w.anon.do("GET", "/api/avond/form", nil, &form), 200)
	if !*form.Mediator || form.Challenge == "" {
		t.Fatalf("form with a mediator: %+v", form)
	}
	if code, _ := w.organiser(nil); code != 201 {
		t.Fatalf("request with a mediator = %d", code)
	}
	if _, html, _ := pubGet(t, w.ts+"/p/"+kraaien, nil); !strings.Contains(html, `id="avond"`) {
		t.Fatal("band page with a mediator: no Deze band vragen voor een avond")
	}
	if _, agenda, _ := pubGet(t, w.ts+"/uitagenda", nil); !strings.Contains(agenda, "Vraag een avond aan") {
		t.Fatal("uitagenda with a mediator")
	}
	// The only mediator's account is deleted: nobody reads requests any more.
	st.DB.Exec(`UPDATE accounts SET deleted_at = 1 WHERE id = ?`, mila)
	if st.HasMediator(ctx) {
		t.Fatal("a deleted account still counts as a mediator")
	}
}

func postMusicianAsk(t *testing.T, base, slug string, form url.Values) (int, string, string) {
	t.Helper()
	res, err := noticeClient().PostForm(base+"/muzikant/"+slug+"/vraag", form)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(b)
}

// Vraag deze muzikant (E59): the public musician page carries the question
// form without script; a question lands only with the musician (Ik →
// Muzikantkaart and a notice that names nobody), the musician removes it,
// switching it off takes the form and the route away, and /avond without a
// mediator lists the musician.
func TestMusicianQuestion(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Zangkoor")
	a := joined(t, ts, st, ws, "Fenna")
	other := joined(t, ts, st, ws, "Gijs")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(a))
	type obj = map[string]any
	want(t, a.do("PUT", "/api/me/muzikantkaart", obj{"on": true, "name": "Fenna Zingt", "instruments": []string{"zang"}, "region": "utrecht", "bands": []int64{}}, nil), 200)
	var settings struct {
		URL      string `json:"public_url"`
		Settings store.CardPage
	}
	want(t, a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": true}, &settings), 200)
	slug := strings.TrimPrefix(settings.URL, "/muzikant/")
	if slug == "" || !settings.Settings.Ask {
		t.Fatalf("page: %+v", settings)
	}
	base := ts.URL
	_, page, h := pubGet(t, base+"/muzikant/"+slug, nil)
	if !strings.Contains(page, `id="askForm"`) || !strings.Contains(page, `id="askJump"`) || !strings.Contains(h.Get("Content-Security-Policy"), "form-action 'self'") {
		t.Fatalf("no question form, or a CSP that refuses it: %s", h.Get("Content-Security-Policy"))
	}
	secret := st.RequestSecret(ctx)
	tok := func(age time.Duration) string { return askFormToken(secret, time.Now().Add(-age).Unix()) }
	form := func(extra map[string]string) url.Values {
		v := url.Values{"t": {tok(10 * time.Second)}, "name": {"Olga Organisator"}, "contact": {"olga@example.org"}, "period": {"zaterdag 14 maart"},
			"body": {"Zing je op ons buurtfeest, een uurtje?"}}
		for k, x := range extra {
			if x == "" {
				v.Del(k)
			} else {
				v.Set(k, x)
			}
		}
		return v
	}
	for name, c := range map[string]map[string]string{
		"too fast": {"t": tok(time.Second)}, "forged": {"t": "1.x"}, "no name": {"name": ""}, "no contact": {"contact": "bel me"}, "no body": {"body": ""},
	} {
		if code, _, body := postMusicianAsk(t, base, slug, form(c)); code != 400 || !strings.Contains(body, `id="askErr"`) || !strings.Contains(body, "Fenna Zingt") {
			t.Errorf("%s = %d", name, code)
		}
	}
	if code, loc, _ := postMusicianAsk(t, base, slug, form(map[string]string{"website": "spam"})); code != 303 || !strings.Contains(loc, "vraag=verstuurd") {
		t.Fatalf("honeypot = %d %s", code, loc)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM musician_questions`).Scan(&n)
	if n != 0 {
		t.Fatal("the honeypot stored a question")
	}
	code, loc, _ := postMusicianAsk(t, base, slug, form(nil))
	if code != 303 || loc != "/muzikant/"+slug+"?vraag=verstuurd#vraag" {
		t.Fatalf("question = %d %q", code, loc)
	}
	if _, page, _ := pubGet(t, base+loc, nil); !strings.Contains(page, `id="askSent"`) || strings.Contains(page, "olga@") {
		t.Fatal("no Verstuurd, or the visitor's address on the page")
	}
	// Only the musician sees it, with a notice that names nobody.
	var mine struct{ Questions []store.BandQuestion }
	want(t, a.do("GET", "/api/me/muzikantkaart/vragen", nil, &mine), 200)
	if len(mine.Questions) != 1 || mine.Questions[0].Contact != "olga@example.org" || mine.Questions[0].Period != "zaterdag 14 maart" {
		t.Fatalf("questions: %+v", mine.Questions)
	}
	var others struct{ Questions []store.BandQuestion }
	want(t, other.do("GET", "/api/me/muzikantkaart/vragen", nil, &others), 200)
	if len(others.Questions) != 0 {
		t.Fatal("another member sees the musician's question")
	}
	var ns []alertNotice
	want(t, a.do("GET", "/api/notices", nil, &ns), 200)
	var told *alertNotice
	for i := range ns {
		if ns[i].Kind == "scene-vraag" {
			told = &ns[i]
		}
	}
	if told == nil || told.Page != "/ik/muzikantkaart#mkVragen" || told.Alert == nil || told.Alert.Path != "/ik/muzikantkaart#mkVragen" ||
		strings.Contains(told.Alert.Body+told.Excerpt+told.Band, "Olga") {
		t.Fatalf("notice: %+v", told)
	}
	// /avond without a mediator lists the musician.
	var door struct{ Musicians []store.AskTarget }
	want(t, newClient(t, base).do("GET", "/api/avond/form", nil, &door), 200)
	if len(door.Musicians) != 1 || door.Musicians[0].Slug != slug || door.Musicians[0].Region != "utrecht" {
		t.Fatalf("door: %+v", door.Musicians)
	}
	// Weghalen: the question and its notice are gone; another account cannot.
	id := itoa(mine.Questions[0].ID)
	want(t, other.do("DELETE", "/api/me/muzikantkaart/vragen/"+id, nil, nil), 404)
	want(t, a.do("DELETE", "/api/me/muzikantkaart/vragen/"+id, nil, nil), 204)
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices WHERE kind = 'vraag'`).Scan(&n)
	if n != 0 {
		t.Fatal("the notice outlived its question")
	}
	// A PUT that leaves ask out keeps it; switched off: no form, no route, not on the door.
	want(t, a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": true, "photo": false}, &settings), 200)
	if !settings.Settings.Ask {
		t.Fatal("leaving ask out switched it off")
	}
	want(t, a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": true, "ask": false}, nil), 200)
	if _, page, _ := pubGet(t, base+"/muzikant/"+slug, nil); strings.Contains(page, `id="askForm"`) {
		t.Fatal("the form is still there when switched off")
	}
	if code, _, _ := postMusicianAsk(t, base, slug, form(map[string]string{"t": tok(30 * time.Second)})); code != 404 {
		t.Fatalf("switched off, posting = %d", code)
	}
	want(t, newClient(t, base).do("GET", "/api/avond/form", nil, &door), 200)
	if len(door.Musicians) != 0 {
		t.Fatal("a musician without the form is on the door")
	}
}

// A mediator in no band (W27, R18): /api/me says so and Bemiddeling answers;
// another account in no band still gets a 404 there.
func TestBandlessMediatorReachesBemiddeling(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	olaf := joined(t, ts, st, wolven, "Olaf")
	femke := joined(t, ts, st, wolven, "Femke")
	setTierDB(t, st, olaf, store.TierAanhang)
	setTierDB(t, st, femke, store.TierAanhang)
	var me struct{ Account int64 }
	want(t, olaf.do("GET", "/api/me", nil, &me), 200)
	want(t, olaf.do("POST", "/api/band/leave", nil, nil), 200)
	want(t, femke.do("POST", "/api/band/leave", nil, nil), 200)
	if err := st.SetMediator(ctx, store.CLI, me.Account, true); err != nil {
		t.Fatal(err)
	}
	var out struct {
		Tier     string
		Mediator bool
	}
	want(t, olaf.do("GET", "/api/me", nil, &out), 200)
	if out.Tier != store.TierNone || !out.Mediator {
		t.Fatalf("bandless mediator /api/me = %+v", out)
	}
	var q struct{ Requests []any }
	want(t, olaf.do("GET", "/api/bemiddeling", nil, &q), 200)
	want(t, femke.do("GET", "/api/bemiddeling", nil, nil), 404)
	want(t, olaf.do("GET", "/bemiddeling", nil, nil), 200)
	want(t, femke.do("GET", "/bemiddeling", nil, nil), 404)
	var fm struct{ Mediator bool }
	want(t, femke.do("GET", "/api/me", nil, &fm), 200)
	if fm.Mediator {
		t.Fatal("an account in no band without the role is told it mediates")
	}
}

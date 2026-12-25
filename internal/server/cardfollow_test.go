package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

var cardFollowLinkRe = regexp.MustCompile(`https://akkoord\.example(/m/volgm(?:-stop)?/[A-Za-z0-9_.-]+)`)

// Volgen per e-mail for a musician (M64; the band leader's decision of 25
// Dec 2026, "Ja, zelfde regels"): behind the admin's use, as for bands; the
// public card offers the form and "Waar speelt"; nothing goes before the
// confirm link is used; only news after the confirmation (a new public gig
// of a band the card links), with RFC 8058 headers; the one-click
// unsubscribe deletes the address; the musician sees a count, never the
// address; their own switch takes the form away. The card also has a link
// preview now (M49).
func TestCardMailFollow(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(anna))
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	want(t, anna.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "gigs": true}}, nil), 200)
	gig := func(days int, place string) {
		t.Helper()
		var ev struct{ ID int64 }
		day := time.Now().AddDate(0, 0, days).Format(time.DateOnly)
		want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": place}, &ev), 201)
		want(t, anna.do("PUT", "/api/band/page/gigs/"+itoa(ev.ID), map[string]any{"public": true}, nil), 204)
	}
	gig(10, "Bij Anna thuis, Dorpsstraat 3")
	if _, err := e.st.SaveCard(ctx, account(anna), store.MusicianCard{Name: "Anna Zang", On: true, Instruments: []string{"zang"}, Bands: []int64{ws}}); err != nil {
		t.Fatal(err)
	}
	var mine struct {
		URL      string `json:"public_url"`
		Settings struct{ Follow bool }
	}
	want(t, anna.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true}, &mine), 200)
	page := mine.URL
	if !strings.HasPrefix(page, "/muzikant/") || !mine.Settings.Follow {
		t.Fatalf("card page: %+v", mine)
	}

	// Off until the admin switches the use on (the same switch as for bands).
	code, body, _ := pubGet(t, e.ts.URL+page, map[string]string{"Accept-Language": "nl"})
	if code != 200 || strings.Contains(body, `id="volgForm"`) {
		t.Fatalf("form while the use is off: %d", code)
	}
	if c, _ := followPost(t, e.ts.URL, page+"/volgen", "fan@example.org", nil); c != 404 {
		t.Fatalf("follow while off = %d", c)
	}
	// The link preview and Waar speelt, without the planner's place.
	for _, w := range []string{`property="og:title" content="Anna Zang"`, `property="og:image" content="https://akkoord.example` + page + `/og.jpg?v=`, `name="twitter:card"`, `id="waarspeelt"`, "Waar speelt Anna Zang", "De Wolven"} {
		if !strings.Contains(body, w) {
			t.Fatalf("musician page lacks %q: %s", w, body)
		}
	}
	if strings.Contains(body, "Dorpsstraat") {
		t.Fatal("the planner's place on the musician page")
	}
	if code, img, h := pubGet(t, e.ts.URL+page+"/og.jpg", nil); code != 200 || h.Get("Content-Type") != "image/jpeg" || len(img) < 1000 {
		t.Fatalf("preview card: %d %s", code, h.Get("Content-Type"))
	}

	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "fans": true}, nil), 200)
	_, body, h := pubGet(t, e.ts.URL+page, map[string]string{"Accept-Language": "nl"})
	if !strings.Contains(body, `id="volgForm" method="post" action="`+page+`/volgen"`) || !strings.Contains(h.Get("Content-Security-Policy"), "form-action 'self'") || !strings.Contains(body, `id="volgJump"`) {
		t.Fatalf("follow form: %v %s", h, body)
	}

	// The form: the same answer for every address; one confirm mail.
	n := len(e.box.all())
	c, loc := followPost(t, e.ts.URL, page+"/volgen", "Fan@Example.org", url.Values{"lang": {"nl"}})
	if c != 303 || loc != page+"?volgen=verstuurd#volgen" {
		t.Fatalf("follow = %d %q", c, loc)
	}
	confirm := e.box.wait(t, n+1)[n].msg
	cl := cardFollowLinkRe.FindStringSubmatch(confirm.Body)
	if confirm.To != "Fan@Example.org" || !strings.Contains(confirm.Subject, "Anna Zang") || cl == nil || !strings.HasPrefix(cl[1], "/m/volgm/") {
		t.Fatalf("confirm mail: %+v", confirm)
	}
	if confirm.Page == nil || !strings.Contains(confirm.Page.Reason, "muzikantenpagina") {
		t.Fatalf("confirm reason: %+v", confirm.Page)
	}
	if c, _ := followPost(t, e.ts.URL, page+"/volgen", "fan@example.org", nil); c != 303 {
		t.Fatalf("repeat = %d", c)
	}
	time.Sleep(150 * time.Millisecond)
	if got := len(e.box.all()); got != n+1 {
		t.Fatalf("a repeat got a mail: %d", got-n)
	}
	count := func() (int, string) {
		t.Helper()
		var raw json.RawMessage
		want(t, anna.do("GET", "/api/me/releases", nil, &raw), 200)
		var d struct {
			Follow    bool `json:"mail_follow"`
			Followers int  `json:"mail_followers"`
		}
		json.Unmarshal(raw, &d)
		if !d.Follow {
			t.Fatalf("no mail_follow for the musician: %s", raw)
		}
		return d.Followers, string(raw)
	}
	if code, body := newClient(t, e.ts.URL).page(cl[1]); code != 200 || !strings.Contains(body, `data-state="ask"`) {
		t.Fatalf("confirm page = %d %s", code, body)
	}
	if n, _ := count(); n != 0 {
		t.Fatalf("followers before the button = %d", n)
	}
	if code, body := newClient(t, e.ts.URL).form(cl[1], nil, url.Values{"soort": {"ja"}}); code != 200 || !strings.Contains(body, `data-state="volgt"`) || !strings.Contains(body, `href="`+page+`"`) {
		t.Fatalf("confirm = %d %s", code, body)
	}
	if n, raw := count(); n != 1 || strings.Contains(strings.ToLower(raw), "fan@example.org") {
		t.Fatalf("the musician sees %d followers: %s", n, raw)
	}

	// News: only what became public after the confirmation.
	e.m.wait = 0
	n = len(e.box.all())
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if got := len(e.box.all()); got != n {
		t.Fatalf("a gig from before the confirmation was mailed: %+v", e.box.all()[n:])
	}
	gig(12, "Kelder van Piet, Achterweg 9")
	time.Sleep(1100 * time.Millisecond)
	e.m.round(ctx)
	news := e.box.wait(t, n+1)[n].msg
	if news.To != "Fan@Example.org" || !strings.Contains(news.Subject, "Anna Zang") || !strings.Contains(news.Body, "De Wolven") || !strings.Contains(news.Body, "20:30") ||
		strings.Contains(news.Body, "Achterweg") || !strings.Contains(news.Body, page+"#waarspeelt") {
		t.Fatalf("news mail: %+v", news)
	}
	stop := cardFollowLinkRe.FindAllStringSubmatch(news.Body, -1)
	last := stop[len(stop)-1][1]
	if !strings.HasPrefix(last, "/m/volgm-stop/") || news.Unsubscribe != "https://akkoord.example"+last {
		t.Fatalf("unsubscribe: %q %s", news.Unsubscribe, news.Body)
	}
	// One click from the mail program (RFC 8058): the address is gone.
	req, _ := http.NewRequest("POST", e.ts.URL+last, strings.NewReader("List-Unsubscribe=One-Click"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(string(b), `data-state="off"`) {
		t.Fatalf("one-click = %d %s", res.StatusCode, b)
	}
	var rows int
	e.st.DB.QueryRow(`SELECT count(*) FROM card_mail_follows`).Scan(&rows)
	if rows != 0 {
		t.Fatal("the address is still stored after unsubscribing")
	}
	// A band link's token never works on a musician's route, nor the reverse.
	if code, body := newClient(t, e.ts.URL).page(strings.Replace(last, "/m/volgm-stop/", "/m/volg-stop/", 1)); code != 200 || strings.Contains(body, `data-state="ask"`) {
		t.Fatalf("a musician's stop link on the band route: %d", code)
	}

	// The musician switches it off: no form, the route refuses.
	want(t, anna.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true, "follow": false}, &mine), 200)
	if mine.Settings.Follow {
		t.Fatal("follow still on")
	}
	if _, body, _ := pubGet(t, e.ts.URL+page, nil); strings.Contains(body, `id="volgForm"`) {
		t.Fatal("the form shows while the musician switched it off")
	}
	if c, _ := followPost(t, e.ts.URL, page+"/volgen", "nieuw@example.org", nil); c != 404 {
		t.Fatalf("follow while switched off = %d", c)
	}
	// A save without the switch keeps the musician's choice.
	want(t, anna.do("PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true}, &mine), 200)
	if mine.Settings.Follow {
		t.Fatal("a save without the switch turned it back on")
	}
}

// An unconfirmed musician follow goes after a day, as a band's.
func TestCardMailFollowSwept(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	if _, send, err := e.st.BeginCardFollow(ctx, account(anna), "fan@example.org", "nl"); err != nil || !send {
		t.Fatalf("begin = %v %v", send, err)
	}
	e.st.DB.Exec(`UPDATE card_mail_follows SET asked_at = asked_at - 90000`)
	e.st.SweepMail(ctx)
	var rows int
	e.st.DB.QueryRow(`SELECT count(*) FROM card_mail_follows`).Scan(&rows)
	if rows != 0 {
		t.Fatal("an unconfirmed musician follow outlived a day")
	}
}

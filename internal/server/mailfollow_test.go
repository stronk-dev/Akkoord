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

var followLinkRe = regexp.MustCompile(`https://akkoord\.example(/m/volg(?:-stop)?/[A-Za-z0-9_.-]+)`)

// visitor posts the public follow form as a browser without an account
// would, and returns the status and where it sends the browser next.
func followPost(t *testing.T, base, path, address string, extra url.Values) (int, string) {
	t.Helper()
	v := url.Values{"address": {address}}
	for k, x := range extra {
		v[k] = x
	}
	req, _ := http.NewRequest("POST", base+path, strings.NewReader(v.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("Accept-Language", "nl")
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode, res.Header.Get("Location")
}

// Volgen per e-mail (DESIGN §10.15): a visitor without an account follows
// a band from its public page; nothing goes before the confirm link is
// used; only news after the confirmation, one mail per batch, with RFC 8058
// headers; the one-click unsubscribe deletes the address; the band sees a
// count and never the address; without the use, the form is absent.
func TestMailFollow(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	if _, err := e.st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(anna)); err != nil {
		t.Fatal(err)
	}
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, anna.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "bio": true, "gigs": true}}, &page), 200)
	slug := page.Public.Slug
	gig := func(days int, place string) {
		t.Helper()
		var ev struct{ ID int64 }
		day := time.Now().AddDate(0, 0, days).Format(time.DateOnly)
		want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": place}, &ev), 201)
		want(t, anna.do("PUT", "/api/band/page/gigs/"+itoa(ev.ID), map[string]any{"public": true}, nil), 204)
	}
	gig(10, "De Oude Gig")

	// Off until the admin switches the use on: no form, the route is a 404.
	if _, body, _ := pubGet(t, e.ts.URL+"/p/"+slug, nil); strings.Contains(body, `id="volgForm"`) {
		t.Fatal("the follow form shows while the use is off")
	}
	if code, _ := followPost(t, e.ts.URL, "/p/"+slug+"/volgen", "fan@example.org", nil); code != 404 {
		t.Fatalf("follow while off = %d", code)
	}
	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "fans": true}, nil), 200)
	_, body, h := pubGet(t, e.ts.URL+"/p/"+slug, map[string]string{"Accept-Language": "nl"})
	if !strings.Contains(body, `id="volgForm"`) || !strings.Contains(body, `action="/p/`+slug+`/volgen"`) || !strings.Contains(h.Get("Content-Security-Policy"), "form-action 'self'") {
		t.Fatalf("follow form: %v %s", h, body)
	}

	// The form: the same answer for a new address, a repeat and a bot.
	n := len(e.box.all())
	code, loc := followPost(t, e.ts.URL, "/p/"+slug+"/volgen", "Fan@Example.org", nil)
	if code != 303 || loc != "/p/"+slug+"?volgen=verstuurd#volgen" {
		t.Fatalf("follow = %d %q", code, loc)
	}
	ms := e.box.wait(t, n+1)
	confirm := ms[n].msg
	if ms[n].msg.To != "Fan@Example.org" || !strings.Contains(confirm.Subject, "De Wolven") || confirm.Unsubscribe != "" {
		t.Fatalf("confirm mail: %+v", confirm)
	}
	cl := followLinkRe.FindStringSubmatch(confirm.Body)
	if cl == nil || !strings.HasPrefix(cl[1], "/m/volg/") {
		t.Fatalf("confirm link: %s", confirm.Body)
	}
	if code, loc := followPost(t, e.ts.URL, "/p/"+slug+"/volgen", "fan@example.org", nil); code != 303 || !strings.Contains(loc, "verstuurd") {
		t.Fatalf("repeat = %d %q", code, loc)
	}
	if code, loc := followPost(t, e.ts.URL, "/p/"+slug+"/volgen", "bot@example.org", url.Values{"website": {"x"}}); code != 303 || !strings.Contains(loc, "verstuurd") {
		t.Fatalf("honeypot = %d %q", code, loc)
	}
	if _, loc := followPost(t, e.ts.URL, "/p/"+slug+"/volgen", "geen adres", nil); !strings.Contains(loc, "ongeldig") {
		t.Fatalf("invalid address = %q", loc)
	}
	time.Sleep(200 * time.Millisecond)
	if got := len(e.box.all()); got != n+1 {
		t.Fatalf("a repeat or a bot got a mail: %d mails", got-n)
	}

	count := func() (int, string) {
		t.Helper()
		var raw json.RawMessage
		want(t, anna.do("GET", "/api/band/page", nil, &raw), 200)
		var d struct {
			Follow    bool `json:"mail_follow"`
			Followers int  `json:"mail_followers"`
		}
		json.Unmarshal(raw, &d)
		if !d.Follow {
			t.Fatalf("band page: no mail_follow: %s", raw)
		}
		return d.Followers, string(raw)
	}
	// Opening the link confirms nothing (mail scanners GET); the button does.
	if code, body := newClient(t, e.ts.URL).page(cl[1]); code != 200 || !strings.Contains(body, `data-state="ask"`) {
		t.Fatalf("confirm page = %d %s", code, body)
	}
	if c, _ := count(); c != 0 {
		t.Fatalf("followers before the button = %d", c)
	}
	if code, body := newClient(t, e.ts.URL).form(cl[1], nil, url.Values{"soort": {"ja"}}); code != 200 || !strings.Contains(body, `data-state="volgt"`) {
		t.Fatalf("confirm = %d %s", code, body)
	}
	if code, _ := newClient(t, e.ts.URL).form(cl[1], nil, url.Values{"soort": {"ja"}}); code != 404 {
		t.Fatalf("a used link = %d", code)
	}
	c, raw := count()
	if c != 1 || strings.Contains(strings.ToLower(raw), "fan@example.org") {
		t.Fatalf("the band sees %d followers: %s", c, raw)
	}

	// News: only what became public after the confirmation, in one mail.
	e.m.wait = 0
	n = len(e.box.all())
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if got := len(e.box.all()); got != n {
		t.Fatalf("a gig from before the confirmation was mailed: %+v", e.box.all()[n:])
	}
	gig(12, "Het Nieuwe Podium")
	time.Sleep(1100 * time.Millisecond) // the item's first sighting is a second in the past
	e.m.round(ctx)
	ms = e.box.wait(t, n+1)
	news := ms[n].msg
	if news.To != "Fan@Example.org" || !strings.Contains(news.Subject, "De Wolven") || !strings.Contains(news.Body, "Het Nieuwe Podium") ||
		strings.Contains(news.Body, "De Oude Gig") || !strings.Contains(news.Body, "/p/"+slug+"#gigs") {
		t.Fatalf("news mail: %+v", news)
	}
	stop := followLinkRe.FindAllStringSubmatch(news.Body, -1)
	if len(stop) == 0 || !strings.HasPrefix(stop[len(stop)-1][1], "/m/volg-stop/") || news.Unsubscribe != "https://akkoord.example"+stop[len(stop)-1][1] {
		t.Fatalf("unsubscribe link: %q %s", news.Unsubscribe, news.Body)
	}
	if news.Page == nil || news.Page.Security || len(news.Page.Links) != 1 {
		t.Fatalf("news page: %+v", news.Page)
	}
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if got := len(e.box.all()); got != n+1 {
		t.Fatal("the same news went twice")
	}

	// One click from the mail program (RFC 8058): the address is gone.
	req, _ := http.NewRequest("POST", e.ts.URL+stop[len(stop)-1][1], strings.NewReader("List-Unsubscribe=One-Click"))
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
	e.st.DB.QueryRow(`SELECT count(*) FROM mail_follows WHERE lower(address) = 'fan@example.org'`).Scan(&rows)
	if rows != 0 {
		t.Fatal("the address is still stored after unsubscribing")
	}
	if c, _ := count(); c != 0 {
		t.Fatalf("followers after unsubscribing = %d", c)
	}
	if code, body := newClient(t, e.ts.URL).page(stop[len(stop)-1][1]); code != 200 || !strings.Contains(body, `data-state="off"`) {
		t.Fatalf("the stop link again = %d", code)
	}
	gig(14, "Nog Een Zaal")
	time.Sleep(1100 * time.Millisecond)
	n = len(e.box.all())
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if got := len(e.box.all()); got != n {
		t.Fatal("mail after unsubscribing")
	}

	// Mail switched off for the server: the form goes.
	if err := e.st.SetMail(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	if _, body, _ := pubGet(t, e.ts.URL+"/p/"+slug, nil); strings.Contains(body, `id="volgForm"`) {
		t.Fatal("the follow form shows while mail is off")
	}
}

// An unconfirmed follow is gone after a day; the band never counted it.
func TestMailFollowUnconfirmedSwept(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	if _, send, err := e.st.BeginMailFollow(ctx, ws, "fan@example.org", "nl"); err != nil || !send {
		t.Fatalf("begin = %v %v", send, err)
	}
	if n := e.st.MailFollowCount(ctx, ws); n != 0 {
		t.Fatalf("count before confirm = %d", n)
	}
	e.st.DB.Exec(`UPDATE mail_follows SET asked_at = asked_at - 90000`)
	e.st.SweepMail(ctx)
	var rows int
	e.st.DB.QueryRow(`SELECT count(*) FROM mail_follows`).Scan(&rows)
	if rows != 0 {
		t.Fatal("an unconfirmed follow outlived a day")
	}
}

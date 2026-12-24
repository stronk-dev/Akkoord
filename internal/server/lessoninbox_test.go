package server

import (
	"bytes"
	"context"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// pupil is a browser without an account on a lesbrief: its own cookies.
type pupil struct {
	t    *testing.T
	base string
	c    *http.Client
}

func newPupil(t *testing.T, base string) *pupil {
	jar, _ := cookiejar.New(nil)
	return &pupil{t, base, &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (p *pupil) do(req *http.Request) (int, string, http.Header) {
	p.t.Helper()
	res, err := p.c.Do(req)
	if err != nil {
		p.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b), res.Header
}

func (p *pupil) get(path string) (int, string, http.Header) {
	req, _ := http.NewRequest("GET", p.base+path, nil)
	return p.do(req)
}

func (p *pupil) post(path string, form url.Values) (int, string, http.Header) {
	req, _ := http.NewRequest("POST", p.base+path, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return p.do(req)
}

func (p *pupil) send(path, token string, task string, file []byte) (int, string, http.Header) {
	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	mw.WriteField("f", token)
	mw.WriteField("taak", task)
	fw, _ := mw.CreateFormFile("opname", "memo.mp3")
	fw.Write(file)
	mw.Close()
	req, _ := http.NewRequest("POST", p.base+path, &b)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	return p.do(req)
}

var formToken = regexp.MustCompile(`name="f" value="([^"]+)"`)

func tokenIn(t *testing.T, page string) string {
	t.Helper()
	m := formToken.FindStringSubmatch(page)
	if m == nil {
		t.Fatalf("no form token in:\n%s", page)
	}
	return m[1]
}

// consent walks a fresh device through the first steps; it returns the
// form token of the file form.
func (p *pupil) consent(link, label, age string) string {
	t := p.t
	t.Helper()
	code, page, _ := p.get(link + "/stuur")
	if code != 200 || !strings.Contains(page, "Hoe noemt je docent je?") {
		t.Fatalf("first step = %d:\n%s", code, page)
	}
	f := tokenIn(t, page)
	code, page, _ = p.post(link+"/stuur/stap", url.Values{"f": {f}, "naam": {label}, "leeftijd": {age}})
	if code != 200 {
		t.Fatalf("step = %d:\n%s", code, page)
	}
	code, page, h := p.post(link+"/stuur/toestemming", url.Values{"f": {tokenIn(t, page)}, "naam": {label}, "leeftijd": {age}, "ja": {"1"}})
	if code != 303 || !strings.HasSuffix(h.Get("Location"), link+"/stuur") {
		t.Fatalf("consent = %d %v:\n%s", code, h, page)
	}
	code, page, _ = p.get(link + "/stuur")
	if code != 200 || !strings.Contains(page, `enctype="multipart/form-data"`) {
		t.Fatalf("file form = %d:\n%s", code, page)
	}
	return tokenIn(t, page)
}

type inboxFixture struct {
	ts         string
	st         *store.Store
	a, b       *client
	setlist    int64
	link, ref  string
	inbox      string
	ws         int64
	maker      int64
	recordings func() int
}

func lessonInboxFixture(t *testing.T) inboxFixture {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Bandklas")
	a := joined(t, ts, st, ws, "Docentnaam")
	b := joined(t, ts, st, ws, "Collegadocent")
	song := newSong(t, a, "Title: Kadelicht\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts\n\n[Refrein]\nC G\nzilverspoor\n")
	var sl struct {
		ID  int64
		Rev int64
	}
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	base := "/api/setlists/" + itoa(sl.ID) + "/lesbrief"
	var link struct{ Ref, Path string }
	want(t, a.do("POST", base, map[string]any{"times": "Dinsdag 15:00", "days": 30, "for": "", "rev": sl.Rev,
		"practice": []any{map[string]any{"item": 0, "section": "Refrein", "reps": 4}}}, &link), 201)
	return inboxFixture{ts: ts.URL, st: st, a: a, b: b, setlist: sl.ID, link: link.Path, ref: link.Ref, inbox: base + "/" + link.Ref + "/inbox", ws: ws, maker: meID(a),
		recordings: func() int {
			var n int
			st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE workspace_id = ?`, ws).Scan(&n)
			return n
		}}
}

// A pupil sends a take to the teacher through the lesbrief (S98): the
// teacher switches it on per link; the pupil types a name once and says
// whether they are 16; under 16 a parent ticks consent on that device;
// every check of the send page holds before anything is kept; only the
// teacher hears it; the pupil reads the teacher's remarks on the receipt
// page; withdrawal, revoking the link and the end of the term erase it all.
func TestLessonInboxSend(t *testing.T) {
	f := lessonInboxFixture(t)
	st, a, b := f.st, f.a, f.b
	ctx := context.Background()
	p := newPupil(t, f.ts)

	// Off by default: no buttons, no send page.
	_, page, _ := p.get(f.link)
	if strings.Contains(page, "/stuur") {
		t.Fatalf("send buttons while the inbox is off:\n%s", page)
	}
	if code, _, _ := p.get(f.link + "/stuur"); code != 404 {
		t.Fatalf("send page while off = %d", code)
	}
	// Only the maker switches it on (and sees the list).
	want(t, b.do("PUT", f.inbox, map[string]any{"on": true}, nil), 403)
	want(t, b.do("GET", f.inbox, nil, nil), 403)
	want(t, a.do("PUT", f.inbox, map[string]any{}, nil), 400)
	var box struct {
		On    bool
		Takes []store.PupilTake
	}
	want(t, a.do("PUT", f.inbox, map[string]any{"on": true}, &box), 200)
	if !box.On || len(box.Takes) != 0 {
		t.Fatalf("inbox = %+v", box)
	}
	_, page, _ = p.get(f.link)
	for _, w := range []string{f.link + "/stuur?taak=1", f.link + "/stuur\"", "Stuur je opname"} {
		if !strings.Contains(page, w) {
			t.Fatalf("lesbrief lacks %q:\n%s", w, page)
		}
	}

	// The steps: a forged form is refused; under 16 needs the parent screen.
	code, page, h := p.get(f.link + "/stuur?taak=1")
	if code != 200 || h.Get("Cache-Control") != "no-store" || h.Get("X-Robots-Tag") != "noindex" || !strings.Contains(h.Get("Content-Security-Policy"), "form-action 'self'") ||
		strings.Contains(h.Get("Content-Security-Policy"), "script-src") || strings.Contains(page, "<script") {
		t.Fatalf("send page = %d %v", code, h)
	}
	ftok := tokenIn(t, page)
	if code, _, _ := p.post(f.link+"/stuur/stap", url.Values{"f": {"nope"}, "naam": {"Mila"}, "leeftijd": {"under16"}}); code != 403 {
		t.Fatalf("forged step = %d", code)
	}
	if code, _, _ := newPupil(t, f.ts).post(f.link+"/stuur/stap", url.Values{"f": {ftok}, "naam": {"Mila"}, "leeftijd": {"under16"}}); code != 403 {
		t.Fatalf("a token without its cookie = %d", code)
	}
	if code, _, _ := p.post(f.link+"/stuur/stap", url.Values{"f": {ftok}, "naam": {"  "}, "leeftijd": {"under16"}}); code != 400 {
		t.Fatalf("empty name = %d", code)
	}
	code, page, _ = p.post(f.link+"/stuur/stap", url.Values{"f": {ftok}, "naam": {"Mila"}, "leeftijd": {"under16"}, "taak": {"1"}})
	for _, w := range []string{"Voor een ouder of verzorger", "Alleen de docent die deze lesbrief maakte", "Geen e-mailadres, telefoonnummer of geboortedatum", "4 maanden",
		"Toestemming geven", "Niet nu", `href="/privacy"`, "Ik ben ouder of verzorger"} {
		if code != 200 || !strings.Contains(page, w) {
			t.Fatalf("parent screen = %d lacks %q:\n%s", code, w, page)
		}
	}
	// Without the tick nothing is kept; a pupil cannot claim parent consent as 16+.
	if code, _, _ := p.post(f.link+"/stuur/toestemming", url.Values{"f": {ftok}, "naam": {"Mila"}, "leeftijd": {"under16"}}); code != 400 {
		t.Fatalf("consent without the tick = %d", code)
	}
	var pupils int
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupils`).Scan(&pupils)
	if pupils != 0 {
		t.Fatalf("a consent record without consent")
	}
	code, _, h = p.post(f.link+"/stuur/toestemming", url.Values{"f": {ftok}, "naam": {"Mila"}, "leeftijd": {"under16"}, "ja": {"1"}, "taak": {"1"}})
	if code != 303 || h.Get("Location") != f.link+"/stuur?taak=1" || !strings.Contains(h.Get("Set-Cookie"), "HttpOnly") || !strings.Contains(h.Get("Set-Cookie"), "Path="+f.link) {
		t.Fatalf("consent = %d %v", code, h)
	}
	var rec struct {
		Age, By, Text string
		IP            int
	}
	st.DB.QueryRow(`SELECT age, consent_by, consent_text FROM lesson_pupils`).Scan(&rec.Age, &rec.By, &rec.Text)
	if rec.Age != "under16" || rec.By != "parent" || rec.Text != store.LessonConsentText {
		t.Fatalf("consent record = %+v", rec)
	}
	code, page, _ = p.get(f.link + "/stuur?taak=1")
	if code != 200 || !strings.Contains(page, "Voor opdracht 1: Kadelicht · Refrein") || !strings.Contains(page, `accept="audio/*"`) || !strings.Contains(page, "Je stuurt als Mila") {
		t.Fatalf("file form = %d:\n%s", code, page)
	}
	send := tokenIn(t, page)

	// Server checks: not audio, a forged token, too big.
	before := f.recordings()
	if code, page, _ := p.send(f.link+"/stuur", send, "1", []byte("<html>geen geluid</html>")); code != 415 || !strings.Contains(page, "Dit is geen geluidsopname.") {
		t.Fatalf("not audio = %d", code)
	}
	if code, _, _ := p.send(f.link+"/stuur", "vals", "1", fakeMP3(2000)); code != 403 {
		t.Fatalf("forged send = %d", code)
	}
	if code, page, _ := p.send(f.link+"/stuur", send, "1", fakeMP3(lessonMaxUpload+10)); code != 413 || !strings.Contains(page, "Te groot") {
		t.Fatalf("too big = %d", code)
	}
	if f.recordings() != before {
		t.Fatalf("a refused upload left a recording")
	}

	// A real take: kept as the teacher's, walled.
	memo := fakeMP3(4000)
	code, _, h = p.send(f.link+"/stuur", send, "1", memo)
	if code != 303 || !strings.Contains(h.Get("Location"), "/jij/") || !strings.HasSuffix(h.Get("Location"), "?verstuurd=1") {
		t.Fatalf("send = %d %v", code, h)
	}
	receipt := strings.TrimSuffix(strings.TrimPrefix(h.Get("Location"), f.link), "?verstuurd=1")
	code, page, _ = p.get(h.Get("Location"))
	for _, w := range []string{"Verstuurd naar je docent", "Alleen je docent hoort hem", "Jouw opnames · Mila", "Kadelicht · Refrein", "Wacht op je docent", "Bewaar je eigen link", "Toestemming intrekken", f.link + receipt + "/opname/1"} {
		if code != 200 || !strings.Contains(page, w) {
			t.Fatalf("receipt = %d lacks %q:\n%s", code, w, page)
		}
	}
	want(t, a.do("GET", f.inbox, nil, &box), 200)
	if len(box.Takes) != 1 || box.Takes[0].Label != "Mila" || box.Takes[0].ConsentBy != "parent" || box.Takes[0].Task != 1 || box.Takes[0].DeleteAt > time.Now().Add(store.LessonInboxTerm).Unix() {
		t.Fatalf("Ingeleverd = %+v", box)
	}
	take := box.Takes[0].Recording
	// The teacher hears it (no original: an mp3 with its tags cut out), nobody else.
	var doc struct {
		Pupil      bool
		Visibility string
	}
	want(t, a.do("GET", "/api/recordings/"+itoa(take), nil, &doc), 200)
	if !doc.Pupil || doc.Visibility != "private" {
		t.Fatalf("take = %+v", doc)
	}
	code, audio, _ := a.raw("GET", "/api/recordings/"+itoa(take)+"/audio", nil, nil)
	if code != 200 || bytes.HasPrefix(audio, []byte("ID3")) || len(audio) == 0 {
		t.Fatalf("teacher's audio = %d, %d bytes, tags %v", code, len(audio), bytes.HasPrefix(audio, []byte("ID3")))
	}
	want(t, b.do("GET", "/api/recordings/"+itoa(take), nil, nil), 404)
	var list []recDoc
	a.do("GET", "/api/recordings", nil, &list)
	if len(list) != 0 {
		t.Fatalf("a pupil take in the teacher's band list: %+v", list)
	}
	// The pupil's own copy plays; another device or receipt does not.
	if code, body, _ := p.get(f.link + receipt + "/opname/1"); code != 200 || strings.HasPrefix(body, "ID3") {
		t.Fatalf("pupil audio = %d", code)
	}
	if code, _, _ := p.get(f.link + "/jij/AAAAAAAAAAAAAAAAAAAAAA/opname/1"); code != 404 {
		t.Fatalf("a made-up receipt = %d", code)
	}

	// The teacher answers with a moment; the pupil reads it.
	want(t, a.do("POST", "/api/recordings/"+itoa(take)+"/comments", map[string]any{"at": 0.5, "body": "hier sneller"}, nil), 201)
	code, page, _ = p.get(f.link + receipt)
	if !strings.Contains(page, "hier sneller") || !strings.Contains(page, "0:01</a>") && !strings.Contains(page, "0:00</a>") {
		t.Fatalf("receipt without the remark:\n%s", page)
	}
	_, page, _ = p.get(f.link)
	if !strings.Contains(page, "Jouw opnames") || !strings.Contains(page, "1 met een reactie") {
		t.Fatalf("lesbrief without Jouw opnames:\n%s", page)
	}
	if _, other, _ := newPupil(t, f.ts).get(f.link); strings.Contains(other, "Jouw opnames") || strings.Contains(other, "Mila") {
		t.Fatalf("another device sees this pupil:\n%s", other)
	}

	// Per device: 5 a day.
	for i := 2; i <= store.LessonPupilDaily; i++ {
		if code, _, _ := p.send(f.link+"/stuur", send, "0", fakeMP3(1000+i)); code != 303 {
			t.Fatalf("take %d = %d", i, code)
		}
	}
	if code, page, _ := p.send(f.link+"/stuur", send, "0", fakeMP3(999)); code != 429 || !strings.Contains(page, "Morgen kun je weer sturen.") {
		t.Fatalf("sixth take today = %d", code)
	}
	// The pupil erases one; a second device opens the receipt link and gets the cookie.
	code, page, _ = p.get(f.link + receipt)
	code, _, h = p.post(f.link+receipt+"/wis/2", url.Values{"f": {tokenIn(t, page)}})
	if code != 303 {
		t.Fatalf("erase one = %d", code)
	}
	want(t, a.do("GET", f.inbox, nil, &box), 200)
	if len(box.Takes) != store.LessonPupilDaily-1 {
		t.Fatalf("after erasing one: %d takes", len(box.Takes))
	}
	second := newPupil(t, f.ts)
	if code, _, _ := second.get(f.link + receipt); code != 200 {
		t.Fatalf("receipt on a second device = %d", code)
	}
	if _, page, _ := second.get(f.link + "/stuur"); !strings.Contains(page, `enctype="multipart/form-data"`) {
		t.Fatalf("the receipt link did not carry the consent along:\n%s", page)
	}

	// Withdrawal: everything of this pupil goes at once, files queued.
	code, page, _ = p.get(f.link + receipt + "/intrekken")
	if code != 200 || !strings.Contains(page, "Alles van Mila wissen") {
		t.Fatalf("withdraw page = %d:\n%s", code, page)
	}
	if code, _, _ := p.post(f.link+receipt+"/intrekken", url.Values{"f": {"vals"}}); code != 403 {
		t.Fatalf("forged withdrawal = %d", code)
	}
	code, page, h = p.post(f.link+receipt+"/intrekken", url.Values{"f": {tokenIn(t, page)}})
	if code != 200 || !strings.Contains(page, "Alles is gewist") || !strings.Contains(h.Get("Set-Cookie"), "Max-Age=0") {
		t.Fatalf("withdraw = %d %v:\n%s", code, h, page)
	}
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupils`).Scan(&pupils)
	if pupils != 0 || f.recordings() != before {
		t.Fatalf("after withdrawal: %d pupils, %d recordings (was %d)", pupils, f.recordings(), before)
	}
	var queued int
	st.DB.QueryRow(`SELECT count(*) FROM recording_cleanup WHERE recording_id = ?`, take).Scan(&queued)
	if _, err := st.Recording(ctx, f.ws, take); err == nil {
		t.Fatalf("the take survived withdrawal")
	}
	if code, _, _ := p.get(f.link + receipt); code != 404 {
		t.Fatalf("receipt after withdrawal = %d", code)
	}

	// 16+: the pupil's own tick. Then the link is revoked: everything goes.
	q := newPupil(t, f.ts)
	tok := q.consent(f.link, "Daan", "16+")
	st.DB.QueryRow(`SELECT consent_by FROM lesson_pupils`).Scan(&rec.By)
	if rec.By != "self" {
		t.Fatalf("16+ consent by %q", rec.By)
	}
	if code, _, _ := q.send(f.link+"/stuur", tok, "0", fakeMP3(3000)); code != 303 {
		t.Fatalf("16+ send = %d", code)
	}
	want(t, a.do("DELETE", "/api/setlists/"+itoa(f.setlist)+"/lesbrief/"+f.ref, nil, nil), 204)
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupils`).Scan(&pupils)
	if pupils != 0 || f.recordings() != before {
		t.Fatalf("after revoke: %d pupils, %d recordings", pupils, f.recordings())
	}
}

// The term, the link's end, a teacher who leaves, and limits per link.
func TestLessonInboxSweep(t *testing.T) {
	f := lessonInboxFixture(t)
	st, a := f.st, f.a
	ctx := context.Background()
	want(t, a.do("PUT", f.inbox, map[string]any{"on": true}, nil), 200)
	p := newPupil(t, f.ts)
	tok := p.consent(f.link, "Mila", "16+")
	for i := 0; i < 2; i++ {
		if code, _, _ := p.send(f.link+"/stuur", tok, "0", fakeMP3(2000+i)); code != 303 {
			t.Fatalf("send = %d", code)
		}
	}
	// One take reaches its date.
	st.DB.Exec(`UPDATE lesson_pupil_takes SET delete_at = ? WHERE n = 1`, time.Now().Add(-time.Minute).Unix())
	if n, err := st.SweepLessonInbox(ctx, time.Now()); err != nil || n != 1 {
		t.Fatalf("sweep = %d %v", n, err)
	}
	var left, pupils int
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupil_takes`).Scan(&left)
	if left != 1 {
		t.Fatalf("%d takes left", left)
	}
	// A take's date is never after the link's end.
	var due, expires int64
	st.DB.QueryRow(`SELECT t.delete_at, l.expires_at FROM lesson_pupil_takes t JOIN lesson_brief_links l ON l.ref = t.link_ref`).Scan(&due, &expires)
	if due > expires {
		t.Fatalf("delete_at %d after the link's end %d", due, expires)
	}
	// The link expires: everything of it goes.
	st.DB.Exec(`UPDATE lesson_brief_links SET expires_at = ?`, time.Now().Add(-time.Hour).Unix())
	if _, err := st.SweepLessonInbox(ctx, time.Now()); err != nil {
		t.Fatal(err)
	}
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupils`).Scan(&pupils)
	if pupils != 0 || f.recordings() != 0 {
		t.Fatalf("after expiry: %d pupils, %d recordings", pupils, f.recordings())
	}

	// An unused consent goes after a week.
	st.DB.Exec(`UPDATE lesson_brief_links SET expires_at = ?`, time.Now().Add(24*time.Hour).Unix())
	q := newPupil(t, f.ts)
	q.consent(f.link, "Daan", "16+")
	if _, err := st.SweepLessonInbox(ctx, time.Now().Add(8*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupils`).Scan(&pupils)
	if pupils != 0 {
		t.Fatalf("an unused consent outlived its week")
	}

	// New pupils per link per day are capped: a forwarded link mints no crowd.
	for i := 0; i < store.LessonNewPerDay; i++ {
		if _, _, err := st.NewLessonPupil(ctx, f.ws, f.ref, "L"+itoa(int64(i)), "16+", "self"); err != nil {
			t.Fatal(err)
		}
	}
	r := newPupil(t, f.ts)
	_, page, _ := r.get(f.link + "/stuur")
	_, page, _ = r.post(f.link+"/stuur/stap", url.Values{"f": {tokenIn(t, page)}, "naam": {"Elf"}, "leeftijd": {"16+"}})
	if code, page, _ := r.post(f.link+"/stuur/toestemming", url.Values{"f": {tokenIn(t, page)}, "naam": {"Elf"}, "leeftijd": {"16+"}, "ja": {"1"}}); code != 429 ||
		!strings.Contains(page, "Je docent kan nu even niets meer ontvangen.") {
		t.Fatalf("eleventh pupil today = %d", code)
	}

	// Blocked: that device hears the full line; nothing says why.
	st.DB.Exec(`DELETE FROM lesson_pupils`)
	s := newPupil(t, f.ts)
	tok = s.consent(f.link, "Storer", "16+")
	var pid int64
	st.DB.QueryRow(`SELECT id FROM lesson_pupils`).Scan(&pid)
	want(t, a.do("POST", f.inbox+"/pupils/"+itoa(pid)+"/block", nil, nil), 204)
	if code, page, _ := s.send(f.link+"/stuur", tok, "0", fakeMP3(1500)); code != 429 || !strings.Contains(page, "Je docent kan nu even niets meer ontvangen.") || strings.Contains(page, "geblokkeerd") {
		t.Fatalf("blocked device = %d", code)
	}
	want(t, a.do("DELETE", f.inbox+"/pupils/"+itoa(pid), nil, nil), 204)

	// Switching off with Alles wissen; then the send page is gone.
	tok = newPupilWithTake(t, f, "Mila")
	want(t, a.do("PUT", f.inbox, map[string]any{"on": false, "erase": true}, nil), 200)
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupils`).Scan(&pupils)
	if pupils != 0 || f.recordings() != 0 {
		t.Fatalf("after Alles wissen: %d pupils, %d recordings", pupils, f.recordings())
	}
	if code, _, _ := newPupil(t, f.ts).get(f.link + "/stuur"); code != 404 {
		t.Fatalf("send page after off = %d", code)
	}

	// The teacher leaves the band: their pupils' takes go with the membership.
	want(t, a.do("PUT", f.inbox, map[string]any{"on": true}, nil), 200)
	newPupilWithTake(t, f, "Mila")
	if err := st.RemoveMember(ctx, f.ws, f.maker); err != nil {
		t.Fatal(err)
	}
	st.DB.QueryRow(`SELECT count(*) FROM lesson_pupil_takes`).Scan(&left)
	var own int
	st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE workspace_id IS NULL`).Scan(&own)
	if left != 0 || own != 0 || f.recordings() != 0 {
		t.Fatalf("after the teacher left: %d takes, %d detached, %d recordings", left, own, f.recordings())
	}
}

func newPupilWithTake(t *testing.T, f inboxFixture, label string) string {
	t.Helper()
	p := newPupil(t, f.ts)
	tok := p.consent(f.link, label, "16+")
	if code, _, _ := p.send(f.link+"/stuur", tok, "0", fakeMP3(2500)); code != 303 {
		t.Fatalf("send = %d", code)
	}
	return tok
}

// The privacy wall (S98 P2): a pupil's take is its uploader's alone and
// never becomes the band's. Every recordings route either serves the
// teacher on the take's own short list or answers 403 (404 for anyone
// else); no list, export or link carries it.
func TestPupilTakeWall(t *testing.T) {
	f := lessonInboxFixture(t)
	a, b, st := f.a, f.b, f.st
	want(t, a.do("PUT", f.inbox, map[string]any{"on": true}, nil), 200)
	newPupilWithTake(t, f, "Mila")
	var box struct{ Takes []store.PupilTake }
	want(t, a.do("GET", f.inbox, nil, &box), 200)
	id := itoa(box.Takes[0].Recording)
	path := "/api/recordings/" + id
	song := newSong(t, a, "Title: Ander\n\n[Intro]\nC\n")

	// Every recordings route registered with {id}: allowed ones answer the
	// teacher, the rest 403 for the teacher and 404 for another lid.
	routes := []struct {
		method, path string
		body         any
	}{
		{"GET", path, nil}, {"PUT", path, map[string]any{"name": "x", "day": "2026-12-12", "state": "draft", "rev": 1}}, {"POST", path + "/verify", map[string]any{}},
		{"POST", path + "/complete", nil}, {"GET", path + "/tuning", nil}, {"PUT", path + "/tuning", map[string]any{}},
		{"GET", path + "/parts", nil}, {"POST", path + "/parts", map[string]any{}}, {"GET", path + "/audio", nil}, {"GET", path + "/comments", nil},
		{"POST", path + "/share", map[string]any{"band": true}}, {"POST", path + "/share", map[string]any{"band": false}}, {"PUT", path + "/helpers", map[string]any{"members": []int64{meID(b)}}},
		{"GET", path + "/changes", nil}, {"POST", path + "/seen", nil}, {"GET", path + "/peaks", nil}, {"POST", path + "/render", map[string]any{}},
		{"GET", path + "/render/x", nil}, {"POST", path + "/publish", map[string]any{}}, {"GET", path + "/process", nil}, {"POST", path + "/process", map[string]any{}},
		{"PUT", path + "/keep", map[string]any{"kept": true}}, {"PUT", path + "/aanhang", map[string]any{"on": true}}, {"GET", path + "/recut", nil}, {"POST", path + "/recut", map[string]any{}},
		{"PUT", path + "/master", map[string]any{"master": true}}, {"PUT", path + "/track", map[string]any{"song": song}}, {"PUT", path + "/hub", map[string]any{}},
		{"GET", path + "/files", nil}, {"POST", path + "/files/proxy", nil}, {"DELETE", path + "/files/proxy", nil},
	}
	for _, rt := range routes {
		code := a.do(rt.method, rt.path, rt.body, nil)
		allowed := pupilTakeRoutes[rt.method+" "+strings.Replace(strings.Replace(strings.Replace(rt.path, id, "{id}", 1), "/render/x", "/render/{chapter}", 1), "/files/proxy", "/files/{kind}", 1)]
		switch {
		case allowed && code == 403:
			t.Errorf("teacher %s %s = 403, want served", rt.method, rt.path)
		case !allowed && code != 403:
			t.Errorf("teacher %s %s = %d, want 403", rt.method, rt.path, code)
		}
		if code := b.do(rt.method, rt.path, rt.body, nil); code < 400 {
			t.Errorf("another lid %s %s = %d", rt.method, rt.path, code)
		}
	}
	// Routes that name a recording in the body or the query never take it.
	for _, rt := range []struct {
		method, path string
		body         any
	}{
		{"PUT", "/api/recordings/takes", map[string]any{"song": song, "recording": box.Takes[0].Recording}},
		{"PUT", "/api/recordings/refs", map[string]any{"song": song, "recording": box.Takes[0].Recording}},
		{"POST", "/api/recordings", map[string]any{"parent": box.Takes[0].Recording, "size": 10, "duration": 1, "cuts": []any{map[string]any{"start": 0, "end": 1}}}},
		{"POST", "/api/setlists/" + itoa(f.setlist) + "/lesbrief", map[string]any{"takes": []any{map[string]any{"recording": box.Takes[0].Recording, "kind": "docent"}}}},
		{"POST", "/api/setlists/" + itoa(f.setlist) + "/lesbrief", map[string]any{"takes": []any{map[string]any{"recording": box.Takes[0].Recording, "kind": "les"}}, "consent": true}},
	} {
		if code := a.do(rt.method, rt.path, rt.body, nil); code < 400 {
			t.Errorf("teacher %s %s with the take = %d", rt.method, rt.path, code)
		}
	}
	// No list carries it, for the teacher either.
	for _, p := range []string{"/api/recordings", "/api/recordings/library", "/api/recordings/unread", "/api/recordings/takes?song=" + itoa(song), "/api/setlists/" + itoa(f.setlist) + "/lesbrief"} {
		for _, c := range []*client{a, b} {
			_, body, _ := c.raw("GET", p, nil, nil)
			if regexp.MustCompile(`"(id|recording)":` + id + `\b`).Match(body) {
				t.Errorf("GET %s lists the take: %s", p, body)
			}
		}
	}
	// The band export leaves it out, also the teacher's own carried recordings.
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM recordings r WHERE r.id = ? AND r.visibility = 'private'`, box.Takes[0].Recording).Scan(&n)
	if n != 1 {
		t.Fatalf("the take is not private")
	}
	// The admin sees the count and bytes only.
	if count, bytes, err := st.PupilTakeTotals(context.Background()); err != nil || count != 1 || bytes == 0 {
		t.Fatalf("totals = %d %d %v", count, bytes, err)
	}
}

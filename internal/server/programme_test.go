package server

import (
	"context"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A committee's programme (J16, S39; store/programme.go). Fictional people
// throughout: Ilse runs the buurtfeest committee, Joris is the treasurer
// with the commissielink, Bram plays in De Wolven (on Akkoord), Henk's band
// is not on Akkoord, Sanne helps at the bar.

type progWorld struct {
	t    *testing.T
	st   *store.Store
	url  string
	ts   *httptest.Server
	anon *client
	skip func(time.Duration)
	day  string
	code string
	id   int64
	ws   map[string]int64
}

type progOut struct {
	store.Programme
	Owner    bool              `json:"owner"`
	Mediator bool              `json:"mediator"`
	Tokens   map[string]string `json:"tokens"`
	Notified int               `json:"notified"`
	Error    string            `json:"error"`
}

func newProgWorld(t *testing.T, day string) *progWorld {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	st.SetNumber(context.Background(), store.CLI, "pow_bits", 8)
	return &progWorld{t: t, st: st, url: ts.URL, ts: ts, anon: newClient(t, ts.URL), skip: skip, day: day, ws: map[string]int64{}}
}

func (w *progWorld) band(name, person string) *client {
	id, _ := w.st.CreateWorkspace(context.Background(), name)
	w.ws[name] = id
	return joined(w.t, w.ts, w.st, id, person)
}

func (w *progWorld) create(body map[string]any) (int, map[string]any) {
	w.t.Helper()
	var f struct {
		Bits      int
		Challenge string
	}
	want(w.t, w.anon.do("GET", "/api/avond/form", nil, &f), 200)
	w.skip(5 * time.Second)
	b := map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "kind": "buurtfeest", "title": "Buurtfeest Oosterpark", "day": w.day,
		"start": "14:00", "end": "18:00", "place": "Speeltuin De Eik", "town": "Utrecht", "region": "utrecht", "indoor": false, "present": []string{"pa", "stroom"},
		"slots": 3, "name": "Ilse", "org": "Buurtvereniging Oosterpark", "phone": "06 1111 2222", "adult": true, "share_contact": true}
	for k, v := range body {
		if v == nil {
			delete(b, k)
		} else {
			b[k] = v
		}
	}
	var out map[string]any
	code := w.anon.do("POST", "/api/avond/programma", b, &out)
	if code == 201 {
		w.code, _ = out["code"].(string)
		if id, ok := out["request"].(float64); ok {
			w.id = int64(id)
		}
	}
	return code, out
}

// act runs a committee action with the owner code (or a commissielink).
func (w *progWorld) act(c *client, action string, body map[string]any) (int, progOut) {
	w.t.Helper()
	b := map[string]any{"code": w.code, "request": w.id}
	for k, v := range body {
		b[k] = v
	}
	var out progOut
	return c.do("POST", "/api/avond/programma/"+action, b, &out), out
}

func (w *progWorld) view() progOut {
	w.t.Helper()
	code, out := w.act(w.anon, "view", nil)
	want(w.t, code, 200)
	return out
}

func performances(p progOut) []store.ProgrammeSlot {
	var out []store.ProgrammeSlot
	for _, x := range p.Slots {
		if x.Kind == "optreden" && x.Removed == 0 {
			out = append(out, x)
		}
	}
	return out
}

func TestCommitteeProgramme(t *testing.T) {
	w := newProgWorld(t, time.Now().AddDate(0, 0, 60).Format(time.DateOnly))

	// Without a Bemiddelaar the form still serves the proof of work: a
	// programme waits for nobody (J16, "Ja, op elke server").
	var form map[string]any
	want(t, w.anon.do("GET", "/api/avond/form", nil, &form), 200)
	if form["mediator"] != false || form["challenge"] == nil || form["programme"] != true {
		t.Fatalf("form without a mediator: %v", form)
	}
	// A mediated request is still refused there (E59).
	want(t, w.anon.do("POST", "/api/avond", map[string]any{"kind": "feest"}, nil), 409)

	// Proof of work, 18+, 1–8 performances.
	want(t, w.anon.do("POST", "/api/avond/programma", map[string]any{"kind": "buurtfeest"}, nil), 400)
	if code, _ := w.create(map[string]any{"adult": false}); code != 400 {
		t.Fatalf("not 18+: %d", code)
	}
	if code, _ := w.create(map[string]any{"slots": 9}); code != 400 {
		t.Fatalf("9 performances: %d", code)
	}
	code, out := w.create(nil)
	if code != 201 || w.code == "" || w.id == 0 {
		t.Fatalf("Programma maken: %d %v", code, out)
	}
	// It never reaches a mediator's queue.
	var mode string
	w.st.DB.QueryRow(`SELECT mode FROM evening_requests WHERE id=?`, w.id).Scan(&mode)
	if mode != "programma" {
		t.Fatalf("mode %q", mode)
	}

	p := w.view()
	if !p.Owner || p.Phone != "06 1111 2222" || p.Title != "Buurtfeest Oosterpark" || len(performances(p)) != 3 {
		t.Fatalf("committee view: %+v", p.Programme)
	}
	for _, x := range performances(p) {
		if x.Start != "" || x.End != "" || x.State != "" {
			t.Fatalf("a new slot has no time or band: %+v", x)
		}
	}
	// Tijden verdelen: nothing preselected (a changeover is required).
	if code, _ := w.act(w.anon, "verdelen", map[string]any{"rev": p.Rev}); code != 400 {
		t.Fatalf("verdelen without a changeover: %d", code)
	}
	code, p = w.act(w.anon, "verdelen", map[string]any{"rev": p.Rev, "changeover": 15})
	want(t, code, 200)
	got := []string{}
	for _, x := range performances(p) {
		got = append(got, x.Start+"–"+x.End)
	}
	if strings.Join(got, " ") != "14:00–15:10 15:25–16:35 16:50–18:00" {
		t.Fatalf("Tijden verdelen 3 × with 15 min changeover: %v", got)
	}
	// A stale base is refused (rule 4).
	if code, _ := w.act(w.anon, "verdelen", map[string]any{"rev": p.Rev - 1, "changeover": 10}); code != 409 {
		t.Fatalf("stale rev: %d", code)
	}
	// + Onderdeel: the committee's own row.
	code, p = w.act(w.anon, "slot", map[string]any{"rev": p.Rev, "slot": map[string]any{"kind": "onderdeel", "label": "Loterij", "start": "16:35", "end": "16:50"}})
	want(t, code, 200)
	// + Soundcheck: reverse running order before Begin, minutes chosen.
	if code, _ := w.act(w.anon, "soundcheck", map[string]any{"rev": p.Rev}); code != 400 {
		t.Fatalf("soundcheck without a length: %d", code)
	}
	code, p = w.act(w.anon, "soundcheck", map[string]any{"rev": p.Rev, "minutes": 20})
	want(t, code, 200)
	sets := performances(p)
	var checks []store.ProgrammeSlot
	for _, x := range p.Slots {
		if x.Kind == "soundcheck" {
			checks = append(checks, x)
		}
	}
	if len(checks) != 3 || checks[0].Start != "13:00" || checks[0].ForSlot != sets[2].ID || checks[2].ForSlot != sets[0].ID || checks[2].End != "14:00" {
		t.Fatalf("soundchecks, last band first: %+v", checks)
	}
	// Remove a row, then Ongedaan maken.
	var loterij int64
	for _, x := range p.Slots {
		if x.Label == "Loterij" {
			loterij = x.ID
		}
	}
	code, p = w.act(w.anon, "slot-remove", map[string]any{"rev": p.Rev, "slot": loterij})
	want(t, code, 200)
	code, p = w.act(w.anon, "slot-remove", map[string]any{"rev": p.Rev, "slot": loterij, "restore": true})
	want(t, code, 200)
	for _, x := range p.Slots {
		if x.ID == loterij && x.Removed != 0 {
			t.Fatal("Ongedaan maken did not restore the row")
		}
	}
	// Alles erna opschuiven: the second performance moves 30 min, the rest follows.
	code, p = w.act(w.anon, "slot", map[string]any{"rev": p.Rev, "slot": map[string]any{"id": sets[1].ID, "start": "15:55", "end": "17:05"}})
	want(t, code, 200)
	code, p = w.act(w.anon, "opschuiven", map[string]any{"rev": p.Rev, "slot": sets[1].ID, "delta": 30})
	want(t, code, 200)
	sets = performances(p)
	if sets[2].Start != "17:20" || sets[0].Start != "14:00" {
		t.Fatalf("Alles erna opschuiven: %+v", sets)
	}

	// Volgend jaar opnieuw: rows and slots without bands, tasks without names, same code.
	want(t, func() int {
		c, _ := w.act(w.anon, "band", map[string]any{"rev": p.Rev, "slot": sets[0].ID, "how": "naam", "band": "Henk's Hoeve"})
		return c
	}(), 200)
	p = w.view()
	code, p = w.act(w.anon, "task", map[string]any{"rev": p.Rev, "task": map[string]any{"label": "Bar", "start": "14:00", "end": "16:00", "places": 2}})
	want(t, code, 200)
	want(t, func() int {
		c, _ := w.act(w.anon, "name", map[string]any{"task": p.Tasks[0].ID, "name": "Sanne"})
		return c
	}(), 200)
	next := time.Now().AddDate(1, 0, 60).Format(time.DateOnly)
	var ny struct{ Request int64 }
	want(t, w.anon.do("POST", "/api/avond/programma/volgend-jaar", map[string]any{"code": w.code, "request": w.id, "day": next}, &ny), 200)
	var np progOut
	want(t, w.anon.do("POST", "/api/avond/programma/view", map[string]any{"code": w.code, "request": ny.Request}, &np), 200)
	if np.Day != next || len(performances(np)) != 3 || len(np.Tasks) != 1 || len(np.Tasks[0].Names) != 0 {
		t.Fatalf("next year: %+v", np.Programme)
	}
	for _, x := range np.Slots {
		if x.Band != "" || x.State != "" {
			t.Fatalf("next year copies no band: %+v", x)
		}
	}
}

func TestProgrammeSlotLink(t *testing.T) {
	w := newProgWorld(t, time.Now().AddDate(0, 0, 60).Format(time.DateOnly))
	bram := w.band("De Wolven", "Bram")
	kees := w.band("Koperkapel", "Kees")
	ctx := context.Background()
	if code, out := w.create(nil); code != 201 {
		t.Fatal(out)
	}
	p := w.view()
	_, p = w.act(w.anon, "verdelen", map[string]any{"rev": p.Rev, "changeover": 15})
	sets := performances(p)
	_, p = w.act(w.anon, "slot", map[string]any{"rev": p.Rev, "slot": map[string]any{"id": sets[1].ID, "fee": 25000}})

	// Een band die we kennen: an invitation link per slot.
	code, p := w.act(w.anon, "band", map[string]any{"rev": p.Rev, "slot": sets[1].ID, "how": "uitgenodigd", "band": "De Wolven"})
	want(t, code, 200)
	tok := performances(p)[1].Link
	if tok == "" {
		t.Fatal("no slot link")
	}
	_, p = w.act(w.anon, "band", map[string]any{"rev": p.Rev, "slot": sets[0].ID, "how": "uitgenodigd", "band": "Henk's Hoeve"})
	henkTok := performances(p)[0].Link

	// Henk (no account) opens his link: the programme without other bands'
	// names, his fee, no address or phone yet.
	henk := newClient(t, w.url)
	code, html := henk.page("/avond/plek/" + henkTok)
	if code != 200 || !strings.Contains(html, "Buurtfeest Oosterpark") || strings.Contains(html, "De Wolven") || strings.Contains(html, "06 1111 2222") || !strings.Contains(html, `og:title`) {
		t.Fatalf("slot page signed out: %d %s", code, html)
	}
	code, _ = henk.form("/avond/plek/"+henkTok, nil, url.Values{"action": {"ja"}, "band": {"Henk's Hoeve"}, "name": {"Henk"}})
	if code != 200 && code != 303 {
		t.Fatalf("Ja via the link: %d", code)
	}
	p = w.view()
	if s := performances(p)[0]; s.State != "ja" || s.By != "Henk" || s.Band != "Henk's Hoeve" {
		t.Fatalf("Ja (via de link, Henk): %+v", s)
	}
	_, html = henk.page("/avond/plek/" + henkTok)
	if !strings.Contains(html, "06 1111 2222") {
		t.Fatal("after Ja the committee's phone shows (tick on)")
	}

	// Bram, signed in, a lid: Ja voor De Wolven → voorstel in the planner, a card line.
	_, html = bram.page("/avond/plek/" + tok)
	if !strings.Contains(html, "De Wolven") || !strings.Contains(html, "250") {
		t.Fatalf("lid's slot page: %s", html)
	}
	code, _ = bram.form("/avond/plek/"+tok, nil, url.Values{"action": {"lid"}, "ws": {itoa(w.ws["De Wolven"])}})
	if code != 200 && code != 303 {
		t.Fatalf("Ja voor De Wolven: %d", code)
	}
	var state, note string
	w.st.DB.QueryRow(`SELECT state, note FROM events WHERE workspace_id=? AND kind='optreden'`, w.ws["De Wolven"]).Scan(&state, &note)
	if state != "voorstel" || !strings.Contains(note, "Buurtfeest Oosterpark") {
		t.Fatalf("planner: %q %q", state, note)
	}
	// Kees (another band) cannot take a slot that is no longer open.
	_, html = kees.page("/avond/plek/" + tok)
	if strings.Contains(html, "Koperkapel") && strings.Contains(html, `value="lid"`) {
		t.Fatal("a used slot link still offers Ja")
	}

	// The band's card: every line, money only its own; Henk's yes names his band.
	var card struct {
		Card      store.EveningCard `json:"card"`
		Programme *store.Programme  `json:"programme"`
	}
	want(t, bram.do("GET", "/api/band/bemiddeling/"+itoa(w.id)+"/card", nil, &card), 200)
	if card.Programme == nil || card.Card.Total != 25000 {
		t.Fatalf("band card: %+v", card)
	}
	for _, l := range card.Card.Lines {
		if l.Party != "band" && l.Fee != 0 {
			t.Fatalf("another line's money leaked: %+v", l)
		}
	}
	names := []string{}
	for _, x := range card.Programme.Slots {
		names = append(names, x.Band)
		if x.Fee != 0 && !x.Mine {
			t.Fatal("another slot's fee leaked")
		}
	}
	if !strings.Contains(strings.Join(names, ","), "Henk's Hoeve") {
		t.Fatalf("other bands' names after their Ja: %v", names)
	}
	// Neemt mee: the band's own line.
	want(t, bram.do("POST", "/api/band/bemiddeling/"+itoa(w.id)+"/brings", map[string]any{"brings": []string{"drumstel", "nonsense"}, "plot": true}, nil), 200)

	// Confirm: optie. The committee confirms its own line: rond, bevestigd, Pot.
	var line int64
	for _, l := range card.Card.Lines {
		if l.Party == "band" && l.Band == w.ws["De Wolven"] {
			line = l.ID
		}
	}
	want(t, bram.do("GET", "/api/band/bemiddeling/"+itoa(w.id)+"/card", nil, &card), 200)
	want(t, bram.do("POST", "/api/band/bemiddeling/"+itoa(w.id)+"/confirm", map[string]any{"line": line, "rev": card.Card.Rev}, nil), 200)
	w.st.DB.QueryRow(`SELECT state FROM events WHERE workspace_id=? AND kind='optreden'`, w.ws["De Wolven"]).Scan(&state)
	if state != "optie" {
		t.Fatalf("after confirming: %s", state)
	}
	p = w.view()
	var own int64
	for _, l := range p.Card.Lines {
		if l.Party == "organisator" {
			own = l.ID
		}
	}
	want(t, w.anon.do("POST", "/api/avond/programma/confirm", map[string]any{"code": w.code, "request": w.id, "line": own, "rev": p.Card.Rev}, nil), 200)
	w.st.DB.QueryRow(`SELECT state FROM events WHERE workspace_id=? AND kind='optreden'`, w.ws["De Wolven"]).Scan(&state)
	var fee string
	w.st.DB.QueryRow(`SELECT fee_state FROM evening_asks WHERE request_id=? AND workspace_id=?`, w.id, w.ws["De Wolven"]).Scan(&fee)
	if state != "bevestigd" || fee != "voorstel" {
		t.Fatalf("rond: gig %s, fee %s", state, fee)
	}
	// "Ja via de link" is never bevestigd.
	p = w.view()
	if s := performances(p)[0]; s.State == "bevestigd" {
		t.Fatal("a band without Akkoord shows bevestigd")
	}
	if s := performances(p)[1]; s.State != "bevestigd" {
		t.Fatalf("De Wolven: %s", s.State)
	}

	// A time change clears only De Wolven's confirmation and tells its members (no fee).
	marit := joined(t, w.ts, w.st, w.ws["De Wolven"], "Marit")
	_ = marit
	code, p = w.act(w.anon, "slot", map[string]any{"rev": p.Rev, "slot": map[string]any{"id": sets[1].ID, "start": "15:40", "end": "16:50"}})
	want(t, code, 200)
	if s := performances(p)[1]; s.State != "ja" {
		t.Fatalf("after a time change the line asks again: %s", s.State)
	}
	var n int
	w.st.DB.QueryRow(`SELECT count(*) FROM notices n JOIN members m ON m.id=n.member_id WHERE m.display_name='Marit' AND n.kind='event'`).Scan(&n)
	if n == 0 {
		t.Fatal("the band's members got no change notice")
	}
	w.st.DB.QueryRow(`SELECT state FROM events WHERE workspace_id=? AND kind='optreden'`, w.ws["De Wolven"]).Scan(&state)
	if state != "bevestigd" {
		t.Fatalf("after rond the gig stays bevestigd: %s", state)
	}
	_ = ctx

	// Kunnen niet: the slot reads Kan niet and the link stops.
	_, p = w.act(w.anon, "band", map[string]any{"rev": p.Rev, "slot": sets[2].ID, "how": "uitgenodigd", "band": "Koperkapel"})
	ktok := performances(p)[2].Link
	code, _ = newClient(t, w.url).form("/avond/plek/"+ktok, nil, url.Values{"action": {"nee"}})
	if code != 200 && code != 303 {
		t.Fatalf("Kunnen niet: %d", code)
	}
	p = w.view()
	if performances(p)[2].State != "kanniet" {
		t.Fatalf("Kan niet: %+v", performances(p)[2])
	}
	if code, _ := newClient(t, w.url).page("/avond/plek/" + ktok); code != 404 {
		t.Fatalf("the link after Kunnen niet: %d", code)
	}
}

func TestProgrammeHelpers(t *testing.T) {
	today := time.Now().Format(time.DateOnly)
	w := newProgWorld(t, today)
	if code, out := w.create(map[string]any{"start": "00:00", "end": "23:59"}); code != 201 {
		t.Fatal(out)
	}
	p := w.view()
	_, p = w.act(w.anon, "task", map[string]any{"rev": p.Rev, "task": map[string]any{"label": "Bar", "start": "14:00", "end": "16:00", "places": 1, "info": "Muntjes bij de kassa"}})
	_, p = w.act(w.anon, "link", map[string]any{"kind": "helpen"})
	tok := p.Tokens["helpen"]
	if tok == "" {
		t.Fatalf("no helpers link: %+v", p.Tokens)
	}
	task := p.Tasks[0].ID
	sanne := newClient(t, w.url)
	code, html := sanne.page("/avond/helpen/" + tok)
	if code != 200 || !strings.Contains(html, "Bar") || strings.Contains(html, "06 1111 2222") || strings.Contains(html, "Speeltuin De Eik,") {
		t.Fatalf("helpers page: %d", code)
	}
	if strings.Contains(html, "<script") {
		t.Fatal("the helpers page needs no script")
	}
	sanne.form("/avond/helpen/"+tok, nil, url.Values{"action": {"add"}, "task": {itoa(task)}, "name": {"Sanne"}})
	_, html = sanne.page("/avond/helpen/" + tok)
	if !strings.Contains(html, "06 1111 2222") || !strings.Contains(html, `class="me"`) {
		t.Fatal("after signing up: the contact (tick on) and Jij")
	}
	// Someone else: Kees, via de link; the task is full, so he is a reserve.
	sanne.form("/avond/helpen/"+tok, nil, url.Values{"action": {"add"}, "task": {itoa(task)}, "name": {"Kees"}})
	p = w.view()
	if len(p.Tasks[0].Names) != 2 || !p.Tasks[0].Names[1].Reserve || p.Tasks[0].Names[1].Via != "link" {
		t.Fatalf("reserve: %+v", p.Tasks[0].Names)
	}
	// Weghalen with Ongedaan maken; the reserve moves up; the committee sees it.
	other := newClient(t, w.url)
	other.form("/avond/helpen/"+tok, nil, url.Values{"action": {"remove"}, "id": {itoa(p.Tasks[0].Names[0].ID)}})
	p = w.view()
	if len(p.Tasks[0].Names) != 1 || p.Tasks[0].Names[0].Name != "Kees" || p.Tasks[0].Names[0].Reserve || len(p.Tasks[0].Gone) != 1 {
		t.Fatalf("after Weghalen: %+v", p.Tasks[0])
	}
	other.form("/avond/helpen/"+tok, nil, url.Values{"action": {"undo"}, "id": {itoa(p.Tasks[0].Gone[0].ID)}})
	p = w.view()
	if len(p.Tasks[0].Names) != 2 || p.Tasks[0].Names[0].Name != "Sanne" {
		t.Fatalf("Ongedaan maken: %+v", p.Tasks[0].Names)
	}
	// The committee adds a name: via commissie.
	w.act(w.anon, "name", map[string]any{"task": task, "name": "Truus"})
	p = w.view()
	if p.Tasks[0].Names[2].Via != "commissie" {
		t.Fatal("via de commissie")
	}
	// The shift's calendar entry carries that shift only.
	code, ics := sanne.page("/avond/helpen/" + tok + "/agenda.ics?taak=" + itoa(task))
	if code != 200 || !strings.Contains(ics, "BEGIN:VEVENT") || strings.Contains(ics, "Sanne") || strings.Contains(ics, "Kees") {
		t.Fatalf("shift ics: %d %s", code, ics)
	}

	// Uitloop on the day: every page shows it, nobody confirms again.
	code, p = w.act(w.anon, "uitloop", map[string]any{"minutes": 10})
	want(t, code, 200)
	if p.Uitloop != 10 {
		t.Fatalf("uitloop %d", p.Uitloop)
	}
	_, html = sanne.page("/avond/helpen/" + tok)
	if !strings.Contains(html, "10 min") {
		t.Fatal("the helpers page shows the uitloop")
	}
	_, p = w.act(w.anon, "link", map[string]any{"kind": "draaiboek"})
	_, html = newClient(t, w.url).page("/avond/draaiboek/" + p.Tokens["draaiboek"])
	if !strings.Contains(html, "10 min") || !strings.Contains(html, "Sanne") || strings.Contains(html, "06 1111 2222") {
		t.Fatal("draaiboek: uitloop and names, no phone")
	}

	// Noon the day after: the link stops, the names go.
	w.st.DB.Exec(`UPDATE evening_requests SET day=? WHERE id=?`, time.Now().AddDate(0, 0, -2).Format(time.DateOnly), w.id)
	if code, _ := sanne.page("/avond/helpen/" + tok); code != 404 {
		t.Fatalf("helpers link after the day: %d", code)
	}
	if err := w.st.PurgeProgrammeNames(context.Background()); err != nil {
		t.Fatal(err)
	}
	var n int
	w.st.DB.QueryRow(`SELECT count(*) FROM evening_task_names`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d names left after the day", n)
	}
}

func TestProgrammeCommitteeLink(t *testing.T) {
	w := newProgWorld(t, time.Now().AddDate(0, 0, 60).Format(time.DateOnly))
	if code, out := w.create(nil); code != 201 {
		t.Fatal(out)
	}
	_, p := w.act(w.anon, "link", map[string]any{"kind": "commissie"})
	tok := p.Tokens["commissie"]
	if tok == "" {
		t.Fatal("no commissielink")
	}
	joris := newClient(t, w.url)
	key := map[string]any{"link": tok}
	var jp progOut
	want(t, joris.do("POST", "/api/avond/programma/view", key, &jp), 200)
	if jp.Owner || jp.Phone != "" || jp.Card == nil {
		t.Fatalf("commissielink view: owner %v phone %q", jp.Owner, jp.Phone)
	}
	// Edits rows and tasks.
	want(t, joris.do("POST", "/api/avond/programma/verdelen", map[string]any{"link": tok, "rev": jp.Rev, "changeover": 10}, &jp), 200)
	want(t, joris.do("POST", "/api/avond/programma/task", map[string]any{"link": tok, "rev": jp.Rev, "task": map[string]any{"label": "Deur", "places": 2}}, &jp), 200)
	// Cannot make another commissielink, share the phone, delete or hand over.
	want(t, joris.do("POST", "/api/avond/programma/link", map[string]any{"link": tok, "kind": "commissie"}, nil), 403)
	want(t, joris.do("POST", "/api/avond/programma/contact", map[string]any{"link": tok, "rev": jp.Rev, "share": false}, nil), 403)
	want(t, joris.do("POST", "/api/avond/delete", map[string]any{"link": tok}, nil), 404)
	want(t, joris.do("POST", "/api/avond/offer", map[string]any{"link": tok}, nil), 404)
	// Intrekken ends it.
	want(t, w.anon.do("POST", "/api/avond/programma/link-revoke", map[string]any{"code": w.code, "request": w.id, "kind": "commissie"}, nil), 200)
	want(t, joris.do("POST", "/api/avond/programma/view", key, nil), 404)
}

func TestProgrammeErase(t *testing.T) {
	w := newProgWorld(t, time.Now().AddDate(0, 0, 60).Format(time.DateOnly))
	bram := w.band("De Wolven", "Bram")
	if code, out := w.create(nil); code != 201 {
		t.Fatal(out)
	}
	p := w.view()
	_, p = w.act(w.anon, "verdelen", map[string]any{"rev": p.Rev, "changeover": 15})
	_, p = w.act(w.anon, "band", map[string]any{"rev": p.Rev, "slot": performances(p)[0].ID, "how": "uitgenodigd", "band": "De Wolven"})
	bram.form("/avond/plek/"+performances(p)[0].Link, nil, url.Values{"action": {"lid"}, "ws": {itoa(w.ws["De Wolven"])}})
	_, p = w.act(w.anon, "contact", map[string]any{"rev": w.view().Rev, "address": "Eikstraat 1, achter het hek"})
	_, p = w.act(w.anon, "task", map[string]any{"rev": p.Rev, "task": map[string]any{"label": "Bar", "places": 2}})
	w.act(w.anon, "name", map[string]any{"task": p.Tasks[0].ID, "name": "Sanne"})
	_, p = w.act(w.anon, "link", map[string]any{"kind": "helpen"})
	helpers := p.Tokens["helpen"]

	want(t, w.anon.do("POST", "/api/avond/delete", map[string]any{"code": w.code, "request": w.id}, nil), 200)
	var name, phone, address string
	w.st.DB.QueryRow(`SELECT name, phone, venue_address FROM evening_requests WHERE id=?`, w.id).Scan(&name, &phone, &address)
	var names, links int
	w.st.DB.QueryRow(`SELECT count(*) FROM evening_task_names`).Scan(&names)
	w.st.DB.QueryRow(`SELECT count(*) FROM evening_links`).Scan(&links)
	if name != "" || phone != "" || address != "" || names != 0 || links != 0 {
		t.Fatalf("after Programma verwijderen: %q %q %q names %d links %d", name, phone, address, names, links)
	}
	if code, _ := newClient(t, w.url).page("/avond/helpen/" + helpers); code != 404 {
		t.Fatal("the helpers link outlived the programme")
	}
	want(t, w.anon.do("POST", "/api/avond/programma/view", map[string]any{"code": w.code, "request": w.id}, nil), 404)
	var asks []store.BandAsk
	var bo struct{ Asks []store.BandAsk }
	want(t, bram.do("GET", "/api/band/bemiddeling", nil, &bo), 200)
	asks = bo.Asks
	if len(asks) != 1 || asks[0].State != "verwijderd" {
		t.Fatalf("the band sees Verwijderd door de organisator: %+v", asks)
	}
}

func TestProgrammeSeekBand(t *testing.T) {
	w := newProgWorld(t, time.Now().AddDate(0, 0, 60).Format(time.DateOnly))
	if code, out := w.create(nil); code != 201 {
		t.Fatal(out)
	}
	p := w.view()
	if p.Mediator {
		t.Fatal("no mediator yet")
	}
	_, p = w.act(w.anon, "verdelen", map[string]any{"rev": p.Rev, "changeover": 15})
	// Zoek een band voor ons only with a Bemiddelaar.
	if code, _ := w.act(w.anon, "seek", map[string]any{"rev": p.Rev, "slot": performances(p)[2].ID}); code != 409 {
		t.Fatalf("seek without a mediator: %d", code)
	}
	standingMediator(t, w.st)
	p = w.view()
	if !p.Mediator {
		t.Fatal("mediator flag")
	}
	code, p := w.act(w.anon, "seek", map[string]any{"rev": p.Rev, "slot": performances(p)[2].ID})
	want(t, code, 200)
	s := performances(p)[2]
	if s.State != "gezocht" || s.Sought == 0 {
		t.Fatalf("sought: %+v", s)
	}
	// The mediator's request: only that slot's time and the programme's what/where; same code group.
	var start, end, kind, town, mode string
	w.st.DB.QueryRow(`SELECT start, end_time, kind, town, mode FROM evening_requests WHERE id=?`, s.Sought).Scan(&start, &end, &kind, &town, &mode)
	if start != s.Start || end != s.End || kind != "buurtfeest" || town != "Utrecht" || mode != "" {
		t.Fatalf("mediated request: %s %s %s %s %q", start, end, kind, town, mode)
	}
	list, err := w.st.OrganiserRequests(context.Background(), w.code)
	if err != nil || len(list) != 2 {
		t.Fatalf("code group: %v %v", list, err)
	}
	q, _ := w.st.EveningQueue(context.Background())
	if len(q) != 1 || q[0].ID != s.Sought {
		t.Fatalf("the mediator's queue holds only the sought slot: %+v", q)
	}
}

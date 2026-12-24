package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type startView struct {
	Shape   string
	Context string
	Summary struct{ Text, Kind string }
	Bands   []struct{ Slug, Name, Tier string }
	Roles   []startRole
	Next    []store.MyEvent
	Todo    []struct {
		Kind, Group, Band, Title, Hint, Href string
		Decide                               bool
		Vote                                 *struct{ Thread int64 }
		RSVP                                 *struct{ Event int64 }
	}
	Practice []struct{ Title, Hint, Href string }
	Learn    *struct {
		Slug, Band, Day, Place string
		Total, Done, Own int
		Items            []struct {
			Song  int64
			Title string
			Done  bool
		}
	}
	Gigs []struct {
		Slug, Band, Day, Place string
		ID                     int64
		Songs                  int
	}
	Missed []struct {
		Slug, Name string
		Count      int
	}
	Home *struct {
		Card     *struct{ Visible bool }
		Afscheid *struct{ Band, Since string }
	}
	Kop struct {
		Title, Text string
		Urgent      bool
	}
	BandState *struct {
		Lines []struct{ Text, Href string }
	} `json:"band_state"`
	Ribbon []struct {
		Day, Kind, Mark, Slug, State string
	}
	Widgets []struct {
		ID     string
		U, B   int
		Hidden bool
		Data   json.RawMessage
	}
	Late []string
}

// ids: the widgets in composer order.
func (v startView) ids() string {
	var out []string
	for _, w := range v.Widgets {
		out = append(out, w.ID)
	}
	return strings.Join(out, ",")
}

func (v startView) widget(id string) (int, bool) {
	for _, w := range v.Widgets {
		if w.ID == id {
			return w.U, true
		}
	}
	return 0, false
}

func startOf(t *testing.T, c *client, slug string) (startView, string) {
	t.Helper()
	path := "/api/me/start"
	if slug != "" {
		path = "/api/b/" + slug + "/me/start"
	}
	var raw json.RawMessage
	want(t, c.do("GET", path, nil, &raw), 200)
	var v startView
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v, string(raw)
}

func bandSlug(t *testing.T, c *client, name string) string {
	t.Helper()
	var bs []store.MyBand
	want(t, c.do("GET", "/api/bands", nil, &bs), 200)
	for _, b := range bs {
		if b.Name == name {
			return b.Slug
		}
	}
	t.Fatalf("no band %q in %+v", name, bs)
	return ""
}

func (v startView) kinds(group string) []string {
	var out []string
	for _, t := range v.Todo {
		if t.Group == group {
			out = append(out, t.Kind)
		}
	}
	return out
}

// The start page per role (UX §4ad): each shape, a mixed account, the tier
// rules of each band, and the role lines only where they apply.
func TestStartPage(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	een, _ := st.CreateWorkspace(ctx, "Een")
	twee, _ := st.CreateWorkspace(ctx, "Twee")
	anna := joined(t, ts, st, een, "Anna")
	kees := joined(t, ts, st, twee, "Kees")
	bram, joris := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, anna, anna, bram, "invaller", "Bram")
	inviteAs(t, anna, anna, joris, "aanhang", "Joris")
	sEen, sTwee := bandSlug(t, anna, "Een"), bandSlug(t, kees, "Twee")

	day := time.Now().AddDate(0, 0, 3).Format("2006-01-02")
	song, _ := mkSong(t, anna, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	var sl struct{ ID int64 }
	anna.do("POST", "/api/setlists", map[string]any{"name": "Winter", "items": []any{map[string]any{"song": song}}}, &sl)
	var gig store.Event
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Café De Ruif", "setlist": sl.ID}, &gig), 201)
	want(t, anna.do("PUT", "/api/planner/events/"+itoa(gig.ID), map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Café De Ruif", "setlist": sl.ID, "state": "bevestigd", "rev": gig.Rev}, nil), 200)
	mkEvent(t, anna, time.Now().AddDate(0, 0, 2).Format("2006-01-02"), "avond", "repetitie")
	// An open proposal for a vote.
	var th struct{ ID int64 }
	if code := anna.do("POST", "/api/threads", map[string]any{"kind": "drop", "song": song, "title": "Nachtbus eraf?"}, &th); code != 201 && code != 200 {
		t.Logf("proposal = %d (no vote row checked)", code)
		th.ID = 0
	}
	// Someone asks to join: a lid's Beslissen row, never an invaller's.
	var link struct{ Token string }
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "lid"}, &link), 200)
	requestJoin(t, anna, newClient(t, ts.URL), link.Token, "Vera")

	// ---- lid: full shape, the next commitments, Beslissen first in the band's group ----
	a, raw := startOf(t, anna, sEen)
	if a.Shape != "full" || len(a.Next) < 2 || a.Next[0].Kind != "repetitie" {
		t.Fatalf("lid start = %s", raw)
	}
	var decide bool
	for _, r := range a.Todo {
		if r.Kind == "request" && r.Group == sEen && r.Decide {
			decide = true
		}
	}
	if !decide {
		t.Fatalf("lid: no Beslissen row for the join request: %s", raw)
	}
	if !strings.Contains(strings.Join(a.kinds(""), ","), "recovery") {
		t.Fatalf("lid: no recovery row for you: %s", raw)
	}
	if th.ID != 0 && !strings.Contains(strings.Join(a.kinds(sEen), ","), "vote") {
		t.Fatalf("lid: no vote row: %s", raw)
	}
	if len(a.Roles) != 0 {
		t.Fatalf("lid without a role got role lines: %s", raw)
	}
	// Widgets (UX §4af): Beslissen and Voor jou split out of Te doen; the
	// rehearsal in two days makes Straks Binnenkort; the new account's chores
	// wait, below the band's things; Gemist hides at zero.
	if u, ok := a.widget("decide"); !ok || u != 2 {
		t.Fatalf("lid: Beslissen = %d %v in %s", u, ok, a.ids())
	}
	if u, ok := a.widget("straks"); !ok || u != 2 {
		t.Fatalf("lid: Straks = %d %v in %s", u, ok, a.ids())
	}
	if u, _ := a.widget("account"); u != 3 || a.Widgets[0].ID == "account" || a.Kop.Urgent {
		t.Fatalf("lid, new account: Voor jou waits below the band: %s", a.ids())
	}
	if _, ok := a.widget("missed"); ok {
		t.Fatalf("lid: Gemist at zero: %s", a.ids())
	}
	if _, ok := a.widget("quick"); !ok {
		t.Fatalf("lid: no Snel: %s", a.ids())
	}
	for _, w := range a.Widgets {
		if w.ID == "todo" && strings.Contains(string(w.Data), `"kind":"request"`) {
			t.Fatalf("lid: a Beslissen row left in Te doen: %s", w.Data)
		}
	}
	// The ribbon: the rehearsal and the gig, each with its shape.
	marks := map[string]string{}
	for _, d := range a.Ribbon {
		marks[d.Kind] = d.Mark
	}
	if marks["repetitie"] != "reh" || marks["optreden"] != "gig" {
		t.Fatalf("lid ribbon = %+v", a.Ribbon)
	}

	// ---- invaller: no lid rows; Leren voor {gig} while songs are open ----
	if b, raw := startOf(t, bram, sEen); b.Learn != nil {
		t.Fatalf("learn tile without a list: %s", raw)
	}
	want(t, anna.do("POST", "/api/leerlijsten", map[string]any{"member": meID(bram)}, nil), 200)
	b, raw := startOf(t, bram, sEen)
	if b.Learn == nil || b.Learn.Day != day || b.Learn.Place != "Café De Ruif" || b.Learn.Total != 1 || b.Learn.Done != 0 || b.Learn.Slug != sEen ||
		len(b.Learn.Items) != 1 || b.Learn.Items[0].Title != "Nachtbus" || strings.Contains(raw, "regen") {
		t.Fatalf("invaller learn tile = %s", raw)
	}
	for _, p := range b.Practice {
		if p.Title == "Nachtbus" {
			t.Fatalf("the leerlijst also in the Oefenen tile: %s", raw)
		}
	}
	// One answer (UX §4ap): with a Leerlijst open, its tile also counts her
	// own werklijst items, and there is no second Oefenen tile.
	want(t, bram.do("POST", "/api/practice/work", map[string]any{"song": song, "section": "Refrein", "note": ""}, nil), 201)
	if b, raw := startOf(t, bram, sEen); b.Learn == nil || b.Learn.Own != 1 || len(b.Practice) != 1 {
		t.Fatalf("learn tile with an own item: %s", raw)
	} else if _, ok := b.widget("practise"); ok {
		t.Fatalf("a second Oefenen tile next to Leren voor: %s", b.ids())
	}
	want(t, bram.do("PUT", "/api/leerlijst/items/"+itoa(song), map[string]bool{"done": true}, nil), 200)
	if b, raw := startOf(t, bram, sEen); b.Learn != nil {
		t.Fatalf("learn tile once all is ticked: %s", raw)
	}
	if b.Shape != "full" || !strings.HasPrefix(b.Context, time.Now().Format("")) || !strings.Contains(b.Context, "Invaller in Een") {
		t.Fatalf("invaller start = %s", raw)
	}
	for _, r := range b.Todo {
		if r.Decide || r.Kind == "request" {
			t.Fatalf("invaller got a lid row: %s", raw)
		}
	}
	if _, ok := b.widget("decide"); ok && th.ID == 0 {
		t.Fatalf("invaller got Beslissen: %s", b.ids())
	}

	// ---- aanhang: the gig and its song count; no lyrics, no rehearsals, no practice ----
	j, raw := startOf(t, joris, sEen)
	if j.Shape != "aanhang" || len(j.Gigs) != 1 || j.Gigs[0].Songs != 1 || j.Gigs[0].Place != "Café De Ruif" || j.Context == "" {
		t.Fatalf("aanhang start = %s", raw)
	}
	if strings.Contains(raw, "regen") || strings.Contains(raw, "repetitie") || len(j.Practice) != 0 || len(j.Missed) != 0 {
		t.Fatalf("aanhang sees band material: %s", raw)
	}
	for _, r := range j.Todo {
		if r.Vote != nil || r.Decide {
			t.Fatalf("aanhang got a player's row: %s", raw)
		}
	}
	// Aanhang: Optredens, never a player's widget; the ribbon has the gig only.
	for _, id := range []string{"learn", "straks", "practise", "decide", "missed", "quick", "beheer"} {
		if _, ok := j.widget(id); ok {
			t.Fatalf("aanhang got %s: %s", id, j.ids())
		}
	}
	if _, ok := j.widget("gigs"); !ok {
		t.Fatalf("aanhang: no Optredens: %s", j.ids())
	}
	if len(j.Ribbon) != 1 || j.Ribbon[0].Mark != "gig" {
		t.Fatalf("aanhang ribbon = %+v", j.Ribbon)
	}

	// ---- mixed: Anna also follows Twee as aanhang; Twee's rows follow Twee's rules ----
	if code := joinWith(t, anna, st, twee, "Anna"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	var inTwee struct{ ID int64 }
	anna.do("GET", "/api/b/"+sTwee+"/me", nil, &inTwee)
	want(t, kees.do("PUT", "/api/members/"+itoa(inTwee.ID)+"/tier", map[string]string{"tier": "aanhang"}, nil), 200)
	want(t, kees.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "middag", "kind": "repetitie"}, nil), 201)
	m, raw := startOf(t, anna, sEen)
	if m.Shape != "mixed" || !strings.Contains(m.Context, "Een en Twee") {
		t.Fatalf("mixed start = %s", raw)
	}
	for _, e := range m.Next {
		if e.Slug == sTwee && e.Kind == "repetitie" {
			t.Fatalf("mixed: a rehearsal of the aanhang band: %s", raw)
		}
	}
	for _, r := range m.Todo {
		if r.Group == sTwee && (r.Decide || r.Vote != nil) {
			t.Fatalf("mixed: a player's row from the aanhang band: %s", raw)
		}
	}
	// The sub-requests leave the session's band as it was.
	var me struct{ Workspace struct{ Slug string } }
	anna.do("GET", "/api/me", nil, &me)
	if me.Workspace.Slug != sEen {
		t.Fatalf("session band moved to %q", me.Workspace.Slug)
	}

	// ---- left: nothing of the band; no band at all is the home shape ----
	want(t, joris.do("POST", "/api/band/leave", nil, nil), 200)
	h, raw := startOf(t, joris, "")
	if h.Shape != "home" || strings.Contains(raw, `"Een"`) || strings.Contains(raw, `"`+sEen+`"`) || strings.Contains(raw, "Ruif") {
		t.Fatalf("after leaving = %s", raw)
	}
	if _, ok := h.widget("join"); !ok || len(h.Ribbon) != 0 {
		t.Fatalf("no band: Erbij komen and an empty ribbon: %s", raw)
	}

	// ---- oud-lid: the ways in, her card and the farewell ----
	sara := newClient(t, ts.URL)
	inviteAs(t, anna, anna, sara, "lid", "Sara")
	var dep struct{ ID int64 }
	want(t, sara.do("POST", "/api/departures", map[string]any{}, &dep), 200)
	want(t, anna.do("POST", "/api/departures/"+itoa(dep.ID)+"/finish", map[string]any{"afscheid": false}, nil), 200)
	o, raw := startOf(t, sara, "")
	if o.Shape != "home" || o.Home == nil || o.Home.Card == nil || o.Home.Afscheid == nil || o.Home.Afscheid.Band != "Een" {
		t.Fatalf("oud-lid = %s", raw)
	}

	// ---- admin: one line, only above zero ----
	makeAdmin(t, st, kees)
	// (The server's own attention, a full disk, may already count here.)
	if _, raw := startOf(t, kees, sTwee); strings.Contains(raw, "probleem") {
		t.Fatalf("admin line before the report: %s", raw)
	}
	want(t, bram.do("POST", "/api/problems", map[string]any{"note": "De speler stopt"}, nil), 200)
	k, raw := startOf(t, kees, sTwee)
	if len(k.Roles) != 1 || k.Roles[0].Role != "admin" || !strings.Contains(k.Roles[0].Text, "1 probleem") {
		t.Fatalf("admin line = %s", raw)
	}
	if _, ok := k.widget("beheer"); !ok {
		t.Fatalf("admin: no Beheer widget: %s", k.ids())
	}
	if a, raw := startOf(t, anna, sEen); len(a.Roles) != 0 {
		t.Fatalf("non-admin got the admin line: %s", raw)
	}
}

// The mediator's line: only for the role, only with a request waiting.
func TestStartMediatorLine(t *testing.T) {
	w := newMedWorld(t)
	ctx := context.Background()
	var marit struct{ Account int64 }
	w.marit.do("GET", "/api/me", nil, &marit)
	if err := w.st.SetMediator(ctx, store.CLI, marit.Account, true); err != nil {
		t.Fatal(err)
	}
	if v, raw := startOf(t, w.marit, ""); len(v.Roles) != 0 {
		t.Fatalf("mediator line without requests: %s", raw)
	}
	code, _ := w.organiser(nil)
	want(t, code, 201)
	v, raw := startOf(t, w.marit, "")
	if len(v.Roles) != 1 || v.Roles[0].Role != "mediator" || !strings.Contains(v.Roles[0].Text, "1 aanvraag") || v.Roles[0].Href != "/bemiddeling" {
		t.Fatalf("mediator line = %s", raw)
	}
	if v, raw := startOf(t, w.kees, ""); len(v.Roles) != 0 {
		t.Fatalf("a band member got the mediator line: %s", raw)
	}
}

type startMessages struct {
	Count    int
	Rows     []startTodo
	Previews []startChat
}

func (v startView) messages(t *testing.T) (m startMessages) {
	t.Helper()
	for _, row := range v.Todo {
		if row.Kind == "chat" || row.Kind == "gesprek" {
			t.Fatalf("message inflates the task count: %+v", row)
		}
	}
	for _, w := range v.Widgets {
		if w.ID == "chat" {
			if err := json.Unmarshal(w.Data, &m); err != nil {
				t.Fatal(err)
			}
		}
	}
	return m
}

// Unread chat on the start page (U50): one row per channel with something
// new, naming the count and the channel, opening that channel.
func TestStartChatRow(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	een, _ := st.CreateWorkspace(ctx, "Een")
	anna := joined(t, ts, st, een, "Anna")
	bram := newClient(t, ts.URL)
	inviteAs(t, anna, anna, bram, "lid", "Bram")
	slug := bandSlug(t, anna, "Een")
	var chans []struct {
		ID    int64
		Title string
	}
	want(t, anna.do("GET", "/api/convs?kind=channel", nil, &chans), 200)
	var algemeen int64
	for _, c := range chans {
		if c.Title == "Algemeen" {
			algemeen = c.ID
		}
	}
	if algemeen == 0 {
		t.Fatalf("no Algemeen in %+v", chans)
	}
	if v, raw := startOf(t, anna, slug); v.messages(t).Count != 0 {
		t.Fatalf("chat row before any message: %s", raw)
	}
	for _, text := range []string{"Zaterdag om acht?", "Ik neem de kabels mee", "Wie heeft de setlijst?"} {
		want(t, bram.do("POST", "/api/convs/"+itoa(algemeen)+"/messages", map[string]any{"text": text}, nil), 201)
	}
	v, raw := startOf(t, anna, slug)
	chat := v.messages(t)
	if len(chat.Rows) != 1 || chat.Count != 3 || chat.Rows[0].Group != slug ||
		chat.Rows[0].Title != "3 nieuwe berichten in Algemeen" || chat.Rows[0].Href != "/overleg/"+itoa(algemeen) {
		t.Fatalf("chat row = %+v in %s", chat, raw)
	}
	if len(chat.Previews) != 1 {
		t.Fatalf("chat previews = %s", raw)
	}
	if p := chat.Previews[0]; p.By != "Bram" || p.Line != "Wie heeft de setlijst?" || p.Title != "Algemeen" || strings.Contains(raw, "kabels") {
		t.Fatalf("chat preview = %+v in %s", p, raw)
	}
	// The writer has nothing unread; reading clears the row.
	if b, raw := startOf(t, bram, slug); b.messages(t).Count != 0 {
		t.Fatalf("writer got a chat row: %s", raw)
	}
	want(t, anna.do("POST", "/api/convs/"+itoa(algemeen)+"/seen", nil, nil), 204)
	if v, raw := startOf(t, anna, slug); v.messages(t).Count != 0 {
		t.Fatalf("chat row after reading: %s", raw)
	}
}

func TestChatRows(t *testing.T) {
	cs := []startChan{
		{ID: 1, Kind: "channel", Title: "Algemeen", Unread: 1, LastAt: 10},
		{ID: 2, Kind: "channel", Title: "Kroeg", Unread: 4, LastAt: 30},
		{ID: 3, Kind: "channel", Title: "Oud", Unread: 2, Archived: 5, LastAt: 40},
		{ID: 4, Kind: "topic", Title: "Intro", Unread: 2, LastAt: 50},
	}
	got := chatRows(cs)
	if len(got) != 2 || got[0].Title != "4 nieuwe berichten in Kroeg" || got[1].Title != "1 nieuw bericht in Algemeen" || got[1].Href != "/overleg/1" {
		t.Fatalf("rows = %+v", got)
	}
	for i := int64(5); i < 9; i++ {
		cs = append(cs, startChan{ID: i, Kind: "channel", Title: "K", Unread: 1, LastAt: i})
	}
	got = chatRows(cs)
	if len(got) != 3 || got[2].Title != "4 andere kanalen met nieuwe berichten" || got[2].Href != "/overleg/inbox?groep=Ongelezen" {
		t.Fatalf("folded rows = %+v", got)
	}
}

// Hide and pin (UX §4af): a hidden widget comes back only when it is Nu; a pin
// orders only inside Rustig, never above anything urgent.
func TestStartArrange(t *testing.T) {
	ws := []startWidget{
		{ID: "takes", U: uCalm, B: 4, D: 99, Hideable: true, order: 9},
		{ID: "missed", U: uCalm, B: 5, D: 99, Hideable: true, order: 11},
		{ID: "chat", U: uSoon, B: 3, D: 99, Hideable: true, order: 7},
		{ID: "learn", U: uNu, B: 1, D: 2, Hideable: true, order: 2},
		{ID: "todo", U: uWaits, B: 3, D: 99, order: 6},
		{ID: "straks", U: uSoon, B: 2, D: 5, Hideable: true, order: 3},
	}
	got := arrange(append([]startWidget{}, ws...), startPrefs{Hidden: []string{"learn", "chat", "todo"}, Pinned: []string{"missed", "todo"}})
	var ids []string
	for _, w := range got {
		ids = append(ids, w.ID)
		if w.ID == "learn" && !w.Hidden {
			t.Fatal("learn came back without the hidden mark")
		}
		if w.ID == "todo" && w.Pinned {
			t.Fatal("a pin outside Rustig")
		}
	}
	if strings.Join(ids, ",") != "learn,straks,todo,missed,takes" {
		t.Fatalf("order = %v", ids)
	}
}

// Nu live goes above the appointment it is part of: what happens now comes
// before what comes later that evening, and Straks follows right under it (S58).
func TestStartLiveAboveAppointment(t *testing.T) {
	ws := []startWidget{
		{ID: "straks", U: uNu, B: 2, D: 0, Hideable: true, Mine: true, appt: true, order: 7},
		{ID: "decide", U: uSoon, B: 2, D: 99, Mine: true, order: 9},
		{ID: "live", U: uNu, B: 1, D: 0, Hideable: true, order: 0},
	}
	var ids []string
	for _, w := range arrange(append([]startWidget{}, ws...), startPrefs{}) {
		ids = append(ids, w.ID)
	}
	if strings.Join(ids, ",") != "live,straks,decide" {
		t.Fatalf("order = %v", ids)
	}
}

// Late providers add nothing and are named; the page still answers.
func TestStartDeadline(t *testing.T) {
	ts, st := setup(t)
	een, _ := st.CreateWorkspace(context.Background(), "Een")
	anna := joined(t, ts, st, een, "Anna")
	old := startDeadline
	startDeadline = time.Nanosecond
	defer func() { startDeadline = old }()
	v, raw := startOf(t, anna, bandSlug(t, anna, "Een"))
	if len(v.Late) == 0 || v.Shape != "full" {
		t.Fatalf("late providers = %s", raw)
	}
}

// Straks marks an event that still needs your answer ("nog jouw antwoord",
// the one rule: any state but geschrapt); answering the day part clears it.
func TestStartNextWaits(t *testing.T) {
	ts, st := setup(t)
	een, _ := st.CreateWorkspace(context.Background(), "Een")
	anna := joined(t, ts, st, een, "Anna")
	kees := newClient(t, ts.URL)
	inviteAs(t, anna, anna, kees, "lid", "Kees")
	slug := bandSlug(t, kees, "Een")
	day := time.Now().AddDate(0, 0, 4).Format("2006-01-02")
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "state": "voorstel"}, nil), 201)
	next := func() store.MyEvent {
		t.Helper()
		var v struct{ Next []store.MyEvent }
		want(t, kees.do("GET", "/api/b/"+slug+"/me/start", nil, &v), 200)
		if len(v.Next) == 0 {
			t.Fatal("no next event")
		}
		return v.Next[0]
	}
	if e := next(); e.State != "voorstel" || !e.Waits {
		t.Fatalf("unanswered proposal = %+v, want waits", e)
	}
	if e := next(); e.ReadOnly {
		t.Fatalf("an active band's date reads as read-only: %+v", e)
	}
	// A paused band's date still waits, but takes no Kan / Kan niet on Vandaag (S49 with the band gate).
	if err := st.SetBandStatus(context.Background(), store.CLI, een, store.BandStatus{State: store.BandReadonly, Reason: "admin"}); err != nil {
		t.Fatal(err)
	}
	if e := next(); !e.Waits || !e.ReadOnly {
		t.Fatalf("paused band's date = %+v, want waits and readonly", e)
	}
	if err := st.SetBandStatus(context.Background(), store.CLI, een, store.BandStatus{State: store.BandActive}); err != nil {
		t.Fatal(err)
	}
	want(t, kees.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "niet"}, nil), 204)
	if e := next(); e.Waits {
		t.Fatalf("answered proposal still waits: %+v", e)
	}
	// A confirmed gig asks too (not only a voorstel or optie).
	var gig store.Event
	soon := time.Now().AddDate(0, 0, 2).Format("2006-01-02")
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": soon, "part": "avond", "kind": "optreden", "state": "bevestigd"}, &gig), 201)
	if e := next(); e.ID != gig.ID || !e.Waits {
		t.Fatalf("unanswered confirmed gig = %+v, want waits", e)
	}
	want(t, anna.do("PUT", "/api/planner/events/"+itoa(gig.ID)+"/state", map[string]any{"state": "geschrapt", "rev": gig.Rev}, nil), 200)
	if e := next(); e.ID == gig.ID && e.Waits {
		t.Fatalf("a geschrapt gig still waits: %+v", e)
	}
}

// An appointment that has started no longer asks Kom je? (S60): from its
// start until the end of its window Straks says since when it is under way;
// after the window it leaves Straks for the next date. An event without a
// start time or a day part with a usual start never counts as begun.
func TestStartAppointmentBegun(t *testing.T) {
	at := func(hm string) time.Time {
		x, err := time.ParseInLocation("2006-01-02 15:04", "2026-12-23 "+hm, time.Local)
		if err != nil {
			t.Fatal(err)
		}
		return x
	}
	ev := func(part, start string) store.MyEvent {
		return store.MyEvent{ID: 7, Day: "2026-12-23", Part: part, Kind: "repetitie", Start: start, Band: "De Wolven", Slug: "de-wolven", State: "bevestigd", Tier: store.TierLid, Waits: true}
	}
	cases := []struct {
		name, part, start, now string
		keep, waits            bool
		since                  string
	}{
		{"before its start", "avond", "20:00", "19:00", true, true, ""},
		{"at its start", "avond", "20:00", "20:00", true, false, "20:00"},
		{"under way", "avond", "20:00", "23:30", true, false, "20:00"},
		{"its day part's start", "avond", "", "21:15", true, false, "20:00"},
		{"over: four hours after its start", "middag", "14:00", "18:00", false, false, ""},
		{"no start, no part: never begun", "", "", "23:00", true, true, ""},
	}
	for _, c := range cases {
		e := ev(c.part, c.start)
		keep := nextNow(&e, at(c.now))
		if keep != c.keep || e.Waits != c.waits || e.Since != c.since {
			t.Errorf("%s: keep %v waits %v since %q, want %v %v %q", c.name, keep, e.Waits, e.Since, c.keep, c.waits, c.since)
		}
	}
	// Another day is untouched.
	e := ev("avond", "20:00")
	e.Day = "2026-12-24"
	if !nextNow(&e, at("23:00")) || !e.Waits || e.Since != "" {
		t.Errorf("tomorrow = %+v", e)
	}
	// Begin hier does not ask a date that has started either.
	f := store.BeginFacts{Tier: store.TierLid, Ask: &store.BeginAsk{Event: 7, Kind: "repetitie", Day: "2026-12-23", Part: "avond", Start: "20:00", State: "bevestigd"}}
	if row, ok := beginAnswer(f, at("19:00"), 8); !ok || row.Details == nil {
		t.Fatalf("before the start Begin hier asks: %+v %v", row, ok)
	}
	if row, ok := beginAnswer(f, at("20:30"), 8); ok && row.Details != nil {
		t.Fatalf("under way Begin hier still asks: %+v", row)
	}
	// The Kop says since when, not "Vandaag 20:00".
	s := &server{}
	u := ev("avond", "20:00")
	nextNow(&u, at("20:30"))
	out := &startOut{Shape: "full", Next: []store.MyEvent{u}}
	if got := s.startSummary(out, at("20:30"), nil)["text"]; !strings.HasPrefix(got, "Sinds 20:00 repeteer je met De Wolven.") {
		t.Fatalf("Kop = %q", got)
	}
}

// A gig under way no longer asks Klaar voor vandaag? on Straks (S63): once
// it has begun the readiness of its set is moot; before, it shows.
func TestStartReadyStopsOnceBegun(t *testing.T) {
	now, err := time.ParseInLocation("2006-01-02 15:04", "2026-12-23 21:00", time.Local)
	if err != nil {
		t.Fatal(err)
	}
	gig := store.MyEvent{ID: 7, Day: "2026-12-23", Part: "avond", Kind: "optreden", Start: "22:00", Slug: "de-wolven", State: "bevestigd", Tier: store.TierLid}
	if !startReadyFor(gig, now) {
		t.Fatal("before its start the gig shows Klaar voor")
	}
	gig.Start = "20:00"
	nextNow(&gig, now)
	if startReadyFor(gig, now) {
		t.Fatal("a gig under way still shows Klaar voor vandaag?")
	}
}

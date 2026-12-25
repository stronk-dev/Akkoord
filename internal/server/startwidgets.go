package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The start page as widgets (UX §4af) on weighted tiles under a day ribbon
// (UX §4ag). The providers in start.go read every list through the band's own
// routes, so each band's tier gates hold; the composer here only decides
// which widgets the person gets, how urgent each is and in what order. The
// browser (tiling.ts) turns that order into space for its width.
//
// Urgency bands, never a fine score, so the page does not reshuffle between
// reloads: 1 Nu, 2 Binnenkort, 3 Wacht op je, 4 Rustig. Order (UX §4af, *What
// waits for you comes first*): Nu; then what holds something only you can do
// (Mine: your answer, a vote, Begin hier, your next step in Muziek maken,
// Gemist with news, Te doen; a newcomer's Begin hier and the line that
// explains the band before those); then the rest; inside each by band, base
// priority, nearest date, catalogue order. A tile with nothing for you never
// goes above one that has something. Pins reorder only inside Rustig; a
// hidden widget comes back when it is Nu. Nothing is learned from use.

const (
	uNu = 1 + iota
	uSoon
	uWaits
	uCalm
)

// ribbonDays: the day ribbon's length (14 at 1440; a phone shows the first 7).
const ribbonDays = 14

// startDecl declares one widget of the catalogue (UX §4af, *The catalogue*).
type startDecl struct {
	ID       string
	Base     int      // 1 (highest) to 9
	Sizes    []string // lead, wide, card, row
	Fill     string   // what it holds, for its minimum footprint (tiling.ts)
	Hideable bool
	Empty    string // "hide", or the reason an empty state stays
}

// startCatalogue: the widgets built so far, in catalogue order (the last tie-break).
var startCatalogue = []startDecl{
	{ID: "live", Base: 1, Sizes: []string{"lead", "wide", "card"}, Fill: "rows", Hideable: true, Empty: "hide"},
	{ID: "beheer", Base: 2, Sizes: []string{"row", "card"}, Fill: "rows", Empty: "admin: Niets wacht op je"},
	{ID: "mediation", Base: 2, Sizes: []string{"row", "card"}, Fill: "rows", Empty: "hide"},
	{ID: "begin", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "rows", Empty: "hide"},
	{ID: "begin_host", Base: 2, Sizes: []string{"lead", "wide"}, Fill: "rows", Empty: "hide"},
	{ID: "begin_noband", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "rows", Empty: "hide"},
	{ID: "learn", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "checks", Hideable: true, Empty: "hide"},
	{ID: "straks", Base: 2, Sizes: []string{"lead", "wide", "card"}, Hideable: true, Empty: "lid: Nog niets gepland"},
	{ID: "gigs", Base: 1, Sizes: []string{"lead", "wide"}, Hideable: true, Empty: "aanhang: Nog geen optreden gepland"},
	{ID: "decide", Base: 2, Sizes: []string{"wide", "card", "row"}, Fill: "rows", Empty: "hide"},
	{ID: "todo", Base: 3, Sizes: []string{"wide"}, Fill: "rows", Empty: "hide"},
	{ID: "chat", Base: 3, Sizes: []string{"card", "row"}, Fill: "quote", Hideable: true, Empty: "hide"},
	{ID: "practise", Base: 3, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "takes", Base: 4, Sizes: []string{"card", "wide"}, Hideable: true, Empty: "hide"},
	{ID: "afscheid", Base: 4, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "coach", Base: 2, Sizes: []string{"wide", "card"}, Fill: "rows", Hideable: true, Empty: "hide"},
	{ID: "missed", Base: 5, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "demo", Base: 5, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "card", Base: 5, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "join", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "buttons", Empty: "always"},
	{ID: "account", Base: 6, Sizes: []string{"row", "card"}, Fill: "rows", Hideable: true, Empty: "hide"},
	{ID: "quick", Base: 8, Sizes: []string{"row"}, Fill: "buttons", Hideable: true, Empty: "never"},
	{ID: "jubilee", Base: 9, Sizes: []string{"row"}, Hideable: true, Empty: "hide"},
}

type startKop struct {
	Welcome string `json:"welcome,omitempty"`
	Steps   int    `json:"steps,omitempty"`
	Learn   bool   `json:"learn,omitempty"` // A2 M47: the Kop names the leerlijst beside the count
	Title   string `json:"title,omitempty"` // "" = Vandaag; a newcomer: Welkom in {band}
	Text    string `json:"text"`
	Context string `json:"context"`
	Kind    string `json:"kind"`
	Urgent  bool   `json:"urgent"` // something is Nu: the headline is larger
}

// startDay: one event on the day ribbon, with its shape (gig, reh, ask, jam, other).
type startDay struct {
	store.MyEvent
	Mark string `json:"mark"`
}

// startChat: a channel or private conversation with unread messages.
type startChat struct {
	Slug    string `json:"slug"`
	Band    string `json:"band"`
	Title   string `json:"title"`
	By      string `json:"by,omitempty"`
	Line    string `json:"line,omitempty"`
	Unread  int    `json:"unread"`
	At      int64  `json:"at"`
	Href    string `json:"href"`
	Aanhang bool   `json:"aanhang,omitempty"`
}

type startWidget struct {
	ID       string   `json:"id"`
	U        int      `json:"u"`
	B        int      `json:"b"`
	D        int      `json:"d"` // days to its date, 99 without one
	Fill     string   `json:"fill,omitempty"`
	Sizes    []string `json:"sizes"`
	Hideable bool     `json:"hideable,omitempty"`
	Hidden   bool     `json:"hidden,omitempty"` // hidden by the person, back because it is Nu
	Pinned   bool     `json:"pinned,omitempty"`
	// Mine: it holds something only you can do (UX §4af); it goes above
	// every widget that does not, after Nu. R: the rank the order starts
	// with (0 an appointment under way, 1 Nu, 2 a newcomer's week, 3 yours,
	// 4 the rest; see rank).
	Mine  bool `json:"mine,omitempty"`
	R     int  `json:"r"`
	week  bool
	appt  bool
	Band  string `json:"band,omitempty"`
	Data  any    `json:"data,omitempty"`
	order int
}

// startPrefs: hide and pin, per account (synced settings, key "start").
type startPrefs struct {
	Hidden []string `json:"hidden"`
	Pinned []string `json:"pinned"`
}

type startFacts struct {
	now        time.Time
	tab        string
	full       []store.MyBand
	admin      bool
	accountAge time.Duration
	jubilee    *startJubileeData
	prefs      startPrefs
}

type startJubileeData struct {
	Slug string `json:"slug"`
	Text string `json:"text"`
	Line string `json:"line"`
}

// startDays: whole days from today to day (negative in the past, 99 when unreadable).
func startDays(day string, now time.Time) int {
	d, err := time.ParseInLocation("2006-01-02", day, now.Location())
	if err != nil {
		return 99
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	return int((d.Sub(today).Hours() + 12) / 24)
}

// ribbonMark: the shape of an event on the ribbon; the words go with it.
func ribbonMark(e store.MyEvent) string {
	switch {
	case e.Source == "invaller", e.State == "voorstel", e.State == "optie":
		return "ask"
	case e.Source == "scene":
		return "jam"
	case e.Kind == "optreden":
		return "gig"
	case e.Kind == "repetitie":
		return "reh"
	}
	return "other"
}

// firstLine: the first line of a message, at most 120 characters.
func firstLine(s string) string {
	s, _, _ = strings.Cut(strings.TrimSpace(s), "\n")
	if r := []rune(s); len(r) > 120 {
		return strings.TrimSpace(string(r[:119])) + "…"
	}
	return s
}

// soon: the urgency of something with a date d days away.
func soon(d int) int {
	switch {
	case d <= 1:
		return uNu
	case d <= 7:
		return uSoon
	}
	return uCalm
}

// composeStart fills the Kop and the widgets from what the providers found.
func (s *server) composeStart(r *http.Request, out *startOut, f startFacts) {
	out.Kop = startKop{Text: out.Summary["text"], Context: out.Context, Kind: out.Summary["kind"]}
	out.Widgets = composeWidgets(out, f)
	for _, w := range out.Widgets {
		out.Kop.Urgent = out.Kop.Urgent || w.U == uNu
	}
}

// beginData: what the client draws of one Begin hier list.
func beginData(bg *startBegin) map[string]any {
	return map[string]any{"kind": bg.Kind, "band": bg.Band, "slug": bg.Slug, "rows": bg.Rows,
		"total": bg.Total, "done": bg.Done, "open": bg.Open, "klaar": bg.Klaar, "new": bg.New}
}

// composeWidgets: pure, from the page's data and facts to the ordered widgets.
func composeWidgets(out *startOut, f startFacts) []startWidget {
	decl := map[string]int{}
	for i, d := range startCatalogue {
		decl[d.ID] = i
	}
	var ws []startWidget
	// add returns the widget's index (ws grows, so never keep a pointer).
	add := func(id string, u, d int, data any) int {
		c := startCatalogue[decl[id]]
		ws = append(ws, startWidget{ID: id, U: u, B: c.Base, D: d, Fill: c.Fill, Sizes: c.Sizes, Hideable: c.Hideable, Data: data, order: decl[id]})
		return len(ws) - 1
	}
	mine := func(i int) { ws[i].Mine = true }
	playing := out.Shape == "full" || out.Shape == "mixed"

	for _, role := range out.Roles {
		switch role.Role {
		case "admin":
			u := uWaits
			if out.attention {
				u = uNu
			} else if role.Calm {
				u = uCalm
			}
			mine(add("beheer", u, 99, role))
		case "mediator":
			mine(add("mediation", uWaits, 99, role))
		}
	}
	// Nu live: the band's stream is running now (LIVE.md, The band's own
	// members). Always Nu, so it comes back even when hidden.
	if len(out.live) > 0 {
		add("live", uNu, 0, map[string]any{"streams": out.live})
	}
	learn, straks := -1, -1
	if l := out.Learn; l != nil {
		d := 99
		if l.Day != "" {
			d = startDays(l.Day, f.now)
		}
		u := uSoon
		if d <= 3 {
			u = uNu
		}
		learn = add("learn", u, d, l)
		mine(learn)
	}
	if playing {
		if len(out.Next) > 0 {
			d := startDays(out.Next[0].Day, f.now)
			data := map[string]any{"next": out.Next}
			if out.ready != nil {
				data["ready"] = out.ready
			}
			if out.waiting != nil {
				data["waiting"] = out.waiting
			}
			if len(out.regel) > 0 {
				data["regel"] = out.regel
			}
			if out.night != nil {
				data["night"] = out.night
			}
			if out.money != nil {
				data["money"] = out.money
			}
			straks = add("straks", soon(d), d, data)
		} else if out.Shape == "full" || out.night != nil || out.money != nil {
			data := map[string]any{"next": []store.MyEvent{}}
			if out.night != nil {
				data["night"] = out.night
			}
			if out.money != nil {
				data["money"] = out.money
			}
			add("straks", uCalm, 99, data)
		}
	}
	if out.Shape == "aanhang" || out.Shape == "mixed" && len(out.Gigs) > 0 {
		if len(out.Gigs) > 0 {
			d := startDays(out.Gigs[0].Day, f.now)
			add("gigs", soon(d), d, map[string]any{"gigs": out.Gigs})
		} else {
			add("gigs", uCalm, 99, map[string]any{"gigs": []startGig{}})
		}
	}

	// Begin hier (startbegin.go): the tab band's list for this membership's
	// role, above Te doen and Voor jou. Binnenkort in someone's first weeks
	// or while it asks for an answer on a date (undated, so a dated leerlijst
	// stays first), else Wacht op je while a row is open; Klaar is Rustig.
	rest := composeBegin(out, out.Todo)
	beginAsks := false
	if bg := out.Begin; bg != nil {
		u, d := uCalm, 99
		if bg.Open > 0 {
			u = uWaits
			if bg.New {
				u = uSoon
			}
		}
		for _, t := range bg.Rows {
			if !t.Done && t.Kind == "begin_planner" && t.Details != nil && t.Details.Day != "" {
				beginAsks, u = true, uSoon
			}
		}
		i := add("begin", u, d, beginData(bg))
		if bg.Open > 0 {
			mine(i)
		}
		// Someone new in the band: Begin hier and their leerlijst are that first week.
		ws[i].week = bg.New && bg.Open > 0
		if learn >= 0 && bg.newcomer() {
			ws[learn].week = true
		}
	}
	// The lists without a band: an organiser's evening, an account in no band.
	for _, bg := range out.BeginMore {
		u := uWaits
		if bg.Klaar {
			u = uCalm
		}
		i := add("begin_"+bg.Kind, u, 99, beginData(bg))
		if bg.Open > 0 {
			mine(i)
		}
	}
	// Straks is yours while the next date needs your answer, unless Begin hier
	// already asks it (one place per question).
	if straks >= 0 && out.Next[0].Waits && !beginAsks {
		mine(straks)
	}
	// On the day of an appointment you are in, from three hours before until
	// it ends, Straks (its Setlijst, then Podium) is the most urgent thing for
	// you: first, above Beslissen and the Spoor (UX §4af).
	if straks >= 0 && inAppointment(out.Next, f.now) {
		mine(straks)
		ws[straks].appt = true
	}
	// Te doen splits into Beslissen and Voor jou. Messages have their own count.
	var decide, account, todo []startTodo
	for _, t := range rest {
		switch {
		case t.Kind == "vote" || t.Decide && t.Kind != "ask":
			decide = append(decide, t)
		case t.Group == "" && accountKind[t.Kind]:
			account = append(account, t)
		default:
			todo = append(todo, t)
		}
	}
	if len(decide) > 0 {
		mine(add("decide", uSoon, 99, map[string]any{"rows": decide}))
	}
	if len(todo) > 0 {
		mine(add("todo", uWaits, 99, map[string]any{"rows": todo}))
	}
	if len(out.chats) > 0 {
		// Rows may fold several channels together. Count individual messages,
		// including all fan bands, before taking the two most recent previews.
		count := 0
		var fans []startChat
		for _, c := range out.chats {
			count += c.Unread
			if c.Aanhang {
				fans = append(fans, startChat{Slug: c.Slug, Band: c.Band, Unread: c.Unread, Href: c.Href})
			}
		}
		// The latest unread message first; the second is the tile's other face.
		previews := append([]startChat{}, out.chats...)
		sort.SliceStable(previews, func(i, j int) bool { return previews[i].At > previews[j].At })
		if len(previews) > 2 {
			previews = previews[:2]
		}
		add("chat", uSoon, 99, map[string]any{"count": count, "rows": out.chatRows, "fans": fans, "channel": out.Channel, "previews": previews})
	}
	// One answer to "wat moet ik nog oefenen?": with a Leerlijst open, its
	// tile counts the own items too and links to the same list.
	// Another band's Leerlijst (W33) does not count the tab band's own items: they keep their tile.
	if len(out.Practice) > 0 && (out.Learn == nil || out.Learn.Slug != f.tab) {
		add("practise", uCalm, 99, map[string]any{"items": out.Practice})
	}
	if (out.Shape == "aanhang" || out.Shape == "mixed") && out.NewTakes != nil && out.NewTakes.Count > 0 {
		add("takes", uCalm, 99, out.NewTakes)
	}
	// Coaching (DESIGN §10.2 "Coach"): every band the person coaches in one
	// tile, with what is new and its next date.
	coached := map[string]bool{}
	if len(out.Coach) > 0 {
		d, news := 99, false
		for _, c := range out.Coach {
			coached[c.Slug] = true
			news = news || c.New > 0
			if c.Day != "" && startDays(c.Day, f.now) < d {
				d = startDays(c.Day, f.now)
			}
		}
		u := soon(d)
		if news && u > uWaits {
			u = uWaits
		}
		// The coached bands are the coach's own work: the tile is theirs even
		// without news, so a band's loop never pushes it below the fold.
		mine(add("coach", u, d, map[string]any{"rows": out.Coach}))
	}
	if playing {
		var others []startMissed
		n := out.missedHere
		if coached[f.tab] { // the coach tile already counts it
			n = 0
		}
		here := n
		for _, m := range out.Missed {
			if m.Count > 0 && !coached[m.Slug] {
				others = append(others, m)
				n += m.Count
			}
		}
		if n > 0 {
			// Gemist only shows with news, and news is yours to read: Wacht op je.
			mine(add("missed", uWaits, 99, map[string]any{"here": here, "others": others}))
		}
	}
	if h := out.Home; h != nil {
		mine(add("join", uSoon, 99, map[string]any{"prikbord": h.Prikbord}))
		if h.Card != nil {
			add("card", uCalm, 99, h.Card)
			mine(add("demo", uCalm, 99, h.Card))
		}
		if h.Afscheid != nil {
			u := uCalm
			if d := startDays(h.Afscheid.Since, f.now); d >= -30 {
				u = uSoon
			}
			add("afscheid", u, 99, h.Afscheid)
		}
	}
	if len(account) > 0 {
		// Waiting for the first 14 days, then quiet. Never Nu: a chore of the
		// account must not push a gig or a vote down (UX §4af, *Why it reads as barebones*).
		u := uCalm
		if f.accountAge < 14*24*time.Hour {
			u = uWaits
		}
		i := add("account", u, 99, map[string]any{"rows": account})
		// A recovery phrase not yet written down is yours while it waits (only
		// you can); with Begin hier it is part of that first week.
		for _, t := range account {
			if t.Kind == "recovery" && u == uWaits {
				mine(i)
				ws[i].week = out.Begin.newcomer()
			}
		}
	}
	if len(f.full) > 0 {
		add("quick", uCalm, 99, map[string]any{"buttons": []map[string]string{
			{"id": "record", "label": "Opnemen", "icon": "mic", "href": "/opnames?microfoon=1"},
			// An evening the planner did not have, such as a jam (K27 step 2): opens Avond vastleggen in Agenda → Geweest.
			{"id": "night", "label": "Avond vastleggen", "icon": "plus", "href": "/agenda/geweest?vastleggen=1"},
			{"id": "availability", "label": "Beschikbaarheid", "icon": "calendar", "href": "/planner"},
			{"id": "practise", "label": "Oefenen", "icon": "repeat", "href": "/oefenen"},
		}})
	}
	if f.jubilee != nil {
		add("jubilee", uCalm, 0, f.jubilee)
	}
	// Muziek maken (startloop.go) is not on Vandaag: the band's loop is the
	// band's state, so it lives on Band → Overzicht (bandoverzicht.go). What
	// waits for the member has its own widgets here (Te doen, Stemmen, Oefenen).
	return arrange(ws, f.prefs)
}

// rank: Nu live first, while the band's stream runs; then an appointment
// under way (Straks from three hours before); then Nu; then a newcomer's week (Begin hier, their leerlijst and the line
// that explains the band); then what is yours; then the rest (UX §4af).
func rank(w startWidget) int {
	switch {
	case w.ID == "live": // what happens right now, above even the evening it is part of (S58)
		return -1
	case w.ID == "demo": // first action for a musician without a band
		return 0
	case w.appt:
		return 0
	case w.U == uNu:
		return 1
	case w.week:
		return 2
	case w.Mine:
		return 3
	}
	return 4
}

// apptBefore, apptLength: the window in which an appointment is the person's
// most urgent thing. An event has no end time; it runs apptLength from its
// start (its own, else its day part's).
const (
	apptBefore = 3 * time.Hour
	apptLength = 4 * time.Hour
)

// inAppointment: one of the next events (a lid's or invaller's own, not
// cancelled) is today and now falls in its window.
func inAppointment(next []store.MyEvent, now time.Time) bool {
	for _, e := range next {
		if e.State == "geschrapt" || e.Tier != "" && e.Tier != store.TierLid && e.Tier != store.TierInvaller {
			continue
		}
		if startDays(e.Day, now) != 0 {
			continue
		}
		at := store.EventStart(e.Day, e.Part, e.Start)
		if e.Start == "" && e.Part == "" {
			at = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Add(apptBefore)
		}
		if !now.Before(at.Add(-apptBefore)) && now.Before(at.Add(apptLength)) {
			return true
		}
	}
	return false
}

// begunAt: when an appointment of today began, for one with a known start
// (its own, or its day part's usual one); false for another day or without one.
func begunAt(day, part, start string, now time.Time) (time.Time, bool) {
	if startDays(day, now) != 0 {
		return time.Time{}, false
	}
	at := store.EventStart(day, part, start)
	if start == "" && at.Hour() == 0 && at.Minute() == 0 {
		return time.Time{}, false // no time to go by: it asks all day
	}
	return at, !now.Before(at)
}

// nextNow fits an event to the moment for Straks (S60). Once it has begun
// nobody is asked Kom je? any more (the day sheet still takes an answer):
// Waits goes and Since says when it began, until the end of its window
// (apptLength). After that it is over and leaves Straks (keep false); the
// evening itself is one tap on via Net geweest or the ribbon.
func nextNow(e *store.MyEvent, now time.Time) (keep bool) {
	at, ok := begunAt(e.Day, e.Part, e.Start, now)
	if !ok {
		return true
	}
	e.Waits = false
	if !now.Before(at.Add(apptLength)) {
		return false
	}
	e.Since = at.Format("15:04")
	return true
}

// startReadyFor: Straks shows Klaar voor {dag}? for a lid's or invaller's
// own band gig within a week, until it begins (S63: under way the set's
// readiness is moot and nothing asks about the date any more).
func startReadyFor(e store.MyEvent, now time.Time) bool {
	return e.Source == "" && e.Kind == "optreden" && store.Full(e.Tier) && startDays(e.Day, now) <= 7 && e.Since == ""
}

// accountKind: the rows of Voor jou (the account's own chores).
var accountKind = map[string]bool{"recovery": true, "signin": true, "mail": true, "spotify": true}

// arrange applies hide and pin, then the composer order.
func arrange(ws []startWidget, p startPrefs) []startWidget {
	has := func(list []string, id string) bool {
		for _, x := range list {
			if x == id {
				return true
			}
		}
		return false
	}
	out := ws[:0]
	for _, w := range ws {
		if w.Hideable && has(p.Hidden, w.ID) {
			if w.U != uNu {
				continue
			}
			w.Hidden = true
		}
		w.Pinned = w.U == uCalm && has(p.Pinned, w.ID)
		w.R = rank(w)
		out = append(out, w)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if ra, rb := rank(a), rank(b); ra != rb {
			return ra < rb
		}
		if a.U != b.U {
			return a.U < b.U
		}
		if a.Pinned != b.Pinned {
			return a.Pinned
		}
		if a.B != b.B {
			return a.B < b.B
		}
		if a.D != b.D {
			return a.D < b.D
		}
		return a.order < b.order
	})
	return out
}

// accountAge: how long the account exists (0 when unknown: treated as new).
func (s *server) accountAge(r *http.Request, acct int64, now time.Time) time.Duration {
	var at int64
	if s.st.DB.QueryRowContext(r.Context(), `SELECT created_at FROM accounts WHERE id = ?`, acct).Scan(&at) != nil {
		return 0
	}
	return now.Sub(time.Unix(at, 0))
}

// startPrefs: the person's hidden and pinned widgets from the synced settings.
func (s *server) startPrefs(r *http.Request, acct int64) startPrefs {
	var p struct {
		Start startPrefs `json:"start"`
	}
	if doc, err := s.st.MemberSettings(r.Context(), acct); err == nil {
		json.Unmarshal(doc.Settings, &p)
	}
	return p.Start
}

// startJubilee: only on the day, only from what Akkoord knows: the person's
// membership of a band where they play (its row's start) and the band's own
// start in Akkoord. No birthdays: Akkoord does not ask for one.
func (s *server) startJubilee(r *http.Request, acct int64, now time.Time) *startJubileeData {
	rows, err := s.st.DB.QueryContext(r.Context(), `SELECT w.slug, w.name, m.created_at, w.created_at FROM members m
		JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') ORDER BY m.created_at`, acct)
	if err != nil {
		return nil
	}
	defer rows.Close()
	years := func(at int64) int {
		t := time.Unix(at, 0).In(now.Location())
		if t.Month() != now.Month() || t.Day() != now.Day() {
			return 0
		}
		return now.Year() - t.Year()
	}
	for rows.Next() {
		var slug, name string
		var joined, started int64
		if rows.Scan(&slug, &name, &joined, &started) != nil {
			continue
		}
		since := time.Unix(joined, 0).In(now.Location())
		if n := years(joined); n > 0 {
			return &startJubileeData{Slug: slug, Text: fmt.Sprintf("%s in %s", plural(n, "jaar", "jaar"), name),
				Line: fmt.Sprintf("sinds %d %s %d", since.Day(), startMonth[since.Month()-1], since.Year())}
		}
		if n := years(started); n > 0 {
			return &startJubileeData{Slug: slug, Text: fmt.Sprintf("%s %s in Akkoord", name, plural(n, "jaar", "jaar")),
				Line: "vandaag jarig in Akkoord"}
		}
	}
	return nil
}

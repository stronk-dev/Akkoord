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
// reloads: 1 Nu, 2 Binnenkort, 3 Wacht op je, 4 Rustig. Order: band, base
// priority, nearest date, catalogue order. Pins reorder only inside Rustig;
// a hidden widget comes back when it is Nu. Nothing is learned from use.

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
	{ID: "beheer", Base: 2, Sizes: []string{"row", "card"}, Fill: "rows", Empty: "hide"},
	{ID: "mediation", Base: 2, Sizes: []string{"row", "card"}, Fill: "rows", Empty: "hide"},
	{ID: "begin", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "rows", Empty: "hide"},
	{ID: "learn", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "checks", Hideable: true, Empty: "hide"},
	{ID: "straks", Base: 2, Sizes: []string{"lead", "wide", "card"}, Hideable: true, Empty: "lid: Nog niets gepland"},
	{ID: "gigs", Base: 1, Sizes: []string{"lead", "wide"}, Hideable: true, Empty: "aanhang: Nog geen optreden gepland"},
	{ID: "decide", Base: 2, Sizes: []string{"wide", "card", "row"}, Fill: "rows", Empty: "hide"},
	{ID: "todo", Base: 3, Sizes: []string{"wide"}, Fill: "rows", Empty: "hide"},
	{ID: "chat", Base: 3, Sizes: []string{"card", "row"}, Fill: "quote", Hideable: true, Empty: "hide"},
	{ID: "practise", Base: 3, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "loop", Base: 4, Sizes: []string{"wide"}, Fill: "track", Hideable: true, Empty: "hide"},
	{ID: "takes", Base: 4, Sizes: []string{"card", "wide"}, Hideable: true, Empty: "hide"},
	{ID: "afscheid", Base: 4, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "missed", Base: 5, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "card", Base: 5, Sizes: []string{"card"}, Hideable: true, Empty: "hide"},
	{ID: "join", Base: 1, Sizes: []string{"lead", "wide"}, Fill: "buttons", Empty: "always"},
	{ID: "account", Base: 6, Sizes: []string{"row", "card"}, Fill: "rows", Hideable: true, Empty: "hide"},
	{ID: "quick", Base: 8, Sizes: []string{"row"}, Fill: "buttons", Hideable: true, Empty: "never"},
	{ID: "jubilee", Base: 9, Sizes: []string{"row"}, Hideable: true, Empty: "hide"},
}

type startKop struct {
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

// startChat: an unread channel, for the Kanaal widget's preview line.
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
	Band     string   `json:"band,omitempty"`
	Data     any      `json:"data,omitempty"`
	order    int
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

// composeWidgets: pure, from the page's data and facts to the ordered widgets.
func composeWidgets(out *startOut, f startFacts) []startWidget {
	decl := map[string]int{}
	for i, d := range startCatalogue {
		decl[d.ID] = i
	}
	var ws []startWidget
	add := func(id string, u, d int, data any) {
		c := startCatalogue[decl[id]]
		ws = append(ws, startWidget{ID: id, U: u, B: c.Base, D: d, Fill: c.Fill, Sizes: c.Sizes, Hideable: c.Hideable, Data: data, order: decl[id]})
	}
	playing := out.Shape == "full" || out.Shape == "mixed"

	for _, role := range out.Roles {
		switch role.Role {
		case "admin":
			u := uWaits
			if out.attention {
				u = uNu
			}
			add("beheer", u, 99, role)
		case "mediator":
			add("mediation", uWaits, 99, role)
		}
	}
	if l := out.Learn; l != nil {
		d := 99
		if l.Day != "" {
			d = startDays(l.Day, f.now)
		}
		u := uSoon
		if d <= 3 {
			u = uNu
		}
		add("learn", u, d, l)
	}
	if playing {
		if len(out.Next) > 0 {
			d := startDays(out.Next[0].Day, f.now)
			data := map[string]any{"next": out.Next}
			if out.ready != nil {
				data["ready"] = out.ready
			}
			add("straks", soon(d), d, data)
		} else if out.Shape == "full" {
			add("straks", uCalm, 99, map[string]any{"next": []store.MyEvent{}})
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

	// Begin hier: a newcomer's or a founder's rows, above Te doen and Voor jou.
	begin, rest, sameTake := composeBegin(out, out.Todo)
	if len(begin) > 0 {
		add("begin", uSoon, 99, map[string]any{"kind": out.Begin.Kind, "band": out.Begin.Band, "rows": begin})
	}
	// Te doen splits into Beslissen, Kanaal and Voor jou; the rest stays.
	var decide, chat, account, todo []startTodo
	for _, t := range rest {
		switch {
		case t.Kind == "chat":
			chat = append(chat, t)
		case t.Kind == "vote" || t.Decide && t.Kind != "ask":
			decide = append(decide, t)
		case t.Group == "" && accountKind[t.Kind]:
			account = append(account, t)
		default:
			todo = append(todo, t)
		}
	}
	if len(decide) > 0 {
		add("decide", uSoon, 99, map[string]any{"rows": decide})
	}
	if len(todo) > 0 {
		add("todo", uWaits, 99, map[string]any{"rows": todo})
	}
	if len(chat) > 0 || out.Channel != nil && out.Channel.Count > 0 {
		// The latest unread message first; the second is the tile's other face.
		previews := append([]startChat{}, out.chats...)
		sort.SliceStable(previews, func(i, j int) bool { return previews[i].At > previews[j].At })
		if len(previews) > 2 {
			previews = previews[:2]
		}
		add("chat", uSoon, 99, map[string]any{"rows": chat, "channel": out.Channel, "previews": previews})
	}
	// One answer to "wat moet ik nog oefenen?": with a Leerlijst open, its
	// tile counts the own items too and links to the same list.
	if len(out.Practice) > 0 && out.Learn == nil {
		add("practise", uCalm, 99, map[string]any{"items": out.Practice})
	}
	if out.NewTakes != nil && out.NewTakes.Count > 0 && !(sameTake && out.NewTakes.Count == 1) {
		add("takes", uCalm, 99, out.NewTakes)
	}
	if playing {
		var others []startMissed
		n := out.missedHere
		for _, m := range out.Missed {
			if m.Count > 0 {
				others = append(others, m)
				n += m.Count
			}
		}
		if n > 0 {
			add("missed", uCalm, 99, map[string]any{"here": out.missedHere, "others": others})
		}
	}
	if h := out.Home; h != nil {
		add("join", uSoon, 99, map[string]any{"prikbord": h.Prikbord, "wanted": h.Wanted})
		if h.Card != nil {
			add("card", uCalm, 99, h.Card)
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
		add("account", u, 99, map[string]any{"rows": account})
	}
	if len(f.full) > 0 {
		add("quick", uCalm, 99, map[string]any{"buttons": []map[string]string{
			{"id": "record", "label": "Opnemen", "icon": "mic", "href": "/opnames?microfoon=1"},
			// An evening the planner did not have, such as a jam (K27 step 2): opens Avond vastleggen in Momenten.
			{"id": "night", "label": "Avond vastleggen", "icon": "plus", "href": "/opnames?tab=momenten&vastleggen=1"},
			{"id": "availability", "label": "Beschikbaarheid", "icon": "calendar", "href": "/planner"},
			{"id": "practise", "label": "Oefenen", "icon": "repeat", "href": "/oefenen"},
		}})
	}
	if f.jubilee != nil {
		add("jubilee", uCalm, 0, f.jubilee)
	}
	// Muziek maken (startloop.go): one tile, the tab's band first, the other
	// bands with activity behind its band switcher. Its call-out skips what a
	// widget on the page already shows; Wacht op je while a band's call-out is
	// an undated action for you, else Rustig (dated things have their own
	// widgets: never Nu or Binnenkort). It replaces Zo staat de band ervoor.
	present := map[string]bool{}
	for _, w := range ws {
		present[w.ID] = true
	}
	if loops := keepLoops(out.Loops, f.tab, len(f.full)); len(loops) > 0 {
		u := uCalm
		for _, l := range loops {
			l.Next = pickLoop(l.cands, present)
			l.Multi = len(loops) > 1
			if l.Next != nil && l.Next.Waits {
				u = uWaits
			}
			if l.Next == nil && l.Calm == nil && l.Mode != "ghost" {
				l.Calm = loopAllDone(l)
			}
			if l.Slug == f.tab && l.Mode != "ghost" {
				out.BandState = nil
			}
		}
		first := loops[0]
		first.Alts = loops[1:]
		add("loop", u, 99, first)
	}
	return arrange(ws, f.prefs)
}

// accountKind: the rows of Voor jou (the account's own chores).
var accountKind = map[string]bool{"recovery": true, "signin": true, "mail": true, "spotify": true, "admin_offer": true}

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
		out = append(out, w)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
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

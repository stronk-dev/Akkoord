package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The start page (UX §4ad, Vandaag): `/` for everyone signed in, now and next
// for the person across all their bands.
//
//	GET /api/me/start → {shape, context, summary, bands, roles, next, todo,
//	                     practice, learn, gigs, new_takes, channel, home, missed}
//
// The existing endpoints stay the source of every list and every action: this
// handler asks them, per band, as the signed-in person (sub), through the same
// gates as a browser call. Each band's own tier rules therefore apply to its
// rows, and a route a tier may not call simply adds nothing. Read-only: it
// marks nothing seen. The tab's band (the /api/b/{slug} prefix, else the
// session's band) is the band of Oefenen, Afronden and Gemist.

func (s *server) startRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/start", s.auth(s.start))
}

// sub: GET path as the person in band slug ("" = no band in the URL),
// through the API's own gates. Returns the status; v is filled on 200.
func (s *server) sub(r *http.Request, slug, path string, v any) int {
	u := path
	if slug != "" {
		u = "/api/b/" + slug + "/" + strings.TrimPrefix(path, "/api/")
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, u, nil)
	if err != nil {
		return 0
	}
	for _, c := range r.Cookies() {
		req.AddCookie(c)
	}
	req.Header.Set("User-Agent", r.UserAgent())
	w := &subWriter{h: http.Header{}}
	s.api.ServeHTTP(w, req)
	if w.code == 0 {
		w.code = http.StatusOK
	}
	if w.code == http.StatusOK && v != nil && json.Unmarshal(w.b.Bytes(), v) != nil {
		return 0
	}
	return w.code
}

type subWriter struct {
	h    http.Header
	b    bytes.Buffer
	code int
}

func (w *subWriter) Header() http.Header { return w.h }
func (w *subWriter) Write(p []byte) (int, error) {
	if w.code == 0 {
		w.code = http.StatusOK
	}
	return w.b.Write(p)
}
func (w *subWriter) WriteHeader(c int) {
	if w.code == 0 {
		w.code = c
	}
}

type startTodo struct {
	Details *startDetails `json:"details,omitempty"`
	Kind    string        `json:"kind"`
	Group   string        `json:"group"` // "" = Voor jou, else the band's slug
	Band    string        `json:"band,omitempty"`
	Decide  bool          `json:"decide,omitempty"`
	Icon    string        `json:"icon"`
	Title   string        `json:"title"`
	Hint    string        `json:"hint,omitempty"`
	Href    string        `json:"href"`
	Vote    *struct {
		Thread int64 `json:"thread"`
	} `json:"vote,omitempty"`
	Ask  *startAsk  `json:"ask,omitempty"`
	RSVP *startRSVP `json:"rsvp,omitempty"`
	rec  int64      // begin_take: the recording it is about (Gemist may show the same one)
	// Begin hier (startbegin.go): the row is done (ticked, at the bottom),
	// the tour chapter that shows how (Hoe?) and the place it explains.
	Done    bool   `json:"done,omitempty"`
	Chapter int    `json:"chapter,omitempty"`
	Place   string `json:"place,omitempty"`
}
type startAsk struct {
	Ask json.RawMessage `json:"ask"`
	May bool            `json:"may"`
}
type startRSVP struct {
	Event int64 `json:"event"`
}
type startRole struct {
	Role string `json:"role"`
	Text string `json:"text"`
	Href string `json:"href"`
	// Counts: what waits, per kind, for the client's own language (the admin line).
	Counts map[string]int `json:"counts,omitempty"`
	Calm   bool           `json:"calm,omitempty"` // nothing waits: the line says so
}
type startGig struct {
	Slug  string `json:"slug"`
	Band  string `json:"band"`
	ID    int64  `json:"id"`
	Day   string `json:"day"`
	Start string `json:"start,omitempty"`
	Place string `json:"place,omitempty"`
	Songs int    `json:"songs,omitempty"`
}
type startPractice struct {
	Title string `json:"title"`
	Hint  string `json:"hint,omitempty"`
	Href  string `json:"href"`
}

// startLearn: a band's Leerlijst while songs on it are open, for the Leren
// voor {gig} tile (UX §4ae, the invaller). Every band the person plays in
// is read, not only the tab's (W33: a dep in a second band); the tile shows
// the list whose gig comes first. The tile counts and links to
// the one list on Oefenen, where the songs are ticked off (UX §4ap). Own: the
// member's own open werklijst items next to it, so one tile answers "wat
// moet ik nog oefenen?".
type startLearn struct {
	Slug  string           `json:"slug"`
	Band  string           `json:"band"`
	Day   string           `json:"day,omitempty"` // the gig it is for (from today on)
	Place string           `json:"place,omitempty"`
	Total int              `json:"total"`
	Done  int              `json:"done"`
	Own   int              `json:"own,omitempty"`
	Items []startLearnItem `json:"items"`
	// Spoor: the Spoor's step this list is (an invaller's Oefenen station),
	// when the leerlijst stands in for the Spoor's tile.
	Spoor string `json:"spoor,omitempty"`
}
type startLearnItem struct {
	Song      int64  `json:"song"`
	Title     string `json:"title"`
	Done      bool   `json:"done"`
	Reference int64  `json:"reference,omitempty"`
}
type startBand struct {
	Slug  string `json:"slug"`
	Name  string `json:"name"`
	Tier  string `json:"tier"`
	Coach bool   `json:"coach,omitempty"` // the coach label on the invaller tier: the head says Coach, not Invaller
}
type startMissed struct {
	Slug  string `json:"slug"`
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// startCoach: one band where the person is a coach (DESIGN §10.2 "Coach";
// the widget "coach", UX §4af): what is new since they last looked (the
// band's Gemist), the newest new take, and the band's next date.
type startCoach struct {
	Slug  string `json:"slug"`
	Band  string `json:"band"`
	New   int    `json:"new"`
	Take  int64  `json:"take,omitempty"`
	Day   string `json:"day,omitempty"`
	Start string `json:"start,omitempty"`
	Kind  string `json:"kind,omitempty"`
	Event int64  `json:"event,omitempty"`
}
type startOut struct {
	Shape    string            `json:"shape"`
	Context  string            `json:"context"`
	Summary  map[string]string `json:"summary"`
	Bands    []startBand       `json:"bands"`
	Roles    []startRole       `json:"roles"`
	Next     []store.MyEvent   `json:"next"`
	Todo     []startTodo       `json:"todo"`
	Practice []startPractice   `json:"practice"`
	Learn    *startLearn       `json:"learn,omitempty"`
	Gigs     []startGig        `json:"gigs"`
	NewTakes *startNewTakes    `json:"new_takes,omitempty"`
	Channel  *struct {
		Slug  string `json:"slug"`
		Band  string `json:"band"`
		Count int    `json:"count"`
		Href  string `json:"href"`
	} `json:"channel,omitempty"`
	Home   *startHome    `json:"home,omitempty"`
	Missed []startMissed `json:"missed"`
	// Coaching (DESIGN §10.2 "Coach"): the bands where the person coaches.
	Coach []startCoach `json:"coach,omitempty"`
	// Begin hier (startbegin.go): the tab band's list for this membership's
	// role; the lists without a band (an organiser's evening, no band); and
	// "Zo staat de band ervoor" for someone who has no roles there yet
	// (Gemist would read empty).
	Begin     *startBegin     `json:"begin,omitempty"`
	BeginMore []*startBegin   `json:"begin_more,omitempty"`
	BandState *startBandState `json:"band_state,omitempty"`
	// The widget page (UX §4af, §4ag): the Kop, the day ribbon and the
	// widgets in composer order. The fields above stay one release for
	// older offline copies.
	Kop     startKop      `json:"kop"`
	Ribbon  []startDay    `json:"ribbon"`
	Widgets []startWidget `json:"widgets"`
	Late    []string      `json:"late,omitempty"` // providers past the deadline

	// Muziek maken (startloop.go): one loop per band where the person plays.
	Loops []*startLoop `json:"-"`

	missedHere int              // Gemist in the tab's band
	waiting    *startWaiting    // Wie antwoordt nog: the next gig the viewer may manage (S97 P1)
	regel      []startRegel     // the regelaar's dates in the coming week (W23)
	agenda     []store.MyEvent  // the account's coming dates (the coach rows' next date)
	proposals  []loopProposal   // the band's open proposals (startBand → startLoop)
	chatRows   []startTodo      // direct and channel links, separate from tasks and their count
	chats      []startChat      // unread senders and message counts before channel folding
	attention  bool             // the server needs its admin now
	ready      *store.Readiness // the band's readiness for Next[0] (a gig within a week)
	live       []startLive      // Nu live: band streams running now that the person may watch
	night      *startNight      // Net geweest: the tab band's last evening (startonehome.go)
	money      *startMoney      // Geld: the viewer's open balance after a gig (startonehome.go)
}

// startLive: one band stream running now (LIVE.md, The band's own members).
type startLive struct {
	ID      int64  `json:"id"`
	Band    string `json:"band"`
	Started int64  `json:"started"` // unix seconds
	Path    string `json:"path"`
}
type startHome struct {
	Card *struct {
		Visible bool     `json:"visible"`
		Lines   []string `json:"lines"`
	} `json:"card,omitempty"`
	Prikbord bool `json:"prikbord,omitempty"`

	Afscheid *struct {
		Band  string `json:"band"`
		Since string `json:"since"`
	} `json:"afscheid,omitempty"`
}

var startDate = map[time.Weekday]string{0: "zo", 1: "ma", 2: "di", 3: "wo", 4: "do", 5: "vr", 6: "za"}
var startMonth = []string{"jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"}

// dayNL: "vandaag", "morgen" or "vr 20 dec" (UX §4ad, Copy).
func dayNL(day string, now time.Time) string {
	d, err := time.ParseInLocation("2006-01-02", day, now.Location())
	if err != nil {
		return day
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	switch int(d.Sub(today).Hours() / 24) {
	case 0:
		return "vandaag"
	case 1:
		return "morgen"
	}
	return fmt.Sprintf("%s %d %s", startDate[d.Weekday()], d.Day(), startMonth[d.Month()-1])
}

var countNL = []string{"Niets", "Eén ding", "Twee dingen", "Drie dingen", "Vier dingen", "Vijf dingen", "Zes dingen", "Zeven dingen", "Acht dingen", "Negen dingen", "Tien dingen"}

func thingsNL(n int) string {
	if n < len(countNL) {
		return countNL[n]
	}
	return fmt.Sprintf("%d dingen", n)
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

// startDeadline bounds the providers of one start page: a provider that is
// not done in time adds nothing and is named in "late" (UX §4af, Performance).
var startDeadline = 2500 * time.Millisecond

// startWorkers: providers run at most this many at a time (SQLite in WAL reads in parallel).
const startWorkers = 4

func (s *server) start(w http.ResponseWriter, r *http.Request) {
	me := member(r)
	now := time.Now()
	today := now.Format("2006-01-02")
	out := startOut{Bands: []startBand{}, Roles: []startRole{}, Next: []store.MyEvent{}, Todo: []startTodo{},
		Practice: []startPractice{}, Gigs: []startGig{}, Missed: []startMissed{}, Ribbon: []startDay{}}

	bands, _ := s.st.Bands(r.Context(), me.Account)
	tab := bandOf(r)
	if tab == "" {
		tab = me.Workspace.Slug
	}
	var full, fans, waiting []store.MyBand
	oudLid := false
	slugOf := map[string]string{} // band name → slug (the crew board names bands)
	for _, b := range bands {
		slugOf[b.Name] = b.Slug
		switch b.Tier {
		case store.TierLid, store.TierInvaller:
			full = append(full, b)
		case store.TierAanhang:
			fans = append(fans, b)
		case store.TierWacht:
			waiting = append(waiting, b)
		case store.TierOudLid:
			oudLid = true
		}
		if b.Tier != store.TierOudLid {
			out.Bands = append(out.Bands, startBand{b.Slug, b.Name, b.Tier, b.Coach})
		}
	}
	switch {
	case len(full) > 0 && len(fans) > 0:
		out.Shape = "mixed"
	case len(full) > 0:
		out.Shape = "full"
	case len(fans) > 0:
		out.Shape = "aanhang"
	case len(waiting) > 0 && !oudLid:
		out.Shape = "wacht"
	default:
		out.Shape = "home"
	}
	// The account's own rows go through a band where the person plays, if any
	// (some personal routes are only a player's), else the tab's band.
	acct := tab
	if len(full) > 0 && !isFull(bands, tab) {
		acct = full[0].Slug
	}
	nameOf := func(slug string) string {
		for _, b := range bands {
			if b.Slug == slug {
				return b.Name
			}
		}
		return slug
	}

	// The providers (UX §4af, the composer): each fills its own part, through
	// the same gates as a browser call; they run concurrently with a deadline
	// and are merged in this fixed order, so the page does not depend on which
	// finished first.
	ctx, cancel := context.WithTimeout(r.Context(), startDeadline)
	defer cancel()
	rc := r.WithContext(ctx)
	type provider struct {
		name string
		run  func(o *startOut)
	}
	var ps []provider
	ps = append(ps, provider{"roles", func(o *startOut) { s.startRoles(rc, acct, o) }})
	ps = append(ps, provider{"account", func(o *startOut) { s.startAccount(rc, acct, bands, waiting, now, o) }})
	ps = append(ps, provider{"crew seats", func(o *startOut) { s.startSeats(rc, me.Account, now, o) }})
	if crewSlug := firstOf(append(append([]store.MyBand{}, full...), fans...)); crewSlug != "" {
		ps = append(ps, provider{"crew", func(o *startOut) { s.startCrew(rc, crewSlug, slugOf, now, o) }})
	}
	ps = append(ps, provider{"agenda", func(o *startOut) {
		if ev, err := s.st.MyAgenda(ctx, me.Account, today, now.AddDate(0, 0, 90).Format("2006-01-02")); err == nil {
			for _, e := range ev {
				if e.State == "geschrapt" {
					continue
				}
				// Begun: no Kom je? any more; past its window it leaves Straks (S60).
				if !nextNow(&e, now) {
					o.agenda = append(o.agenda, e)
					if d := startDays(e.Day, now); d < ribbonDays {
						o.Ribbon = append(o.Ribbon, startDay{MyEvent: e, Mark: ribbonMark(e)})
					}
					continue
				}
				if len(o.Next) < 3 {
					if e.Waits {
						for _, b := range bands {
							if b.Slug == e.Slug {
								e.ReadOnly = s.st.BandStatusOf(ctx, b.ID).State == "readonly"
							}
						}
					}
					o.Next = append(o.Next, e)
				}
				o.agenda = append(o.agenda, e)
				if d := startDays(e.Day, now); d < ribbonDays {
					o.Ribbon = append(o.Ribbon, startDay{MyEvent: e, Mark: ribbonMark(e)})
				}
			}
			coverNext(o.Next, o.agenda)
		}
	}})
	// Per band, with that band's own tier rules; the tab's band last.
	order := append([]store.MyBand{}, full...)
	order = append(order, fans...)
	sort.SliceStable(order, func(i, j int) bool { return order[j].Slug == tab && order[i].Slug != tab })
	for _, b := range order {
		b := b
		ps = append(ps, provider{"band:" + b.Slug, func(o *startOut) {
			if b.Tier == store.TierAanhang {
				s.startFan(rc, b, o, now)
				if b.Slug == tab {
					s.startBegin(rc, b, o, now)
				}
				return
			}
			s.startBand(rc, b, o, now)
			var c struct {
				Items []struct{ Recording int64 } `json:"items"`
			}
			defer func() { // after Gemist was read: the coach's row of this band
				if !b.Coach || b.Tier != store.TierInvaller {
					return
				}
				row := startCoach{Slug: b.Slug, Band: b.Name, New: len(c.Items)}
				for _, it := range c.Items {
					if it.Recording != 0 {
						row.Take = it.Recording
						break
					}
				}
				o.Coach = append(o.Coach, row)
			}()
			if b.Slug != tab {
				o.Learn = s.startLearnOf(rc, b) // Leren voor, for every band (W33)
			}
			if b.Slug == tab {
				s.startPractice(rc, b, o)
				s.startBegin(rc, b, o, now)
				s.startOneHome(rc, b, o, now)
				if s.sub(rc, b.Slug, "/api/catchup", &c) == http.StatusOK {
					o.missedHere = len(c.Items)
				}
			} else if s.sub(rc, b.Slug, "/api/catchup", &c) == http.StatusOK {
				o.Missed = append(o.Missed, startMissed{b.Slug, b.Name, len(c.Items)})
			}
			// Begin hier keeps its listening row next to Gemist: it counts towards
			// the list and ticks itself off once the take is heard (F16).
		}})
	}
	ps = append(ps, provider{"live", func(o *startOut) { s.startLive(rc, me.Account, append(append([]store.MyBand{}, full...), fans...), o) }})
	if out.Shape == "home" {
		ps = append(ps, provider{"home", func(o *startOut) { s.startHome(rc, tab, oudLid, o) }})
	}
	shape := out.Shape
	ps = append(ps, provider{"begin", func(o *startOut) { s.startBeginAccount(rc, shape, o, now) }})
	parts := make([]startOut, len(ps))
	late := make([]bool, len(ps))
	var wg sync.WaitGroup
	sem := make(chan struct{}, startWorkers)
	for i := range ps {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			if ctx.Err() == nil {
				ps[i].run(&parts[i])
			}
			late[i] = ctx.Err() != nil
		}(i)
	}
	wg.Wait()
	for i := range parts {
		if late[i] {
			out.Late = append(out.Late, ps[i].name)
			continue
		}
		out.merge(&parts[i])
	}
	// Klaar voor (U45): the band's readiness for the first commitment when
	// it is one of the band's gigs within a week; computed by the band route
	// (bandoverzicht.go) through the same gates.
	if len(out.Next) > 0 {
		if e := out.Next[0]; startReadyFor(e, now) {
			var k struct {
				Ready *store.Readiness `json:"ready"`
			}
			if s.sub(r, e.Slug, "/api/band/klaar", &k) == http.StatusOK && k.Ready != nil && k.Ready.Event.ID == e.ID {
				out.ready = k.Ready
			}
		}
	}
	out.waiting = s.startWaitingFor(r, out.agenda, now)
	out.regel = s.startRegelFor(r, bands, out.agenda, now)
	coachRows(&out, now)
	// Sub-requests remember their band as this device's: put the tab's back.
	if tab != "" {
		s.sub(r, tab, "/api/bands", nil)
	}

	// ---- the Kop's context line and the summary ----
	switch out.Shape {
	case "home":
		out.Context = "Je zit nu in geen band"
	case "aanhang":
		out.Context = "Aanhang van " + bandNames(fans)
	default:
		if len(full) == 1 && full[0].Tier == store.TierInvaller && len(fans) == 0 {
			out.Context = "Invaller in " + full[0].Name
			if full[0].Coach { // a coach is an invaller with the coach label (tierLabel): never called an invaller
				out.Context = "Coach bij " + full[0].Name
			}
			if until, after := s.invallerUntil(r, full[0].Slug, full[0].Member); until != "" {
				out.Context += " t/m " + dayNL(until, now) + ", daarna " + after
			}
		} else {
			out.Context = bandNames(append(append([]store.MyBand{}, full...), fans...))
		}
	}
	if out.Shape != "home" {
		out.Context = fmt.Sprintf("%s %d %s", startDate[now.Weekday()], now.Day(), startMonth[now.Month()-1]) + " · " + out.Context
	}
	out.Summary = s.startSummary(&out, now, nameOf)
	s.composeStart(r, &out, startFacts{
		now: now, tab: tab, full: full, admin: s.st.IsAdmin(r.Context(), me.Account),
		accountAge: s.accountAge(r, me.Account, now), jubilee: s.startJubilee(r, me.Account, now),
		prefs: s.startPrefs(r, me.Account),
	})
	writeJSON(w, http.StatusOK, out)
}

// merge adds one provider's part to the page, in provider order.
func (o *startOut) merge(p *startOut) {
	o.Roles = append(o.Roles, p.Roles...)
	o.Todo = append(o.Todo, p.Todo...)
	o.Next = append(o.Next, p.Next...)
	o.Ribbon = append(o.Ribbon, p.Ribbon...)
	for _, x := range p.Practice {
		if len(o.Practice) < 3 {
			o.Practice = append(o.Practice, x)
		}
	}
	if p.Learn != nil && (o.Learn == nil || learnFirst(p.Learn, o.Learn)) {
		o.Learn = p.Learn
	}
	o.Gigs = append(o.Gigs, p.Gigs...)
	if p.NewTakes != nil {
		if o.NewTakes == nil {
			o.NewTakes = p.NewTakes
		} else {
			o.NewTakes.Count += p.NewTakes.Count
		}
	}
	if o.Channel == nil {
		o.Channel = p.Channel
	}
	if p.Home != nil {
		o.Home = p.Home
	}
	if o.Begin == nil {
		o.Begin = p.Begin
	}
	o.BeginMore = append(o.BeginMore, p.BeginMore...)
	if o.BandState == nil {
		o.BandState = p.BandState
	}
	o.Missed = append(o.Missed, p.Missed...)
	o.Coach = append(o.Coach, p.Coach...)
	o.agenda = append(o.agenda, p.agenda...)
	o.Loops = append(o.Loops, p.Loops...)
	o.missedHere += p.missedHere
	o.chatRows = append(o.chatRows, p.chatRows...)
	o.chats = append(o.chats, p.chats...)
	o.attention = o.attention || p.attention
	o.live = append(o.live, p.live...)
	if o.night == nil {
		o.night = p.night
	}
	if o.money == nil {
		o.money = p.money
	}
}

// startLive: the band streams running now, of the bands the person belongs
// to (lid, invaller, aanhang) or follows, through the player's own audience
// check; never the person's own stream. Derived from the stream's state
// only: it goes when the stream stops, nothing to keep up to date.
func (s *server) startLive(r *http.Request, acct int64, bands []store.MyBand, out *startOut) {
	ctx := r.Context()
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return
	}
	seen := map[int64]bool{}
	var ids []int64
	for _, b := range bands {
		if !seen[b.ID] {
			seen[b.ID] = true
			ids = append(ids, b.ID)
		}
	}
	follows, _ := s.st.Follows(ctx, acct)
	for ws := range follows {
		if !seen[ws] {
			seen[ws] = true
			ids = append(ids, ws)
		}
	}
	slices.Sort(ids)
	for _, ws := range ids {
		list, err := s.st.SceneBroadcasts(ctx, store.SceneLiveScope{Band: ws, Now: true})
		if err != nil {
			continue
		}
		for _, v := range list {
			if v.ID == 0 || v.Host == acct || v.State != "live" && v.State != "interrupted" {
				continue
			}
			b, err := s.st.LiveStream(ctx, v.ID)
			if err != nil || b.Trial || !s.mayWatch(ctx, c, b, acct) {
				continue
			}
			out.live = append(out.live, startLive{ID: v.ID, Band: v.Title, Started: v.Started, Path: "/live/" + strconv.FormatInt(v.ID, 10)})
		}
	}
}

// adminWait: one kind of thing that waits for an admin, and how many.
type adminWait struct {
	Key  string
	N    int
	Item int64 // the one waiting item, when N is 1 and the queue can open it (store.AdminFirst)
}

// adminWords: the Dutch line's words per kind (the client has its own per language).
var adminWords = map[string][2]string{"requests": {"bandaanvraag", "bandaanvragen"}, "musicians": {"aanvraag van een muzikant", "aanvragen van muzikanten"},
	"plans": {"planaanvraag", "planaanvragen"}, "held": {"uitnodiging", "uitnodigingen"}, "reports": {"melding", "meldingen"},
	"problems": {"probleem", "problemen"}, "server": {"serverpunt", "serverpunten"}}

// adminRole: Vandaag's Beheer line. It stays (E57): an admin always has one
// labelled way into Beheer on Vandaag, quiet when nothing waits.
func adminRole(waits []adminWait) startRole {
	var parts []string
	counts := map[string]int{}
	var only adminWait
	for _, w := range waits {
		if w.N > 0 {
			parts = append(parts, plural(w.N, adminWords[w.Key][0], adminWords[w.Key][1]))
			counts[w.Key] = w.N
			only = w
		}
	}
	if len(parts) == 0 {
		return startRole{Role: "admin", Text: "Niets wacht op je · naar Beheer", Href: "/beheer", Calm: true}
	}
	// One kind waiting: the line opens that queue, or with one item that
	// item itself (S86). Several kinds: Overzicht, which lists each.
	href := "/beheer"
	if len(parts) == 1 {
		href = adminWaitPath(only)
	}
	return startRole{Role: "admin", Text: "Beheer · " + strings.Join(parts, " · "), Href: href, Counts: counts}
}

// adminWaitPath: where Vandaag's Beheer line goes for one kind of wait, the
// same place as that kind's notice (opsnotices.go).
func adminWaitPath(w adminWait) string {
	switch w.Key {
	case "requests", "musicians":
		return "/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs"
	case "reports", "problems", "plans", "held":
		label := ""
		if w.Item > 0 {
			label = strconv.FormatInt(w.Item, 10)
		}
		return store.OpsPath(w.Key, label, w.N)
	}
	return "/beheer"
}

// startRoles: one line each for an admin (always, quiet when nothing waits) and a bemiddelaar (only when something needs attention).
func (s *server) startRoles(r *http.Request, acct string, out *startOut) {
	ctx := r.Context()
	me := member(r)
	if s.st.IsAdmin(ctx, me.Account) {
		var a struct {
			Requests  int              `json:"open_requests"`
			Musicians int              `json:"open_musicians"`
			Reports   int              `json:"open_reports"`
			Held      int              `json:"held_invites"`
			Problems  int              `json:"open_problems"`
			Plans     int              `json:"open_plan_requests"`
			First     map[string]int64 `json:"first"`
			Attention struct {
				Failed   int               `json:"failed_jobs"`
				Machines []json.RawMessage `json:"offline_machines"`
				Backup   bool              `json:"stale_backup"`
				NoBackup bool              `json:"no_backup"`
				Disks    []json.RawMessage `json:"disks"`
			} `json:"attention"`
		}
		if s.sub(r, acct, "/api/admin", &a) == http.StatusOK {
			server := a.Attention.Failed + len(a.Attention.Machines) + len(a.Attention.Disks)
			if a.Attention.Backup || a.Attention.NoBackup {
				server++
			}
			out.Roles = append(out.Roles, adminRole([]adminWait{{"requests", a.Requests - a.Musicians, 0}, {"musicians", a.Musicians, 0},
				{"plans", a.Plans, a.First["plans"]}, {"held", a.Held, 0}, {"reports", a.Reports, a.First["reports"]}, {"problems", a.Problems, a.First["problems"]}, {"server", server, 0}}))
			// A stale backup, a full disk or an offline machine is urgent (Nu).
			out.attention = a.Attention.Backup || len(a.Attention.Disks) > 0 || len(a.Attention.Machines) > 0
		}
	}
	if s.st.IsMediator(ctx, me.Account) {
		var q struct {
			Requests []struct {
				State    string `json:"state"`
				Interest int    `json:"interest"`
				Replace  bool   `json:"replace_needed"`
			} `json:"requests"`
		}
		if s.sub(r, acct, "/api/bemiddeling", &q) == http.StatusOK {
			fresh, answers := 0, 0
			for _, x := range q.Requests {
				if x.State == "nieuw" || x.Replace {
					fresh++
				}
				if x.State == "gebeld" && x.Interest > 0 {
					answers++
				}
			}
			if fresh+answers > 0 {
				var parts []string
				if fresh > 0 {
					parts = append(parts, plural(fresh, "aanvraag", "aanvragen"))
				}
				if answers > 0 {
					parts = append(parts, plural(answers, "antwoord binnen", "antwoorden binnen"))
				}
				out.Roles = append(out.Roles, startRole{Role: "mediator", Text: "Bemiddeling · " + strings.Join(parts, " · "), Href: "/bemiddeling"})
			}
		}
	}
}

// startNoRoles: a member who joined in the last 30 days and has not said what
// they play yet (UX §4ad, *Jij in {band}*). Older memberships without roles
// are left alone: someone who plays nothing (a manager, the sound) is not
// asked again and again.
func (s *server) startNoRoles(r *http.Request, member int64, now time.Time) bool {
	var since int64
	var has bool
	err := s.st.DB.QueryRowContext(r.Context(), `SELECT m.created_at, EXISTS(SELECT 1 FROM member_roles x WHERE x.member_id = m.id)
		FROM members m WHERE m.id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')`, member).Scan(&since, &has)
	return err == nil && !has && now.Sub(time.Unix(since, 0)) < 30*24*time.Hour
}

// startAccount: the account's own rows (Voor jou).
func (s *server) startAccount(r *http.Request, acct string, bands, waiting []store.MyBand, now time.Time, out *startOut) {
	me := member(r)
	todo := func(t startTodo) { out.Todo = append(out.Todo, t) }
	var account struct {
		Recovery  bool              `json:"recovery"`
		Passkeys  []json.RawMessage `json:"passkeys"`
		SecondWay store.SecondWay   `json:"second_way"`
	}
	if s.sub(r, acct, "/api/account", &account) == http.StatusOK {
		if !account.Recovery {
			todo(startTodo{Kind: "recovery", Icon: "key", Title: "Bewaar je herstelcode", Hint: "Zonder herstelcode kom je er op een nieuw apparaat niet meer in.", Href: "/ik/instellingen#personal"})
		}
		// Only what still works when this device is gone counts (store.SecondWay):
		// a passkey on this phone alone goes with the phone.
		if !account.SecondWay.OK {
			t := startTodo{Kind: "signin", Icon: "lock", Title: "Inloggen zonder dit apparaat", Hint: "Een passkey die meegaat naar je nieuwe telefoon, een wachtwoord of je e-mailadres, voor als je telefoon kwijt is.", Href: "/ik/account?tweede=1"}
			if len(account.Passkeys) > 0 {
				t.Hint = "Je passkey staat alleen op dit apparaat. Kies er een die meegaat naar je nieuwe telefoon, een wachtwoord of je e-mailadres."
			}
			// The evening before the first gig (and on the day): the moment it matters.
			if band, ok := s.st.FirstGig(r.Context(), me.Account, now.AddDate(0, 0, 1).Format("2006-01-02")); ok && now.Hour() >= 17 {
				t.Kind, t.Title = "signin_gig", "Morgen speel je met "+band+". Kom je er nog in als je telefoon kwijt is?"
			} else if band, ok := s.st.FirstGig(r.Context(), me.Account, now.Format("2006-01-02")); ok {
				t.Kind, t.Title = "signin_gig", "Vandaag speel je met "+band+". Kom je er nog in als je telefoon kwijt is?"
			}
			todo(t)
		}
	}
	var mail struct {
		Available bool   `json:"available"`
		Address   string `json:"address"`
		Verified  bool   `json:"verified"`
	}
	if s.sub(r, acct, "/api/mail", &mail) == http.StatusOK && mail.Available && mail.Address != "" && !mail.Verified {
		todo(startTodo{Kind: "mail", Details: &startDetails{Name: mail.Address}, Icon: "send", Title: "Bevestig je e-mailadres", Hint: "We stuurden een link naar " + mail.Address + ".", Href: "/ik/instellingen#aMail"})
	}
	var sp struct {
		Enabled bool   `json:"enabled"`
		State   string `json:"state"`
		Expires int64  `json:"expires_at"`
	}
	if s.sub(r, acct, "/api/spotify", &sp) == http.StatusOK && sp.Enabled {
		exp := time.Unix(sp.Expires, 0)
		if sp.Expires > 1e12 {
			exp = time.UnixMilli(sp.Expires)
		}
		if sp.State == "expired" {
			todo(startTodo{Kind: "spotify", Icon: "link", Title: "Spotify opnieuw koppelen", Hint: "Je koppeling is verlopen.", Href: "/ik/instellingen#diensten"})
		} else if sp.State == "linked" && sp.Expires > 0 && exp.Sub(now) < 14*24*time.Hour {
			todo(startTodo{Kind: "spotify", Icon: "link", Title: "Spotify opnieuw koppelen", Hint: "Je koppeling loopt af op " + dayNL(exp.Format("2006-01-02"), now) + ".", Href: "/ik/instellingen#diensten"})
		}
	}
	// The first lid's one-time admin offer (a fresh server's setup link) is the
	// operator's once-only act, not band life: Ik → Account holds it (DESIGN §6.4
	// Bootstrap), and Vandaag no longer asks it of the band's founder.
	var contacts struct {
		Incoming []json.RawMessage `json:"incoming"`
	}
	if s.sub(r, acct, "/api/contact", &contacts) == http.StatusOK && len(contacts.Incoming) > 0 {
		todo(startTodo{Kind: "contact", Icon: "user", Title: plural(len(contacts.Incoming), "contactverzoek", "contactverzoeken"), Hint: "Beantwoorden in de Inbox", Href: "/overleg/inbox#pvIn"})
	}
	var asks []struct {
		ID         int64  `json:"id"`
		Band       string `json:"band"`
		Instrument string `json:"instrument"`
		Day        string `json:"day"`
		Answer     string `json:"answer"`
		Picked     bool   `json:"picked"`
	}
	if s.sub(r, acct, "/api/invaller/vragen", &asks) == http.StatusOK {
		for _, q := range asks {
			if q.Answer == "" && !q.Picked {
				todo(startTodo{Kind: "invaller", Details: &startDetails{Day: q.Day, Name: q.Band, Part: q.Instrument}, Icon: "chat", Title: q.Band + " vraagt: kun je op " + dayNL(q.Day, now) + " invallen (" + q.Instrument + ")?", Hint: "Scene · Voor jou", Href: fmt.Sprintf("/scene?vraag=%d", q.ID)})
			}
		}
	}
	var wbw struct {
		Overview struct {
			Payments []struct {
				ID      int64  `json:"id"`
				Amount  int64  `json:"amount"`
				Note    string `json:"note"`
				State   string `json:"state"`
				Confirm bool   `json:"can_confirm"`
				From    struct {
					Name string `json:"name"`
				} `json:"from"`
			} `json:"payments"`
		} `json:"overview"`
	}
	if s.sub(r, acct, "/api/wbw", &wbw) == http.StatusOK {
		for _, p := range wbw.Overview.Payments {
			if p.Confirm && p.State == "open" {
				what := p.Note
				if what == "" {
					what = "Betaling van " + p.From.Name
				}
				todo(startTodo{Kind: "wbw", Icon: "euro", Title: "Klopt dit? " + what, Hint: fmt.Sprintf("€ %d,%02d · Wie betaalde wat", p.Amount/100, p.Amount%100), Href: "/ik/wiebetaaldwat#wbwConfirm"})
			}
		}
	}
	// One private conversation per account, including outside a band. The
	// message tile has the preview. Te doen counts only outstanding work.
	var talks []struct {
		ID       int64  `json:"id"`
		Unread   int    `json:"unread"`
		Other    string `json:"other"`
		LastAt   int64  `json:"last_at"`
		Archived int64  `json:"archived_at"`
		LastBody string `json:"last_body"`
	}
	if s.sub(r, acct, "/api/gesprekken", &talks) == http.StatusOK {
		for _, c := range talks {
			if c.Unread > 0 && c.Archived == 0 {
				href := fmt.Sprintf("/overleg/%d", c.ID)
				out.chatRows = append(out.chatRows, startTodo{Kind: "gesprek", Icon: "chat", Href: href,
					Title:   "Gesprek met " + c.Other + " · " + fmt.Sprint(c.Unread) + " nieuw",
					Details: &startDetails{Name: c.Other, N: c.Unread}})
				out.chats = append(out.chats, startChat{Title: c.Other, Line: firstLine(c.LastBody), Unread: c.Unread, At: c.LastAt, Href: href})
			}
		}
	}
	for _, b := range waiting {
		if len(bands) > 1 {
			todo(startTodo{Kind: "wacht", Icon: "users", Title: "Wacht op goedkeuring van " + b.Name, Hint: "Een tweede lid keurt het goed.", Href: "/b/" + b.Slug + "/band"})
		}
	}
}

// startSeats projects confirmed seat jobs only. No membership or host
// slug is implied, even if another joined band happens to have the same name.
func (s *server) startSeats(r *http.Request, account int64, now time.Time, out *startOut) {
	rows, err := s.st.DB.QueryContext(r.Context(), `SELECT j.id,j.role,e.day,w.name FROM crew_helpers h
 JOIN crew_visible_seats s ON s.id=h.seat_id AND s.state='active' AND s.account_id=h.account_id
 JOIN crew_jobs j ON j.id=h.job_id AND j.workspace_id=s.workspace_id AND j.role=s.role
 JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id JOIN workspaces w ON w.id=j.workspace_id
 WHERE h.account_id=? AND h.state='confirmed' AND e.kind='optreden' AND e.state='bevestigd' AND e.day>=?
 ORDER BY e.day,e.start,j.id`, account, now.Format(time.DateOnly))
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var role, day, band string
		if rows.Scan(&id, &role, &day, &band) != nil {
			return
		}
		out.Todo = append(out.Todo, startTodo{Kind: "crew", Band: band, Icon: "flag", Details: &startDetails{Kind: role, Day: day}, Title: "Klus bij het optreden · " + dayNL(day, now), Hint: "Ik → Mijn klussen", Href: fmt.Sprintf("/ik?crew=%d", id)})
	}
}

// startCrew: the account's crew tasks, across bands (the board is the account's).
func (s *server) startCrew(r *http.Request, slug string, slugOf map[string]string, now time.Time, out *startOut) {
	today := now.Format("2006-01-02")
	var crew struct {
		Jobs []struct {
			ID   int64  `json:"id"`
			Role string `json:"role"`
			Day  string `json:"day"`
			Band string `json:"band"`
			Mine string `json:"mine"`
		} `json:"jobs"`
	}
	if s.sub(r, slug, "/api/crew", &crew) == http.StatusOK {
		for _, j := range crew.Jobs {
			if j.Mine == "confirmed" && j.Day >= today {
				out.Todo = append(out.Todo, startTodo{Kind: "crew", Group: slugOf[j.Band], Band: j.Band, Icon: "flag", Details: &startDetails{Kind: j.Role, Day: j.Day}, Title: "Klus bij het optreden · " + dayNL(j.Day, now), Hint: "Ik → Mijn klussen", Href: fmt.Sprintf("/ik?crew=%d", j.ID)})
			}
		}
	}
}

// startHome: no band: the ways in, the card, the farewell and prikbord replies (Gesprekken: startAccount).
func (s *server) startHome(r *http.Request, tab string, oudLid bool, out *startOut) {
	todo := func(t startTodo) { out.Todo = append(out.Todo, t) }
	h := &startHome{}
	var card struct {
		Card struct {
			On          bool     `json:"on"`
			Instruments []string `json:"instruments"`
			Region      string   `json:"region"`
		} `json:"card"`
	}
	if s.sub(r, tab, "/api/me/muzikantkaart", &card) == http.StatusOK {
		h.Prikbord = true
		c := card.Card
		h.Card = &struct {
			Visible bool     `json:"visible"`
			Lines   []string `json:"lines"`
		}{Visible: c.On, Lines: []string{}}
		if len(c.Instruments) > 0 {
			h.Card.Lines = append(h.Card.Lines, strings.Join(c.Instruments, ", "))
		}
		var opt struct {
			Optin struct {
				Instruments []string `json:"instruments"`
			} `json:"optin"`
		}
		if s.sub(r, tab, "/api/me/invaller", &opt) == http.StatusOK && len(opt.Optin.Instruments) > 0 {
			h.Card.Lines = append(h.Card.Lines, "op de invallerlijst")
		}
		var mine []struct {
			ID    int64  `json:"id"`
			Title string `json:"title"`
			Open  int    `json:"open"`
		}
		if s.sub(r, tab, "/api/prikbord/mine", &mine) == http.StatusOK {
			for _, p := range mine {
				if p.Open > 0 {
					todo(startTodo{Kind: "prikbord", Icon: "list", Title: plural(p.Open, "reactie", "reacties") + " op je bericht op het prikbord", Hint: p.Title, Href: fmt.Sprintf("/scene/prikbord/%d", p.ID)})
				}
			}
		}
	}
	var bye struct {
		Band string `json:"band"`
		Left int64  `json:"left"`
	}
	if oudLid && s.sub(r, tab, "/api/afscheid", &bye) == http.StatusOK && bye.Band != "" {
		h.Afscheid = &struct {
			Band  string `json:"band"`
			Since string `json:"since"`
		}{bye.Band, time.UnixMilli(bye.Left).Format("2006-01-02")}
	}
	out.Home = h
}

func isFull(bands []store.MyBand, slug string) bool {
	for _, b := range bands {
		if b.Slug == slug {
			return store.Full(b.Tier)
		}
	}
	return false
}

func firstOf(bs []store.MyBand) string {
	if len(bs) == 0 {
		return ""
	}
	return bs[0].Slug
}

// names: at most three band names, then "+n".
func bandNames(bs []store.MyBand) string {
	var n []string
	for i, b := range bs {
		if i == 3 {
			n = append(n, fmt.Sprintf("+%d", len(bs)-3))
			break
		}
		n = append(n, b.Name)
	}
	if len(n) == 2 {
		return n[0] + " en " + n[1]
	}
	return strings.Join(n, ", ")
}

// invallerUntil: an invaller's last day in band slug and what they are then
// (aanhang or oud-lid), from their own row of the member list.
func (s *server) invallerUntil(r *http.Request, slug string, me int64) (until, after string) {
	var ms []struct {
		ID    int64  `json:"id"`
		Until string `json:"invaller_until"`
		After string `json:"invaller_after"`
	}
	if s.sub(r, slug, "/api/members", &ms) != http.StatusOK {
		return "", ""
	}
	for _, m := range ms {
		if m.ID == me && m.Until != "" {
			if m.After != store.TierOudLid {
				m.After = store.TierAanhang
			}
			return m.Until, m.After
		}
	}
	return "", ""
}

// startBand: the rows of a band where the person plays (lid or invaller).
// Lid-only routes answer 403 to an invaller and so add nothing.
func (s *server) startBand(r *http.Request, b store.MyBand, out *startOut, now time.Time) {
	add := func(t startTodo) {
		t.Group, t.Band = b.Slug, b.Name
		out.Todo = append(out.Todo, t)
	}
	// A Mededeling for the band not read yet (announce.go): first, also when
	// its channel or the band's talk is muted.
	var ns []struct {
		Kind     string `json:"kind"`
		Read     bool   `json:"read"`
		By       string `json:"by"`
		Conv     int64  `json:"conv"`
		Title    string `json:"conv_title"`
		Message  int64  `json:"message"`
		Excerpt  string `json:"excerpt"`
		HomeSlug string `json:"home_slug"`
	}
	if s.sub(r, b.Slug, "/api/notices", &ns) == http.StatusOK {
		for _, n := range ns {
			if n.Kind == "mededeling" && !n.Read && n.HomeSlug == b.Slug {
				add(startTodo{Kind: "mededeling", Details: &startDetails{Name: n.By, Title: n.Title}, Icon: "megaphone", Title: "Mededeling van " + n.By + " · " + n.Title, Hint: firstLine(n.Excerpt), Href: fmt.Sprintf("/overleg/%d#m%d", n.Conv, n.Message)})
			}
		}
	}
	if !b.Coach && s.startNoRoles(r, b.Member, now) { // a coach plays no part (tierrules.go bezetting)
		add(startTodo{Kind: "roles", Icon: "user", Title: "Kies je rollen in " + b.Name, Hint: "Wat je speelt: de agenda en de partijen rekenen ermee.", Href: "/ik/profiel#prRoles"})
	}
	// Beslissen (lids): who wants in, who waits for a second lid, reclaims, departures, In memoriam.
	var reqs []struct {
		ID     int64  `json:"id"`
		Name   string `json:"name"`
		Device bool   `json:"device"`
	}
	if s.sub(r, b.Slug, "/api/requests", &reqs) == http.StatusOK {
		for _, q := range reqs {
			if !q.Device {
				add(startTodo{Kind: "request", Decide: true, Icon: "users", Title: q.Name + " wil erbij", Hint: "Beslissen bij Leden", Href: "/band/leden"})
			}
		}
	}
	var apps []struct {
		ID     int64  `json:"id"`
		Name   string `json:"name"`
		Tier   string `json:"tier"`
		Kind   string `json:"kind"`
		Via    string `json:"via"`
		Note   string `json:"note"`
		Decide bool   `json:"can_decide"`
		Mine   bool   `json:"mine"`
	}
	if tierMay(b.Tier, ruleBeheer) && s.sub(r, b.Slug, "/api/approvals", &apps) == http.StatusOK {
		for _, a := range apps {
			if !a.Decide {
				continue
			}
			title, href := a.Name+" wacht op een tweede lid", fmt.Sprintf("/band/leden?vraag=%d", a.ID)
			switch {
			case a.Kind == "one_lid":
				title, href = "Verzoek: beslissen met één lid", "/band/instellingen"
			case a.Via == "page" && a.Tier == store.TierAanhang:
				title = a.Name + " wil aanhang worden"
			case a.Via == "page":
				title = a.Name + " wil erbij"
			}
			hint := "Beslissen bij Leden"
			if a.Note != "" {
				hint = "“" + a.Note + "” · " + hint
			}
			add(startTodo{Kind: "approval", Decide: true, Icon: "users", Title: title, Hint: hint, Href: href})
		}
	}
	var recl []struct {
		ID      int64  `json:"id"`
		State   string `json:"state"`
		Name    string `json:"member_name"`
		Approve bool   `json:"can_approve"`
	}
	if s.sub(r, b.Slug, "/api/reclaims", &recl) == http.StatusOK {
		for _, x := range recl {
			if x.Approve {
				add(startTodo{Kind: "reclaim", Decide: true, Icon: "key", Title: x.Name + " wil terug in het account", Hint: "Terugkoppelen bij Leden", Href: "/band/leden#reclaims"})
			}
		}
	}
	var deps []struct {
		ID     int64  `json:"id"`
		Member int64  `json:"member"`
		Name   string `json:"name"`
		Done   int64  `json:"done_at"`
	}
	if s.sub(r, b.Slug, "/api/departures", &deps) == http.StatusOK {
		for _, d := range deps {
			if d.Done != 0 {
				continue
			}
			if d.Member == b.Member {
				add(startTodo{Kind: "departure", Icon: "leave", Title: "Je vertrek: kies wat je meeneemt", Hint: "Vertrek · Leden", Href: "/band/leden"})
			} else {
				add(startTodo{Kind: "departure", Decide: true, Icon: "leave", Title: d.Name + " vertrekt", Hint: "Vertrek · Leden", Href: "/band/leden"})
			}
		}
	}
	var mem []struct {
		Member int64  `json:"member"`
		Name   string `json:"name"`
		Asked  int64  `json:"asked_by"`
		Set    int64  `json:"set_at"`
	}
	if s.sub(r, b.Slug, "/api/memoriam", &mem) == http.StatusOK {
		for _, x := range mem {
			if x.Set == 0 && x.Asked != b.Member {
				add(startTodo{Kind: "memoriam", Decide: true, Icon: "heart", Title: "In memoriam: " + x.Name, Hint: "Een tweede lid bevestigt, bij Leden", Href: "/band/leden"})
			}
		}
	}
	var links []struct {
		Kind    string `json:"kind"`
		Name    string `json:"name"`
		Expires int64  `json:"expires"`
	}
	if s.sub(r, b.Slug, "/api/links", &links) == http.StatusOK {
		for _, l := range links {
			if l.Expires > 0 && l.Kind != "device" && time.Unix(l.Expires, 0).Sub(now) < 3*24*time.Hour && time.Unix(l.Expires, 0).After(now) {
				name := l.Name
				if name == "" {
					name = "Uitnodiging"
				}
				add(startTodo{Kind: "link", Decide: true, Icon: "link", Title: name + " loopt af op " + dayNL(time.Unix(l.Expires, 0).Format("2006-01-02"), now), Hint: "Actieve links", Href: "/band/instellingen#activeLinks"})
			}
		}
	}
	// Bemiddeling asks: answered in place (a lid may answer; an invaller reads).
	// A coach is never asked (askedRule, S93) and gets no mediation notice
	// (S85: lids only), so the band's asks are nothing for them to do.
	var med struct {
		Asks []json.RawMessage `json:"asks"`
		May  bool              `json:"may"`
	}
	if !b.Coach && s.sub(r, b.Slug, "/api/band/bemiddeling", &med) == http.StatusOK {
		for _, raw := range med.Asks {
			var a struct {
				State   string `json:"state"`
				Again   bool   `json:"again"`
				Confirm bool   `json:"confirm"`
				Event   int64  `json:"event"`
				Day     string `json:"day"`
			}
			if json.Unmarshal(raw, &a) != nil {
				continue
			}
			if a.State == "open" || a.Again {
				add(startTodo{Kind: "ask", Decide: med.May, Icon: "calendar", Title: "Bemiddeling: een avond", Href: "/vandaag", Ask: &startAsk{raw, med.May}})
			}
			// Chosen: the band's own line on the card waits for a lid
			// (A1 1D), confirmed on the gig's page where the card is.
			if a.Confirm && med.May {
				add(startTodo{Kind: "regel", Decide: true, Icon: "check", Details: &startDetails{Day: a.Day}, Title: "Bevestig jullie regel",
					Hint: "Bemiddeling · " + dayNL(a.Day, now), Href: fmt.Sprintf("/afspraak/%d", a.Event)})
			}
		}
	}
	// The rest: unread chat, room needs, gear, open votes.
	// A muted channel, or the band's talk muted, gives no rows (announce.go).
	var chans []startChan
	var talk struct {
		Muted bool `json:"muted"`
	}
	s.sub(r, b.Slug, "/api/talk/muted", &talk)
	if !talk.Muted && s.sub(r, b.Slug, "/api/convs?kind=channel", &chans) == http.StatusOK {
		for _, t := range chatRows(chans) {
			t.Group, t.Band = b.Slug, b.Name
			out.chatRows = append(out.chatRows, t)
		}
		for _, c := range chans {
			if c.Kind == "channel" && c.Archived == 0 && c.Unread > 0 && !c.Muted {
				out.chats = append(out.chats, startChat{Slug: b.Slug, Band: b.Name, Title: c.Title, By: c.LastBy, Line: firstLine(c.LastBody),
					Unread: c.Unread, At: c.LastAt, Href: fmt.Sprintf("/overleg/%d", c.ID)})
			}
		}
	}
	// One evening, two bands (doublebill.go): the band's line waits for a lid.
	if b.Tier == store.TierLid {
		for _, w := range s.st.BillWaiting(r.Context(), b.ID) {
			hint := "Samen met " + w.With + " · bevestig jullie regel"
			if w.Moved {
				hint = "Samen met " + w.With + " · de datum is gewijzigd, bevestig opnieuw"
			}
			add(startTodo{Kind: "samen", Details: &startDetails{Day: w.Day, Name: w.With, Place: w.Place, State: map[bool]string{true: "moved"}[w.Moved]}, Icon: "calendar",
				Title: "Eén avond · " + dayNL(w.Day, now), Hint: hint, Href: fmt.Sprintf("/afspraak/%d?afspraken=1", w.Event)})
		}
	}
	var needs []struct {
		Event int64  `json:"event"`
		Day   string `json:"day"`
		Part  string `json:"part"`
		Open  int    `json:"open"`
	}
	if s.sub(r, b.Slug, "/api/needs/tasks", &needs) == http.StatusOK {
		for _, n := range needs {
			add(startTodo{Kind: "needs", Details: &startDetails{Day: n.Day, N: n.Open}, Icon: "equipment", Title: "Spullen regelen · " + dayNL(n.Day, now), Hint: fmt.Sprintf("%d nog te regelen voor de repetitie", n.Open),
				Href: fmt.Sprintf("/afspraak/%d#needs", n.Event)})
		}
	}
	var gear store.GearBoard
	if s.sub(r, b.Slug, "/api/gear", &gear) == http.StatusOK {
		for _, t := range gearTasks(gear, b.Member) {
			add(t)
		}
	}
	var threads []startThread
	if s.sub(r, b.Slug, "/api/threads", &threads) == http.StatusOK {
		for _, t := range threads {
			open, voted := t.open(), t.voted(b.Member) || b.Coach // a coach never votes (tierrules.go stemmen): nothing waits on them
			if p, ok := t.proposal(b.Member); ok {
				p.Voted = p.Voted || b.Coach
				out.proposals = append(out.proposals, p)
			}
			if open && !voted {
				row := startTodo{Kind: "vote", Icon: "check", Title: "Stem: " + t.Title, Hint: "Overleg", Href: fmt.Sprintf("/overleg/%d", t.ID)}
				// Kiezen: a proposed song opens on its page, where you listen
				// before you react (UX §1, step 1). With something to hear,
				// no Ja/Nee in place: voting without listening is what went.
				listen := t.Decision == nil && t.Kind == "add" && t.Song != 0 && t.Link != ""
				if t.Decision == nil && t.Kind == "add" && t.Song != 0 {
					row.Hint, row.Href = "Suggestie", fmt.Sprintf("/liedjes/%d", t.Song)
					if listen {
						row.Icon, row.Title, row.Href = "listen", "Luister en stem: "+t.Title, row.Href+"?luister=1"
					}
				}
				if t.Decision == nil && !listen {
					row.Vote = &struct {
						Thread int64 `json:"thread"`
					}{t.ID}
				}
				add(row)
			}
		}
	}
}

// startThread: a thread as GET /api/threads gives it.
type startThread struct {
	ID       int64  `json:"id"`
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Song     int64  `json:"song"`
	Link     string `json:"link"`
	Closed   int64  `json:"closed_at"`
	Outcome  string `json:"outcome"`
	Result   string `json:"result"`
	Decision *struct {
		State string `json:"state"`
	} `json:"decision"`
	Votes []struct {
		Member int64 `json:"member"`
	} `json:"votes"`
}

func (t startThread) open() bool {
	switch {
	case t.Decision != nil:
		return t.Decision.State == "pending"
	case t.Kind == "topic", t.Closed != 0:
		return false
	}
	// Silence counts nothing (23 Dec 2026): a song proposal takes votes
	// until someone carries it out or closes it, whatever its standing.
	return true
}

func (t startThread) voted(member int64) bool {
	for _, v := range t.Votes {
		if v.Member == member {
			return true
		}
	}
	return false
}

// proposal: an open proposal to add or drop a song, for the loop.
func (t startThread) proposal(member int64) (loopProposal, bool) {
	if !t.open() || t.Kind != store.KindAdd && t.Kind != store.KindDrop {
		return loopProposal{}, false
	}
	return loopProposal{ID: t.ID, Kind: t.Kind, Title: t.Title, Song: t.Song, Voted: t.voted(member)}, true
}

// startChan: a band channel as GET /api/convs?kind=channel gives it.
type startChan struct {
	ID       int64  `json:"id"`
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Unread   int    `json:"unread"`
	Archived int64  `json:"archived_at"`
	LastAt   int64  `json:"last_at"`
	LastBy   string `json:"last_by"`
	LastBody string `json:"last_body"`
	Muted    bool   `json:"muted"`
}

// chatRows: one message row per channel with unread messages, the latest
// activity first, at most three (UX §4ad, U50: "3 nieuwe berichten in
// Algemeen"). More channels than that fold into one row to the unread inbox.
// A row opens the channel, which scrolls to its first unread message.
func chatRows(cs []startChan) []startTodo {
	var un []startChan
	for _, c := range cs {
		if c.Kind == "channel" && c.Archived == 0 && c.Unread > 0 && !c.Muted {
			un = append(un, c)
		}
	}
	sort.SliceStable(un, func(i, j int) bool { return un[i].LastAt > un[j].LastAt })
	var out []startTodo
	for i, c := range un {
		if i == 2 && len(un) > 3 {
			out = append(out, startTodo{Kind: "chat", Icon: "chat", Details: &startDetails{N: len(un) - 2}, Title: plural(len(un)-2, "ander kanaal", "andere kanalen") + " met nieuwe berichten", Hint: "Overleg", Href: "/overleg/inbox?groep=Ongelezen"})
			break
		}
		out = append(out, startTodo{Kind: "chat", Icon: "chat", Details: &startDetails{N: c.Unread, Name: c.Title}, Title: plural(c.Unread, "nieuw bericht", "nieuwe berichten") + " in " + c.Title, Hint: "Overleg", Href: fmt.Sprintf("/overleg/%d", c.ID)})
	}
	return out
}

// gearTasks: the lending tasks of a lid (gear.ts gearTasks, the same rule).
func gearTasks(b store.GearBoard, me int64) []startTodo {
	var out []startTodo
	for _, g := range b.Items {
		for _, l := range g.Loans {
			has := func(a string) bool {
				for _, x := range l.Actions {
					if x == a {
						return true
					}
				}
				return false
			}
			action := ""
			switch {
			case l.Overdue:
				action = "Te laat"
			case has("reserve"):
				action = "Leenverzoek"
			case has("handover"):
				action = "Meegeven"
			case l.Borrower == me && l.State == "reserved" && l.From <= b.Today:
				action = "Ophalen"
			case l.State == "out" && l.Borrower == me && l.Until == b.Today:
				action = "Vandaag terugbrengen"
			}
			if action != "" {
				out = append(out, startTodo{Kind: "gear", Icon: "equipment", Title: action + " · " + g.Name, Hint: l.Who + " · " + l.From + " – " + l.Until, Href: fmt.Sprintf("/band/spullen#spul-%d", g.ID)})
			}
		}
	}
	return out
}

// learnFirst: whether leerlijst a goes before b on the tile: the one whose
// gig comes first; a list without a coming gig after one with a gig.
func learnFirst(a, b *startLearn) bool {
	switch {
	case a.Day == b.Day:
		return false
	case b.Day == "":
		return true
	case a.Day == "":
		return false
	}
	return a.Day < b.Day
}

// startLearnOf: band b's Leerlijst for the person while songs on it are
// open, else nil; read through the band's own route as the person.
func (s *server) startLearnOf(r *http.Request, b store.MyBand) *startLearn {
	var learn struct {
		EventDay   string           `json:"event_day"`
		EventPlace string           `json:"event_place"`
		Total      int              `json:"total"`
		Items      []startLearnItem `json:"items"`
	}
	if s.sub(r, b.Slug, "/api/leerlijst", &learn) != http.StatusOK || len(learn.Items) == 0 {
		return nil
	}
	l := &startLearn{Slug: b.Slug, Band: b.Name, Total: len(learn.Items), Items: learn.Items}
	if learn.EventDay >= time.Now().Format("2006-01-02") {
		l.Day, l.Place = learn.EventDay, learn.EventPlace
	}
	for _, it := range learn.Items {
		if it.Done {
			l.Done++
		}
	}
	if l.Done >= l.Total {
		return nil
	}
	return l
}

// startPractice: the tab band's Leerlijst while it has open songs (its own
// tile, by title only), and up to three of the member's own werklijst items
// (the Leerlijst songs are in the same list but counted by the learn tile).
func (s *server) startPractice(r *http.Request, b store.MyBand, out *startOut) {
	out.Learn = s.startLearnOf(r, b)
	var p struct {
		Work []struct {
			ID         int64   `json:"id"`
			Song       int64   `json:"song"`
			Section    string  `json:"section"`
			Change     *string `json:"change"`
			PartLabel  string  `json:"part_label"`
			Collection string  `json:"collection"`
			Done       int64   `json:"done"`
			Learn      int64   `json:"learn"`
		} `json:"work"`
	}
	if len(out.Practice) >= 3 && out.Learn == nil || s.sub(r, b.Slug, "/api/practice?today="+time.Now().Format("2006-01-02"), &p) != http.StatusOK {
		return
	}
	for _, it := range p.Work {
		if it.Done != 0 || it.Learn != 0 {
			continue
		}
		if out.Learn != nil && out.Learn.Slug == b.Slug {
			out.Learn.Own++
		}
		if len(out.Practice) >= 3 {
			continue
		}
		title := it.Collection
		if it.Song != 0 {
			title = s.songTitle(r, b.ID, it.Song)
		}
		if title == "" {
			title = "Werklijst"
		}
		var hint []string
		for _, h := range []string{it.PartLabel, it.Section} {
			if h != "" {
				hint = append(hint, h)
			}
		}
		href := fmt.Sprintf("/oefenen?item=%d", it.ID)
		if it.Change != nil && *it.Change != "" {
			hint = append(hint, strings.ReplaceAll(*it.Change, ">", " → "))
		} else if it.Song != 0 {
			href = fmt.Sprintf("/liedjes/%d", it.Song)
			if it.Section != "" {
				href += "?oefen=" + urlQuery(it.Section)
			}
		}
		out.Practice = append(out.Practice, startPractice{title, strings.Join(hint, " · "), href})
	}
}

func urlQuery(s string) string {
	return strings.NewReplacer("%", "%25", "&", "%26", "#", "%23", "+", "%2B", " ", "%20", "?", "%3F").Replace(s)
}

// songTitle: a song's title, only for a band the person plays in (the caller checked).
func (s *server) songTitle(r *http.Request, ws, id int64) string {
	var t string
	s.st.DB.QueryRowContext(r.Context(), `SELECT title FROM songs WHERE id = ? AND workspace_id = ?`, id, ws).Scan(&t)
	return t
}

// Nieuw om te horen is for aanhang, who have no access to Gemist.
// A player who also follows another band keeps that band's listening tile.
type startNewTakes struct {
	Slug   string   `json:"slug"`
	Band   string   `json:"band"`
	Count  int      `json:"count"`
	Titles []string `json:"titles"`
	Latest int64    `json:"latest,omitempty"`
	Night  string   `json:"night,omitempty"` // the newest one's evening (I09: the tile points to the evening)
}

// startUnread adds a band's unread recordings to Nieuw om te horen, through
// the band's own route (its tier gate decides what the person may hear).
func (s *server) startUnread(r *http.Request, b store.MyBand, out *startOut) {
	var unread struct {
		Count  int                     `json:"count"`
		Latest []store.UnreadRecording `json:"latest"`
	}
	if s.sub(r, b.Slug, "/api/recordings/unread", &unread) != http.StatusOK || unread.Count == 0 {
		return
	}
	if out.NewTakes == nil {
		out.NewTakes = &startNewTakes{Slug: b.Slug, Band: b.Name, Titles: []string{}}
	}
	out.NewTakes.Count += unread.Count
	if out.NewTakes.Slug != b.Slug {
		return
	}
	for _, u := range unread.Latest {
		if out.NewTakes.Latest == 0 {
			out.NewTakes.Latest = u.ID
			if u.Day != "" {
				out.NewTakes.Night = fmt.Sprintf("n%s_%s_%d", u.Day, u.Part, u.Event)
			}
		}
		if b.Tier == store.TierAanhang {
			continue // aanhang's start page names no songs (UX §4ad)
		}
		title := u.Name
		if title == "" {
			title = "Opname van " + dayNL(u.Day, time.Now())
		}
		out.NewTakes.Titles = append(out.NewTakes.Titles, title)
	}
}

// startWaiting: Wie antwoordt nog (S97 P1) on Straks: who has not answered
// for the next gig the viewer may manage, a tap from its Kom je? list.
type startWaiting struct {
	Slug  string   `json:"slug"`
	Event int64    `json:"event"`
	Day   string   `json:"day"`
	Start string   `json:"start,omitempty"`
	N     int      `json:"n"`
	Names []string `json:"names"`
}

// startWaitingFor: the first gig of a band where the person plays, in the
// asking window (store.AskWindow, the one window "Kom je?" asks in), that
// they may manage (store.MayManageEvent: a lid, or the invaller who planned
// it) and that still waits for an answer. The band's own route decides both
// (bandKlaar fills Waiting only for who may manage the date); nil otherwise.
func (s *server) startWaitingFor(r *http.Request, agenda []store.MyEvent, now time.Time) *startWaiting {
	from, to, err := store.AskWindow(now.Format("2006-01-02"))
	if err != nil {
		return nil
	}
	evs := append([]store.MyEvent{}, agenda...)
	sort.SliceStable(evs, func(i, j int) bool { return evs[i].Day < evs[j].Day })
	tried := map[string]bool{}
	for _, e := range evs {
		if e.Source != "" || e.Kind != "optreden" || e.State == "geschrapt" || !store.Full(e.Tier) || e.Since != "" || e.Day < from || e.Day > to {
			continue
		}
		if e.Tier == store.TierLid && tried[e.Slug] {
			continue // a lid manages every gig: the band's first one was the answer
		}
		tried[e.Slug] = true
		var k struct {
			Ready *store.Readiness `json:"ready"`
		}
		if s.sub(r, e.Slug, fmt.Sprintf("/api/band/klaar?event=%d", e.ID), &k) != http.StatusOK || k.Ready == nil || k.Ready.Waiting == nil {
			continue
		}
		if len(k.Ready.Waiting) == 0 {
			return nil
		}
		return &startWaiting{Slug: e.Slug, Event: e.ID, Day: e.Day, Start: e.Start, N: len(k.Ready.Waiting), Names: k.Ready.Waiting}
	}
	return nil
}

// startFan: a band the person follows as aanhang: the next gigs (titles
// count only, never text), new takes for aanhang, the Aanhang channel, and
// an RSVP for a gig the band shared with aanhang.
func (s *server) startFan(r *http.Request, b store.MyBand, out *startOut, now time.Time) {
	today := now.Format("2006-01-02")
	var plan struct {
		Events []struct {
			ID     int64    `json:"id"`
			Day    string   `json:"day"`
			Kind   string   `json:"kind"`
			State  string   `json:"state"`
			Start  string   `json:"start"`
			Place  string   `json:"place"`
			Titles []string `json:"setlist_titles"`
		} `json:"events"`
	}
	if s.sub(r, b.Slug, "/api/planner?from="+today+"&to="+now.AddDate(0, 0, 365).Format("2006-01-02"), &plan) == http.StatusOK {
		sort.SliceStable(plan.Events, func(i, j int) bool { return plan.Events[i].Day < plan.Events[j].Day })
		n := 0
		for _, e := range plan.Events {
			if e.Kind != "optreden" || e.State != "bevestigd" || e.Day < today {
				continue
			}
			if n < 3 {
				out.Gigs = append(out.Gigs, startGig{b.Slug, b.Name, e.ID, e.Day, e.Start, e.Place, len(e.Titles)})
			}
			n++
			// Kom je kijken? Only for a gig the band shared with aanhang (a scene
			// event), and only until they answered: Ja (an RSVP) or Nee (a decline,
			// kept on the server: A2 BC-27). Worded as a question to the audience,
			// not the members' availability question.
			var vis string
			s.st.DB.QueryRowContext(r.Context(), `SELECT visibility FROM social_events WHERE event_id = ?`, e.ID).Scan(&vis)
			if vis == "aanhang" || vis == "hub" {
				if _, ok := s.st.MyRSVP(r.Context(), e.ID, member(r).Account); !ok && !s.st.DeclinedRSVP(r.Context(), e.ID, member(r).Account) {
					place := e.Place
					if place == "" {
						place = b.Name
					}
					out.Todo = append(out.Todo, startTodo{Kind: "rsvp", Details: &startDetails{Day: e.Day}, Group: b.Slug, Band: b.Name, Icon: "calendar", Title: "Kom je kijken " + dayNL(e.Day, now) + "?", Hint: place,
						Href: fmt.Sprintf("/scene/%d", e.ID), RSVP: &startRSVP{e.ID}})
				}
			}
		}
	}
	s.startUnread(r, b, out)
	var convs []struct {
		ID       int64  `json:"id"`
		Kind     string `json:"kind"`
		Scope    string `json:"scope"`
		Title    string `json:"title"`
		LastAt   int64  `json:"last_at"`
		LastBy   string `json:"last_by"`
		LastBody string `json:"last_body"`
	}
	var counts struct {
		Channels map[string]int `json:"channels"`
	}
	if out.Channel == nil && s.sub(r, b.Slug, "/api/convs?kind=channel", &convs) == http.StatusOK && s.sub(r, b.Slug, "/api/convs/counts", &counts) == http.StatusOK {
		for _, c := range convs {
			if c.Kind == "channel" && c.Scope == "aanhang" && counts.Channels[fmt.Sprint(c.ID)] > 0 {
				out.Channel = &struct {
					Slug  string `json:"slug"`
					Band  string `json:"band"`
					Count int    `json:"count"`
					Href  string `json:"href"`
				}{b.Slug, b.Name, counts.Channels[fmt.Sprint(c.ID)], fmt.Sprintf("/b/%s/overleg/%d", b.Slug, c.ID)}
				out.chats = append(out.chats, startChat{Slug: b.Slug, Band: b.Name, Title: c.Title, By: c.LastBy, Line: firstLine(c.LastBody),
					Unread: out.Channel.Count, At: c.LastAt, Href: out.Channel.Href, Aanhang: true})
				break
			}
		}
	}
}

// startSummary: one sentence, the most important thing first (UX §4ad, Copy).
func (s *server) startSummary(out *startOut, now time.Time, nameOf func(string) string) map[string]string {
	n := len(out.Todo)
	waits := ""
	if n > 0 {
		waits = thingsNL(n) + " wacht"
		if n != 1 {
			waits = thingsNL(n) + " wachten"
		}
		waits += " op je."
	}
	kind := "calm"
	if n > 0 {
		kind = "waiting"
	}
	switch out.Shape {
	case "home":
		text := "Met een code kom je erbij, of vraag een band aan."
		if n > 0 {
			text += " " + waits
		}
		return map[string]string{"text": text, "kind": kind}
	case "aanhang":
		if len(out.Gigs) > 0 {
			g := out.Gigs[0]
			text := "Volgende optreden van " + g.Band + ": " + dayNL(g.Day, now) + "."
			if d := dayNL(g.Day, now); d == "vandaag" || d == "morgen" {
				text = strings.ToUpper(d[:1]) + d[1:] + " speelt " + g.Band
				if g.Place != "" {
					text += " in " + g.Place
				}
				text += ". Kom je?"
			}
			return map[string]string{"text": text, "kind": kind}
		}
		if n > 0 {
			return map[string]string{"text": waits, "kind": kind}
		}
		return map[string]string{"text": "Er staat nog geen optreden gepland.", "kind": kind}
	}
	lead := ""
	if len(out.Next) > 0 {
		e := out.Next[0]
		d := dayNL(e.Day, now)
		if d == "vandaag" || d == "morgen" {
			lead = strings.ToUpper(d[:1]) + d[1:]
			if e.Since != "" {
				lead = "Sinds " + e.Since // under way (S60)
			} else if e.Start != "" {
				lead += " " + e.Start
			}
			switch e.Kind {
			case "optreden":
				lead += " speel je met " + e.Band
				if e.Place != "" {
					lead += " in " + e.Place
				}
			case "repetitie":
				lead += " repeteer je met " + e.Band
			default:
				lead += ": " + e.Kind + " met " + e.Band
			}
			lead += "."
		}
	}
	if n == 0 {
		text := "Niets dat op je wacht."
		if lead != "" {
			text = lead + " " + text
		} else if len(out.Next) > 0 {
			e := out.Next[0]
			text += " Volgende keer: " + dayNL(e.Day, now) + ", " + e.Kind + " met " + e.Band + "."
		}
		return map[string]string{"text": text, "kind": kind}
	}
	if lead != "" {
		return map[string]string{"text": lead + " " + waits, "kind": kind}
	}
	return map[string]string{"text": waits, "kind": kind}
}

// coachRows gives each coached band its next date and orders the rows: the
// nearest date first, bands without one after, then by name.
func coachRows(out *startOut, now time.Time) {
	for i := range out.Coach {
		c := &out.Coach[i]
		for _, e := range out.agenda {
			if e.Slug == c.Slug && e.Source == "" {
				c.Day, c.Start, c.Kind, c.Event = e.Day, e.Start, e.Kind, e.ID
				break
			}
		}
	}
	sort.SliceStable(out.Coach, func(i, j int) bool {
		a, b := out.Coach[i], out.Coach[j]
		if (a.Day == "") != (b.Day == "") {
			return a.Day != ""
		}
		if a.Day != b.Day {
			return a.Day < b.Day
		}
		if a.Start != b.Start { // the earlier slot of the same evening first
			return a.Start < b.Start
		}
		return a.Band < b.Band
	})
}

// coverNext: on a date that waits, the band dates of its day part when there
// are two or more (S96 B5, leader 23 Dec Q2: availability is per day part, so
// one answer covers them all). agenda holds no cancelled date; Scene evenings
// and invaller requests (Source) are not the band's and stay out.
func coverNext(next, agenda []store.MyEvent) {
	for i := range next {
		e := &next[i]
		if !e.Waits || e.Source != "" {
			continue
		}
		var c []store.Covered
		for _, a := range agenda {
			if a.Source == "" && a.Slug == e.Slug && a.Day == e.Day && a.Part == e.Part && a.State != "geschrapt" {
				c = append(c, store.Covered{ID: a.ID, Kind: a.Kind, Start: a.Start, State: a.State})
			}
		}
		if len(c) >= 2 {
			e.Covers = c
		}
	}
}

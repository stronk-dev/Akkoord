package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Begin hier on the start page (UX §4ad, *Begin hier per role*): a short
// list per membership, by role, that stays until it is done. There is no
// term: a founder on day 45 without members still sees the list.
//
//   - founder: the lid who started the band (store.BeginFacts.Founder);
//   - lid: a lid who joined a band of five songs or more;
//   - lid_few: a lid who joined a band with fewer than five songs. The
//     choice is made at joining (the songs the band had then) and stays,
//     so the list never changes under the person's hands;
//   - invaller: the gig to answer, the leerlijst and the Draaiboek;
//   - coach (an invaller with the label, DESIGN §10.2 "Coach"): the bands
//     coached, the set of the next rehearsal, a remark on a take or a Lesbrief;
//   - aanhang: Ja, ik kom, what the band shares, a notice for a new gig;
//   - host and noband: a list without a band, per account (startBeginAccount).
//
// Every row is derived from the band's own state: it ticks itself off by
// doing the thing, never by a manual tick (builder rule 7). Habits stay done
// once done (answered a date, opened a set or a recording), so the count
// never runs backwards when the next date arrives. A row that cannot be done
// yet (no date to answer, no recording to hear) is left out and does not
// count; it comes in once it can be done. Done rows stay, ticked, at the
// bottom. When every row is done the tile says Klaar for one day and then
// goes for good. Niet meer tonen hides it for this membership (begin_hidden);
// Hulp brings it back.
//
// Each row has the chapter of the tour that shows how (Hoe?, F10) and the
// place whose Hoe werkt dit? explains it (F17); the client offers Hoe? only
// when one of them is there.

// bandSongsFew: below this many songs at joining a lid gets the list of a nearly empty band.
const bandSongsFew = 5

// welcomeDays: the Kop says Welkom in {band} to someone who first met the
// list within this many days of joining (not to a member of long standing
// who meets it later). The list itself has no term.
const welcomeDays = 14

// beginKlaar: how long the tile says Klaar once every row is done.
const beginKlaar = 24 * time.Hour

type startBegin struct {
	Kind string      `json:"kind"` // founder | lid | lid_few | invaller | coach | aanhang | host | noband
	Slug string      `json:"slug,omitempty"`
	Band string      `json:"band,omitempty"`
	Rows []startTodo `json:"rows"`
	// Total counts the rows that can be done; Done those done; Open the rest.
	Total int  `json:"total"`
	Done  int  `json:"done"`
	Open  int  `json:"open"`
	Klaar bool `json:"klaar,omitempty"` // every row done: the one day of Klaar
	// New: the person met this list in their first weeks in the band (the Kop
	// says Welkom in {band} while rows are open).
	New bool `json:"new,omitempty"`
	// ReadOnly: the band takes no changes now (paused, resting, closing,
	// plan ended, moving; bandgate): Zeg of je komt draws no Kan / Kan niet.
	ReadOnly bool `json:"readonly,omitempty"`
}

// newcomer: a lid or invaller who is new in the band and has rows open.
func (b *startBegin) newcomer() bool {
	return b != nil && b.New && b.Open > 0 && (b.Kind == "lid" || b.Kind == "lid_few" || b.Kind == "invaller" || b.Kind == "coach")
}

// startBandState: "Zo staat de band ervoor", one line each with a link.
type startBandState struct {
	Slug  string           `json:"slug"`
	Band  string           `json:"band"`
	Lines []startStateLine `json:"lines"`
}

// The client localises the action around these facts. Never translate
// names, titles or the free text of an announcement.
type startDetails struct {
	Day   string `json:"day,omitempty"`
	Kind  string `json:"kind,omitempty"`
	Start string `json:"start,omitempty"`
	State string `json:"state,omitempty"`
	Name  string `json:"name,omitempty"`
	Title string `json:"title,omitempty"`
	Part  string `json:"part,omitempty"`
	Place string `json:"place,omitempty"`
	N     int    `json:"n,omitempty"`
	Ready int    `json:"ready,omitempty"`
	// Covers: on Zeg of je komt, the dates of the day part its answer covers (S96 B5).
	Covers []store.Covered `json:"covers,omitempty"`
	// Until: on Nodig je band uit, the end of the founding week (unix s, M20):
	// until then the group link lets people in at once.
	Until int64 `json:"until,omitempty"`
	// Draft: on Nodig je band uit, the band waits for the admin (M36).
	Draft bool `json:"draft,omitempty"`
}

type startStateLine struct {
	Details startDetails `json:"details"`
	Icon    string       `json:"icon"`
	Text    string       `json:"text"`
	Href    string       `json:"href"`
}

// startBegin reads the tab band's facts for the person and adds Begin hier
// and the band's state to the page.
func (s *server) startBegin(r *http.Request, b store.MyBand, out *startOut, now time.Time) {
	f, err := s.st.Begin(r.Context(), b.ID, b.Member, member(r).Account, now.Format("2006-01-02"))
	if err != nil {
		return
	}
	f.SecondWay = f.Recovery || s.st.SecondWay(r.Context(), member(r).Account, sessionToken(r), s.mail.use(r.Context(), "recovery")).OK
	bg, st := beginRows(f, b, now)
	out.BandState = st
	if bg == nil {
		return
	}
	switch beginShow(bg, f.State, now) {
	case beginFirst:
		s.st.SetBeginMember(r.Context(), b.Member, "shown_at", now.Unix(), true)
	case beginDoneNow:
		s.st.SetBeginMember(r.Context(), b.Member, "done_at", now.Unix(), true)
	case beginHide:
		return
	}
	bg.ReadOnly = s.st.BandStatusOf(r.Context(), b.ID).State == "readonly"
	out.Begin = bg
}

// beginShowing: what the start page does with a list (beginShow).
type beginShowing int

const (
	beginHide    beginShowing = iota // hidden, never shown and already done, or Klaar is over
	beginShown                       // shown as before
	beginFirst                       // shown for the first time: keep when
	beginDoneNow                     // every row just got done: Klaar starts now
)

// beginShow: pure, from a list and what was kept to whether it shows; sets
// bg.Klaar.
func beginShow(bg *startBegin, st store.BeginState, now time.Time) beginShowing {
	if st.Hidden != 0 || bg.Total == 0 {
		return beginHide
	}
	if bg.Open > 0 {
		if st.Done != 0 {
			return beginHide // done once is done: a new date does not bring the list back
		}
		if st.Shown == 0 {
			return beginFirst
		}
		return beginShown
	}
	if st.Shown == 0 {
		return beginHide // nothing was ever left to begin: no Klaar for a list nobody saw
	}
	bg.Klaar = true
	if st.Done == 0 {
		return beginDoneNow
	}
	if now.Sub(time.Unix(st.Done, 0)) < beginKlaar {
		return beginShown
	}
	return beginHide
}

// beginRow: one row with its chapter (Hoe?) and its place (Hoe werkt dit?).
func beginRow(kind, icon, title, hint, href string, chapter int, place string, done bool) startTodo {
	return startTodo{Kind: kind, Icon: icon, Title: title, Hint: hint, Href: href, Chapter: chapter, Place: place, Done: done}
}

// beginRows: pure, from the facts to Begin hier (nil: no list for this
// membership) and the band's state.
func beginRows(f store.BeginFacts, b store.MyBand, now time.Time) (*startBegin, *startBandState) {
	var rows []startTodo
	add := func(t startTodo) { rows = append(rows, t) }
	role := beginRole(f)
	// "Zorg dat je er altijd in komt": a second way in or the recovery phrase.
	way := func(title string) startTodo {
		return beginRow("recovery", "key", title, "Een tweede manier om in te loggen", "/ik/instellingen#personal", 14, "account", f.SecondWay)
	}
	roles := beginRow("roles", "user", "Zet je eigen instrumenten", "Voor de agenda en de bezetting", "/ik/profiel#prRoles", 11, "rollen", f.HasRoles)
	switch role {
	case "founder":
		// A2 M47 (FT-10): the people first; songs can come in while they join.
		// M20: the hint says how the group link admits now (at once in the founding week, else a lid lets people in).
		invite := beginRow("begin_invite", "users", "Nodig je band uit", "Eén link voor jullie groepsapp. Wie hem opent, vraagt erbij te komen en een lid laat hem binnen", "/band/leden#uitnodigen", 11, "leden", f.Others > 0)
		if f.Draft { // M36: the band waits for the admin; the link works after approval
			invite.Hint = "Uitnodigen kan zodra de beheerder jullie band goedkeurt. Zet intussen liedjes en de eerste datum klaar"
			invite.Details = &startDetails{Draft: true}
		} else if !f.FoundingUntil.IsZero() {
			invite.Hint = "Eén link voor jullie groepsapp. Deze eerste week is iedereen met de link meteen binnen; jullie kunnen 24 uur toch weigeren"
			invite.Details = &startDetails{Until: f.FoundingUntil.Unix()}
		}
		add(invite)
		add(beginRow("begin_songs", "note", "Zet jullie liedjes erin", "Een hele lijst in één keer, of één voor één", "/liedjes", 2, "liedjes", f.OwnSongs >= bandSongsFew))
		add(roles)
		add(beginRow("begin_plan", "calendar", "Plan de eerste repetitie", "Kies een dag; de band laat weten wie kan", "/planner", 8, "agenda", f.Events > 0))
		add(beginRow("begin_setlist", "list", "Maak de eerste setlijst", "Voor de repetitie of het eerste optreden", "/setlijsten", 6, "setlijsten", f.Setlists > 0))
		add(beginRow("begin_record", "mic", "Neem een repetitie op", "Je telefoon op de versterker is genoeg", "/opnames", 7, "opnames", f.Recordings > 0))
	case "lid":
		if t, ok := beginAnswer(f, now, 8); ok {
			add(t)
		}
		if t, ok := beginSet(f, now); ok {
			add(t)
		}
		if t, ok := beginTake(f, now); ok {
			add(t)
		}
		add(roles)
		add(beginRow("begin_work", "repeat", "Zet een liedje op je werklijst", "Wat jij wilt leren, alleen voor jou", "/oefenen?lijst=1", 4, "oefenen", f.Work))
		add(way("Zorg dat je er altijd in komt"))
	case "lid_few":
		t := beginRow("begin_add", "note", "Zet er een liedje in, of stel er een voor", addHint(f.Songs), "/liedjes", 5, "liedjes", f.MySongs || f.Songs >= bandSongsFew)
		t.Details = &startDetails{N: f.Songs}
		add(t)
		if t, ok := beginAnswer(f, now, 8); ok {
			add(t)
		}
		// A nearly empty band can still rehearse from a set (W33): the row
		// comes in once a coming date has one, and stays ticked once opened.
		if f.Set != nil || f.SetSeen {
			if t, ok := beginSet(f, now); ok {
				add(t)
			}
		}
		add(roles)
		// Stel een datum voor: done when this member planned one; once
		// someone else planned the band's first date there is nothing left
		// to propose, so the row is left out.
		if f.MyEvents > 0 || f.Events == 0 {
			add(beginRow("begin_date", "calendar", "Stel een datum voor", "Als er nog niets gepland is", "/planner", 8, "agenda", f.MyEvents > 0))
		}
		add(way("Zorg dat je er altijd in komt"))
	case "invaller":
		if t, ok := beginAnswer(f, now, 15); ok {
			add(t)
		}
		if f.Learn {
			t := beginRow("begin_learn", "note", "Bekijk wat je moet leren", "In de toonsoort van de band", "/oefenen?lijst=1#prLearnG", 15, "oefenen", f.LearnSeen || f.State.Learn != 0)
			if f.LearnSongs > 0 {
				t.Hint = plural(f.LearnSongs, "liedje", "liedjes") + " in de toonsoort van de band"
				t.Details = &startDetails{N: f.LearnSongs}
			}
			add(t)
		}
		if g := f.GigPage; g != nil || f.State.Page != 0 {
			t := beginRow("begin_gig", "list", "Bekijk het draaiboek", "Tijden, adres en contact", "/agenda", 15, "afspraak", f.State.Page != 0)
			if g != nil {
				t.Href = fmt.Sprintf("/afspraak/%d", g.Event)
			}
			add(t)
		}
		add(way("Zorg dat je er weer in komt"))
	case "coach":
		// Design I20 §8.8; Hoe? is chapter 19 (Coachen) for each row.
		add(beginRow("coach_bands", "people", "Open de bands die je coacht", "Op Vandaag, onder Coaching", "/vandaag#tCoach", 19, "vandaag", f.CoachBands > 0 && f.CoachOpened >= f.CoachBands))
		if g := f.Rehearsal; g != nil || f.SetSeen {
			t := beginRow("coach_set", "list", "Lees de set van de volgende repetitie", "Setlijsten", "/setlijsten", 19, "setlijsten", f.SetSeen || g != nil && g.Seen)
			if g != nil {
				t.Title, t.Hint, t.Href = "Lees de set voor "+dayNL(g.Day, now), g.Name, fmt.Sprintf("/setlijsten/%d", g.Setlist)
				if g.Songs > 0 {
					t.Hint += " · " + plural(g.Songs, "liedje", "liedjes")
				}
				t.Details = &startDetails{Name: g.Name, Day: g.Day, N: g.Songs}
			}
			add(t)
		}
		t := beginRow("coach_react", "chat", "Reageer op een take of stuur een lesbrief", "Een opmerking bij een opname, of de set als link voor je leerlingen", "/opnames", 19, "opnames", f.Reacted)
		if f.Take != nil {
			t.Href = fmt.Sprintf("/opnames/%d", f.Take.ID)
		}
		add(t)
	case "aanhang":
		if g := f.FanGig; g != nil || f.FanAnswered {
			t := beginRow("begin_rsvp", "calendar", "Zeg of je komt", "Ja, ik kom", "/scene", 17, "scene", f.FanAnswered)
			if g != nil {
				t.Title, t.Href = "Zeg of je komt: optreden "+dayNL(g.Day, now), fmt.Sprintf("/scene/%d", g.Event)
				t.Details = &startDetails{Kind: "optreden", Day: g.Day, Place: g.Place}
			}
			add(t)
		}
		if f.FanTakes || f.TakeSeen {
			add(beginRow("begin_listen", "listen", "Luister wat de band met je deelt", "Opnames voor aanhang", "/opnames", 17, "opnames", f.TakeSeen))
		}
		add(beginRow("begin_notify", "bell", "Krijg een seintje bij een nieuw optreden", "Op je telefoon of per e-mail", "/ik/instellingen#meldingen", 14, "meldingen", f.GigNotices))
	default:
		return nil, bandState(f, b, now)
	}
	return beginList(role, b.Slug, b.Name, rows, f.Joined, f.State.Shown, now), bandState(f, b, now)
}

// beginList orders the rows (open first, then done, each in list order),
// counts them and says whether the person is new in the band.
func beginList(kind, slug, band string, rows []startTodo, joined time.Time, shown int64, now time.Time) *startBegin {
	bg := &startBegin{Kind: kind, Slug: slug, Band: band, Rows: []startTodo{}}
	var done []startTodo
	for _, t := range rows {
		if slug != "" {
			t.Group, t.Band = slug, band
		}
		if t.Done {
			done = append(done, t)
			continue
		}
		bg.Rows = append(bg.Rows, t)
	}
	bg.Open, bg.Done = len(bg.Rows), len(done)
	bg.Rows = append(bg.Rows, done...)
	bg.Total = len(bg.Rows)
	// New: the list was first shown within welcomeDays of joining (or is
	// about to be). A member of long standing who meets it later is not welcomed.
	if shown == 0 {
		shown = now.Unix()
	}
	bg.New = !joined.IsZero() && time.Unix(shown, 0).Sub(joined) < welcomeDays*24*time.Hour
	return bg
}

// beginRole: the list a membership gets.
func beginRole(f store.BeginFacts) string {
	switch f.Tier {
	case store.TierLid:
		switch {
		case f.Founder:
			return "founder"
		case f.SongsAtJoin < bandSongsFew:
			return "lid_few"
		}
		return "lid"
	case store.TierInvaller:
		if f.Coach {
			return "coach"
		}
		return "invaller"
	case store.TierAanhang:
		return "aanhang"
	}
	return ""
}

// beginAnswer: "Zeg of je komt" on the next date that needs this member's
// answer. Done once the member answered any date in the band; left out while
// there is nothing to answer and nothing was answered yet.
func beginAnswer(f store.BeginFacts, now time.Time, chapter int) (startTodo, bool) {
	t := beginRow("begin_planner", "calendar", "Zeg of je komt", "Kom je?", "/planner", chapter, "agenda", f.Answered)
	a := f.Ask
	if a != nil {
		if _, begun := begunAt(a.Day, a.Part, a.Start, now); begun {
			a = nil // under way: nobody asks Kom je? any more (S60)
		}
	}
	if a == nil {
		return t, f.Answered
	}
	what := "repetitie"
	if a.Kind == "optreden" {
		what = "optreden"
	}
	hint := []string{"Kom je?"}
	if a.State == "voorstel" || a.State == "optie" {
		hint = append(hint, a.State)
	}
	if a.Start != "" {
		hint = append(hint, a.Start)
	}
	t.Title = "Zeg of je komt: " + what + " " + dayNL(a.Day, now)
	t.Hint = strings.Join(hint, " · ")
	t.Details = &startDetails{Kind: a.Kind, Day: a.Day, Part: a.Part, State: a.State, Start: a.Start, Covers: a.Covers}
	// The row carries Kan and Kan niet for this day part (S49), as the push does;
	// its title opens the day sheet for Misschien and who comes (UX §4ad).
	t.Href = fmt.Sprintf("/planner/%s?event=%d", a.Day[:min(7, len(a.Day))], a.Event)
	return t, true
}

// beginSet: "Bekijk de set" for the band's next date with a setlist, a
// rehearsal as much as a gig (W33: a new member needs the set of their first
// rehearsal); done once the member opened any setlist of the band.
func beginSet(f store.BeginFacts, now time.Time) (startTodo, bool) {
	g := f.Set
	seen := f.SetSeen || g != nil && g.Seen
	t := beginRow("begin_set", "list", "Bekijk de set", "Setlijsten", "/setlijsten", 6, "setlijsten", seen)
	if g == nil {
		return t, seen
	}
	t.Title = "Bekijk de set voor " + dayNL(g.Day, now)
	switch g.Kind {
	case "repetitie":
		t.Title = "Bekijk de set voor de repetitie van " + dayNL(g.Day, now)
	case "optreden":
		t.Title = "Bekijk de set voor het optreden van " + dayNL(g.Day, now)
	}
	t.Hint = g.Name
	if g.Songs > 0 {
		t.Hint += " · " + plural(g.Songs, "liedje", "liedjes")
	}
	t.Details = &startDetails{Name: g.Name, Day: g.Day, N: g.Songs, Kind: g.Kind}
	t.Href = fmt.Sprintf("/setlijsten/%d", g.Setlist)
	return t, true
}

// beginTake: "Luister de laatste repetitie terug"; done once the member
// opened a recording of the band or made one.
func beginTake(f store.BeginFacts, now time.Time) (startTodo, bool) {
	k := f.Take
	seen := f.TakeSeen || k != nil && !k.Unread
	t := beginRow("begin_take", "listen", "Luister de laatste repetitie terug", "Opnames", "/opnames", 7, "opnames", seen)
	if k == nil {
		return t, seen
	}
	t.Title = "Luister " + takeWhat(k.Kind) + " van " + dayNL(k.Day, now) + " terug"
	t.Hint = "Opnames · " + dayNL(k.Day, now)
	t.Details = &startDetails{Kind: k.Kind, Day: k.Day}
	// The evening is the home of its recording (I09): the row opens that evening's page.
	t.Href, t.rec = fmt.Sprintf("/opnames/%d", k.ID), k.ID
	if k.Event != 0 {
		t.Href = fmt.Sprintf("/afspraak/%d?fase=erna", k.Event)
	}
	return t, true
}

// addHint: how full the library is.
func addHint(n int) string {
	if n == 0 {
		return "Nog leeg · de band kiest samen"
	}
	return "Nu " + plural(n, "liedje", "liedjes") + " · de band kiest samen"
}

func takeWhat(kind string) string {
	switch kind {
	case "repetitie":
		return "de repetitie"
	case "optreden":
		return "het optreden"
	case "studio":
		return "de studiodag"
	}
	return "de opname"
}

// startBeginAccount: the lists without a band (UX §4ad): an organiser's
// evening (host, from their first evening on) and an account in no band
// (noband). Each has its own hidden and Klaar state per account.
func (s *server) startBeginAccount(r *http.Request, shape string, out *startOut, now time.Time) {
	acct := member(r).Account
	if h, err := s.st.BeginHost(r.Context(), acct); err == nil && h.Nights > 0 {
		s.showAccountList(r, out, beginHostRows(h), h.State, now)
	}
	if shape == "home" || shape == "wacht" {
		if nb, err := s.st.BeginNoBand(r.Context(), acct); err == nil {
			s.showAccountList(r, out, beginNoBandRows(nb), nb.State, now)
		}
	}
}

func (s *server) showAccountList(r *http.Request, out *startOut, bg *startBegin, st store.BeginState, now time.Time) {
	switch beginShow(bg, st, now) {
	case beginFirst:
		s.st.SetBeginAccount(r.Context(), member(r).Account, bg.Kind, "shown_at", now.Unix(), true)
	case beginDoneNow:
		s.st.SetBeginAccount(r.Context(), member(r).Account, bg.Kind, "done_at", now.Unix(), true)
	case beginHide:
		return
	}
	out.BeginMore = append(out.BeginMore, bg)
}

// beginHostRows: pure, an organiser's evening (§8.6).
func beginHostRows(h store.BeginHostFacts) *startBegin {
	night := "/scene/spelen?organiseren=1"
	if h.Night != 0 {
		night = fmt.Sprintf("/scene/%d", h.Night)
	}
	rows := []startTodo{
		beginRow("host_night", "calendar", "Zet je avond in de uitagenda", "Plek, tijd, wie er mag komen", "/scene/spelen?organiseren=1", 18, "avond", h.Nights > 0),
		beginRow("host_open", "users", "Zet de aanmelding open", "Muzikanten melden zich aan met hun instrument", night, 18, "avond", h.Open),
		beginRow("host_share", "share", "Deel de link", "In je groepsapp of op Instagram", night, 18, "avond", h.State.Share != 0),
		beginRow("host_list", "list", "Kijk hoe de avondlijst werkt", "Voor op de avond zelf", night, 18, "avond", h.State.List != 0),
	}
	return beginList("host", "", "", rows, time.Time{}, 0, time.Time{})
}

// beginNoBandRows: pure, an account in no band (§8.8). Zet je op de
// invallerlijst is a choice, not a step: no row.
func beginNoBandRows(f store.BeginNoBandFacts) *startBegin {
	rows := []startTodo{
		beginRow("noband_card", "user", "Maak je muzikantkaart", "Wat je speelt en waar, voor bands en jams", "/ik/muzikantkaart", 20, "muzikantkaart", f.Card),
		beginRow("noband_scene", "globe", "Kijk welke jams er zijn", "Scene → Voor jou", "/scene", 20, "scene", f.State.Scene != 0),
		beginRow("noband_join", "link", "Kom bij een band of vraag er een aan", "Met de link of code van een band", "/aanvragen", 20, "bands", f.Waiting),
	}
	return beginList("noband", "", "", rows, time.Time{}, 0, time.Time{})
}

// bandState: for someone without roles in the band, what Gemist cannot say
// ("nothing new for your parts" would read as an empty band).
func bandState(f store.BeginFacts, b store.MyBand, now time.Time) *startBandState {
	if f.HasRoles {
		return nil
	}
	st := &startBandState{Slug: b.Slug, Band: b.Name, Lines: []startStateLine{}}
	if f.Songs > 0 {
		st.Lines = append(st.Lines, startStateLine{startDetails{N: f.Songs, Ready: f.Klaar}, "note", fmt.Sprintf("%s, %d klaar om te spelen", plural(f.Songs, "liedje", "liedjes"), f.Klaar), "/liedjes"})
	}
	if g := f.Gig; g != nil {
		text := "Volgende optreden " + dayNL(g.Day, now)
		if g.Place != "" {
			text += " in " + g.Place
		}
		st.Lines = append(st.Lines, startStateLine{startDetails{Day: g.Day, Name: g.Name, Place: g.Place}, "list", text + " · setlijst " + g.Name, fmt.Sprintf("/setlijsten/%d", g.Setlist)})
	}
	if t := f.Take; t != nil {
		st.Lines = append(st.Lines, startStateLine{startDetails{Day: t.Day, Kind: t.Kind}, "listen", "Laatste opname: " + takeWhat(t.Kind) + " van " + dayNL(t.Day, now), fmt.Sprintf("/opnames/%d", t.ID)})
	}
	if len(st.Lines) == 0 {
		return nil
	}
	return st
}

// composeBegin takes out of Te doen what Begin hier already holds (the
// band's roles row, the recovery phrase, a fan's Kom je? for the same gig)
// and welcomes a newcomer in the Kop. It returns the rows left for Te doen.
func composeBegin(out *startOut, todo []startTodo) (rest []startTodo) {
	bg := out.Begin
	if bg == nil {
		return todo
	}
	has := map[string]bool{}
	for _, t := range bg.Rows {
		has[t.Kind] = true
	}
	// A fan's Kom je? stays in Te doen, where it is answered in place; the
	// Begin hier row only counts it (and ticks once answered).
	for _, t := range todo {
		switch {
		case t.Kind == "roles" && t.Group == bg.Slug && has["roles"],
			t.Kind == "recovery" && t.Group == "" && has["recovery"]:
			continue
		}
		rest = append(rest, t)
	}
	learn := out.Learn != nil && out.Learn.Slug == bg.Slug
	// A2 M47 (FT-10): the Kop counts what the tile counts (its open rows) and
	// names the leerlijst beside it instead of adding it to the number. A
	// founder gets the same count, without the welcome: they made the band.
	if bg.newcomer() || bg.Kind == "founder" && bg.Open > 0 {
		n := bg.Open
		if bg.Kind != "founder" {
			out.Kop.Welcome = bg.Band
			out.Kop.Title = "Welkom in " + bg.Band
		}
		out.Kop.Steps, out.Kop.Learn = n, learn
		out.Kop.Text = thingsNL(n) + " om mee te beginnen."
		if learn {
			out.Kop.Text = thingsNL(n) + " om mee te beginnen, en je leerlijst."
		}
		out.Kop.Kind = "waiting"
	}
	return rest
}

// putBeginHidden: PUT /api/begin/hidden {hidden} (through /api/b/{slug}/):
// Niet meer tonen for this membership's Begin hier, or back on (Hulp, or
// Ongedaan maken). Only the person's own membership.
func (s *server) putBeginHidden(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Hidden bool `json:"hidden"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil {
		writeErr(w, 400, "bad request")
		return
	}
	m := member(r)
	if m.ID == 0 {
		writeErr(w, 404, "not found")
		return
	}
	at := int64(0)
	if in.Hidden {
		at = time.Now().Unix()
	}
	if err := s.st.SetBeginMember(r.Context(), m.ID, "hidden_at", at, false); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(204)
}

// putMyBeginHidden: PUT /api/me/begin/hidden {kind, hidden}: the same for a
// list without a band (host, noband) or the admin's Basis card.
func (s *server) putMyBeginHidden(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Kind   string `json:"kind"`
		Hidden bool   `json:"hidden"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil {
		writeErr(w, 400, "bad request")
		return
	}
	at := int64(0)
	if in.Hidden {
		at = time.Now().Unix()
	}
	if err := s.st.SetBeginAccount(r.Context(), member(r).Account, in.Kind, "hidden_at", at, false); err != nil {
		writeErr(w, 400, "unknown list")
		return
	}
	w.WriteHeader(204)
}

// getMyBeginHidden: GET /api/me/begin/hidden: what Hulp offers to show
// again, and whether the Basis card is hidden.
func (s *server) getMyBeginHidden(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.BeginHiddenList(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"hidden": list})
}

// beginMarks: what the app reports once, without content, because the
// server cannot see it happen: an invaller opened the leerlijst (learn) or
// the gig's page (page); an organiser shared a night's link (share) or opened
// the Avondlijst (list); someone without a band opened Scene → Voor jou (scene).
var beginMarks = map[string]struct{ col, kind string }{
	"learn": {"learn_at", ""}, "page": {"page_at", ""},
	"share": {"share_at", "host"}, "list": {"list_at", "host"}, "scene": {"scene_at", "noband"},
}

// postBeginMark: POST /api/me/begin/mark {mark}. A band's mark (learn,
// page) goes through /api/b/{slug}/ and marks that membership.
func (s *server) postBeginMark(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Mark string `json:"mark"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil {
		writeErr(w, 400, "bad request")
		return
	}
	mk, ok := beginMarks[in.Mark]
	if !ok {
		writeErr(w, 400, "unknown mark")
		return
	}
	m, now := member(r), time.Now().Unix()
	var err error
	if mk.kind == "" {
		if m.ID == 0 {
			w.WriteHeader(204) // no band: nothing to mark
			return
		}
		err = s.st.SetBeginMember(r.Context(), m.ID, mk.col, now, true)
	} else {
		err = s.st.SetBeginAccount(r.Context(), m.Account, mk.kind, mk.col, now, true)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(204)
}

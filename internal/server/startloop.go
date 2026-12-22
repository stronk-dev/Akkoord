package server

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Muziek maken on Vandaag (UX §4ao, the Spoor): the band's six steps of the
// song loop (UX domain 1) as stations on a line, the band's own songs on
// them, and the member's next step, chosen per member and part. Every list
// comes through the band's own routes (sub), so the tier gates hold; two
// small reads (the member's roles, an unread take of a song) go to the store
// with the same rules. Song titles and counts only, never song text.
//
// Shapes: a lid gets the six steps; an invaller three (Oefenen with the
// leerlijst, Spelen, Terugluisteren); a newcomer while Begin hier shows the
// six with one line each and no call-out; a band without songs the empty
// line with each step's line and nothing else.

// Loop steps, in loop order.
const (
	stepKiezen    = "kiezen"
	stepUitzoeken = "uitzoeken"
	stepOefenen   = "oefenen"
	stepKlaar     = "klaar"
	stepSpelen    = "spelen"
	stepTerug     = "terug"
)

// loopMaxSongs: how many songs a step names; the rest is a count.
const loopMaxSongs = 6

// loopExplain: what each step is, in one line (a newcomer, an empty band).
var loopExplain = map[string]string{
	stepKiezen:    "Iemand stelt een liedje voor, de band beslist",
	stepUitzoeken: "Blad maken, toonsoort, wie speelt wat",
	stepOefenen:   "Thuis met Meespelen, samen op de repetitie",
	stepKlaar:     "Het repertoire van de band",
	stepSpelen:    "Optreden met setlijst en Podium",
	stepTerug:     "Opnames terug, takes terug naar Oefenen",
}

type loopSong struct {
	RecordingDay string `json:"recording_day,omitempty"`
	ID           int64  `json:"id,omitempty"`
	Title        string `json:"title"`
	Status       string `json:"status,omitempty"`
	Me           bool   `json:"me,omitempty"`   // waits for this member
	Done         bool   `json:"done,omitempty"` // ticked (the leerlijst)
	Href         string `json:"href,omitempty"` // when not the song (a proposal, a take)
}

// loopGig: the Spelen station's set, with the band's readiness for it.
type loopGig struct {
	Day     string `json:"day"`
	Set     string `json:"set,omitempty"`
	SetID   int64  `json:"set_id,omitempty"`
	Klaar   int    `json:"klaar"`
	Oefenen int    `json:"oefenen"`
	Total   int    `json:"total"`
	Kan     int    `json:"kan"`
	Open    int    `json:"open"`
}

// loopPrompt carries only the facts already shown in a member's prompt.
// Keep the Dutch text for older clients and never send the rest of a list.
type loopPrompt struct {
	Kind   string   `json:"kind"`
	Title  string   `json:"title,omitempty"`
	Part   string   `json:"part,omitempty"`
	Day    string   `json:"day,omitempty"`
	N      int      `json:"n,omitempty"`
	Titles []string `json:"titles,omitempty"`
}

func loopList(kind string, names []string) *loopPrompt {
	return &loopPrompt{Kind: kind, N: len(names), Titles: names[:min(2, len(names))]}
}

type loopStep struct {
	Prompt  *loopPrompt   `json:"prompt,omitempty"`
	Details *startDetails `json:"details,omitempty"`
	ID      string        `json:"id"`
	Count   int           `json:"count"`
	Unit    string        `json:"unit"`
	Hint    string        `json:"hint"`
	Href    string        `json:"href"`
	Label   string        `json:"label"` // where the step opens, in words
	Songs   []loopSong    `json:"songs"`
	More    int           `json:"more,omitempty"`
	Mine    bool          `json:"mine,omitempty"` // something here waits for you
	Gig     *loopGig      `json:"gig,omitempty"`
}

// loopNext: Jouw volgende stap. Waits: an undated action for you (the tile
// is Wacht op je); cover: the widget that already shows it, if any.
type loopNext struct {
	Prompt *loopPrompt `json:"prompt,omitempty"`
	Step   string      `json:"step"`
	Title  string      `json:"title"`
	Line   string      `json:"line,omitempty"`
	Href   string      `json:"href"`
	Label  string      `json:"label"`
	Waits  bool        `json:"waits,omitempty"`
	cover  string
}

// loopCalm: the quiet box when nothing waits (a newcomer, an empty band, a member who is all caught up).
type loopCalm struct {
	Details *startDetails `json:"details,omitempty"`
	Key     string        `json:"key"`
	Title   string        `json:"title"`
	Line    string        `json:"line,omitempty"`
	Href    string        `json:"href,omitempty"`
	Label   string        `json:"label,omitempty"`
}

type startLoop struct {
	Slug  string `json:"slug"`
	Band  string `json:"band"`
	Mode  string `json:"mode"` // full | invaller | explain | ghost
	Multi bool   `json:"multi,omitempty"`
	// Alts: the other bands' loops, behind the tile's band switcher (the tab's band is the tile itself).
	Alts    []*startLoop `json:"alts,omitempty"`
	Steps   []loopStep   `json:"steps"`
	Next    *loopNext    `json:"next,omitempty"`
	Calm    *loopCalm    `json:"calm,omitempty"`
	cands   []loopNext
	founded bool // the member founded this band in the last founderDays days
}

// loopProposal: an open proposal of the band (from /api/threads).
type loopProposal struct {
	ID    int64
	Kind  string // add | drop
	Title string
	Song  int64
	Voted bool
}

// loopFacts: everything the loop is built from, read per band (pure input).
type loopFacts struct {
	Slug, Band string
	Tier       string
	Newcomer   bool // Begin hier shows a newcomer's rows in this band
	Founder    bool // Begin hier shows the founder's set-up rows
	Parts      []string
	Songs      []store.SongInfo
	Proposals  []loopProposal
	OpenParts  map[int64]string // uitzoeken song → my open part's label
	Learn      *startLearn
	Work       []loopWork
	Gig        *store.Gig // the next gig with a setlist
	Ready      *store.Readiness
	SetSeen    bool
	Unread     int
	Latest     []store.UnreadRecording
	LastTake   *store.BeginTake
	LastNight  *store.LastEvening // a band without recordings: its last evening (K27)
	TakeOfMine *store.LoopTake
	Now        time.Time
}

type loopWork struct {
	ID   int64
	Song int64
	Done bool
}

// myState: how far the member is with a song, from their own ticks only
// (music/practice.ts readiness): klaar, leren, werk or open.
func (f *loopFacts) myState(song int64) string {
	if f.Learn != nil {
		for _, it := range f.Learn.Items {
			if it.Song == song {
				if it.Done {
					return "klaar"
				}
				return "leren"
			}
		}
	}
	n, open := 0, 0
	for _, w := range f.Work {
		if w.Song == song {
			n++
			if !w.Done {
				open++
			}
		}
	}
	switch {
	case open > 0:
		return "werk"
	case n > 0:
		return "klaar"
	}
	return "open"
}

func (f *loopFacts) title(id int64) string {
	for _, s := range f.Songs {
		if s.ID == id {
			return s.Title
		}
	}
	return ""
}

func (f *loopFacts) status(id int64) string {
	for _, s := range f.Songs {
		if s.ID == id {
			return s.Status
		}
	}
	return ""
}

// setNotReady: the next gig's songs the member has not ticked, in set order.
// When the member's leerlijst is for that gig, only its songs count (as the
// Klaar voor ring on Oefenen counts).
func (f *loopFacts) setNotReady() []int64 {
	if f.Gig == nil {
		return nil
	}
	songs := f.Gig.Songs
	if f.Learn != nil && len(f.Learn.Items) > 0 && (f.Learn.Day == "" || f.Learn.Day == f.Gig.Day) {
		songs = nil
		for _, it := range f.Learn.Items {
			songs = append(songs, it.Song)
		}
	}
	var out []int64
	seen := map[int64]bool{}
	for _, id := range songs {
		if seen[id] || f.title(id) == "" {
			continue
		}
		seen[id] = true
		if st := f.myState(id); st != "klaar" {
			out = append(out, id)
		}
	}
	return out
}

func (f *loopFacts) learnOpen() []startLearnItem {
	var out []startLearnItem
	if f.Learn != nil {
		for _, it := range f.Learn.Items {
			if !it.Done {
				out = append(out, it)
			}
		}
	}
	return out
}

func (f *loopFacts) votes() []loopProposal {
	var out []loopProposal
	for _, p := range f.Proposals {
		if !p.Voted {
			out = append(out, p)
		}
	}
	return out
}

func (f *loopFacts) day(d string) string { return dayNL(d, f.Now) }

func titles(ts []string, max int) string {
	if len(ts) > max {
		return strings.Join(ts[:max], ", ") + " en nog " + fmt.Sprint(len(ts)-max)
	}
	if len(ts) > 1 {
		return strings.Join(ts[:len(ts)-1], ", ") + " en " + ts[len(ts)-1]
	}
	return strings.Join(ts, "")
}

// loopCandidates: the member's waiting items in the order the call-out takes
// them: first the undated actions that wait for you (a vote, your part,
// a take of a song you learn), each in loop order, then the rest in loop
// order (what you learn, the set you have not opened, a set song you have
// not ticked, your werklijst, a new recording). Per part: Uitzoeken names
// the songs where your instrument's part is still open.
func loopCandidates(f *loopFacts) []loopNext {
	var out []loopNext
	inv := f.Tier == store.TierInvaller
	if vs := f.votes(); len(vs) > 0 && !inv {
		var ts []string
		for _, v := range vs {
			ts = append(ts, v.Title)
		}
		href := "/overleg/onderwerpen"
		if len(vs) == 1 {
			href = fmt.Sprintf("/overleg/%d", vs[0].ID)
		}
		out = append(out, loopNext{Prompt: loopList("vote", ts), Step: stepKiezen, Title: "Stem over " + plural(len(vs), "voorstel", "voorstellen"), Line: titles(ts, 2),
			Href: href, Label: "Stemmen", Waits: true, cover: "decide"})
	}
	if !inv {
		var ids []int64
		for id := range f.OpenParts {
			ids = append(ids, id)
		}
		sort.Slice(ids, func(i, j int) bool { return f.title(ids[i]) < f.title(ids[j]) })
		if len(ids) > 0 {
			id := ids[0]
			out = append(out, loopNext{Prompt: &loopPrompt{Kind: "part", Title: f.title(id), Part: f.OpenParts[id]}, Step: stepUitzoeken, Title: "Kies je partij in " + f.title(id), Line: cap1(f.OpenParts[id]) + " nog open · de band zoekt het uit",
				Href: fmt.Sprintf("/liedjes/%d", id), Label: "Naar het liedje", Waits: true})
		}
	}
	if t := f.TakeOfMine; t != nil {
		why, kind := "staat op je leerlijst", "learnTake"
		if f.myState(t.Song) != "leren" {
			why, kind = "staat op de set · jij nog niet", "setTake"
		}
		line := "Opname"
		if t.Day != "" {
			line += " van " + f.day(t.Day)
		}
		out = append(out, loopNext{Prompt: &loopPrompt{Kind: kind, Title: f.title(t.Song), Day: t.Day}, Step: stepTerug, Title: "Hoor hoe " + f.title(t.Song) + " klonk", Line: line + " · " + why,
			Href: fmt.Sprintf("/opnames/%d", t.ID), Label: "Luisteren", Waits: true})
	}
	if lo := f.learnOpen(); len(lo) > 0 {
		var ts []string
		for _, it := range lo {
			ts = append(ts, it.Title)
		}
		out = append(out, loopNext{Prompt: loopList("learn", ts), Step: stepOefenen, Title: "Leer " + lo[0].Title, Line: "Op je leerlijst: nog " + titles(ts, 2),
			Href: "/oefenen?lijst=1", Label: "Oefenen", cover: "learn"})
	}
	if g := f.Gig; g != nil && !f.SetSeen && !inv {
		out = append(out, loopNext{Prompt: &loopPrompt{Kind: "set", Title: g.Name, Day: g.Day, N: len(g.Songs)}, Step: stepSpelen, Title: "Loop de set van " + f.day(g.Day) + " door", Line: g.Name + " · " + plural(len(g.Songs), "nummer", "nummers"),
			Href: fmt.Sprintf("/setlijsten/%d", g.Setlist), Label: "Naar de setlijst"})
	}
	if nr := f.setNotReady(); len(nr) > 0 && f.Gig != nil {
		id := nr[0]
		c := loopNext{Prompt: &loopPrompt{Kind: "setSong", Title: f.title(id), Day: f.Gig.Day}, Step: stepOefenen, Title: "Oefen " + f.title(id), Line: "Staat " + f.day(f.Gig.Day) + " op de set · jij nog niet",
			Href: fmt.Sprintf("/liedjes/%d", id), Label: "Oefenen"}
		switch f.myState(id) {
		case "werk":
			c.cover = "practise"
		case "leren":
			c.cover = "learn"
		}
		out = append(out, c)
	}
	for _, w := range f.Work {
		if !w.Done && w.Song != 0 && f.title(w.Song) != "" {
			out = append(out, loopNext{Prompt: &loopPrompt{Kind: "work", Title: f.title(w.Song)}, Step: stepOefenen, Title: "Oefen " + f.title(w.Song), Line: "Op je werklijst",
				Href: fmt.Sprintf("/oefenen?item=%d", w.ID), Label: "Oefenen", cover: "practise"})
			break
		}
	}
	if f.Unread > 0 && len(f.Latest) > 0 {
		u := f.Latest[0]
		title := "Luister de nieuwe opname terug"
		if u.Day != "" {
			title = "Luister de opname van " + f.day(u.Day) + " terug"
		}
		out = append(out, loopNext{Prompt: &loopPrompt{Kind: "recording", Day: u.Day, N: f.Unread}, Step: stepTerug, Title: title, Line: plural(f.Unread, "nieuwe opname", "nieuwe opnames"),
			Href: fmt.Sprintf("/opnames/%d", u.ID), Label: "Luisteren", cover: "takes"})
	}
	return out
}

// pickLoop: the first candidate no widget on the page shows already ("one
// pointer, never twice"). A werklijst item is the Oefen vandaag tile's only
// while the loop sits below it, that is, when the loop's own pick is calm.
func pickLoop(cands []loopNext, present map[string]bool) *loopNext {
	for _, c := range cands {
		if c.cover != "" && present[c.cover] {
			continue
		}
		c := c
		return &c
	}
	return nil
}

func cap1(s string) string {
	if s == "" {
		return s
	}
	r := []rune(s)
	return strings.ToUpper(string(r[0])) + string(r[1:])
}

// songsOf: a step's songs, the member's first, then the rest as given; at most loopMaxSongs.
func songsOf(all []loopSong) ([]loopSong, int) {
	sort.SliceStable(all, func(i, j int) bool { return all[i].Me && !all[j].Me })
	if len(all) > loopMaxSongs {
		return all[:loopMaxSongs], len(all) - loopMaxSongs
	}
	if all == nil {
		all = []loopSong{}
	}
	return all, 0
}

// buildLoop: pure, from the facts to the tile (the call-out is picked by the composer).
func buildLoop(f *loopFacts) *startLoop {
	l := &startLoop{Slug: f.Slug, Band: f.Band, Mode: "full", Steps: []loopStep{}}
	switch {
	case len(f.Songs) == 0:
		l.Mode = "ghost"
	case f.Tier == store.TierInvaller: // a new invaller too: the leerlijst is what counts
		l.Mode = "invaller"
	case f.Newcomer:
		l.Mode = "explain"
	}
	byStatus := map[string][]store.SongInfo{}
	for _, s := range f.Songs {
		byStatus[s.Status] = append(byStatus[s.Status], s)
	}
	for k := range byStatus {
		sort.SliceStable(byStatus[k], func(i, j int) bool { return byStatus[k][i].UpdatedAt > byStatus[k][j].UpdatedAt })
	}
	notReady := map[int64]bool{}
	for _, id := range f.setNotReady() {
		notReady[id] = true
	}
	plain := func(st string, me func(int64) bool) []loopSong {
		var out []loopSong
		for _, s := range byStatus[st] {
			out = append(out, loopSong{ID: s.ID, Title: s.Title, Status: s.Status, Me: me != nil && me(s.ID)})
		}
		return out
	}
	step := func(id string, count int, unit, hint, href, label string, songs []loopSong) loopStep {
		sh, more := songsOf(songs)
		mine := false
		for _, s := range songs {
			mine = mine || s.Me
		}
		return loopStep{ID: id, Count: count, Unit: unit, Hint: hint, Href: href, Label: label, Songs: sh, More: more, Mine: mine}
	}

	// Kiezen: suggestions and open proposals to add a song.
	var kz []loopSong
	linked := map[int64]bool{}
	votes := 0
	for _, p := range f.Proposals {
		if p.Kind != "add" {
			if !p.Voted {
				votes++
			}
			continue
		}
		if !p.Voted {
			votes++
		}
		if p.Song != 0 {
			linked[p.Song] = true
		}
		kz = append(kz, loopSong{ID: p.Song, Title: p.Title, Me: !p.Voted, Href: fmt.Sprintf("/overleg/%d", p.ID)})
	}
	for _, s := range byStatus["suggestie"] {
		if !linked[s.ID] {
			kz = append(kz, loopSong{ID: s.ID, Title: s.Title, Status: s.Status})
		}
	}
	kHint := "Stel een liedje voor in Overleg"
	switch {
	case votes > 0:
		kHint = "Stem over " + plural(votes, "voorstel", "voorstellen")
	case len(kz) > 0:
		kHint = "Je stemde al op alles"
	}
	kiezen := step(stepKiezen, len(kz), unitOf(len(kz), "voorstel", "voorstellen"), kHint, "/overleg/onderwerpen", "Overleg · Onderwerpen", kz)
	kiezen.Mine = votes > 0
	kiezen.Prompt = &loopPrompt{Kind: "vote", N: votes}

	// Uitzoeken: your instrument's open parts first.
	uz := plain("uitzoeken", func(id int64) bool { _, ok := f.OpenParts[id]; return ok })
	partPrompt := &loopPrompt{Kind: "arrange"}
	uHint := "Blad, toonsoort en wie speelt wat"
	if len(byStatus["uitzoeken"]) == 0 {
		uHint = "Niets om uit te zoeken"
	}
	for _, s := range uz {
		if p, ok := f.OpenParts[s.ID]; ok {
			partPrompt = &loopPrompt{Kind: "part", Title: s.Title, Part: p}
			uHint = s.Title + ": " + p + " nog open"
			break
		}
	}
	uitzoeken := step(stepUitzoeken, len(uz), unitOf(len(uz), "liedje", "liedjes"), uHint, "/liedjes?status=uitzoeken", "Liedjes · Uitzoeken", uz)

	uitzoeken.Prompt = partPrompt

	// Oefenen: the set songs you have not ticked first. An invaller's is the leerlijst.
	var oefenen loopStep
	if f.Tier == store.TierInvaller && f.Learn != nil && len(f.Learn.Items) > 0 {
		var ls, open []loopSong
		var names []string
		done := 0
		for _, it := range f.Learn.Items {
			ls = append(ls, loopSong{ID: it.Song, Title: it.Title, Me: !it.Done, Done: it.Done})
			if it.Done {
				done++
			} else {
				open = append(open, ls[len(ls)-1])
				names = append(names, it.Title)
			}
		}
		hint := fmt.Sprintf("%d van %d geleerd", done, len(ls))
		if len(names) > 0 {
			hint += " · nog " + titles(names, 2)
		}
		_ = open
		oefenen = step(stepOefenen, len(ls), "op je leerlijst", hint, "/oefenen?lijst=1", "Oefenen · Mijn leerlijst", ls)
		oefenen.Prompt = loopList("learn", names)
	} else {
		oz := plain("oefenen", func(id int64) bool { return notReady[id] })
		hint := "Thuis met Meespelen, samen op de repetitie"
		work := 0
		for _, w := range f.Work {
			if !w.Done {
				work++
			}
		}
		if work > 0 {
			hint = plural(work, "ding", "dingen") + " op je werklijst"
		}
		practice := &loopPrompt{Kind: "work", N: work}
		if nr := f.setNotReady(); len(nr) > 0 && f.Gig != nil {
			practice = &loopPrompt{Kind: "setSong", Title: f.title(nr[0]), Day: f.Gig.Day}
			hint = f.title(nr[0]) + ": jij nog niet, staat " + f.day(f.Gig.Day) + " op de set"
		}
		oefenen = step(stepOefenen, len(oz), unitOf(len(oz), "liedje", "liedjes"), hint, "/oefenen", "Oefenen", oz)
		oefenen.Prompt = practice
		oefenen.Mine = oefenen.Mine || work > 0 || len(f.setNotReady()) > 0
	}

	kl := plain("klaar", nil)
	klaar := step(stepKlaar, len(kl), unitOf(len(kl), "liedje", "liedjes"), fmt.Sprintf("%d in het repertoire", len(kl)), "/liedjes?status=klaar", "Liedjes · Klaar", kl)

	// Spelen: the next gig's set with the band's readiness (the day as a label only; Straks owns when and where).
	spelen := loopStep{ID: stepSpelen, Unit: "in de set", Hint: "Nog geen optreden met een setlijst", Href: "/planner", Label: "Planner", Songs: []loopSong{}}
	if g := f.Gig; g != nil {
		var ss []loopSong
		seen := map[int64]bool{}
		for _, id := range g.Songs {
			if seen[id] || f.title(id) == "" {
				continue
			}
			seen[id] = true
			ss = append(ss, loopSong{ID: id, Title: f.title(id), Status: f.status(id), Me: notReady[id]})
		}
		spelen = step(stepSpelen, len(ss), "in de set", "", fmt.Sprintf("/setlijsten/%d", g.Setlist), "Setlijst · "+g.Name, ss)
		spelen.Mine = false
		gig := &loopGig{Day: f.day(g.Day), Set: g.Name, SetID: g.Setlist, Total: len(ss)}
		for _, s := range ss {
			switch s.Status {
			case "klaar":
				gig.Klaar++
			case "oefenen":
				gig.Oefenen++
			}
		}
		if r := f.Ready; r != nil && r.Songs != nil && r.Event.Setlist == g.Setlist {
			gig.Klaar, gig.Oefenen, gig.Total = r.Songs.Klaar, r.Songs.Oefenen, r.Songs.Total
			gig.Kan, gig.Open = r.Avail.Kan, r.Avail.Open
		}
		spelen.Gig = gig
		spelen.Details = &startDetails{Day: g.Day}
		spelen.Hint = fmt.Sprintf("%s · %d van %d klaar", gig.Day, gig.Klaar, gig.Total)
		if !f.SetSeen && f.Tier != store.TierInvaller {
			spelen.Hint = gig.Day + " · je opende de set nog niet"
			spelen.Mine = true
		}
	}

	// Terugluisteren: a take of a song you learn first, then what is new.
	var tk []loopSong
	if t := f.TakeOfMine; t != nil {
		tk = append(tk, loopSong{ID: t.Song, Title: f.title(t.Song), Me: true, Href: fmt.Sprintf("/opnames/%d", t.ID)})
	}
	for _, u := range f.Latest {
		if f.TakeOfMine != nil && u.ID == f.TakeOfMine.ID {
			continue
		}
		chip := loopSong{Title: u.Name, Href: fmt.Sprintf("/opnames/%d", u.ID)}
		if chip.Title == "" {
			chip.Title, chip.RecordingDay = "Opname van "+f.day(u.Day), u.Day
		}
		tk = append(tk, chip)
	}
	tHint, tHref, tLabel := "Nog geen opnames", "/opnames", "Opnames"
	switch {
	case f.TakeOfMine != nil:
		tHint = f.title(f.TakeOfMine.Song) + ": hoor hoe het klonk"
	case f.Unread > 0:
		tHint = plural(f.Unread, "nieuwe opname", "nieuwe opnames")
	case f.LastTake != nil:
		tHint = "Laatste: " + takeWhat(f.LastTake.Kind) + " van " + f.day(f.LastTake.Day)
	}
	if f.LastTake != nil {
		tHref, tLabel = fmt.Sprintf("/opnames/%d", f.LastTake.ID), "Opnames · "+takeWhat(f.LastTake.Kind)+" van "+f.day(f.LastTake.Day)
	} else if n := f.LastNight; n != nil && len(tk) == 0 && f.Tier == store.TierLid {
		// A band that never records looks back at its evenings (K27): the last one's Erna, the rest in Agenda → Geweest.
		tHint = "Vorige keer: " + takeWhat(n.Kind) + " van " + f.day(n.Day) + " · wat er gespeeld is"
		tHref, tLabel = fmt.Sprintf("/afspraak/%d?fase=erna", n.ID), "Agenda · Geweest"
		tk = append(tk, loopSong{Title: "Alle avonden in Geweest", Href: "/agenda/geweest"})
	}
	terug := step(stepTerug, f.Unread, unitOf(f.Unread, "nieuwe opname", "nieuwe opnames"), tHint, tHref, tLabel, tk)
	if f.LastTake != nil {
		terug.Details = &startDetails{Day: f.LastTake.Day, Kind: f.LastTake.Kind}
	} else if n := f.LastNight; n != nil && tHref != "/opnames" {
		terug.Details = &startDetails{Day: n.Day, Kind: n.Kind}
	}

	l.Steps = []loopStep{kiezen, uitzoeken, oefenen, klaar, spelen, terug}
	if l.Mode == "invaller" {
		l.Steps = []loopStep{oefenen, spelen, terug}
	}

	switch l.Mode {
	case "ghost":
		for i := range l.Steps {
			s := &l.Steps[i]
			s.Prompt = nil
			s.Count, s.Songs, s.More, s.Mine, s.Gig, s.Hint = 0, []loopSong{}, 0, false, nil, loopExplain[s.ID]
		}
		details := &startDetails{}
		line := "Elk liedje begint bij Kiezen: stel er een voor in Overleg."
		if f.Founder {
			line = "Elk liedje begint bij Kiezen. Begin hier zet de eerste stap."
			details.Kind = "founder"
		}
		l.Calm = &loopCalm{Details: details, Key: "Zo werkt de lus", Title: "Hier lopen straks jullie liedjes rond", Line: line}
	case "explain":
		for i := range l.Steps {
			l.Steps[i].Prompt = nil
			l.Steps[i].Hint, l.Steps[i].Mine = loopExplain[l.Steps[i].ID], false
		}
		l.Calm = &loopCalm{Details: &startDetails{N: len(f.Songs), Ready: len(kl)}, Key: "Zo werkt de band", Title: fmt.Sprintf("%s, %d klaar om te spelen", plural(len(f.Songs), "liedje", "liedjes"), len(kl)),
			Line: "Zo staat " + f.Band + " ervoor. Je eerste stappen staan in Begin hier.", Href: "/liedjes", Label: "Naar Liedjes"}
	default:
		l.cands = loopCandidates(f)
	}
	return l
}

func unitOf(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

// founderDays: a band its founder started this recently keeps its ghost loop
// among the others (keepLoops). Begin hier has no such term (F16).
const founderDays = 30

// startLoop reads one band's facts for the member and adds its loop to the
// page. Only for a band where the person plays (the caller checks the tier).
func (s *server) startLoop(r *http.Request, b store.MyBand, o *startOut, now time.Time, tab bool, proposals []loopProposal) {
	f := &loopFacts{Slug: b.Slug, Band: b.Name, Tier: b.Tier, Proposals: proposals, OpenParts: map[int64]string{}, Now: now}
	founded := false
	defer func() {
		if n := len(o.Loops); n > 0 && o.Loops[n-1].Slug == b.Slug {
			o.Loops[n-1].founded = founded
		}
	}()
	if s.sub(r, b.Slug, "/api/songs", &f.Songs) != http.StatusOK {
		return
	}
	today := now.Format("2006-01-02")
	if bf, err := s.st.Begin(r.Context(), b.ID, b.Member, member(r).Account, today); err == nil {
		f.Newcomer = tab && o.Begin.newcomer() && o.Begin.Slug == b.Slug
		f.Founder = tab && o.Begin != nil && o.Begin.Kind == "founder" && o.Begin.Open > 0 && o.Begin.Slug == b.Slug
		founded = bf.Founder && bf.Tier == store.TierLid && now.Sub(bf.BandCreated) < founderDays*24*time.Hour
		f.LastTake = bf.Take
		if bf.Take == nil {
			f.LastNight, _ = s.st.LastEveningOf(r.Context(), b.ID, today)
		}
		f.SetSeen = bf.Gig != nil && bf.Gig.Seen
	}
	if len(f.Songs) == 0 {
		o.Loops = append(o.Loops, buildLoop(f))
		return
	}
	// The member's own parts: the usual ones, else every role.
	if mr, err := s.st.MyRoles(r.Context(), b.Member); err == nil {
		f.Parts = mr.Usual
		if len(f.Parts) == 0 {
			f.Parts = mr.Roles
		}
	}
	uitzoeken := map[int64]bool{}
	for _, x := range f.Songs {
		if x.Status == "uitzoeken" {
			uitzoeken[x.ID] = true
		}
	}
	if len(uitzoeken) > 0 && len(f.Parts) > 0 {
		var roles []store.SongRoles
		if s.sub(r, b.Slug, "/api/songroles", &roles) == http.StatusOK {
			for _, sr := range roles {
				if !uitzoeken[sr.Song] {
					continue
				}
				for _, p := range sr.Parts {
					if p.State != "open" {
						continue
					}
					for _, mine := range f.Parts {
						if strings.EqualFold(p.Instrument, mine) || strings.EqualFold(p.Label, mine) {
							label := p.Label
							if label == "" {
								label = p.Instrument
							}
							if _, ok := f.OpenParts[sr.Song]; !ok {
								f.OpenParts[sr.Song] = label
							}
						}
					}
				}
			}
		}
	}
	var learn struct {
		EventDay string           `json:"event_day"`
		Items    []startLearnItem `json:"items"`
	}
	if s.sub(r, b.Slug, "/api/leerlijst", &learn) == http.StatusOK && len(learn.Items) > 0 {
		f.Learn = &startLearn{Slug: b.Slug, Day: learn.EventDay, Total: len(learn.Items), Items: learn.Items}
	}
	var p struct {
		Work []struct {
			ID   int64 `json:"id"`
			Song int64 `json:"song"`
			Done int64 `json:"done"`
		} `json:"work"`
		Gigs []store.Gig `json:"gigs"`
	}
	if s.sub(r, b.Slug, "/api/practice?today="+today, &p) == http.StatusOK {
		for _, w := range p.Work {
			f.Work = append(f.Work, loopWork{w.ID, w.Song, w.Done != 0})
		}
		if len(p.Gigs) > 0 {
			f.Gig = &p.Gigs[0]
		}
	}
	if f.Gig != nil {
		var k struct {
			Ready *store.Readiness `json:"ready"`
		}
		if s.sub(r, b.Slug, "/api/band/klaar", &k) == http.StatusOK {
			f.Ready = k.Ready
		}
	}
	var unread struct {
		Count  int                     `json:"count"`
		Latest []store.UnreadRecording `json:"latest"`
	}
	if s.sub(r, b.Slug, "/api/recordings/unread", &unread) == http.StatusOK {
		f.Unread, f.Latest = unread.Count, unread.Latest
		if len(f.Latest) > 3 {
			f.Latest = f.Latest[:3]
		}
		// A take of a song you learn or have not ticked for the set (the leerlijst first).
		var want []int64
		for _, it := range f.learnOpen() {
			want = append(want, it.Song)
		}
		want = append(want, f.setNotReady()...)
		if unread.Count > 0 && len(want) > 0 {
			f.TakeOfMine, _ = s.st.UnreadTakeOf(r.Context(), b.ID, b.Member, want)
			if f.TakeOfMine != nil && f.title(f.TakeOfMine.Song) == "" {
				f.TakeOfMine = nil
			}
		}
	}
	o.Loops = append(o.Loops, buildLoop(f))
}

// loopAllDone: the quiet box when nothing waits for the member.
func loopAllDone(l *startLoop) *loopCalm {
	for _, s := range l.Steps {
		if s.ID == stepKlaar {
			return &loopCalm{Details: &startDetails{Kind: "done", N: s.Count}, Key: "Jouw volgende stap", Title: "Niets dat op je wacht", Line: fmt.Sprintf("%s klaar om te spelen", plural(s.Count, "liedje", "liedjes")),
				Href: s.Href, Label: "Het repertoire"}
		}
	}
	return &loopCalm{Details: &startDetails{Kind: "done"}, Key: "Jouw volgende stap", Title: "Niets dat op je wacht"}
}

// keepLoops: the loops a page shows. A band with songs always; the empty
// ghost line only when that band is the member's only band, or one they just
// founded. The tab's band first; the others go behind its band switcher, so
// a member of two bands gets one tile, never two tall ones.
func keepLoops(loops []*startLoop, tab string, bands int) []*startLoop {
	var out []*startLoop
	for _, l := range loops {
		if l.Mode != "ghost" || bands <= 1 || l.founded {
			out = append(out, l)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Slug == tab && out[j].Slug != tab })
	return out
}

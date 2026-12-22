package server

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Begin hier on the start page (UX §4ad, *A newcomer's Vandaag* and *A new
// band*). Two people get rows nobody else generates for them:
//
//   - a newcomer, for the first 14 days in a band they did not start: the
//     week-1 jobs as steps of the band's loop (UX, *The band's way of
//     working*): the next rehearsal or gig that needs their answer (it opens
//     the day sheet, where Kom je? is answered; Oefenen, together),
//     the set for the next gig (Spelen), the last rehearsal to hear back
//     (Terugluisteren), and the roles row (startNoRoles). A lid in a band with
//     fewer than five songs also gets Zet er een liedje in and Stel een liedje
//     voor (Kiezen) until they added or proposed one. What to learn is the
//     Leren voor tile when the person has a leerlijst: it stays its own tile
//     with tick boxes, so Begin hier does not repeat it. The Kop says
//     "Welkom in {band}" while anything of this is left;
//   - the founder of a band in its first 30 days: invite the band, the first
//     songs, the first rehearsal. Above the account's own rows.
//
// Each row is one tap to where the job is done and goes once it is done:
// answered in the planner, the setlist opened (setlist_seen), the recording
// opened, roles chosen, someone joined, a song in, an event planned.

const (
	newcomerDays = 14
	founderDays  = 30
	// bandSongsFew: below this many songs a newcomer lid is asked to add or propose one.
	bandSongsFew = 5
)

type startBegin struct {
	Kind string      `json:"kind"` // newcomer | founder
	Slug string      `json:"slug"`
	Band string      `json:"band"`
	Rows []startTodo `json:"rows"`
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
	out.Begin, out.BandState = beginRows(f, b, now)
}

// beginRows: pure, from the facts to Begin hier (nil: nothing to begin) and the band's state.
func beginRows(f store.BeginFacts, b store.MyBand, now time.Time) (*startBegin, *startBandState) {
	var begin *startBegin
	add := func(t startTodo) {
		t.Group, t.Band = b.Slug, b.Name
		begin.Rows = append(begin.Rows, t)
	}
	switch {
	case !f.Founder && now.Sub(f.Joined) < newcomerDays*24*time.Hour && store.Full(f.Tier):
		begin = &startBegin{Kind: "newcomer", Slug: b.Slug, Band: b.Name, Rows: []startTodo{}}
		if a := f.Ask; a != nil {
			// Kom je? is answered on the day sheet only (UX §4ad): the row
			// points there, where the newcomer sees what it is and who comes.
			what := "Repetitie"
			if a.Kind == "optreden" {
				what = "Optreden"
			}
			hint := []string{"Kom je?"}
			if a.State == "voorstel" || a.State == "optie" {
				hint = append(hint, a.State)
			}
			if a.Start != "" {
				hint = append(hint, a.Start)
			}
			add(startTodo{Kind: "begin_planner", Details: &startDetails{Kind: a.Kind, Day: a.Day, State: a.State, Start: a.Start}, Icon: "calendar", Title: what + " " + dayNL(a.Day, now), Hint: strings.Join(hint, " · "),
				Href: fmt.Sprintf("/planner/%s?event=%d", a.Day[:min(7, len(a.Day))], a.Event)})
		}
		if g := f.Gig; g != nil && !g.Seen {
			hint := g.Name
			if g.Songs > 0 {
				hint += " · " + plural(g.Songs, "liedje", "liedjes")
			}
			add(startTodo{Kind: "begin_set", Details: &startDetails{Name: g.Name, Day: g.Day, N: g.Songs}, Icon: "list", Title: "De set voor " + dayNL(g.Day, now), Hint: hint, Href: fmt.Sprintf("/setlijsten/%d", g.Setlist)})
		}
		if t := f.Take; t != nil && t.Unread {
			add(startTodo{Kind: "begin_take", Details: &startDetails{Kind: t.Kind, Day: t.Day}, Icon: "listen", Title: "Luister " + takeWhat(t.Kind) + " van " + dayNL(t.Day, now) + " terug", Hint: "Opnames", Href: fmt.Sprintf("/opnames/%d", t.ID)})
		}
		// A band that is still nearly empty (E57): a lid who did not start it
		// adds a song or proposes one (Kiezen, the first step of the loop),
		// after the rows with a date. Both go once the band has bandSongsFew
		// songs or this lid put one in or proposed one.
		if f.Tier == store.TierLid && f.Songs < bandSongsFew && !f.MySongs {
			add(startTodo{Kind: "begin_add", Details: &startDetails{N: f.Songs}, Icon: "note", Title: "Zet er een liedje in", Hint: addHint(f.Songs), Href: "/liedjes"})
			add(startTodo{Kind: "begin_propose", Icon: "bulb", Title: "Stel een liedje voor", Hint: "De band luistert en kiest samen", Href: "/liedjes?voorstel=1"})
		}
	case f.Founder && f.Tier == store.TierLid && now.Sub(f.BandCreated) < founderDays*24*time.Hour:
		begin = &startBegin{Kind: "founder", Slug: b.Slug, Band: b.Name, Rows: []startTodo{}}
		if f.Others == 0 {
			add(startTodo{Kind: "begin_invite", Icon: "users", Title: "Nodig je bandleden uit", Hint: "Een uitnodigingslink bij Leden", Href: "/band/leden#uitnodigen"})
		}
		if f.Songs == 0 {
			add(startTodo{Kind: "begin_songs", Icon: "note", Title: "Zet je eerste liedjes erin", Hint: "Importeren, plakken of de voorbeeldliedjes", Href: "/liedjes"})
		}
		if f.Events == 0 {
			add(startTodo{Kind: "begin_plan", Icon: "calendar", Title: "Plan de eerste repetitie", Hint: "Kies een dag in de agenda; de band laat weten wie kan", Href: "/planner"})
		}
	}
	return begin, bandState(f, b, now)
}

// addHint: how full the library is, and the ways in.
func addHint(n int) string {
	if n == 0 {
		return "Nog leeg · plakken, een bestand of opzoeken"
	}
	return "Nu " + plural(n, "liedje", "liedjes") + " · plakken, een bestand of opzoeken"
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

// composeBegin moves the band's roles and a newcomer's recovery task into
// Begin hier. It returns the rows left for Te doen.
func composeBegin(out *startOut, todo []startTodo) (rows, rest []startTodo) {
	bg := out.Begin
	if bg == nil || bg.Kind == "founder" && len(bg.Rows) == 0 {
		return nil, todo // a set-up band: the founder's roles row stays in Te doen
	}
	rows = append(rows, bg.Rows...)
	var recovery *startTodo
	for _, t := range todo {
		if t.Kind == "roles" && t.Group == bg.Slug {
			if bg.Kind == "newcomer" {
				t.Hint = "Voor de agenda en de partijen"
			}
			rows = append(rows, t)
			continue
		}
		if bg.Kind == "newcomer" && t.Kind == "recovery" && t.Group == "" {
			t.Hint = "Om later weer in te loggen"
			recovery = &t
			continue
		}
		rest = append(rest, t)
	}
	if recovery != nil {
		rows = append(rows, *recovery)
	}
	learn := out.Learn != nil && out.Learn.Slug == bg.Slug
	if bg.Kind == "newcomer" && (len(rows) > 0 || learn) {
		n := len(rows)
		if learn {
			n++
		}
		out.Kop.Welcome, out.Kop.Steps = bg.Band, n
		out.Kop.Title = "Welkom in " + bg.Band
		out.Kop.Text = thingsNL(n) + " om mee te beginnen."
		out.Kop.Kind = "waiting"
	}
	return rows, rest
}

package server

import (
	"fmt"
	"net/http"
	"sort"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// startRegel: one of the regelaar's dates in the coming week on Straks (W23,
// A1 2B): a date the viewer may manage (store.MayManageEvent) that still
// needs them: somebody has not answered (the line counts and names them and
// offers Herinner, the planner's own reminder), somebody's standing answer
// is older than six weeks (the line names them and offers Opnieuw vragen,
// the date's group link; M22), or a voorstel or optie that everyone answered
// or whose line-up is complete while someone is silent (the line offers
// Bevestigen; M38). A confirmed
// date that everyone answered asks nothing and has no line.
type startRegel struct {
	Slug  string   `json:"slug"`
	Band  string   `json:"band"`
	Event int64    `json:"event"`
	Day   string   `json:"day"`
	Part  string   `json:"part"`
	Kind  string   `json:"kind"`
	State string   `json:"state"`
	Start string   `json:"start,omitempty"`
	Rev   int64    `json:"rev"`
	N     int      `json:"n"`               // players the date still waits for
	Names []string `json:"names,omitempty"` // their names, in member order
	Kan   int      `json:"kan"`             // answers so far (Bevestigen says how it stands)
	Maybe int      `json:"maybe"`
	Niet  int      `json:"niet"`
	NotIn int      `json:"not_in,omitempty"` // seats without an account or an answer (A2 M39): "+N nog niet binnen"
	// Remind: Herinner may go now (not begun, the first date of its day
	// part); Reminded: the band was already asked today (a Herinner, or the
	// ask a new date sends, askDate), so a tap would send nothing.
	Remind   bool `json:"remind,omitempty"`
	Reminded bool `json:"reminded,omitempty"`
	// Reask: the players whose standing answer for the date is older than
	// six weeks (M22): the line asks again through the date's group link,
	// never by push or mail (the passive member's bridge is the group app).
	Reask   []string `json:"reask,omitempty"`
	Confirm bool     `json:"confirm,omitempty"` // a voorstel or optie nobody owes an answer, or whose line-up is complete: Bevestigen
	// Complete: the line-up is played while someone is still silent (M38):
	// Bevestigen goes beside Herinner and the line names who is silent.
	Complete bool `json:"complete,omitempty"`
}

// regelDays: the coming week, today included (the regelaar's weekly look).
const regelDays = 7

// startRegelFor: per date of the coming week in a band that takes changes,
// in day order. The band's own route decides who may manage the date
// (bandKlaar fills Waiting only for them), so the names never reach anyone
// else; read-only bands and dates that began or were cancelled are left out.
func (s *server) startRegelFor(r *http.Request, bands []store.MyBand, agenda []store.MyEvent, now time.Time) []startRegel {
	today := now.Format("2006-01-02")
	last := now.AddDate(0, 0, regelDays-1).Format("2006-01-02")
	ws := map[string]int64{}
	for _, b := range bands {
		if store.Full(b.Tier) {
			ws[b.Slug] = b.ID
		}
	}
	evs := append([]store.MyEvent{}, agenda...)
	sort.SliceStable(evs, func(i, j int) bool {
		if evs[i].Day != evs[j].Day {
			return evs[i].Day < evs[j].Day
		}
		return store.EventStart(evs[i].Day, evs[i].Part, evs[i].Start).Before(store.EventStart(evs[j].Day, evs[j].Part, evs[j].Start))
	})
	readonly := map[string]bool{}
	slot := map[string]bool{} // band|day|part: the question is per day part, Herinner on its first date
	out := []startRegel{}
	for _, e := range evs {
		id, ok := ws[e.Slug]
		if !ok || e.Source != "" || !store.Full(e.Tier) || e.State == "geschrapt" || e.Since != "" ||
			(e.Kind != "optreden" && e.Kind != "repetitie") || e.Day < today || e.Day > last || !store.EventStart(e.Day, e.Part, e.Start).After(now) {
			continue
		}
		ro, seen := readonly[e.Slug]
		if !seen {
			ro = s.st.BandStatusOf(r.Context(), id).State == "readonly"
			readonly[e.Slug] = ro
		}
		if ro {
			continue
		}
		var k struct {
			Ready *store.Readiness `json:"ready"`
		}
		if s.sub(r, e.Slug, fmt.Sprintf("/api/band/klaar?event=%d", e.ID), &k) != http.StatusOK || k.Ready == nil || k.Ready.Waiting == nil {
			continue // not the viewer's to manage
		}
		key := fmt.Sprintf("%s|%s|%s", e.Slug, e.Day, e.Part)
		first := !slot[key]
		slot[key] = true
		a := k.Ready.Avail
		row := startRegel{Slug: e.Slug, Band: e.Band, Event: e.ID, Day: e.Day, Part: e.Part, Kind: e.Kind, State: e.State, Start: e.Start,
			N: len(k.Ready.Waiting), Names: k.Ready.Waiting, Kan: a.Kan, Maybe: a.Misschien, Niet: a.Niet, NotIn: a.NotIn, Reask: k.Ready.Reask}
		open := e.State == "voorstel" || e.State == "optie"
		switch {
		case row.N > 0:
			row.Remind = first
			if first {
				s.st.DB.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM reminder_days WHERE workspace_id = ? AND question = ? AND day = ?)`,
					id, "slot:"+e.Day+":"+e.Part, today).Scan(&row.Reminded)
			}
			// Bevestigen once the line-up is complete (M38, I21: silence never
			// counts): the silent players are named, Herinner stays beside it.
			if open && k.Ready.Lineup.Complete {
				ev, err := s.st.Event(r.Context(), id, e.ID)
				if err == nil {
					row.Rev, row.Confirm, row.Complete = ev.Rev, true, true
				}
			}
		case len(row.Reask) > 0:
		case open:
			ev, err := s.st.Event(r.Context(), id, e.ID)
			if err != nil {
				continue
			}
			row.Rev, row.Confirm = ev.Rev, true
		default:
			continue
		}
		out = append(out, row)
	}
	return out
}

package store

import (
	"context"
	"slices"
	"strings"
	"time"
)

// Readiness answers "Is the band ready for the gig?" (UX §4ad, Band →
// Overzicht, *Klaar voor {dag}?*). It is computed here once, for the band
// overview and for the start page: the next gig (else the next rehearsal),
// the set's songs by their band status, who of the players can come, and
// the crew tasks nobody took yet. Band totals only: never a person's own
// practice state, never a figure per member.
type Readiness struct {
	Event ReadyEvent  `json:"event"`
	Songs *ReadySongs `json:"songs,omitempty"` // nil without a setlist
	Avail ReadyAvail  `json:"avail"`
	// CrewOpen: the crew tasks of a confirmed gig without a confirmed helper (role codes, crew.go).
	CrewOpen []string `json:"crew_open"`
	// Lineup: whether every part of the date's line-up is played
	// (eventlineup.go, the planner's Compleet) and the parts still open,
	// misschien or waiting for an answer. Parts only, never who.
	Lineup ReadyLineup `json:"lineup"`
	// Waiting: the names of the players the date still waits for (Wie
	// antwoordt nog, S97 P1), in the band's member order. Set only by
	// FillWaiting for someone who may manage the date; null otherwise.
	Waiting []string `json:"waiting"`
	// Reask: the players whose standing answer for this date is older than
	// six weeks (StandingStale, M22), asked again through the date's group
	// link; set by FillWaiting like Waiting, omitted otherwise.
	Reask []string `json:"reask,omitempty"`
	open  []Member // the players counted in Avail.Open
	reask []int64  // their ids, in answer order
}

// FillWaiting names who the date still waits for, for m who may manage
// it (MayManageEvent); it leaves Waiting null for anyone else.
func (s *Store) FillWaiting(ctx context.Context, m Member, r *Readiness) error {
	if r == nil {
		return nil
	}
	e, err := s.Event(ctx, m.Workspace.ID, r.Event.ID)
	if err != nil || !MayManageEvent(m, e) {
		return err
	}
	r.Waiting = []string{}
	for _, x := range r.open {
		r.Waiting = append(r.Waiting, x.DisplayName)
	}
	if len(r.reask) > 0 {
		ms, err := s.Members(ctx, m.Workspace.ID)
		if err != nil {
			return err
		}
		for _, x := range ms {
			if slices.Contains(r.reask, x.ID) {
				r.Reask = append(r.Reask, x.DisplayName)
			}
		}
	}
	return nil
}

// ReadyLineup is the date's line-up as a band total.
type ReadyLineup struct {
	Complete bool     `json:"complete"`
	Parts    int      `json:"parts"`
	Missing  []string `json:"missing"`
}

// ReadyEvent is the event the readiness is for.
type ReadyEvent struct {
	ID          int64  `json:"id"`
	Day         string `json:"day"`
	Part        string `json:"part"`
	Kind        string `json:"kind"`
	State       string `json:"state"`
	Start       string `json:"start,omitempty"`
	Place       string `json:"place,omitempty"`
	Setlist     int64  `json:"setlist,omitempty"`
	SetlistName string `json:"setlist_name,omitempty"`
}

// ReadySongs counts the set's songs by status; Open names those not yet Klaar, in set order.
type ReadySongs struct {
	Total     int         `json:"total"`
	Klaar     int         `json:"klaar"`
	Oefenen   int         `json:"oefenen"`
	Uitzoeken int         `json:"uitzoeken"` // uitzoeken and suggestie together
	Open      []ReadySong `json:"open"`
}

// ReadySong is one set song that is not Klaar yet.
type ReadySong struct {
	ID     int64  `json:"id"`
	Title  string `json:"title"`
	Status string `json:"status"`
}

// ReadyAvail counts the players' answers for the event's day part. A
// stale standing "kan" counts as misschien, as in the planner (quorum.ts).
type ReadyAvail struct {
	Kan       int `json:"kan"`
	Misschien int `json:"misschien"`
	Niet      int `json:"niet"`
	Open      int `json:"open"`
	// NotIn: seats without an account and without an answer (A2 M39): "nog
	// niet binnen". They count once someone answers for them, never as an
	// open answer the band waits for.
	NotIn int `json:"not_in"`
}

// readyOpenMax: how many open titles the tile names.
const readyOpenMax = 6

// Readiness: the band's readiness for its next gig from today on, else its
// next rehearsal; nil when neither is planned. Only optie and bevestigd
// count as planned: a voorstel is still a question. m must be a player
// (lid or invaller); the caller checks the tier.
func (s *Store) Readiness(ctx context.Context, m Member, today string) (*Readiness, error) {
	ws := m.Workspace.ID
	evs, err := s.events(ctx, `e.workspace_id = ? AND e.day >= ? AND e.state IN ('optie', 'bevestigd') AND e.kind IN ('optreden', 'repetitie')`, ws, today)
	if err != nil {
		return nil, err
	}
	var ev *Event
	for i := range evs {
		if evs[i].Kind == "optreden" {
			ev = &evs[i]
			break
		}
	}
	if ev == nil && len(evs) > 0 {
		ev = &evs[0]
	}
	if ev == nil {
		return nil, nil
	}
	return s.readinessOf(ctx, m, ev)
}

// ReadinessFor: the same readiness for one appointment of the band (the
// gig's own page, I09: *Klaar voor {dag}?* sits on top of the gig). nil when
// the band has no such rehearsal or gig, or it is cancelled.
func (s *Store) ReadinessFor(ctx context.Context, m Member, id int64) (*Readiness, error) {
	evs, err := s.events(ctx, `e.workspace_id = ? AND e.id = ? AND e.state != 'geschrapt' AND e.kind IN ('optreden', 'repetitie')`, m.Workspace.ID, id)
	if err != nil || len(evs) == 0 {
		return nil, err
	}
	return s.readinessOf(ctx, m, &evs[0])
}

func (s *Store) readinessOf(ctx context.Context, m Member, ev *Event) (*Readiness, error) {
	ws := m.Workspace.ID
	var err error
	out := &Readiness{CrewOpen: []string{}, Event: ReadyEvent{ID: ev.ID, Day: ev.Day, Part: ev.Part, Kind: ev.Kind, State: ev.State,
		Start: ev.Start, Place: ev.Place, Setlist: ev.Setlist, SetlistName: ev.SetlistName}}

	if ev.Setlist != 0 {
		if out.Songs, err = s.readySongs(ctx, ws, ev.Setlist); err != nil {
			return nil, err
		}
	}

	// The players' answers for that day part (with answers filled in from their other bands).
	p, err := s.Planner(ctx, m, ev.Day, ev.Day, false)
	if err != nil {
		return nil, err
	}
	ms, err := s.Members(ctx, ws)
	if err != nil {
		return nil, err
	}
	// The date's line-up (eventlineup.go) and who it waits for: the leden,
	// the invallers it names and those asked for it otherwise (asked.go).
	// An unasked invaller's answer still counts, their silence does not.
	slots := []LineupSlot{}
	var subs []string
	var asked []int64
	for _, e := range p.Events {
		if e.ID == ev.ID {
			slots, subs, asked = e.Lineup, e.Subs, e.Asked
		}
	}
	inLineup := map[int64]bool{}
	for _, sl := range slots {
		inLineup[sl.Member] = true
	}
	player, expected := map[int64]bool{}, map[int64]bool{}
	for _, x := range ms {
		if Full(x.Tier) && !x.Memoriam {
			player[x.ID] = true
			expected[x.ID] = x.Tier == TierLid || inLineup[x.ID] || slices.Contains(asked, x.ID)
		}
	}
	answer := map[int64]string{}
	answered := map[int64]bool{}
	stale := time.Now().Add(-StaleAfter).Unix()
	for _, a := range p.Availability {
		if !player[a.Member] || a.Part != ev.Part || answered[a.Member] {
			continue
		}
		answered[a.Member] = true
		switch {
		case StandingStale(a, stale):
			// A standing answer nobody confirmed for six weeks is asked
			// again (M22); its "kan" weighs as a maybe meanwhile.
			if expected[a.Member] {
				out.reask = append(out.reask, a.Member)
			}
			if a.Answer == "niet" {
				out.Avail.Niet++
				answer[a.Member] = "niet"
			} else {
				out.Avail.Misschien++
				answer[a.Member] = "misschien"
			}
		case a.Answer == "kan":
			out.Avail.Kan++
			answer[a.Member] = "kan"
		case a.Answer == "misschien":
			out.Avail.Misschien++
			answer[a.Member] = "misschien"
		case a.Answer == "niet":
			out.Avail.Niet++
			answer[a.Member] = "niet"
		default:
			answered[a.Member] = false
		}
	}
	// A band of one (E95): her date counts as covered until she answers
	// otherwise herself (quorum.ts withSoleLid; nobody asks her, askOpen).
	if one := SoleLid(ms); one != 0 && !answered[one] {
		answered[one], answer[one] = true, "kan"
		out.Avail.Kan++
	}
	for _, x := range ms {
		if player[x.ID] && !answered[x.ID] && x.Seat {
			if expected[x.ID] {
				out.Avail.NotIn++
			}
			continue
		}
		if player[x.ID] && !answered[x.ID] && expected[x.ID] {
			out.Avail.Open++
			out.open = append(out.open, x)
		}
	}
	states, complete := ResolveLineup(slots, lineupPlayers(ms), func(id int64) string { return answer[id] }, subs)
	out.Lineup = ReadyLineup{Complete: complete, Parts: len(states), Missing: []string{}}
	for _, x := range states {
		if x.State != SlotOptional && x.State != SlotPlays && x.State != SlotOver && x.State != SlotSub {
			role := x.Role
			if role == "" {
				role = "speler"
			}
			out.Lineup.Missing = append(out.Lineup.Missing, role)
		}
	}

	if ev.Kind == "optreden" && ev.State == "bevestigd" {
		roles, err := column(ctx, s.DB, `SELECT j.role FROM crew_jobs j WHERE j.workspace_id = ? AND j.event_id = ?
			AND NOT EXISTS (SELECT 1 FROM crew_active h WHERE h.job_id = j.id AND h.state = 'confirmed')
			AND NOT EXISTS (SELECT 1 FROM crew_guests g WHERE g.job_id = j.id) ORDER BY j.id`, ws, ev.ID)
		if err != nil {
			return nil, err
		}
		out.CrewOpen = roles
	}
	return out, nil
}

// readySongs: the setlist's band songs by status (a song listed twice counts once).
func (s *Store) readySongs(ctx context.Context, ws, setlist int64) (*ReadySongs, error) {
	var body string
	if err := s.DB.QueryRowContext(ctx, `SELECT body_json FROM setlists WHERE workspace_id = ? AND id = ?`, ws, setlist).Scan(&body); err != nil {
		return nil, err
	}
	ids := setlistSongs(body)
	songs, err := s.readySongStates(ctx, ws, ids)
	if err != nil {
		return nil, err
	}
	return countReadySongs(ids, songs), nil
}

func (s *Store) readySongStates(ctx context.Context, ws int64, ids []int64) (map[int64]ReadySong, error) {
	songs := map[int64]ReadySong{}
	// A full season of setlists can exceed SQLite's parameter limit.
	for len(ids) > 0 {
		group := ids[:min(900, len(ids))]
		ids = ids[len(group):]
		args := []any{ws}
		for _, id := range group {
			args = append(args, id)
		}
		rows, err := s.DB.QueryContext(ctx, `SELECT id, title, status FROM songs WHERE workspace_id = ? AND deleted_at IS NULL AND id IN (?`+strings.Repeat(",?", len(group)-1)+`)`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var x ReadySong
			if err := rows.Scan(&x.ID, &x.Title, &x.Status); err != nil {
				rows.Close()
				return nil, err
			}
			songs[x.ID] = x
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return songs, nil
}

func countReadySongs(ids []int64, songs map[int64]ReadySong) *ReadySongs {
	out := &ReadySongs{Open: []ReadySong{}}
	seen := map[int64]bool{}
	for _, id := range ids {
		x, ok := songs[id]
		if !ok || seen[id] {
			continue
		}
		seen[id] = true
		out.Total++
		switch x.Status {
		case "klaar":
			out.Klaar++
			continue
		case "oefenen":
			out.Oefenen++
		default:
			out.Uitzoeken++
		}
		if len(out.Open) < readyOpenMax {
			out.Open = append(out.Open, x)
		}
	}
	return out
}

// GigProgress is the band status of a set plus the viewer's own learning
// progress, never another person's ticks or any song titles.
type GigProgress struct {
	Total   int  `json:"total"`
	Klaar   int  `json:"klaar"`
	ToLearn *int `json:"to_learn,omitempty"`
}

// UpcomingProgress batches setlists and song states across all visible dates.
func (s *Store) UpcomingProgress(ctx context.Context, m Member, events []Event) (map[int64]GigProgress, error) {
	ws := m.Workspace.ID
	out := map[int64]GigProgress{}
	var keys []any
	sets := map[int64][]int64{}
	gigs := map[int64]int64{}
	for _, e := range events {
		if e.Kind != "optreden" || e.State == "geschrapt" {
			continue
		}
		gigs[e.ID] = e.Setlist
		if _, ok := sets[e.Setlist]; !ok && e.Setlist != 0 {
			sets[e.Setlist] = nil
			keys = append(keys, e.Setlist)
		}
	}
	if len(gigs) == 0 {
		return out, nil
	}
	var ids []int64
	if len(keys) > 0 {
		rows, err := s.DB.QueryContext(ctx, `SELECT id,body_json FROM setlists WHERE workspace_id=? AND id IN (?`+strings.Repeat(",?", len(keys)-1)+`)`, append([]any{ws}, keys...)...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var key int64
			var body string
			if err := rows.Scan(&key, &body); err != nil {
				return nil, err
			}
			sets[key] = setlistSongs(body)
			ids = append(ids, sets[key]...)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	slices.Sort(ids)
	songs, err := s.readySongStates(ctx, ws, slices.Compact(ids))
	if err != nil {
		return nil, err
	}
	// Only read the viewer's ticks. Loading the practice list here would
	// also look up references and kept parts individually for every song.
	rows, err := s.DB.QueryContext(ctx, `SELECT coalesce(l.event_id,0), i.song_id, i.done_at IS NOT NULL
	 FROM learn_lists l JOIN work_items i ON i.learn_list=l.id JOIN songs s ON s.id=i.song_id AND s.deleted_at IS NULL
	 WHERE l.workspace_id=? AND l.member_id=?`, ws, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var target int64
	mine := map[int64]bool{}
	todo := 0
	for rows.Next() {
		var song int64
		var done bool
		if err := rows.Scan(&target, &song, &done); err != nil {
			return nil, err
		}
		mine[song] = done
		if !done {
			todo++
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	progress := map[int64]GigProgress{}
	for key, set := range sets {
		ready := countReadySongs(set, songs)
		result := GigProgress{Total: ready.Total, Klaar: ready.Klaar}
		seen := map[int64]bool{}
		for _, id := range set {
			done, ok := mine[id]
			if !ok || seen[id] {
				continue
			}
			seen[id] = true
			if result.ToLearn == nil {
				result.ToLearn = new(int)
			}
			if !done {
				(*result.ToLearn)++
			}
		}
		progress[key] = result
	}
	for event, key := range gigs {
		result := progress[key]
		if target == event {
			result.ToLearn = &todo
		}
		out[event] = result
	}
	return out, nil
}

// BandYear: what the band did this calendar year, as band totals (UX §4ad,
// *Dit jaar*): gigs played (Gespeeld), rehearsals that took place, the
// distinct band songs played and the song played most often.
type BandYear struct {
	Year     int    `json:"year"`
	Gigs     int    `json:"gigs"`
	Sessions int    `json:"sessions"`
	Songs    int    `json:"songs"`
	Top      string `json:"top,omitempty"`
	TopN     int    `json:"top_n,omitempty"`
}

// BandYear counts the current year up to today.
func (s *Store) BandYear(ctx context.Context, ws int64, now time.Time) (BandYear, error) {
	y := BandYear{Year: now.Year()}
	from, to := now.Format("2006")+"-01-01", now.Format("2006-01-02")
	if err := s.DB.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM played WHERE workspace_id = ?1 AND kind = 'optreden' AND day BETWEEN ?2 AND ?3),
		(SELECT count(*) FROM events WHERE workspace_id = ?1 AND kind = 'repetitie' AND state = 'bevestigd' AND day BETWEEN ?2 AND ?3),
		(SELECT count(DISTINCT s.song_id) FROM played_songs s JOIN played p ON p.id = s.played_id
			WHERE p.workspace_id = ?1 AND p.day BETWEEN ?2 AND ?3 AND s.song_id > 0)`, ws, from, to).Scan(&y.Gigs, &y.Sessions, &y.Songs); err != nil {
		return y, err
	}
	err := s.DB.QueryRowContext(ctx, `SELECT s.title, count(*) n FROM played_songs s JOIN played p ON p.id = s.played_id
		WHERE p.workspace_id = ? AND p.day BETWEEN ? AND ? AND s.song_id > 0 GROUP BY s.song_id ORDER BY n DESC, max(p.day) DESC LIMIT 1`, ws, from, to).Scan(&y.Top, &y.TopN)
	if err != nil && y.Songs > 0 {
		return y, err
	}
	return y, nil
}

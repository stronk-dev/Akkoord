package server

import (
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Only return the next step. In particular a recommendation is not a copy
// of the event (address), a personal post (identity) or a contact request.
type sceneStep struct {
	Title    string `json:"title"`
	Hint     string `json:"hint"`
	Path     string `json:"path"`
	Action   string `json:"action"`
	priority int
}

// The two week preview contains no street address or attendee identifiers.
// Notices in the first week stay ordinary steps and have no day.
type sceneWeekStep struct {
	sceneStep
	Day   string `json:"day,omitempty"`
	Kind  string `json:"kind,omitempty"`
	Spot  bool   `json:"spot,omitempty"`
	Going bool   `json:"going,omitempty"`
	Host  bool   `json:"host,omitempty"`
	Place string `json:"place,omitempty"`
}

// Only the signed-in person sees their progress. An unfinished welcome
// can be resumed after probation; none of these flags grant permission.
func (s *server) firstSceneSteps(r *http.Request, m store.Member, card store.MusicianCard, mine []store.Post) any {
	ctx := r.Context()
	var created, inviter int64
	if err := s.st.DB.QueryRowContext(ctx, `SELECT created_at,coalesce(invited_by,0) FROM accounts WHERE id=?`, m.Account).Scan(&created, &inviter); err != nil {
		return nil
	}
	if created+store.ProbationDays*86400 <= s.now().Unix() && r.URL.Query().Get("welkom") != "1" {
		return nil
	}
	via := ""
	if inviter > 0 {
		via = s.st.PersonName(ctx, inviter)
	}
	until, day := "", ""
	if at := s.st.ProbationUntil(ctx, m.Account); at > 0 {
		until = prikDate(at)
		day = time.Unix(at, 0).Format(time.DateOnly)
	}
	var intro int64
	var saidHi bool
	s.st.DB.QueryRowContext(ctx, `SELECT intro, EXISTS(SELECT 1 FROM messages WHERE conversation_id=cafe.intro AND author_account=? AND deleted=0) FROM cafe LIMIT 1`, m.Account).Scan(&intro, &saidHi)
	available := slices.ContainsFunc(mine, func(p store.Post) bool { return p.Person && p.Kind == "beschikbaar" })
	return map[string]any{"name": s.st.PersonName(ctx, m.Account), "via": via, "until": until, "until_day": day, "card": card.On, "available": available, "list": len(s.st.InvalOptInOf(ctx, m.Account).Instruments) > 0, "intro": intro, "hello": saidHi}
}

func (s *server) sceneForYou(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	now := s.now()
	full := store.Full(m.Tier)
	home := m.Tier == store.TierHome
	card, err := s.st.Card(ctx, m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	region, words, err := s.scenePreferences(r, card)
	if err != nil {
		serverErr(w, err)
		return
	}
	local := func(id string) bool {
		return r.URL.Query().Get("overal") == "1" || region == "" || regionKey(id) == region
	}
	waiting, calls := []sceneStep{}, []sceneStep{}
	week, nextWeek := []sceneWeekStep{}, []sceneWeekStep{}
	extra := []sceneWeekStep{}
	var tip *store.MomentCard
	var questions []store.InvalQuestion
	if full || home {
		questions, err = s.st.InvalQuestions(ctx, m.Account)
		if err != nil {
			serverErr(w, err)
			return
		}
		for i := range questions {
			questions[i].RegionName = regionName(questions[i].Region)
		}
		opt := s.st.InvalOptInOf(ctx, m.Account)
		if len(opt.Instruments) > 0 {
			calls = append(calls, sceneStep{"Op de invallerlijst", strings.Join(opt.Instruments, ", "), "/ik/muzikantkaart", "Aanpassen", 0})
		}
	}
	if full {
		s.pushNotices(s.st.MaybeSamen(ctx, m.Account))
		may := store.MomentMay{Ask: s.invalMay(ctx, m, "ask").OK, List: s.invalMay(ctx, m, "list").OK}
		tip, err = s.st.MomentFor(ctx, m, may, "scene")
		if err != nil {
			serverErr(w, err)
			return
		}
		if tip != nil && tip.Region != "" {
			tip.Region = regionName(tip.Region)
		}
		if err := s.bandCalls(r, &calls); err != nil {
			serverErr(w, err)
			return
		}
	}
	if s.st.ProbationUntil(ctx, m.Account) == 0 {
		in, _, err := s.st.Contacts(ctx, m.Account)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, x := range in {
			waiting = append(waiting, sceneStep{"Contactverzoek", x.From, "/overleg/inbox#pvIn", "Beantwoorden", 0})
		}
	}
	mine, err := s.st.MyPosts(ctx, m)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, p := range mine {
		if p.ClosedAt != 0 || p.ExpiresAt <= now.Unix() || p.Band != 0 && !full {
			continue
		}
		title := scenePostLabel(p)
		path := fmt.Sprintf("/scene/prikbord/%d", p.ID)
		until := time.Unix(p.ExpiresAt, 0).Format("02-01")
		status := "Geen open reacties"
		if p.Person {
			xs, err := s.st.Interests(ctx, m, p.ID)
			if err != nil {
				serverErr(w, err)
				return
			}
			for _, x := range xs {
				if x.State == "open" {
					status = "Interesse ontvangen"
					waiting = append(waiting, sceneStep{"Een band heeft interesse", title, path, "Bekijken", 0})
					break
				}
			}
		} else if p.Open > 0 {
			xs, err := s.st.Reactions(ctx, m, p.ID)
			if err != nil {
				serverErr(w, err)
				return
			}
			for _, x := range xs {
				if x.State == "open" {
					status = "Reactie ontvangen"
					waiting = append(waiting, sceneStep{"Reactie van " + x.Who, title, path, "Beantwoorden", 0})
				}
			}
		}
		calls = append(calls, sceneStep{title, status + " · loopt tot " + until, path, "Bekijken", 0})
	}
	// People without a band can answer as themselves.
	if full || home || m.Tier == store.TierAanhang {
		player := full || home && card.On
		agenda, err := s.st.SceneAgenda(ctx, m.Account, now.AddDate(0, 0, -14).Format(time.DateOnly), player)
		if err != nil {
			serverErr(w, err)
			return
		}
		if err := s.matchOpenings(r, agenda, words); err != nil {
			serverErr(w, err)
			return
		}
		// Calendar boundaries use the server's civil date, including weeks
		// that span a clock change or the turn of the year.
		monday := now.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
		first := monday.Format(time.DateOnly)
		next := monday.AddDate(0, 0, 7).Format(time.DateOnly)
		end := monday.AddDate(0, 0, 14).Format(time.DateOnly)
		for _, e := range agenda {
			link := fmt.Sprintf("/scene/%d", e.ID)
			past := e.Day < now.Format(time.DateOnly)
			if past {
				if full && e.Mine == "going" && e.Kind == "jam" && store.SamenOpen(e.Day, now) {
					if people, err := s.st.SamenPeople(ctx, e.SceneEvent, m.Account); err == nil && len(people) > 0 {
						waiting = append(waiting, sceneStep{"Nog eens spelen?", e.BandName, link, "Kiezen", 0})
					}
				}
			}
			if e.Day < first || e.Day >= end || e.State != "bevestigd" || !local(e.Region) || e.Kind == "gig" && !e.Followed && !e.Host {
				continue
			}
			label := map[string]string{"gig": "Optreden", "jam": "Jam", "open": "Open repetitie"}[e.Kind]
			hint := []string{dayNL(e.Day, now)}
			if e.Start != "" {
				hint = append(hint, e.Start)
			}
			if e.Venue != "" {
				hint = append(hint, e.Venue, e.City)
			}
			if e.Region != "" {
				hint = append(hint, regionName(e.Region))
			}
			priority := 3
			if e.Followed {
				priority = 2
			}
			action := "Ik kom"
			if e.Kind == "jam" && player && !e.Host && !past {
				action = "Ik speel mee"
				if e.Match != "" {
					priority = 1
					hint = append(hint, "plek voor "+e.Match)
				}
			}
			if e.Mine != "" || e.Host || past {
				action = "Bekijken"
			}
			if e.Day <= now.AddDate(0, 0, 1).Format(time.DateOnly) {
				priority = 0
			}
			names := []string{}
			for _, f := range e.Faces {
				names = append(names, f.Name)
			}
			if len(names) > 0 {
				line := "Gaan: " + strings.Join(names, ", ")
				if e.Others {
					line += " en anderen"
				}
				hint = append(hint, line)
			}
			row := sceneWeekStep{
				sceneStep: sceneStep{label + " · " + e.BandName, strings.Join(hint, " · "), link, action, priority},
				Day:       e.Day, Kind: map[string]string{"gig": "optreden", "jam": "jam", "open": "podium"}[e.Kind],
				Spot: player && e.Kind == "jam" && !e.Host && !past && e.Match != "", Going: !e.Host && e.Mine == "going", Host: e.Host, Place: e.City,
			}
			if past {
				// Keep earlier evenings on the staff without offering sign-up.
				extra = append(extra, row)
			} else if e.Day < next {
				week = append(week, row)
			} else {
				nextWeek = append(nextWeek, row)
			}
		}
	}
	board, err := s.st.Board(ctx, m, store.PostFilter{})
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, p := range board {
		if p.Mine || !local(p.Region) {
			continue
		}
		if p.Kind == "gezocht" {
			if !slices.ContainsFunc(p.Instruments, func(i string) bool { return matchesInstrument(card.Instruments, i) }) {
				continue
			}
		} else if p.Kind != "teleen" && p.Kind != "ruimte" {
			continue
		}
		week = append(week, sceneWeekStep{sceneStep: sceneStep{scenePostLabel(p), regionName(p.Region), fmt.Sprintf("/scene/prikbord/%d", p.ID), "Bekijken", 3}})
	}
	sort.SliceStable(week, func(i, j int) bool { return week[i].priority < week[j].priority })
	// Keep the five recommendations above the fold without turning a
	// sixth evening into a rest in the score.
	limit := min(len(week), 5)
	for _, e := range week[limit:] {
		if e.Day != "" {
			extra = append(extra, e)
		}
	}
	var welcome any
	if (home || full) && r.URL.Query().Get("welkom") != "0" {
		welcome = s.firstSceneSteps(r, m, card, mine)
	}
	music, err := s.listeningPage(ctx, m, listenFilter{part: "volg", size: 3})
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"music": music.Items, "welcome": welcome, "waiting": waiting, "questions": questions, "calls": calls, "tip": tip, "today": now.Format(time.DateOnly), "week": week[:limit], "more_evenings": extra, "next_week": nextWeek, "region": regionName(region)})
}

func scenePostLabel(p store.Post) string {
	kind := map[string]string{"gezocht": "Gezocht", "beschikbaar": "Beschikbaar", "teleen": "Te leen", "ruimte": "Ruimte", "support": "Voorprogramma", "les": "Les"}[p.Kind]
	if p.Title != "" {
		return kind + " · " + p.Title
	}
	if len(p.Instruments) > 0 {
		return kind + " · " + strings.Join(p.Instruments, ", ")
	}
	return kind
}

func matchesInstrument(inst []string, name string) bool {
	for _, i := range inst {
		if strings.EqualFold(name, i) || slices.Contains(store.InvalMatch(name), i) || slices.Contains(store.InvalMatch(i), name) {
			return true
		}
	}
	return false
}

func (s *server) bandCalls(r *http.Request, calls *[]sceneStep) error {
	ctx, m := r.Context(), member(r)
	rows, err := s.st.DB.QueryContext(ctx, `SELECT DISTINCT event_id FROM invaller_requests WHERE workspace_id=? AND state='open' AND day>=? AND event_id IS NOT NULL ORDER BY day,event_id`, m.Workspace.ID, s.now().Format(time.DateOnly))
	if err != nil {
		return err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		requests, err := s.st.InvalRequests(ctx, m, id)
		if err != nil {
			return err
		}
		for _, q := range requests {
			if q.State != "open" {
				continue
			}
			path := fmt.Sprintf("/planner/%s?event=%d&vraag=%d", q.Day[:7], q.Event, q.ID)
			title := "Invaller gezocht"
			if q.Kind == "jam" {
				title = "Jam-oproep"
				path = fmt.Sprintf("/scene/%d", q.Event)
			}
			hint := "Nog geen reactie"
			if len(q.Answers) > 0 {
				hint = q.Answers[0].Name + " kan"
			}
			*calls = append(*calls, sceneStep{title + " · " + q.Instrument, dayNL(q.Day, s.now()) + " · " + hint, path, "Bekijken", 0})
		}
	}
	return nil
}

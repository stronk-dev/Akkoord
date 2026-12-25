package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func beginKinds(b *startBegin) string {
	if b == nil {
		return "<nil>"
	}
	var k []string
	for _, r := range b.Rows {
		mark := ""
		if r.Done {
			mark = "+"
		}
		k = append(k, mark+r.Kind)
	}
	return fmt.Sprintf("%s %d/%d:%s", b.Kind, b.Done, b.Total, strings.Join(k, ","))
}

// Begin hier per role (UX §4ad, design I20 §8.2–8.8): who gets which rows,
// that each ticks itself off by doing it (done rows at the bottom, "+"),
// that a row which cannot be done is left out of the count, and that there
// is no term.
func TestBeginRowsPerRole(t *testing.T) {
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.Local)
	band := store.MyBand{Slug: "de-demoband", Name: "De Demoband", Tier: store.TierLid}
	empty := func() store.BeginFacts {
		return store.BeginFacts{Joined: now.AddDate(0, 0, -45), BandCreated: now.AddDate(0, 0, -45), Tier: store.TierLid, Founder: true}
	}
	full := func() store.BeginFacts {
		return store.BeginFacts{Joined: now.AddDate(0, 0, -2), BandCreated: now.AddDate(-1, 0, 0), Tier: store.TierLid, Others: 5, Songs: 9, SongsAtJoin: 9, Klaar: 7, Events: 4,
			Ask:  &store.BeginAsk{Event: 7, Kind: "repetitie", Day: "2026-12-23", Part: "avond", Start: "19:30", State: "voorstel"},
			Gig:  &store.BeginGig{Event: 8, Day: "2026-12-25", Place: "De Muziekkamer", Setlist: 3, Name: "Live aan de kade", Songs: 7},
			Set:  &store.BeginGig{Event: 8, Kind: "optreden", Day: "2026-12-25", Place: "De Muziekkamer", Setlist: 3, Name: "Live aan de kade", Songs: 7},
			Take: &store.BeginTake{ID: 11, Day: "2026-12-17", Kind: "repetitie", Unread: true}}
	}
	few := func() store.BeginFacts {
		f := full()
		f.Songs, f.SongsAtJoin, f.Events, f.Ask, f.Gig, f.Set, f.Take = 3, 3, 0, nil, nil, nil, nil
		return f
	}
	cases := []struct {
		name string
		f    store.BeginFacts
		edit func(f *store.BeginFacts)
		want string
	}{
		// §8.2 Oprichter.
		{"founder on day 45 without members: the whole list", empty(), func(f *store.BeginFacts) {},
			"founder 0/6:begin_invite,begin_songs,roles,begin_plan,begin_setlist,begin_record"},
		{"founder: sample songs do not count", empty(), func(f *store.BeginFacts) { f.Songs, f.OwnSongs = 8, 4 },
			"founder 0/6:begin_invite,begin_songs,roles,begin_plan,begin_setlist,begin_record"},
		{"founder: songs, a member, roles, a date in; ticked at the bottom", empty(), func(f *store.BeginFacts) {
			f.OwnSongs, f.Others, f.HasRoles, f.Events = 5, 1, true, 1
		}, "founder 4/6:begin_setlist,begin_record,+begin_invite,+begin_songs,+roles,+begin_plan"},
		{"founder: a recording of anyone counts", empty(), func(f *store.BeginFacts) { f.Recordings, f.Setlists = 1, 2 },
			"founder 2/6:begin_invite,begin_songs,roles,begin_plan,+begin_setlist,+begin_record"},
		// §8.3 Lid in een volle band.
		{"lid in a full band", full(), func(f *store.BeginFacts) {},
			"lid 0/6:begin_planner,begin_set,begin_take,roles,begin_work,recovery"},
		{"lid: answered, opened the set and the take: done", full(), func(f *store.BeginFacts) {
			f.Answered, f.SetSeen, f.TakeSeen, f.Ask = true, true, true, nil
		}, "lid 3/6:roles,begin_work,recovery,+begin_planner,+begin_set,+begin_take"},
		{"lid: answered once, a new date does not undo it", full(), func(f *store.BeginFacts) { f.Answered = true },
			"lid 1/6:begin_set,begin_take,roles,begin_work,recovery,+begin_planner"},
		{"lid: nothing to answer, no set, no recording yet: those rows do not count", full(), func(f *store.BeginFacts) {
			f.Ask, f.Gig, f.Set, f.Take = nil, nil, nil, nil
		}, "lid 0/3:roles,begin_work,recovery"},
		{"lid: a rehearsal with a set and no gig yet: the set row is the rehearsal's (W33)", full(), func(f *store.BeginFacts) {
			f.Gig, f.Set = nil, &store.BeginGig{Event: 6, Kind: "repetitie", Day: "2026-12-22", Setlist: 4, Name: "Donderdag", Songs: 5}
		}, "lid 0/6:begin_planner,begin_set,begin_take,roles,begin_work,recovery"},
		{"lid: roles, werklijst, a second way in", full(), func(f *store.BeginFacts) { f.HasRoles, f.Work, f.SecondWay = true, true, true },
			"lid 3/6:begin_planner,begin_set,begin_take,+roles,+begin_work,+recovery"},
		{"invaller founder is not a founder's list", empty(), func(f *store.BeginFacts) { f.Tier = store.TierInvaller },
			"invaller 0/1:recovery"},
		// §8.4 Lid in een bijna lege band.
		{"lid in a nearly empty band", few(), func(f *store.BeginFacts) {},
			"lid_few 0/4:begin_add,roles,begin_date,recovery"},
		{"lid_few: the first rehearsal has a set: its row comes in (W33)", few(), func(f *store.BeginFacts) {
			f.Events, f.Set = 1, &store.BeginGig{Event: 6, Kind: "repetitie", Day: "2026-12-22", Setlist: 4, Name: "Donderdag", Songs: 2}
		}, "lid_few 0/4:begin_add,begin_set,roles,recovery"},
		{"lid_few: a date to answer comes in", few(), func(f *store.BeginFacts) {
			f.Ask, f.Events = &store.BeginAsk{Event: 7, Kind: "repetitie", Day: "2026-12-23", Part: "avond", State: "voorstel"}, 1
		}, "lid_few 0/4:begin_add,begin_planner,roles,recovery"},
		{"lid_few: proposed a song, planned a date", few(), func(f *store.BeginFacts) { f.MySongs, f.Events, f.MyEvents = true, 1, 1 },
			"lid_few 2/4:roles,recovery,+begin_add,+begin_date"},
		{"lid_few: the band reached five songs: done, and the list stays", few(), func(f *store.BeginFacts) { f.Songs = 6 },
			"lid_few 1/4:roles,begin_date,recovery,+begin_add"},
		// §8.5 Invaller.
		{"invaller", full(), func(f *store.BeginFacts) {
			f.Tier, f.Learn, f.LearnSongs, f.GigPage = store.TierInvaller, true, 4, &store.BeginGig{Event: 8, Day: "2026-12-25"}
		}, "invaller 0/4:begin_planner,begin_learn,begin_gig,recovery"},
		{"invaller: leerlijst and Draaiboek opened", full(), func(f *store.BeginFacts) {
			f.Tier, f.Learn, f.GigPage = store.TierInvaller, true, &store.BeginGig{Event: 8, Day: "2026-12-25"}
			f.State.Learn, f.State.Page = 1, 1
		}, "invaller 2/4:begin_planner,recovery,+begin_learn,+begin_gig"},
		// §8.7 Aanhang.
		{"aanhang: a gig to answer, takes, notices", full(), func(f *store.BeginFacts) {
			f.Tier, f.FanGig, f.FanTakes = store.TierAanhang, &store.BeginGig{Event: 9, Day: "2026-12-27"}, true
		}, "aanhang 0/3:begin_rsvp,begin_listen,begin_notify"},
		{"aanhang without a gig or a take: only the notices", full(), func(f *store.BeginFacts) { f.Tier = store.TierAanhang },
			"aanhang 0/1:begin_notify"},
		{"aanhang: said Ja, ik kom, listened, notices on", full(), func(f *store.BeginFacts) {
			f.Tier, f.FanAnswered, f.TakeSeen, f.GigNotices = store.TierAanhang, true, true, true
		}, "aanhang 3/3:+begin_rsvp,+begin_listen,+begin_notify"},
		// §8.8 Coach: the bands, the set of the next rehearsal, a reaction or a lesbrief.
		{"coach", full(), func(f *store.BeginFacts) {
			f.Tier, f.Coach, f.CoachBands = store.TierInvaller, true, 2
			f.Rehearsal = &store.BeginGig{Event: 6, Day: "2026-12-22", Setlist: 4, Name: "Repetitieset", Songs: 5}
		}, "coach 0/3:coach_bands,coach_set,coach_react"},
		{"coach: every band opened, the set read, a take reacted on", full(), func(f *store.BeginFacts) {
			f.Tier, f.Coach, f.CoachBands, f.CoachOpened, f.SetSeen, f.Reacted = store.TierInvaller, true, 2, 2, true, true
		}, "coach 3/3:+coach_bands,+coach_set,+coach_react"},
		{"coach without a rehearsal set: that row does not count", full(), func(f *store.BeginFacts) {
			f.Tier, f.Coach, f.CoachBands, f.CoachOpened = store.TierInvaller, true, 1, 1
		}, "coach 1/2:coach_react,+coach_bands"},
	}
	for _, c := range cases {
		f := c.f
		c.edit(&f)
		b, _ := beginRows(f, band, now)
		if got := beginKinds(b); got != c.want {
			t.Errorf("%s:\n got %s\nwant %s", c.name, got, c.want)
		}
	}

	// The coach's rows point to the Coaching tile, the rehearsal's set and
	// the newest take, each with chapter 19 (Coachen).
	cf := full()
	cf.Tier, cf.Coach, cf.CoachBands = store.TierInvaller, true, 2
	cf.Rehearsal = &store.BeginGig{Event: 6, Day: "2026-12-22", Setlist: 4, Name: "Repetitieset", Songs: 5}
	if cb, _ := beginRows(cf, band, now); cb.Rows[0].Href != "/vandaag#tCoach" || cb.Rows[1].Href != "/setlijsten/4" || cb.Rows[1].Title != "Lees de set voor di 22 dec" ||
		cb.Rows[2].Href != "/opnames/11" || cb.Rows[0].Chapter != 19 || cb.Rows[1].Chapter != 19 || cb.Rows[2].Chapter != 19 {
		t.Fatalf("coach rows = %+v", cb.Rows)
	}

	// The rows name the date and point to where it is done; each has its
	// chapter (Hoe?) and place (Hoe werkt dit?).
	b, _ := beginRows(full(), band, now)
	p := b.Rows[0]
	if d := p.Details; d == nil || d.Kind != "repetitie" || d.Day != "2026-12-23" || d.State != "voorstel" || d.Start != "19:30" {
		t.Fatalf("missing event facts for the localised row: %+v", d)
	}
	if p.Title != "Zeg of je komt: repetitie wo 23 dec" || p.Hint != "Kom je? · voorstel · 19:30" || p.Href != "/planner/2026-12?event=7" || p.Group != band.Slug || p.Chapter != 8 || p.Place != "agenda" {
		t.Fatalf("planner row = %+v", p)
	}
	if s := b.Rows[1]; s.Title != "Bekijk de set voor het optreden van vr 25 dec" || s.Hint != "Live aan de kade · 7 liedjes" || s.Href != "/setlijsten/3" || s.Chapter != 6 {
		t.Fatalf("set row = %+v", s)
	}
	if h := b.Rows[2]; h.Title != "Luister de repetitie van do 17 dec terug" || h.Href != "/opnames/11" || h.Chapter != 7 {
		t.Fatalf("take row = %+v", h)
	}
	for _, r := range b.Rows {
		if r.Chapter == 0 || r.Place == "" || r.Href == "" || r.Title == "" {
			t.Fatalf("row without chapter, place or link: %+v", r)
		}
	}
	// A recording of an evening with an appointment opens that evening (I09).
	if f := full(); true {
		f.Take.Event = 7
		if b, _ := beginRows(f, band, now); b.Rows[2].Href != "/afspraak/7?fase=erna" {
			t.Fatalf("take row of an evening = %+v", b.Rows[2])
		}
	}
	if !b.New || !b.newcomer() {
		t.Fatalf("joined two days ago and shown now: new in the band")
	}
	f := full()
	f.State.Shown = now.AddDate(0, 0, -1).Unix()
	f.Joined = now.AddDate(-1, 0, 0)
	if b, _ := beginRows(f, band, now); b.New {
		t.Fatalf("a member of a year who first saw the list yesterday is not welcomed")
	}

	// Zo staat de band ervoor: only without roles, one line per fact.
	_, st := beginRows(full(), band, now)
	if st == nil || len(st.Lines) != 3 || st.Lines[0].Text != "9 liedjes, 7 klaar om te spelen" || st.Lines[1].Text != "Volgende optreden vr 25 dec in De Muziekkamer · setlijst Live aan de kade" ||
		st.Lines[2].Text != "Laatste opname: de repetitie van do 17 dec" {
		t.Fatalf("band state = %+v", st)
	}
}

// The lists without a band (§8.6, §8.8).
func TestBeginRowsWithoutBand(t *testing.T) {
	h := beginHostRows(store.BeginHostFacts{Nights: 1, Night: 12})
	if got := beginKinds(h); got != "host 1/4:host_open,host_share,host_list,+host_night" || h.Rows[0].Href != "/scene/12" {
		t.Fatalf("host = %s %+v", got, h.Rows[0])
	}
	h = beginHostRows(store.BeginHostFacts{Nights: 2, Night: 12, Open: true, State: store.BeginState{Share: 1, List: 1}})
	if got := beginKinds(h); got != "host 4/4:+host_night,+host_open,+host_share,+host_list" {
		t.Fatalf("host done = %s", got)
	}
	nb := beginNoBandRows(store.BeginNoBandFacts{Card: true})
	if got := beginKinds(nb); got != "noband 1/3:noband_scene,noband_join,+noband_card" {
		t.Fatalf("noband = %s", got)
	}
}

// Shown, Klaar for one day, then gone; hidden stays hidden; a list done
// before anyone saw it never says Klaar.
func TestBeginShow(t *testing.T) {
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.Local)
	open := func() *startBegin { return &startBegin{Total: 6, Open: 3, Done: 3} }
	done := func() *startBegin { return &startBegin{Total: 6, Done: 6} }
	day := int64(24 * 60 * 60)
	cases := []struct {
		name  string
		bg    *startBegin
		st    store.BeginState
		want  beginShowing
		klaar bool
	}{
		{"first time", open(), store.BeginState{}, beginFirst, false},
		{"seen before", open(), store.BeginState{Shown: now.Unix() - 40*day}, beginShown, false},
		{"Niet meer tonen", open(), store.BeginState{Shown: 1, Hidden: now.Unix()}, beginHide, false},
		{"just done: Klaar starts", done(), store.BeginState{Shown: 1}, beginDoneNow, true},
		{"Klaar the same day", done(), store.BeginState{Shown: 1, Done: now.Unix() - 3600}, beginShown, true},
		{"the day after: gone", done(), store.BeginState{Shown: 1, Done: now.Unix() - day - 1}, beginHide, true},
		{"done before it was ever shown: no Klaar", done(), store.BeginState{}, beginHide, false},
		{"done once, a new open row does not bring it back", open(), store.BeginState{Shown: 1, Done: 2}, beginHide, false},
		{"nothing can be done: nothing to show", &startBegin{}, store.BeginState{}, beginHide, false},
	}
	for _, c := range cases {
		if got := beginShow(c.bg, c.st, now); got != c.want || c.bg.Klaar != c.klaar {
			t.Errorf("%s: %v klaar %v, want %v klaar %v", c.name, got, c.bg.Klaar, c.want, c.klaar)
		}
	}
}

// The composer: the roles and recovery rows move into Begin hier, the Kop
// welcomes someone new, and Begin hier keeps its counts.
func TestComposeBegin(t *testing.T) {
	now := time.Now()
	band := store.MyBand{Slug: "b", Name: "De Demoband", Tier: store.TierLid}
	f := store.BeginFacts{Joined: now, BandCreated: now.AddDate(-1, 0, 0), Tier: store.TierLid, Others: 3, Songs: 9, SongsAtJoin: 9,
		Take: &store.BeginTake{ID: 5, Day: now.Format("2006-01-02"), Unread: true}}
	begin, _ := beginRows(f, band, now)
	out := &startOut{Shape: "full", Begin: begin, NewTakes: &startNewTakes{Slug: "b", Count: 1, Latest: 5},
		Todo: []startTodo{{Kind: "roles", Group: "b", Band: "De Demoband"}, {Kind: "recovery"}, {Kind: "roles", Group: "other"}},
		Next: []store.MyEvent{}, Learn: &startLearn{Slug: "b", Total: 2}}
	out.Kop = startKop{Text: "Drie dingen wachten op je.", Kind: "waiting"}
	ws := composeWidgets(out, startFacts{now: now, full: []store.MyBand{band}})
	var ids []string
	var data map[string]any
	for _, w := range ws {
		ids = append(ids, w.ID)
		if w.ID == "begin" {
			data = w.Data.(map[string]any)
		}
		if w.ID == "todo" {
			for _, r := range w.Data.(map[string]any)["rows"].([]startTodo) {
				if r.Kind == "roles" && r.Group == "b" {
					t.Fatalf("the roles row stayed in Te doen")
				}
			}
		}
	}
	rows := data["rows"].([]startTodo)
	if len(rows) != 4 || rows[0].Kind != "begin_take" || rows[1].Kind != "roles" || rows[3].Kind != "recovery" || data["total"] != 4 || data["done"] != 0 || data["kind"] != "lid" {
		t.Fatalf("Begin hier = %+v", data)
	}
	all := strings.Join(ids, ",")
	if strings.Contains(all, "account") {
		t.Fatalf("recovery appears twice: %s", all)
	}
	if out.Kop.Title != "Welkom in De Demoband" || out.Kop.Text != "Vier dingen om mee te beginnen, en je leerlijst." {
		t.Fatalf("newcomer Kop = %+v", out.Kop)
	}

	// A founder: the list comes first, the Kop stays Vandaag.
	f = store.BeginFacts{Founder: true, Joined: now, BandCreated: now, Tier: store.TierLid}
	begin, _ = beginRows(f, band, now)
	out = &startOut{Shape: "full", Begin: begin, Todo: []startTodo{{Kind: "recovery", Icon: "key", Title: "Bewaar je herstelcode"}}, Next: []store.MyEvent{}}
	ws = composeWidgets(out, startFacts{now: now, full: []store.MyBand{band}})
	ids = nil
	for _, w := range ws {
		ids = append(ids, w.ID)
	}
	if all := strings.Join(ids, ","); !strings.HasPrefix(all, "begin,") || out.Kop.Title != "" {
		t.Fatalf("founder widgets = %s, Kop %+v", all, out.Kop)
	}
}

// End to end through the API: the lists tick themselves off by doing the
// thing; Niet meer tonen holds on the server (every device); Hulp lists what
// was hidden and brings it back.
func TestStartBegin(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Demoband")
	sanne := joined(t, ts, st, ws, "Sanne")
	slug := bandSlug(t, sanne, "De Demoband")

	// The founder of an empty band on day 45: the whole list, still there.
	st.DB.Exec(`UPDATE workspaces SET created_at = created_at - 45*86400 WHERE id = ?`, ws)
	st.DB.Exec(`UPDATE members SET created_at = created_at - 45*86400 WHERE workspace_id = ?`, ws)
	v, raw := startOf(t, sanne, slug)
	if got := beginOf(t, v); got != "founder 0/6:begin_invite,begin_songs,roles,begin_plan,begin_setlist,begin_record" || !strings.Contains(v.ids(), "begin,") {
		t.Fatalf("founder on day 45: %s in %s (%s)", got, v.ids(), raw)
	}

	song, _ := mkSong(t, sanne, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	var sl struct{ ID int64 }
	want(t, sanne.do("POST", "/api/setlists", map[string]any{"name": "Winter", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	gigDay := time.Now().AddDate(0, 0, 6).Format("2006-01-02")
	want(t, sanne.do("POST", "/api/planner/events", map[string]any{"day": gigDay, "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": sl.ID}, nil), 201)
	if v, _ := startOf(t, sanne, slug); beginOf(t, v) != "founder 2/6:begin_invite,begin_songs,roles,begin_record,+begin_plan,+begin_setlist" {
		t.Fatalf("founder after a setlist and a gig: %s", beginOf(t, v))
	}

	// Kees joins as lid while the band has one song: the list of a nearly empty band.
	kees := newClient(t, ts.URL)
	inviteAs(t, sanne, sanne, kees, "lid", "Kees")
	v, raw = startOf(t, kees, slug)
	// The gig has a set: a nearly empty band's list has the set row too (W33).
	if got := beginOf(t, v); got != "lid_few 0/5:begin_add,begin_planner,begin_set,roles,recovery" {
		t.Fatalf("new lid rows = %s (%s)", got, raw)
	}
	// Zeg of je komt carries the day part, so Kan and Kan niet answer on the row itself (S49).
	if !regexp.MustCompile(`"details":\{"day":"` + gigDay + `","kind":"optreden"[^}]*"part":"avond"[^}]*\},"kind":"begin_planner"`).MatchString(raw) {
		t.Fatalf("begin_planner without its day part: %s", raw)
	}
	if v.Kop.Title != "Welkom in De Demoband" || v.Kop.Text != "Vijf dingen om mee te beginnen." {
		t.Fatalf("newcomer Kop = %+v", v.Kop)
	}
	// Kees proposes a song and answers the gig: two of five.
	want(t, kees.do("POST", "/api/b/"+slug+"/threads", map[string]any{"kind": "add", "title": "Haven bij nacht"}, nil), 201)
	want(t, kees.do("PUT", "/api/b/"+slug+"/planner/availability", map[string]any{"day": gigDay, "part": "avond", "answer": "kan"}, nil), 204)
	if v, raw := startOf(t, kees, slug); beginOf(t, v) != "lid_few 2/5:begin_set,roles,recovery,+begin_add,+begin_planner" {
		t.Fatalf("after proposing and answering: %s (%s)", beginOf(t, v), raw)
	}
	// Muziek maken is on Band → Overzicht (P0-24): Zo staat de band ervoor tells a newcomer without roles how the band stands.
	if v.BandState == nil || strings.Contains(raw, `"id":"loop"`) {
		t.Fatalf("newcomer: Zo staat de band ervoor, no loop on Vandaag = %s", raw)
	}
	if v, _ := startOf(t, sanne, slug); beginOf(t, v) != "founder 3/6:begin_songs,roles,begin_record,+begin_invite,+begin_plan,+begin_setlist" {
		t.Fatalf("someone joined: %s", beginOf(t, v))
	}

	// Niet meer tonen: gone for this band, on every device of Kees; Hulp lists it.
	want(t, kees.do("PUT", "/api/b/"+slug+"/begin/hidden", map[string]bool{"hidden": true}, nil), 204)
	if v, _ := startOf(t, kees, slug); beginOf(t, v) != "" || v.Kop.Title != "" {
		t.Fatalf("hidden: %s, Kop %+v", beginOf(t, v), v.Kop)
	}
	var hidden struct{ Hidden []store.BeginHiddenItem }
	want(t, kees.do("GET", "/api/me/begin/hidden", nil, &hidden), 200)
	if len(hidden.Hidden) != 1 || hidden.Hidden[0].Slug != slug || hidden.Hidden[0].Band != "De Demoband" {
		t.Fatalf("Hulp's list = %+v", hidden)
	}
	if v, _ := startOf(t, sanne, slug); !strings.HasPrefix(beginOf(t, v), "founder ") {
		t.Fatalf("Kees's choice is his own: Sanne still sees hers")
	}
	want(t, kees.do("PUT", "/api/b/"+slug+"/begin/hidden", map[string]bool{"hidden": false}, nil), 204)
	if v, _ := startOf(t, kees, slug); beginOf(t, v) != "lid_few 2/5:begin_set,roles,recovery,+begin_add,+begin_planner" {
		t.Fatalf("back from Hulp: %s", beginOf(t, v))
	}

	// The marks: only the known ones; a band's mark needs a band.
	want(t, kees.do("POST", "/api/me/begin/mark", map[string]string{"mark": "alles"}, nil), 400)
	want(t, kees.do("PUT", "/api/me/begin/hidden", map[string]any{"kind": "elders", "hidden": true}, nil), 400)
	want(t, kees.do("POST", "/api/b/"+slug+"/me/begin/mark", map[string]string{"mark": "page"}, nil), 204)
	var page int64
	st.DB.QueryRow(`SELECT coalesce(page_at, 0) FROM begin_hidden b JOIN members m ON m.id = b.member_id WHERE m.workspace_id = ? AND m.display_name = 'Kees'`, ws).Scan(&page)
	if page == 0 {
		t.Fatalf("the page mark was not kept")
	}

	// Every row done: Klaar for one day, then gone.
	want(t, kees.do("PUT", "/api/b/"+slug+"/planner/roles", map[string]any{"roles": []string{"gitaar"}}, nil), 200)
	st.DB.Exec(`UPDATE accounts SET recovery_hash = x'00' WHERE id = (SELECT account_id FROM members WHERE workspace_id = ? AND display_name = 'Kees')`, ws)
	want(t, kees.do("POST", "/api/b/"+slug+"/setlists/"+itoa(sl.ID)+"/seen", nil, nil), 204) // opening the gig's set ticks its row (W33)
	v, raw = startOf(t, kees, slug)
	if beginOf(t, v) != "lid_few 5/5:+begin_add,+begin_planner,+begin_set,+roles,+recovery" || !strings.Contains(raw, `"klaar":true`) {
		t.Fatalf("all done: Klaar: %s (%s)", beginOf(t, v), raw)
	}
	st.DB.Exec(`UPDATE begin_hidden SET done_at = done_at - 2*86400`)
	if v, _ := startOf(t, kees, slug); beginOf(t, v) != "" {
		t.Fatalf("the day after Klaar: gone, got %s", beginOf(t, v))
	}
}

// An organiser's evening and an account without a band get their own list.
func TestStartBeginWithoutBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Demoband")
	anna := joined(t, ts, st, ws, "Anna")
	slug := bandSlug(t, anna, "De Demoband")
	var acct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE workspace_id = ?`, ws).Scan(&acct)
	day := time.Now().AddDate(0, 0, 9).Format("2006-01-02")
	if _, err := st.DB.Exec(`INSERT INTO events(workspace_id, owner_account, host_name, day, part, kind) VALUES (NULL, ?, 'Anna', ?, 'avond', 'repetitie')`, acct, day); err != nil {
		t.Fatal(err)
	}
	v, raw := startOf(t, anna, slug)
	got := ""
	for _, w := range v.Widgets {
		if w.ID == "begin_host" {
			got = string(w.Data)
		}
	}
	if !strings.Contains(got, `"kind":"host"`) || !strings.Contains(got, `"total":4`) || !strings.Contains(got, `"done":1`) {
		t.Fatalf("host list: %s (%s)", got, raw)
	}
	want(t, anna.do("POST", "/api/me/begin/mark", map[string]string{"mark": "share"}, nil), 204)
	want(t, anna.do("POST", "/api/me/begin/mark", map[string]string{"mark": "list"}, nil), 204)
	if v, _ := startOf(t, anna, slug); !strings.Contains(widgetData(v, "begin_host"), `"done":3`) {
		t.Fatalf("shared and opened the list: %s", widgetData(v, "begin_host"))
	}
	want(t, anna.do("PUT", "/api/me/begin/hidden", map[string]any{"kind": "host", "hidden": true}, nil), 204)
	if v, _ := startOf(t, anna, slug); widgetData(v, "begin_host") != "" {
		t.Fatalf("hidden host list stays: %s", v.ids())
	}
	var hidden struct{ Hidden []store.BeginHiddenItem }
	want(t, anna.do("GET", "/api/me/begin/hidden", nil, &hidden), 200)
	if len(hidden.Hidden) != 1 || hidden.Hidden[0].Kind != "host" {
		t.Fatalf("Hulp's list = %+v", hidden)
	}
}

func widgetData(v startView, id string) string {
	for _, w := range v.Widgets {
		if w.ID == id {
			return string(w.Data)
		}
	}
	return ""
}

func beginOf(t *testing.T, v startView) string {
	t.Helper()
	for _, w := range v.Widgets {
		if w.ID == "begin" {
			var d struct {
				Kind        string
				Total, Done int
				Rows        []struct {
					Kind string
					Done bool
				}
			}
			if err := json.Unmarshal(w.Data, &d); err != nil {
				t.Fatal(err)
			}
			var k []string
			for _, r := range d.Rows {
				mark := ""
				if r.Done {
					mark = "+"
				}
				k = append(k, mark+r.Kind)
			}
			return fmt.Sprintf("%s %d/%d:%s", d.Kind, d.Done, d.Total, strings.Join(k, ","))
		}
	}
	return ""
}

// An admin always has the Beheer tile on Vandaag (E57): quiet when nothing
// waits, the waiting things by kind otherwise (each language from counts).
func TestStartAdminTileStays(t *testing.T) {
	calm := adminRole([]adminWait{{Key: "requests"}, {Key: "server"}})
	if !calm.Calm || calm.Text != "Niets wacht op je · naar Beheer" || calm.Href != "/beheer" || len(calm.Counts) != 0 {
		t.Fatalf("nothing waits: %+v", calm)
	}
	busy := adminRole([]adminWait{{Key: "requests", N: 1}, {Key: "problems", N: 2}, {Key: "server"}})
	if busy.Calm || busy.Text != "Beheer · 1 bandaanvraag · 2 problemen" || busy.Counts["requests"] != 1 || busy.Counts["problems"] != 2 || len(busy.Counts) != 2 {
		t.Fatalf("two kinds wait: %+v", busy)
	}

	// Through the API: the tile is there for an admin whatever waits (a
	// nearly full disk of the host may count as a serverpunt here), never
	// for anyone else.
	stamp := filepath.Join(t.TempDir(), "backup.stamp")
	if err := os.WriteFile(stamp, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	ts, st := setupWith(t, WithBackupStamp(stamp))
	ws, _ := st.CreateWorkspace(context.Background(), "De Demoband")
	anna := joined(t, ts, st, ws, "Anna")
	slug := bandSlug(t, anna, "De Demoband")
	if v, raw := startOf(t, anna, slug); len(v.Roles) != 0 {
		t.Fatalf("not an admin: no Beheer line: %s", raw)
	}
	makeAdmin(t, st, anna)
	v, raw := startOf(t, anna, slug)
	if len(v.Roles) != 1 || v.Roles[0].Role != "admin" || v.Roles[0].Counts["problems"] != 0 || v.Roles[0].Counts["requests"] != 0 {
		t.Fatalf("admin with nothing waiting: %s", raw)
	}
	if _, ok := v.widget("beheer"); !ok {
		t.Fatalf("admin with nothing waiting: no Beheer tile: %s", v.ids())
	}
	want(t, anna.do("POST", "/api/problems", map[string]any{"note": "De speler stopt"}, nil), 200)
	v, raw = startOf(t, anna, slug)
	if len(v.Roles) != 1 || v.Roles[0].Calm || v.Roles[0].Counts["problems"] != 1 || !strings.Contains(v.Roles[0].Text, "1 probleem") {
		t.Fatalf("admin with a problem waiting: %s", raw)
	}
}

package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Fictional band De Wolven on za 19 dec 2026 (UX §4ao, the personas).
var loopNow = time.Date(2026, 12, 19, 12, 0, 0, 0, time.Local)

func loopBand() []store.SongInfo {
	songs := []store.SongInfo{
		{ID: 41, Title: "Lichtjes langs de dijk", Status: "suggestie"},
		{ID: 31, Title: "Papieren vliegers", Status: "uitzoeken"},
		{ID: 32, Title: "Haven bij nacht", Status: "uitzoeken"},
		{ID: 21, Title: "Zoutwater", Status: "oefenen"},
		{ID: 22, Title: "Avondrood", Status: "oefenen"},
	}
	for i, t := range []string{"Brug van glas", "Late tram", "Oktoberlicht", "Rode laarzen", "Wind uit zee", "Zondagsjas", "De lange weg", "Klein verhaal"} {
		songs = append(songs, store.SongInfo{ID: int64(i + 1), Title: t, Status: "klaar", UpdatedAt: int64(i)})
	}
	return songs
}

func loopGigFacts() *store.Gig {
	return &store.Gig{Day: "2026-12-25", Setlist: 7, Name: "Kerst in De Ruif", Songs: []int64{1, 2, 21, 3, 22}}
}

// lid: the facts of a guitarist in De Wolven with two proposals to vote on.
func bram() *loopFacts {
	return &loopFacts{Slug: "de-wolven", Band: "De Wolven", Tier: store.TierLid, Parts: []string{"gitaar"}, Songs: loopBand(),
		Proposals: []loopProposal{{ID: 81, Kind: "add", Title: "Lichtjes langs de dijk", Song: 41}, {ID: 82, Kind: "add", Title: "Koffie om drie"}},
		OpenParts: map[int64]string{31: "gitaar"}, Gig: loopGigFacts(), SetSeen: true, Now: loopNow,
		Work: []loopWork{{ID: 5, Song: 1, Done: true}, {ID: 6, Song: 2, Done: true}, {ID: 7, Song: 3, Done: true}}}
}

func TestLoopNextStepPerMember(t *testing.T) {
	// Bram: the vote first; with Beslissen already on the page, his own open part.
	b := bram()
	cands := loopCandidates(b)
	if n := pickLoop(cands, nil); n == nil || n.Step != stepKiezen || n.Title != "Stem over 2 voorstellen" || !n.Waits {
		t.Fatalf("Bram without Beslissen: %+v", n)
	}
	n := pickLoop(cands, map[string]bool{"decide": true})
	if n == nil || n.Step != stepUitzoeken || n.Title != "Kies je partij in Papieren vliegers" || n.Href != "/liedjes/31" || !n.Waits {
		t.Fatalf("Bram with Beslissen above: %+v", n)
	}
	// With nothing undated left: the set song he has not ticked (Zoutwater), a calm step.
	b.Proposals, b.OpenParts = nil, nil
	n = pickLoop(loopCandidates(b), nil)
	if n == nil || n.Step != stepOefenen || n.Title != "Oefen Zoutwater" || n.Waits || !strings.Contains(n.Line, "vr 25 dec") {
		t.Fatalf("Bram, set song: %+v", n)
	}

	// Noor, drums: voted on everything, no drum part open, the set not opened yet.
	noor := bram()
	noor.Parts, noor.OpenParts, noor.SetSeen = []string{"drums"}, map[int64]string{}, false
	for i := range noor.Proposals {
		noor.Proposals[i].Voted = true
	}
	n = pickLoop(loopCandidates(noor), map[string]bool{"decide": true})
	if n == nil || n.Step != stepSpelen || n.Title != "Loop de set van vr 25 dec door" || n.Href != "/setlijsten/7" {
		t.Fatalf("Noor: %+v", n)
	}
	// A drummer with the drum part open in Haven bij nacht gets that, per part.
	noor.OpenParts = map[int64]string{32: "drums"}
	if n = pickLoop(loopCandidates(noor), nil); n == nil || n.Title != "Kies je partij in Haven bij nacht" || !strings.HasPrefix(n.Line, "Drums nog open") {
		t.Fatalf("Noor, drums open: %+v", n)
	}

	// Vera, invaller: Leren voor holds the leerlijst, so the take of a song on it.
	vera := &loopFacts{Slug: "de-wolven", Band: "De Wolven", Tier: store.TierInvaller, Songs: loopBand(), Gig: loopGigFacts(), Now: loopNow,
		Learn:     &startLearn{Items: []startLearnItem{{Song: 21, Title: "Zoutwater"}, {Song: 22, Title: "Avondrood"}, {Song: 1, Title: "Brug van glas", Done: true}}},
		Proposals: []loopProposal{{ID: 81, Kind: "add", Title: "Lichtjes langs de dijk"}}, OpenParts: map[int64]string{31: "toetsen"},
		Unread: 2, Latest: []store.UnreadRecording{{ID: 913, Day: "2026-12-17"}}, TakeOfMine: &store.LoopTake{ID: 913, Song: 21, Day: "2026-12-17"}}
	n = pickLoop(loopCandidates(vera), map[string]bool{"learn": true})
	if n == nil || n.Step != stepTerug || n.Title != "Hoor hoe Zoutwater klonk" || n.Href != "/opnames/913" || !strings.Contains(n.Line, "leerlijst") {
		t.Fatalf("Vera: %+v", n)
	}
	for _, c := range loopCandidates(vera) {
		if c.Step == stepKiezen || c.Step == stepUitzoeken {
			t.Fatalf("an invaller is never asked to vote or pick a part: %+v", c)
		}
	}
	// Without the take, and Leren voor on the page: nothing is pointed at twice.
	vera.TakeOfMine, vera.Unread, vera.Latest = nil, 0, nil
	if n = pickLoop(loopCandidates(vera), map[string]bool{"learn": true}); n != nil {
		t.Fatalf("Vera, all covered: %+v", n)
	}
	if n = pickLoop(loopCandidates(vera), nil); n == nil || n.Title != "Leer Zoutwater" {
		t.Fatalf("Vera, no Leren voor: %+v", n)
	}
}

func TestLoopShapes(t *testing.T) {
	l := buildLoop(bram())
	if l.Mode != "full" || len(l.Steps) != 6 || l.Steps[0].ID != stepKiezen || l.Steps[5].ID != stepTerug {
		t.Fatalf("lid: %+v", l)
	}
	k, u, sp := l.Steps[0], l.Steps[1], l.Steps[4]
	if k.Count != 2 || !k.Mine || k.Hint != "Stem over 2 voorstellen" {
		t.Fatalf("Kiezen: %+v", k)
	}
	if u.Hint != "Papieren vliegers: gitaar nog open" || !u.Songs[0].Me || u.Href != "/liedjes?status=uitzoeken" {
		t.Fatalf("Uitzoeken: %+v", u)
	}
	if sp.Gig == nil || sp.Gig.Total != 5 || sp.Gig.Klaar != 3 || sp.Gig.Oefenen != 2 || sp.Href != "/setlijsten/7" || sp.Hint != "vr 25 dec · 3 van 5 klaar" {
		t.Fatalf("Spelen: %+v %+v", sp, sp.Gig)
	}
	if l.Steps[3].Count != 8 || len(l.Steps[3].Songs) != loopMaxSongs || l.Steps[3].More != 2 || l.Steps[3].Songs[0].Title != "Klein verhaal" {
		t.Fatalf("Klaar: the newest first, six named and a count: %+v", l.Steps[3])
	}

	// Invaller: three steps, Oefenen is the leerlijst.
	inv := bram()
	inv.Tier = store.TierInvaller
	inv.Learn = &startLearn{Items: []startLearnItem{{Song: 21, Title: "Zoutwater"}, {Song: 1, Title: "Brug van glas", Done: true}}}
	l = buildLoop(inv)
	if l.Mode != "invaller" || len(l.Steps) != 3 || l.Steps[0].ID != stepOefenen || l.Steps[0].Unit != "op je leerlijst" || l.Steps[0].Hint != "1 van 2 geleerd · nog Zoutwater" || l.Steps[0].Href != "/oefenen?lijst=1" {
		t.Fatalf("invaller: %+v", l.Steps)
	}

	// A newcomer while Begin hier shows: each step in one line, the band's state, no call-out.
	nw := bram()
	nw.Newcomer = true
	l = buildLoop(nw)
	if l.Mode != "explain" || l.cands != nil || l.Calm == nil || l.Calm.Details == nil || l.Calm.Details.N != 13 || l.Calm.Details.Ready != 8 || l.Calm.Title != "13 liedjes, 8 klaar om te spelen" || l.Steps[2].Hint != loopExplain[stepOefenen] {
		t.Fatalf("newcomer: %+v %+v", l, l.Calm)
	}

	// An empty band: the ghost line, no counts or songs.
	empty := &loopFacts{Slug: "nieuw", Band: "Nieuw", Tier: store.TierLid, Founder: true, Now: loopNow}
	l = buildLoop(empty)
	if l.Mode != "ghost" || len(l.Steps) != 6 || l.cands != nil || l.Calm == nil || l.Calm.Details == nil || l.Calm.Details.Kind != "founder" || !strings.Contains(l.Calm.Line, "Begin hier") {
		t.Fatalf("empty band: %+v", l)
	}
	for _, s := range l.Steps {
		if s.Count != 0 || len(s.Songs) != 0 || s.Hint != loopExplain[s.ID] || s.Href == "" {
			t.Fatalf("ghost step %s: %+v", s.ID, s)
		}
	}
}

func TestLoopWidgetUrgency(t *testing.T) {
	// Waiting for you while the call-out is an undated action, else quiet; never Nu or Binnenkort.
	f := startFacts{now: loopNow, tab: "de-wolven"}
	waits := buildLoop(bram())
	out := &startOut{Shape: "full", Loops: []*startLoop{waits}}
	ws := composeWidgets(out, f)
	var lw *startWidget
	for i := range ws {
		if ws[i].ID == "loop" {
			lw = &ws[i]
		}
	}
	if lw == nil || lw.U != uWaits || waits.Next == nil || waits.Next.Step != stepKiezen {
		t.Fatalf("waits: %+v %+v", lw, waits.Next)
	}
	calm := bram()
	calm.Proposals, calm.OpenParts = nil, nil
	two := f
	two.full = []store.MyBand{{Slug: "de-wolven"}, {Slug: "koperkapel"}}
	busy := func() *startLoop { x := bram(); x.Slug, x.Band = "koperkapel", "Koperkapel"; return buildLoop(x) }
	loops := func(ws []startWidget) (ids []string, l *startLoop) {
		for _, w := range ws {
			if strings.HasPrefix(w.ID, "loop") {
				ids = append(ids, w.ID)
				l = w.Data.(*startLoop)
			}
		}
		return
	}
	// Two active bands: one tile, the tab's band first, the other behind the switcher; Wacht op je if either waits.
	ws = composeWidgets(&startOut{Shape: "full", Loops: []*startLoop{busy(), buildLoop(calm)}}, two)
	ids, l := loops(ws)
	if strings.Join(ids, ",") != "loop" || l.Slug != "de-wolven" || len(l.Alts) != 1 || l.Alts[0].Slug != "koperkapel" || !l.Multi {
		t.Fatalf("two bands, one tile: %v %+v", ids, l)
	}
	for _, w := range ws {
		if w.ID == "loop" && w.U != uWaits {
			t.Fatalf("Koperkapel's vote waits, so the tile does: %+v", w)
		}
	}
	// An empty second band is left out; the ghost stays when it is your only band or one you just founded.
	ghost := func(founded bool) *startLoop {
		g := buildLoop(&loopFacts{Slug: "koperkapel", Band: "Koperkapel", Tier: store.TierLid, Now: loopNow})
		g.founded = founded
		return g
	}
	_, l = loops(composeWidgets(&startOut{Shape: "full", Loops: []*startLoop{ghost(false), buildLoop(calm)}}, two))
	if l == nil || l.Slug != "de-wolven" || len(l.Alts) != 0 || l.Multi {
		t.Fatalf("empty second band shown: %+v", l)
	}
	_, l = loops(composeWidgets(&startOut{Shape: "full", Loops: []*startLoop{ghost(true), buildLoop(calm)}}, two))
	if l == nil || len(l.Alts) != 1 || l.Alts[0].Mode != "ghost" {
		t.Fatalf("a band you just founded keeps its ghost line: %+v", l)
	}
	one := f
	one.tab, one.full = "koperkapel", []store.MyBand{{Slug: "koperkapel"}}
	_, l = loops(composeWidgets(&startOut{Shape: "full", Loops: []*startLoop{ghost(false)}}, one))
	if l == nil || l.Mode != "ghost" {
		t.Fatalf("the only band keeps its ghost line: %+v", l)
	}
	// The loop replaces Zo staat de band ervoor.
	o := &startOut{Shape: "full", Loops: []*startLoop{buildLoop(calm)}, BandState: &startBandState{}}
	composeWidgets(o, f)
	if o.BandState != nil {
		t.Fatal("Zo staat de band ervoor stays beside the loop")
	}
}

func loopOf(t *testing.T, v startView) *struct {
	Mode  string
	Steps []struct {
		ID, Hint, Href string
		Count          int
	}
	Next *struct{ Step, Title, Href string }
	Calm *struct{ Title string }
} {
	t.Helper()
	for _, w := range v.Widgets {
		if w.ID == "loop" {
			var l struct {
				Mode  string
				Steps []struct {
					ID, Hint, Href string
					Count          int
				}
				Next *struct{ Step, Title, Href string }
				Calm *struct{ Title string }
			}
			if err := json.Unmarshal(w.Data, &l); err != nil {
				t.Fatal(err)
			}
			return &l
		}
	}
	return nil
}

// Muziek maken through the real routes: a lid gets six steps from the band's
// songs, an invaller three, aanhang none, an empty band the ghost line; titles
// and counts only, never song text.
func TestStartLoopRoutes(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	een, _ := st.CreateWorkspace(ctx, "Een")
	twee, _ := st.CreateWorkspace(ctx, "Twee")
	anna := joined(t, ts, st, een, "Anna")
	kees := joined(t, ts, st, twee, "Kees")
	bram, joris := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, anna, anna, bram, "invaller", "Bram")
	inviteAs(t, anna, anna, joris, "aanhang", "Joris")
	sEen, sTwee := bandSlug(t, anna, "Een"), bandSlug(t, kees, "Twee")
	song, _ := mkSong(t, anna, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	want(t, anna.do("PATCH", "/api/songs/"+itoa(song), map[string]any{"status": "klaar"}, nil), 200)
	mkSong(t, anna, "Title: Zoutwater\n\n[Couplet]\nzout op de lippen\n")
	var sl struct{ ID int64 }
	anna.do("POST", "/api/setlists", map[string]any{"name": "Winter", "items": []any{map[string]any{"song": song}}}, &sl)
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 5).Format("2006-01-02"), "part": "avond", "kind": "optreden", "place": "Café De Ruif", "setlist": sl.ID}, nil), 201)

	a, raw := startOf(t, anna, sEen)
	l := loopOf(t, a)
	if l == nil || l.Mode != "full" || len(l.Steps) != 6 || l.Steps[3].ID != "klaar" || l.Steps[3].Count != 1 || l.Steps[4].Href != "/setlijsten/"+itoa(sl.ID) {
		t.Fatalf("lid loop: %+v in %s", l, raw)
	}
	if strings.Contains(raw, "laatste bus") || strings.Contains(raw, "zout op de lippen") {
		t.Fatalf("song text on the start page: %s", raw)
	}
	b, raw := startOf(t, bram, sEen)
	if l := loopOf(t, b); l == nil || l.Mode != "invaller" || len(l.Steps) != 3 || l.Steps[0].ID != "oefenen" {
		t.Fatalf("invaller loop: %+v in %s", l, raw)
	}
	j, raw := startOf(t, joris, sEen)
	if loopOf(t, j) != nil {
		t.Fatalf("aanhang got a loop: %s", raw)
	}
	k, raw := startOf(t, kees, sTwee)
	if l := loopOf(t, k); l == nil || l.Mode != "ghost" || l.Next != nil || l.Calm == nil || l.Steps[0].Count != 0 {
		t.Fatalf("empty band: %+v in %s", l, raw)
	}
	if u, _ := k.widget("loop"); u != uCalm {
		t.Fatalf("the ghost line is quiet: %d", u)
	}
}

// A band that never records: Terugluisteren opens its last evening and Geweest, never "Nog geen opnames" (K27).
func TestLoopTerugWithoutRecordings(t *testing.T) {
	f := bram()
	f.Unread, f.Latest, f.LastTake, f.TakeOfMine = 0, nil, nil, nil
	f.LastNight = &store.LastEvening{ID: 42, Day: "2026-12-17", Kind: "repetitie"}
	tr := buildLoop(f).Steps[5]
	if tr.Href != "/afspraak/42?fase=erna" || !strings.HasPrefix(tr.Hint, "Vorige keer: de repetitie van ") || len(tr.Songs) != 1 || tr.Songs[0].Href != "/agenda/geweest" {
		t.Fatalf("Terugluisteren without recordings: %+v", tr)
	}
	f.LastNight = nil
	if tr := buildLoop(f).Steps[5]; tr.Hint != "Nog geen opnames" || tr.Href != "/opnames" {
		t.Fatalf("no evenings yet: %+v", tr)
	}
}

// What waits for you comes first (UX §4af, J44): Nu, then what holds
// something only you can do, then the rest; never a tile with nothing for
// you above one that has something.
func TestStartYoursFirst(t *testing.T) {
	f := startFacts{now: loopNow, tab: "de-wolven"}
	day := func(n int) string { return loopNow.AddDate(0, 0, n).Format("2006-01-02") }
	order := func(o *startOut) string {
		var ids []string
		for _, w := range composeWidgets(o, f) {
			ids = append(ids, w.ID)
		}
		return strings.Join(ids, ",")
	}
	soon := []store.MyEvent{{Day: day(2), Kind: "repetitie", Slug: "de-wolven"}}

	// Bram: his vote waits in Muziek maken; Straks (answered, in two days) only informs.
	if got := order(&startOut{Shape: "full", Next: soon, Loops: []*startLoop{buildLoop(bram())}}); got != "loop,straks" {
		t.Fatalf("lid, the loop waits: %s", got)
	}
	// Beslissen on the page: the vote is there, the loop points at his open part; both above Straks.
	vote := []startTodo{{Kind: "vote", Group: "de-wolven", Title: "Stem: Koffie om drie"}}
	if got := order(&startOut{Shape: "full", Next: soon, Todo: vote, Loops: []*startLoop{buildLoop(bram())}}); got != "decide,loop,straks" {
		t.Fatalf("lid with Beslissen: %s", got)
	}
	// Gemist with news is yours to read; without news it is not there at all.
	if got := order(&startOut{Shape: "full", Next: soon, missedHere: 3, Loops: []*startLoop{buildLoop(bram())}}); got != "loop,missed,straks" {
		t.Fatalf("Gemist with news: %s", got)
	}
	for _, w := range composeWidgets(&startOut{Shape: "full", Next: soon, missedHere: 3}, f) {
		if w.ID == "missed" && (!w.Mine || w.U != uWaits) {
			t.Fatalf("Gemist with news: %+v", w)
		}
	}
	// Straks asking your answer is yours, above a waiting loop step (Binnenkort before Wacht op je).
	ask := []store.MyEvent{{Day: day(2), Kind: "repetitie", Slug: "de-wolven", Waits: true}}
	if got := order(&startOut{Shape: "full", Next: ask, Loops: []*startLoop{buildLoop(bram())}}); got != "straks,loop" {
		t.Fatalf("Straks asks: %s", got)
	}
	// A quiet loop (nothing waits) is not yours: it stays under Straks and the rest.
	calm := bram()
	calm.Proposals, calm.OpenParts = nil, nil
	ws := composeWidgets(&startOut{Shape: "full", Next: soon, Loops: []*startLoop{buildLoop(calm)}}, f)
	if ws[0].ID != "straks" || ws[1].ID != "loop" || ws[1].Mine {
		t.Fatalf("quiet loop: %+v", ws)
	}

	// Vera, invaller: her leerlijst and her next step in the line are both hers;
	// the leerlijst (Binnenkort, a date) first, and Nu when the gig is near.
	vera := func() *startLoop {
		return buildLoop(&loopFacts{Slug: "de-wolven", Band: "De Wolven", Tier: store.TierInvaller, Songs: loopBand(), Gig: loopGigFacts(), Now: loopNow,
			Learn:  &startLearn{Items: []startLearnItem{{Song: 21, Title: "Zoutwater"}, {Song: 22, Title: "Avondrood"}}},
			Unread: 1, Latest: []store.UnreadRecording{{ID: 913, Day: "2026-12-17"}}, TakeOfMine: &store.LoopTake{ID: 913, Song: 21, Day: "2026-12-17"}})
	}
	// While Oefenen is her step, the leerlijst is that station: one tile, carrying the
	// Spoor's step, and no line beside it for the same list (UX §4ao).
	learn := &startLearn{Slug: "de-wolven", Day: day(6), Total: 2}
	if got := order(&startOut{Shape: "full", Next: soon, Learn: learn, Loops: []*startLoop{vera()}}); got != "learn,straks" {
		t.Fatalf("invaller: %s", got)
	}
	for _, w := range composeWidgets(&startOut{Shape: "full", Next: soon, Learn: learn, Loops: []*startLoop{vera()}}, f) {
		if l, ok := w.Data.(*startLearn); w.ID == "learn" && (!ok || l.Spoor != "Oefenen") {
			t.Fatalf("invaller: the leerlijst carries the step: %+v", w.Data)
		}
	}
	if learn.Spoor != "" {
		t.Fatalf("the page's own leerlijst stays as it was: %+v", learn)
	}
	near := &startLearn{Slug: "de-wolven", Day: day(2), Total: 2}
	if got := order(&startOut{Shape: "full", Next: soon, Learn: near, Loops: []*startLoop{vera()}}); got != "learn,straks" {
		t.Fatalf("invaller, gig near: %s", got)
	}
	// All learned: her step moves on (Terugluisteren), the line is back under the leerlijst.
	learned := func() *startLoop {
		return buildLoop(&loopFacts{Slug: "de-wolven", Band: "De Wolven", Tier: store.TierInvaller, Songs: loopBand(), Gig: loopGigFacts(), Now: loopNow,
			Learn:  &startLearn{Items: []startLearnItem{{Song: 21, Title: "Zoutwater", Done: true}}},
			Unread: 1, Latest: []store.UnreadRecording{{ID: 913, Day: "2026-12-17"}}, TakeOfMine: &store.LoopTake{ID: 913, Song: 21, Day: "2026-12-17"}})
	}
	if got := order(&startOut{Shape: "full", Next: soon, Learn: learn, Loops: []*startLoop{learned()}}); !strings.Contains(got, "loop") {
		t.Fatalf("invaller, all learned: %s", got)
	}

	// Kees, new: Begin hier asks his answer (so Straks does not ask it twice) and the
	// line explains how the band works: his week, above the vote and Straks.
	kf := bram()
	kf.Newcomer, kf.Proposals, kf.OpenParts = true, nil, nil
	begin := &startBegin{Kind: "lid", New: true, Open: 1, Total: 1, Slug: "de-wolven", Band: "De Wolven", Rows: []startTodo{{Kind: "begin_planner", Group: "de-wolven", Title: "Zeg of je komt: repetitie", Details: &startDetails{Day: ask[0].Day}}}}
	if got := order(&startOut{Shape: "full", Next: ask, Begin: begin, Todo: vote, Loops: []*startLoop{buildLoop(kf)}}); got != "begin,loop,decide,straks" {
		t.Fatalf("newcomer: %s", got)
	}
	// His recovery phrase is a row of Begin hier (Zorg dat je er altijd in komt), not a second tile.
	recKees := append([]startTodo{{Kind: "recovery", Title: "Bewaar je herstelcode"}}, vote...)
	withWay := *begin
	withWay.Rows = append(append([]startTodo{}, begin.Rows...), startTodo{Kind: "recovery", Title: "Zorg dat je er altijd in komt"})
	if got := order(&startOut{Shape: "full", Next: ask, Begin: &withWay, Todo: recKees, Loops: []*startLoop{buildLoop(kf)}}); got != "begin,loop,decide,straks" {
		t.Fatalf("newcomer with the recovery phrase: %s", got)
	}
	// Invited with songs to learn: the leerlijst is part of that week too, before the line;
	// Begin hier asks for an answer sooner (in two days, the gig is in six), so it leads (F16, §8.1).
	if got := order(&startOut{Shape: "full", Next: ask, Begin: begin, Learn: learn, Todo: vote, Loops: []*startLoop{buildLoop(kf)}}); got != "begin,learn,loop,decide,straks" {
		t.Fatalf("newcomer with a leerlijst: %s", got)
	}

	// The day of an appointment: from three hours before until it ends (four hours
	// after its start), Straks is first, above Beslissen, the line and Nu.
	at := func(clock string) []store.MyEvent {
		return []store.MyEvent{{Day: day(0), Kind: "optreden", Slug: "de-wolven", Part: "avond", Start: clock, Tier: store.TierLid, Setlist: 4}}
	}
	for _, c := range []struct {
		now   string
		start string
		first bool
	}{
		{"12:00", "14:30", true},  // two and a half hours before
		{"12:00", "15:30", false}, // three and a half hours before: the usual rule
		{"12:00", "09:00", true},  // under way
		{"12:00", "07:30", false}, // over
		{"12:00", "", false},      // an evening without a start: 20:00, not yet
		{"18:00", "", true},       // two hours before the evening
	} {
		h, _ := time.ParseInLocation("15:04", c.now, time.Local)
		g := startFacts{now: time.Date(2026, 12, 19, h.Hour(), h.Minute(), 0, 0, time.Local), tab: "de-wolven"}
		ws := composeWidgets(&startOut{Shape: "full", Next: at(c.start), Todo: vote, Learn: near, Loops: []*startLoop{buildLoop(bram())}}, g)
		if got := ws[0].ID == "straks" && ws[0].Mine && ws[0].R == 0; got != c.first {
			t.Fatalf("appointment at %s, now %s: straks first %v, want %v: %s %+v", c.start, c.now, got, c.first, ws[0].ID, ws[0])
		}
	}
	// A cancelled one, or one the aanhang only follows, is no appointment of yours.
	g := startFacts{now: loopNow, tab: "de-wolven"}
	off := at("13:00")
	off[0].State = "geschrapt"
	if ws := composeWidgets(&startOut{Shape: "full", Next: off, Todo: vote}, g); ws[0].ID == "straks" && ws[0].R == 0 {
		t.Fatalf("cancelled: %+v", ws[0])
	}

	// Voor jou's recovery phrase is yours while it waits (a new account), not once it is quiet.
	rec := []startTodo{{Kind: "recovery", Title: "Schrijf je herstelzin op"}}
	for _, c := range []struct {
		age  time.Duration
		mine bool
	}{{time.Hour, true}, {30 * 24 * time.Hour, false}} {
		g := startFacts{now: loopNow, tab: "de-wolven", accountAge: c.age}
		for _, w := range composeWidgets(&startOut{Shape: "full", Next: soon, Todo: rec}, g) {
			if w.ID == "account" && w.Mine != c.mine {
				t.Fatalf("recovery, account %v old: %+v", c.age, w)
			}
		}
	}
}

func TestLoopPromptScope(t *testing.T) {
	f := bram()
	f.Proposals = append(f.Proposals, loopProposal{ID: 99, Kind: "drop", Title: "Not in preview"})
	n := pickLoop(loopCandidates(f), nil)
	if n.Prompt.Kind != "vote" || n.Prompt.N != 3 || len(n.Prompt.Titles) != 2 || strings.Contains(n.Line, "Not in preview") {
		t.Fatalf("proposal preview: %+v", n)
	}
	n = pickLoop(loopCandidates(f), map[string]bool{"decide": true})
	if n.Prompt.Kind != "part" || n.Prompt.Title != "Papieren vliegers" || n.Prompt.Part != "gitaar" {
		t.Fatalf("role: %+v", n)
	}
	f.Tier = store.TierInvaller
	for _, c := range loopCandidates(f) {
		if c.Prompt == nil || c.Prompt.Kind == "part" || c.Prompt.Kind == "vote" {
			t.Fatalf("guest: %+v", c)
		}
	}
	f.Tier = store.TierLid
	f.Newcomer = true
	for _, s := range buildLoop(f).Steps {
		if s.Prompt != nil {
			t.Errorf("member prompt in newcomer view: %+v", s)
		}
	}
}

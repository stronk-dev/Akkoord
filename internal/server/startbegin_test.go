package server

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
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
		k = append(k, r.Kind)
	}
	return b.Kind + ":" + strings.Join(k, ",")
}

// The row rules of Begin hier (UX §4ad): who gets which row, and that each
// goes once its job is done.
func TestBeginRows(t *testing.T) {
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.Local)
	band := store.MyBand{Slug: "de-demoband", Name: "De Demoband", Tier: store.TierLid}
	week1 := func() store.BeginFacts {
		return store.BeginFacts{Joined: now.AddDate(0, 0, -2), BandCreated: now.AddDate(-1, 0, 0), Tier: store.TierLid, Others: 5, Songs: 9, Klaar: 7, Events: 4,
			Ask:  &store.BeginAsk{Event: 7, Kind: "repetitie", Day: "2026-12-23", Part: "avond", Start: "19:30", State: "voorstel"},
			Gig:  &store.BeginGig{Event: 8, Day: "2026-12-25", Place: "De Muziekkamer", Setlist: 3, Name: "Live aan de kade", Songs: 7},
			Take: &store.BeginTake{ID: 11, Day: "2026-12-17", Kind: "repetitie", Unread: true}}
	}
	cases := []struct {
		name string
		f    func(f *store.BeginFacts)
		want string
	}{
		{"newcomer: planner, the set, the last rehearsal, in loop order", func(f *store.BeginFacts) {}, "newcomer:begin_planner,begin_set,begin_take"},
		{"answered in the planner", func(f *store.BeginFacts) { f.Ask = nil }, "newcomer:begin_set,begin_take"},
		{"opened the setlist", func(f *store.BeginFacts) { f.Gig.Seen = true }, "newcomer:begin_planner,begin_take"},
		{"heard the recording", func(f *store.BeginFacts) { f.Take.Unread = false }, "newcomer:begin_planner,begin_set"},
		{"all done: an empty newcomer group", func(f *store.BeginFacts) { f.Ask, f.Gig, f.Take = nil, nil, nil }, "newcomer:"},
		{"invaller is a newcomer too", func(f *store.BeginFacts) { f.Tier = store.TierInvaller }, "newcomer:begin_planner,begin_set,begin_take"},
		{"after 14 days nothing", func(f *store.BeginFacts) { f.Joined = now.AddDate(0, 0, -15) }, "<nil>"},
		{"aanhang never", func(f *store.BeginFacts) { f.Tier = store.TierAanhang }, "<nil>"},
		{"a lid in a band with few songs: add one, propose one, after the dated rows", func(f *store.BeginFacts) { f.Songs = 3 }, "newcomer:begin_planner,begin_set,begin_take,begin_add,begin_propose"},
		{"an empty band that someone else started", func(f *store.BeginFacts) { f.Songs, f.Ask, f.Gig, f.Take = 0, nil, nil, nil }, "newcomer:begin_add,begin_propose"},
		{"five songs: the library is under way", func(f *store.BeginFacts) { f.Songs = 5 }, "newcomer:begin_planner,begin_set,begin_take"},
		{"put one in or proposed one: both go", func(f *store.BeginFacts) { f.Songs, f.MySongs = 3, true }, "newcomer:begin_planner,begin_set,begin_take"},
		{"an invaller is not asked to fill the library", func(f *store.BeginFacts) { f.Songs, f.Tier = 3, store.TierInvaller }, "newcomer:begin_planner,begin_set,begin_take"},
		{"founder of an empty band: invite, songs, first rehearsal", func(f *store.BeginFacts) {
			f.Founder, f.BandCreated, f.Others, f.Songs, f.Events = true, now.AddDate(0, 0, -1), 0, 0, 0
		}, "founder:begin_invite,begin_songs,begin_plan"},
		{"founder: someone joined, songs in", func(f *store.BeginFacts) {
			f.Founder, f.BandCreated, f.Others, f.Songs, f.Events = true, now.AddDate(0, 0, -1), 1, 3, 0
		}, "founder:begin_plan"},
		{"founder: an old band gets no setup rows", func(f *store.BeginFacts) {
			f.Founder, f.Others, f.Songs, f.Events = true, 0, 0, 0
		}, "<nil>"},
		{"founder as invaller: no setup rows", func(f *store.BeginFacts) {
			f.Founder, f.BandCreated, f.Tier, f.Others = true, now.AddDate(0, 0, -1), store.TierInvaller, 0
		}, "<nil>"},
	}
	for _, c := range cases {
		f := week1()
		c.f(&f)
		b, _ := beginRows(f, band, now)
		if got := beginKinds(b); got != c.want {
			t.Errorf("%s: %s, want %s", c.name, got, c.want)
		}
	}

	// The planner row points to the day sheet (Kom je? is answered there
	// only): no answer in place.
	b, _ := beginRows(week1(), band, now)
	p := b.Rows[0]
	if d := p.Details; d == nil || d.Kind != "repetitie" || d.Day != "2026-12-23" || d.State != "voorstel" || d.Start != "19:30" {
		t.Fatalf("missing event facts for localised newcomer row: %+v", d)
	}
	if p.Title != "Repetitie wo 23 dec" || p.Hint != "Kom je? · voorstel · 19:30" || p.Href != "/planner/2026-12?event=7" || p.Group != band.Slug {
		t.Fatalf("planner row = %+v", p)
	}
	if s := b.Rows[1]; s.Title != "De set voor vr 25 dec" || s.Hint != "Live aan de kade · 7 liedjes" || s.Href != "/setlijsten/3" {
		t.Fatalf("set row = %+v", s)
	}
	if h := b.Rows[2]; h.Title != "Luister de repetitie van do 17 dec terug" || h.Href != "/opnames/11" {
		t.Fatalf("take row = %+v", h)
	}
	f := week1()
	f.Ask.State, f.Ask.Kind = "bevestigd", "optreden"
	if b, _ := beginRows(f, band, now); b.Rows[0].Title != "Optreden wo 23 dec" || b.Rows[0].Hint != "Kom je? · 19:30" {
		t.Fatalf("confirmed gig row = %+v", b.Rows[0])
	}

	// Zo staat de band ervoor: only without roles, one line per fact.
	_, st := beginRows(week1(), band, now)
	if st == nil || len(st.Lines) != 3 || st.Lines[0].Text != "9 liedjes, 7 klaar om te spelen" || st.Lines[1].Text != "Volgende optreden vr 25 dec in De Muziekkamer · setlijst Live aan de kade" ||
		st.Lines[2].Text != "Laatste opname: de repetitie van do 17 dec" {
		t.Fatalf("band state = %+v", st)
	}
	f = week1()
	f.HasRoles = true
	if _, st := beginRows(f, band, now); st != nil {
		t.Fatalf("with roles, Gemist speaks for itself: %+v", st)
	}
}

// The composer: the roles row moves into Begin hier, the Kop welcomes, and
// Nieuw om te horen is unavailable for a player in a single band.
func TestComposeBegin(t *testing.T) {
	now := time.Now()
	band := store.MyBand{Slug: "b", Name: "De Demoband", Tier: store.TierLid}
	f := store.BeginFacts{Joined: now, BandCreated: now.AddDate(-1, 0, 0), Tier: store.TierLid, Others: 3, Songs: 9,
		Take: &store.BeginTake{ID: 5, Day: now.Format("2006-01-02"), Unread: true}}
	begin, _ := beginRows(f, band, now)
	out := &startOut{Shape: "full", Begin: begin, NewTakes: &startNewTakes{Slug: "b", Count: 1, Latest: 5},
		Todo: []startTodo{{Kind: "roles", Group: "b", Band: "De Demoband"}, {Kind: "recovery"}, {Kind: "roles", Group: "other"}},
		Next: []store.MyEvent{}, Learn: &startLearn{Slug: "b", Total: 2}}
	out.Kop = startKop{Text: "Drie dingen wachten op je.", Kind: "waiting"}
	ws := composeWidgets(out, startFacts{now: now, full: []store.MyBand{band}})
	var ids []string
	var rows []startTodo
	for _, w := range ws {
		ids = append(ids, w.ID)
		if w.ID == "begin" {
			rows = w.Data.(map[string]any)["rows"].([]startTodo)
		}
		if w.ID == "todo" {
			for _, r := range w.Data.(map[string]any)["rows"].([]startTodo) {
				if r.Kind == "roles" && r.Group == "b" {
					t.Fatalf("the roles row stayed in Te doen")
				}
			}
		}
	}
	if len(rows) != 3 || rows[0].Kind != "begin_take" || rows[1].Kind != "roles" || rows[2].Kind != "recovery" {
		t.Fatalf("Begin hier rows = %+v", rows)
	}
	all := strings.Join(ids, ",")
	if strings.Contains(all, "takes") {
		t.Fatalf("Nieuw om te horen repeats the Terugluisteren row: %s", all)
	}
	if out.Kop.Title != "Welkom in De Demoband" || out.Kop.Text != "Vier dingen om mee te beginnen." {
		t.Fatalf("newcomer Kop = %+v", out.Kop)
	}
	if strings.Contains(all, "account") {
		t.Fatalf("recovery appears twice: %s", all)
	}

	// A founder's rows sit above the recovery row too, and the Kop stays Vandaag.
	f = store.BeginFacts{Founder: true, Joined: now, BandCreated: now, Tier: store.TierLid}
	begin, _ = beginRows(f, band, now)
	out = &startOut{Shape: "full", Begin: begin, Todo: []startTodo{{Kind: "recovery", Icon: "key", Title: "Bewaar je herstelcode"}}, Next: []store.MyEvent{}}
	ws = composeWidgets(out, startFacts{now: now, full: []store.MyBand{band}})
	ids = nil
	for _, w := range ws {
		ids = append(ids, w.ID)
	}
	if all := strings.Join(ids, ","); !strings.HasPrefix(all, "begin,") || !strings.Contains(all, "account") || out.Kop.Title != "" {
		t.Fatalf("founder widgets = %s, Kop %+v", all, out.Kop)
	}
}

// End to end through the API: a newcomer's rows go as the jobs get done; a
// founder of an empty band gets the setup rows.
func TestStartBegin(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Demoband")
	sanne := joined(t, ts, st, ws, "Sanne")
	slug := bandSlug(t, sanne, "De Demoband")

	// The founder of an empty band: invite, songs, first rehearsal, above Voor jou.
	v, raw := startOf(t, sanne, slug)
	if got := beginOf(t, v); got != "begin_invite,begin_songs,begin_plan,roles" || !strings.HasPrefix(v.ids(), "begin,") {
		t.Fatalf("founder: %s in %s (%s)", got, v.ids(), raw)
	}

	song, _ := mkSong(t, sanne, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	var sl struct{ ID int64 }
	want(t, sanne.do("POST", "/api/setlists", map[string]any{"name": "Winter", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	gigDay := time.Now().AddDate(0, 0, 6).Format("2006-01-02")
	want(t, sanne.do("POST", "/api/planner/events", map[string]any{"day": gigDay, "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": sl.ID}, nil), 201)
	rehDay := time.Now().AddDate(0, 0, 4).Format("2006-01-02")
	mkEvent(t, sanne, rehDay, "avond", "repetitie")
	if v, _ := startOf(t, sanne, slug); beginOf(t, v) != "begin_invite,roles" {
		t.Fatalf("founder after songs and a gig: %s", beginOf(t, v))
	}

	// Kees joins as lid: welcomed, the week-1 rows in loop order; the band
	// has one song, so adding or proposing one; then roles and recovery.
	kees := newClient(t, ts.URL)
	inviteAs(t, sanne, sanne, kees, "lid", "Kees")
	v, raw = startOf(t, kees, slug)
	if got := beginOf(t, v); got != "begin_planner,begin_set,begin_add,begin_propose,roles,recovery" {
		t.Fatalf("newcomer rows = %s (%s)", got, raw)
	}
	if v.Kop.Title != "Welkom in De Demoband" || v.Kop.Text != "Zes dingen om mee te beginnen." {
		t.Fatalf("newcomer Kop = %+v", v.Kop)
	}
	if !strings.Contains(raw, `"href":"/liedjes?voorstel=1"`) || !strings.Contains(raw, `"title":"Zet er een liedje in"`) {
		t.Fatalf("newcomer song rows: %s", raw)
	}
	// Kees proposes a song (Kiezen): both song rows go.
	want(t, kees.do("POST", "/api/b/"+slug+"/threads", map[string]any{"kind": "add", "title": "Haven bij nacht"}, nil), 201)
	if v, raw := startOf(t, kees, slug); beginOf(t, v) != "begin_planner,begin_set,roles,recovery" {
		t.Fatalf("after proposing a song: %s (%s)", beginOf(t, v), raw)
	}
	// Muziek maken is on Band → Overzicht (P0-24): Zo staat de band ervoor tells a newcomer without roles how the band stands.
	if v.BandState == nil || strings.Contains(raw, `"id":"loop"`) {
		t.Fatalf("newcomer: Zo staat de band ervoor, no loop on Vandaag = %s", raw)
	}
	if v, _ := startOf(t, sanne, slug); beginOf(t, v) != "" {
		t.Fatalf("someone joined: the founder's rows are done, got %s", beginOf(t, v))
	}

	// Each job done: the row goes.
	want(t, kees.do("PUT", "/api/b/"+slug+"/planner/availability", map[string]any{"day": rehDay, "part": "avond", "answer": "kan"}, nil), 204)
	want(t, kees.do("POST", "/api/b/"+slug+"/setlists/"+itoa(sl.ID)+"/seen", nil, nil), 204)
	// The one rule: the gig needs an answer too, so the row moves on to it.
	if v, raw := startOf(t, kees, slug); beginOf(t, v) != "begin_planner,roles,recovery" || !strings.Contains(raw, `"title":"Optreden `) {
		t.Fatalf("after the rehearsal: %s (%s)", beginOf(t, v), raw)
	}
	want(t, kees.do("PUT", "/api/b/"+slug+"/planner/availability", map[string]any{"day": gigDay, "part": "avond", "answer": "misschien"}, nil), 204)
	if v, raw := startOf(t, kees, slug); beginOf(t, v) != "roles,recovery" {
		t.Fatalf("after answering and opening the set: %s (%s)", beginOf(t, v), raw)
	}
	// Another band's setlist cannot be marked.
	other, _ := st.CreateWorkspace(ctx, "Andere band")
	pim := joined(t, ts, st, other, "Pim")
	var osl struct{ ID int64 }
	want(t, pim.do("POST", "/api/setlists", map[string]any{"name": "Elders", "items": []any{}}, &osl), 201)
	want(t, kees.do("POST", "/api/b/"+slug+"/setlists/"+itoa(osl.ID)+"/seen", nil, nil), 404) // not this band's (UX §4an)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM setlist_seen WHERE setlist_id = ?`, osl.ID).Scan(&n)
	if n != 0 {
		t.Fatalf("a setlist of another band was marked seen")
	}
}

func beginOf(t *testing.T, v startView) string {
	t.Helper()
	for _, w := range v.Widgets {
		if w.ID == "begin" {
			var d struct{ Rows []struct{ Kind string } }
			if err := json.Unmarshal(w.Data, &d); err != nil {
				t.Fatal(err)
			}
			var k []string
			for _, r := range d.Rows {
				k = append(k, r.Kind)
			}
			return strings.Join(k, ",")
		}
	}
	return ""
}

// An admin always has the Beheer tile on Vandaag (E57): quiet when nothing
// waits, the waiting things by kind otherwise (each language from counts).
func TestStartAdminTileStays(t *testing.T) {
	calm := adminRole([]adminWait{{"requests", 0}, {"server", 0}})
	if !calm.Calm || calm.Text != "Niets wacht op je · naar Beheer" || calm.Href != "/beheer" || len(calm.Counts) != 0 {
		t.Fatalf("nothing waits: %+v", calm)
	}
	busy := adminRole([]adminWait{{"requests", 1}, {"problems", 2}, {"server", 0}})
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

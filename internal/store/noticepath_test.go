package store

import (
	"context"
	"testing"
	"time"
)

// The one notice path table (A1 2C): every kind lands where the bell, push,
// mail and search all go. Server tests (push_test.go TestNoticePathPerKind)
// check that push and mail use exactly this path.
func TestNoticePathTable(t *testing.T) {
	at := func(f float64) *float64 { return &f }
	for _, c := range []struct {
		n    Notice
		want string
	}{
		// A date ask lands on its answer: Kom je? on the day sheet, with the day part.
		{Notice{Kind: "reminder", Event: 7, Day: "2026-12-29", What: "avond"}, "/planner/2026-12?event=7&antwoord=avond"},
		{Notice{Kind: "reminder", Day: "2026-12-29", What: "avond"}, "/planner/2026-12"},
		{Notice{Kind: "reminder", Conv: 81, What: "vote"}, "/overleg/onderwerpen?onderwerp=81"},
		// A moved, changed or cancelled date: its day sheet, where Kom je? is asked again.
		{Notice{Kind: "event", Event: 5, Day: "2027-01-02", What: "moved", NewDay: "2027-02-05"}, "/planner/2027-02?event=5"},
		{Notice{Kind: "event", Event: 5, Day: "2027-01-02", What: "changed"}, "/planner/2027-01?event=5"},
		{Notice{Kind: "event", Event: 5, Day: "2027-01-02", What: "cancelled"}, "/planner/2027-01?event=5"},
		{Notice{Kind: "event", Day: "2027-01-02", What: "cancelled"}, "/planner/2027-01?dag=2027-01-02"},
		// What changed on the gig itself: its page.
		{Notice{Kind: "event", Event: 5, Day: "2027-01-02", What: "set"}, "/afspraak/5"},
		{Notice{Kind: "event", Event: 5, Day: "2027-01-02", What: "playing"}, "/afspraak/5"},
		{Notice{Kind: "event", Event: 5, Day: "2027-01-02", What: "samenGevraagd"}, "/afspraak/5?afspraken=1"},
		{Notice{Kind: "invullen", Event: 5, Day: "2027-01-02"}, "/planner/2027-01?event=5"},
		{Notice{Kind: "crew", What: "host:42", Event: 7, Day: "2026-12-29"}, "/planner/2026-12?event=7&crew=42"},
		{Notice{Kind: "crew", What: "confirmed:42"}, "/ik?crew=42"},
		{Notice{Kind: "crew", What: "seat:3"}, "/band/leden#vastecrew"},
		{Notice{Kind: "crew", What: "accepted"}, "/ik?crew=0"},
		{Notice{Kind: "crew", What: "ended"}, "/ik"},
		// A take comment: at the comment, seeking to its moment (S81).
		{Notice{Kind: "comment", Recording: 3, At2: at(12.5), Message: 44}, "/opnames/3?t=12.5#m44"},
		{Notice{Kind: "comment", Recording: 3, At2: at(0)}, "/opnames/3?t=0"},
		{Notice{Kind: "comment", Recording: 3, Message: 45}, "/opnames/3#m45"},
		// A pupil's take: its take page; a full lesbrief: its panel (S98 P5).
		{Notice{Kind: "lesinbox", What: "take", Recording: 8}, "/opnames/8"},
		{Notice{Kind: "lesinbox", What: "full", Page: "/setlijsten/4?lesbrief=1"}, "/setlijsten/4?lesbrief=1"},
		{Notice{Kind: "lesinbox", What: "full", Page: "/elders"}, "/setlijsten"},
		{Notice{Kind: "judge", Night: "n2026-12-12_avond_0"}, "/opnames/sessie/n2026-12-12_avond_0?beoordelen=1"},
		{Notice{Kind: "fotos", Night: "n2026-12-12_avond_5", What: "pub"}, "/opnames/album/n2026-12-12_avond_5"},
		{Notice{Kind: "fotos", Night: "../x", What: "req"}, "/overleg"},
		// An approval: the request, the query before the anchor.
		{Notice{Kind: "approval", Request: 3}, "/band/leden?vraag=3"},
		{Notice{Kind: "approval", Request: 42, OneLid: true}, "/band/instellingen?vraag=42#toegang"},
		{Notice{Kind: "aanvraag", What: "binnen"}, "/band/leden#wacht"},
		{Notice{Kind: "aanvraag"}, "/band/leden"},
		{Notice{Kind: "plan", What: "ending", Day: "2027-01-02"}, "/band/instellingen#plan"},
		{Notice{Kind: "roles"}, "/band/leden#bezetting"},
		{Notice{Kind: "lid"}, "/band"},
		{Notice{Kind: "invaller", What: "self", Day: "2027-01-02"}, "/band/leden"},
		{Notice{Kind: "stil", SubjectID: 12, Day: "2027-01-02"}, "/band/leden?lid=12&stil=2027-01-02"},
		{Notice{Kind: "stil"}, "/band/leden"},
		{Notice{Kind: "release", What: "aanhang", Page: "/scene/bands/2/r/9"}, "/scene/bands/2/r/9"},
		{Notice{Kind: "release", What: "aanhang"}, "/band/bandpagina#uitgaven"},
		{Notice{Kind: "opheffen"}, "/band/instellingen#opheffen"},
		{Notice{Kind: "bemiddeling", What: "ask", Request: 4, Day: "2027-02-06"}, "/vandaag"},
		{Notice{Kind: "leerlijst", Day: "2027-01-02"}, "/oefenen"},
		{Notice{Kind: "plein", What: "orphan", Plein: 5}, "/scene/plein/5"},
		{Notice{Kind: "plein", What: "offer"}, "/scene/pleinen"},
		{Notice{Kind: "plein", What: "report", Plein: 5}, "/scene/plein/5#meldingen"},
		{Notice{Kind: "plein", What: "admin", Plein: 5}, "/beheer?tab=moderatie&view=pleinen"},
		{Notice{Kind: "connect"}, "/scene/bands"},
		{Notice{Kind: "space", Space: 4}, "/overleg/ruimte/4"},
		// Conversations: at the message; a channel post or a plein where it lives.
		{Notice{Kind: "reply", Conv: 1, Message: 3}, "/overleg/1#m3"},
		{Notice{Kind: "mention", Conv: 1}, "/overleg/1"},
		{Notice{Kind: "dm", Conv: 9, Message: 2}, "/overleg/9#m2"},
		{Notice{Kind: "mededeling", Conv: 1, Message: 3}, "/overleg/1#m3"},
		{Notice{Kind: "vraag", Conv: 6}, "/overleg/6"},
		{Notice{Kind: "share", Conv: 6, Message: 1}, "/overleg/6#m1"},
		{Notice{Kind: "reply", Conv: 7, Message: 3, Page: "/scene/bands/2/bericht/7"}, "/scene/bands/2/bericht/7"},
		{Notice{Kind: "reply", Conv: 7, Message: 3, Page: "/scene/plein/5"}, "/scene/plein/5#m3"},
		{Notice{Kind: "mention", Conv: 7, Page: "/scene/onderwerp/7"}, "/scene/onderwerp/7"},
		// A mention in a rehearsal note (W37): the rehearsal's agenda, where the note sits.
		{Notice{Kind: "mention", Conv: 9, Message: 31, Page: "/repetitie/12"}, "/repetitie/12"},
		// The Scene.
		{Notice{Kind: "scene-aanhang", FollowBand: 5}, "/scene/luisteren"},
		{Notice{Kind: "scene-digest"}, "/ik#week"},
		{Notice{Kind: "scene-event", What: "series", Event: 4}, "/scene/4#meespelen"},
		{Notice{Kind: "scene-event", What: "moved", Event: 4}, "/scene/4"},
		{Notice{Kind: "scene-request", Event: 9}, "/scene/9"},
		{Notice{Kind: "scene-rsvp"}, "/scene"},
		{Notice{Kind: "scene-inval", What: "kan", Day: "2027-01-03", Event: 4, Request: 7}, "/planner/2027-01?event=4&vraag=7"},
		{Notice{Kind: "scene-inval", What: "ask", Request: 2}, "/scene?vraag=2"},
		{Notice{Kind: "scene-wbw", What: "expense", Expense: 4}, "/ik/geld?uitgave=4"},
		{Notice{Kind: "scene-wbw", What: "verrekenen"}, "/band/geld"},
		{Notice{Kind: "scene-wbw", What: "betaald"}, "/band/geld"},
		{Notice{Kind: "scene-prikbord", What: "reaction", Post: 3}, "/scene/prikbord/3"},
		{Notice{Kind: "scene-credit", Page: "/scene/bands/4/r/5"}, "/scene/bands/4/r/5"},
		{Notice{Kind: "scene-live", Page: "/live/72"}, "/live/72"},
		{Notice{Kind: "scene-live", Page: "/live/6?key=abc"}, "/scene/muzikanten"},
		{Notice{Kind: "scene-live", Page: "//live/1"}, "/scene/muzikanten"},
		{Notice{Kind: "scene-live", Page: "/scene/bands/5/r/11"}, "/scene/bands/5/r/11"},
		{Notice{Kind: "scene-release", Page: "/scene/muzikanten/3/r/8"}, "/scene/muzikanten/3/r/8"},
		{Notice{Kind: "scene-release", FollowBand: 6}, "/scene/bands/6"},
		{Notice{Kind: "scene-post", Page: "/scene/muzikanten/3"}, "/scene/muzikanten/3"},
		{Notice{Kind: "scene-rec", Page: "/scene/bands/4/r/5"}, "/scene/bands/4/r/5"},
		{Notice{Kind: "scene-release_comment", Page: "/scene/bands/4/r/5#releaseComments"}, "/scene/bands/4/r/5#releaseComments"},
		{Notice{Kind: "scene-spotify", What: "ready"}, "/ik/instellingen#diensten"},
		{Notice{Kind: "scene-server", What: "requests", Count: 2}, "/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs"},
		{Notice{Kind: "scene-server", What: "reports", Band: "12", Count: 1}, "/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports&item=12"},
		{Notice{Kind: "scene-server", What: "problems", Band: "4", Count: 3}, "/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs"},
		{Notice{Kind: "scene-server", What: "disk", Band: "recordings"}, "/beheer?tab=bewaken&focus=admDisk-recordings"},
		{Notice{Kind: "scene-server", What: "disk", Band: "../x"}, "/beheer?tab=bewaken&focus=admDisk-db"},
		{Notice{Kind: "scene-problem", Page: "/hulp?melding=5"}, "/hulp?melding=5"},
		{Notice{Kind: "scene-problem", Page: "https://elders"}, "/hulp"},
		{Notice{Kind: "scene-vraag"}, "/ik/muzikantkaart#mkVragen"},
		{Notice{Kind: "scene-bemiddeling", What: "afgezegd", Request: 4}, "/bemiddeling?aanvraag=4"},
		{Notice{Kind: "scene-bemiddeling", What: "nieuw"}, "/bemiddeling"},
	} {
		if got := NoticePath(c.n); got != c.want {
			t.Errorf("%s %s: %q, want %q", c.n.Kind, c.n.What, got, c.want)
		}
	}
	// Every operator call opens its place in Beheer, never Overzicht.
	for _, what := range []string{"spotify", "musicians", "requests", "reports", "problems", "plans", "held", "jobs", "backup_none", "backup_stale", "backup_sheet", "disk", "machine", "version"} {
		if OpsPath(what, "", 0) == "/beheer" {
			t.Errorf("ops %s falls back to Overzicht", what)
		}
	}
}

// The path is stored on the notice at its first read and kept; refreshing
// the notice in place makes it work its landing out again.
func TestNoticePathStored(t *testing.T) {
	s, noor, bram := nightFixture(t)
	ctx := context.Background()
	day := time.Now().AddDate(0, 0, 9).Format(time.DateOnly)
	res, err := s.DB.Exec(`INSERT INTO events(workspace_id, day, part, kind, state, created_by, created_at) VALUES (?,?,?,?,?,?,?)`,
		noor.Workspace.ID, day, "avond", "repetitie", "bevestigd", noor.ID, nowMS())
	if err != nil {
		t.Fatal(err)
	}
	ev, _ := res.LastInsertId()
	s.NotifyEventChange(ctx, noor, Event{ID: ev, Day: day, Kind: "repetitie", State: "bevestigd"}, "cancelled", nil)
	stored := func() string {
		var p *string
		s.DB.QueryRow(`SELECT path FROM notices WHERE member_id = ? AND kind = 'event'`, bram.ID).Scan(&p)
		if p == nil {
			return ""
		}
		return *p
	}
	if stored() != "" {
		t.Fatal("a path before the first read")
	}
	ns, err := s.Notices(ctx, bram)
	if err != nil || len(ns) != 1 {
		t.Fatal(ns, err)
	}
	want := EventPath(day, ev, 0)
	if ns[0].Path != want || stored() != want {
		t.Fatalf("listed %q, stored %q, want %q", ns[0].Path, stored(), want)
	}
	// Kept: the stored path is what the next read gives.
	s.DB.Exec(`UPDATE notices SET path = '/afspraak/1' WHERE member_id = ?`, bram.ID)
	if ns, _ = s.Notices(ctx, bram); ns[0].Path != "/afspraak/1" {
		t.Fatalf("stored path not read back: %q", ns[0].Path)
	}
	// Refreshed in place (what changed): worked out again.
	s.DB.Exec(`UPDATE notices SET what = 'set:optreden' WHERE member_id = ?`, bram.ID)
	if stored() != "" {
		t.Fatal("the trigger kept a stale path")
	}
	if ns, _ = s.Notices(ctx, bram); ns[0].Path != AfspraakPath(ev) {
		t.Fatalf("after refresh: %q", ns[0].Path)
	}
}

package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A2 M47 (FT-7): the invite landing names who invited, by first name only.
// The invitee knows that name from the group chat the link came through.
func TestInviteNamesTheInvitersFirstName(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Vonk")
	anna := joined(t, ts, st, ws, "Anna de Vries")
	var link struct{ Token string }
	want(t, anna.do("POST", "/api/invites", map[string]string{"tier": "lid"}, &link), 200)
	var info store.InviteInfo
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if info.Inviter != "Anna" {
		t.Fatalf("inviter = %q, want the first name only", info.Inviter)
	}
}

// A2 M47 (FT-10): the founder's Begin hier puts Nodig je band uit first, and
// the Kop counts what the tile counts.
func TestFounderBeginInvitesFirstAndTheKopCountsTheTile(t *testing.T) {
	now := time.Now()
	band := store.MyBand{Slug: "b", Name: "De Demoband", Tier: store.TierLid}
	f := store.BeginFacts{Founder: true, Joined: now, BandCreated: now, Tier: store.TierLid}
	begin, _ := beginRows(f, band, now)
	if begin.Rows[0].Kind != "begin_invite" || begin.Rows[1].Kind != "begin_songs" {
		t.Fatalf("founder rows start %s,%s", begin.Rows[0].Kind, begin.Rows[1].Kind)
	}
	out := &startOut{Shape: "full", Begin: begin, Todo: []startTodo{{Kind: "recovery", Icon: "key", Title: "Bewaar je herstelcode"}, {Kind: "other"}, {Kind: "more"}}, Next: []store.MyEvent{}}
	out.Kop = startKop{Text: "Drie dingen wachten op je.", Kind: "waiting"}
	composeWidgets(out, startFacts{now: now, full: []store.MyBand{band}})
	if out.Kop.Steps != begin.Total || out.Kop.Text != "Zes dingen om mee te beginnen." || out.Kop.Title != "" || out.Kop.Welcome != "" {
		t.Fatalf("founder Kop = %+v (tile 0 van %d)", out.Kop, begin.Total)
	}

	// A newcomer with a leerlijst: the Kop names the extra instead of adding it to the count.
	nf := store.BeginFacts{Joined: now, BandCreated: now.AddDate(-1, 0, 0), Tier: store.TierLid, Others: 3, Songs: 9, SongsAtJoin: 9}
	begin, _ = beginRows(nf, band, now)
	out = &startOut{Shape: "full", Begin: begin, Next: []store.MyEvent{}, Learn: &startLearn{Slug: "b", Total: 2}}
	composeWidgets(out, startFacts{now: now, full: []store.MyBand{band}})
	if out.Kop.Steps != begin.Open || !out.Kop.Learn || !strings.HasSuffix(out.Kop.Text, " om mee te beginnen, en je leerlijst.") {
		t.Fatalf("newcomer Kop = %+v (open %d)", out.Kop, begin.Open)
	}
}

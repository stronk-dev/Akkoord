package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Musicians invite musicians (DESIGN §6.4, accountinvites.go): Sanne, off
// probation, makes a link in Ik → Uitnodigen; Femke opens it signed out,
// signs up with her name, instrument and region and is in: no band, let in
// (the home), on probation, invited by Sanne. Slots, their return after the
// invitee's probation, the pause after a moderation action and the admin's
// pauses hold.

type myInvites struct {
	Invites      store.AccountInvites `json:"invites"`
	ServerPaused bool                 `json:"server_paused"`
}

type madeInvite struct {
	Token  string              `json:"token"`
	Path   string              `json:"path"`
	Invite store.AccountInvite `json:"invite"`
}

func makeMusicianInvite(t *testing.T, c *client, note string) madeInvite {
	t.Helper()
	var m madeInvite
	want(t, c.do("POST", "/api/me/uitnodigingen", map[string]any{"note": note}, &m), 200)
	if !isMusicianCode(m.Token) || m.Path != "/i/"+m.Token || m.Invite.Ref == "" {
		t.Fatalf("made = %+v", m)
	}
	return m
}

func signUpMusician(t *testing.T, url, token, name string) *client {
	t.Helper()
	c := newClient(t, url)
	want(t, c.do("POST", "/api/join", map[string]any{"token": token, "name": name, "instruments": []string{"gitaar"}, "region": "utrecht", "age16": true}, nil), 200)
	return c
}

// endProbation moves account acct's sign-up 15 days back.
func endProbation(t *testing.T, st *store.Store, acct int64) {
	t.Helper()
	if _, err := st.DB.Exec(`UPDATE accounts SET created_at = created_at - 15*86400 WHERE id = ?`, acct); err != nil {
		t.Fatal(err)
	}
}

func TestMusicianInvite(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	sanne := joined(t, ts, st, ws, "Sanne")
	sanneAcct := accountOf(t, sanne)

	// On probation: no link, and Ik → Uitnodigen says from when.
	var mi myInvites
	mi = myInvites{}
	want(t, sanne.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if mi.Invites.Probation == 0 || mi.Invites.Quota != 3 {
		t.Fatalf("probation view = %+v", mi)
	}
	var refusal struct {
		Reach   string
		Message string
	}
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{"note": "Femke"}, &refusal), 403)
	if refusal.Reach != "probation" || !strings.Contains(refusal.Message, "Uitnodigen kan vanaf") {
		t.Fatalf("probation refusal = %+v", refusal)
	}
	trusted(t, st, sanne)

	// Three slots: three links, the fourth is refused.
	femkeLink := makeMusicianInvite(t, sanne, "voor Femke, gitaar")
	second := makeMusicianInvite(t, sanne, "Bram")
	makeMusicianInvite(t, sanne, "Ilse")
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{}, nil), 409)
	mi = myInvites{}
	want(t, sanne.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if mi.Invites.Free != 0 || len(mi.Invites.Open) != 3 || mi.Invites.Open[0].Note != "voor Femke, gitaar" {
		t.Fatalf("full = %+v", mi.Invites)
	}
	// Revoking frees its slot at once; the revoked link admits nobody.
	want(t, sanne.do("DELETE", "/api/me/uitnodigingen/"+second.Invite.Ref, nil, nil), 204)
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+second.Token, nil, nil), 404)
	third := makeMusicianInvite(t, sanne, "Joost")

	// The link's page: who invites, no band.
	anon := newClient(t, ts.URL)
	var info store.MusicianInviteInfo
	want(t, anon.do("GET", "/api/invites/"+femkeLink.Token, nil, &info), 200)
	if !info.Musician || info.Inviter != "Sanne" {
		t.Fatalf("invite page = %+v", info)
	}
	// A new account needs the 16+ tick and a name.
	want(t, anon.do("POST", "/api/join", map[string]any{"token": femkeLink.Token, "name": "Femke"}, nil), 400)
	want(t, anon.do("POST", "/api/join", map[string]any{"token": femkeLink.Token, "age16": true}, nil), 400)
	// Signed in already: nothing changes, the link stays.
	want(t, sanne.do("POST", "/api/join", map[string]any{"token": femkeLink.Token, "name": "Sanne", "age16": true}, nil), 409)

	// Femke signs up: no band, let in, on probation, a fresh session.
	femke := signUpMusician(t, ts.URL, femkeLink.Token, "Femke")
	var me struct {
		ID      int64
		Name    string
		Tier    string
		Home    bool
		Account int64
		Bands   []store.Band
	}
	want(t, femke.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != store.TierNone || me.ID != 0 || !me.Home || me.Name != "Femke" || len(me.Bands) != 0 {
		t.Fatalf("femke me = %+v", me)
	}
	if st.ProbationUntil(ctx, me.Account) == 0 {
		t.Fatal("femke is not on probation")
	}
	var by int64
	st.DB.QueryRow(`SELECT invited_by FROM accounts WHERE id = ?`, me.Account).Scan(&by)
	if by != sanneAcct {
		t.Fatalf("invited_by = %d, want %d", by, sanneAcct)
	}
	// No band access at all, the home (card, prikbord) yes; the card stays off.
	for _, p := range []string{"/api/songs", "/api/members", "/api/planner", "/api/recordings", "/api/b/wolven/songs"} {
		if code := femke.do("GET", p, nil, nil); code != 403 && code != 404 {
			t.Fatalf("femke GET %s = %d", p, code)
		}
	}
	var card struct {
		Card store.MusicianCard
	}
	want(t, femke.do("GET", "/api/me/muzikantkaart", nil, &card), 200)
	if card.Card.On || card.Card.Name != "Femke" || card.Card.Region != "utrecht" || len(card.Card.Instruments) != 1 || card.Card.Instruments[0] != "gitaar" {
		t.Fatalf("card = %+v", card.Card)
	}
	want(t, femke.do("GET", "/api/prikbord", nil, nil), 200)
	// Used once: the link is gone.
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": femkeLink.Token, "name": "Twee", "age16": true}, nil), 404)
	// With no band she still signs in again elsewhere, here with a password.
	want(t, femke.do("PUT", "/api/account/password", map[string]string{"username": "femke.g", "password": "lang-genoeg-femke"}, nil), 200)
	again := newClient(t, ts.URL)
	want(t, again.do("POST", "/api/login", map[string]string{"username": "femke.g", "password": "lang-genoeg-femke"}, nil), 200)
	var meAgain struct {
		Account int64  `json:"account"`
		Tier    string `json:"tier"`
	}
	want(t, again.do("GET", "/api/me", nil, &meAgain), 200)
	if meAgain.Tier != store.TierNone || meAgain.Account == 0 {
		t.Fatalf("femke signed in again = %+v", meAgain)
	}
	// Femke on probation cannot invite yet; she sees who invited her.
	mi = myInvites{}
	want(t, femke.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if mi.Invites.InvitedBy != "Sanne" || mi.Invites.Probation == 0 {
		t.Fatalf("femke's view = %+v", mi.Invites)
	}
	want(t, femke.do("POST", "/api/me/uitnodigingen", map[string]any{}, nil), 403)

	// Sanne sees Femke on probation; her slot is still taken.
	mi = myInvites{}
	want(t, sanne.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if len(mi.Invites.Invitees) != 1 || mi.Invites.Invitees[0].Name != "Femke" || mi.Invites.Invitees[0].Probation == 0 || mi.Invites.Free != 0 {
		t.Fatalf("sanne after = %+v", mi.Invites)
	}
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{}, nil), 409)
	// Femke's probation ends: the slot comes back.
	endProbation(t, st, me.Account)
	mi = myInvites{}
	want(t, sanne.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if mi.Invites.Free != 1 || mi.Invites.Invitees[0].Probation != 0 {
		t.Fatalf("returned slot = %+v", mi.Invites)
	}
	// Off probation, Femke (no band at all) invites the next musician herself.
	femkesLink := makeMusicianInvite(t, femke, "Joost, drums")
	// A link past its 14 days admits nobody and frees its slot.
	st.DB.Exec(`UPDATE account_invites SET expires_at = unixepoch() - 1 WHERE ref = ?`, femkesLink.Invite.Ref)
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+femkesLink.Token, nil, nil), 404)
	want(t, newClient(t, ts.URL).do("POST", "/api/join", map[string]any{"token": femkesLink.Token, "name": "Joost", "age16": true}, nil), 404)
	mi = myInvites{}
	want(t, femke.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if mi.Invites.Free != 3 || len(mi.Invites.Open) != 0 {
		t.Fatalf("expired link still counted: %+v", mi.Invites)
	}

	// Femke gets a moderation action: Sanne's invites stand still, her open
	// links stop working, and she gets a notice without Femke's name.
	res, err := st.DB.Exec(`INSERT INTO reports(reporter_label, kind, target_id, target_account, target_label, category, note, snapshot_json, created_at)
		VALUES ('Joris', 'member', 0, ?, 'Femke', 'spam', '', '[]', unixepoch())`, me.Account)
	if err != nil {
		t.Fatal(err)
	}
	rep, _ := res.LastInsertId()
	if _, err := st.ModAction(ctx, store.CLI, rep, store.ModFreeze, 7, ""); err != nil {
		t.Fatal(err)
	}
	if !st.InvitesPaused(ctx, sanneAcct) {
		t.Fatal("inviter not paused")
	}
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+third.Token, nil, nil), 404)
	var paused struct {
		InvitesPaused bool `json:"invites_paused"`
	}
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{}, &paused), 403)
	if !paused.InvitesPaused {
		t.Fatalf("paused refusal = %+v", paused)
	}
	var alerts []store.Alert
	want(t, sanne.do("GET", "/api/account/alerts", nil, &alerts), 200)
	found := false
	for _, a := range alerts {
		if a.Kind == "invites_paused" {
			found = true
			if strings.Contains(a.Detail, "Femke") {
				t.Fatalf("the notice names the invitee: %+v", a)
			}
		}
	}
	if !found {
		t.Fatalf("no invites_paused notice: %+v", alerts)
	}
	// Nothing happens to Sanne's own account; the admin resumes.
	want(t, sanne.do("GET", "/api/songs", nil, nil), 200)
	if err := st.ResumeInvites(ctx, store.CLI, sanneAcct); err != nil {
		t.Fatal(err)
	}
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+third.Token, nil, nil), 200)
}

func TestMusicianInvitePauses(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	sanne := joined(t, ts, st, ws, "Sanne")
	trusted(t, st, sanne)

	// The admin's pause on new invites: no new link (423 with the message).
	st.SetPause(ctx, store.CLI, store.PauseInvites, true, "Even geen nieuwe mensen")
	var p struct{ Paused, Message string }
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{}, &p), 423)
	if p.Paused != store.PauseInvites || p.Message != "Even geen nieuwe mensen" {
		t.Fatalf("pause = %+v", p)
	}
	var mi myInvites
	mi = myInvites{}
	want(t, sanne.do("GET", "/api/me/uitnodigingen", nil, &mi), 200)
	if !mi.ServerPaused {
		t.Fatalf("view does not say paused: %+v", mi)
	}
	st.SetPause(ctx, store.CLI, store.PauseInvites, false, "")
	link := makeMusicianInvite(t, sanne, "")

	// The sign-up pause (joining): the link waits, it is not used up.
	st.SetPause(ctx, store.CLI, store.PauseJoin, true, "Aanmelden is dicht")
	anon := newClient(t, ts.URL)
	want(t, anon.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Femke", "age16": true}, &p), 423)
	if p.Paused != store.PauseJoin {
		t.Fatalf("join pause = %+v", p)
	}
	st.SetPause(ctx, store.CLI, store.PauseJoin, false, "")
	signUpMusician(t, ts.URL, link.Token, "Femke")

	// Allowlist mode: only someone in an allowed band invites.
	if err := st.SetAccess(ctx, store.CLI, store.AccessAllowlist); err != nil {
		t.Fatal(err)
	}
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{}, nil), 403)
	st.DB.Exec(`UPDATE workspaces SET allowed = 1 WHERE id = ?`, ws)
	makeMusicianInvite(t, sanne, "")

	// At most AccountInvitesPerDay links a day, also with a larger quota (no churn through codes).
	st.DB.Exec(`UPDATE accounts SET invite_quota = 20 WHERE id = ?`, accountOf(t, sanne))
	for i := 2; i < store.AccountInvitesPerDay; i++ { // two made above
		makeMusicianInvite(t, sanne, "")
	}
	want(t, sanne.do("POST", "/api/me/uitnodigingen", map[string]any{}, nil), 429)

	// A band invite still works as before beside it (the formats differ).
	if isMusicianCode("wolven/kroket-42-disco-87") || isMusicianCode("kroket-42-disco-87") || !isMusicianCode("kroket-42-disco-87-sok-11") {
		t.Fatal("code shapes overlap")
	}
}

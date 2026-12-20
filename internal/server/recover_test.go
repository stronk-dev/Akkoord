package server

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Getting the account back (DESIGN §6.3, store/recover.go). A band only moves
// its own seat; the account comes back with a passkey, password, confirmed
// e-mail or the phrase ("Ik had al een account"), or as the last resort with
// a return code from the server admin, after a 72-hour wait that only a
// credential of the old account can stop.

func auditActions(t *testing.T, st *store.Store, target string) []string {
	t.Helper()
	rows, err := st.DB.Query(`SELECT action FROM admin_log WHERE target = ? ORDER BY id`, target)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var a string
		rows.Scan(&a)
		out = append(out, a)
	}
	return out
}

type redeemed struct {
	Ticket   string
	Recovery store.RecoveryInfo
}

func TestRecoverAdminCode(t *testing.T) {
	issued := time.Now()
	var offset atomic.Int64
	skip := func(d time.Duration) { offset.Add(int64(d)) }
	ts, st := setupWith(t, withNow(func() time.Time { return issued.Add(time.Duration(offset.Load())) }))
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	slug := slugOf(t, st, wolven)
	noor := joined(t, ts, st, wolven, "Noor")
	makeAdmin(t, st, noor)
	sanne := joined(t, ts, st, wolven, "Sanne") // a second admin: hears of every code
	makeAdmin(t, st, sanne)
	bram := joined(t, ts, st, wolven, "Bram") // the old phone; in the thief's hands below
	bramAcct := accountOf(t, bram)
	bramMember := memberID(t, bram)
	want(t, bram.do("PUT", "/api/account/password", map[string]string{"username": "bram", "password": "bram zijn wachtwoord"}, nil), 200)
	cardOn(t, bram, "Bram")
	target := "account " + itoa(bramAcct)

	// Only an admin, only with a note, never for their own account.
	want(t, bram.do("POST", "/api/admin/accounts/"+itoa(bramAcct)+"/recover", map[string]string{"note": "x"}, nil), 404)
	want(t, noor.do("POST", "/api/admin/accounts/"+itoa(bramAcct)+"/recover", map[string]string{"note": " "}, nil), 400)
	want(t, noor.do("POST", "/api/admin/accounts/"+itoa(accountOf(t, noor))+"/recover", map[string]string{"note": "zelf"}, nil), 409)

	make := func() string {
		t.Helper()
		var info store.RecoveryInfo
		want(t, noor.do("POST", "/api/admin/accounts/"+itoa(bramAcct)+"/recover", map[string]string{"note": "Gebeld met Bram, stem herkend"}, &info), 200)
		if info.State != "code" || len(info.Code) != 14 || info.CodeUntil-info.Created != store.RecoverCodeTTL || info.AccountName != "Bram" {
			t.Fatalf("code %+v", info)
		}
		want(t, noor.do("POST", "/api/admin/accounts/"+itoa(bramAcct)+"/recover", map[string]string{"note": "nog een"}, nil), 409) // one open per account
		return info.Code
	}
	redeem := func(c *client, code string) redeemed {
		t.Helper()
		var r redeemed
		want(t, c.do("POST", "/api/reclaim/redeem", map[string]string{"code": code}, &r), 200)
		if r.Ticket == "" || r.Recovery.State != "waiting" || r.Recovery.Due-r.Recovery.Redeemed != store.RecoverWait {
			t.Fatalf("redeemed %+v", r)
		}
		want(t, newClient(t, ts.URL).do("POST", "/api/reclaim/redeem", map[string]string{"code": code}, nil), 404) // single use
		return r
	}

	// ---- run 1: the thief cannot stop it; Bram's password can ----
	// The old session's proof and the code may have the same second.
	// Only a proof made after issuance can stop the wait.
	if _, err := st.DB.Exec(`UPDATE sessions SET auth_at=? WHERE account_id=?`, issued.Unix(), bramAcct); err != nil {
		t.Fatal(err)
	}
	code := make()
	if a := reclaimAlert(t, sanne, "recover_admin"); a == nil || !strings.Contains(a.Detail, "Bram") {
		t.Fatalf("other admin not told: %+v", a)
	}
	want(t, bram.do("POST", "/api/reclaim/redeem", map[string]string{"code": code}, nil), 409) // still signed in as that account
	r1 := redeem(newClient(t, ts.URL), code)
	old := reclaimAlert(t, bram, "recover_target")
	if old == nil || old.Recovery == nil || !old.Recovery.CanStop || old.Recovery.Due == 0 || old.Recovery.Note != "" {
		t.Fatalf("old account notice %+v", old)
	}
	// The thief on the unlocked phone: no stop without a credential, no new credential meanwhile.
	want(t, bram.do("POST", "/api/account/recoveries/"+itoa(r1.Recovery.ID)+"/stop", nil, nil), 403)
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch() - 3600 WHERE account_id = ?`, bramAcct)
	want(t, bram.do("POST", "/api/account/recoveries/"+itoa(r1.Recovery.ID)+"/stop", nil, nil), 403)
	want(t, bram.do("PUT", "/api/account/password", map[string]string{"username": "dief", "password": "het wachtwoord van de dief"}, nil), 409)
	want(t, bram.do("POST", "/api/passkeys/options", nil, nil), 404) // no passkeys on this test server; refused either way
	want(t, bram.do("POST", "/api/account/preview", nil, nil), 200)
	want(t, bram.do("POST", "/api/account/reauth", map[string]string{"password": "geraden"}, nil), 403)
	want(t, bram.do("POST", "/api/account/recoveries/"+itoa(r1.Recovery.ID)+"/stop", nil, nil), 403)
	// Bram himself, with his password: stopped.
	want(t, bram.do("POST", "/api/account/reauth", map[string]string{"password": "bram zijn wachtwoord"}, nil), 200)
	want(t, bram.do("POST", "/api/account/recoveries/"+itoa(r1.Recovery.ID)+"/stop", nil, nil), 204)
	want(t, bram.do("POST", "/api/account/recoveries/"+itoa(r1.Recovery.ID)+"/stop", nil, nil), 409)
	var stat store.RecoveryInfo
	want(t, newClient(t, ts.URL).do("POST", "/api/recover/status", map[string]string{"ticket": r1.Ticket}, nil), 404) // the ticket is void

	// ---- run 2: an admin stops it ----
	code = make()
	r2 := redeem(newClient(t, ts.URL), code)
	want(t, sanne.do("POST", "/api/admin/recoveries/"+itoa(r2.Recovery.ID)+"/stop", nil, nil), 204)

	// ---- run 3: Bram's new invite seat tonight; nobody stops it; after 72 hours the accounts fold ----
	code = make()
	ipad := newClient(t, ts.URL)
	want(t, joinWith(t, ipad, st, wolven, "Bram (iPad)"), 200)
	ipadAcct := accountOf(t, ipad)
	r3 := redeem(ipad, code)
	want(t, ipad.do("POST", "/api/recover/claim", map[string]string{"ticket": r3.Ticket}, nil), 404) // not before the wait
	skip(71 * time.Hour)
	want(t, ipad.do("POST", "/api/recover/status", map[string]string{"ticket": r3.Ticket}, &stat), 200)
	if stat.State != "waiting" {
		t.Fatalf("early %+v", stat)
	}
	skip(2 * time.Hour)
	want(t, ipad.do("POST", "/api/recover/status", map[string]string{"ticket": r3.Ticket}, &stat), 200)
	if stat.State != "done" {
		t.Fatalf("not done %+v", stat)
	}
	want(t, ipad.do("POST", "/api/recover/claim", map[string]string{"ticket": r3.Ticket}, nil), 200)
	var me struct {
		ID      int64
		Account int64
		Bands   []store.MyBand
	}
	want(t, ipad.do("GET", "/api/me", nil, &me), 200)
	if me.Account != bramAcct || me.ID != bramMember || len(me.Bands) != 1 || me.Bands[0].Slug != slug {
		t.Fatalf("not back on the old account: %+v", me)
	}
	// One Bram in the band: the iPad seat merged into his own.
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND display_name LIKE 'Bram%'`, wolven).Scan(&n)
	if n != 1 {
		t.Fatalf("%d Bram seats", n)
	}
	st.DB.QueryRow(`SELECT count(*) FROM accounts WHERE id = ?`, ipadAcct).Scan(&n)
	if n != 0 {
		t.Fatal("the new account is still there")
	}
	// The thief's phone is out, the password gone, the card stayed.
	want(t, bram.do("GET", "/api/me", nil, nil), 401)
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "bram", "password": "bram zijn wachtwoord"}, nil), 401)
	var card struct{ Card store.MusicianCard }
	want(t, ipad.do("GET", "/api/me/muzikantkaart", nil, &card), 200)
	if !card.Card.On {
		t.Fatal("the card went")
	}
	if a := reclaimAlert(t, ipad, "recover_done"); a == nil || a.Recovery == nil || a.Recovery.State != "done" {
		t.Fatalf("done notice %+v", a)
	}
	// Every step is in the audit log.
	got := strings.Join(auditActions(t, st, target), ",")
	if got != "account_recover,account_recover_redeemed,account_recover_cancelled,account_recover,account_recover_redeemed,account_recover_cancelled,account_recover,account_recover_redeemed,account_recovered" {
		t.Fatalf("audit %s", got)
	}
	var list []store.RecoveryInfo
	want(t, noor.do("GET", "/api/admin/recoveries", nil, &list), 200)
	if len(list) != 3 || list[0].State != "done" {
		t.Fatalf("admin list %+v", list)
	}
}

// Femke has no band, only her Muzikantkaart: the admin's code is her way back.
func TestRecoverBandless(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	w, _ := st.CreateWorkspace(ctx, "Beheer")
	noor := joined(t, ts, st, w, "Noor")
	makeAdmin(t, st, noor)
	femke := joined(t, ts, st, w, "Femke")
	cardOn(t, femke, "Femke")
	want(t, femke.do("PUT", "/api/account/password", map[string]string{"username": "femke", "password": "femke haar wachtwoord"}, nil), 200)
	endMembership(t, st, femke)
	fAcct := accountOf(t, femke)
	// In no band, she still signs in with her password (the account itself).
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "femke", "password": "femke haar wachtwoord"}, nil), 200)

	var info store.RecoveryInfo
	want(t, noor.do("POST", "/api/admin/accounts/"+itoa(fAcct)+"/recover", map[string]string{"note": "Langs geweest met haar kaart"}, &info), 200)
	if info.AccountName != "Femke" {
		t.Fatalf("name %+v", info)
	}
	phone := newClient(t, ts.URL)
	var r redeemed
	want(t, phone.do("POST", "/api/reclaim/redeem", map[string]string{"code": info.Code}, &r), 200)
	skip(73 * time.Hour)
	want(t, phone.do("POST", "/api/recover/status", map[string]string{"ticket": r.Ticket}, nil), 200)
	want(t, phone.do("POST", "/api/recover/claim", map[string]string{"ticket": r.Ticket}, nil), 200)
	if accountOf(t, phone) != fAcct {
		t.Fatal("not Femke's account")
	}
	var card struct{ Card store.MusicianCard }
	want(t, phone.do("GET", "/api/me/muzikantkaart", nil, &card), 200)
	if !card.Card.On {
		t.Fatal("her card went")
	}
	// The new device has no credential yet and may add its first one.
	var acc store.Account
	want(t, phone.do("GET", "/api/account", nil, &acc), 200)
	if !acc.First || acc.SecondWay.OK || acc.Recovering {
		t.Fatalf("account %+v", acc)
	}
}

// "Ik had al een account": Bram joined with a new invite tonight and gets his
// account back with his 12 words, his password or his passkey; the new
// account folds into the old one.
func TestReturnToEarlierAccount(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, wolven, "Anna")
	bram := joined(t, ts, st, wolven, "Bram") // the stolen phone
	bramAcct, bramMember := accountOf(t, bram), memberID(t, bram)
	p := preview(t, bram)
	want(t, bram.do("POST", "/api/account/activate", p, nil), 204)
	want(t, bram.do("PUT", "/api/account/password", map[string]string{"username": "bram", "password": "bram zijn wachtwoord"}, nil), 200)

	ipad := newClient(t, ts.URL)
	want(t, joinWith(t, ipad, st, wolven, "Bram (nieuw)"), 200)
	cardOn(t, ipad, "Bram") // made something tonight: it comes along
	want(t, ipad.do("POST", "/api/account/return", map[string]string{"phrase": "verkeerde woorden"}, nil), 404)
	want(t, bram.do("POST", "/api/account/return", p, nil), 409) // that is this account
	want(t, ipad.do("POST", "/api/account/return", p, nil), 200)
	var me struct {
		ID, Account int64
		Bands       []store.MyBand
	}
	want(t, ipad.do("GET", "/api/me", nil, &me), 200)
	if me.Account != bramAcct || me.ID != bramMember || len(me.Bands) != 1 {
		t.Fatalf("not back: %+v", me)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND display_name LIKE 'Bram%'`, wolven).Scan(&n)
	if n != 1 {
		t.Fatalf("%d Bram seats", n)
	}
	// As with the phrase: the stolen phone and the password are gone, the phrase used up.
	want(t, bram.do("GET", "/api/me", nil, nil), 401)
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "bram", "password": "bram zijn wachtwoord"}, nil), 401)
	var acc store.Account
	want(t, ipad.do("GET", "/api/account", nil, &acc), 200)
	if acc.Recovery || acc.Fresh == 0 {
		t.Fatalf("after the phrase %+v", acc)
	}
	var card struct{ Card store.MusicianCard }
	want(t, ipad.do("GET", "/api/me/muzikantkaart", nil, &card), 200)
	if !card.Card.On {
		t.Fatal("tonight's card went")
	}
	if a := reclaimAlert(t, ipad, "accounts_linked"); a == nil {
		t.Fatal("no notice")
	}

	// With a password: the earlier account keeps its devices (they get the notice).
	kees := joined(t, ts, st, wolven, "Kees")
	want(t, kees.do("PUT", "/api/account/password", map[string]string{"username": "kees", "password": "kees zijn wachtwoord"}, nil), 200)
	laptop := newClient(t, ts.URL)
	want(t, joinWith(t, laptop, st, wolven, "Kees L"), 200)
	want(t, laptop.do("POST", "/api/account/return", map[string]string{"username": "kees", "password": "fout"}, nil), 403)
	want(t, laptop.do("POST", "/api/account/return", map[string]string{"username": "kees", "password": "kees zijn wachtwoord"}, nil), 200)
	if accountOf(t, laptop) != accountOf(t, kees) {
		t.Fatal("not Kees's account")
	}
	want(t, anna.do("GET", "/api/me", nil, nil), 200)
	if got := auditActions(t, st, fmt.Sprintf("account %d", accountOf(t, kees))); len(got) == 0 || got[len(got)-1] != "account_returned" {
		t.Fatalf("audit %v", got)
	}
}

// A band only moves its own seat. Each other band of the old account decides
// about its own seat when the person asks ("Vraag je plek terug").
func TestReclaimAskOtherBands(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	duo, _ := st.CreateWorkspace(ctx, "Duo")
	kapel, _ := st.CreateWorkspace(ctx, "Koperkapel")
	anna := joined(t, ts, st, duo, "Anna")
	tess := joined(t, ts, st, duo, "Tessa")
	want(t, joinWith(t, tess, st, kapel, "Tessa (gitaar)"), 200)
	piet := joined(t, ts, st, kapel, "Piet")
	kim := joined(t, ts, st, kapel, "Kim")
	want(t, tess.do("PUT", "/api/account/password", map[string]string{"username": "tessa", "password": "tessa haar wachtwoord"}, nil), 200)
	oldAcct := accountOf(t, tess)

	// Duo moves Tessa's seat to her new phone (one other lid: Anna alone).
	var info store.ReclaimInfo
	want(t, anna.do("POST", "/api/members/"+itoa(meIDin(tess, slugOf(t, st, duo)))+"/reclaim", nil, &info), 200)
	phone := newClient(t, ts.URL)
	var r struct{ Ticket string }
	want(t, phone.do("POST", "/api/reclaim/redeem", map[string]string{"code": info.Code}, &r), 200)
	skip(73 * time.Hour)
	want(t, phone.do("POST", "/api/reclaim/status", map[string]string{"ticket": r.Ticket}, nil), 200)
	want(t, phone.do("POST", "/api/reclaim/claim", map[string]string{"ticket": r.Ticket}, nil), 200)
	if accountOf(t, phone) == oldAcct {
		t.Fatal("the account moved, not the seat")
	}

	// Her new account sees Koperkapel, and asks. Koperkapel's own lids decide.
	var seats []store.OtherSeat
	want(t, phone.do("GET", "/api/reclaim/others", nil, &seats), 200)
	if len(seats) != 1 || seats[0].Band != kapel || seats[0].Member != "Tessa (gitaar)" || seats[0].Reclaim != nil {
		t.Fatalf("other seats %+v", seats)
	}
	want(t, phone.do("POST", "/api/reclaim/others/"+itoa(duo)+"/ask", nil, nil), 404) // already hers there
	info = store.ReclaimInfo{}
	want(t, phone.do("POST", "/api/reclaim/others/"+itoa(kapel)+"/ask", nil, &info), 200)
	want(t, phone.do("POST", "/api/reclaim/others/"+itoa(kapel)+"/ask", nil, nil), 409)
	if info.State != "approving" || !info.Asked || info.Side != "new" {
		t.Fatalf("asked %+v", info)
	}
	ask := reclaimAlert(t, piet, "reclaim_ask")
	if ask == nil || ask.Reclaim == nil || !ask.Reclaim.Asked || !ask.Reclaim.CanApprove {
		t.Fatalf("lid notice %+v", ask)
	}
	want(t, piet.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, &info), 200)
	if info.State != "approving" {
		t.Fatalf("one of two %+v", info)
	}
	var second store.ReclaimInfo
	want(t, kim.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, &second), 200)
	if second.State != "waiting" || second.Code != "" {
		t.Fatalf("second approval starts the wait %+v", second)
	}
	if a := reclaimAlert(t, tess, "reclaim_target"); a == nil || a.Reclaim == nil || !a.Reclaim.CanCancel {
		t.Fatalf("old account told %+v", a)
	}
	skip(73 * time.Hour)
	want(t, phone.do("GET", "/api/reclaim/others", nil, &seats), 200)
	if len(seats) != 0 {
		t.Fatalf("left %+v", seats)
	}
	want(t, phone.do("GET", "/api/b/"+slugOf(t, st, kapel)+"/me", nil, nil), 200)
	// The old account still exists with its password: no band ever moves an account.
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "tessa", "password": "tessa haar wachtwoord"}, nil), 200)
}

// Only what still works without this device counts as a second way in; the
// evening before the first gig Akkoord asks once more.
func TestSecondWayAndGigEve(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w, _ := st.CreateWorkspace(ctx, "De Wolven")
	gerrit := joined(t, ts, st, w, "Gerrit")
	acct := accountOf(t, gerrit)
	srv := ts.Config.Handler.(Handler).jobs.s
	way := func() store.SecondWay {
		var a store.Account
		want(t, gerrit.do("GET", "/api/account", nil, &a), 200)
		return a.SecondWay
	}
	signinRow := func() bool {
		var out struct{ Todo []startTodo }
		want(t, gerrit.do("GET", "/api/me/start", nil, &out), 200)
		for _, x := range out.Todo {
			if strings.HasPrefix(x.Kind, "signin") {
				return true
			}
		}
		return false
	}
	if way().OK || !signinRow() {
		t.Fatal("nothing set up counts as a way in")
	}
	// A passkey on this phone only goes with the phone.
	st.DB.Exec(`INSERT INTO passkeys(account_id, name, cred_id, public_key, alg, user_handle, synced, created_at) VALUES (?, 'iPad', x'01', x'02', -7, x'03', 0, 1)`, acct)
	if way().OK || !signinRow() {
		t.Fatal("a device-only passkey counted")
	}
	st.DB.Exec(`UPDATE passkeys SET synced = 1 WHERE account_id = ?`, acct)
	if w := way(); !w.OK || !w.Synced || signinRow() {
		t.Fatalf("a synced passkey did not count: %+v", w)
	}
	st.DB.Exec(`DELETE FROM passkeys WHERE account_id = ?`, acct)

	// The evening before his first gig: one notice, once.
	eve := time.Date(2027, 3, 5, 19, 30, 0, 0, time.Local)
	st.DB.Exec(`INSERT INTO events(workspace_id, day, part, kind, place, state) VALUES (?, '2027-03-06', 'avond', 'optreden', 'Hal', 'bevestigd')`, w)
	srv.gigEve(ctx, eve.Add(-3*time.Hour)) // the afternoon: not yet
	if reclaimAlert(t, gerrit, "second_way_gig") != nil {
		t.Fatal("asked in the afternoon")
	}
	srv.gigEve(ctx, eve)
	a := reclaimAlert(t, gerrit, "second_way_gig")
	if a == nil || a.Detail != "De Wolven" {
		t.Fatalf("gig eve notice %+v", a)
	}
	srv.gigEve(ctx, eve.Add(time.Hour))
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM account_alerts WHERE account_id = ? AND kind = 'second_way_gig'`, acct).Scan(&n)
	if n != 1 {
		t.Fatalf("asked %d times", n)
	}
	// Not the first gig: an earlier one since he joined.
	if _, ok := st.FirstGig(ctx, acct, "2027-03-06"); !ok {
		t.Fatal("first gig")
	}
	st.DB.Exec(`INSERT INTO events(workspace_id, day, part, kind, place, state) VALUES (?, date('now'), 'avond', 'optreden', 'Kroeg', 'bevestigd')`, w)
	if _, ok := st.FirstGig(ctx, acct, "2027-03-06"); ok {
		t.Fatal("a later gig counted as the first")
	}
}

// The old account hears of a redeemed return code by mail too; a recovery
// link opened where a new account is signed in offers to fold it in.
func TestRecoverMail(t *testing.T) {
	e := setupMail(t, nil, nil)
	var off time.Duration
	e.srv.st.Now = func() time.Time { return time.Now().Add(off) }
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, e.ts, e.st, ws, "Noor")
	makeAdmin(t, e.st, noor)
	e.relayOn(t, noor, "smtp.example.org", 587, "starttls")
	bram := joined(t, e.ts, e.st, ws, "Bram")
	e.confirm(t, bram, "bram@example.org")

	var info store.RecoveryInfo
	want(t, noor.do("POST", "/api/admin/accounts/"+itoa(accountOf(t, bram))+"/recover", map[string]string{"note": "Herkend op de repetitie"}, &info), 200)
	n := len(e.box.all())
	want(t, newClient(t, e.ts.URL).do("POST", "/api/reclaim/redeem", map[string]string{"code": info.Code}, nil), 200)
	m := e.box.wait(t, n+1)[n]
	if m.msg.To != "bram@example.org" || !strings.Contains(m.msg.Body, "terugzetcode") || m.msg.Unsubscribe != "" {
		t.Fatalf("security mail %+v", m.msg)
	}

	// Kees's e-mail link, opened on the iPad where tonight's invite account is signed in.
	kees := joined(t, e.ts, e.st, ws, "Kees")
	ipad := newClient(t, e.ts.URL)
	want(t, joinWith(t, ipad, e.st, ws, "Kees (iPad)"), 200)
	e.confirm(t, kees, "kees@example.org")
	n = len(e.box.all())
	want(t, ipad.do("POST", "/api/mail/recover", map[string]string{"address": "kees@example.org"}, nil), 202)
	link := links(e.box.wait(t, n+1)[n])[0]
	if code, body := ipad.page(link); code != 200 || !strings.Contains(body, "Kees (iPad) samenvoegen") || !strings.Contains(body, "Alleen inloggen") {
		t.Fatalf("page %d %s", code, body)
	}
	if code, _ := ipad.form(link, nil, url.Values{"soort": {"samen"}}); code != 200 {
		t.Fatalf("POST = %d", code)
	}
	if accountOf(t, ipad) != accountOf(t, kees) {
		t.Fatal("not on the account of the link")
	}
	var c int
	e.st.DB.QueryRow(`SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL`, ws).Scan(&c)
	if c != 3 { // Noor, Bram, Kees: the iPad seat folded into Kees's
		t.Fatalf("%d seats", c)
	}
}

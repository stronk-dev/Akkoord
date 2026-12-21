package server

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Linking two accounts of one person keeps everything of both (DESIGN §6.3,
// Accounts koppelen): Bram lost his phone, joined his band again with a new
// invite, and links the old account by its recovery phrase (or a koppelcode,
// or the admin's `akkoord link-accounts`). His
// Muzikantkaart, its own recordings (and their files), his release, his
// Spotify link, e-mail address, prikbord post and 1-on-1 come along.

type foldFixture struct {
	srv      *server
	bare     bool // the new account has nothing of its own yet
	old, new *client
	vera     *client
	oldAcct  int64
	newAcct  int64
	rec      int64 // the old account's card recording
	release  int64
	post     int64
	oldMsg   string
	newMsg   string
	slug     string
	dir      string
	st       *store.Store
}

func newFoldFixture(t *testing.T, bare bool) *foldFixture {
	t.Helper()
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	f := &foldFixture{st: st, dir: dir, slug: slugOf(t, st, wolven), srv: ts.Config.Handler.(Handler).jobs.s, bare: bare}
	f.old = joined(t, ts, st, wolven, "Bram")
	f.vera = joined(t, ts, st, kraaien, "Vera")
	f.new = joined(t, ts, st, wolven, "Bram B")
	trusted(t, st, f.old, f.new, f.vera)
	listBand(t, f.old, f.slug)
	f.oldAcct, f.newAcct = accountOf(t, f.old), accountOf(t, f.new)
	ks := slugOf(t, st, kraaien)

	// The old account: a card with an own recording, a person post, a
	// release of that recording, Spotify, a confirmed address.
	cardOn(t, f.old, "Bram")
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	exec(`UPDATE musician_cards SET about = 'Twintig jaar bas.' WHERE account_id = ?`, f.oldAcct)
	f.rec = cardUpload(t, f.old, "Thuis geoefend", fakeMP3(1000)).ID
	if len(f.cardFiles(t)) == 0 {
		t.Fatal("no file for the card recording")
	}
	var p store.Post
	want(t, f.old.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &p), 201)
	f.post = p.ID
	res, err := st.DB.Exec(`INSERT INTO releases(account_id, card_recording_id, title, day, audience, created_at, updated_at) VALUES (?, ?, 'Thuisopname', '2026-12-01', 'scene', 1, 1)`, f.oldAcct, f.rec)
	if err != nil {
		t.Fatal(err)
	}
	f.release, _ = res.LastInsertId()
	exec(`INSERT INTO release_links(release_id,position,kind,url) VALUES (?,0,'Music','https://music.example/take')`, f.release)
	exec(`INSERT INTO release_saves(account_id,release_id,saved_at) VALUES (?,?,1)`, f.oldAcct, f.release)
	exec(`INSERT INTO provider_links(account_id, provider, refresh_ct, linked_at, expires_at) VALUES (?, 'spotify', 'old-token', 1, 1)`, f.oldAcct)
	exec(`INSERT INTO mail_addresses(account_id, address, lookup, verified_at, added_at) VALUES (?, 'bram@example.org', 'old-lookup', 1, 1)`, f.oldAcct)

	// The new account has its own of some of these: a card without an
	// about, Spotify, an address it never confirmed.
	if !bare {
		cardOn(t, f.new, "Bram")
		exec(`INSERT INTO provider_links(account_id, provider, refresh_ct, linked_at, expires_at) VALUES (?, 'spotify', 'new-token', 2, 2)`, f.newAcct)
		exec(`INSERT INTO mail_addresses(account_id, address, lookup, added_at) VALUES (?, 'bram@nieuw.example', 'new-lookup', 2)`, f.newAcct)
	}

	// Vera talks with Bram 1-on-1 on both accounts.
	want(t, f.old.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	want(t, f.new.do("PUT", "/api/me/privacy", map[string]bool{"findable": true}, nil), 200)
	f.oldMsg, f.newMsg = "Speel je zaterdag mee?", "Is dit je nieuwe telefoon?"
	for _, x := range []struct {
		c    *client
		text string
	}{{f.old, f.oldMsg}, {f.new, f.newMsg}} {
		var sent store.Contact
		want(t, f.vera.do("POST", "/api/b/"+ks+"/contact", map[string]any{"to": meIn(t, x.c, f.slug).ID, "text": "Hoi Bram"}, &sent), 201)
		var pr pairRes
		want(t, x.c.do("POST", "/api/contact/"+itoa(sent.ID), map[string]string{"action": "accept"}, &pr), 200)
		want(t, f.vera.do("POST", "/api/convs/"+itoa(pr.Conv)+"/messages", map[string]any{"text": x.text}, nil), 201)
	}
	return f
}

func (f *foldFixture) cardFiles(t *testing.T) []string {
	t.Helper()
	m, _ := filepath.Glob(filepath.Join(f.dir, "card", itoa(f.rec)+".*"))
	return m
}

// kept checks that the old account is gone and everything of it is on the new one.
func (f *foldFixture) kept(t *testing.T) {
	t.Helper()
	db := f.st.DB
	count := func(q string, args ...any) int {
		t.Helper()
		var n int
		if err := db.QueryRow(q, args...).Scan(&n); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		return n
	}
	if n := count(`SELECT count(*) FROM accounts WHERE id = ?`, f.oldAcct); n != 0 {
		t.Fatalf("the folded account is still there")
	}
	// Muzikantkaart: one, the new account's, with the old about filled in.
	var about string
	if err := db.QueryRow(`SELECT about FROM musician_cards WHERE account_id = ?`, f.newAcct).Scan(&about); err != nil || about != "Twintig jaar bas." {
		t.Fatalf("card after link: %q %v", about, err)
	}
	if n := count(`SELECT count(*) FROM card_recordings WHERE id = ? AND account_id = ?`, f.rec, f.newAcct); n != 1 {
		t.Fatalf("card recording not on the remaining account")
	}
	f.srv.sweepCardFiles(context.Background())
	if len(f.cardFiles(t)) == 0 {
		t.Fatalf("card recording file gone after the sweep")
	}
	if n := count(`SELECT count(*) FROM releases WHERE id = ? AND account_id = ? AND card_recording_id = ?`, f.release, f.newAcct, f.rec); n != 1 {
		t.Fatalf("release lost")
	}
	if n := count(`SELECT count(*) FROM release_links l JOIN release_saves s USING(release_id)
		WHERE l.release_id=? AND s.account_id=? AND l.url='https://music.example/take'`, f.release, f.newAcct); n != 1 {
		t.Fatalf("saved release or listening link lost")
	}
	if n := count(`SELECT count(*) FROM prikbord_posts WHERE id = ? AND account_id = ?`, f.post, f.newAcct); n != 1 {
		t.Fatalf("prikbord post lost")
	}
	// Spotify: the remaining link stays and the other's token is gone;
	// without a link of its own, the remaining account takes the other's.
	var tok string
	wantTok := "new-token"
	if f.bare {
		wantTok = "old-token"
	}
	if err := db.QueryRow(`SELECT refresh_ct FROM provider_links WHERE account_id = ?`, f.newAcct).Scan(&tok); err != nil || tok != wantTok {
		t.Fatalf("spotify after link: %q %v", tok, err)
	}
	if n := count(`SELECT count(*) FROM provider_links`); n != 1 {
		t.Fatalf("spotify links after link = %d", n)
	}
	// E-mail: the confirmed address wins.
	var addr string
	if err := db.QueryRow(`SELECT address FROM mail_addresses WHERE account_id = ? AND verified_at IS NOT NULL`, f.newAcct).Scan(&addr); err != nil || addr != "bram@example.org" {
		t.Fatalf("mail after link: %q %v", addr, err)
	}
	// One 1-on-1 with Vera, holding both messages.
	vera := accountOf(t, f.vera)
	a, b := min(vera, f.newAcct), max(vera, f.newAcct)
	var conv int64
	if err := db.QueryRow(`SELECT conversation_id FROM direct_pairs WHERE a_account = ? AND b_account = ?`, a, b).Scan(&conv); err != nil {
		t.Fatalf("1-on-1 with Vera: %v", err)
	}
	if n := count(`SELECT count(*) FROM direct_pairs WHERE ? IN (a_account, b_account)`, vera); n != 1 {
		t.Fatalf("1-on-1s of Vera = %d", n)
	}
	for _, m := range []string{f.oldMsg, f.newMsg} {
		if n := count(`SELECT count(*) FROM messages WHERE conversation_id = ? AND body = ?`, conv, m); n != 1 {
			t.Fatalf("message %q not in the 1-on-1", m)
		}
	}
	// The person sees that it happened.
	if n := count(`SELECT count(*) FROM account_alerts WHERE account_id = ? AND kind = 'accounts_linked'`, f.newAcct); n != 1 {
		t.Fatalf("no security notice of the link")
	}
	// Nothing anywhere still names the folded account.
	rows, err := db.Query(`SELECT m.name, p."from" FROM sqlite_master m, pragma_foreign_key_list(m.name) p WHERE m.type = 'table' AND p."table" = 'accounts'`)
	if err != nil {
		t.Fatal(err)
	}
	var refs [][2]string
	for rows.Next() {
		var r [2]string
		rows.Scan(&r[0], &r[1])
		refs = append(refs, r)
	}
	rows.Close()
	for _, r := range refs {
		if n := count(`SELECT count(*) FROM "`+r[0]+`" WHERE "`+r[1]+`" = ?`, f.oldAcct); n != 0 {
			t.Fatalf("%s.%s still names the folded account (%d)", r[0], r[1], n)
		}
	}
}

func TestLinkKeepsEverything(t *testing.T) {
	paths := map[string]func(t *testing.T, f *foldFixture){
		"phrase": func(t *testing.T, f *foldFixture) {
			var p struct{ Phrase string }
			f.old.do("POST", "/api/account/preview", nil, &p)
			want(t, f.old.do("POST", "/api/account/activate", p, nil), 204)
			want(t, f.new.do("POST", "/api/account/link", map[string]any{"phrase": p.Phrase}, nil), 200)
		},
		"code": func(t *testing.T, f *foldFixture) {
			var code struct{ Code string }
			want(t, f.old.do("POST", "/api/account/link-code", nil, &code), 200)
			want(t, f.new.do("POST", "/api/account/link", map[string]any{"code": code.Code}, nil), 200)
		},
		"cli": func(t *testing.T, f *foldFixture) {
			if _, err := f.st.LinkAccounts(context.Background(), store.CLI, f.newAcct, f.oldAcct); err != nil {
				t.Fatal(err)
			}
			var n int
			f.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action = 'link_accounts' AND actor_name = 'CLI'`).Scan(&n)
			if n != 1 {
				t.Fatalf("link-accounts not in the admin log")
			}
		},
	}
	for name, link := range paths {
		for _, bare := range []bool{false, true} {
			t.Run(name+map[bool]string{false: "", true: "/new account empty"}[bare], func(t *testing.T) {
				f := newFoldFixture(t, bare)
				link(t, f)
				f.kept(t)
				// One member in the band, signed in on the new device.
				var ms []store.Member
				want(t, f.new.do("GET", "/api/b/"+f.slug+"/members", nil, &ms), 200)
				n := 0
				for _, m := range ms {
					if strings.HasPrefix(m.DisplayName, "Bram") {
						n++
					}
				}
				if n != 1 {
					t.Fatalf("Bram in the band %d times", n)
				}
			})
		}
	}
}

// A band merges two seats, never an account (band leader, 20 Dec 2026): after
// MergeMember the other account is still its owner's, signed in, with its
// card, own recording (and file), release, post, Spotify, address and 1-on-1.
func TestBandMergeKeepsTheAccount(t *testing.T) {
	f := newFoldFixture(t, false)
	var proof struct{ Proof string }
	want(t, f.old.do("POST", "/api/account/merge-proof", map[string]any{"into": meID(f.new)}, &proof), 200)
	want(t, f.new.do("POST", "/api/members/"+itoa(meID(f.old))+"/merge", map[string]any{"into": meID(f.new), "proof": proof.Proof}, nil), 204)
	db := f.st.DB
	count := func(q string, args ...any) int {
		t.Helper()
		var n int
		if err := db.QueryRow(q, args...).Scan(&n); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		return n
	}
	// The band holds one Bram.
	var ms []store.Member
	want(t, f.new.do("GET", "/api/b/"+f.slug+"/members", nil, &ms), 200)
	n := 0
	for _, m := range ms {
		if strings.HasPrefix(m.DisplayName, "Bram") {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("Bram in the band %d times", n)
	}
	// The other account is untouched and still signed in.
	if count(`SELECT count(*) FROM accounts WHERE id = ?`, f.oldAcct) != 1 || count(`SELECT count(*) FROM sessions WHERE account_id = ?`, f.oldAcct) == 0 {
		t.Fatal("the merged account or its login is gone")
	}
	if accountOf(t, f.old) != f.oldAcct {
		t.Fatal("the old device is no longer its own account")
	}
	var about string
	if err := db.QueryRow(`SELECT about FROM musician_cards WHERE account_id = ?`, f.oldAcct).Scan(&about); err != nil || about != "Twintig jaar bas." {
		t.Fatalf("card: %q %v", about, err)
	}
	if count(`SELECT count(*) FROM card_recordings WHERE id = ? AND account_id = ?`, f.rec, f.oldAcct) != 1 {
		t.Fatal("card recording moved or lost")
	}
	f.srv.sweepCardFiles(context.Background())
	if len(f.cardFiles(t)) == 0 {
		t.Fatal("card recording file gone")
	}
	for q, what := range map[string]string{
		`SELECT count(*) FROM releases WHERE account_id = ?`:                                        "release",
		`SELECT count(*) FROM prikbord_posts WHERE account_id = ?`:                                  "prikbord post",
		`SELECT count(*) FROM provider_links WHERE account_id = ? AND refresh_ct = 'old-token'`:     "Spotify link",
		`SELECT count(*) FROM mail_addresses WHERE account_id = ? AND address = 'bram@example.org'`: "address",
		`SELECT count(*) FROM direct_pairs WHERE ?1 IN (a_account, b_account)`:                      "1-on-1",
	} {
		if count(q, f.oldAcct) != 1 {
			t.Fatalf("%s left the merged account", what)
		}
	}
	if count(`SELECT count(*) FROM messages m JOIN direct_pairs d ON d.conversation_id = m.conversation_id WHERE ? IN (d.a_account, d.b_account) AND m.body = ?`, f.oldAcct, f.oldMsg) != 1 {
		t.Fatal("the 1-on-1's message is gone")
	}
	// Nothing was folded, so nothing says so.
	if count(`SELECT count(*) FROM account_alerts WHERE kind = 'accounts_linked'`) != 0 {
		t.Fatal("a band merge reported an account link")
	}
}

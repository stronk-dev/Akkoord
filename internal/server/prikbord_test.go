package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The prikbord (prikbord.go, store/prikbord.go, DESIGN §10.9).

type prikBoardRes struct {
	Posts []store.Post
	Can   map[string]prikCan
}

func board(t *testing.T, c *client, query string) prikBoardRes {
	t.Helper()
	var b prikBoardRes
	want(t, c.do("GET", "/api/prikbord"+query, nil, &b), 200)
	return b
}

func onBoard(b prikBoardRes, id int64) bool {
	for _, p := range b.Posts {
		if p.ID == id {
			return true
		}
	}
	return false
}

// aged: the band is old enough to post (≥ 14 days).
func aged(t *testing.T, st *store.Store, ws int64) {
	t.Helper()
	if _, err := st.DB.Exec(`UPDATE workspaces SET created_at = created_at - 15*86400 WHERE id = ?`, ws); err != nil {
		t.Fatal(err)
	}
}

func cardOn(t *testing.T, c *client, name string) {
	t.Helper()
	want(t, c.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": name, "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
}

func gezocht(inst string) map[string]any {
	return map[string]any{"kind": "gezocht", "commitments": []string{"vast"}, "instruments": []string{inst}, "region": "utrecht", "genres": []string{"folk"},
		"text": "Wij zoeken iemand voor de lange termijn.", "rhythm": "donderdagavond, 2× per maand", "gigs": 6, "trial": "Proefrepetitie in De Vorst"}
}

func beschikbaar(inst string) map[string]any {
	return map[string]any{"kind": "beschikbaar", "commitments": []string{"vast", "invaller"}, "instruments": []string{inst}, "region": "utrecht", "genres": []string{"folk"}, "text": "Twintig jaar ervaring."}
}

func prikNotices(t *testing.T, c *client) []store.Notice {
	t.Helper()
	var ns []store.Notice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	out := []store.Notice{}
	for _, n := range ns {
		if n.Kind == "scene-prikbord" {
			out = append(out, n)
		}
	}
	return out
}

// Who may do what (docs/SOCIAL.md §8): aanhang only as the person, wacht nothing;
// new musicians can respond, save searches and post anonymously; a
// person post needs the Muzikantkaart; an old under-16 mark changes nothing; the
// kinds, commitments and expectations are checked; visibility is recorded.
func TestPrikbordTrustLevels(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	vlaam, _ := st.CreateWorkspace(ctx, "Vlaam")
	anna := joined(t, ts, st, wolven, "Anna")
	inge := joined(t, ts, st, wolven, "Inge")
	fan := joined(t, ts, st, wolven, "Fan")
	kees := joined(t, ts, st, vlaam, "Kees")
	setTierDB(t, st, inge, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)

	// Tiers: the board is for musicians (tiers.go musicianRoutes): aanhang
	// read it as themselves once their Muzikantkaart is on, and never place
	// for the band.
	want(t, fan.do("GET", "/api/prikbord", nil, nil), 403)
	want(t, fan.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Fan", "instruments": []string{"zang"}, "region": "utrecht"}, nil), 200)
	want(t, fan.do("GET", "/api/prikbord", nil, nil), 200)
	want(t, fan.do("POST", "/api/prikbord", gezocht("basgitaar"), nil), 403)

	// A new account can reply and save a search, but cannot initiate contact.
	b := board(t, anna, "")
	if _, err := time.Parse(time.DateOnly, b.Can["band"].AvailableFrom); err != nil || b.Can["react"].AvailableFrom != "" {
		t.Fatal(b.Can)
	}
	if b.Can["band"].Code != "probation" || !b.Can["react"].OK || !b.Can["search"].OK || b.Can["interest"].Code != "probation" || !strings.Contains(b.Can["band"].Message, "proeftijd") {
		t.Fatalf("probation can = %+v", b.Can)
	}
	want(t, anna.do("POST", "/api/prikbord", gezocht("basgitaar"), nil), 403)
	trusted(t, st, anna, inge, kees)

	// A trusted member lifts only the band's recruitment wait.
	if !board(t, anna, "").Can["gezocht"].OK {
		t.Fatal("established musician cannot recruit")
	}
	var refused map[string]any
	want(t, anna.do("POST", "/api/prikbord", map[string]any{"kind": "ruimte", "title": "Ruimte"}, &refused), 403)
	if _, err := time.Parse(time.DateOnly, refused["available_from"].(string)); err != nil {
		t.Fatal(err)
	}
	if refused["code"] != "young" || !strings.Contains(refused["message"].(string), "vanaf") {
		t.Fatalf("young band = %v", refused)
	}
	aged(t, st, wolven)
	// An invaller does not post for the band.
	want(t, inge.do("POST", "/api/prikbord", gezocht("basgitaar"), &refused), 403)
	if refused["code"] != "lid" {
		t.Fatalf("invaller = %v", refused)
	}

	// Validation: typed instruments, one commitment on a Gezocht, a region,
	// the rehearsal rhythm for a vast bandlid.
	bad := gezocht("basgitaar")
	bad["instruments"] = []string{"triangel"}
	want(t, anna.do("POST", "/api/prikbord", bad, nil), 400)
	bad = gezocht("basgitaar")
	bad["commitments"] = []string{"vast", "jammen"}
	want(t, anna.do("POST", "/api/prikbord", bad, nil), 400)
	bad = gezocht("basgitaar")
	bad["rhythm"] = ""
	want(t, anna.do("POST", "/api/prikbord", bad, nil), 400)
	bad = gezocht("basgitaar")
	bad["region"] = "atlantis"
	want(t, anna.do("POST", "/api/prikbord", bad, nil), 400)
	bad = gezocht("basgitaar")
	bad["text"] = strings.Repeat("x", 601)
	want(t, anna.do("POST", "/api/prikbord", bad, nil), 400)

	var g store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("basgitaar"), &g), 201)
	if g.Band != wolven || g.BandName != "Wolven" || g.Rhythm == "" || g.Gigs != 6 || g.Trial == "" || len(g.Commitments) != 1 || g.Commitments[0] != "vast" {
		t.Fatalf("gezocht = %+v", g)
	}
	if g.ExpiresAt-g.CreatedAt != store.PostDays*86400 {
		t.Fatalf("expiry = %d days", (g.ExpiresAt-g.CreatedAt)/86400)
	}
	// Visibility recorded: a band post may travel later, a person post never.
	if !g.Federable || g.Visibility != "server" {
		t.Fatalf("band post visibility = %+v", g)
	}

	// A person post needs the Muzikantkaart; it is anonymous.
	want(t, kees.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &refused), 403)
	if refused["code"] != "card" {
		t.Fatalf("no card = %v", refused)
	}
	cardOn(t, kees, "Kees")
	var k store.Post
	want(t, kees.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &k), 201)
	if k.Band != 0 || !k.Person || k.Federable || len(k.Commitments) != 2 || k.Commitments[0] != "vast" {
		t.Fatalf("beschikbaar = %+v", k)
	}
	if _, err := st.DB.Exec(`UPDATE prikbord_posts SET federable = 1 WHERE id = ?`, k.ID); err == nil {
		t.Fatal("a person post must never be marked federable")
	}
	if _, err := st.DB.Exec(`UPDATE prikbord_posts SET visibility = 'peers' WHERE id = ?`, k.ID); err == nil {
		t.Fatal("a person post must never reach peers")
	}
	// A Beschikbaar is never a band post; a Gezocht never a person post.
	b2 := beschikbaar("drums")
	b2["as"] = "band"
	var k2 store.Post
	want(t, kees.do("POST", "/api/prikbord", b2, nil), 409) // one open Beschikbaar per person
	want(t, inge.do("POST", "/api/prikbord", map[string]any{"kind": "teleen", "as": "person", "title": "Basversterker"}, &refused), 403)
	if refused["code"] != "card" {
		t.Fatalf("te leen als mezelf without a card = %v", refused)
	}
	want(t, anna.do("POST", "/api/prikbord", map[string]any{"kind": "teleen", "title": "Basversterker"}, &k2), 201)
	if k2.Band != wolven {
		t.Fatalf("te leen as band = %+v", k2)
	}

	// The board: both see the other's post; the band its own as mine.
	b = board(t, kees, "")
	if !onBoard(b, g.ID) || !b.Can["react"].OK {
		t.Fatalf("kees board = %+v", b)
	}
	if len(board(t, anna, "?kind=gezocht").Posts) != 1 || !board(t, anna, "?kind=gezocht").Posts[0].Mine {
		t.Fatal("anna sees her band's post as hers")
	}
	// Filters: commitment, instrument, region, genre.
	if !onBoard(board(t, anna, "?commitment=invaller&instrument=basgitaar&region=utrecht&genre=FOLK"), k.ID) {
		t.Fatal("filters should match Kees's post")
	}
	if onBoard(board(t, anna, "?commitment=jammen"), k.ID) || onBoard(board(t, anna, "?instrument=drums"), k.ID) || onBoard(board(t, anna, "?region=leiden"), k.ID) {
		t.Fatal("filters should not match")
	}

	// An old "jonger dan 16" mark (before U12): the post stays listed and
	// the person may still react.
	if _, err := st.DB.Exec(`UPDATE members SET minor = 1 WHERE account_id IN (SELECT account_id FROM members WHERE id IN (?, ?))`, memberID(t, inge), memberID(t, kees)); err != nil {
		t.Fatal(err)
	}
	if !onBoard(board(t, anna, ""), k.ID) {
		t.Fatal("an old mark still hides a post")
	}
	want(t, anna.do("GET", "/api/prikbord/"+itoa(k.ID), nil, nil), 200)
	if code := kees.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Hoi"}, &refused); code == 403 {
		t.Fatalf("an old mark still refuses a reaction: %v", refused)
	}
}

// Reactions to a band post: one per person, at most 8 open (then "vol"),
// the band accepts (a space, an accepted contact request) or lets it lie
// (silent, the slot frees); someone the band blocked is dropped invisibly;
// a person post is never shown to the person's own bandmates.
func TestPrikbordReactions(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	aged(t, st, wolven)
	anna := joined(t, ts, st, wolven, "Anna")
	bas := joined(t, ts, st, wolven, "Bas")
	trusted(t, st, anna, bas)
	var g store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("drums"), &g), 201)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "zelf"}, nil), 404)

	var people []*client
	for i := range 9 {
		ws, _ := st.CreateWorkspace(ctx, "Band"+itoa(int64(i)))
		c := joined(t, ts, st, ws, "Drummer"+itoa(int64(i)))
		trusted(t, st, c)
		people = append(people, c)
	}
	listBand(t, people[0], slugOfMember(t, st, people[0]))
	// Bas blocks Drummer0 (whose band is listed): the reaction is dropped, answered as sent.
	want(t, bas.do("POST", "/api/person-blocks", map[string]any{"member": memberID(t, people[0])}, nil), 201)
	var sent map[string]any
	want(t, people[0].do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Hoi, ik drum al tien jaar."}, &sent), 201)
	if sent["sent"] != true {
		t.Fatalf("dropped reaction = %v", sent)
	}
	want(t, people[0].do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Nog een keer"}, nil), 409)
	want(t, people[1].do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": strings.Repeat("x", 501)}, nil), 400)
	for _, c := range people[1:8] {
		want(t, c.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Ik heb zin!"}, nil), 201)
	}
	var page struct {
		Post      store.Post
		Reactions []store.PostReaction
	}
	want(t, anna.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &page), 200)
	if len(page.Reactions) != 7 || page.Post.Open != 7 || page.Post.Full {
		t.Fatalf("7 delivered, the blocked one invisible: open=%d reactions=%d", page.Post.Open, len(page.Reactions))
	}
	if !strings.HasPrefix(page.Reactions[0].Who, "Drummer1 · Band1") {
		t.Fatalf("who = %q", page.Reactions[0].Who)
	}
	if ns := prikNotices(t, anna); len(ns) != 7 || ns[0].What != "reaction" || ns[0].Post != g.ID {
		t.Fatalf("anna's notices = %+v", ns)
	}
	// The 8th open reaction fills it: "vol" for everyone else.
	want(t, people[8].do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Ik ook"}, nil), 201)
	var other struct{ Post store.Post }
	ws9, _ := st.CreateWorkspace(ctx, "Laat")
	late := joined(t, ts, st, ws9, "Laat")
	trusted(t, st, late)
	want(t, late.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &other), 200)
	if !other.Post.Full {
		t.Fatal("8 open reactions: the post is full")
	}
	var full map[string]any
	want(t, late.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Hoi"}, &full), 409)
	if full["full"] != true {
		t.Fatalf("full = %v", full)
	}
	// An invaller of the band sees the reactions but does not decide.
	want(t, anna.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &page), 200)
	first, second := page.Reactions[0], page.Reactions[1]
	setTierDB(t, st, bas, store.TierInvaller)
	want(t, bas.do("POST", "/api/prikbord/"+itoa(g.ID)+"/reactions/"+itoa(first.ID), map[string]string{"action": "ignore"}, nil), 403)
	// Letting one lie frees a slot; the reactor cannot tell.
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/reactions/"+itoa(first.ID), map[string]string{"action": "ignore"}, nil), 200)
	other.Post = store.Post{} // omitempty: decode afresh
	want(t, late.do("GET", "/api/prikbord/"+itoa(g.ID), nil, &other), 200)
	if other.Post.Full {
		t.Fatal("a freed slot: not full any more")
	}
	var mine struct{ Post store.Post }
	want(t, people[1].do("GET", "/api/prikbord/"+itoa(g.ID), nil, &mine), 200)
	if !mine.Post.Reacted || mine.Post.Space != 0 {
		t.Fatalf("ignored reads as sent: %+v", mine.Post)
	}
	// Accepting opens a space with the reaction as its first message.
	var acc struct{ Space int64 }
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/reactions/"+itoa(second.ID), map[string]string{"action": "accept", "mode": "bands"}, &acc), 200)
	if acc.Space == 0 {
		t.Fatal("accept opened no space")
	}
	var convs []store.Conv
	want(t, people[2].do("GET", "/api/convs?space="+itoa(acc.Space), nil, &convs), 200)
	var msgs struct{ Messages []store.Message }
	want(t, people[2].do("GET", "/api/convs/"+itoa(convs[0].ID)+"/messages", nil, &msgs), 200)
	if len(msgs.Messages) != 1 || msgs.Messages[0].Body != "Ik heb zin!" || msgs.Messages[0].AuthorName != "Drummer2" {
		t.Fatalf("first message = %+v", msgs.Messages)
	}
	if out := privacyOf(t, people[2]).Outgoing; len(out) != 1 || out[0].State != "accepted" || out[0].Space != acc.Space {
		t.Fatalf("an accepted contact request: %+v", out)
	}
	if ns := prikNotices(t, people[2]); len(ns) != 1 || ns[0].What != "accepted" || ns[0].Band != "Wolven" {
		t.Fatalf("reactor's notice = %+v", ns)
	}
	// Melden on a post hides it from the reporter.
	want(t, late.do("POST", "/api/reports", map[string]any{"kind": "prikbord", "id": g.ID, "category": "spam"}, nil), 201)
	if onBoard(board(t, late, ""), g.ID) {
		t.Fatal("a reported post is hidden from its reporter")
	}
	if !onBoard(board(t, people[3], ""), g.ID) {
		t.Fatal("…and only from the reporter")
	}
	// Melden on a reaction (the band).
	want(t, anna.do("POST", "/api/reports", map[string]any{"kind": "prikbord-reactie", "id": page.Reactions[2].ID, "category": "intimidatie"}, nil), 201)
	want(t, late.do("POST", "/api/reports", map[string]any{"kind": "prikbord-reactie", "id": page.Reactions[2].ID, "category": "spam"}, nil), 404)
}

// slugOfMember: the slug of the band a client is in.
func slugOfMember(t *testing.T, st *store.Store, c *client) string {
	t.Helper()
	var me struct{ Workspace store.Workspace }
	want(t, c.do("GET", "/api/me", nil, &me), 200)
	return slugOf(t, st, me.Workspace.ID)
}

// Interesse (Decision 3): a band reaches a person post; the person sees "een
// band" and nothing that names it; only their answer makes it mutual, opens a
// space and names both. Ignoring is silent; a 30-day pause per pair; blocks
// hide the post both ways; bandmates never see their member's post.
func TestPrikbordInterest(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	vlaam, _ := st.CreateWorkspace(ctx, "Vlaam")
	uilen, _ := st.CreateWorkspace(ctx, "Uilen")
	aged(t, st, wolven)
	anna := joined(t, ts, st, wolven, "Anna")
	kees := joined(t, ts, st, vlaam, "Kees")
	vera := joined(t, ts, st, vlaam, "Vera")
	uma := joined(t, ts, st, uilen, "Uma")
	trusted(t, st, anna, kees, vera, uma)
	cardOn(t, kees, "Kees de Bassist")
	want(t, anna.do("PUT", "/api/band/page", map[string]any{"region": "utrecht", "genres": []string{"folk", "americana"}}, nil), 200)
	var g, k store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("basgitaar"), &g), 201)
	want(t, kees.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &k), 201)

	// Nobody sees a name on a person post; Kees's own bandmate does not see it at all.
	_, body := raw(t, anna, "/api/prikbord")
	if strings.Contains(body, "Kees") || strings.Contains(body, "Vlaam") {
		t.Fatalf("a person post names nobody: %s", body)
	}
	if onBoard(board(t, vera, ""), k.ID) {
		t.Fatal("a band never sees its own member's Beschikbaar")
	}
	want(t, vera.do("GET", "/api/prikbord/"+itoa(k.ID), nil, nil), 404)
	want(t, vera.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest", map[string]any{}, nil), 404)

	// Anna's band shows interest, pointing at its own Gezocht.
	want(t, anna.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest", map[string]any{"about": 999999}, nil), 400)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest", map[string]any{"about": g.ID}, nil), 201)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest", map[string]any{}, nil), 409)
	var annaView struct{ Post store.Post }
	want(t, anna.do("GET", "/api/prikbord/"+itoa(k.ID), nil, &annaView), 200)
	if !annaView.Post.Interested || annaView.Post.Mutual {
		t.Fatalf("anna's view = %+v", annaView.Post)
	}
	// Kees sees "een band": region and genres, the post, never the name.
	ns := prikNotices(t, kees)
	if len(ns) != 1 || ns[0].What != "interest" || ns[0].Band != "" || ns[0].Post != k.ID {
		t.Fatalf("kees's notice = %+v", ns)
	}
	if a := alertOf(store.BandNotice{Notice: ns[0]}); a == nil || a.Kind != "requests" || strings.Contains(a.Body, "Wolven") {
		t.Fatalf("interest alert = %+v", a)
	}
	_, body = raw(t, kees, "/api/prikbord/"+itoa(k.ID))
	if strings.Contains(body, "Wolven") || strings.Contains(body, "Anna") {
		t.Fatalf("one-sided interest names nobody: %s", body)
	}
	_, nbody := raw(t, kees, "/api/notices")
	if strings.Contains(nbody, "Wolven") {
		t.Fatalf("the notice names nobody: %s", nbody)
	}
	var kv struct {
		Interests []store.Interest
		Hats      []map[string]any
	}
	want(t, kees.do("GET", "/api/prikbord/"+itoa(k.ID), nil, &kv), 200)
	if len(kv.Interests) != 1 || kv.Interests[0].State != "open" || kv.Interests[0].RegionName != "Utrecht e.o." || len(kv.Interests[0].Genres) != 2 ||
		kv.Interests[0].About == nil || kv.Interests[0].About.Rhythm == "" || kv.Interests[0].About.BandName != "" || len(kv.Hats) != 1 {
		t.Fatalf("kees's interests = %+v hats=%v", kv.Interests, kv.Hats)
	}
	// Nothing reaches the band until Kees answers: no space, no name.
	if n := prikNotices(t, anna); len(n) != 0 {
		t.Fatalf("the band hears nothing before the answer: %+v", n)
	}
	var count int
	st.DB.QueryRow(`SELECT count(*) FROM space_bands WHERE workspace_id = ?`, wolven).Scan(&count)
	if count != 0 {
		t.Fatal("no space before mutual")
	}
	// Mutual: a space between Vlaam and Wolven, names on both sides.
	var ans struct{ Space int64 }
	want(t, anna.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest/"+itoa(kv.Interests[0].ID), map[string]any{}, nil), 404)
	want(t, kees.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest/"+itoa(kv.Interests[0].ID), map[string]any{"member": 424242}, nil), 400)
	want(t, kees.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest/"+itoa(kv.Interests[0].ID), map[string]any{"mode": "bands"}, &ans), 200)
	if ans.Space == 0 {
		t.Fatal("mutual opened no space")
	}
	want(t, kees.do("POST", "/api/prikbord/"+itoa(k.ID)+"/interest/"+itoa(kv.Interests[0].ID), map[string]any{}, nil), 409)
	want(t, kees.do("GET", "/api/prikbord/"+itoa(k.ID), nil, &kv), 200)
	if kv.Interests[0].State != "mutual" || kv.Interests[0].Band != "Wolven" || kv.Interests[0].Who != "Anna · Wolven" || kv.Interests[0].Space != ans.Space {
		t.Fatalf("mutual for kees = %+v", kv.Interests[0])
	}
	want(t, anna.do("GET", "/api/prikbord/"+itoa(k.ID), nil, &annaView), 200)
	if !annaView.Post.Mutual || annaView.Post.Space != ans.Space {
		t.Fatalf("mutual for anna = %+v", annaView.Post)
	}
	if n := prikNotices(t, anna); len(n) != 1 || n[0].What != "mutual" || n[0].Band != "Kees de Bassist" {
		t.Fatalf("anna's mutual notice = %+v", n)
	}

	// The 30-day pause per pair: after an unanswered interest, the band
	// cannot tap again on that person's next post.
	want(t, kees.do("POST", "/api/prikbord/"+itoa(k.ID)+"/close", map[string]string{"outcome": "gevonden"}, nil), 204)
	cardOn(t, uma, "Uma")
	var u1 store.Post
	want(t, uma.do("POST", "/api/prikbord", beschikbaar("drums"), &u1), 201)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(u1.ID)+"/interest", map[string]any{}, nil), 201)
	want(t, uma.do("POST", "/api/prikbord/"+itoa(u1.ID)+"/close", map[string]string{"outcome": "niet-nodig"}, nil), 204)
	var u2 store.Post
	want(t, uma.do("POST", "/api/prikbord", beschikbaar("percussie"), &u2), 201)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(u2.ID)+"/interest", map[string]any{}, nil), 409)
	// Ignoring was silent: the band only knows it sent interest.
	if n := prikNotices(t, anna); len(n) != 1 {
		t.Fatalf("no notice about silence: %+v", n)
	}

	// Blocks hide posts both ways.
	listBand(t, anna, slugOf(t, st, wolven))
	want(t, uma.do("POST", "/api/person-blocks", map[string]any{"member": memberID(t, anna)}, nil), 201)
	if onBoard(board(t, anna, ""), u2.ID) {
		t.Fatal("the blocked one does not see the blocker's post")
	}
	if onBoard(board(t, uma, ""), g.ID) {
		t.Fatal("the blocker does not see the blocked one's band post")
	}
}

// Expiry: 30 days, then off the board (the owner still sees it), renewed
// with a tap, closed as Gevonden or Niet meer nodig; only the owner manages.
func TestPrikbordExpiry(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	vlaam, _ := st.CreateWorkspace(ctx, "Vlaam")
	aged(t, st, wolven)
	anna := joined(t, ts, st, wolven, "Anna")
	kees := joined(t, ts, st, vlaam, "Kees")
	trusted(t, st, anna, kees)
	var g store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("toetsen"), &g), 201)
	st.DB.Exec(`UPDATE prikbord_posts SET expires_at = strftime('%s','now') - 1 WHERE id = ?`, g.ID)
	if onBoard(board(t, kees, ""), g.ID) {
		t.Fatal("an expired post is off the board")
	}
	want(t, kees.do("GET", "/api/prikbord/"+itoa(g.ID), nil, nil), 404)
	want(t, kees.do("POST", "/api/prikbord/"+itoa(g.ID)+"/react", map[string]string{"text": "Hoi"}, nil), 404)
	var mine []store.Post
	want(t, anna.do("GET", "/api/prikbord/mine", nil, &mine), 200)
	if len(mine) != 1 || mine[0].ID != g.ID {
		t.Fatalf("the owner still sees it: %+v", mine)
	}
	want(t, kees.do("POST", "/api/prikbord/"+itoa(g.ID)+"/renew", nil, nil), 404)
	var renewed store.Post
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/renew", nil, &renewed), 200)
	if !onBoard(board(t, kees, ""), g.ID) || renewed.ExpiresAt < renewed.CreatedAt {
		t.Fatal("renewed: back on the board")
	}
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/close", map[string]string{"outcome": "weg"}, nil), 400)
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/close", map[string]string{"outcome": "gevonden"}, nil), 204)
	if onBoard(board(t, kees, ""), g.ID) {
		t.Fatal("a closed post is off the board")
	}
	want(t, anna.do("POST", "/api/prikbord/"+itoa(g.ID)+"/renew", nil, nil), 409)
	want(t, anna.do("GET", "/api/prikbord/mine", nil, &mine), 200)
	if mine[0].Outcome != "gevonden" || mine[0].ClosedAt == 0 {
		t.Fatalf("closed = %+v", mine[0])
	}
	// The band may now place another; the open-post limit counts open posts only.
	var g2 store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("toetsen"), &g2), 201)
	gz := gezocht("drums")
	want(t, anna.do("POST", "/api/prikbord", gz, nil), 201)
	want(t, anna.do("POST", "/api/prikbord", gz, nil), 201)
	want(t, anna.do("POST", "/api/prikbord", gz, nil), 409) // 3 open Gezocht per band
}

// Bewaarde zoekopdracht: at most 5, private, paused or deleted; matches only
// posts placed after it was saved (never existing posts, renewals, or
// people who did not post); a quiet notice (no push) and a digest line.
func TestPrikbordSavedSearch(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	vlaam, _ := st.CreateWorkspace(ctx, "Vlaam")
	aged(t, st, wolven)
	aged(t, st, koper)
	anna := joined(t, ts, st, wolven, "Anna")
	karel := joined(t, ts, st, koper, "Karel")
	kees := joined(t, ts, st, vlaam, "Kees")
	trusted(t, st, anna, karel, kees)
	cardOn(t, kees, "Kees")

	var before store.Post
	want(t, anna.do("POST", "/api/prikbord", gezocht("basgitaar"), &before), 201)
	want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{}, nil), 400)
	want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{"instrument": "kazoo"}, nil), 400)
	var x store.Search
	want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{"kind": "gezocht", "commitment": "vast", "instrument": "basgitaar", "region": "utrecht", "genre": "Folk"}, &x), 201)
	want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{"kind": "gezocht", "commitment": "vast", "instrument": "basgitaar", "region": "utrecht", "genre": "Folk"}, nil), 409)
	// The existing post is never matched.
	if n := prikNotices(t, kees); len(n) != 0 {
		t.Fatalf("existing posts never match: %+v", n)
	}
	// A renewal is not new.
	want(t, anna.do("POST", "/api/prikbord/"+itoa(before.ID)+"/renew", nil, nil), 200)
	if n := prikNotices(t, kees); len(n) != 0 {
		t.Fatalf("a renewal is not new: %+v", n)
	}
	// Someone who did not post is never matched (a card is not a post).
	cardOn(t, anna, "Anna")
	if n := prikNotices(t, kees); len(n) != 0 {
		t.Fatal("people who did not post are never matched")
	}
	// A new matching post: one quiet notice; no push.
	var g store.Post
	want(t, karel.do("POST", "/api/prikbord", gezocht("basgitaar"), &g), 201)
	ns := prikNotices(t, kees)
	if len(ns) != 1 || ns[0].What != "match" || ns[0].Post != g.ID || ns[0].Band != "Koperkapel" || !strings.Contains(ns[0].Day, "Gezocht: basgitaar") {
		t.Fatalf("match notice = %+v", ns)
	}
	if a := alertOf(store.BandNotice{Notice: ns[0]}); a != nil {
		t.Fatalf("a saved-search match never pushes: %+v", a)
	}
	// Not matching: other instrument, other commitment.
	other := gezocht("drums")
	want(t, karel.do("POST", "/api/prikbord", other, nil), 201)
	if n := prikNotices(t, kees); len(n) != 1 {
		t.Fatalf("no match for drums: %+v", n)
	}
	// Paused: nothing. Resumed: matches again.
	want(t, kees.do("PUT", "/api/prikbord-searches/"+itoa(x.ID), map[string]bool{"paused": true}, nil), 204)
	want(t, anna.do("POST", "/api/prikbord", gezocht("basgitaar"), nil), 201)
	if n := prikNotices(t, kees); len(n) != 1 {
		t.Fatalf("paused: no match: %+v", n)
	}
	var list struct{ Searches []store.Search }
	want(t, kees.do("GET", "/api/prikbord-searches", nil, &list), 200)
	if len(list.Searches) != 1 || !list.Searches[0].Paused || list.Searches[0].RegionName != "Utrecht e.o." {
		t.Fatalf("searches = %+v", list.Searches)
	}
	// Private: another person cannot touch it.
	want(t, anna.do("PUT", "/api/prikbord-searches/"+itoa(x.ID), map[string]bool{"paused": false}, nil), 404)
	want(t, anna.do("DELETE", "/api/prikbord-searches/"+itoa(x.ID), nil, nil), 404)
	// At most 5.
	for _, inst := range []string{"drums", "zang", "viool", "cello"} {
		want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{"instrument": inst}, nil), 201)
	}
	want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{"instrument": "piano"}, nil), 409)
	want(t, kees.do("DELETE", "/api/prikbord-searches/"+itoa(x.ID), nil, nil), 204)
	want(t, kees.do("POST", "/api/prikbord-searches", map[string]any{"instrument": "piano"}, nil), 201)
	// Matches never include a post of the searcher's own band, or one they
	// cannot see (a person post of a bandmate).
	var vera = joined(t, ts, st, vlaam, "Vera")
	trusted(t, st, vera)
	cardOn(t, vera, "Vera")
	want(t, vera.do("POST", "/api/prikbord", beschikbaar("viool"), nil), 201)
	for _, n := range prikNotices(t, kees) {
		if strings.Contains(n.Day, "viool") {
			t.Fatalf("a bandmate's post is never matched: %+v", n)
		}
	}

	// The weekly digest carries the matches as a line.
	st.DB.Exec(`DELETE FROM scene_digests`)
	acct := accountOf(t, kees)
	st.DB.Exec(`INSERT INTO scene_digests(account_id, last_at) VALUES (?, 1)`, acct)
	if ok, err := st.MaybeDigest(ctx, acct, time.Now()); err != nil || !ok {
		t.Fatalf("digest = %v %v", ok, err)
	}
	var what string
	st.DB.QueryRow(`SELECT what FROM scene_notices WHERE account_id = ? AND kind = 'digest'`, acct).Scan(&what)
	if what != "1" {
		t.Fatalf("digest matches = %q", what)
	}
}

func TestPrikbordDayOne(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Linde")
	other, _ := st.CreateWorkspace(ctx, "Populier")
	established := joined(t, ts, st, ws, "Mira")
	trusted(t, st, established)
	newcomer := joined(t, ts, st, ws, "Flo")
	musician := joined(t, ts, st, other, "Nina")
	var wanted, available store.Post
	want(t, newcomer.do("POST", "/api/prikbord", gezocht("basgitaar"), &wanted), 201)
	cardOn(t, musician, "Nina")
	bad := beschikbaar("basgitaar")
	bad["genres"] = []string{"example.com"}
	want(t, musician.do("POST", "/api/prikbord", bad, nil), 403)
	want(t, musician.do("POST", "/api/prikbord", beschikbaar("basgitaar"), &available), 201)
	want(t, musician.do("PUT", "/api/prikbord/"+itoa(available.ID), bad, nil), 403)
	want(t, musician.do("POST", "/api/prikbord-searches", map[string]string{"instrument": "basgitaar"}, nil), 201)
	path := "/api/prikbord/" + itoa(wanted.ID) + "/react"
	want(t, musician.do("POST", path, map[string]string{"text": "https://example.com"}, nil), 403)
	reply := map[string]string{"text": "Ik speel graag mee."}
	want(t, musician.do("POST", path, reply, nil), 201)
	want(t, musician.do("POST", path, reply, nil), 409)
	want(t, musician.do("DELETE", path, nil, nil), 204)
	want(t, musician.do("POST", path, reply, nil), 409)
	var page struct {
		Welcome struct {
			Card, Available bool
			Until           string
		}
	}
	want(t, musician.do("GET", "/api/scene/voorjou", nil, &page), 200)
	if !page.Welcome.Card || !page.Welcome.Available || page.Welcome.Until == "" {
		t.Fatalf("progress %+v", page)
	}
}

// Gezocht voor een avond (a support post) follows Gezocht's young-band rule
// (band leader's decision, 24 Dec 2026; DESIGN §10.9): a band that may
// already recruit posts it at once, any other young band waits until it is
// 14 days old, and the board's menu gets the same date as the refusal.
func TestPrikbordSupportFollowsGezocht(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	vlaam, _ := st.CreateWorkspace(ctx, "Vlaam")
	anna := joined(t, ts, st, wolven, "Anna")
	kees := joined(t, ts, st, vlaam, "Kees")
	support := map[string]any{"kind": "support", "region": "utrecht", "title": "Voorprogramma op 14 maart", "text": "Wie opent?"}

	// A new account in a new band: Gezocht and Gezocht voor een avond wait alike.
	b := board(t, kees, "")
	if b.Can["avond"].OK || b.Can["avond"].Code != b.Can["gezocht"].Code || b.Can["avond"].AvailableFrom != b.Can["gezocht"].AvailableFrom {
		t.Fatalf("avond %+v, gezocht %+v", b.Can["avond"], b.Can["gezocht"])
	}
	want(t, kees.do("POST", "/api/prikbord", support, nil), 403)

	// Anna is established, so her young band may recruit: both go at once,
	// while Ruimte te delen still waits for the band's 14 days.
	trusted(t, st, anna)
	b = board(t, anna, "")
	if !b.Can["gezocht"].OK || !b.Can["avond"].OK || b.Can["band"].Code != "young" {
		t.Fatalf("established can = %+v", b.Can)
	}
	want(t, anna.do("POST", "/api/prikbord", support, nil), 201)

	// Kees, still new himself, waits as for a Gezocht even once his band is old.
	aged(t, st, vlaam)
	if c := board(t, kees, "").Can; c["avond"].OK || c["avond"].Code != c["gezocht"].Code {
		t.Fatalf("aged band, new account can = %+v", c)
	}
	trusted(t, st, kees)
	want(t, kees.do("POST", "/api/prikbord", support, nil), 201)
}

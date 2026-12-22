package server

// The fixture world of the permission matrix (audit_matrix_test.go): two
// bands with history, one principal per role, three bands in a refusing
// state, and every public link kind. Names are fictional. Objects carry
// markers so a response can be checked for what it must not contain:
//
//   - auditLyric: words that occur only in song text (AGENTS rule 1);
//   - auditInternal: band-internal text of band A (notes, chat, a thread,
//     a sheet) that no one outside band A's players should receive;
//   - auditPrivate: the name of Anna's private recording, for Anna only.
//
// Fixture steps are soft: a failed step is logged and the matrix runs on
// with what exists, so one broken endpoint never hides the rest.

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Rare invented words: none occurs in titles, notes or UI text.
var auditLyric = []string{"zwaluwkristal", "maanvisdraad", "klokkentroost", "wolkenharp"}

const (
	auditInternal = "ZQAINTERN"
	auditPrivate  = "ZQPRIVE"
)

type auditPrincipal struct {
	Name    string // matrix column
	Role    string // what the plan calls it
	c       *client
	cookie  string
	tier    string // tier in band A ("" when not in band A)
	home    bool   // the account has a home (store.HasHome)
	bandA   bool   // a player of band A (lid or invaller): may see its song text
	ownerA  bool   // Anna, who owns the private objects
	inBandA bool   // any membership row in band A (also aanhang, wacht, oud-lid)
}

type auditWorld struct {
	ts      *httptest.Server
	h       http.Handler
	st      *store.Store
	ids     auditIDs
	people  []*auditPrincipal
	byName  map[string]*auditPrincipal
	states  []*auditPrincipal // lids of a read-only, expired and resting band
	public  []string          // public and token paths to scan signed out
	feeds   []string          // the members' own calendar feeds (secret links)
	slugA   string
	wsSlugA string
	privRec string
	notes   []string // fixture steps that failed
	stepsOK int
}

func (w *auditWorld) soft(t *testing.T, c *client, method, path string, body any, out any) bool {
	t.Helper()
	var raw json.RawMessage
	code := c.do(method, path, body, &raw)
	if code >= 300 {
		w.notes = append(w.notes, method+" "+path+": "+itoa(int64(code))+" "+strings.TrimSpace(string(raw)))
		return false
	}
	w.stepsOK++
	if out != nil && len(raw) > 0 {
		json.Unmarshal(raw, out)
	}
	return true
}

func (w *auditWorld) addPublic(p string) {
	if p == "" {
		return
	}
	if u, err := url.Parse(p); err == nil && u.Path != "" {
		p = u.Path
		if u.RawQuery != "" {
			p += "?" + u.RawQuery
		}
	}
	w.public = append(w.public, p)
}

func cookieOf(t *testing.T, c *client) string {
	t.Helper()
	u, _ := url.Parse(c.url)
	for _, k := range c.c.Jar.Cookies(u) {
		if k.Name == sessionCookie {
			return k.Value
		}
	}
	return ""
}

func auditSong(title, extra string) string {
	return "Title: " + title + "\nKey: G\nNotes: " + auditInternal + " notitie\n\n[Couplet]\nG              D\nOnder de " + auditLyric[0] + " van de avond\nEm             C\nZingt de " + auditLyric[1] + " door de straat\n\n[Refrein]\nC        G\n" + strings.Title(auditLyric[2]) + " en " + auditLyric[3] + extra + "\n"
}

func newAuditWorld(t *testing.T) *auditWorld {
	t.Helper()
	ctx := context.Background()
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 1<<28), WithMedia(t.TempDir(), 1<<26, 1<<28, ""), WithFFmpeg("none", "none"))
	w := &auditWorld{ts: ts, h: ts.Config.Handler, st: st, byName: map[string]*auditPrincipal{}, ids: auditIDs{}}
	mk := func(n string) int64 {
		id, err := st.CreateWorkspace(ctx, n)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	wsA, wsB := mk("De Wolven"), mk("Koperkapel")
	wsX, wsM := mk("Beheerband"), mk("Bemiddelband")
	wsR, wsP, wsS := mk("Slotband"), mk("Planband"), mk("Rustband")
	scratch := mk("Doorgangsband")

	add := func(p *auditPrincipal) *auditPrincipal {
		if p.c != nil {
			p.cookie = cookieOf(t, p.c)
		}
		w.people = append(w.people, p)
		w.byName[p.Name] = p
		return p
	}
	anna := joined(t, ts, st, wsA, "Anna")
	bas := joined(t, ts, st, wsA, "Bas")
	vera := joined(t, ts, st, wsA, "Vera")
	joris := joined(t, ts, st, wsA, "Joris")
	bo := joined(t, ts, st, wsA, "Bo")
	femke := joined(t, ts, st, wsA, "Femke")
	dummy := joined(t, ts, st, wsA, "Dirk") // the target of member-id routes, used by nobody
	kees := joined(t, ts, st, wsB, "Kees")
	noor := joined(t, ts, st, wsX, "Noor")
	marit := joined(t, ts, st, wsM, "Marit")
	nina := joined(t, ts, st, scratch, "Nina") // in no band, never let in
	hugo := joined(t, ts, st, scratch, "Hugo") // in no band, with a home
	cas := joined(t, ts, st, scratch, "Cas")   // a crew seat of band A
	rob := joined(t, ts, st, wsR, "Rob")
	pim := joined(t, ts, st, wsP, "Pim")
	sam := joined(t, ts, st, wsS, "Sam")

	// Established accounts, past the probation of new ones (as reach.mjs).
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	st.DB.Exec(`UPDATE workspaces SET created_at = created_at - 30*86400`)
	// The band's material, made by Anna (lid, founder).
	var song1, song2 struct{ ID, Rev int64 }
	w.soft(t, anna, "POST", "/api/songs", map[string]string{"body": auditSong("Avondtrein", "")}, &song1)
	w.soft(t, anna, "POST", "/api/songs", map[string]string{"body": auditSong("Havenlicht", " nog eens")}, &song2)
	var songB struct{ ID int64 }
	w.soft(t, kees, "POST", "/api/songs", map[string]string{"body": auditSong("Koperen ochtend", "")}, &songB)
	var sl struct{ ID int64 }
	w.soft(t, anna, "POST", "/api/setlists", map[string]any{"name": "Zomerset", "items": []map[string]any{{"song": song1.ID, "note": auditInternal + " cue"}, {"song": song2.ID}}}, &sl)
	var gig struct{ ID, Rev int64 }
	w.soft(t, anna, "POST", "/api/planner/events", map[string]any{"day": dayAhead(5), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "De Kade", "setlist": sl.ID, "note": auditInternal + " gage-notitie", "details": map[string]string{"soundcheck": "18:00", "phone": auditInternal + " telefoon"}}, &gig)
	var reh struct{ ID int64 }
	w.soft(t, anna, "POST", "/api/planner/events", map[string]any{"day": dayAhead(2), "part": "avond", "kind": "repetitie", "state": "bevestigd", "place": "Oefenhok"}, &reh)
	var thread struct {
		ID   int64
		Song int64
	}
	w.soft(t, anna, "POST", "/api/threads", map[string]any{"kind": "add", "title": "Vuurtoren", "artist": "De Golven", "text": auditInternal + " voorstel"}, &thread)
	var sheet struct{ ID int64 }
	w.soft(t, anna, "POST", "/api/sheets", map[string]any{"name": "Grepen voor de set", "chords": []any{grip("C")}}, &sheet)
	var convs []struct {
		ID    int64
		Title string
		Name  string
	}
	w.soft(t, anna, "GET", "/api/convs?kind=channel", nil, &convs)
	var conv, msg int64
	for _, c := range convs {
		if c.Title == "Algemeen" || c.Name == "Algemeen" {
			conv = c.ID
		}
	}
	if conv == 0 {
		w.notes = append(w.notes, "no Algemeen channel in band A")
	}
	if conv != 0 {
		var m struct{ ID int64 }
		w.soft(t, anna, "POST", "/api/convs/"+itoa(conv)+"/messages", map[string]string{"text": auditInternal + " wie neemt de versterker mee?"}, &m)
		msg = m.ID
	}
	recBand := uploadRec(t, anna, "Repetitie dinsdag", true)
	recPriv := uploadRec(t, anna, auditPrivate+" thuisopname", false)
	w.privRec = itoa(recPriv)

	// Tiers in band A.
	setTierDB(t, st, vera, store.TierInvaller)
	setTierDB(t, st, joris, store.TierAanhang)
	setTierDB(t, st, bo, store.TierWacht)
	setTierDB(t, st, femke, store.TierOudLid)
	// In no band: Nina never let in, Hugo and Cas keep a home.
	neverLetIn(t, st, nina) // first: it looks the member up through the session
	neverLetIn(t, st, bo)   // a real joiner waiting for approval was never let in
	for _, c := range []*client{nina, hugo, cas} {
		endMembership(t, st, c)
	}
	makeAdmin(t, st, noor)
	if err := st.SetMediator(ctx, store.CLI, accountOf(t, marit), true); err != nil {
		w.notes = append(w.notes, "mediator: "+err.Error())
	}
	var crewSeatID int64
	func() {
		defer func() {
			if r := recover(); r != nil {
				w.notes = append(w.notes, "crew seat: panic")
			}
		}()
		crewSeatID = activateSeat(t, anna, cas, "sound").ID
	}()

	// Public and token links of band A.
	var page struct {
		Page struct {
			Public struct{ Slug string }
		}
	}
	w.soft(t, anna, "PUT", "/api/band/page", map[string]any{"public": map[string]bool{"on": true, "bio": true, "takes": true, "gigs": true}}, nil)
	w.soft(t, anna, "GET", "/api/band/page", nil, &page)
	w.slugA = page.Page.Public.Slug
	if w.slugA == "" {
		w.slugA = slugOf(t, st, wsA)
	}
	w.soft(t, anna, "PUT", "/api/band/page/gigs/"+itoa(gig.ID), map[string]bool{"shared": true, "public": true}, nil)
	var post struct{ ID int64 }
	w.soft(t, anna, "POST", "/api/band/posts", map[string]any{"body": "Zaterdag spelen we aan de kade.", "audience": "public", "as_band": true}, &post)
	var link struct{ Token, Path string }
	if w.soft(t, anna, "POST", "/api/songs/"+itoa(song1.ID)+"/share", map[string]any{}, &link) {
		w.addPublic("/api/s/" + link.Token)
		w.addPublic(link.Path)
		w.ids["s/token"] = link.Token
	}
	var shLink struct{ Token string }
	if w.soft(t, anna, "POST", "/api/sheets/"+itoa(sheet.ID)+"/share", nil, &shLink) {
		w.addPublic("/api/s/" + shLink.Token)
	}
	var path struct{ Path, URL string }
	for _, scat := range []bool{true, false} {
		path.Path = ""
		if w.soft(t, anna, "POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{"times": "Dinsdag", "scat": scat, "consent": true}, &path) {
			w.addPublic(path.Path)
			if w.ids["lesbrief/token"] == "" {
				w.ids["lesbrief/token"] = strings.TrimPrefix(path.Path, "/lesbrief/")
			}
		}
	}
	w.soft(t, anna, "PUT", "/api/stageplot?event="+itoa(gig.ID), map[string]any{"rev": 0, "body": map[string]any{"items": []map[string]any{{"k": "drums", "x": 50, "y": 20}}, "inputs": []map[string]any{{"ch": 1, "src": "Kick", "who": "Bas", "mic": "Beta 52"}}}}, nil)
	path.Path = ""
	if w.soft(t, anna, "POST", "/api/planner/events/"+itoa(gig.ID)+"/briefs", map[string]bool{"plot": true}, &path) {
		w.addPublic(path.Path)
	}
	// Calendar feeds are the members' own secret links: band-internal
	// text in them is theirs; song text never is.
	path.Path = ""
	if w.soft(t, anna, "POST", "/api/planner/feed", nil, &path) {
		w.feeds = append(w.feeds, path.Path)
	}
	path.Path = ""
	if w.soft(t, anna, "POST", "/api/me/agenda/feed", nil, &path) {
		w.feeds = append(w.feeds, path.Path)
	}
	// A musician card, a personal release with a secret link (Anna).
	w.soft(t, anna, "PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Anna", "instruments": []string{"gitaar"}, "region": "utrecht"}, nil)
	var card struct {
		Card struct {
			ID   int64
			Slug string
		}
	}
	w.soft(t, anna, "GET", "/api/me/muzikantkaart", nil, &card)
	w.soft(t, anna, "PUT", "/api/me/muzikantkaart/public", map[string]any{"on": true}, nil)
	for _, p := range []string{"/uitagenda", "/uitagenda.ics", "/uitagenda.rss", "/p/" + w.slugA, "/p/" + w.slugA + "/agenda.ics", "/p/" + w.slugA + "/feed.rss", "/api/regions", "/api/about"} {
		w.addPublic(p)
	}
	var prik struct{ ID int64 }
	w.soft(t, anna, "POST", "/api/prikbord", map[string]any{"kind": "support", "as": "band", "region": "utrecht", "title": "Een avond delen", "text": "Wie opent?"}, &prik)

	// Refusing bands: read-only by the admin, an expired plan, resting.
	if err := st.SetBandStatus(ctx, store.CLI, wsR, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonAdmin}); err != nil {
		w.notes = append(w.notes, "readonly: "+err.Error())
	}
	if err := st.SetBandStatus(ctx, store.CLI, wsP, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonPlan}); err != nil {
		w.notes = append(w.notes, "plan: "+err.Error())
	}
	var rest struct {
		Changed bool
		State   struct{ Resting bool }
	}
	w.soft(t, sam, "POST", "/api/rust/vote", nil, &rest)
	if !rest.State.Resting {
		var raw json.RawMessage
		code := sam.do("GET", "/api/rust", nil, &raw)
		w.notes = append(w.notes, "resting: the vote did not put the band to rest ("+itoa(int64(code))+" "+string(raw)+"); set in the database")
		if _, err := st.DB.Exec(`INSERT OR IGNORE INTO band_rest(workspace_id, since) VALUES (?, ?)`, wsS, time.Now().UnixMilli()); err != nil {
			w.notes = append(w.notes, "band_rest: "+err.Error())
		}
		if _, err := st.DB.Exec(`UPDATE workspaces SET status = 'readonly', status_reason = 'rustend' WHERE id = ?`, wsS); err != nil {
			w.notes = append(w.notes, "rest status: "+err.Error())
		}
	}

	// Ids for the wildcards: band A's objects. Member-id routes point at Dirk.
	dirk := memberID(t, dummy)
	ids := w.ids
	set := func(v int64, keys ...string) {
		if v == 0 {
			return
		}
		for _, k := range keys {
			ids[k] = itoa(v)
		}
	}
	set(song1.ID, "songs/id", "items/song", "ink/song", "songroles/id", "played/id", "song")
	set(sl.ID, "setlists/id", "set/id")
	set(gig.ID, "events/id", "events/event", "event", "gigs/id", "agenda/id")
	set(reh.ID, "rehearsal/id")
	set(recBand, "recordings/id", "takes/id", "sessies/id")
	set(thread.ID, "threads/id")
	set(sheet.ID, "sheets/id")
	set(conv, "convs/id")
	set(msg, "messages/id", "messages/msg", "msg")
	set(dirk, "members/id", "members/member", "member", "samen/member", "person-blocks/member")
	set(post.ID, "posts/id")
	set(prik.ID, "prikbord/id")
	set(card.Card.ID, "muzikanten/id")
	set(crewSeatID, "seats/id")
	set(wsA, "bands/id", "ws", "directory/id")
	set(accountOf(t, dummy), "accounts/id")
	w.wsSlugA = slugOf(t, st, wsA)
	ids["slug"] = w.slugA
	ids["b/slug"] = w.wsSlugA
	ids["band"] = w.wsSlugA
	ids["p/slug"] = w.slugA
	if card.Card.Slug != "" {
		ids["muzikant/slug"] = card.Card.Slug
		w.addPublic("/muzikant/" + card.Card.Slug)
	}
	ids["file"] = "app.js"

	add(&auditPrincipal{Name: "anon", Role: "signed-out visitor"})
	add(&auditPrincipal{Name: "lid-owner", Role: "band leider (founder lid, owner)", c: anna, tier: store.TierLid, home: true, bandA: true, ownerA: true, inBandA: true})
	add(&auditPrincipal{Name: "lid", Role: "lid (not the owner)", c: bas, tier: store.TierLid, home: true, bandA: true, inBandA: true})
	add(&auditPrincipal{Name: "invaller", Role: "invaller", c: vera, tier: store.TierInvaller, home: true, bandA: true, inBandA: true})
	add(&auditPrincipal{Name: "aanhang", Role: "aanhang", c: joris, tier: store.TierAanhang, home: true, inBandA: true})
	add(&auditPrincipal{Name: "wacht", Role: "wacht (waiting)", c: bo, tier: store.TierWacht, inBandA: true})
	add(&auditPrincipal{Name: "oud-lid", Role: "oud-lid", c: femke, tier: store.TierOudLid, home: true, inBandA: true})
	add(&auditPrincipal{Name: "nobands", Role: "account in no band, never let in", c: nina})
	add(&auditPrincipal{Name: "home-only", Role: "musician without band (home only)", c: hugo, home: true})
	add(&auditPrincipal{Name: "crew", Role: "crew seat of band A, no band", c: cas, home: true})
	add(&auditPrincipal{Name: "mediator", Role: "mediator (own band)", c: marit, tier: "", home: true})
	add(&auditPrincipal{Name: "admin", Role: "server admin (other band)", c: noor, home: true})
	add(&auditPrincipal{Name: "cross-band", Role: "lid of band B against band A ids", c: kees, home: true})
	for _, p := range []struct {
		c    *client
		name string
	}{{rob, "readonly-lid"}, {pim, "plan-expired-lid"}, {sam, "resting-lid"}} {
		w.states = append(w.states, &auditPrincipal{Name: p.name, Role: p.name, c: p.c, cookie: cookieOf(t, p.c), tier: store.TierLid, home: true})
	}
	_ = songB
	return w
}

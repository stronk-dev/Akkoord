package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Repertoire answers (repertoire.go, store/repertoire.go, DESIGN §10.12):
// opt-in per band, the thresholds, originals, no titles in any answer, the
// probing limits (snapshots a day old, lists per day), under-16, the lid
// gate, export and deletion. The invaller world (invaller_test.go): Lars of
// De Wolven asks, Kees of Koperkapel is free and on the list.

// wolfCovers: De Wolven's covers; Koperkapel plays the first nine (spelt
// differently).
var wolfCovers = [][2]string{
	{"Hey Jude", "The Beatles"}, {"Don't Stop Me Now", "Queen"}, {"Zoutelande", "BLØF"}, {"Losing My Religion", "R.E.M."},
	{"Wonderwall", "Oasis"}, {"Hotel California", "Eagles"}, {"Viva la Vida", "Coldplay"}, {"Creep", "Radiohead"},
	{"Señorita", "Shawn Mendes"}, {"Africa", "Toto"}, {"Valerie", "Amy Winehouse"}, {"Jolene", "Dolly Parton"},
}
var koperCovers = [][2]string{
	{"hey jude", "Beatles"}, {"Dont stop me now!", "QUEEN"}, {"Zoutelande", "Blof"}, {"Losing my religion", "REM"},
	{"Wonderwall - Live", "Oasis"}, {"Hotel California (Live)", "The Eagles"}, {"Viva La Vida", "coldplay"}, {"Creep", "Radiohead"},
	{"Senorita", "Shawn Mendes"},
	// De Wolven's own songs, covered by Koperkapel: never match (originals).
	{"Nachtbus", "De Wolven"}, {"Wolvenlied", "De Wolven"},
}

func addSong(t *testing.T, c *client, title, artist string) int64 {
	t.Helper()
	body := "Title: " + title + "\n"
	if artist != "" {
		body += "Artist: " + artist + "\n"
	}
	var d store.SongDoc
	want(t, c.do("POST", "/api/songs", map[string]string{"body": body + "\n[Couplet]\nC\nla la"}, &d), 201)
	return d.ID
}

type repWorld struct {
	*invalWorld
	wolf  []int64 // De Wolven's 14 songs: 12 covers, then 2 originals
	ev    store.Event
	req   int64
	clock time.Time
}

func newRepWorld(t *testing.T) *repWorld {
	w := &repWorld{invalWorld: newInvalWorld(t), clock: time.Now()}
	w.st.Now = func() time.Time { return w.clock }
	for _, s := range wolfCovers {
		w.wolf = append(w.wolf, addSong(t, w.lars, s[0], s[1]))
	}
	w.wolf = append(w.wolf, addSong(t, w.lars, "Nachtbus", ""), addSong(t, w.lars, "Wolvenlied", "De Wolven"))
	for _, s := range koperCovers {
		addSong(t, w.kees, s[0], s[1])
	}
	items := []map[string]int64{}
	for _, id := range w.wolf {
		items = append(items, map[string]int64{"song": id})
	}
	var sl store.Setlist
	want(t, w.lars.do("POST", "/api/setlists", map[string]any{"name": "Winter", "items": items}, &sl), 201)
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(invalDay + 3), "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": sl.ID}, &w.ev), 201)
	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(w.ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
	w.req = res.Requests[0].ID
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(w.req), map[string]any{"answer": "kan"}, nil), 200)
	return w
}

// kees: Kees's answer as De Wolven sees it, and the raw JSON.
func (w *repWorld) keesAnswer() (store.InvalAnswer, string) {
	p, raw := w.page(w.lars, w.ev.ID)
	for _, q := range p.Requests {
		for _, a := range q.Answers {
			if a.Name == "Kees" {
				return a, raw
			}
		}
	}
	w.t.Fatalf("Kees not in the answers: %s", raw)
	return store.InvalAnswer{}, raw
}

func (w *repWorld) optIn(c *client, on bool) {
	w.t.Helper()
	want(w.t, c.do("PUT", "/api/band/repertoire", map[string]bool{"on": on}, nil), 200)
}

func (w *repWorld) larsM() store.Member {
	ms, _ := w.st.AccountMembers(context.Background(), w.accts["Lars"])
	return ms[0]
}

func TestRepertoireOptInAndNoTitles(t *testing.T) {
	w := newRepWorld(t)
	// Nobody opted in: nothing.
	if a, _ := w.keesAnswer(); a.Knows != nil {
		t.Fatalf("no band opted in: %+v", a.Knows)
	}
	// Only the asking band: Koperkapel's songs do not count yet.
	w.optIn(w.lars, true)
	if a, _ := w.keesAnswer(); a.Knows != nil {
		t.Fatalf("Koperkapel did not opt in: %+v", a.Knows)
	}
	// Both: nine of the fourteen (the originals never match).
	w.optIn(w.invalWorld.kees, true)
	a, raw := w.keesAnswer()
	if a.Knows == nil || a.Knows.Known != 9 || a.Knows.Of != 14 {
		t.Fatalf("knows = %+v, want 9 of 14: %s", a.Knows, raw)
	}
	if !strings.Contains(raw, `"knows":{"known":9,"of":14}`) {
		t.Fatalf("the answer carries only the fraction: %s", raw)
	}
	for _, s := range append(koperCovers, wolfCovers...) {
		if strings.Contains(strings.ToLower(raw), strings.ToLower(s[0])) {
			t.Fatalf("a title leaked (%q): %s", s[0], raw)
		}
	}
	if strings.Contains(raw, "Koperkapel") || strings.Contains(raw, "song") {
		t.Fatalf("a band or a song reference leaked: %s", raw)
	}
	// The prikbord: Kees reacts to De Wolven's Gezocht; "kent 9 van jullie 14".
	var post store.Post
	want(t, w.lars.do("POST", "/api/prikbord", gezocht("basgitaar"), &post), 201)
	want(t, w.invalWorld.kees.do("POST", "/api/prikbord/"+itoa(post.ID)+"/react", map[string]string{"text": "Ik speel bas"}, nil), 201)
	var page json.RawMessage
	want(t, w.lars.do("GET", "/api/prikbord/"+itoa(post.ID), nil, &page), 200)
	if !strings.Contains(string(page), `"knows":{"known":9,"of":14}`) || strings.Contains(string(page), "Hey Jude") || strings.Contains(strings.ToLower(string(page)), "wonderwall") {
		t.Fatalf("prikbord reactions: %s", page)
	}
	// The band setting tells the band its own list in numbers only.
	var info struct {
		Info store.RepertoireInfo `json:"info"`
	}
	want(t, w.lars.do("GET", "/api/band/repertoire", nil, &info), 200)
	if !info.Info.On || info.Info.Songs != 14 || info.Info.Originals != 2 {
		t.Fatalf("info = %+v", info.Info)
	}
	// Switching off: Koperkapel's songs no longer count; De Wolven off: no
	// answers at all, and its snapshot is gone.
	w.optIn(w.invalWorld.kees, false)
	if a, _ := w.keesAnswer(); a.Knows != nil {
		t.Fatalf("Koperkapel opted out: %+v", a.Knows)
	}
	w.optIn(w.lars, false)
	var n int
	w.st.DB.QueryRow(`SELECT count(*) FROM repertoire_band WHERE workspace_id = ?`, w.wsOf("De Wolven")).Scan(&n)
	if n != 0 {
		t.Fatalf("snapshot rows after opting out: %d", n)
	}
	// Only a lid switches it.
	w.st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Piet'`)
	want(t, w.piet.do("PUT", "/api/band/repertoire", map[string]bool{"on": true}, nil), 403)
	// No result is stored anywhere: the only tables are the lists themselves.
	for _, tbl := range []string{"repertoire_lists"} {
		var cols string
		w.st.DB.QueryRow(`SELECT group_concat(name) FROM pragma_table_info(?)`, tbl).Scan(&cols)
		if cols != "workspace_id,hash,at" {
			t.Fatalf("%s columns: %s", tbl, cols)
		}
	}
}

func TestRepertoireThresholds(t *testing.T) {
	w := newRepWorld(t)
	ctx := context.Background()
	w.optIn(w.lars, true)
	// Sanne's band Uilen plays two of the covers: below 3, nothing (not "0").
	uilen := w.wsOf("Uilen")
	slug := slugOf(t, w.st, uilen)
	for _, s := range wolfCovers[9:11] {
		var d store.SongDoc
		want(t, w.sanne.do("POST", "/api/b/"+slug+"/songs", map[string]string{"body": "Title: " + s[0] + "\nArtist: " + s[1] + "\n\n[A]\nC\nla"}, &d), 201)
	}
	want(t, w.sanne.do("PUT", "/api/b/"+slug+"/band/repertoire", map[string]bool{"on": true}, nil), 200)
	ask := w.st.RepertoireEvent(ctx, w.larsM(), w.ev.ID)
	if k := ask.Knows(ctx, w.accts["Sanne"]); k != nil {
		t.Fatalf("2 known: want nothing, got %+v", k)
	}
	// Her own list adds one: three is enough (her list was never compared
	// before, so its first snapshot is taken as it is).
	w.st.DB.Exec(`DELETE FROM tunebook_snap_at`)
	want(t, w.sanne.do("POST", "/api/me/repertoire", map[string]any{"songs": []map[string]string{{"title": "Jolene", "artist": "Dolly Parton"}}}, nil), 200)
	if k := w.st.RepertoireEvent(ctx, w.larsM(), w.ev.ID).Knows(ctx, w.accts["Sanne"]); k == nil || k.Known != 3 || k.Of != 14 {
		t.Fatalf("3 known: %+v", k)
	}
	// A list under 8 songs: nothing, however much is known.
	w.optIn(w.invalWorld.kees, true)
	items := []map[string]int64{}
	for _, id := range w.wolf[:7] {
		items = append(items, map[string]int64{"song": id})
	}
	var sl store.Setlist
	want(t, w.lars.do("POST", "/api/setlists", map[string]any{"name": "Kort", "items": items}, &sl), 201)
	var ev store.Event
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(invalDay + 5), "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": sl.ID}, &ev), 201)
	if a := w.st.RepertoireEvent(ctx, w.larsM(), ev.ID); a != nil {
		t.Fatal("a 7-song list must give no answers")
	}
	// No setlist: the band's active songs (14).
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(invalDay + 6), "part": "avond", "kind": "optreden", "state": "bevestigd"}, &ev), 201)
	if k := w.st.RepertoireEvent(ctx, w.larsM(), ev.ID).Knows(ctx, w.accts["Kees"]); k == nil || k.Known != 9 || k.Of != 14 {
		t.Fatalf("active songs: %+v", k)
	}
	// Under 16: never compared, and no list of their own.
	w.st.DB.Exec(`UPDATE members SET minor = 1 WHERE display_name = 'Kees'`)
	if _, raw := w.page(w.lars, w.ev.ID); strings.Contains(raw, "knows") {
		t.Fatalf("a minor was compared: %s", raw)
	}
	if k := w.st.RepertoireActive(ctx, w.larsM()).Knows(ctx, w.accts["Kees"]); k != nil {
		t.Fatal("a minor was compared (store)")
	}
	want(t, w.invalWorld.kees.do("POST", "/api/me/repertoire", map[string]any{"songs": []map[string]string{{"title": "Creep", "artist": "Radiohead"}}}, nil), 403)
	// A young band gets no answers.
	w.st.DB.Exec(`UPDATE members SET minor = 0`)
	w.st.DB.Exec(`UPDATE workspaces SET created_at = ? WHERE id = ?`, w.clock.Unix(), w.wsOf("De Wolven"))
	if a := w.st.RepertoireActive(ctx, w.larsM()); a != nil {
		t.Fatal("a band younger than 14 days got answers")
	}
}

func TestRepertoireProbingLimits(t *testing.T) {
	w := newRepWorld(t)
	ctx := context.Background()
	w.optIn(w.lars, true)
	w.optIn(w.invalWorld.kees, true)
	kees := w.accts["Kees"]
	know := func(ev int64) *store.Knows { return w.st.RepertoireEvent(ctx, w.larsM(), ev).Knows(ctx, kees) }
	if k := know(w.ev.ID); k == nil || k.Known != 9 {
		t.Fatalf("start: %+v", k)
	}
	// Changing a list counts only from the next day: Koperkapel learns the
	// tenth cover, De Wolven renames nothing, and Kees adds the eleventh to
	// his own list; today it is still nine.
	addSong(t, w.invalWorld.kees, "Africa", "Toto")
	want(t, w.invalWorld.kees.do("POST", "/api/me/repertoire", map[string]any{"songs": []map[string]string{{"title": "Valerie", "artist": "Amy Winehouse"}}}, nil), 200)
	var tb struct {
		Pending bool  `json:"pending"`
		From    int64 `json:"from"`
	}
	want(t, w.invalWorld.kees.do("GET", "/api/me/repertoire", nil, &tb), 200)
	if !tb.Pending || tb.From < w.clock.Unix() {
		t.Fatalf("own list: changes pending, %+v", tb)
	}
	if k := know(w.ev.ID); k == nil || k.Known != 9 {
		t.Fatalf("same day: %+v", k)
	}
	// Opting out and in again does not refresh it sooner.
	w.optIn(w.invalWorld.kees, false)
	w.optIn(w.invalWorld.kees, true)
	if k := know(w.ev.ID); k != nil && k.Known > 9 {
		t.Fatalf("re-opt-in refreshed the snapshot: %+v", k)
	}
	w.clock = w.clock.Add(25 * time.Hour)
	if k := know(w.ev.ID); k == nil || k.Known != 11 {
		t.Fatalf("next day: %+v", k)
	}
	// At most RepertoireListsPerDay different lists in 24 hours.
	w.clock = w.clock.Add(25 * time.Hour)
	var evs []int64
	for i := 0; i <= store.RepertoireListsPerDay; i++ {
		items := []map[string]int64{}
		for j, id := range w.wolf {
			if j != i {
				items = append(items, map[string]int64{"song": id})
			}
		}
		var sl store.Setlist
		want(t, w.lars.do("POST", "/api/setlists", map[string]any{"name": "Set " + itoa(int64(i)), "items": items}, &sl), 201)
		var ev store.Event
		want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(invalDay + 10 + i), "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": sl.ID}, &ev), 201)
		evs = append(evs, ev.ID)
	}
	for i, ev := range evs {
		k := know(ev)
		if i < store.RepertoireListsPerDay && k == nil {
			t.Fatalf("list %d: no answer", i)
		}
		if i == store.RepertoireListsPerDay && k != nil {
			t.Fatalf("list %d: past the limit, got %+v", i, k)
		}
	}
	if know(evs[0]) == nil {
		t.Fatal("a list already answered today keeps answering")
	}
	w.clock = w.clock.Add(25 * time.Hour)
	if know(evs[store.RepertoireListsPerDay]) == nil {
		t.Fatal("the next day the new list answers")
	}
}

func TestRepertoireOwnListExportAndDeletion(t *testing.T) {
	w := newRepWorld(t)
	var out map[string]int
	want(t, w.invalWorld.kees.do("POST", "/api/me/repertoire", map[string]any{"songs": []map[string]string{
		{"title": "Africa", "artist": "Toto"}, {"title": "africa", "artist": "TOTO"}, {"title": "Zonder artiest", "artist": ""}, {"title": "Jolene", "artist": "Dolly Parton"},
	}}, &out), 200)
	if out["added"] != 2 || out["dupes"] != 1 || out["bad"] != 1 {
		t.Fatalf("add = %v", out)
	}
	var list struct{ Songs []store.Tune }
	want(t, w.invalWorld.kees.do("GET", "/api/me/repertoire", nil, &list), 200)
	if len(list.Songs) != 2 {
		t.Fatalf("list = %+v", list)
	}
	// Private: nobody else reads it.
	var other struct{ Songs []store.Tune }
	want(t, w.lars.do("GET", "/api/me/repertoire", nil, &other), 200)
	if len(other.Songs) != 0 {
		t.Fatal("someone else's list")
	}
	want(t, w.lars.do("DELETE", "/api/me/repertoire/"+itoa(list.Songs[0].ID), nil, nil), 404)
	want(t, w.invalWorld.kees.do("DELETE", "/api/me/repertoire/"+itoa(list.Songs[0].ID), nil, nil), 204)
	_, body, _ := w.invalWorld.kees.raw("GET", "/api/account/export", nil, nil)
	f := string(unzip(t, body)["nummers-die-ik-ken.json"])
	if !strings.Contains(f, "Africa") || strings.Contains(f, "Jolene") {
		t.Fatalf("export: %s", f)
	}
	w.optIn(w.lars, true)
	w.st.RepertoireActive(context.Background(), w.larsM()).Knows(context.Background(), w.accts["Kees"]) // takes his snapshot
	want(t, w.invalWorld.kees.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	for _, q := range []string{`SELECT count(*) FROM tunebook WHERE account_id = ?`, `SELECT count(*) FROM tunebook_snap WHERE account_id = ?`, `SELECT count(*) FROM tunebook_snap_at WHERE account_id = ?`} {
		var n int
		w.st.DB.QueryRow(q, w.accts["Kees"]).Scan(&n)
		if n != 0 {
			t.Fatalf("%s = %d after deleting Kees", q, n)
		}
	}
}

// An accepted player's count belongs only to that viewer. The pre-existing
// pool contains titles, but the comparison object must contain neither
// songs nor artists nor hints about other people's repertoires.
func TestJamRepertoire(t *testing.T) {
	w := newRepWorld(t)
	path := "/api/scene/events/" + itoa(w.ev.ID)
	want(t, w.lars.do("PUT", path, map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "instruments": map[string]int{"bas": 0, "gitaar": 0}}, nil), 200)
	join := func(c *client, inst string) {
		t.Helper()
		var reply store.RSVP
		want(t, c.do("PUT", path+"/rsvp", map[string]any{"category": "meespelen", "instrument": inst, "rules": true}, &reply), 200)
		if reply.Status != "going" {
			t.Fatalf("RSVP: %+v", reply)
		}
	}
	join(w.kees, "bas")
	join(w.sanne, "gitaar")
	add := func(c *client, song int64) int64 {
		t.Helper()
		var p store.PoolItem
		want(t, c.do("POST", path+"/pool", map[string]any{"song": song}, &p), 201)
		return p.ID
	}
	expect := func(c *client, expected string) {
		t.Helper()
		var raw map[string]json.RawMessage
		want(t, c.do("GET", path, nil, &raw), 200)
		if got := string(raw["pool_knows"]); got != expected {
			t.Fatalf("want %q got %q", expected, got)
		}
	}
	for _, song := range w.wolf[:7] {
		add(w.lars, song)
	}
	w.optIn(w.kees, true)
	expect(w.kees, "") // no host opt-in and too short
	add(w.lars, w.wolf[9])
	expect(w.kees, "") // host opt-in required
	w.optIn(w.lars, true)
	expect(w.kees, `{"known":7,"of":8}`)
	expect(w.kees, `{"known":7,"of":8}`)
	expect(w.eva, "")                    // outside the pool
	expect(w.lars, `{"known":8,"of":8}`) // the host sees their own list
	if _, err := w.st.DB.Exec(`UPDATE members SET minor=1 WHERE display_name='Kees'`); err != nil {
		t.Fatal(err)
	}
	expect(w.kees, "")
	if _, err := w.st.DB.Exec(`UPDATE members SET minor=0 WHERE display_name='Kees'`); err != nil {
		t.Fatal(err)
	}

	// Kees suggests a song from his own opted-in band. Pending until approved.
	var song int64
	if err := w.st.DB.QueryRow(`SELECT id FROM songs WHERE workspace_id=? ORDER BY id LIMIT 1 OFFSET 7`, w.wsOf("Koperkapel")).Scan(&song); err != nil {
		t.Fatal(err)
	}
	id := add(w.kees, song)
	expect(w.kees, `{"known":7,"of":8}`)
	want(t, w.lars.do("PUT", path+"/pool/"+itoa(id), map[string]bool{"added": true}, nil), 204)
	expect(w.kees, "") // changed pool, first hour
	// A different viewer with only a tunebook gets an independent result.
	var tunes []store.TuneIn
	for _, i := range []int{0, 3, 7} {
		tunes = append(tunes, store.TuneIn{Title: wolfCovers[i][0], Artist: wolfCovers[i][1]})
	}
	if _, _, _, err := w.st.AddTunes(context.Background(), w.accts["Sanne"], tunes); err != nil {
		t.Fatal(err)
	}
	expect(w.sanne, `{"known":3,"of":9}`)
	// A fresh store sees the same limit right up to the exact hour.
	var at int64
	if err := w.st.DB.QueryRow(`SELECT at FROM jam_comparisons WHERE account_id=?`, w.accts["Kees"]).Scan(&at); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	e := store.SceneEvent{ID: w.ev.ID, Kind: "jam", Band: w.wsOf("De Wolven")}
	player := store.Member{Tier: store.TierLid, Account: w.accts["Kees"]}
	pool, err := w.st.Pool(ctx, e, player.Account)
	if err != nil {
		t.Fatal(err)
	}
	w.clock = time.Unix(at+3599, 0)
	if got := w.st.JamKnows(ctx, e, player, pool); got != nil {
		t.Fatalf("reopened too early: %+v", got)
	}
	w.clock = w.clock.Add(time.Second)
	if got := w.st.JamKnows(ctx, e, player, pool); got == nil || got.Known != 8 || got.Of != 9 {
		t.Fatalf("one hour later: %+v", got)
	}
	expect(w.kees, `{"known":8,"of":9}`)
	w.optIn(w.kees, false)
	expect(w.kees, "")
	expect(w.sanne, "") // two matches once the guest band opts out
	w.optIn(w.lars, false)
	expect(w.lars, "")

	_, body, _ := w.kees.raw("GET", "/api/account/export", nil, nil)
	var limits []map[string]int64
	raw := unzip(t, body)["jamvergelijkingen.json"]
	if err := json.Unmarshal(raw, &limits); err != nil || len(limits) != 1 || len(limits[0]) != 2 || limits[0]["event_id"] != w.ev.ID || limits[0]["at"] != w.clock.Unix() {
		t.Fatalf("private export of the limit: %s (%v)", raw, err)
	}
	want(t, w.kees.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	var n int
	if err := w.st.DB.QueryRow(`SELECT count(*) FROM jam_comparisons WHERE account_id=?`, w.accts["Kees"]).Scan(&n); err != nil || n != 0 {
		t.Fatalf("limits left after deletion: %d (%v)", n, err)
	}
}

func TestJamRepertoireMinPool(t *testing.T) {
	w := newRepWorld(t)
	w.optIn(w.lars, true)
	ctx := context.Background()
	viewer := w.larsM()
	e := store.SceneEvent{ID: w.ev.ID, Kind: "jam", Band: viewer.Workspace.ID}
	for _, song := range w.wolf[:7] {
		if _, err := w.st.AddPool(ctx, e, e.Band, song, "", viewer, true); err != nil {
			t.Fatal(err)
		}
	}
	pool, err := w.st.Pool(ctx, e, viewer.Account)
	if err != nil {
		t.Fatal(err)
	}
	if got := w.st.JamKnows(ctx, e, viewer, pool); got != nil {
		t.Fatal("too few songs", got)
	}
	if _, err := w.st.AddPool(ctx, e, 0, 0, "Only a title", viewer, true); err != nil {
		t.Fatal(err)
	}
	pool, err = w.st.Pool(ctx, e, viewer.Account)
	if err != nil {
		t.Fatal(err)
	}
	pool[0].Original = true
	if got := w.st.JamKnows(ctx, e, viewer, pool); got == nil || got.Known != 6 || got.Of != 8 {
		t.Fatalf("originals and bare titles: %+v", got)
	}
}

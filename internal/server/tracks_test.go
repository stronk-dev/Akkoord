package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// trackDoc is a recording as the tracks API answers it.
type trackDoc struct {
	ID         int64
	Name       string
	Kind       string
	Song       int64
	SongTitle  string `json:"song_title"`
	StemGroup  string `json:"stem_group"`
	StemLabel  string `json:"stem_label"`
	OwnWork    bool   `json:"own_work"`
	Part       string
	Event      int64
	Visibility string
	Rev        int64
	Chapters   []recChapter
}

// upTrack uploads a small file with meta and completes it; returns the recording.
func upTrack(t *testing.T, c *client, meta map[string]any) trackDoc {
	t.Helper()
	data := fakeMP3(2000)
	meta["size"] = len(data)
	if meta["day"] == nil {
		meta["day"] = "2026-12-16"
	}
	var rec trackDoc
	if code := c.do("POST", "/api/recordings", meta, &rec); code != 201 {
		t.Fatalf("create %v = %d", meta, code)
	}
	if code, _ := chunk(c, rec.ID, 0, data); code != 200 {
		t.Fatalf("chunk = %d", code)
	}
	if code := c.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec); code != 200 {
		t.Fatalf("complete = %d", code)
	}
	return rec
}

type tracksRes map[string][]trackDoc

func TestTrackKindsSongAndStems(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	x := joined(t, ts, st, ws2, "Xander")
	song, _ := mkSong(t, a, "Title: Zomerlied\n\n[Couplet]\nC G\nla la\n")
	other, _ := mkSong(t, x, "Title: Ander lied\n\n[Couplet]\nC\nla\n")
	ev := mkEvent(t, a, "2026-12-16", "avond", "repetitie")

	// Refusals: an unknown kind, another band's song, a bad stem group.
	for _, bad := range []map[string]any{
		{"kind": "podcast", "song": song},
		{"kind": "home", "song": other},
		{"kind": "stem", "song": song, "stem_group": "BAD!"},
	} {
		bad["name"], bad["day"], bad["size"] = "x", "2026-12-16", 10
		if code := a.do("POST", "/api/recordings", bad, nil); code != 400 {
			t.Fatalf("create %v = %d, want 400", bad, code)
		}
	}

	// A home take (own work), an original (the tick is ignored: another artist's), two stems of one group, a session.
	home := upTrack(t, a, map[string]any{"name": "Thuis", "kind": "home", "song": song, "own_work": true, "part": "avond", "event": ev.ID})
	orig := upTrack(t, a, map[string]any{"name": "Origineel", "kind": "original", "song": song, "own_work": true})
	bass := upTrack(t, a, map[string]any{"name": "Bas", "kind": "stem", "song": song, "stem_group": "grp12345", "stem_label": "Bas"})
	drums := upTrack(t, a, map[string]any{"name": "Drums", "kind": "stem", "song": song, "stem_group": "grp12345", "stem_label": "Drums"})
	sess := upTrack(t, a, map[string]any{"name": "Repetitie", "part": "avond", "event": ev.ID})

	var got trackDoc
	a.do("GET", "/api/recordings/"+itoa(home.ID), nil, &got)
	if got.Kind != "home" || got.Song != song || got.SongTitle != "Zomerlied" || !got.OwnWork || got.Part != "" || got.Event != 0 || got.Visibility != "private" {
		t.Fatalf("home take = %+v", got)
	}
	a.do("GET", "/api/recordings/"+itoa(orig.ID), nil, &got)
	if got.Kind != "original" || got.OwnWork || got.Song != song {
		t.Fatalf("original = %+v", got)
	}
	a.do("GET", "/api/recordings/"+itoa(bass.ID), nil, &got)
	if got.Kind != "stem" || got.StemGroup != "grp12345" || got.StemLabel != "Bas" {
		t.Fatalf("stem = %+v", got)
	}
	got = trackDoc{}
	a.do("GET", "/api/recordings/"+itoa(sess.ID), nil, &got)
	if got.Kind != "session" || got.Song != 0 || got.StemGroup != "" {
		t.Fatalf("session = %+v", got)
	}
	var list []trackDoc
	a.do("GET", "/api/recordings", nil, &list)
	if len(list) != 5 || list[0].Kind == "" {
		t.Fatalf("list carries the kinds = %+v", list)
	}

	// The tracks endpoint: by kind, newest first; private until shared.
	var tr tracksRes
	if code := a.do("GET", "/api/songs/"+itoa(song)+"/tracks", nil, &tr); code != 200 {
		t.Fatalf("tracks = %d", code)
	}
	for _, k := range []string{"home", "original", "backing", "karaoke", "stem"} {
		if _, ok := tr[k]; !ok {
			t.Fatalf("tracks lacks kind %s: %+v", k, tr)
		}
	}
	if _, ok := tr["session"]; ok {
		t.Fatal("a session is no track")
	}
	if len(tr["home"]) != 1 || len(tr["original"]) != 1 || len(tr["stem"]) != 2 || tr["stem"][0].ID != drums.ID {
		t.Fatalf("tracks = %+v", tr)
	}
	b.do("GET", "/api/songs/"+itoa(song)+"/tracks", nil, &tr)
	if n := len(tr["home"]) + len(tr["original"]) + len(tr["stem"]); n != 0 {
		t.Fatalf("Bas sees private tracks: %+v", tr)
	}
	for _, p := range []string{"/api/recordings/" + itoa(home.ID), "/api/recordings/" + itoa(orig.ID) + "/audio"} {
		if code := b.do("GET", p, nil, nil); code != 404 {
			t.Fatalf("Bas reads %s of a private track = %d", p, code)
		}
	}
	if code := x.do("GET", "/api/songs/"+itoa(song)+"/tracks", nil, nil); code != 404 {
		t.Fatalf("another band reads the tracks = %d", code)
	}
	share(t, a, home.ID)
	share(t, a, orig.ID)
	b.do("GET", "/api/songs/"+itoa(song)+"/tracks", nil, &tr)
	if len(tr["home"]) != 1 || len(tr["original"]) != 1 || len(tr["stem"]) != 0 {
		t.Fatalf("Bas after sharing = %+v", tr)
	}

	// The library: Losse opnames after the nights; Soort filters; a member sees only the loose recordings shared with them.
	var lib store.LibPage
	a.do("GET", "/api/recordings/library?kind=alles", nil, &lib)
	if len(lib.Rows) != 5 || lib.Rows[len(lib.Rows)-1].Group != store.LooseKey || lib.Rows[0].Group[0] != 'n' || lib.Groups[store.LooseKey].Title != "Losse opnames" || lib.Groups[store.LooseKey].Count != 4 {
		t.Fatalf("library = %+v %+v", lib.Rows, lib.Groups)
	}
	a.do("GET", "/api/recordings/library?rkind=stem&group=flat", nil, &lib)
	if len(lib.Rows) != 2 || lib.Rows[0].Kind != "stem" || lib.Rows[0].StemGroup != "grp12345" {
		t.Fatalf("rkind=stem = %+v", lib.Rows)
	}
	a.do("GET", "/api/recordings/library?rkind=track&group=flat", nil, &lib)
	if len(lib.Rows) != 1 || lib.Rows[0].ID != orig.ID {
		t.Fatalf("rkind=track = %+v", lib.Rows)
	}
	a.do("GET", "/api/recordings/library?song="+itoa(song)+"&group=flat&rkind=loose", nil, &lib)
	if len(lib.Rows) != 4 {
		t.Fatalf("by song = %+v", lib.Rows)
	}
	b.do("GET", "/api/recordings/library", nil, &lib)
	if len(lib.Rows) != 2 {
		t.Fatalf("Bas's library = %+v", lib.Rows)
	}

	// A home take's chapters stay on its song; a track's never link one.
	put := map[string]any{"name": "Thuis", "day": "2026-12-16", "state": "draft", "duration": 30.0, "rev": 0,
		"chapters": []any{map[string]any{"start": 0, "end": 20, "title": "", "song": 0}}}
	a.do("GET", "/api/recordings/"+itoa(home.ID), nil, &got)
	put["rev"] = got.Rev
	if code := a.do("PUT", "/api/recordings/"+itoa(home.ID), put, &got); code != 200 || len(got.Chapters) != 1 || got.Chapters[0].Song != song {
		t.Fatalf("home edit = %d %+v", code, got.Chapters)
	}
	got = trackDoc{}
	a.do("GET", "/api/recordings/"+itoa(bass.ID), nil, &got)
	put["rev"], put["name"] = got.Rev, "Bas"
	put["chapters"] = []any{map[string]any{"start": 0, "end": 20, "title": "", "song": song}}
	if code := a.do("PUT", "/api/recordings/"+itoa(bass.ID), put, &got); code != 200 || got.Chapters[0].Song != 0 {
		t.Fatalf("stem edit = %d %+v", code, got.Chapters)
	}

	// Change what it is: uploader (and helpers) only, never a take, never a session with takes.
	if code := b.do("PUT", "/api/recordings/"+itoa(home.ID)+"/track", map[string]any{"kind": "backing", "song": song}, nil); code != 403 {
		t.Fatalf("Bas changes Anna's track = %d", code)
	}
	if code := a.do("PUT", "/api/recordings/"+itoa(home.ID)+"/track", map[string]any{"kind": "karaoke", "song": song, "name": "Meezinger"}, &got); code != 200 ||
		got.Kind != "karaoke" || got.Name != "Meezinger" || got.Chapters[0].Song != 0 {
		t.Fatalf("change kind = %d %+v", code, got)
	}
	if code := a.do("PUT", "/api/recordings/"+itoa(home.ID)+"/track", map[string]any{"kind": "home", "song": song}, &got); code != 200 || got.Chapters[0].Song != song {
		t.Fatalf("back to home relinks the chapters = %d %+v", code, got.Chapters)
	}
	if code := a.do("PUT", "/api/recordings/"+itoa(sess.ID)+"/track", map[string]any{"kind": "home", "song": song}, &got); code != 200 || got.Kind != "home" || got.Part != "" || got.Event != 0 {
		t.Fatalf("a session becomes a loose recording = %d %+v", code, got)
	}
	if _, err := st.DB.ExecContext(ctx, `UPDATE recordings SET source_rev = 1 WHERE id = ?`, drums.ID); err != nil {
		t.Fatal(err)
	}
	if code := a.do("PUT", "/api/recordings/"+itoa(drums.ID)+"/track", map[string]any{"kind": "home"}, nil); code != 400 {
		t.Fatalf("changing a take's kind = %d, want 400", code)
	}

	// The played log of the night never counts a loose recording: the shared home take
	// (a chapter of the song, that day, no part, the day's only event) is no night's.
	st.DB.ExecContext(ctx, `UPDATE events SET state = 'bevestigd' WHERE id = ?`, ev.ID)
	if p := eventPlayed(t, a, ev.ID); p != nil {
		t.Fatalf("a home take fed the night's played log: %v", names(p))
	}
}

func TestTrackRightsStayInTheBand(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws1, "Anna")
	x := joined(t, ts, st, ws2, "Xander")
	song, _ := mkSong(t, a, "Title: Cover\nArtist: Iemand anders\n\n[Couplet]\nC\nla\n")
	sp := space(t, a, x)
	var chans []store.Conv
	a.do("GET", "/api/convs?space="+itoa(sp.ID), nil, &chans)
	sc := chans[0].ID

	mk := func(kind string, own bool, extra map[string]any) trackDoc {
		meta := map[string]any{"name": kind, "kind": kind, "song": song, "own_work": own}
		for k, v := range extra {
			meta[k] = v
		}
		r := upTrack(t, a, meta)
		share(t, a, r.ID) // inside the band: always allowed
		return r
	}
	orig := mk("original", true, nil)
	backing := mk("backing", true, nil)
	karaoke := mk("karaoke", false, nil)
	stem := mk("stem", false, map[string]any{"stem_group": "abcdefgh", "stem_label": "Zang"})
	ownStem := mk("stem", true, map[string]any{"stem_group": "abcdefgh", "stem_label": "Gitaar"})
	home := mk("home", true, nil)

	// Other artists' tracks and stems without the tick never cross into a space.
	for _, r := range []trackDoc{orig, backing, karaoke, stem} {
		if code, _ := post(t, a, sc, map[string]any{"card": map[string]any{"kind": "recording", "id": r.ID}}); code != 400 {
			t.Fatalf("space share of %s (own %v) = %d, want 400", r.Kind, r.OwnWork, code)
		}
	}
	// Own work does: a home take and a stem with the eigen-werk tick.
	_, hm := post(t, a, sc, map[string]any{"card": map[string]any{"kind": "recording", "id": home.ID}})
	_, sm := post(t, a, sc, map[string]any{"card": map[string]any{"kind": "recording", "id": ownStem.ID}})
	if hm.Card["item"] == nil || sm.Card["item"] == nil {
		t.Fatalf("own work into a space: %+v %+v", hm.Card, sm.Card)
	}
	audio := "/api/spaces/" + itoa(sp.ID) + "/items/" + itoa(int64(hm.Card["item"].(float64))) + "/audio"
	if code, _, _ := x.raw("GET", audio, nil, nil); code != 200 {
		t.Fatalf("the other band plays the home take = %d", code)
	}
	// Taking the tick away (or making it another artist's track) stops it at once.
	if code := a.do("PUT", "/api/recordings/"+itoa(home.ID)+"/track", map[string]any{"kind": "backing", "song": song}, nil); code != 200 {
		t.Fatalf("change kind = %d", code)
	}
	if code, _, _ := x.raw("GET", audio, nil, nil); code != 404 {
		t.Fatalf("a backing track still streams in the space = %d", code)
	}
	// A track is never the song's reference; nor does a song's copy to another band take tracks.
	if code := a.do("PUT", "/api/recordings/refs", map[string]any{"song": song, "recording": orig.ID}, nil); code == 200 || code == 204 {
		t.Fatalf("an original as the reference = %d", code)
	}

	// The hook itself.
	rec := func(kind string, own bool) store.Recording { return store.Recording{Kind: kind, OwnWork: own} }
	for _, c := range []struct {
		r      store.Recording
		target shareTarget
		want   bool
	}{
		{rec("original", true), shareBand, true},
		{rec("original", true), shareSpace, false},
		{rec("backing", true), shareProfile, false},
		{rec("karaoke", false), shareBandCopy, false},
		{rec("backing", false), shareJam, true}, // the jam exception (the caller checks night and players)
		{rec("karaoke", false), shareJam, true},
		{rec("original", true), shareJam, false},
		{rec("stem", false), shareSpace, false},
		{rec("stem", true), shareSpace, true},
		{rec("home", false), shareProfile, false},
		{rec("home", true), shareProfile, true},
		{rec("session", false), shareSpace, true}, // a session's own rules (shareableRec) decide
	} {
		if got := mayShareTrack(c.r, c.target); got != c.want {
			t.Errorf("mayShareTrack(%s own=%v, %d) = %v, want %v", c.r.Kind, c.r.OwnWork, c.target, got, c.want)
		}
	}
}

// TestJamBackingTracks: the one exception to "other artists' tracks stay in
// the band" (docs/TRACKS.md): a jam host shares a backing or karaoke track
// with the jam's players, from the pool, for the jam's day plus 24 hours.
func TestJamBackingTracks(t *testing.T) {
	// The rule itself: players only, and only in the window.
	day := "2026-12-16"
	at := func(s string) time.Time { tm, _ := time.ParseInLocation("2006-01-02 15:04", s, time.Local); return tm }
	bk := store.Recording{Kind: "backing", Visibility: "band"}
	for _, c := range []struct {
		r            store.Recording
		host, player bool
		now          string
		want         bool
	}{
		{bk, false, true, "2026-12-16 21:00", true},
		{bk, false, true, "2026-12-17 23:00", true},   // the day after: still
		{bk, false, true, "2026-12-18 00:00", false},  // expired
		{bk, false, true, "2026-12-15 21:00", false},  // not yet
		{bk, false, false, "2026-12-16 21:00", false}, // not a player
		{bk, true, false, "2026-12-20 12:00", true},   // the host band itself
		{store.Recording{Kind: "original", Visibility: "band"}, false, true, "2026-12-16 21:00", false},
		{store.Recording{Kind: "backing", Visibility: "private"}, false, true, "2026-12-16 21:00", false},
	} {
		if got := mayHearJamTrack(c.r, c.host, c.player, day, at(c.now)); got != c.want {
			t.Errorf("mayHearJamTrack(%s host=%v player=%v %s) = %v, want %v", c.r.Kind, c.host, c.player, c.now, got, c.want)
		}
	}

	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sw := slugOf(t, st, wolven)
	lars := joined(t, ts, st, wolven, "Lars")  // host
	sanne := joined(t, ts, st, koper, "Sanne") // player
	kees := joined(t, ts, st, koper, "Kees")   // publiek
	piet := joined(t, ts, st, koper, "Piet")   // only looks
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)

	today := time.Now().Format("2006-01-02")
	var ev store.Event
	if code := lars.do("POST", "/api/planner/events", map[string]any{"day": today, "part": "avond", "kind": "optreden", "start": "20:00", "state": "optie"}, &ev); code != 201 {
		t.Fatalf("event = %d", code)
	}
	setState(t, lars, sw, &ev, "bevestigd")
	evp := "/api/scene/events/" + itoa(ev.ID)
	if code := lars.do("PUT", evp, map[string]any{"visibility": "hub", "kind": "jam", "region": "Utrecht", "instruments": map[string]int{"gitaar": 2}}, nil); code != 200 {
		t.Fatalf("jam = %d", code)
	}
	if code := sanne.do("PUT", evp+"/rsvp", map[string]any{"category": "meespelen", "instrument": "gitaar", "rules": true}, nil); code != 200 {
		t.Fatalf("sanne plays = %d", code)
	}
	if code := kees.do("PUT", evp+"/rsvp", map[string]any{"category": "publiek"}, nil); code != 200 {
		t.Fatalf("kees listens = %d", code)
	}

	song, _ := mkSong(t, lars, "Title: Cover\nArtist: Iemand anders\n\n[Couplet]\nC\nzilvermeeuwen\n")
	mk := func(kind string) trackDoc {
		r := upTrack(t, lars, map[string]any{"name": kind, "kind": kind, "song": song})
		share(t, lars, r.ID)
		return r
	}
	backing, orig := mk("backing"), mk("original")
	var pe struct{ ID int64 }
	if code := lars.do("POST", evp+"/pool", map[string]any{"song": song}, &pe); code != 201 {
		t.Fatalf("pool = %d", code)
	}
	pool := evp + "/pool/" + itoa(pe.ID)
	type poolSong struct {
		Kind   string           `json:"kind"`
		Tracks []store.JamTrack `json:"tracks"`
	}
	var ps poolSong
	lars.do("GET", pool, nil, &ps)
	if len(ps.Tracks) != 1 || ps.Tracks[0].ID != backing.ID || ps.Tracks[0].Shared {
		t.Fatalf("the host picks from the band's backing tracks: %+v", ps.Tracks)
	}
	if code := lars.do("PUT", pool+"/tracks", map[string]any{"recording": orig.ID, "on": true}, nil); code != 400 {
		t.Fatalf("an original to the jam = %d, want 400", code)
	}
	if code := sanne.do("PUT", pool+"/tracks", map[string]any{"recording": backing.ID, "on": true}, nil); code != 403 {
		t.Fatalf("a player shares = %d, want 403", code)
	}
	if code := lars.do("PUT", pool+"/tracks", map[string]any{"recording": backing.ID, "on": true}, nil); code != 204 {
		t.Fatalf("share the backing track = %d", code)
	}
	audio := pool + "/tracks/" + itoa(backing.ID) + "/audio"
	ps = poolSong{}
	var raw map[string]any
	sanne.do("GET", pool, nil, &ps)
	sanne.do("GET", pool, nil, &raw)
	if ps.Kind != "scat" || len(ps.Tracks) != 1 || ps.Tracks[0].ID != backing.ID || strings.Contains(raw["body"].(string), "zilvermeeuw") {
		t.Fatalf("the player sees the track with scat, never the words: %+v", ps)
	}
	code, _, hdr := sanne.raw("GET", audio, nil, nil)
	if code != 200 || !strings.Contains(hdr.Get("Cache-Control"), "no-store") {
		t.Fatalf("the player hears it = %d %q", code, hdr.Get("Cache-Control"))
	}
	for name, c := range map[string]*client{"publiek": kees, "outsider": piet} {
		if code, _, _ := c.raw("GET", audio, nil, nil); code == 200 {
			t.Fatalf("%s hears the backing track", name)
		}
	}
	// Not in the night's takes, not in the band's other channels.
	var page map[string]any
	sanne.do("GET", evp, nil, &page)
	if takes, _ := page["takes"].([]any); len(takes) != 0 {
		t.Fatalf("a backing track among the takes: %v", takes)
	}
	// After the jam's day plus 24 hours: gone for the players; the host still has it.
	old := time.Now().AddDate(0, 0, -3).Format("2006-01-02")
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, old, ev.ID)
	if code, _, _ := sanne.raw("GET", audio, nil, nil); code == 200 {
		t.Fatal("the player still hears it after expiry")
	}
	ps = poolSong{}
	sanne.do("GET", pool, nil, &ps)
	if len(ps.Tracks) != 0 {
		t.Fatalf("tracks after expiry: %+v", ps.Tracks)
	}
	if code, _, _ := lars.raw("GET", audio, nil, nil); code != 200 {
		t.Fatalf("the host = %d", code)
	}
	// Stopping the share stops it at once.
	lars.do("PUT", pool+"/tracks", map[string]any{"recording": backing.ID, "on": false}, nil)
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, today, ev.ID)
	if code, _, _ := sanne.raw("GET", audio, nil, nil); code == 200 {
		t.Fatal("unshared, still streams")
	}
}

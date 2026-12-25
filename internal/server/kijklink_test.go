package server

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type kijkMade struct {
	ID          int64
	Label, Term string
	Until       int64
	Path        string
}

func makeKijk(t *testing.T, c *client, event int64, label, term string) kijkMade {
	t.Helper()
	var k kijkMade
	want(t, c.do("POST", "/api/live/events/"+itoa(event)+"/kijklinks", map[string]any{"label": label, "term": term}, &k), 201)
	if !strings.HasPrefix(k.Path, "/kijken/") || len(k.Path) != len("/kijken/")+32 {
		t.Fatalf("kijklink path %q", k.Path)
	}
	return k
}

// A kijklink (I12, E79): an unlisted audience for one night made by a lid.
// Someone without an account watches the band's stream (not Openbaar, no
// rights tick, covers allowed) and reads the chat; revoking or the date ends
// it; the recording stays for watching back while a link lasts.
func TestKijklinkNight(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	id := itoa(f.event)
	links := "/api/live/events/" + id + "/kijklinks"
	// Only once Live is on, and only for whoever may stream the night.
	want(t, f.host.do("POST", links, map[string]any{"label": "Oma en opa", "term": "7d"}, nil), 404)
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "band", "record": true}, nil), 200)
	var o broadcastOptions
	want(t, f.host.do("GET", "/api/live/options?event="+id, nil, &o), 200)
	if o.Kijk == nil || *o.Kijk != 0 {
		t.Fatalf("the Live block offers no kijklinks: %v", o.Kijk)
	}
	want(t, f.visitor.do("POST", links, map[string]any{"label": "x", "term": "7d"}, nil), 404)
	want(t, f.guest.do("POST", links, map[string]any{"label": "x", "term": "7d"}, nil), 401)
	want(t, f.host.do("POST", links, map[string]any{"label": "", "term": "7d"}, nil), 400)
	want(t, f.host.do("POST", links, map[string]any{"label": "x", "term": "1y"}, nil), 400)
	k := makeKijk(t, f.member, f.event, "Oma en opa", "7d")
	night := makeKijk(t, f.host, f.event, "Buren", "night")
	gone := makeKijk(t, f.host, f.event, "Tante", "30d")
	token := strings.TrimPrefix(k.Path, "/kijken/")
	// Only the hash is kept.
	sum := sha256.Sum256([]byte(token))
	var stored int
	f.st.DB.QueryRow("SELECT count(*) FROM kijklinks WHERE token_hash=? AND instr(token_hash,?)=0", hex.EncodeToString(sum[:]), token).Scan(&stored)
	if stored != 1 {
		t.Fatal("the token is not stored as its hash only")
	}
	// The end follows the night: 7 days after it, to the end of that day.
	day, _ := time.ParseInLocation(time.DateOnly, time.Now().Format(time.DateOnly), time.Local)
	if k.Until != day.AddDate(0, 0, 8).Unix() || night.Until != day.AddDate(0, 0, 1).Add(6*time.Hour).Unix() || gone.Until != day.AddDate(0, 0, 31).Unix() {
		t.Fatalf("terms: %d %d %d", k.Until, night.Until, gone.Until)
	}
	var list struct {
		Links []kijkMade
	}
	want(t, f.host.do("GET", links, nil, &list), 200)
	if len(list.Links) != 3 || list.Links[0].Label != "Oma en opa" || list.Links[0].Path != "" {
		t.Fatalf("the band's list: %+v", list.Links)
	}
	want(t, f.host.do("GET", "/api/live/options?event="+id, nil, &o), 200)
	if *o.Kijk != 3 {
		t.Fatalf("count on the Live block: %d", *o.Kijk)
	}
	// Komend for someone without an account: the band's name, the date and
	// a calendar entry; never the label, the maker, the venue or the notes.
	if s := watchState(t, f.guest, k.Path); s != watchUpcoming {
		t.Fatalf("before the stream: %s", s)
	}
	code, body, _ := pubGet(t, f.ts.URL+k.Path, map[string]string{"User-Agent": "WhatsApp/2.23", "Accept-Language": "nl"})
	for _, w := range []string{"data-countdown", `property="og:title" content="De Poolster live · `, "data-kijk", `"/kijken/ics/`, "Geen account nodig"} {
		if code != 200 || !strings.Contains(body, w) {
			t.Fatalf("kijklink poster lacks %q: %d %s", w, code, body)
		}
	}
	for _, leak := range []string{"Oma en opa", "Lars", "Noor", "<button type=\"button\" data-share>", "/live/k-"} {
		if strings.Contains(body, leak) {
			t.Fatalf("the kijklink page shows %q", leak)
		}
	}
	code, ics, _ := pubGet(t, f.ts.URL+"/kijken/ics/"+token, nil)
	if code != 200 || !strings.Contains(ics, "SUMMARY:De Poolster live") || strings.Contains(ics, "\nLOCATION:") || !strings.Contains(ics, "BEGIN:VTIMEZONE") {
		t.Fatalf("agenda entry: %d %s", code, ics)
	}
	// Live for the band: the link plays it for a viewer without an account.
	p := f.create(map[string]any{"event": f.event, "audience": "band", "record": true, "notice": true})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	if s := watchState(t, f.guest, k.Path); s != watchLive {
		t.Fatalf("during the stream: %s", s)
	}
	code, body, _ = pubGet(t, f.ts.URL+k.Path, nil)
	if code != 200 || !strings.Contains(body, `id="watch"`) || !strings.Contains(body, `data-key="`+token+`"`) || !strings.Contains(body, "<aside") {
		t.Fatalf("live kijklink page: %d %s", code, body)
	}
	want(t, f.guest.do("POST", "/api/kijken/"+token+"/play?protocol=HLS", nil, nil), 200)
	// The outsider's own link does not open the band's stream.
	want(t, f.guest.do("GET", "/api/kijken/"+f.st.NightWatchKey(ctx, f.event), nil, nil), 404)
	// The chat: read along with names, writing needs an account and a seat.
	chat := p.path() + "/chat"
	want(t, f.host.do("POST", chat, map[string]any{"action": "post", "body": "Welkom familie"}, nil), 200)
	var read struct {
		Messages []struct{ Name, Body string }
	}
	want(t, f.guest.do("GET", "/api/kijken/"+token+"/chat", nil, &read), 200)
	if len(read.Messages) != 1 || read.Messages[0].Name != "Noor" || read.Messages[0].Body != "Welkom familie" {
		t.Fatalf("chat for the kijklink: %+v", read)
	}
	want(t, f.guest.do("POST", chat, map[string]any{"action": "post", "body": "Hoi"}, nil), 401)
	var room struct{ Kijk bool }
	want(t, f.member.do("GET", chat, nil, &room), 200)
	if !room.Kijk {
		t.Fatal("writers are not told that kijklinks read along")
	}
	// Whoever came in through the link and is signed in writes along on the
	// page (leader 22 Dec): Piet plays in another band, outside the audience.
	var seat struct {
		Write, Muted bool
		Messages     []struct{ Name, Body string }
	}
	want(t, f.guest.do("GET", "/api/kijken/"+token+"/chat", nil, &seat), 200)
	if seat.Write {
		t.Fatal("a viewer without an account may write")
	}
	want(t, f.visitor.do("GET", "/api/kijken/"+token+"/chat", nil, &seat), 200)
	if !seat.Write {
		t.Fatal("a signed-in kijklink viewer may not write")
	}
	want(t, f.guest.do("POST", "/api/kijken/"+token+"/chat", map[string]any{"body": "Hoi"}, nil), 401)
	want(t, f.visitor.do("POST", chat, map[string]any{"action": "post", "body": "Hoi"}, nil), 404)
	want(t, f.visitor.do("POST", "/api/kijken/"+token+"/chat", map[string]any{"body": ""}, nil), 400)
	want(t, f.visitor.do("POST", "/api/kijken/"+token+"/chat", map[string]any{"body": "Hoi van Piet"}, &seat), 200)
	if len(seat.Messages) != 2 || seat.Messages[1].Name != "Piet" || seat.Messages[1].Body != "Hoi van Piet" {
		t.Fatalf("the writer's own line: %+v", seat.Messages)
	}
	var band struct {
		Messages []struct {
			ID         int64
			Name, Body string
		}
	}
	want(t, f.host.do("GET", chat, nil, &band), 200)
	var said int64
	for _, m := range band.Messages {
		if m.Body == "Hoi van Piet" && m.Name == "Piet" {
			said = m.ID
		}
	}
	if said == 0 {
		t.Fatalf("the band does not see the kijklink writer: %+v", band.Messages)
	}
	// The band moderates that writer as any other.
	want(t, f.host.do("POST", chat, map[string]any{"action": "mute", "id": said}, nil), 200)
	want(t, f.visitor.do("GET", "/api/kijken/"+token+"/chat", nil, &seat), 200)
	if !seat.Muted {
		t.Fatal("a muted kijklink writer is not told")
	}
	if code := f.visitor.do("POST", "/api/kijken/"+token+"/chat", map[string]any{"body": "Nog eens"}, nil); code == 200 {
		t.Fatal("a muted kijklink writer still writes")
	}
	// The live page offers someone without an account to sign in to write.
	_, body, _ = pubGet(t, f.ts.URL+k.Path, nil)
	if !strings.Contains(body, `href="/live/k-`+token+`" data-chat-signin`) {
		t.Fatalf("no sign-in to write on the live kijklink page: %s", body)
	}
	// Revoked: the link stops at once, also its chat and playback.
	want(t, f.member.do("DELETE", links+"/"+itoa(gone.ID), nil, nil), 204)
	want(t, f.member.do("DELETE", links+"/"+itoa(gone.ID), nil, nil), 404)
	goneToken := strings.TrimPrefix(gone.Path, "/kijken/")
	code, body, _ = pubGet(t, f.ts.URL+gone.Path, nil)
	if code != 410 || !strings.Contains(body, "Deze link werkt niet meer") || strings.Contains(body, "De Poolster") {
		t.Fatalf("revoked link: %d %s", code, body)
	}
	want(t, f.guest.do("POST", "/api/kijken/"+goneToken+"/play?protocol=HLS", nil, nil), 404)
	want(t, f.guest.do("GET", "/api/kijken/"+goneToken+"/chat", nil, nil), 404)
	goneWriter := makeKijk(t, f.host, f.event, "Neef", "7d")
	want(t, f.host.do("DELETE", links+"/"+itoa(goneWriter.ID), nil, nil), 204)
	want(t, f.visitor.do("POST", "/api/kijken/"+strings.TrimPrefix(goneWriter.Path, "/kijken/")+"/chat", map[string]any{"body": "Hoi"}, nil), 404)
	// After the stream: watching back while the link lasts; "na de avond"
	// has no watching back.
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	if s := watchState(t, f.guest, k.Path); s != watchReplay {
		t.Fatalf("after the stream: %s", s)
	}
	if s := watchState(t, f.guest, night.Path); s != watchEnded {
		t.Fatalf("na de avond after the stream: %s", s)
	}
	// The archive keeps the recording for the link; revoking lets it go.
	f.exec("UPDATE live_streams SET archive_state='placing' WHERE id=?", p.ID)
	b, _ := f.st.LiveStream(ctx, p.ID)
	if err := f.st.CompleteArchive(ctx, b); err != nil {
		t.Fatal(err)
	}
	if s := watchState(t, f.guest, k.Path); s != watchReplay {
		t.Fatalf("archived while a link lasts: %s", s)
	}
	want(t, f.host.do("DELETE", links+"/"+itoa(k.ID), nil, nil), 204)
	var held int
	f.st.DB.QueryRow("SELECT count(*) FROM live_recordings r JOIN fw_objects o ON o.id=r.object_id WHERE r.stream_id=? AND o.state='ready'", p.ID).Scan(&held)
	if held != 0 {
		t.Fatal("the recording outlives the last kijklink")
	}
	if code, _, _ := pubGet(t, f.ts.URL+k.Path, nil); code != 410 {
		t.Fatalf("revoked after the night: %d", code)
	}
}

// What the link says when nobody keeps it up to date (rule 7): the night
// moves, is cancelled, Live goes off, or the night passes without a stream.
func TestKijklinkUnattended(t *testing.T) {
	f := broadcastSetup(t)
	id := itoa(f.event)
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "band"}, nil), 200)
	k := makeKijk(t, f.host, f.event, "Familie", "7d")
	// The night moves three days: the link and its end follow.
	moved := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	f.exec("UPDATE events SET day=? WHERE id=?", moved, f.event)
	var until int64
	f.st.DB.QueryRow("SELECT until_at FROM kijklinks WHERE id=?", k.ID).Scan(&until)
	d, _ := time.ParseInLocation(time.DateOnly, moved, time.Local)
	if until != d.AddDate(0, 0, 8).Unix() {
		t.Fatalf("the end did not follow the date: %d", until)
	}
	if s := watchState(t, f.guest, k.Path); s != watchUpcoming {
		t.Fatalf("moved night: %s", s)
	}
	// The night passed without a stream.
	f.exec("UPDATE events SET day=? WHERE id=?", time.Now().AddDate(0, 0, -2).Format(time.DateOnly), f.event)
	if s := watchState(t, f.guest, k.Path); s != kijkNone {
		t.Fatalf("night without a stream: %s", s)
	}
	// Cancelled, or Live off.
	f.exec("UPDATE events SET day=?,state='geschrapt' WHERE id=?", time.Now().Format(time.DateOnly), f.event)
	if s := watchState(t, f.guest, k.Path); s != kijkOff {
		t.Fatalf("cancelled night: %s", s)
	}
	f.exec("UPDATE events SET state='bevestigd' WHERE id=?", f.event)
	f.exec("UPDATE live_settings SET enabled=0,rev=rev+1 WHERE event_id=?", f.event)
	_, body, _ := pubGet(t, f.ts.URL+k.Path, nil)
	if !strings.Contains(body, "Dit optreden wordt niet uitgezonden") {
		t.Fatalf("Live off: %s", body)
	}
	// Expired.
	f.exec("UPDATE live_settings SET enabled=1,rev=rev+1 WHERE event_id=?", f.event)
	f.exec("UPDATE kijklinks SET until_at=1 WHERE id=?", k.ID)
	if s := watchState(t, f.guest, k.Path); s != kijkGone {
		t.Fatalf("expired: %s", s)
	}
	var list struct{ Links []kijkMade }
	want(t, f.host.do("GET", "/api/live/events/"+id+"/kijklinks", nil, &list), 200)
	if len(list.Links) != 0 {
		t.Fatal("an expired link stays in the list")
	}
	// Openbaar already has its own link.
	f.exec("UPDATE live_settings SET audience='public',rev=rev+1 WHERE event_id=?", f.event)
	want(t, f.host.do("POST", "/api/live/events/"+id+"/kijklinks", map[string]any{"label": "x", "term": "7d"}, nil), 404)
}

// A home stream (leader 22 Dec): the streamer makes a kijklink in the start
// panel before the stream exists; it waits and works once the next home
// stream starts. A trial never takes it.
func TestKijklinkHome(t *testing.T) {
	f := broadcastSetup(t)
	home := "/api/live/home/kijklinks"
	want(t, f.guest.do("POST", home, map[string]any{"label": "Oma", "term": "7d"}, nil), 401)
	// Only whoever may go live at home: a visible musician card.
	want(t, f.host.do("POST", home, map[string]any{"label": "Oma", "term": "7d"}, nil), 404)
	if _, err := f.st.SaveCard(t.Context(), account(f.host), store.MusicianCard{Name: "Licht", On: true}); err != nil {
		t.Fatal(err)
	}
	want(t, f.host.do("POST", home, map[string]any{"label": "", "term": "7d"}, nil), 400)
	var k kijkMade
	want(t, f.host.do("POST", home, map[string]any{"label": "Oma", "term": "7d"}, &k), 201)
	if !strings.HasPrefix(k.Path, "/kijken/") || len(k.Path) != len("/kijken/")+32 {
		t.Fatalf("kijklink path %q", k.Path)
	}
	day, _ := time.ParseInLocation(time.DateOnly, time.Now().Format(time.DateOnly), time.Local)
	if k.Until != day.AddDate(0, 0, 8).Unix() {
		t.Fatalf("a home link counts from today: %d", k.Until)
	}
	var list struct{ Links []kijkMade }
	want(t, f.host.do("GET", home, nil, &list), 200)
	if len(list.Links) != 1 || list.Links[0].Label != "Oma" {
		t.Fatalf("the streamer's waiting links: %+v", list.Links)
	}
	// Another person with a card of their own sees only their own (none).
	want(t, f.member.do("GET", home, nil, nil), 404)
	if _, err := f.st.SaveCard(t.Context(), account(f.member), store.MusicianCard{Name: "Zon", On: true}); err != nil {
		t.Fatal(err)
	}
	want(t, f.member.do("GET", home, nil, &list), 200)
	if len(list.Links) != 0 {
		t.Fatal("another person sees the streamer's waiting links")
	}
	want(t, f.member.do("DELETE", home+"/"+itoa(k.ID), nil, nil), 404)
	if s := watchState(t, f.guest, k.Path); s != watchUpcoming {
		t.Fatalf("before the stream: %s", s)
	}
	// A trial does not take it.
	trial := f.create(map[string]any{"trial": true})
	f.fake.Signal(true, 1)
	f.poll(trial.ID, "live")
	if s := watchState(t, f.guest, k.Path); s != watchUpcoming {
		t.Fatalf("during a trial: %s", s)
	}
	want(t, f.host.do("POST", trial.path()+"/stop", nil, nil), 200)
	// The home stream starts: the link plays it and moves to its list.
	p := f.create(map[string]any{"audience": "band", "band": f.ws})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	if s := watchState(t, f.guest, k.Path); s != watchLive {
		t.Fatalf("during the home stream: %s", s)
	}
	want(t, f.guest.do("POST", "/api/kijken/"+strings.TrimPrefix(k.Path, "/kijken/")+"/play?protocol=HLS", nil, nil), 200)
	want(t, f.host.do("GET", home, nil, &list), 200)
	if len(list.Links) != 0 {
		t.Fatal("a started link stays waiting")
	}
	want(t, f.host.do("GET", p.path()+"/kijklinks", nil, &list), 200)
	if len(list.Links) != 1 || list.Links[0].ID != k.ID {
		t.Fatalf("the stream's links: %+v", list.Links)
	}
	want(t, f.host.do("DELETE", p.path()+"/kijklinks/"+itoa(k.ID), nil, nil), 204)
	if s := watchState(t, f.guest, k.Path); s != kijkGone {
		t.Fatalf("revoked: %s", s)
	}
	// A waiting link can be revoked before the start.
	var w kijkMade
	want(t, f.host.do("POST", "/api/live/home/kijklinks", map[string]any{"label": "Buren", "term": "night"}, &w), 201)
	want(t, f.host.do("DELETE", home+"/"+itoa(w.ID), nil, nil), 204)
	if s := watchState(t, f.guest, w.Path); s != kijkGone {
		t.Fatalf("revoked before the start: %s", s)
	}
}

// A kijklink names a person only as their public card page does (S89,
// PERSONAS R9): a home stream whose card has no public page, or a night a
// person hosts without one, shows a neutral line, never the account's name
// or the card's name, in the page, its preview card or its calendar entry.
func TestKijklinkNamesOnlyAPublicPage(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	if _, err := f.st.SaveCard(ctx, account(f.host), store.MusicianCard{Name: "Lichtbaken", On: true}); err != nil {
		t.Fatal(err)
	}
	var k kijkMade
	want(t, f.host.do("POST", "/api/live/home/kijklinks", map[string]any{"label": "Oma", "term": "7d"}, &k), 201)
	page := func() string {
		t.Helper()
		_, body, _ := pubGet(t, f.ts.URL+k.Path, nil)
		return body
	}
	check := func(when string) {
		t.Helper()
		body := page()
		for _, bad := range []string{"Lichtbaken", "Noor"} {
			if strings.Contains(body, bad) {
				t.Fatalf("%s: the kijklink names %q without a public card page", when, bad)
			}
		}
		if !strings.Contains(body, "<h1>Een livestream</h1>") || !strings.Contains(body, `og:title" content="Een livestream · `) {
			t.Fatalf("%s: no neutral line: %s", when, body)
		}
		// A person's stream is not the band's: the line under the heading says so (W63).
		if strings.Contains(body, "data-kijk>Kijklink van de band") || !strings.Contains(body, `data-kijk>Via een kijklink</p>`) {
			t.Fatalf("%s: a home kijklink reads as the band's: %s", when, body)
		}
		if strings.Contains(body, "<title>Deze link werkt niet meer") {
			t.Fatalf("%s: a working link reads as gone", when)
		}
	}
	check("before the stream")
	p := f.create(map[string]any{"audience": "band", "band": f.ws})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	check("during the stream")
	// With the public page on, the card's name is what the page shows.
	if err := f.st.SetCardPage(ctx, account(f.host), store.CardPage{On: true}); err != nil {
		t.Fatal(err)
	}
	if body := page(); !strings.Contains(body, "<h1>Lichtbaken</h1>") {
		t.Fatalf("with a public page the kijklink lacks the card name: %s", body)
	}
}

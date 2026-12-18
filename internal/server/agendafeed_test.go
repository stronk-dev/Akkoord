package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// TestPersonalAgendaFeed: one account in four bands at four tiers. The
// personal feed carries each band's events as that tier allows (marker
// words), the link is the account's own, a new link stops the old one and
// revoking gives 404.
func TestPersonalAgendaFeed(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	names := []string{"Lidband", "Invalband", "Fanband", "Wachtband"}
	tiers := []string{"lid", "invaller", "aanhang", "wacht"}
	var ws [4]int64
	var other [4]*client // a lid of each band who plans its events
	for i, n := range names {
		ws[i], _ = st.CreateWorkspace(ctx, n)
		other[i] = joined(t, ts, st, ws[i], "Bert")
	}
	a := joined(t, ts, st, ws[0], "Anna")
	for i := 1; i < 4; i++ {
		want(t, joinWith(t, a, st, ws[i], "Anna"), 200)
	}
	acct := memberID(t, a) // the member in the device's current band; its account below
	for i, tier := range tiers {
		if _, err := st.DB.Exec(`UPDATE members SET tier = ? WHERE workspace_id = ? AND account_id = (SELECT account_id FROM members WHERE id = ?)`, tier, ws[i], acct); err != nil {
			t.Fatal(err)
		}
	}

	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	plan := func(c *client, kind, state, place, note string, details map[string]string) {
		t.Helper()
		ev := map[string]any{"day": day, "part": "avond", "kind": kind, "state": state, "place": place, "note": note}
		if details != nil {
			ev["details"] = details
		}
		want(t, c.do("POST", "/api/planner/events", ev, nil), 201)
	}
	// Lid: everything but proposals; the note travels as in the band feed.
	plan(other[0], "repetitie", "bevestigd", "PlekLidRep", "NotaLid", nil)
	plan(other[0], "optreden", "optie", "PlekLidOptie", "", nil)
	plan(other[0], "optreden", "voorstel", "PlekLidVoorstel", "", nil)
	// Invaller: the same as a lid.
	plan(other[1], "repetitie", "bevestigd", "PlekInvalRep", "NotaInval", nil)
	plan(other[1], "repetitie", "optie", "PlekInvalOptie", "", nil)
	// Aanhang: confirmed gigs only, without the note or the internal details.
	var sl struct{ ID int64 }
	other[2].do("POST", "/api/setlists", map[string]any{"name": "LijstFan", "items": []any{}}, &sl)
	ev := map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "PlekFanGig", "note": "NotaFan", "setlist": sl.ID,
		"details": map[string]string{"address": "AdresFan", "contact": "ContactFan", "phone": "0612345678"}}
	want(t, other[2].do("POST", "/api/planner/events", ev, nil), 201)
	plan(other[2], "optreden", "optie", "PlekFanOptie", "", nil)
	plan(other[2], "optreden", "voorstel", "PlekFanVoorstel", "", nil)
	plan(other[2], "repetitie", "bevestigd", "PlekFanRep", "", nil)
	// Wacht: nothing of the band.
	plan(other[3], "optreden", "bevestigd", "PlekWacht", "", nil)

	get := func(p string) (int, string) {
		t.Helper()
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	var state struct {
		On    bool
		Since int64
	}
	want(t, a.do("GET", "/api/me/agenda/feed", nil, &state), 200)
	if state.On {
		t.Fatalf("feed on before making one: %+v", state)
	}
	var feed struct{ Path, URL string }
	want(t, a.do("POST", "/api/me/agenda/feed", nil, &feed), 200)
	if !strings.HasPrefix(feed.Path, "/cal/") || !strings.HasSuffix(feed.URL, feed.Path) {
		t.Fatalf("feed = %+v", feed)
	}
	code, body := get(feed.Path)
	if code != 200 || !strings.Contains(body, "BEGIN:VCALENDAR\r\n") {
		t.Fatalf("personal feed = %d\n%s", code, body)
	}
	for _, w := range []string{"PlekLidRep", "NotaLid", "PlekLidOptie", "PlekInvalRep", "NotaInval", "PlekInvalOptie", "PlekFanGig", "AdresFan",
		"SUMMARY:Repetitie (avond) · Lidband", "· Invalband", "· Fanband", "STATUS:TENTATIVE"} {
		if !strings.Contains(body, w) {
			t.Errorf("personal feed lacks %q", w)
		}
	}
	for _, w := range []string{"PlekLidVoorstel", "PlekFanVoorstel", "PlekFanOptie", "PlekFanRep", "NotaFan", "LijstFan", "ContactFan",
		"0612345678", "PlekWacht", "Wachtband"} {
		if strings.Contains(body, w) {
			t.Errorf("personal feed leaks %q", w)
		}
	}
	// The band feed is unchanged by it, and Bert's account has no feed.
	want(t, a.do("GET", "/api/me/agenda/feed", nil, &state), 200)
	if !state.On || state.Since == 0 {
		t.Fatalf("feed state = %+v", state)
	}
	want(t, other[0].do("GET", "/api/me/agenda/feed", nil, &state), 200)
	if state.On {
		t.Fatalf("another account sees a feed: %+v", state)
	}
	// Leaving a band takes it out of the feed at the next fetch.
	if _, err := st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE workspace_id = ? AND account_id = (SELECT account_id FROM members WHERE id = ?)`, ws[1], acct); err != nil {
		t.Fatal(err)
	}
	if _, body := get(feed.Path); strings.Contains(body, "Invalband") || !strings.Contains(body, "Lidband") {
		t.Fatalf("left band still in the feed:\n%s", body)
	}
	// A new link stops the old one; revoking stops the new one.
	var feed2 struct{ Path string }
	want(t, a.do("POST", "/api/me/agenda/feed", nil, &feed2), 200)
	if code, _ := get(feed.Path); code != 404 {
		t.Fatalf("replaced feed = %d", code)
	}
	if code, _ := get(feed2.Path); code != 200 {
		t.Fatalf("new feed = %d", code)
	}
	want(t, a.do("DELETE", "/api/me/agenda/feed", nil, nil), 204)
	if code, _ := get(feed2.Path); code != 404 {
		t.Fatalf("revoked feed = %d", code)
	}
	want(t, a.do("GET", "/api/me/agenda/feed", nil, &state), 200)
	if state.On {
		t.Fatalf("feed still on after revoke: %+v", state)
	}
	// The export says when, never the link.
	want(t, a.do("POST", "/api/me/agenda/feed", nil, &feed2), 200)
	_, exp, _ := a.raw("GET", "/api/account/export", nil, nil)
	tok := strings.TrimSuffix(strings.TrimPrefix(feed2.Path, "/cal/"), ".ics")
	files := unzip(t, exp)
	all := zipNames(files)
	for _, b := range files {
		all += string(b)
	}
	if strings.Contains(all, tok) || !strings.Contains(all, "agenda_feed") {
		t.Fatalf("export: token %v, names %s", strings.Contains(all, tok), zipNames(files))
	}
}

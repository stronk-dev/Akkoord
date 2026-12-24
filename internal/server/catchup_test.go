package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestCatchup(t *testing.T) {
	b := newMomentBand(t)
	a, k, j := b.lars, b.kees, b.jeroen
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := b.st.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	get := func(u *client) store.Catchup {
		t.Helper()
		var out store.Catchup
		want(t, u.do("GET", "/api/catchup", nil, &out), 200)
		return out
	}
	ack := func(u *client, r string) int {
		return u.do("POST", "/api/catchup", map[string]string{"receipt": r}, nil)
	}
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	path := "/api/songroles/" + itoa(song)
	role := func(label string) {
		var r store.SongRoles
		want(t, a.do("GET", path, nil, &r), 200)
		want(t, a.do("PUT", path, store.RoleEdit{Base: r.Base, Part: &store.SongPart{State: "open", Label: label}}, nil), 200)
	}
	role("Tweede stem")
	if r := get(a); len(r.Items) != 0 {
		t.Fatal("own part change", r)
	}
	before := get(k)
	if len(before.Items) != 1 || before.Items[0].Label != "Tweede stem" || before.Receipt == "" || before.Receipt != get(k).Receipt {
		t.Fatal(before)
	}
	want(t, ack(j, before.Receipt), 409)
	role("Solo")
	want(t, ack(k, before.Receipt), 409)
	after := get(k)
	if len(after.Items) != 2 {
		t.Fatal(after)
	}
	want(t, ack(k, after.Receipt), 200)
	if read := get(k); read.Since == 0 || len(read.Items) != 0 || len(get(j).Items) != 2 {
		t.Fatal(read)
	}
	who := b.ids["Kees"]
	uploader := b.ids["Lars"]
	add := func(visibility string) int64 {
		return exec(`INSERT INTO recordings(workspace_id,day,uploaded_by,size,state,visibility,shared_at,chapters_json)
 VALUES(?,'2030-07-12',?,1,'published',?,unixepoch(),?)`, b.ws, uploader, visibility, fmt.Sprintf(`[{"start":13.6,"end":77,"song":%d,"id":"take"}]`, song))
	}
	add("private")
	if r := get(k); len(r.Items) != 0 || r.Receipt != "" {
		t.Fatal("private round in catchup", r)
	}
	rec := add("band")
	if r := get(k); len(r.Items) != 1 || r.Items[0].Kind != "recording" || r.Items[0].Recording != rec || r.Items[0].Start != 13.6 {
		t.Fatal(r)
	}
	if r := get(a); len(r.Items) != 0 {
		t.Fatal("own upload or part", r)
	}
	var member store.Member
	want(t, k.do("GET", "/api/me", nil, &member), 200)
	if err := b.st.DB.QueryRow("SELECT account_id FROM members WHERE id=?", who).Scan(&member.Account); err != nil {
		t.Fatal(err)
	}
	if err := b.st.SetSongRef(t.Context(), member, song, rec, "take"); err != nil {
		t.Fatal(err)
	}
	if r := get(k); len(r.Items) != 1 || r.Items[0].Kind != "recording" {
		t.Fatal("my reference must not hide another member's recording", r)
	}
	if r := get(a); len(r.Items) != 0 {
		t.Fatal(r)
	}
	exec("UPDATE recordings SET visibility='private' WHERE id=?", rec)
	if r := get(k); len(r.Items) != 0 {
		t.Fatal("withdrawn recording", r)
	}
	id := exec(`INSERT INTO conversations(workspace_id,kind,title,scope,created_at,last_at) VALUES(?,'add','Zomerregen','internal',1,1)`, b.ws)
	exec("UPDATE conversations SET outcome='applied',closed_at=123 WHERE id=?", id)
	if r := get(k); len(r.Items) != 1 || r.Items[0].Thread != id {
		t.Fatal(r)
	}
	exec("UPDATE members SET tier='invaller' WHERE id=?", who)
	if r := get(k); len(r.Items) != 0 {
		t.Fatal("internal decision", r)
	}
	exec("UPDATE members SET tier='aanhang' WHERE id=?", who)
	want(t, k.do("GET", "/api/catchup", nil, nil), 403)
	want(t, k.do("GET", "/api/momenten/checks/1", nil, nil), 403)
	want(t, ack(k, before.Receipt), 403)
	role("Piano")
	exec("UPDATE members SET tier='lid' WHERE id=?", who)
	if r := get(k); len(r.Items) != 0 || r.Since != 0 {
		t.Fatal("activity while not a member", r)
	}
	exec("UPDATE members SET removed_at=unixepoch() WHERE id=?", who)
	role("Blazers")
	if _, err := b.st.Catchup(t.Context(), member, ""); err != store.ErrForbidden {
		t.Fatal("removed member", err)
	}
	exec("UPDATE members SET removed_at=NULL WHERE id=?", who)
	if r, err := b.st.Catchup(t.Context(), member, ""); err != nil || len(r.Items) != 0 {
		t.Fatal("restored member", r, err)
	}
	if r := get(joined(t, b.ts, b.st, b.ws, "Yara")); len(r.Items) != 0 {
		t.Fatal("pre-membership activity", r)
	}
}

func TestCatchupChecks(t *testing.T) {
	b := newMomentBand(t)
	a := b.lars
	song, _ := mkSong(t, a, "Title: Avondlicht\n\n[Vers]\nC\n")
	path := "/api/songroles/" + itoa(song)
	var r store.SongRoles
	want(t, a.do("GET", path, nil, &r), 200)
	want(t, a.do("PUT", path, store.RoleEdit{Base: r.Base, Part: &store.SongPart{State: "open", Label: "Tweede stem"}}, nil), 200)
	var sl store.Setlist
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Vrijdag", "items": []SetItem{{Song: song}}}, &sl), 201)
	plan := func(offset int, kind, state string) store.Event {
		var e store.Event
		want(t, a.do("POST", "/api/planner/events", map[string]any{"day": b.clock.AddDate(0, 0, offset).Format(time.DateOnly), "part": "avond", "kind": kind, "state": state, "setlist": sl.ID}, &e), 201)
		return e
	}
	first := plan(2, "repetitie", "bevestigd")
	gig := plan(6, "optreden", "bevestigd")
	plan(4, "optreden", "voorstel")
	url := "/api/momenten/checks/" + itoa(first.ID)
	get := func() map[string]store.MomentCard {
		var cards []store.MomentCard
		want(t, a.do("GET", url, nil, &cards), 200)
		by := map[string]store.MomentCard{}
		for _, c := range cards {
			by[c.Check] = c
		}
		return by
	}
	if c := b.card(a); c != nil {
		t.Fatal("day one", c)
	}
	b.later(25 * time.Hour)
	card := b.card(a)
	if card == nil || card.Check != "open" || card.Target.Song != song || card.Target.Event != first.ID {
		t.Fatal(card)
	}
	checks := get()
	if len(checks) != 5 || checks["song"].Event != gig.ID || checks["date"].Kind == "" || checks["place"].Kind == "" || checks["next"].Kind == "" {
		t.Fatal(checks)
	}
	b.done(a, card, "dismiss")
	if get()["open"].Kind != "" || b.card(a) != nil {
		t.Fatal("dismissal not shared across surfaces")
	}
	if _, err := b.st.DB.Exec("UPDATE songs SET status='klaar' WHERE id=?", song); err != nil {
		t.Fatal(err)
	}
	plan(10, "repetitie", "bevestigd")
	if _, err := b.st.DB.Exec("INSERT INTO rooms(name,created_at) VALUES('Studio',1); INSERT INTO room_bands(room_id,workspace_id,joined_at) VALUES(1,?,1)", b.ws); err != nil {
		t.Fatal(err)
	}
	if got := get(); len(got) != 2 || got["book"].Kind == "" {
		t.Fatal(got)
	}
	if _, err := b.st.DB.Exec("INSERT INTO room_bookings(room_id,workspace_id,day,start,until,created_at) VALUES(1,?,?,'19:00','22:00',1)", b.ws, first.Day); err != nil {
		t.Fatal(err)
	}
	if got := get(); len(got) != 1 || got["date"].Kind == "" {
		t.Fatal(got)
	}
	other, _ := b.st.CreateWorkspace(t.Context(), "Andere band")
	outsider := joined(t, b.ts, b.st, other, "Mira")
	want(t, outsider.do("GET", url, nil, nil), 404)
	want(t, a.do("PUT", "/api/me/momenten", map[string]bool{"on": false}, nil), 200)
	if len(get()) != 0 {
		t.Fatal("ignored switch")
	}
}

// A returning player wants the discussion of their part even without a
// mention. Membership in the band alone does not make a topic relevant.
func TestCatchupSongTopics(t *testing.T) {
	b := newMomentBand(t)
	a, k := b.lars, b.kees
	other := joined(t, b.ts, b.st, b.ws, "Noor")
	song, _ := mkSong(t, a, "Title: De brug\n\n[Intro]\nC\n")
	get := func(u *client) store.Catchup {
		t.Helper()
		var out store.Catchup
		want(t, u.do("GET", "/api/catchup", nil, &out), 200)
		return out
	}
	topic := func(title string, fields map[string]any) int64 {
		t.Helper()
		fields["title"], fields["song"], fields["text"] = title, song, "Niet in het overzicht"
		var c store.Conv
		want(t, a.do("POST", "/api/convs", fields, &c), 201)
		return c.ID
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := b.st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	id := topic("Een andere intro?", map[string]any{})
	c := get(k)
	if len(c.Items) != 1 || c.Items[0].Thread != id || c.Items[0].Kind != "topic" || c.Items[0].SongTitle != "De brug" || c.Items[0].Label == "" {
		t.Fatal(c)
	}
	if raw, _ := json.Marshal(c); strings.Contains(string(raw), "Niet in het overzicht") {
		t.Fatal("message body in catch-up")
	}
	if len(get(a).Items) != 0 || len(get(other).Items) != 0 {
		t.Fatal("author or unassigned member saw topic")
	}
	if ns := notices(t, k, "mention"); len(ns) != 0 {
		t.Fatal("topic created a mention", ns)
	}
	// Personal conversation titles never enter the band's receipt.
	topic("Alleen voor jou", map[string]any{"people": []int64{b.ids["Kees"]}})
	if r := get(k); r.Receipt != c.Receipt {
		t.Fatal("private topic changed receipt", r)
	}
	want(t, a.do("POST", "/api/convs/"+itoa(id)+"/messages", map[string]string{"text": "@Kees kun jij luisteren?"}, nil), 201)
	if r := get(k); r.Receipt != c.Receipt || len(notices(t, k, "mention")) != 1 {
		t.Fatal("a reply should notify personally, without duplicating a topic", r)
	}
	// A database upgraded with obsolete batch notices must still show
	// the personal mention. Retire those rows before applying the limit.
	exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<61)
 INSERT INTO notices(member_id,kind,by_member,created_at) SELECT ?,'takes',?,unixepoch()*1000 FROM n`, b.ids["Kees"], b.ids["Lars"])
	if len(notices(t, k, "mention")) != 1 || len(notices(t, k, "takes")) != 0 {
		t.Fatal("old batches displaced the personal mention")
	}
	var bands []store.MyBand
	want(t, k.do("GET", "/api/bands", nil, &bands), 200)
	if len(bands) != 1 || bands[0].Unread != 1 {
		t.Fatal("obsolete batch notices in the band badge", bands)
	}
	exec("UPDATE members SET talk_muted=1 WHERE id=?", b.ids["Kees"])
	if len(get(k).Items) != 0 {
		t.Fatal("muted band conversation")
	}
	exec("UPDATE members SET talk_muted=0 WHERE id=?", b.ids["Kees"])
	second := topic("Laatste maat", map[string]any{"audience": "internal"})
	if r := get(k); len(r.Items) != 2 || r.Items[0].Thread != second {
		t.Fatal(r)
	}
	want(t, k.do("POST", "/api/catchup", map[string]string{"receipt": c.Receipt}, nil), 409)
	// A substitute plays a song by agreement only, never by a usual role
	// (J12): Kees agrees to the drums on it first (his own change is no news).
	var sr store.SongRoles
	want(t, k.do("GET", "/api/songroles/"+itoa(song), nil, &sr), 200)
	drums := store.SongPart{Key: "role:drums", Label: "drums", Instrument: "drums", State: "assigned", Players: []store.SongPlayer{{ID: b.ids["Kees"]}}}
	want(t, k.do("PUT", "/api/songroles/"+itoa(song), store.RoleEdit{Base: sr.Base, Key: "role:drums", Part: &drums}, nil), 200)
	exec("UPDATE members SET tier='invaller' WHERE id=?", b.ids["Kees"])
	if r := get(k); len(r.Items) != 1 || r.Items[0].Thread != id {
		t.Fatal("internal topic visible to substitute", r)
	}
	exec("INSERT INTO conversation_reads(member_id,conversation_id,seen_at,muted) VALUES(?,?,0,1) ON CONFLICT(member_id,conversation_id) DO UPDATE SET muted=1", b.ids["Kees"], id)
	if len(get(k).Items) != 0 {
		t.Fatal("muted topic")
	}
	exec("UPDATE conversation_reads SET muted=0 WHERE member_id=?", b.ids["Kees"])
	exec("UPDATE songs SET deleted_at=unixepoch() WHERE id=?", song)
	if len(get(k).Items) != 0 {
		t.Fatal("deleted song's topic")
	}
}

func TestCatchupListeningOnce(t *testing.T) {
	b := newMomentBand(t)
	song, _ := mkSong(t, b.lars, "Title: De brug\n\n[Intro]\nC\n")
	res, err := b.st.DB.Exec(`INSERT INTO recordings(workspace_id,day,uploaded_by,name,size,state,visibility,shared_at,chapters_json)
 VALUES(?,'2030-07-12',?,'Doorloop',1,'published','band',unixepoch(),?)`, b.ws, b.ids["Lars"], fmt.Sprintf(`[{"start":2,"song":%d,"id":"a"},{"start":8,"song":%d,"id":"b"}]`, song, song))
	if err != nil {
		t.Fatal(err)
	}
	rec, _ := res.LastInsertId()
	if _, err := b.st.DB.Exec(`INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at) VALUES(?,?,?,'b',unixepoch()*1000)`, b.ws, song, rec); err != nil {
		t.Fatal(err)
	}
	var c store.Catchup
	want(t, b.kees.do("GET", "/api/catchup", nil, &c), 200)
	if len(c.Items) != 1 || c.Items[0].Kind != "reference" || c.Items[0].Start != 8 || c.Items[0].Recording != rec {
		t.Fatal(c)
	}
	page, raw := startOf(t, b.kees, b.slug)
	if _, ok := page.widget("missed"); !ok || strings.Contains(raw, `"new_takes"`) {
		t.Fatal(raw)
	}
	if _, ok := page.widget("takes"); ok {
		t.Fatal("duplicate listening tile")
	}
	want(t, b.kees.do("POST", "/api/catchup", map[string]string{"receipt": c.Receipt}, nil), 200)
	page, _ = startOf(t, b.kees, b.slug)
	if _, ok := page.widget("missed"); ok {
		t.Fatal("listening row revived after acknowledgment")
	}
	// A second reference in a whole recording belongs to a different song.
	// Keep both exact start points when the band picks them together.
	other, _ := mkSong(t, b.lars, "Title: Het plein\n\n[Intro]\nD\n")
	if _, err := b.st.DB.Exec(`UPDATE recordings SET chapters_json=json_insert(chapters_json,'$[#]',json_object('start',24,'song',?,'id','c')) WHERE id=?`, other, rec); err != nil {
		t.Fatal(err)
	}
	if _, err := b.st.DB.Exec(`UPDATE song_refs SET chapter='a' WHERE recording_id=?`, rec); err != nil {
		t.Fatal(err)
	}
	if _, err := b.st.DB.Exec(`INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at) VALUES(?,?,?,'c',unixepoch()*1000)`, b.ws, other, rec); err != nil {
		t.Fatal(err)
	}
	want(t, b.kees.do("GET", "/api/catchup", nil, &c), 200)
	if len(c.Items) != 2 || c.Items[0].Start != 24 || c.Items[1].Start != 2 {
		t.Fatal(c)
	}
}

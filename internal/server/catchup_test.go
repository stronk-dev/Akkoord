package server

import (
	"fmt"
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

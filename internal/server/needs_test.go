package server

import (
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestRoomNeeds(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "De Kade")
	ws2, _ := st.CreateWorkspace(ctx, "Buren")
	anna, bram, cas := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bram"), joined(t, ts, st, ws, "Cas")
	dewi, eva := joined(t, ts, st, ws, "Dewi"), joined(t, ts, st, ws, "Eva")
	ivo, fan := joined(t, ts, st, ws, "Ivo"), joined(t, ts, st, ws, "Fan")
	setTierDB(t, st, ivo, store.TierInvaller)
	setTierDB(t, st, fan, store.TierAanhang)
	noor := joined(t, ts, st, ws2, "Noor")
	roles := func(c *client, rs ...string) {
		t.Helper()
		want(t, c.do("PUT", "/api/planner/roles", map[string]any{"roles": rs, "usual": rs}, nil), 200)
	}
	roles(anna, "zang", "gitaar")
	roles(bram, "drums")
	roles(cas, "bas")
	roles(dewi, "zang", "toetsen")
	roles(eva, "gitaar", "backings")
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	var ev store.Event
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "19:00", "place": "Zaal B"}, &ev), 201)
	answer := func(c *client, a string) {
		t.Helper()
		want(t, c.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": a}, nil), 204)
	}
	for _, c := range []*client{anna, bram, cas, dewi} {
		answer(c, "kan")
	}
	answer(eva, "misschien")
	path := "/api/planner/events/" + itoa(ev.ID) + "/needs"
	get := func(c *client) store.NeedsView {
		t.Helper()
		var v store.NeedsView
		want(t, c.do("GET", path, nil, &v), 200)
		return v
	}
	line := func(v store.NeedsView, key string) store.NeedLine {
		t.Helper()
		for _, l := range v.Lines {
			if l.Key == key {
				return l
			}
		}
		t.Fatalf("no %s in %+v", key, v.Lines)
		return store.NeedLine{}
	}

	// Without a profile nothing is counted, and every role is reported.
	v := get(anna)
	if len(v.Lines) != 0 || v.Profile || v.Kan != 4 || v.Maybe != 1 || len(v.Unmapped) != 6 || v.Source != "rollen" {
		t.Fatalf("empty profile %+v", v)
	}
	// Access: aanhang and other bands see nothing; a substitute reads.
	want(t, fan.do("GET", path, nil, nil), 403)
	want(t, noor.do("GET", path, nil, nil), 404)
	want(t, ivo.do("GET", path, nil, nil), 200)

	// Band profile: lid only, on its rev.
	var prof store.NeedsProfileView
	want(t, anna.do("GET", "/api/needs/profile", nil, &prof), 200)
	if prof.Rev != 0 || len(prof.Suggest["gitaar"]) != 1 || len(prof.Roles) != 6 {
		t.Fatalf("profile %+v", prof)
	}
	set := func(c *client, rev int64, role string, status int) store.NeedsProfileView {
		t.Helper()
		var out struct {
			store.NeedsProfileView
			Current store.NeedsProfileView `json:"current"`
		}
		want(t, c.do("PUT", "/api/needs/profile", map[string]any{"rev": rev, "role": role, "items": store.SuggestNeeds(role)}, &out), status)
		if status == 409 {
			return out.Current
		}
		return out.NeedsProfileView
	}
	want(t, ivo.do("PUT", "/api/needs/profile", map[string]any{"rev": 0, "role": "zang", "items": []any{}}, nil), 403)
	prof = set(anna, 0, "zang", 200)
	if cur := set(bram, 0, "drums", 409); cur.Rev != prof.Rev {
		t.Fatal("stale profile save must return the current profile")
	}
	// Voorstellen overnemen: every role not set up takes its suggestion, in one revision.
	want(t, ivo.do("PUT", "/api/needs/profile", map[string]any{"rev": prof.Rev, "suggested": true}, nil), 403)
	rev0 := prof.Rev
	prof = store.NeedsProfileView{}
	want(t, anna.do("PUT", "/api/needs/profile", map[string]any{"rev": rev0, "suggested": true}, &prof), 200)
	for _, r := range []string{"drums", "gitaar", "bas", "backings", "toetsen"} {
		if !slices.Equal(prof.Profile.Roles[r], store.SuggestNeeds(r)) {
			t.Fatalf("suggested %s: %+v", r, prof.Profile.Roles[r])
		}
	}
	if prof.Rev != rev0+1 || len(prof.Suggest) != 0 {
		t.Fatalf("one revision, nothing left to suggest: %+v", prof)
	}
	want(t, anna.do("PUT", "/api/needs/profile", map[string]any{"rev": prof.Rev, "suggested": true}, nil), 400)
	// The checklist on Band → Spullen: the next rehearsals with their lists.
	var up []store.NeedsView
	want(t, anna.do("GET", "/api/needs/upcoming", nil, &up), 200)
	if len(up) != 1 || up[0].Event != ev.ID || len(up[0].Lines) == 0 {
		t.Fatalf("upcoming %+v", up)
	}
	want(t, ivo.do("GET", "/api/needs/upcoming", nil, nil), 200)
	want(t, fan.do("GET", "/api/needs/upcoming", nil, nil), 403)
	want(t, anna.do("PUT", "/api/needs/profile", map[string]any{"rev": prof.Rev, "role": "zang", "items": []any{map[string]any{"k": "raket"}}}, nil), 400)

	// Brings: each member only their own, and only what their role allows.
	want(t, cas.do("PUT", "/api/needs/brings", map[string]any{"role": "bas", "kinds": []string{"versterker:bas"}}, nil), 200)
	want(t, cas.do("PUT", "/api/needs/brings", map[string]any{"role": "drums", "kinds": []string{"bekkens"}}, nil), 400)
	want(t, bram.do("PUT", "/api/needs/brings", map[string]any{"role": "drums", "kinds": []string{"bekkens", "snare"}}, nil), 200)
	var brings []store.BringRole
	want(t, anna.do("GET", "/api/needs/brings", nil, &brings), 200)
	if len(brings) != 2 || len(brings[0].Brings) != 0 {
		t.Fatalf("Anna sees only her own roles: %+v", brings)
	}

	raw := rawGet(t, anna, path)
	for _, list := range []string{`"lines":null`, `"removed":null`, `"unmapped":null`, `"attendees":null`, `"members":null`, `"for":null`, `"brought":null`} {
		if strings.Contains(raw, list) {
			t.Fatalf("%s in %s", list, raw)
		}
	}
	v = get(anna)
	if l := line(v, "versterker:gitaar"); l.N != 1 || l.Maybe != 1 {
		t.Fatalf("guitar %+v", l)
	}
	if l := line(v, "mic:zang"); l.N != 2 || l.Maybe != 1 {
		t.Fatalf("mics %+v", l)
	}
	if l := line(v, "versterker:bas"); l.Ask != 0 || len(l.Brought) != 1 || l.Brought[0].Name != "Cas" {
		t.Fatalf("bass %+v", l)
	}
	if l := line(v, "drumstel"); !slices.Equal(l.Without, []string{"bekkens", "snare"}) {
		t.Fatalf("kit %+v", l)
	}

	// Per-evening changes: lid only, on the evening's rev.
	put := func(c *client, rev int64, op map[string]any, status int) store.NeedsView {
		t.Helper()
		var out struct {
			store.NeedsView
			Current store.NeedsView `json:"current"`
		}
		want(t, c.do("PUT", path, map[string]any{"rev": rev, "op": op}, &out), status)
		if status == 409 {
			return out.Current
		}
		return out.NeedsView
	}
	put(ivo, 0, map[string]any{"op": "remove", "key": "di"}, 403)
	v = put(anna, 0, map[string]any{"op": "extra", "item": map[string]any{"k": "overig", "l": "Congas"}, "member": meID(dewi)}, 200)
	if v.Rev != 1 {
		t.Fatal(v.Rev)
	}
	// Another device on the old rev gets 409 and the newer list.
	if cur := put(bram, 0, map[string]any{"op": "remove", "key": "standaard:toetsen"}, 409); cur.Rev != 1 || len(cur.Changes.Extras) != 1 {
		t.Fatalf("stale %+v", cur.Changes)
	}
	v = put(bram, 1, map[string]any{"op": "remove", "key": "standaard:toetsen"}, 200)
	put(anna, v.Rev, map[string]any{"op": "who", "key": "di", "member": meID(noor)}, 400)
	if len(v.Removed) != 1 || v.Rev != 2 {
		t.Fatalf("removed %+v", v.Removed)
	}

	// Asking the room, then a changed answer shows the difference.
	want(t, ivo.do("POST", path+"/asked", map[string]any{"text": "x"}, nil), 403)
	want(t, anna.do("POST", path+"/asked", map[string]any{"text": "Repetitie, 4 personen. Graag aanwezig: 1 gitaarversterker."}, &v), 200)
	if v.Asked == nil || v.Asked.Name != "Anna" || len(v.Diff) != 0 {
		t.Fatalf("asked %+v", v.Asked)
	}
	answer(anna, "niet")
	v = get(cas)
	if strings.Join(v.Diff, "; ") != "1 gitaarversterker minder; 1 zangmicrofoon op de PA minder" {
		t.Fatalf("diff %v", v.Diff)
	}
	answer(anna, "kan")

	// The next rehearsal starts from this one (answer 6).
	var next store.Event
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 10).Format(time.DateOnly), "part": "avond", "kind": "repetitie"}, &next), 201)
	var nv store.NeedsView
	want(t, anna.do("GET", "/api/planner/events/"+itoa(next.ID)+"/needs", nil, &nv), 200)
	if nv.Carried == nil || nv.Carried.Event != ev.ID || nv.Rev != 0 || len(nv.Changes.Extras) != 1 || nv.Changes.Extras[0].Who != 0 || len(nv.Changes.Removed) != 1 {
		t.Fatalf("carried %+v", nv)
	}
	// Gigs start without rehearsal overrides or shared room bookings.
	var gig store.Event
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "middag", "kind": "optreden", "state": "bevestigd"}, &gig), 201)
	gigPath := "/api/planner/events/" + itoa(gig.ID) + "/needs"
	var gv store.NeedsView
	want(t, anna.do("GET", gigPath, nil, &gv), 200)
	if !gv.Gig || v.Gig || gv.Carried != nil || len(gv.Changes.Extras) > 0 {
		t.Fatal("rehearsal data copied to a gig")
	}
	want(t, noor.do("GET", gigPath, nil, nil), 404)
	want(t, fan.do("GET", gigPath, nil, nil), 403)
	add := map[string]any{"rev": 0, "op": map[string]any{"op": "extra", "item": map[string]any{"k": "monitor", "n": 3}}}
	want(t, anna.do("PUT", gigPath, add, &gv), 200)
	want(t, anna.do("PUT", gigPath, add, nil), 409)
	want(t, ivo.do("PUT", gigPath, add, nil), 403)
	var mk string
	for _, l := range gv.Lines {
		if l.K == "monitor" && l.N == 3 {
			mk = l.Key
		}
	}
	if mk == "" {
		t.Fatalf("missing extra: %+v", gv.Lines)
	}
	want(t, anna.do("PUT", gigPath, map[string]any{"rev": gv.Rev, "op": map[string]any{"op": "room", "key": mk, "state": "heeft"}}, &gv), 200)
	want(t, anna.do("PUT", gigPath, map[string]any{"rev": gv.Rev, "op": map[string]any{"op": "extra", "item": map[string]any{"k": "overig", "l": "Eva privé"}, "member": meID(eva)}}, &gv), 200)
	summary, err := st.GigEquipment(ctx, ws, gig.ID)
	if err != nil || !slices.Contains(summary, store.GigGearLine{Label: "monitors", N: 3, Room: 3, Open: 0}) || !slices.Contains(summary, store.GigGearLine{Label: "overig", N: 1}) {
		t.Fatalf("limited gear projection: %+v %v", summary, err)
	}
	// One gig line can have a partial venue commitment and a named
	// carrier. Check both the band response and the narrow crew projection.
	split := map[string]any{"op": "split", "key": mk, "n": 3, "room_n": 1, "brought_n": 1, "member": meID(eva)}
	put(anna, get(anna).Rev, split, 400)
	save := map[string]any{"rev": gv.Rev, "op": split}
	want(t, ivo.do("PUT", gigPath, save, nil), 403)
	split["member"] = meID(noor)
	want(t, anna.do("PUT", gigPath, save, nil), 400)
	split["member"] = meID(eva)
	gv = store.NeedsView{}
	want(t, anna.do("PUT", gigPath, save, &gv), 200)
	want(t, bram.do("PUT", gigPath, save, nil), 409)
	if l := line(gv, mk); l.N != 3 || l.BrN != 1 || l.RoomHas != 1 || l.Open != 1 || len(l.Brought) != 1 || l.Brought[0].ID != meID(eva) || l.Room != "deels" {
		t.Fatalf("gig split: %+v", l)
	}
	for _, it := range []store.NeedItem{{K: "overig", L: "second private label", N: 2}, {K: "monitor"}, {K: "stroom"}, {K: "stroom"}} {
		want(t, anna.do("PUT", gigPath, map[string]any{"rev": gv.Rev, "op": map[string]any{"op": "extra", "item": it}}, &gv), 200)
	}
	summary, err = st.GigEquipment(ctx, ws, gig.ID)
	expected := []store.GigGearLine{{Label: "monitors", N: 4, Room: 1, Open: 2}, {Label: "stekkerdozen", N: 2, Open: 2}, {Label: "overig", N: 3, Open: 2}}
	if err != nil || !slices.Equal(summary, expected) {
		t.Fatalf("canonical crew summary: %+v %v", summary, err)
	}
	if _, err := st.GigEquipment(ctx, ws2, gig.ID); err != store.ErrNotFound {
		t.Fatal(err)
	}
	if _, err := st.GigEquipment(ctx, ws, ev.ID); err != store.ErrNotFound {
		t.Fatal(err)
	}

	// A shared room: one list for the room, every band in it sees and edits it.
	var room store.Room
	want(t, anna.do("POST", "/api/rooms", map[string]any{"name": "De Kelder"}, &room), 201)
	want(t, anna.do("POST", "/api/rooms/"+itoa(room.ID)+"/bookings", map[string]any{"day": day, "start": "19:00", "until": "22:00", "note": "sleutel bij Cas"}, nil), 201)
	gear := []map[string]any{{"k": "versterker:gitaar", "n": 2}, {"k": "mic:zang", "n": 1}}
	want(t, ivo.do("PUT", "/api/rooms/"+itoa(room.ID)+"/gear", map[string]any{"rev": room.GearRev, "gear": gear}, nil), 403)
	want(t, noor.do("PUT", "/api/rooms/"+itoa(room.ID)+"/gear", map[string]any{"rev": room.GearRev, "gear": gear}, nil), 404)
	want(t, anna.do("PUT", "/api/rooms/"+itoa(room.ID)+"/gear", map[string]any{"rev": room.GearRev, "gear": gear}, &room), 200)
	want(t, anna.do("GET", gigPath, nil, &gv), 200)
	if gv.Room != nil {
		t.Fatal("gig reused the rehearsal room")
	}
	want(t, bram.do("PUT", "/api/rooms/"+itoa(room.ID)+"/gear", map[string]any{"rev": room.GearRev - 1, "gear": gear}, nil), 409)
	v = get(anna)
	if v.Room == nil || v.Room.Name != "De Kelder" || line(v, "versterker:gitaar").Room != "heeft" || line(v, "mic:zang").Room != "deels" || line(v, "mic:zang").Open != 1 {
		t.Fatalf("room %+v %+v", v.Room, v.Lines)
	}
	var code struct{ Code string }
	want(t, anna.do("POST", "/api/rooms/"+itoa(room.ID)+"/code", nil, &code), 200)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`) // joining needs an established account
	want(t, noor.do("POST", "/api/rooms/join", map[string]any{"code": code.Code}, nil), 200)
	var seen store.Room
	want(t, noor.do("GET", "/api/rooms/"+itoa(room.ID)+"?from="+day+"&to="+day, nil, &seen), 200)
	if len(seen.Gear) != 2 || seen.Gear[0].N != 2 {
		t.Fatalf("shared list %+v", seen.Gear)
	}
	raw = rawGet(t, noor, "/api/rooms/"+itoa(room.ID)+"?from="+day+"&to="+day)
	for _, private := range []string{"Congas", "Cas", "Dewi", "sleutel", "zangmicrofoon"} {
		if strings.Contains(raw, private) {
			t.Fatalf("other band sees %q: %s", private, raw)
		}
	}
	want(t, noor.do("PUT", "/api/rooms/"+itoa(room.ID)+"/gear", map[string]any{"rev": seen.GearRev, "gear": append(gear, map[string]any{"k": "drumstel"})}, nil), 200)
	if l := line(get(anna), "drumstel"); l.Room != "heeft" {
		t.Fatalf("room edit by the other band %+v", l)
	}
	want(t, noor.do("GET", path, nil, nil), 404)

	// Nothing of the list reaches the calendar feed.
	var feed struct{ Path string }
	want(t, anna.do("POST", "/api/planner/feed", nil, &feed), 200)
	ics := rawGet(t, newClient(t, ts.URL), feed.Path)
	if !strings.Contains(ics, "BEGIN:VEVENT") || strings.Contains(ics, "Congas") || strings.Contains(ics, "versterker") || strings.Contains(ics, "Gevraagd") {
		t.Fatalf("feed leaks: %s", ics)
	}

	// Vandaag: the one who asked has the open lines as a task.
	var tasks []store.NeedsTask
	want(t, anna.do("GET", "/api/needs/tasks", nil, &tasks), 200)
	if len(tasks) != 1 || tasks[0].Event != ev.ID || tasks[0].Open == 0 {
		t.Fatalf("tasks %+v", tasks)
	}
	want(t, bram.do("GET", "/api/needs/tasks", nil, &tasks), 200)
	if len(tasks) != 0 {
		t.Fatalf("Bram did not ask: %+v", tasks)
	}
}

func rawGet(t *testing.T, c *client, path string) string {
	t.Helper()
	req, _ := http.NewRequest("GET", c.url+path, nil)
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return string(b)
}

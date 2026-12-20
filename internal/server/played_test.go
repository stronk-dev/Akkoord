package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type songRef struct {
	ID  int64
	Rev int64
}

func TestPlayedLog(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var s1, s2, sx songRef
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Zomerregen\nArtist: De Testband\nKey: Am\n[V]\nAm\nla\n"}, &s1)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Winterzon\n"}, &s2)
	x.do("POST", "/api/songs", map[string]string{"body": "Title: Elders\n"}, &sx)
	var sl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Café de Zon", "items": []map[string]any{{"song": s1.ID}}}, &sl)

	body := map[string]any{"day": "2026-12-20", "kind": "optreden", "place": "Utrecht", "note": "geluid was matig\nencore: Winterzon", "setlist": sl.ID,
		"items": []map[string]any{{"song": s1.ID, "transpose": -2, "capo": 3}, {"song": s2.ID}}}
	var p store.Played
	if code := a.do("POST", "/api/played", body, &p); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if p.Day != "2026-12-20" || p.Kind != "optreden" || p.SetlistName != "Café de Zon" || p.CreatedBy != "Anna" || len(p.Items) != 2 ||
		p.Items[0].Title != "Zomerregen" || p.Items[0].Key != "Am" || p.Items[0].Revision != s1.Rev || p.Items[0].Transpose != -2 ||
		p.Items[0].Capo == nil || *p.Items[0].Capo != 3 || p.Items[1].Capo != nil {
		t.Fatalf("entry = %+v", p)
	}
	path := "/api/played/" + itoa(p.ID)

	// Rename the song, rename and delete the setlist, delete the other song:
	// the entry keeps what was played.
	b.do("PUT", "/api/songs/"+itoa(s1.ID), map[string]any{"body": "Title: Herfstregen\n", "base": s1.Rev}, nil)
	var cur struct{ Rev int64 }
	a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &cur)
	a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"name": "Anders", "items": []any{}, "rev": cur.Rev}, nil)
	a.do("DELETE", "/api/setlists/"+itoa(sl.ID), nil, nil)
	if code := a.do("DELETE", "/api/songs/"+itoa(s2.ID), nil, nil); code != 204 {
		t.Fatalf("delete song = %d", code)
	}
	var got store.Played
	if code := b.do("GET", path, nil, &got); code != 200 || got.Items[0].Title != "Zomerregen" || got.Items[0].Revision != s1.Rev ||
		got.Items[1].Title != "Winterzon" || got.SetlistName != "Café de Zon" || got.Setlist != 0 {
		t.Fatalf("after edits = %d %+v", code, got)
	}

	// Editing the entry (new date, a reorder) keeps the frozen snapshot, even
	// for the deleted song; a new song is frozen as it is now.
	var s3 songRef
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Lente\n"}, &s3)
	upd := map[string]any{"day": "2026-12-21", "kind": "optreden", "rev": got.Rev,
		"items": []map[string]any{{"song": s2.ID}, {"song": s1.ID}, {"song": s3.ID}}}
	var p2 store.Played
	if code := b.do("PUT", path, upd, &p2); code != 200 || p2.Day != "2026-12-21" || p2.Items[0].Title != "Winterzon" ||
		p2.Items[1].Title != "Zomerregen" || p2.Items[2].Title != "Lente" || p2.SetlistName != "Café de Zon" || p2.Rev != got.Rev+1 {
		t.Fatalf("put = %d %+v", code, p2)
	}
	var conflict struct{ Current store.Played }
	if code := a.do("PUT", path, upd, &conflict); code != 409 || conflict.Current.Rev != p2.Rev {
		t.Fatalf("stale put = %d %+v", code, conflict)
	}
	// A deleted song can't be newly added.
	if code := a.do("POST", "/api/played", map[string]any{"day": "2026-12-22", "kind": "repetitie", "items": []map[string]any{{"song": s2.ID}}}, nil); code != 400 {
		t.Fatalf("deleted song = %d", code)
	}

	// Filters.
	a.do("POST", "/api/played", map[string]any{"day": "2026-11-01", "kind": "repetitie", "items": []map[string]any{{"song": s3.ID}}}, nil)
	var list []store.Played
	if code := a.do("GET", "/api/played", nil, &list); code != 200 || len(list) != 2 || list[0].Day != "2026-12-21" {
		t.Fatalf("list = %d %+v", code, list)
	}
	a.do("GET", "/api/played?song="+itoa(s1.ID), nil, &list)
	if len(list) != 1 || list[0].ID != p.ID {
		t.Fatalf("by song = %+v", list)
	}
	a.do("GET", "/api/played?from=2026-11-01&to=2026-11-30", nil, &list)
	if len(list) != 1 || list[0].Kind != "repetitie" {
		t.Fatalf("by date = %+v", list)
	}
	if code := a.do("GET", "/api/played?from=gisteren", nil, nil); code != 400 {
		t.Fatalf("bad from = %d", code)
	}

	// Other band: nothing visible, nothing reachable, can't reference our songs.
	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("other band GET = %d", code)
	}
	x.do("GET", "/api/played", nil, &list)
	if len(list) != 0 {
		t.Fatalf("other band list = %+v", list)
	}
	if code := x.do("DELETE", path, nil, nil); code != 404 {
		t.Fatalf("other band DELETE = %d", code)
	}
	if code := x.do("PUT", path, upd, nil); code != 404 {
		t.Fatalf("other band PUT = %d", code)
	}
	if code := x.do("POST", "/api/played", map[string]any{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": s1.ID}}}, nil); code != 400 {
		t.Fatalf("other band's song = %d", code)
	}
	if code := a.do("POST", "/api/played", map[string]any{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": sx.ID}}}, nil); code != 400 {
		t.Fatalf("song of another band = %d", code)
	}

	// Validation.
	for _, bad := range []map[string]any{
		{"day": "20-12-2026", "kind": "optreden", "items": []map[string]any{{"song": s1.ID}}},
		{"day": "2026-12-20", "kind": "feest", "items": []map[string]any{{"song": s1.ID}}},
		{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{}},
		{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": 0}}},
		{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": 0, "title": "  "}}},
		{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": -1, "title": "X"}}},
		{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": s1.ID, "transpose": 12}}},
		{"day": "2026-12-20", "kind": "optreden", "items": []map[string]any{{"song": s1.ID, "capo": 13}}},
		{"day": "2026-12-20", "kind": "optreden", "setlist": 9999, "items": []map[string]any{{"song": s1.ID}}},
		{"day": "2026-12-20", "kind": "optreden", "event": 9999, "items": []map[string]any{{"song": s1.ID}}},
	} {
		if code := a.do("POST", "/api/played", bad, nil); code != 400 {
			t.Errorf("bad %v = %d", bad, code)
		}
	}
	if code := a.do("PUT", path, map[string]any{"day": "2026-12-21", "kind": "optreden", "items": []map[string]any{{"song": s1.ID}}}, nil); code != 400 {
		t.Fatalf("put without rev = %d", code)
	}

	// Linked to a planner event.
	var ev struct{ ID int64 }
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-27", "part": "avond", "kind": "optreden"}, &ev)
	var pe store.Played
	if code := a.do("POST", "/api/played", map[string]any{"day": "2026-12-27", "kind": "optreden", "event": ev.ID, "items": []map[string]any{{"song": s1.ID}}}, &pe); code != 201 || pe.Event != ev.ID || pe.Items[0].Title != "Herfstregen" {
		t.Fatalf("with event = %d %+v", code, pe)
	}

	// Delete.
	if code := b.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if code := b.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("after delete = %d", code)
	}
}

func TestPlayedPerformance(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	x, fan := joined(t, ts, st, ws2, "X"), joined(t, ts, st, ws, "Fan")
	setTierDB(t, st, fan, store.TierAanhang)

	var s songRef
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Eerste licht\n"}, &s), 201)
	const private = "Alleen voor Anna"
	want(t, a.do("POST", "/api/practice/work", map[string]any{"song": s.ID, "note": private}, nil), 201)
	detail := store.Performance{Note: "Drums vielen mooi in", Segue: "door"}
	loose := store.Performance{Note: "Vaker spelen"}
	// An older client still sends the removed energy field: it is ignored,
	// even with a value the old check refused.
	body := map[string]any{"day": "2026-12-05", "kind": "optreden", "items": []map[string]any{
		{"song": s.ID}, {"song": s.ID, "performance": map[string]any{"note": detail.Note, "energy": "voluit", "segue": detail.Segue}},
		{"title": "Nog eens", "performance": map[string]any{"note": loose.Note, "energy": "extra"}},
	}}
	var p store.Played
	want(t, a.do("POST", "/api/played", body, &p), 201)
	path := "/api/played/" + itoa(p.ID)
	want(t, x.do("GET", path, nil, nil), 404)
	want(t, fan.do("GET", path, nil, nil), 403)
	want(t, fan.do("GET", "/api/played", nil, nil), 403)

	// A pre-upgrade editor, even with the right rev, cannot strip annotations.
	body["rev"] = p.Rev
	body["items"] = []map[string]any{{"song": s.ID}}
	want(t, b.do("PUT", path, body, nil), 409)
	want(t, b.do("DELETE", path, nil, nil), 409)
	want(t, b.do("DELETE", path+"?rev=oops", nil, nil), 409)
	for _, bad := range []store.Performance{{Note: strings.Repeat("é", 301)}, {Segue: "stop"}} {
		body["items"] = []map[string]any{{"song": s.ID, "performance": bad}}
		want(t, b.do("POST", "/api/played", body, nil), 400)
	}

	// Adopt, rename, then save an evening edit. No drift across repeats
	// or into the library, and no loss of the loose song's observations.
	var adopted struct{ Entry store.Played }
	want(t, b.do("POST", path+"/adopt", map[string]string{"title": "Nog eens"}, &adopted), 200)
	want(t, b.do("PUT", "/api/songs/"+itoa(s.ID), map[string]any{"base": s.Rev, "body": "Title: Andere titel\n"}, nil), 200)
	body["reviewed_performance"] = true
	body["items"] = adopted.Entry.Items
	body["place"] = "Delft"
	want(t, a.do("PUT", path, body, nil), 409)
	body["rev"] = adopted.Entry.Rev
	want(t, a.do("PUT", path, body, nil), 200)
	var got store.Played
	want(t, b.do("GET", path, nil, &got), 200)
	if len(got.Items) != 3 || got.Items[0].Performance != (store.Performance{}) ||
		got.Items[1].Title != "Eerste licht" || got.Items[1].Revision != s.Rev || got.Items[1].Performance != detail ||
		got.Items[2].Song == 0 || got.Items[2].Performance != loose {
		t.Fatalf("changed performance: %+v", got.Items)
	}

	export, err := st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	all, err := json.Marshal([]any{export.Docs, got})
	if err != nil || strings.Contains(string(all), private) {
		t.Fatalf("practice note leaked or marshal failed: %v", err)
	}
	raw, err := json.Marshal(export.Docs["played"])
	var logs []struct{ Songs []store.PlayedItem }
	if err != nil || json.Unmarshal(raw, &logs) != nil || len(logs) != 1 || len(logs[0].Songs) != 3 ||
		logs[0].Songs[0].Performance != (store.Performance{}) || logs[0].Songs[1].Performance != detail ||
		logs[0].Songs[2].Performance != loose {
		t.Fatalf("played export: %s", raw)
	}
	if strings.Contains(string(raw), "energy") || strings.Contains(string(all), "energy") {
		t.Fatalf("energy still exported: %s", raw)
	}

	want(t, b.do("DELETE", path+"?rev="+itoa(p.Rev), nil, nil), 409)
	want(t, b.do("DELETE", path+"?rev="+itoa(got.Rev), nil, nil), 204)
}

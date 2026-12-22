package server

import (
	"context"
	"encoding/json"
	"testing"
)

// Deel dit nummer: the band's song reaches the other members' pages and the
// sender's other device, never another band, and the sender hears who.
func TestSongChoice(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	var song, other struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Zeewind\n\n[Intro]\nG D\n"}, &song), 201)
	want(t, x.do("POST", "/api/songs", map[string]string{"body": "Title: Elders\n"}, &other), 201)

	// Nobody else has Akkoord open: the sender hears so.
	var alone struct {
		Members []string `json:"members"`
		Devices int      `json:"devices"`
		Title   string   `json:"title"`
	}
	if code := a.do("POST", "/api/live?client=phoneA", map[string]any{"data": map[string]any{"kind": "song-share", "song": song.ID}}, &alone); code != 200 || len(alone.Members) != 0 || alone.Devices != 0 || alone.Title != "Zeewind" {
		t.Fatalf("alone = %d %+v", code, alone)
	}

	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	tab, tclose := stream(t, a, "tabletA")
	defer tclose()
	xch, xclose := stream(t, x, "pageX")
	defer xclose()
	next(t, bch, "presence")
	next(t, tab, "presence")

	type obj = map[string]any
	share := func(id int64, version int64) (int, struct {
		Members []string `json:"members"`
		Devices int      `json:"devices"`
	}) {
		var out struct {
			Members []string `json:"members"`
			Devices int      `json:"devices"`
		}
		code := a.do("POST", "/api/live?client=phoneA", obj{"data": obj{"kind": "song-share", "song": id, "version": version, "title": "not trusted"}}, &out)
		return code, out
	}
	code, out := share(song.ID, 0)
	if code != 200 || len(out.Members) != 1 || out.Members[0] != "Bas" || out.Devices != 1 {
		t.Fatalf("share = %d %+v", code, out)
	}
	for _, ch := range []<-chan liveEvent{bch, tab} {
		ev, ok := next(t, ch, "relay")
		var d songChoice
		json.Unmarshal(ev.Data, &d)
		if !ok || ev.Topic != "song-share" || ev.By != "Anna" || ev.Client != "phoneA" || d.Song != song.ID || d.Title != "Zeewind" || d.Kind != "" {
			t.Fatalf("relay = %+v %+v", ev, d)
		}
	}
	if ev, ok := next(t, xch, "relay"); ok {
		t.Fatalf("other band got %+v", ev)
	}
	// Another band's song, a missing one, a version that is not this song's: refused, nothing sent.
	for _, bad := range [][2]int64{{other.ID, 0}, {song.ID + 99, 0}, {song.ID, other.ID}, {0, 0}} {
		if code, _ := share(bad[0], bad[1]); code != 404 && code != 400 {
			t.Fatalf("share %v = %d", bad, code)
		}
	}
	if ev, ok := next(t, bch, "relay"); ok {
		t.Fatalf("refused share relayed: %+v", ev)
	}
}

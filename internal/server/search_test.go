package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

type searchRes struct {
	Groups []struct {
		Kind string
		Hits []struct {
			Kind, Band, Title, Href string
			Facts                   []struct{ K, T string }
			Hitl                    *struct {
				K string
				A map[string]string
			}
			Event *struct{ Kind, Place, Day, Time, Note string }
			ID    int64
			T     *float64
			Take  bool
		}
	}
}

func searchFor(t *testing.T, c *client, q string) (searchRes, string) {
	t.Helper()
	var res searchRes
	code, body, _ := c.raw("GET", "/api/search?q="+strings.ReplaceAll(q, " ", "+"), nil, nil)
	if code != 200 {
		t.Fatalf("search %q = %d %s", q, code, body)
	}
	var groups struct{ Groups json.RawMessage }
	json.Unmarshal(body, &res)
	json.Unmarshal(body, &groups) // the results only (the answer also echoes q)
	return res, string(groups.Groups)
}

func (r searchRes) kinds(kind string) int {
	for _, g := range r.Groups {
		if g.Kind == kind {
			return len(g.Hits)
		}
	}
	return 0
}

// Global search finds what the member may see and nothing else: never a
// private round (its name, chapters, markers or comments), not even for its
// uploader; never another band's items; never a conversation the member
// cannot read. Song text is found for members.
func TestSearchPrivacy(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	ws2, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	cor := joined(t, ts, st, ws1, "Cor")
	x := joined(t, ts, st, ws2, "Xander")

	mkSong(t, a, "Title: Havenlicht\nArtist: Wij\n\n[Couplet]\nG Em\nhet zoutwater komt binnen\n")
	mkSong(t, x, "Title: Vreemdlied\n\n[Intro]\nC\nzoutwater van hen\n")

	var ev struct{ ID int64 }
	if a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-12", "part": "avond", "kind": "repetitie", "place": "Studio Vlinder"}, &ev) != 201 {
		t.Fatal("event setup")
	}
	results, _ := searchFor(t, b, "vlinder")
	if results.kinds("event") != 1 || results.Groups[0].Hits[0].Href != "/planner/2026-12?event="+itoa(ev.ID) {
		t.Fatalf("search should open the actual appointment: %+v", results)
	}

	if label := results.Groups[0].Hits[0].Event; label == nil || label.Kind != "repetitie" || label.Place != "Studio Vlinder" || label.Day != "2026-12-12" || label.Time != "avond" {
		t.Fatalf("missing appointment label facts: %+v", label)
	}

	// A recording shared with the band, with a marker and a timed comment.
	rec, _ := recWithSong(t, a)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev,
		"chapters": []any{map[string]any{"id": rec.Chapters[0].ID, "start": 30, "end": 200, "title": "Een", "marks": []any{map[string]any{"t": 92, "label": "gitaarsolo"}}},
			map[string]any{"id": rec.Chapters[1].ID, "start": 250, "end": 400, "title": "Twee"}}}
	if code := a.do("PUT", "/api/recordings/"+itoa(rec.ID), edit, &rec); code != 200 {
		t.Fatalf("marker = %d", code)
	}
	if code := b.do("POST", "/api/recordings/"+itoa(rec.ID)+"/comments", map[string]any{"at": 120.0, "body": "wat een basloopje"}, nil); code != 201 {
		t.Fatalf("comment = %d", code)
	}

	// Anna's private round: a name, a chapter, a marker and a comment of its own.
	data := fakeMP3(1000)
	var src recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Geheimsessie", "day": "2026-12-13", "size": len(data)}, &src)
	chunk(a, src.ID, 0, data)
	a.do("POST", "/api/recordings/"+itoa(src.ID)+"/complete", nil, &src)
	pe := map[string]any{"name": "Geheimsessie", "day": "2026-12-13", "state": "draft", "duration": 600.0, "rev": src.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Geheimnummer", "marks": []any{map[string]any{"t": 50, "label": "geheimsolo"}}}}}
	if code := a.do("PUT", "/api/recordings/"+itoa(src.ID), pe, &src); code != 200 {
		t.Fatalf("private edit = %d", code)
	}
	if code := a.do("POST", "/api/recordings/"+itoa(src.ID)+"/comments", map[string]any{"at": 20.0, "body": "geheimopmerking"}, nil); code != 201 {
		t.Fatalf("private comment = %d", code)
	}

	// A private channel of Anna and Cor (not Bas), and a band channel message.
	var priv struct{ ID int64 }
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Annas hoek", "people": []int64{meID(cor)}}, &priv); code != 201 && code != 200 {
		t.Fatalf("private channel = %d", code)
	}
	post(t, a, priv.ID, map[string]any{"text": "verborgenwoord hier"})
	post(t, a, channel(t, a, "Algemeen").ID, map[string]any{"text": "wie neemt de capodaster mee"})

	// Lyrics are found for members, as "in de tekst" (search.inText); never another band's song.
	res, raw := searchFor(t, b, "zoutwater")
	if res.kinds("song") != 1 || !strings.Contains(raw, "Havenlicht") || !strings.Contains(raw, `"k":"search.inText"`) || strings.Contains(raw, "Vreemdlied") {
		t.Fatalf("lyrics search = %s", raw)
	}
	if _, raw := searchFor(t, x, "Havenlicht"); strings.Contains(raw, "Havenlicht") {
		t.Fatalf("another band finds our song: %s", raw)
	}
	// The band recording by marker (with its time) and by comment.
	res, raw = searchFor(t, b, "gitaarsolo")
	if res.kinds("recording") != 1 || !strings.Contains(raw, "?t=92") || !strings.Contains(raw, `{"k":"search.marker","a":{"at":"1:32","label":"gitaarsolo"}}`) {
		t.Fatalf("marker search = %s", raw)
	}
	if res, raw = searchFor(t, a, "basloopje"); res.kinds("recording") != 1 || !strings.Contains(raw, `"k":"search.commentAt","a":{"at":"2:00"`) {
		t.Fatalf("comment search = %s", raw)
	}
	// The private round: not by name, chapter, marker or comment; not for its uploader either.
	for _, who := range []*client{a, b} {
		for _, q := range []string{"Geheimsessie", "Geheimnummer", "geheimsolo", "geheimopmerking", "2026-12-13"} {
			if _, raw := searchFor(t, who, q); strings.Contains(raw, `"kind":"recording"`) || strings.Contains(raw, "Geheim") || strings.Contains(raw, "/opnames/"+itoa(src.ID)) {
				t.Fatalf("private round found by %q: %s", q, raw)
			}
		}
	}
	// Conversations: Bas finds the band channel, not Anna's private one.
	if res, raw = searchFor(t, b, "capodaster"); res.kinds("conv") != 1 || !strings.Contains(raw, "Algemeen") {
		t.Fatalf("message search = %s", raw)
	}
	if _, raw = searchFor(t, b, "verborgenwoord"); strings.Contains(raw, "Annas hoek") || strings.Contains(raw, "verborgen") {
		t.Fatalf("private channel leaked: %s", raw)
	}
	if res, _ = searchFor(t, a, "verborgenwoord"); res.kinds("conv") != 1 {
		t.Fatal("Anna does not find her own channel")
	}
	// LIKE wildcards are literal; one letter searches nothing.
	if res, _ = searchFor(t, b, "%%"); len(res.Groups) != 0 {
		t.Fatalf("%%%% matched: %+v", res)
	}
	if res, _ = searchFor(t, b, "e"); len(res.Groups) != 0 {
		t.Fatalf("one letter searched: %+v", res)
	}
	if code := b.do("GET", "/api/search?q=een&kind=nope", nil, nil); code != 400 {
		t.Fatalf("unknown kind = %d", code)
	}
}

func TestSearchBands(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	first, _ := st.CreateWorkspace(ctx, "Koper")
	second, _ := st.CreateWorkspace(ctx, "Strijkers")
	a := joined(t, ts, st, first, "Noor")
	firstSong, _ := mkSong(t, a, "Title: Zomerregen\n\n[Intro]\nA D\n")
	want(t, joinWith(t, a, st, second, "Noor B."), 200)
	b := joined(t, ts, st, second, "Trompettist")
	secondSong, _ := mkSong(t, b, "Title: Zomerregen\n\n[Intro]\nA D\nOp het schelpenstrand\n")
	id := meIDin(a, "strijkers")
	other := meID(b)
	search := func(q string) searchRes {
		t.Helper()
		var hits searchRes
		want(t, a.do("GET", "/api/b/koper/search?q="+q, nil, &hits), 200)
		return hits
	}
	songs := search("zomerregen")
	if songs.kinds("song") != 2 {
		t.Fatalf("expected both songs: %+v", songs)
	}
	hits := songs.Groups[0].Hits
	if hits[0].Band != "Koper" || hits[0].Href != "/liedjes/"+itoa(firstSong) || hits[1].Band != "Strijkers" || hits[1].Href != "/b/strijkers/liedjes/"+itoa(secondSong) {
		t.Fatalf("unlabelled or misrouted songs: %+v", hits)
	}
	if meID(a) != meIDin(a, "koper") {
		t.Fatal("search switched the session's active band")
	}
	if h := search("trompettist&kind=member"); h.kinds("member") != 1 || h.Groups[0].Hits[0].Href != "/b/strijkers/band/leden?lid="+itoa(other) {
		t.Fatalf("member destination: %+v", h)
	}
	for _, private := range []bool{false, true} {
		want(t, b.do("POST", "/api/sheets", map[string]any{"name": map[bool]string{true: "Persoonlijk", false: "Schema"}[private], "personal": private,
			"chords": []Grip{{N: "Cm7", B: 1}, {N: "Cm7", B: 2}, {N: "CM7", B: 3}}}, nil), 201)
	}
	if h := search("cm7&kind=chord"); h.kinds("chord") != 1 || h.Groups[0].Hits[0].Title != "Schema" || len(h.Groups[0].Hits[0].Facts) != 1 || h.Groups[0].Hits[0].Facts[0].T != "Cm7" ||
		!strings.HasPrefix(h.Groups[0].Hits[0].Href, "/b/strijkers/grepen?collectie=") {
		t.Fatalf("saved chord: %+v", h)
	}
	if search("persoonlijk&kind=collectie").kinds("collectie") != 0 {
		t.Fatal("another member's personal collection matched")
	}
	if h, _ := searchFor(t, b, "Cm7"); h.kinds("chord") != 2 {
		t.Fatalf("owner should see personal and band grips: %+v", h)
	}
	exec := func(set string) {
		t.Helper()
		if _, err := st.DB.Exec("UPDATE members SET "+set+" WHERE id=?", id); err != nil {
			t.Fatal(err)
		}
	}
	exec("tier='invaller'")
	if h := search("schelpenstrand"); h.kinds("song") != 1 {
		t.Fatalf("active replacement cannot find lyrics: %+v", h)
	}
	for _, state := range []string{"invaller_until='2001-01-01'", "tier='aanhang'", "tier='wacht'", "tier='lid',removed_at=unixepoch()"} {
		exec(state)
		for _, q := range []string{"schelpenstrand", "trompettist", "Cm7"} {
			if h := search(q + "&workspace=" + itoa(second)); len(h.Groups) > 0 {
				t.Fatalf("%s leaked a match: %+v", state, h)
			}
		}
		if search("Zomerregen").kinds("song") != 1 {
			t.Fatalf("%s: wrong band filter", state)
		}
	}
}

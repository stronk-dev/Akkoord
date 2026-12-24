package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Mapping through alignment (G25 B8): a remark said at a time on a take or on
// the song's original is drawn on the sheet at the lines sung then, once the
// band aligned that source with the sheet; dotted, so it reads as "from
// listening". Without an alignment it keeps no place (a take) or its section
// by the `@` times (the original). The line places follow a later edit.
func TestRemarksMapThroughAlignment(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Kraaien")
	a := joined(t, ts, st, ws, "Noor")
	b := joined(t, ts, st, ws, "Bram")
	body := "Title: Zoutwater\nYouTube: https://www.youtube.com/watch?v=abcdefghijk\n\n[Couplet @0:10]\nAm          F\nDe zee is zout vanavond\nC           G\nik loop alleen naar huis\n"
	song, _ := mkSong(t, a, body)
	path := "/api/songs/" + itoa(song) + "/comments"
	list := func(c *client) remarkList {
		t.Helper()
		var l remarkList
		want(t, c.do("GET", path, nil, &l), 200)
		return l
	}
	res, err := st.DB.Exec(`INSERT INTO recordings(workspace_id,song_id,kind,day,size,state,duration,visibility,shared_at)
		VALUES(?,?,'home','2026-12-17',10,'published',120,'band',1)`, ws, song)
	if err != nil {
		t.Fatal(err)
	}
	rec, _ := res.LastInsertId()
	want(t, a.do("POST", path, map[string]any{"text": "deze 2e stem hier", "role": "Zang 2", "anchor": map[string]any{"kind": "take", "rec": rec, "at": 50, "end": 60}}, nil), 201)
	want(t, a.do("POST", path, map[string]any{"text": "adem hier", "anchor": map[string]any{"kind": "take", "rec": rec, "at": 58}}, nil), 201)
	want(t, a.do("POST", path, map[string]any{"text": "luister naar de hihat", "anchor": map[string]any{"kind": "ref", "link": "yt:abcdefghijk", "at": 21}}, nil), 201)

	// Not aligned: the take's remarks have no place, the original's sits at its section.
	l := list(b)
	if it := l.find(t, "deze 2e stem hier"); it.State != "noplace" || it.Place != nil || it.Role != "Zang 2" {
		t.Fatalf("unaligned take remark: %+v", it)
	}
	if p := l.find(t, "luister naar de hihat").Place; p == nil || p.Shape != "section" || p.Spans[0].Row != 3 {
		t.Fatalf("unaligned original remark: %+v", p)
	}

	// Aligned: the take sings row 5 at 48 and row 7 at 56; the original row 5 at 20.
	apath := "/api/songs/" + itoa(song) + "/alignments"
	items := alignmentItems(t, a, apath)
	take, yt := items["t"+itoa(rec)], items["youtube:abcdefghijk"]
	if take.Source == "" || yt.Source == "" {
		t.Fatalf("sources: %+v", items)
	}
	want(t, a.do("PUT", apath, editAlignment(take, store.AlignmentBlock{Seq: 0, Start: 40, Lines: []float64{48, 56}}), nil), 200)
	want(t, a.do("PUT", apath, editAlignment(yt, store.AlignmentBlock{Seq: 0, Start: 10, Lines: []float64{20, 30}, Ends: []float64{28, 38}}), nil), 200)
	rows := func(it remarkItem) []int {
		var r []int
		if it.Place != nil {
			for _, s := range it.Place.Spans {
				r = append(r, s.Row)
			}
		}
		return r
	}
	l = list(b)
	if it := l.find(t, "deze 2e stem hier"); it.State != "open" || it.Place == nil || it.Place.Shape != "dotted" || len(rows(it)) != 2 || rows(it)[0] != 5 || rows(it)[1] != 7 {
		t.Fatalf("stretch over both lines: %+v", it)
	}
	if it := l.find(t, "adem hier"); it.Place == nil || it.Place.Shape != "dotted" || len(rows(it)) != 1 || rows(it)[0] != 7 {
		t.Fatalf("moment in the second line: %+v", it)
	}
	if it := l.find(t, "luister naar de hihat"); it.Place == nil || it.Place.Shape != "dotted" || len(rows(it)) != 1 || rows(it)[0] != 5 {
		t.Fatalf("original through its alignment: %+v", it)
	}

	// The sheet gains a line above: the places follow the lines.
	var doc struct{ Rev int64 }
	want(t, a.do("GET", "/api/songs/"+itoa(song), nil, &doc), 200)
	edited := strings.Replace(body, "[Couplet @0:10]\n", "[Couplet @0:10]\n(rustig)\n", 1)
	want(t, a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": edited, "base": doc.Rev}, nil), 200)
	if it := list(b).find(t, "deze 2e stem hier"); it.Place == nil || len(rows(it)) != 2 || rows(it)[0] != 6 || rows(it)[1] != 8 {
		t.Fatalf("after an edit: %+v", it)
	}

	// The take page's composer says which part a remark is for (role lanes); a reply and a non-take conversation take none.
	var tc struct{ ID int64 }
	want(t, a.do("POST", "/api/recordings/"+itoa(rec)+"/conv", nil, &tc), 200)
	var drums struct{ ID int64 }
	want(t, b.do("POST", "/api/convs/"+itoa(tc.ID)+"/messages", map[string]any{"text": "stop of doorspelen?", "at": 57, "role": "Drums"}, &drums), 201)
	if it := list(a).find(t, "stop of doorspelen?"); it.Role != "Drums" || it.Place == nil || it.Place.Shape != "dotted" {
		t.Fatalf("a take remark for the drums: %+v", it)
	}
	want(t, a.do("POST", "/api/convs/"+itoa(tc.ID)+"/messages", map[string]any{"text": "stop", "parent": drums.ID, "role": "Drums"}, nil), 400)
	want(t, a.do("POST", "/api/convs/"+itoa(tc.ID)+"/messages", map[string]any{"text": "x", "at": 57, "role": strings.Repeat("r", 41)}, nil), 400)
	var topic struct{ ID int64 }
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Zoutwater", "song": song, "text": "begin"}, &topic), 201)
	want(t, a.do("POST", "/api/convs/"+itoa(topic.ID)+"/messages", map[string]any{"text": "x", "role": "Drums"}, nil), 400)

	// The layer carries rows and times, never the song's words.
	var raw json.RawMessage
	want(t, b.do("GET", path, nil, &raw), 200)
	if strings.Contains(string(raw), "alleen naar huis") {
		t.Fatal("song text in the layer")
	}
}

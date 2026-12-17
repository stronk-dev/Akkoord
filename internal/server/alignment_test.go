package server

import (
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func alignmentItems(t *testing.T, c *client, path string) map[string]store.Alignment {
	t.Helper()
	var list store.AlignmentList
	want(t, c.do("GET", path, nil, &list), 200)
	items := map[string]store.Alignment{}
	for _, a := range list.Items {
		if a.Signature == "" || a.Blocks == nil || a.SongRev <= 0 || items[a.Source].SongRev != 0 {
			t.Fatal("invalid source", a)
		}
		items[a.Source] = a
	}
	return items
}

func editAlignment(a store.Alignment, b ...store.AlignmentBlock) store.AlignmentEdit {
	return store.AlignmentEdit{Source: a.Source, Signature: a.Signature, Rev: a.Rev, SongRev: a.SongRev, Blocks: b}
}

func TestAlignments(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	other, _ := st.CreateWorkspace(t.Context(), "Elders")
	a, b, x := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Pim"), joined(t, ts, st, other, "Mira")
	const body = `Title: Maanlicht
Links: https://youtu.be/0123456789A?t=3
Link: https://open.spotify.com/intl-nl/track/0123456789ABCDEF
Link: https://www.youtube.com/watch?v=0123456789A
Link: https://youtube.com.example.org/watch?v=0123456789A
Order: Vers, Refrein, Brug, Einde

[Vers @0:08]
C
Onder de maan
> Stil
Nog een stap
[Refrein]
Am
Naar het plein
[Brug]
C F
[Einde]
Sterrenlicht
Link: https://youtu.be/0123456789B
`
	if got := store.AlignmentSections(body); !slices.Equal(got, []int{2, 1, 0, 2}) {
		t.Fatal("shape", got)
	}
	if got := store.AlignmentSections("Volgorde: A, B, A\n[A]\nnet begonnen\n[B]\nG D\n"); !slices.Equal(got, []int{1, 0, 1}) {
		t.Fatal(got)
	}
	song, rev := mkSong(t, a, body)
	root := "/api/songs/" + itoa(song)
	path := root + "/alignments"
	items := alignmentItems(t, a, path)
	const yt = "youtube:0123456789A"
	const spotify = "spotify:0123456789ABCDEF"
	if len(items) != 2 || items[yt].Rev != 0 || !items[yt].Writable || items[spotify].SongRev != rev {
		t.Fatal(items)
	}
	want(t, x.do("GET", path, nil, nil), 404)
	edit := editAlignment(items[yt],
		store.AlignmentBlock{Seq: 0, Start: 8, Lines: []float64{8, 18}, Ends: []float64{12, 23.5}},
		store.AlignmentBlock{Seq: 1, Start: 24, Lines: []float64{25}},
		store.AlignmentBlock{Seq: -1, Start: 40},
		store.AlignmentBlock{Seq: 1, Start: 64, Lines: []float64{66}},
		store.AlignmentBlock{Seq: 3, Start: 80, Lines: []float64{-1, 87}, Ends: []float64{-1, 88}},
	)
	want(t, x.do("PUT", path, edit, nil), 404)
	var saved store.Alignment
	want(t, a.do("PUT", path, edit, &saved), 200)
	if saved.Author != "Anna" || saved.Rev != 1 || saved.SongRev != rev || saved.Stale {
		t.Fatal(saved)
	}
	fromBand := alignmentItems(t, b, path)
	if fromBand[yt].Blocks[3].Lines[0] != 66 || fromBand[yt].Blocks[0].Ends[1] != 23.5 || len(fromBand[spotify].Blocks) != 0 {
		t.Fatal(fromBand)
	}
	var conflict struct{ Current store.Alignment }
	want(t, b.do("PUT", path, edit, &conflict), 409)
	if conflict.Current.Rev != 1 || len(conflict.Current.Blocks) != 5 {
		t.Fatal(conflict)
	}
	edit.Rev = 1
	edit.Blocks[0].Start = 7.5
	want(t, b.do("PUT", path, edit, &saved), 200)
	history := path + "/history?source=" + url.QueryEscape(yt)
	var h store.AlignmentList
	want(t, a.do("GET", history, nil, &h), 200)
	if len(h.Items) != 2 || h.Items[0].Author != "Pim" || h.Items[1].Blocks[0].Start != 8 {
		t.Fatal(h)
	}
	var fork store.Version
	want(t, a.do("POST", root+"/versions", map[string]any{"name": "Klein", "base": rev}, &fork), 201)
	if alignmentItems(t, b, path)[yt].Rev != 2 || alignmentItems(t, b, path+"?version="+itoa(fork.ID))[yt].Rev != 0 {
		t.Fatal("version leak")
	}
	edit.Rev = 2
	want(t, a.do("PUT", path+"?version="+itoa(fork.ID), edit, nil), 409)
	if _, err := st.SaveSong(t.Context(), ws, song, rev, meID(a), strings.Replace(body, "Nog een stap", "Nog twee stappen", 1), true); err != nil {
		t.Fatal(err)
	}
	stale := alignmentItems(t, a, path)[yt]
	if !stale.Stale || stale.SongRev == rev || stale.Blocks[0].Start != 7.5 {
		t.Fatal(stale)
	}
	want(t, a.do("PUT", path, edit, nil), 409)
	edit.SongRev = stale.SongRev
	want(t, a.do("PUT", path, edit, nil), 200)
	if _, err := st.SaveSong(t.Context(), ws, song, edit.SongRev, meID(a), "Title: Maanlicht\n[Vers]\nAm\n", true); err != nil {
		t.Fatal(err)
	}
	if len(alignmentItems(t, a, path)) != 0 {
		t.Fatal("removed links")
	}
	want(t, a.do("GET", history, nil, nil), 404)
	want(t, a.do("PUT", path, edit, nil), 404)
	if _, err := st.DB.Exec("UPDATE members SET tier='aanhang' WHERE id=?", meID(b)); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", path, nil, nil), 403)
	want(t, b.do("GET", history, nil, nil), 403)
	want(t, b.do("PUT", path, edit, nil), 403)
}

func TestAlignmentValidation(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Trio")
	a := joined(t, ts, st, ws, "Anna")
	song, _ := mkSong(t, a, "Title: Maanlicht\n[Vers]\nOnder de maan\nNog een stap\n")
	res, err := st.DB.Exec(`INSERT INTO recordings(workspace_id,song_id,kind,day,size,state,duration,visibility)
 VALUES(?,?,'original','2026-12-12',10,'published',40,'band')`, ws, song)
	if err != nil {
		t.Fatal(err)
	}
	rec, _ := res.LastInsertId()
	path := "/api/songs/" + itoa(song) + "/alignments"
	item := alignmentItems(t, a, path)["t"+itoa(rec)]
	if !item.Original || item.Private || !item.Writable {
		t.Fatal(item)
	}
	job, err := st.AlignmentForJob(t.Context(), ws, song, rec, "")
	if err != nil || job.Duration != 40 || job.Signature != item.Signature {
		t.Fatal(job, err)
	}
	for _, blocks := range [][]store.AlignmentBlock{
		nil, {{Seq: 1}}, {{Seq: -2}}, {{Start: -1}}, {{Start: 40}}, {{Start: 3}, {Start: 3}},
		{{Start: 0, Lines: []float64{5, 4}}}, {{Start: 0, Lines: []float64{5, 6, 7}}},
		{{Start: 2, Lines: []float64{1}}}, {{Seq: -1, Lines: []float64{1}}},
		{{Start: 0, Lines: []float64{12}}, {Start: 12}}, {{Lines: []float64{1, 3}, Ends: []float64{4}}},
		{{Lines: []float64{-1}, Ends: []float64{4}}}, {{Lines: []float64{3}, Ends: []float64{3}}},
	} {
		want(t, a.do("PUT", path, editAlignment(item, blocks...), nil), 400)
	}
	ok := editAlignment(item, store.AlignmentBlock{Seq: 0, Start: 0, Lines: []float64{1, 3}, Ends: []float64{2, 40}})
	want(t, a.do("PUT", path, ok, nil), 200)
	ok.Rev = 1
	ok.Blocks = []store.AlignmentBlock{}
	want(t, a.do("PUT", path, ok, nil), 200)
	if got := alignmentItems(t, a, path)[item.Source]; got.Rev != 2 || len(got.Blocks) > 0 {
		t.Fatal(got)
	}
}

func TestAlignmentTakePrivacy(t *testing.T) {
	f := newTakeFixture(t)
	path := "/api/songs/" + itoa(f.song) + "/alignments"
	private := fmt.Sprintf("take:%d:%s", f.src.ID, f.src.Chapters[0].ID)
	history := path + "/history?source=" + url.QueryEscape(private)
	item := alignmentItems(t, f.a, path)[private]
	if !item.Writable || !item.Private {
		t.Fatal(item)
	}
	draft := editAlignment(item, store.AlignmentBlock{Start: 0.1})
	want(t, f.a.do("PUT", path, draft, nil), 200)
	if helper := alignmentItems(t, f.c, path)[private]; !helper.Writable || helper.Rev != 0 {
		t.Fatal("draft leaked to helper", helper)
	}
	if len(alignmentItems(t, f.b, path)) != 0 {
		t.Fatal("private round")
	}
	want(t, f.b.do("PUT", path, draft, nil), 404)
	want(t, f.b.do("GET", history, nil, nil), 404)
	f.publish(t)
	var raw json.RawMessage
	want(t, f.b.do("GET", path, nil, &raw), 200)
	if strings.Contains(string(raw), private) || strings.Contains(string(raw), "Geheim") {
		t.Fatal("private source", string(raw))
	}
	takes := alignmentItems(t, f.b, path)
	if len(takes) != 1 {
		t.Fatal(takes)
	}
	for key, take := range takes {
		if take.Private || take.Writable || take.Source == private {
			t.Fatal(take)
		}
		edit := editAlignment(take, store.AlignmentBlock{Start: 0.1})
		want(t, f.b.do("PUT", path, edit, nil), 403)
		want(t, f.c.do("PUT", path, edit, nil), 200)
		if alignmentItems(t, f.b, path)[key].Author != "Cor" {
			t.Fatal("helper edit")
		}
	}
	want(t, f.a.do("PUT", f.path+"/helpers", map[string]any{"members": []int64{}}, nil), 200)
	want(t, f.c.do("GET", history, nil, nil), 404)
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": true}, nil), 200)
	shared := alignmentItems(t, f.b, path)[private]
	if !shared.Writable || shared.Rev != 0 || shared.Private || shared.Signature == item.Signature {
		t.Fatal(shared)
	}
	want(t, f.a.do("PUT", path, draft, nil), 409)
	edit := editAlignment(shared, store.AlignmentBlock{Start: 0.1})
	want(t, f.b.do("PUT", path, edit, nil), 200)
	edit.Rev = 1
	if _, err := f.st.DB.Exec(`UPDATE recordings SET skips_json='[{"start":0.3,"end":0.7}]' WHERE id=?`, f.src.ID); err != nil {
		t.Fatal(err)
	}
	changed := alignmentItems(t, f.b, path)[private]
	if !changed.Stale || shared.Signature == changed.Signature {
		t.Fatal(changed)
	}
	want(t, f.b.do("PUT", path, edit, nil), 409)
	want(t, f.b.do("PUT", path, editAlignment(changed, store.AlignmentBlock{Start: 0.5}), nil), 400)
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": false}, nil), 200)
	want(t, f.b.do("GET", history, nil, nil), 404)
	want(t, f.b.do("PUT", path, edit, nil), 404)
	if own := alignmentItems(t, f.a, path)[private]; own.Rev != 1 || !own.Private || !own.Stale || own.Author != "Anna" {
		t.Fatal(own)
	}
}

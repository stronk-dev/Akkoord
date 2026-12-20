package server

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

const judgeURL = "/api/recordings/judge"

func readJudge(t *testing.T, c *client, count int) store.Judge {
	t.Helper()
	var q store.Judge
	want(t, c.do("GET", judgeURL, nil, &q), 200)
	if len(q.Takes) != count {
		t.Fatalf("want %d takes, got %+v", count, q)
	}
	return q
}

func TestJudgeChapterRatings(t *testing.T) {
	f := newTakeFixture(t)
	for _, i := range []int{1, 2} {
		f.chapter(i)["song"] = f.song
	}
	f.save(t)
	a, b := f.a, f.b
	want(t, a.do("POST", f.path+"/share", map[string]bool{"band": true}, nil), 200)
	q := readJudge(t, b, 3)
	first, ref, third := q.Takes[0], q.Takes[1], q.Takes[2]
	if first.Key == ref.Key || first.Title != "Een" || ref.Start != 1.2 || ref.End != 2 || ref.Chapter != f.src.Chapters[1].ID || ref.Recording != f.src.ID {
		t.Fatalf("repeated song chapters %+v", q.Takes)
	}
	pick := map[string]any{"song": f.song, "recording": ref.Recording, "chapter": "absent"}
	want(t, b.do("PUT", "/api/recordings/refs", pick, nil), 400)
	pick["chapter"] = ref.Chapter
	var choice store.SongRef
	want(t, b.do("PUT", "/api/recordings/refs", pick, &choice), 200)
	if choice.Chapter != ref.Chapter {
		t.Fatalf("wrong reference %+v", choice)
	}
	want(t, a.do("PUT", "/api/recordings/takes", pick, nil), 200)
	put := func(c *client, key string, rev, rating int, note string, propose bool) store.Judge {
		t.Helper()
		var res store.Judge
		want(t, c.do("PUT", judgeURL, map[string]any{"key": key, "rating": rating, "propose": propose, "note": note, "rev": rev}, &res), 200)
		return res
	}
	q = put(a, ref.Key, 0, 1, "", false)
	if q.Takes[0].Reference || !q.Takes[1].Reference || q.Takes[1].Favourites != 1 || q.Takes[1].Good != 1 {
		t.Fatalf("chapter reference or favourite %+v", q)
	}
	q = put(a, first.Key, 0, 1, "  tempo  ", false)
	if q.Takes[0].Suggest {
		t.Fatal("tied with reference")
	}
	q = put(b, first.Key, 0, 1, "", false)
	x := q.Takes[0]
	if !x.Suggest || x.Reference || x.Good != 2 || len(x.Votes) != 2 || x.Votes[0].Name != "Anna" || x.Votes[0].Note != "tempo" {
		t.Fatalf("more Goed should suggest, never switch %+v", x)
	}
	q = put(a, first.Key, 1, 3, "nieuw", false)
	x = q.Takes[0]
	if x.Suggest || x.Bad != 1 || x.Good != 1 || len(x.Votes) != 2 || x.Votes[0].Rev != 2 || x.Votes[0].Note != "nieuw" {
		t.Fatalf("old vote still counted %+v", x)
	}
	want(t, a.do("PUT", judgeURL, map[string]any{"key": first.Key, "rev": 1, "rating": 2}, nil), 409)
	want(t, a.do("PUT", judgeURL, map[string]any{"key": first.Key, "rev": 2, "rating": 4}, nil), 400)
	want(t, a.do("PUT", judgeURL, map[string]any{"key": first.Key, "rev": 2, "note": strings.Repeat("ö", 281)}, nil), 400)
	q = put(b, third.Key, 0, 2, "", true)
	if q.Takes[2].Suggest || q.Takes[2].OK != 1 {
		t.Fatal("one proposal or Matig counted as Goed")
	}
	q = put(a, third.Key, 0, 0, "", true)
	if !q.Takes[2].Suggest || q.Takes[2].Proposals != 2 || !q.Takes[1].Reference {
		t.Fatalf("two proposals %+v", q.Takes)
	}
	q = put(a, third.Key, 1, 0, "", false)
	if q.Takes[2].Suggest || q.Takes[2].Proposals != 1 {
		t.Fatal("withdrawn proposal counted")
	}
	if ns := notices(t, b, "judge"); len(ns) != 1 || ns[0].Count != 3 {
		t.Fatalf("expected one invitation for three takes %+v", ns)
	}

	// Combining duplicate memberships keeps the surviving vote when
	// both voted (even if the other has a newer revision), moves the
	// remaining votes, and coalesces duplicate nightly invitations.
	var proof struct{ Proof string }
	want(t, a.do("POST", "/api/account/merge-proof", map[string]any{"into": meID(b)}, &proof), 200)
	want(t, b.do("POST", "/api/members/"+itoa(meID(a))+"/merge", map[string]any{"into": meID(b), "proof": proof.Proof}, nil), 204)
	q = readJudge(t, b, 3)
	if x := q.Takes[0]; x.Good != 1 || x.Bad != 0 || len(x.Votes) != 1 || q.Takes[1].Good != 1 || len(notices(t, b, "judge")) != 1 {
		t.Fatalf("merged votes %+v", q.Takes)
	}
}

func TestJudgePrivacyAndPublication(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	for _, c := range []*client{a, b, f.c} {
		readJudge(t, c, 0) // even uploader and helper
		if len(notices(t, c, "judge")) != 0 {
			t.Fatal("private round generated a notice")
		}
	}
	g := newClient(t, f.ts.URL)
	inviteAs(t, a, b, g, "aanhang", "Groupie")
	v := newClient(t, f.ts.URL)
	inviteAs(t, a, b, v, "invaller", "Vera")
	ws, err := f.st.CreateWorkspace(context.Background(), "Other")
	if err != nil {
		t.Fatal(err)
	}
	other := joined(t, f.ts, f.st, ws, "Anna")
	share := func(path string, band bool) {
		t.Helper()
		want(t, a.do("POST", path+"/share", map[string]bool{"band": band}, nil), 200)
	}
	share(f.path, true)
	x := readJudge(t, b, 1).Takes[0]
	body := map[string]any{"key": x.Key, "rating": 1, "note": "tempo"}
	readJudge(t, other, 0)
	want(t, other.do("PUT", judgeURL, body, nil), 404)
	want(t, g.do("GET", judgeURL, nil, nil), 403)
	want(t, g.do("PUT", judgeURL, body, nil), 403)
	want(t, v.do("PUT", judgeURL, body, nil), 200)
	progress := map[string]string{"night": "n2026-01-01__0", "key": x.Key}
	want(t, b.do("PUT", judgeURL+"/progress", progress, nil), 404)
	progress["night"] = x.Night
	want(t, b.do("PUT", judgeURL+"/progress", progress, nil), 204)
	if len(readJudge(t, a, 1).Progress) != 0 || readJudge(t, b, 1).Progress[x.Night] != x.Key {
		t.Fatal("progress not per member")
	}
	if ns := notices(t, b, "judge"); len(ns) != 1 || !ns[0].Read {
		t.Fatalf("opening the queue reads its invitation %+v", ns)
	}
	f.publish(t)
	take := f.takes(t)[x.Chapter].Take
	y := readJudge(t, b, 1).Takes[0]
	if y.Recording != take || len(y.Aliases) != 1 || y.Aliases[0] != x.JudgeAlias || y.Key != x.Key || y.Good != 1 {
		t.Fatalf("publication did not preserve the rating and visible alias %+v", y)
	}
	share(f.path, false)
	q := readJudge(t, b, 1)
	raw, _ := json.Marshal(q)
	if strings.Contains(string(raw), x.Chapter) || len(q.Takes[0].Aliases) != 0 || q.Progress[x.Night] != x.Key {
		t.Fatalf("private source leaked or lost progress %s", raw)
	}
	path := "/api/recordings/" + itoa(take)
	share(path, false)
	code, data, _ := b.raw("GET", "/api/band/export", nil, nil)
	want(t, code, 200)
	if strings.Contains(string(unzip(t, data)["index.json"]), x.Key) {
		t.Fatal("withdrawn rating or personal cursor included in band export")
	}
	code, data, _ = v.raw("GET", "/api/account/export", nil, nil)
	want(t, code, 200)
	own := string(unzip(t, data)["beoordelingen.json"])
	if !strings.Contains(own, x.Key) || !strings.Contains(own, "tempo") || strings.Contains(own, "origin") {
		t.Fatalf("missing own vote or leaked recording identity: %s", own)
	}
	if len(readJudge(t, b, 0).Progress) != 0 || len(notices(t, b, "judge")) != 0 {
		t.Fatal("withdrawn recording leaked in progress or bell")
	}
	want(t, b.do("PUT", judgeURL, body, nil), 404)
	want(t, b.do("PUT", judgeURL+"/progress", progress, nil), 404)
	share(path, true)
	want(t, a.do("DELETE", f.path, nil, nil), 204)
	y = readJudge(t, b, 1).Takes[0]
	if y.Key != x.Key || y.Good != 1 || y.Votes[0].Name != "Vera" {
		t.Fatalf("deleting private original lost votes %+v", y)
	}
	want(t, a.do("DELETE", path, nil, nil), 204)
	var n int
	if err := f.st.DB.QueryRow("SELECT count(*) FROM take_ratings WHERE take_key=?", x.Key).Scan(&n); err != nil || n != 0 {
		t.Fatalf("orphaned ratings %d: %v", n, err)
	}
}

// Afronden lists the takes this member still has to rate, on the session
// page and on Vandaag alike (wrapup.ts), from the same queue as Beoordelen.
func TestJudgeOpensAfronden(t *testing.T) {
	f := newTakeFixture(t)
	for _, i := range []int{1, 2} {
		f.chapter(i)["song"] = f.song
	}
	f.save(t)
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": true}, nil), 200)
	q := readJudge(t, f.b, 3)
	night := q.Takes[0].Night
	row := func() store.NightIndexRow {
		t.Helper()
		var page store.NightIndexPage
		want(t, f.b.do("GET", "/api/sessions?offset=0&limit=1&key="+night, nil, &page), 200)
		if len(page.Past) != 1 {
			t.Fatalf("night %s not found: %+v", night, page)
		}
		return page.Past[0]
	}
	if r := row(); r.Judge != 3 || r.Rated != 0 || len(r.Open) == 0 || r.Open[0] != "takes" {
		t.Fatalf("unrated takes should open Afronden: %+v", r)
	}
	// "Nog open" on Sessies uses the same definition: the night is listed.
	openNights := func() []store.NightIndexRow {
		t.Helper()
		var page store.NightIndexPage
		want(t, f.b.do("GET", "/api/sessions?open=1&offset=0&limit=20", nil, &page), 200)
		return page.Past
	}
	if !slices.ContainsFunc(openNights(), func(r store.NightIndexRow) bool { return r.Key == night && r.Open[0] == "takes" }) {
		t.Fatalf("Nog open misses the night with takes to rate: %+v", openNights())
	}
	for _, x := range q.Takes {
		want(t, f.b.do("PUT", judgeURL, map[string]any{"key": x.Key, "rating": 2, "rev": 0}, nil), 200)
	}
	if r := row(); r.Judge != 3 || r.Rated != 3 || slices.Contains(r.Open, "takes") {
		t.Fatalf("rated takes still open: %+v", r)
	}
	if r := row(); len(r.Open) == 0 && slices.ContainsFunc(openNights(), func(x store.NightIndexRow) bool { return x.Key == night }) {
		t.Fatalf("a finished night stays under Nog open: %+v", r)
	}
}

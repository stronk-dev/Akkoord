package server

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A Lesbrief link: one setlist for pupils and parents without an account.
// The public page and its audio never carry lyrics (also not as scat that
// could be undone), member or pupil names, the setlist's name or notes or a
// recording's name. Only a lid makes one; the takes must be their own
// uploads; a recording of the lesson needs the parents' consent, recorded
// with who ticked it and when. Revoked or expired links give 404.
func TestLessonBriefLink(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Bandklas")
	a := joined(t, ts, st, ws, "Docentnaam")
	b := joined(t, ts, st, ws, "Collegadocent")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Invalster")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Ouderfiguur")

	lyrics := "Title: Kadelicht\nArtist: De Voorbeelden\nKey: G\nTempo: 96\nNotes: geheime aantekening\n\n[Couplet]\nG        D\nvlinderkoorts in de stille straat\nEm   C\nmaanlicht over het plein\n\n[Refrein]\nC   G\nzilverspoor zingt mee\n"
	song := newSong(t, a, lyrics)
	ukeG := map[string]any{"n": "G", "b": 1, "f": []int{0, 2, 3, 2}, "g": []int{0, 1, 3, 2}, "i": "ukulele"}
	want(t, a.do("POST", "/api/songs/"+itoa(song)+"/sheet", map[string]any{"chords": []any{grip("C"), ukeG}}, nil), 201)
	other := newSong(t, a, "Title: Tweede Liedje\nKey: C\n\n[Couplet]\nC F\nnachtvlinder danst\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "date": "2027-01-12", "place": "Lokaal 3",
		"items": []any{map[string]any{"song": song, "note": "Mila zingt het refrein"}, map[string]any{"song": other, "transpose": 2}}}, &sl), 201)
	base := "/api/setlists/" + itoa(sl.ID) + "/lesbrief"

	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "middag", "kind": "repetitie", "start": "15:00", "place": "Lokaal 3",
		"note": "geheimpje: Daan komt later", "setlist": sl.ID}, nil), 201)
	own := uploadRec(t, a, "Oefentake Kadelicht", false)
	lesson := uploadRec(t, a, "Les met Mila en Daan", true)
	theirs := uploadRec(t, b, "Take van de collega", true)

	// Only a lid.
	want(t, g.do("POST", base, map[string]any{}, nil), 403)
	want(t, inv.do("POST", base, map[string]any{}, nil), 403)
	want(t, inv.do("GET", base, nil, nil), 403)
	want(t, a.do("POST", "/api/setlists/999999/lesbrief", map[string]any{}, nil), 404)

	// Own complete uploads only; a lesson recording needs the consent tick.
	want(t, a.do("POST", base, map[string]any{"takes": []any{map[string]any{"recording": theirs, "kind": "docent"}}}, nil), 400)
	want(t, a.do("POST", base, map[string]any{"takes": []any{map[string]any{"recording": own, "kind": "leerling"}}}, nil), 400)
	want(t, a.do("POST", base, map[string]any{"takes": []any{map[string]any{"recording": lesson, "kind": "les"}}}, nil), 409)
	want(t, a.do("POST", base, map[string]any{"days": 400}, nil), 400)
	// Lesson-key grips from the browser: shape only, and a grip name must be a chord.
	gripsFor := func(name string) []any {
		return []any{map[string]any{"song": other, "transpose": 2, "chords": []any{map[string]any{"n": name, "b": 1, "f": []int{-1, -1, 0, 2, 3, 2}, "g": []int{0, 0, 0, 1, 3, 2}}}}}
	}
	want(t, a.do("POST", base, map[string]any{"grips": gripsFor("vlinderkoorts")}, nil), 400)
	want(t, a.do("POST", base, map[string]any{"grips": []any{map[string]any{"song": other, "transpose": 0, "chords": []any{}}}}, nil), 400)

	type link struct {
		Ref, Path, URL string
		Expires        int64
	}
	var full, bare link
	want(t, a.do("POST", base, map[string]any{"times": "Dinsdag 15:00-16:00", "place": "Muziekschool, lokaal 3", "days": 30,
		"takes": []any{map[string]any{"recording": own, "kind": "docent"}, map[string]any{"recording": lesson, "kind": "les"}}, "consent": true, "grips": gripsFor("D")}, &full), 201)
	want(t, a.do("POST", base, map[string]any{"scat": true}, &bare), 201)
	if !strings.HasPrefix(full.Path, "/lesbrief/") || !strings.HasSuffix(full.URL, full.Path) || full.Ref == "" || full.Expires < time.Now().AddDate(0, 0, 29).Unix() {
		t.Fatalf("link = %+v", full)
	}

	var list struct {
		Links []store.LessonBrief
		Takes []lessonTakeOut
	}
	want(t, a.do("GET", base, nil, &list), 200)
	if len(list.Links) != 2 || len(list.Takes) != 2 {
		t.Fatalf("list = %+v", list)
	}
	f := list.Links[0]
	if f.Ref != full.Ref {
		f = list.Links[1]
	}
	if f.ConsentBy != "Docentnaam" || f.ConsentAt == 0 || len(f.Takes) != 2 || f.Takes[1].Kind != "les" || f.By != "Docentnaam" {
		t.Fatalf("consent record = %+v", f)
	}

	get := func(p string) (int, string, http.Header) {
		t.Helper()
		res, err := http.Get(ts.URL + p) // no session: signed out
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(body), res.Header
	}
	// Never on the link: lyrics, member and pupil names, notes, the setlist's and recordings' names.
	never := []string{"vlinderkoorts", "stille straat", "maanlicht", "plein", "zilverspoor", "nachtvlinder", "geheime", "geheimpje", "Mila", "Daan",
		"Docentnaam", "Collegadocent", "Invalster", "Ouderfiguur", "Winterset", "Oefentake", "Les met", "<script", "<img"}
	code, page, h := get(full.Path)
	if code != 200 || h.Get("X-Robots-Tag") != "noindex" || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("page = %d %v", code, h)
	}
	for _, w := range []string{"Lesbrief · Bandklas", "Dinsdag 15:00-16:00", "Muziekschool, lokaal 3", "Les of repetitie</span>", "15:00 · Lokaal 3", `class="tile"`, "Kadelicht", "De Voorbeelden", "Toonsoort G", "Tempo 96 bpm",
		`<span class="bar">G</span><span class="bar">D</span>`, `<span class="bar">Em</span><span class="bar">C</span>`, "<h4>Refrein</h4>", "<h4>Gitaar</h4>", `aria-label="C x32010"`, "<h4>Ukelele</h4>", `aria-label="G 0232"`,
		"Tweede Liedje", "Toonsoort D", `<span class="bar">D</span><span class="bar">G</span>`, `aria-label="D xx0232"`, // transposed two up: C F → D G, grips in the lesson key
		"Oefenopname van de docent", "Opname van de les", full.Path + "/opname/1", full.Path + "/opname/2", "toestemming"} {
		if !strings.Contains(page, w) {
			t.Fatalf("page lacks %q:\n%s", w, page)
		}
	}
	for _, no := range never {
		if strings.Contains(page, no) {
			t.Fatalf("page leaks %q:\n%s", no, page)
		}
	}
	if strings.Contains(page, "bijwerken") || !strings.Contains(page, `href="/melden?lesbrief=`) { // Probleem melden: the signed-out form
		t.Fatalf("page:\n%s", page)
	}
	// The scat link: syllables under the chords, still no lyrics.
	code, page, _ = get(bare.Path)
	if code != 200 || !strings.Contains(page, "Kadelicht") || strings.Contains(page, "Oefenopname") || strings.Contains(page, "toestemming") {
		t.Fatalf("scat page = %d\n%s", code, page)
	}
	for _, no := range never {
		if strings.Contains(page, no) {
			t.Fatalf("scat page leaks %q:\n%s", no, page)
		}
	}
	if !strings.ContainsAny(page, "-") || !(strings.Contains(page, "da") || strings.Contains(page, "doo") || strings.Contains(page, "ba")) {
		t.Fatalf("scat page has no scat:\n%s", page)
	}

	// Without lesson-key grips the page says so; Lesbrief bijwerken adds them.
	if !strings.Contains(page, "De docent kan de lesbrief bijwerken") || strings.Contains(page, "D xx0232") {
		t.Fatalf("bare page grips:\n%s", page)
	}
	want(t, inv.do("PUT", base+"/"+bare.Ref, map[string]any{"grips": gripsFor("D")}, nil), 403)
	want(t, a.do("PUT", base+"/"+bare.Ref, map[string]any{"grips": gripsFor("da doo")}, nil), 400)
	want(t, a.do("PUT", base+"/"+bare.Ref, map[string]any{"grips": gripsFor("D")}, nil), 204)
	if _, page, _ = get(bare.Path); !strings.Contains(page, "D xx0232") || strings.Contains(page, "bijwerken") {
		t.Fatalf("updated grips:\n%s", page)
	}

	// The audio: the n-th take, nothing past the list.
	if code, body, h := get(full.Path + "/opname/1"); code != 200 || len(body) == 0 || h.Get("Content-Type") != "audio/mpeg" {
		t.Fatalf("take 1 = %d %v", code, h)
	}
	if code, _, _ := get(full.Path + "/opname/3"); code != 404 {
		t.Fatalf("take 3 = %d", code)
	}
	if code, _, _ := get(bare.Path + "/opname/1"); code != 404 {
		t.Fatalf("bare take = %d", code)
	}

	// Revoke: 404 at once, also for its audio; another setlist's path does not find it.
	want(t, a.do("DELETE", "/api/setlists/999999/lesbrief/"+full.Ref, nil, nil), 404)
	want(t, inv.do("DELETE", base+"/"+full.Ref, nil, nil), 403)
	want(t, a.do("DELETE", base+"/"+full.Ref, nil, nil), 204)
	if code, page, _ := get(full.Path); code != 404 || !strings.Contains(page, "werkt niet meer") {
		t.Fatalf("revoked = %d", code)
	}
	if code, _, _ := get(full.Path + "/opname/1"); code != 404 {
		t.Fatalf("revoked take = %d", code)
	}

	// Expired: 404.
	if _, err := st.DB.Exec(`UPDATE lesson_brief_links SET expires_at = ? WHERE ref = ?`, time.Now().Add(-time.Minute).Unix(), bare.Ref); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := get(bare.Path); code != 404 {
		t.Fatalf("expired = %d", code)
	}
}

// Probleem melden: a plain link to the signed-out report form with an opaque
// id, never the token or the ref (which seeds the scat); left out when the
// server has no report form.
func TestLessonBriefReportLink(t *testing.T) {
	page := lessonPage(textFor("nl"), nil, lessonView{Band: "B", Until: "x", Report: "/melden?lesbrief=abc123"}, "/lesbrief/tok")
	if !strings.Contains(page, `<a href="/melden?lesbrief=abc123">Probleem melden</a>`) {
		t.Fatalf("report link missing:\n%s", page)
	}
	if page := lessonPage(textFor("nl"), nil, lessonView{Band: "B", Until: "x"}, "/lesbrief/tok"); strings.Contains(page, "melden") {
		t.Fatalf("report link without a form:\n%s", page)
	}
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Bandklas")
	a := joined(t, ts, st, ws, "Docentnaam")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "S", "items": []any{}}, &sl), 201)
	var l struct{ Ref string }
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{}, &l), 201)
	var rid string
	st.DB.QueryRow(`SELECT report_id FROM lesson_brief_links WHERE ref = ?`, l.Ref).Scan(&rid)
	if len(rid) != 24 || rid == l.Ref {
		t.Fatalf("report id = %q (ref %q)", rid, l.Ref)
	}
}

// Guessing Lesbrief tokens is rate limited like the other public links.
func TestLessonBriefRateLimited(t *testing.T) {
	ts, _ := setup(t)
	last := 0
	for range perIP + 1 {
		res, err := http.Get(ts.URL + "/lesbrief/geraden")
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		last = res.StatusCode
	}
	if last != 429 {
		t.Fatalf("after %d misses = %d, want 429", perIP+1, last)
	}
}

// Probleem melden on a Lesbrief: /melden?lesbrief=<report id> names the
// Lesbrief (band and setlist, never the link), the notice targets it by
// lesson_brief_links.report_id and lands in Beheer → Meldingen as kind
// lesbrief; an admin's hide takes the Lesbrief offline. Name and contact
// are optional except for auteursrecht.
func TestLessonBriefNotice(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Bandklas")
	a := joined(t, ts, st, ws, "Docentnaam")
	adm := joined(t, ts, st, func() int64 { w, _ := st.CreateWorkspace(ctx, "Beheer"); return w }(), "Admin")
	makeAdmin(t, st, adm)
	song := newSong(t, a, "Title: Kadelicht\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	var link struct{ Path string }
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{}, &link), 201)
	get := func(path string) (int, string) {
		res, err := noticeClient().Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	code, page := get(link.Path)
	m := regexp.MustCompile(`href="/melden\?lesbrief=([0-9a-f]+)"`).FindStringSubmatch(page)
	if code != 200 || m == nil {
		t.Fatalf("lesbrief = %d, no report link:\n%s", code, page)
	}
	rid := m[1]
	if strings.Contains(rid, strings.TrimPrefix(link.Path, "/lesbrief/")) {
		t.Fatal("the report id is the token")
	}
	code, page = get("/melden?lesbrief=" + rid)
	if code != 200 || !strings.Contains(page, "Lesbrief van Bandklas: Winterset") || !strings.Contains(page, `name="lesbrief" value="`+rid+`"`) ||
		!strings.Contains(page, `id="noticeAnon"`) || strings.Contains(page, link.Path) {
		t.Fatalf("form = %d\n%s", code, page)
	}
	secret := st.RequestSecret(ctx)
	form := func(i int, extra map[string]string) url.Values {
		v := url.Values{"token": {noticeFormToken(secret, time.Now().Add(-time.Duration(10+i)*time.Second).Unix())}, "lesbrief": {rid},
			"category": {"onwettig"}, "explanation": {"Hier klopt iets niet."}, "good_faith": {"1"}}
		for k, x := range extra {
			v.Set(k, x)
		}
		return v
	}
	// Auteursrecht needs a name and contact; an unknown Lesbrief is refused.
	if code, _, body := postNotice(t, ts.URL, form(1, map[string]string{"category": "auteursrecht", "work": "Kadelicht", "role": "rechthebbende"})); code != 400 || !strings.Contains(body, "Bij auteursrecht") {
		t.Fatalf("auteursrecht without a name = %d", code)
	}
	if code, _, body := postNotice(t, ts.URL, form(2, map[string]string{"lesbrief": "ffff"})); code != 400 || !strings.Contains(body, "Deze Lesbrief bestaat niet") {
		t.Fatalf("unknown lesbrief = %d", code)
	}
	// Anonymous is fine for other categories.
	code, loc, _ := postNotice(t, ts.URL, form(3, nil))
	if code != 303 || !strings.HasPrefix(loc, "/melden/") {
		t.Fatalf("anonymous notice = %d %q", code, loc)
	}
	var queue []struct {
		ID          int64
		Kind        string
		TargetLabel string `json:"target_label"`
		Category    string
		Notice      *struct{ Code, Name, Contact string }
	}
	want(t, adm.do("GET", "/api/admin/reports", nil, &queue), 200)
	if len(queue) != 1 || queue[0].Kind != "lesbrief" || queue[0].Category != "onwettig" || queue[0].Notice == nil || queue[0].Notice.Name != "" ||
		queue[0].Notice.Code != strings.TrimPrefix(loc, "/melden/") {
		t.Fatalf("queue = %+v", queue)
	}
	var target int64
	st.DB.QueryRow(`SELECT target_id FROM public_notices WHERE target_kind = 'lesbrief'`).Scan(&target)
	if target != sl.ID {
		t.Fatalf("notice target = %d, want setlist %d", target, sl.ID)
	}
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(queue[0].ID), map[string]any{"action": "hide", "reason": "niet in orde"}, nil), 204)
	if code, _ := get(link.Path); code != 404 {
		t.Fatalf("hidden lesbrief = %d", code)
	}
	if code, page := get("/melden?lesbrief=" + rid); code != 200 || !strings.Contains(page, "niet (meer)") {
		t.Fatalf("form for a hidden lesbrief = %d", code)
	}
}

// The chart on a Lesbrief: sections of bars, repeat marks beside them, and
// anything that is not a chord line kept as it is.
func TestLessonChartBars(t *testing.T) {
	got := chartHTML("[Intro]\n|  Am7  |  Dmaj7 E  |  x2\n\n[Couplet]\nC  G/B  Am\nda-da doo")
	for _, w := range []string{`<h4>Intro</h4>`, `<span class="bar">Am7</span><span class="bar">Dmaj7  E</span><span class="rep">×2</span>`,
		`<h4>Couplet</h4><div class="bars"><span class="bar">C</span><span class="bar">G/B</span><span class="bar">Am</span></div>`, `<div class="ln">da-da doo</div>`} {
		if !strings.Contains(got, w) {
			t.Fatalf("chart lacks %s:\n%s", w, got)
		}
	}
	if svg := gripSVG(Grip{N: "D", B: 5, F: []int{-1, 5, 7, 7, 7, 5}}, "D x57775"); !strings.Contains(svg, `aria-label="D x57775"`) || !strings.Contains(svg, `>5</text>`) || strings.Count(svg, `fill="#141210" stroke="none"`) != 5 {
		t.Fatalf("grip: %s", svg)
	}
}

// Removing a recording leaves its original link empty. Correcting a recording's
// origin to a lesson must also take it off any link made for teacher practice.
func TestLessonBriefStableAudio(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Ritmeles")
	a := joined(t, ts, st, ws, "Lesgever")
	song := newSong(t, a, "Title: Nachtveer\n\n[Intro]\nC F\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Oefenen", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	base := "/api/setlists/" + itoa(sl.ID) + "/lesbrief"
	first := uploadRec(t, a, "Eerste", false)
	second := upTrack(t, a, map[string]any{"name": "Tweede", "kind": "home", "origin": "thuis", "song": song}).ID
	takes := []store.LessonTake{{Recording: first, Kind: "docent"}, {Recording: second, Kind: "docent"}}
	var link struct{ Path string }
	want(t, a.do("POST", base, map[string]any{"takes": takes}, &link), 201)
	get := func(path string, status int) string {
		t.Helper()
		res, err := http.Get(ts.URL + link.Path + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != status {
			t.Errorf("%s: got %d (%v), want %d", path, res.StatusCode, err, status)
		}
		return string(body)
	}
	original := get("/opname/2", 200)
	if _, err := st.DeleteRecording(ctx, ws, first); err != nil {
		t.Fatal(err)
	}
	get("/opname/1", 404)
	if got := get("/opname/2", 200); got != original || len(got) == 0 {
		t.Error("surviving take changed")
	}
	if html := get("", 200); strings.Contains(html, "/opname/1") || !strings.Contains(html, "/opname/2") {
		t.Error("page renumbered the surviving take")
	}
	if err := st.SetOrigin(ctx, ws, second, store.OriginLes); err != nil {
		t.Fatal(err)
	}
	get("/opname/2", 404)
	if strings.Contains(get("", 200), "/opname/2") {
		t.Error("unconfirmed lesson still listed")
	}
	want(t, a.do("POST", base, map[string]any{"takes": takes[1:]}, nil), 409)
	takes[1].Kind = "les"
	want(t, a.do("POST", base, map[string]any{"takes": takes[1:], "consent": true}, &link), 201)
	get("/opname/1", 200)
}

// The practice list on a Lesbrief (H21): for the next lesson, assignments of
// fixed choices at a position of the setlist (also when a song is on it
// twice), with one of the link's own recordings to play along with. The
// setlist changing under an assignment hides it and asks the teacher to
// check; a list for a day that passed is never shown as the next lesson's.
// Audio slots are never reused. No lyrics, names or free text, no attendance.
func TestLessonPractice(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Bandklas")
	a := joined(t, ts, st, ws, "Docentnaam")
	b := joined(t, ts, st, ws, "Collegadocent")
	lyrics := "Title: Kadelicht\nKey: G\nTempo: 96\n\n[Couplet]\nG        D\nvlinderkoorts in de stille straat\n\n[Refrein]\nC   G\nzilverspoor zingt mee\n"
	song := newSong(t, a, lyrics)
	other := newSong(t, a, "Title: Tweede Liedje\nKey: C\n\n[Couplet]\nC F\nnachtvlinder danst\n")
	items := []any{map[string]any{"song": song}, map[string]any{"song": other, "transpose": 2}, map[string]any{"song": song}}
	var sl struct {
		ID  int64
		Rev int64
	}
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": items}, &sl), 201)
	base := "/api/setlists/" + itoa(sl.ID) + "/lesbrief"
	day := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "middag", "kind": "repetitie", "start": "15:00", "state": "bevestigd", "setlist": sl.ID}, nil), 201)
	own := uploadRec(t, a, "Oefentake Kadelicht", false)
	second := uploadRec(t, a, "Tweede oefentake", false)
	lesson := upTrack(t, a, map[string]any{"name": "Les met Mila", "kind": "home", "origin": "les", "song": song}).ID

	type panel struct {
		Rev   int64
		Items []struct {
			Item, N  int
			Title    string
			Sections []string
		}
		Days  []struct{ Day, Kind string }
		Links []struct {
			Ref      string
			For      string
			Check    bool
			Practice []store.LessonTask
			Takes    []store.LessonTake
		}
	}
	var p panel
	want(t, a.do("GET", base, nil, &p), 200)
	if len(p.Items) != 3 || p.Items[2].Item != 2 || p.Items[2].N != 3 || strings.Join(p.Items[2].Sections, ",") != "Couplet,Refrein" || len(p.Days) != 1 || p.Days[0].Day != day {
		t.Fatalf("panel = %+v", p)
	}
	task := map[string]any{"item": 2, "section": "Refrein", "instrument": "guitar", "reps": 3, "bpm": 80, "take": own}
	mk := func(t2 map[string]any, extra map[string]any) map[string]any {
		body := map[string]any{"times": "Dinsdag 15:00", "for": day, "rev": sl.Rev, "practice": []any{t2},
			"takes": []any{map[string]any{"recording": own, "kind": "docent"}}}
		for k, v := range extra {
			body[k] = v
		}
		return body
	}
	with := func(k string, v any) map[string]any {
		x := map[string]any{}
		for kk, vv := range task {
			x[kk] = vv
		}
		x[k] = v
		return x
	}
	// Fixed choices only, checked against the setlist as it is now.
	want(t, a.do("POST", base, mk(task, map[string]any{"rev": sl.Rev - 1}), nil), 409)
	want(t, a.do("POST", base, mk(with("section", "vlinderkoorts"), nil), nil), 400)
	want(t, a.do("POST", base, mk(with("item", 7), nil), nil), 400)
	want(t, a.do("POST", base, mk(with("instrument", "kazoo-xl"), nil), nil), 400)
	want(t, a.do("POST", base, mk(with("bpm", 900), nil), nil), 400)
	want(t, a.do("POST", base, mk(with("take", second), nil), nil), 400) // not on the link
	want(t, a.do("POST", base, mk(task, map[string]any{"for": "2031-02-03"}), nil), 400)

	// Zo zien leerlingen het: the page before it is shared, players on the member's own route.
	var pv struct{ HTML string }
	want(t, a.do("POST", base+"/voorbeeld", mk(task, nil), &pv), 200)
	if !strings.Contains(pv.HTML, "<h2>Oefenen voor "+textFor("nl").When(day)+"</h2>") || !strings.Contains(pv.HTML, `src="/api/recordings/`+itoa(own)+`/audio"`) ||
		strings.Contains(pv.HTML, "vlinderkoorts") || strings.Contains(pv.HTML, "Oefentake") {
		t.Fatalf("preview:\n%s", pv.HTML)
	}

	var link struct{ Ref, Path string }
	want(t, a.do("POST", base, mk(task, nil), &link), 201)
	get := func(path string, status int) string {
		t.Helper()
		res, err := http.Get(ts.URL + link.Path + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		if res.StatusCode != status {
			t.Fatalf("%s: got %d, want %d", path, res.StatusCode, status)
		}
		return string(body)
	}
	page := get("", 200)
	prac := page[strings.Index(page, `<section class="practice"`):]
	prac = prac[:strings.Index(prac, "</section>")]
	for _, w := range []string{"<h2>Oefenen voor " + textFor("nl").When(day) + "</h2>", "<b>3. Kadelicht</b>", "Gitaar · Refrein · 3 keer · 80 bpm",
		`src="/lesbrief/` + strings.TrimPrefix(link.Path, "/lesbrief/") + `/opname/1"`, `href="#lied-2"`} {
		if !strings.Contains(prac, w) {
			t.Fatalf("practice lacks %q:\n%s", w, prac)
		}
	}
	if !strings.Contains(page, `<section class="song" id="lied-2">`) || strings.Contains(page, "<h2>Oefenopnames</h2>") ||
		strings.Index(page, `class="practice"`) > strings.Index(page, "<h2>Setlijst</h2>") ||
		strings.Index(page, `class="practice"`) > strings.Index(page, `<ul class="dates">`) || !strings.Contains(page, "<h2>Komende data</h2>") {
		t.Fatalf("anchors, order or a second player:\n%s", page)
	}
	for _, bad := range []string{"vlinderkoorts", "zilverspoor", "nachtvlinder", "Docentnaam", "Winterset", "Oefentake", "<script", "<form", "aanwezig", "Kom je"} {
		if strings.Contains(page, bad) {
			t.Fatalf("page carries %q", bad)
		}
	}

	// The setlist changes under the assignment: hidden on the page, Controleer in the panel.
	var cur struct {
		Name  string
		Rev   int64
		Items []map[string]any
	}
	want(t, a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &cur), 200)
	want(t, a.do("PUT", "/api/setlists/"+itoa(sl.ID), map[string]any{"name": cur.Name, "rev": cur.Rev, "items": []any{items[0], items[2], items[1]}}, &cur), 200)
	page = get("", 200)
	if strings.Contains(page, "<b>3. Kadelicht</b>") || !strings.Contains(page, "Eén opdracht staat er even niet bij") {
		t.Fatalf("stale assignment shown:\n%s", page)
	}
	want(t, a.do("GET", base, nil, &p), 200)
	if len(p.Links) != 1 || !p.Links[0].Check || p.Links[0].For != day || len(p.Links[0].Practice) != 1 {
		t.Fatalf("check = %+v", p.Links)
	}

	// Controleer oefenlijst: saved again on the new revision. Recordings change:
	// the old slot is never reused.
	put := func(c *client, body map[string]any, status int) {
		t.Helper()
		want(t, c.do("PUT", base+"/"+link.Ref+"/oefenen", body, nil), status)
	}
	put(a, map[string]any{"for": day, "rev": p.Rev - 1, "practice": []any{}}, 409) // the panel looked at an older setlist
	put(a, map[string]any{"for": day, "rev": p.Rev, "practice": []any{task}}, 400) // item 2 is another song now
	want(t, a.do("GET", base, nil, &p), 200)
	task["item"] = 1
	task["take"] = second
	put(a, map[string]any{"for": day, "rev": p.Rev, "practice": []any{task}, "takes": []any{map[string]any{"recording": second, "kind": "docent"}}}, 204)
	page = get("", 200)
	if !strings.Contains(page, "<b>2. Kadelicht</b>") || !strings.Contains(page, "/opname/2\"") || strings.Contains(page, "/opname/1\"") {
		t.Fatalf("after update:\n%s", page)
	}
	get("/opname/1", 404)
	get("/opname/2", 200)
	put(a, map[string]any{"for": day, "rev": p.Rev, "practice": []any{}, "takes": []any{}}, 204)
	put(a, map[string]any{"for": day, "rev": p.Rev, "practice": []any{}, "takes": []any{map[string]any{"recording": own, "kind": "docent"}}}, 204)
	get("/opname/1", 404)
	get("/opname/2", 404)
	get("/opname/3", 200)

	// A recording of the lesson needs consent again, kept per selection.
	lesTake := []any{map[string]any{"recording": own, "kind": "docent"}, map[string]any{"recording": lesson, "kind": "les"}}
	put(a, map[string]any{"for": day, "rev": p.Rev, "takes": lesTake}, 409)
	put(a, map[string]any{"for": day, "rev": p.Rev, "takes": []any{map[string]any{"recording": own, "kind": "docent"}, map[string]any{"recording": lesson, "kind": "docent"}}, "consent": true}, 409)
	put(a, map[string]any{"for": day, "rev": p.Rev, "takes": lesTake, "consent": true}, 204)
	want(t, a.do("GET", base, nil, &p), 200)
	if tk := p.Links[0].Takes; len(tk) != 2 || tk[1].Kind != "les" || tk[1].ConsentBy != "Docentnaam" || tk[1].ConsentAt == 0 {
		t.Fatalf("takes = %+v", tk)
	}
	get("/opname/4", 200)

	// Another lid may change the list, not take the maker's recordings off.
	put(b, map[string]any{"for": day, "rev": p.Rev, "practice": []any{task}, "takes": []any{}}, 400)
	task["take"] = own
	put(b, map[string]any{"for": "", "rev": p.Rev, "practice": []any{task}}, 204)
	page = get("", 200)
	if !strings.Contains(page, "<h2>Oefenen voor de volgende les</h2>") || !strings.Contains(page, "Gezet op ") {
		t.Fatalf("no day:\n%s", page)
	}

	// Nobody set a list after the lesson day: never shown as the next lesson's.
	yesterday := time.Now().AddDate(0, 0, -1).Format("2006-01-02")
	st.DB.Exec(`UPDATE lesson_brief_links SET practice_for = ? WHERE ref = ?`, yesterday, link.Ref)
	page = get("", 200)
	if strings.Contains(page, "Oefenen voor") || !strings.Contains(page, "<h2>Oefenlijst van de les van "+textFor("nl").When(yesterday)+"</h2>") || !strings.Contains(page, "Die les is geweest") {
		t.Fatalf("past list:\n%s", page)
	}

	// A link made before has no list until the teacher chooses one.
	var bare struct{ Path string }
	want(t, a.do("POST", base, map[string]any{}, &bare), 201)
	if res, _ := http.Get(ts.URL + bare.Path); res != nil {
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if strings.Contains(string(body), `class="practice"`) || strings.Contains(string(body), "Oefenen voor") {
			t.Fatalf("bare link has a list:\n%s", body)
		}
	}
}

// The practice list on the public page speaks the visitor's language (E62):
// its heading, the hidden-task line, the take and the jump to the chords.
func TestLessonPracticeInTheVisitorsLanguage(t *testing.T) {
	take := lessonTakeView{N: 1, Kind: "docent", Day: "x", Src: "/lesbrief/tok/opname/1"}
	v := lessonView{Band: "B", Until: "x", Dates: []lessonDate{{ISO: "2027-01-05", Day: "x", Kind: "repetitie"}},
		Practice: &lessonPracticeView{Heading: textFor("en").T("pub.l.practiceNext"), Hidden: 2,
			Tasks: []lessonTaskView{{N: 1, Title: "Kadelicht", Anchor: "lied-0", Take: &take, KeyNote: true}}}}
	page := lessonPage(textFor("en"), nil, v, "/lesbrief/tok")
	for _, w := range []string{"<h2>Practice for the next lesson</h2>", "Practice recording by the teacher", "See the chords", "2 tasks are left out for now",
		"<h2>Coming dates</h2>", "may be in a different key", `src="/lesbrief/tok/opname/1"`} {
		if !strings.Contains(page, w) {
			t.Errorf("English page lacks %q", w)
		}
	}
	for _, nl := range []string{"Oefen", "Bekijk akkoorden", "Komende data", "opdracht"} {
		if strings.Contains(page, nl) {
			t.Errorf("English page still says %q", nl)
		}
	}
}

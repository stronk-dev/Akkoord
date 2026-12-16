package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type creditSetRes struct {
	ID      int64
	State   string
	Pending []int64
	Origin  string
	Lines   []struct {
		Role     string
		Member   int64
		Name     string
		Share    float64
		Accepted bool
	}
}

type songRightsRes struct {
	Own      *bool
	IsOwn    bool `json:"is_own"`
	BumaWork string `json:"buma_work"`
	BumaAt   string `json:"buma_at"`
	Current  *creditSetRes
	Proposal *creditSetRes
	Takes    []struct {
		Recording int64
		ISRC      string
		SenaAt    string `json:"sena_at"`
	}
}

func myMemberID(t *testing.T, c *client) int64 {
	t.Helper()
	var me struct{ ID int64 }
	if code := c.do("GET", "/api/me", nil, &me); code != 200 || me.ID == 0 {
		t.Fatalf("me = %d", code)
	}
	return me.ID
}

func noticeKinds(t *testing.T, c *client) map[string]int {
	t.Helper()
	var ns []struct{ Kind string }
	if code := c.do("GET", "/api/notices", nil, &ns); code != 200 {
		t.Fatalf("notices = %d", code)
	}
	out := map[string]int{}
	for _, n := range ns {
		out[n.Kind]++
	}
	return out
}

func TestCreditSplitValidation(t *testing.T) {
	line := func(role, name string, share int) store.CreditLine {
		return store.CreditLine{Role: role, Name: name, Share: share}
	}
	for _, c := range []struct {
		name  string
		lines []store.CreditLine
		want  error
	}{
		{"one role, 100%", []store.CreditLine{line("componist", "A", 10000)}, nil},
		{"two roles each 100%", []store.CreditLine{line("componist", "A", 5000), line("componist", "B", 5000), line("tekst", "A", 10000)}, nil},
		{"thirds", []store.CreditLine{line("componist", "A", 3333), line("componist", "B", 3333), line("componist", "C", 3334)}, nil},
		{"under 100", []store.CreditLine{line("componist", "A", 5000), line("componist", "B", 4999)}, store.ErrCreditSum},
		{"over 100", []store.CreditLine{line("tekst", "A", 6000), line("tekst", "B", 5000)}, store.ErrCreditSum},
		{"one role short", []store.CreditLine{line("componist", "A", 10000), line("tekst", "A", 5000)}, store.ErrCreditSum},
		{"unknown role", []store.CreditLine{line("producer", "A", 10000)}, store.ErrCreditLine},
		{"no name", []store.CreditLine{line("componist", " ", 10000)}, store.ErrCreditLine},
		{"same name twice", []store.CreditLine{line("componist", "A", 5000), line("componist", "a", 5000)}, store.ErrCreditLine},
		{"zero share", []store.CreditLine{line("componist", "A", 10000), line("componist", "B", 0)}, store.ErrCreditLine},
		{"empty", nil, store.ErrCreditLine},
	} {
		if got := store.ValidateCredits(c.lines); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}

	// Over HTTP: shares in percent with at most two decimals.
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	var sd struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen\n"}, &sd)
	path := "/api/songs/" + itoa(sd.ID) + "/credits"
	for _, c := range []struct {
		lines []map[string]any
		want  int
	}{
		{[]map[string]any{{"role": "componist", "name": "X", "share": 60}, {"role": "componist", "name": "Y", "share": 30}}, 400},
		{[]map[string]any{{"role": "componist", "name": "X", "share": 33.333}, {"role": "componist", "name": "Y", "share": 66.667}}, 400},
		{[]map[string]any{{"role": "componist", "member": 999, "share": 100}}, 400},
		{[]map[string]any{{"role": "componist", "name": "X", "share": 33.33}, {"role": "componist", "name": "Y", "share": 66.67}}, 201},
	} {
		if code := a.do("POST", path, map[string]any{"lines": c.lines}, nil); code != c.want {
			t.Errorf("%v = %d, want %d", c.lines, code, c.want)
		}
	}
}

func TestCreditProposalAndAcceptance(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	other, _ := st.CreateWorkspace(ctx, "Elders")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cor")
	x := joined(t, ts, st, other, "Xander")
	ida, idb := myMemberID(t, a), myMemberID(t, b)
	var sd struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Samen\n"}, &sd)
	path := "/api/songs/" + itoa(sd.ID) + "/credits"

	// Anna proposes: music Anna and Bas, words Anna, arrangement a free name.
	lines := []map[string]any{{"role": "componist", "member": ida, "share": 50}, {"role": "componist", "member": idb, "share": 50},
		{"role": "tekst", "member": ida, "share": 100}, {"role": "arrangement", "name": "Oom Piet", "share": 100}}
	var set creditSetRes
	if code := a.do("POST", path, map[string]any{"lines": lines, "note": "zoals in de studio"}, &set); code != 201 {
		t.Fatalf("propose = %d", code)
	}
	if set.State != "voorstel" || len(set.Pending) != 1 || set.Pending[0] != idb || set.Lines[0].Name != "Anna" || !set.Lines[0].Accepted || set.Lines[3].Member != 0 {
		t.Fatalf("proposal = %+v", set)
	}
	// Bas has a notice; Anna and Cor do not.
	if noticeKinds(t, b)["credits"] != 1 || noticeKinds(t, a)["credits"] != 0 || noticeKinds(t, c)["credits"] != 0 {
		t.Fatalf("credits notices: b %v a %v c %v", noticeKinds(t, b), noticeKinds(t, a), noticeKinds(t, c))
	}
	var counts struct{ Notices int }
	b.do("GET", "/api/convs/counts", nil, &counts)
	if counts.Notices < 1 {
		t.Fatalf("Bas's bell counts it: %+v", counts)
	}
	acc := path + "/" + itoa(set.ID) + "/accept"
	// Only the members it waits for accept; another band never sees it.
	if code := a.do("POST", acc, nil, nil); code != 403 {
		t.Fatalf("proposer accepts again = %d", code)
	}
	if code := c.do("POST", acc, nil, nil); code != 403 {
		t.Fatalf("unnamed member accepts = %d", code)
	}
	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("other band reads credits = %d", code)
	}
	if code := x.do("POST", acc, nil, nil); code != 404 {
		t.Fatalf("other band accepts = %d", code)
	}
	var sr songRightsRes
	c.do("GET", path, nil, &sr)
	if sr.Current != nil || sr.Proposal == nil || sr.Proposal.ID != set.ID {
		t.Fatalf("before acceptance = %+v", sr)
	}
	var done creditSetRes
	if code := b.do("POST", acc, nil, &done); code != 200 || done.State != "akkoord" || len(done.Pending) != 0 {
		t.Fatalf("accept = %d %+v", code, done)
	}
	if code := b.do("POST", acc, nil, nil); code != 409 {
		t.Fatalf("accept twice = %d", code)
	}
	if noticeKinds(t, b)["credits"] != 0 {
		t.Fatal("the notice goes once accepted")
	}
	c.do("GET", path, nil, &sr)
	if sr.Current == nil || sr.Current.ID != set.ID || sr.Proposal != nil {
		t.Fatalf("after acceptance = %+v", sr)
	}

	// A change is a new proposal; the agreed credits stay until it is accepted.
	lines2 := []map[string]any{{"role": "componist", "member": ida, "share": 40}, {"role": "componist", "member": idb, "share": 60}}
	var p2 creditSetRes
	b.do("POST", path, map[string]any{"lines": lines2}, &p2)
	if p2.State != "voorstel" || len(p2.Pending) != 1 || p2.Pending[0] != ida {
		t.Fatalf("second proposal = %+v", p2)
	}
	c.do("GET", path, nil, &sr)
	if sr.Current == nil || sr.Current.ID != set.ID || sr.Proposal == nil || sr.Proposal.ID != p2.ID {
		t.Fatalf("change pending = %+v", sr)
	}
	// A newer proposal retires the open one.
	var p3 creditSetRes
	c.do("POST", path, map[string]any{"lines": []map[string]any{{"role": "componist", "member": idb, "share": 100}}}, &p3)
	if code := a.do("POST", path+"/"+itoa(p2.ID)+"/accept", nil, nil); code != 409 {
		t.Fatalf("accept a retired proposal = %d", code)
	}
	var state string
	st.DB.QueryRow(`SELECT state FROM credit_sets WHERE id = ?`, p2.ID).Scan(&state)
	if state != "vervallen" {
		t.Fatalf("retired = %q", state)
	}
	// A member who leaves no longer holds a proposal up.
	st.DB.Exec(`UPDATE members SET removed_at = 1 WHERE id = ?`, idb)
	c.do("GET", path, nil, &sr)
	if sr.Current == nil || sr.Current.ID != p3.ID || sr.Proposal != nil {
		t.Fatalf("after Bas left = %+v", sr)
	}

	// Free names only (a cover): agreed at once.
	var cover struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Oud Lied\nArtist: De Ouden\n"}, &cover)
	var cs creditSetRes
	a.do("POST", "/api/songs/"+itoa(cover.ID)+"/credits", map[string]any{"lines": []map[string]any{{"role": "componist", "name": "J. Ouden", "share": 100}}}, &cs)
	if cs.State != "akkoord" {
		t.Fatalf("cover credits = %+v", cs)
	}

	// Aanhang never reaches credits (tier gate).
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, myMemberID(t, c))
	if code := c.do("GET", path, nil, nil); code != 403 {
		t.Fatalf("aanhang reads credits = %d", code)
	}
	if code := c.do("GET", "/api/rights/credits.csv", nil, nil); code != 403 {
		t.Fatalf("aanhang exports credits = %d", code)
	}
}

func TestRegistrationChecklist(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	var sd struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen\n"}, &sd)
	path := "/api/songs/" + itoa(sd.ID) + "/rights"
	var sr songRightsRes
	if code := a.do("PUT", path, map[string]any{"own": true, "buma_work": "W-123456", "buma_at": "2026-12-01"}, &sr); code != 200 ||
		sr.BumaWork != "W-123456" || sr.BumaAt != "2026-12-01" || !sr.IsOwn || sr.Own == nil || !*sr.Own {
		t.Fatalf("registered = %d %+v", code, sr)
	}
	if code := a.do("PUT", path, map[string]any{"buma_at": "1 dec"}, nil); code != 400 {
		t.Fatalf("bad date = %d", code)
	}
	// A take that is not one of this song's published takes has no ISRC line.
	if code := a.do("PUT", path+"/takes/12345", map[string]any{"isrc": "NL-A1B-26-00001"}, nil); code != 404 {
		t.Fatalf("unknown take = %d", code)
	}
	for in, want := range map[string]bool{"NL-A1B-26-00001": true, "nla1b2600001": true, "": true, "NL-A1B-26-0001": false, "12-345-67-89012": false} {
		if _, ok := CleanISRC(in); ok != want {
			t.Errorf("ISRC %q ok = %v", in, ok)
		}
	}
}

// A take, made by hand in the database as the publish step would.
func addTake(t *testing.T, st *store.Store, ws, song int64, day string, dur float64) int64 {
	t.Helper()
	res, err := st.DB.Exec(`INSERT INTO recordings(workspace_id, name, day, ext, mime, size, received, state, duration, chapters_json, visibility, source_rev, created_at, updated_at)
		VALUES (?, 'take', ?, 'webm', 'audio/webm', 1, 1, 'published', ?, ?, 'band', 1, 0, 0)`, ws, day, dur, `[{"id":"abcdefgh","start":0,"end":1,"song":`+itoa(song)+`}]`)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return id
}

func TestTakeISRC(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	var sd struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen\n"}, &sd)
	take := addTake(t, st, ws, sd.ID, "2026-12-01", 200)
	var sr songRightsRes
	if code := a.do("PUT", "/api/songs/"+itoa(sd.ID)+"/rights/takes/"+itoa(take), map[string]any{"isrc": "nl-a1b-26-00001", "sena_at": "2026-12-02"}, &sr); code != 200 ||
		len(sr.Takes) != 1 || sr.Takes[0].ISRC != "NLA1B2600001" || sr.Takes[0].SenaAt != "2026-12-02" {
		t.Fatalf("isrc = %d %+v", code, sr)
	}
}

func TestCreditsExport(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	ida, idb := myMemberID(t, a), myMemberID(t, b)
	var s1, s2, s3 struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Samen\n"}, &s1)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Oud Lied\nArtist: De Ouden\n"}, &s2)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Nog Niks\n"}, &s3)
	var set creditSetRes
	a.do("POST", "/api/songs/"+itoa(s1.ID)+"/credits", map[string]any{"lines": []map[string]any{
		{"role": "componist", "member": ida, "share": 66.67}, {"role": "componist", "member": idb, "share": 33.33}, {"role": "tekst", "member": ida, "share": 100}}}, &set)
	b.do("POST", "/api/songs/"+itoa(s1.ID)+"/credits/"+itoa(set.ID)+"/accept", nil, nil)
	a.do("PUT", "/api/songs/"+itoa(s1.ID)+"/rights", map[string]any{"buma_work": "W-1", "buma_at": "2026-12-01"}, nil)
	a.do("POST", "/api/songs/"+itoa(s2.ID)+"/credits", map[string]any{"lines": []map[string]any{{"role": "componist", "name": "J. Ouden", "share": 100}}}, nil)

	code, body, hdr := a.raw("GET", "/api/rights/credits.csv", nil, nil)
	if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "text/csv") || !strings.Contains(hdr.Get("Content-Disposition"), "credits-band.csv") {
		t.Fatalf("csv = %d %v", code, hdr)
	}
	r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))))
	r.Comma = ';'
	rows, err := r.ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	got := []string{}
	for _, row := range rows {
		got = append(got, strings.Join(row, "|"))
	}
	want := []string{
		"Titel|Artiest|Eigen werk / cover|Status|Rol|Naam|Lid van de band|Aandeel (%)|Buma werknummer|Buma geregistreerd|Voorgesteld door|Gekopieerd uit",
		"Nog Niks||Eigen werk|geen credits||||||||",
		"Oud Lied|De Ouden|Cover|akkoord|Muziek|J. Ouden|nee|100|||Anna|",
		"Samen||Eigen werk|akkoord|Muziek|Anna|ja|66,67|W-1|01-12-2026|Anna|",
		"Samen||Eigen werk|akkoord|Muziek|Bas|ja|33,33|W-1|01-12-2026|Anna|",
		"Samen||Eigen werk|akkoord|Tekst|Anna|ja|100|W-1|01-12-2026|Anna|",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("csv rows:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestCreditsTravelWithACopy(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Koperkapel")
	s1, s2 := slugOf(t, st, w1), slugOf(t, st, w2)
	a := joined(t, ts, st, w1, "Anna")
	joinWith(t, a, st, w2, "Anna")
	b := joined(t, ts, st, w1, "Bas")
	var sd struct{ ID int64 }
	a.do("POST", "/api/b/"+s1+"/songs", map[string]string{"body": "Title: Samen\n"}, &sd)
	var me1, me2 struct{ ID int64 }
	a.do("GET", "/api/b/"+s1+"/me", nil, &me1)
	a.do("GET", "/api/b/"+s2+"/me", nil, &me2)
	var set creditSetRes
	a.do("POST", "/api/b/"+s1+"/songs/"+itoa(sd.ID)+"/credits", map[string]any{"lines": []map[string]any{
		{"role": "componist", "member": me1.ID, "share": 50}, {"role": "componist", "member": myMemberID(t, b), "share": 50}}}, &set)
	b.do("POST", "/api/songs/"+itoa(sd.ID)+"/credits/"+itoa(set.ID)+"/accept", nil, nil)
	a.do("PUT", "/api/b/"+s1+"/songs/"+itoa(sd.ID)+"/rights", map[string]any{"own": true, "buma_work": "W-9"}, nil)
	var out struct{ Song struct{ ID int64 } }
	if c := a.do("POST", "/api/b/"+s1+"/songs/"+itoa(sd.ID)+"/copy", map[string]any{"to": s2}, &out); c != 201 {
		t.Fatalf("copy = %d", c)
	}
	var sr songRightsRes
	a.do("GET", "/api/b/"+s2+"/songs/"+itoa(out.Song.ID)+"/credits", nil, &sr)
	if sr.Current == nil || sr.Current.State != "akkoord" || sr.Current.Origin != "De Wolven" || len(sr.Current.Lines) != 2 ||
		sr.Current.Lines[0].Member != me2.ID || sr.Current.Lines[1].Member != 0 || sr.Current.Lines[1].Name != "Bas" || sr.BumaWork != "W-9" {
		t.Fatalf("copied credits = %+v", sr)
	}
}

func TestBumaSetlist(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Testband")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	ida, idb := myMemberID(t, a), myMemberID(t, b)
	var own, cover, bare struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Samen\nDuur: 3:45\n\n[V]\nC\n"}, &own)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Oud Lied\nArtist: De Ouden\n"}, &cover)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Kaal\nCredits: Anna & Bas\n"}, &bare)
	var set creditSetRes
	a.do("POST", "/api/songs/"+itoa(own.ID)+"/credits", map[string]any{"lines": []map[string]any{
		{"role": "componist", "member": ida, "share": 50}, {"role": "componist", "member": idb, "share": 50}, {"role": "tekst", "member": ida, "share": 100}}}, &set)
	b.do("POST", "/api/songs/"+itoa(own.ID)+"/credits/"+itoa(set.ID)+"/accept", nil, nil)
	a.do("POST", "/api/songs/"+itoa(cover.ID)+"/credits", map[string]any{"lines": []map[string]any{{"role": "componist", "name": "J. Ouden", "share": 100}}}, nil)
	take := addTake(t, st, ws, cover.ID, "2026-12-12", 201.6)
	_ = take

	var p store.Played
	if code := a.do("POST", "/api/played", map[string]any{"day": "2026-12-12", "kind": "optreden", "place": "Café de Zon, Utrecht",
		"items": []map[string]any{{"song": own.ID}, {"song": cover.ID}, {"song": bare.ID}, {"title": "Jam in E"}}}, &p); code != 201 {
		t.Fatalf("played = %d", code)
	}
	var sheet store.BumaSheet
	if code := a.do("GET", "/api/played/"+itoa(p.ID)+"/buma", nil, &sheet); code != 200 {
		t.Fatalf("buma json = %d", code)
	}
	if sheet.Band != "De Testband" || sheet.Venue != "Café de Zon" || sheet.City != "Utrecht" || sheet.Deadline != "2026-12-19" || len(sheet.Rows) != 4 {
		t.Fatalf("sheet = %+v", sheet)
	}
	r0, r1, r2, r3 := sheet.Rows[0], sheet.Rows[1], sheet.Rows[2], sheet.Rows[3]
	if r0.Composers != "Anna, Bas" || r0.Lyricists != "Anna" || r0.Own != "eigen" || r0.Duration != 225 || r0.CreditState != "akkoord" || r0.Rightholders() != "Muziek: Anna, Bas; Tekst: Anna" {
		t.Fatalf("own row = %+v", r0)
	}
	if r1.Own != "cover" || r1.Original != "De Ouden" || r1.Composers != "J. Ouden" || r1.Duration != 0 {
		t.Fatalf("cover row = %+v", r1) // the take is not of this night (no event), so no duration
	}
	if r2.Rightholders() != "Anna & Bas" || r2.CreditState != "" || r3.Own != "" || r3.Title != "Jam in E" {
		t.Fatalf("bare and los rows = %+v %+v", r2, r3)
	}

	// CSV: one row per song with the detail columns.
	code, body, hdr := a.raw("GET", "/api/played/"+itoa(p.ID)+"/buma?format=csv", nil, nil)
	if code != 200 || !strings.Contains(hdr.Get("Content-Disposition"), "buma-setlijst-2026-12-12-cafe-de-zon.csv") {
		t.Fatalf("csv = %d %v", code, hdr)
	}
	cr := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))))
	cr.Comma = ';'
	rows, _ := cr.ReadAll()
	if len(rows) != 5 || strings.Join(rows[1], "|") != "12-12-2026|Café de Zon|Utrecht|De Testband|1|Samen|Anna, Bas|Anna||Muziek: Anna, Bas; Tekst: Anna|3:45|225|Eigen werk||akkoord" ||
		strings.Join(rows[2], "|") != "12-12-2026|Café de Zon|Utrecht|De Testband|2|Oud Lied|J. Ouden|||Muziek: J. Ouden|||Cover|De Ouden|akkoord" ||
		rows[4][5] != "Jam in E" || rows[4][14] != "los nummer" {
		t.Fatalf("csv rows = %q", rows)
	}

	// XLSX: a zip with Buma's two tabs and the details.
	code, body, hdr = a.raw("GET", "/api/played/"+itoa(p.ID)+"/buma?format=xlsx", nil, nil)
	if code != 200 || hdr.Get("Content-Type") != "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" {
		t.Fatalf("xlsx = %d %v", code, hdr)
	}
	z, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{}
	for _, f := range z.File {
		rc, _ := f.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		files[f.Name] = string(b)
	}
	for _, want := range []string{"[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml"} {
		if _, ok := files[want]; !ok {
			t.Fatalf("xlsx misses %s", want)
		}
	}
	if wb := files["xl/workbook.xml"]; !strings.Contains(wb, `name="Speellijst Nederland"`) || !strings.Contains(wb, `name="Repertoire A"`) {
		t.Fatalf("workbook = %s", wb)
	}
	s1, s2 := files["xl/worksheets/sheet1.xml"], files["xl/worksheets/sheet2.xml"]
	for _, want := range []string{">Naam uitvoerend artiest<", ">De Testband<", ">12-12-2026<", ">Café de Zon<", ">Utrecht<", ">Repertoire A - B - C - D<"} {
		if !strings.Contains(s1, want) {
			t.Errorf("sheet1 misses %s", want)
		}
	}
	for _, want := range []string{">Titel<", ">Rechthebbenden<", ">Samen<", ">Muziek: Anna, Bas; Tekst: Anna<", ">Oud Lied<", ">Muziek: J. Ouden<", ">Jam in E<"} {
		if !strings.Contains(s2, want) {
			t.Errorf("sheet2 misses %s", want)
		}
	}
	if code := a.do("GET", "/api/played/"+itoa(p.ID)+"/buma?format=pdf", nil, nil); code != 400 {
		t.Fatalf("unknown format = %d", code)
	}
}

func TestBumaReminderTiming(t *testing.T) {
	for _, c := range []struct {
		today string
		due   bool
		left  int
	}{
		{"2026-12-12", false, 0}, // the gig itself
		{"2026-12-13", true, 6},
		{"2026-12-18", true, 1},
		{"2026-12-19", true, 0}, // the last day
		{"2026-12-20", false, 0},
		{"2026-12-11", false, 0},
	} {
		if due, left := store.BumaDue("2026-12-12", c.today); due != c.due || left != c.left {
			t.Errorf("%s: %v %d, want %v %d", c.today, due, left, c.due, c.left)
		}
	}

	// The store's clock: open gigs on a given day.
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	var sd struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n"}, &sd)
	mk := func(day, kind string) int64 {
		var p store.Played
		if code := a.do("POST", "/api/played", map[string]any{"day": day, "kind": kind, "items": []map[string]any{{"song": sd.ID}}}, &p); code != 201 {
			t.Fatalf("played %s = %d", day, code)
		}
		return p.ID
	}
	gig := mk("2025-06-12", "optreden")
	mk("2025-06-12", "repetitie") // rehearsals have no setlist to file
	open := func(day string) []store.BumaOpen {
		st.Now = func() time.Time { d, _ := time.ParseInLocation("2006-01-02", day, time.Local); return d.Add(12 * time.Hour) }
		g, err := st.BumaOpenGigs(ctx, ws)
		if err != nil {
			t.Fatal(err)
		}
		return g
	}
	if g := open("2025-06-12"); len(g) != 0 {
		t.Fatalf("on the day = %+v", g)
	}
	if g := open("2025-06-14"); len(g) != 1 || g[0].Played != gig || g[0].Left != 5 {
		t.Fatalf("two days later = %+v", g)
	}
	if g := open("2025-06-19"); len(g) != 1 || g[0].Left != 0 {
		t.Fatalf("last day = %+v", g)
	}
	if g := open("2025-06-20"); len(g) != 0 {
		t.Fatalf("after the week = %+v", g)
	}

	// Over HTTP (the server's own clock): a gig yesterday is due for lids
	// until it is marked filed.
	yesterday := time.Now().AddDate(0, 0, -1).Format("2006-01-02")
	g2 := mk(yesterday, "optreden")
	b := joined(t, ts, st, ws, "Bas")
	if noticeKinds(t, a)["buma"] != 1 || noticeKinds(t, b)["buma"] != 1 {
		t.Fatalf("buma notices: %v %v", noticeKinds(t, a), noticeKinds(t, b))
	}
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, myMemberID(t, b))
	if noticeKinds(t, b)["buma"] != 0 {
		t.Fatal("only lids are reminded")
	}
	var sheet store.BumaSheet
	if code := a.do("PUT", "/api/played/"+itoa(g2)+"/buma", map[string]string{"state": "ingediend"}, &sheet); code != 200 || sheet.State != "ingediend" || sheet.StateBy != "Anna" {
		t.Fatalf("filed = %d %+v", code, sheet)
	}
	if noticeKinds(t, a)["buma"] != 0 {
		t.Fatal("filed: the reminder goes")
	}
	if code := a.do("PUT", "/api/played/"+itoa(g2)+"/buma", map[string]string{"state": ""}, nil); code != 200 || noticeKinds(t, a)["buma"] != 1 {
		t.Fatal("reopened: the reminder is back")
	}
	if code := a.do("PUT", "/api/played/"+itoa(g2)+"/buma", map[string]string{"state": "later"}, nil); code != 400 {
		t.Fatalf("bad state = %d", code)
	}
}

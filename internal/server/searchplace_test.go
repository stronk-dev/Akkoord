package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// W38 (A1 4D): search lands at the place it points to and speaks every
// language. A song-text hit carries the section and the line; a version's
// own text is found and opens that version; a rehearsal note is found and
// opens its rehearsal at the note; the server sends labels as i18n keys, never
// Dutch words; and each group keeps the item's own audience.
func TestSearchLandsAtThePlace(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Koper")
	other, _ := st.CreateWorkspace(ctx, "Strijkers")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	fan := joined(t, ts, st, ws, "Joris")
	x := joined(t, ts, st, other, "Xander")
	if _, err := st.DB.Exec(`UPDATE members SET tier='aanhang' WHERE id=?`, meID(fan)); err != nil {
		t.Fatal(err)
	}

	type hit struct {
		Kind, Title, Href string
		Facts             []struct {
			K string
			T string
			A map[string]string
			N *int
		}
		Hitl *struct {
			K string
			A map[string]string
		}
	}
	find := func(c *client, q string) (map[string][]hit, string) {
		t.Helper()
		var res struct {
			Groups []struct {
				Kind string
				Hits []hit
			}
		}
		code, body, _ := c.raw("GET", "/api/search?q="+strings.ReplaceAll(q, " ", "+"), nil, nil)
		if code != 200 {
			t.Fatalf("search %q = %d %s", q, code, body)
		}
		json.Unmarshal(body, &res)
		var groups struct{ Groups json.RawMessage }
		json.Unmarshal(body, &groups) // the results only (the answer also echoes q)
		out := map[string][]hit{}
		for _, g := range res.Groups {
			out[g.Kind] = g.Hits
		}
		return out, string(groups.Groups)
	}

	// The text hit: section and row (0-based, the sheet's data-r / data-ln).
	song, _ := mkSong(t, a, "Title: Zomerregen\nKey: Am\n\n[Couplet 1]\nAm7 Dmaj7\nde stoep is warm\n\n[Couplet 2]\nde fietsen staan te glimmen\nde goot zingt met ons mee\n")
	res, raw := find(b, "goot zingt")
	if len(res["song"]) != 1 || res["song"][0].Href != "/liedjes/"+itoa(song)+"?sectie=Couplet+2&regel=9" {
		t.Fatalf("a text hit should open at the section and line: %s", raw)
	}
	h := res["song"][0]
	if h.Hitl == nil || h.Hitl.K != "search.inText" || h.Hitl.A["line"] != "de goot zingt met ons mee" {
		t.Fatalf("the text hit should say where as a key: %s", raw)
	}
	// Facts are keys or literal names, never Dutch labels.
	keyed := map[string]bool{}
	for _, f := range h.Facts {
		keyed[f.K] = true
	}
	if !keyed["search.key"] || !keyed["songs.stSuggestie"] && !keyed["songs.stUitzoeken"] && !keyed["songs.stOefenen"] && !keyed["songs.stKlaar"] {
		t.Fatalf("song facts should be keys: %s", raw)
	}

	// A version's own text: found, opening that version at its line.
	d := getVerSong(t, a, song)
	var v struct {
		ID  int64
		Rev int64
	}
	want(t, a.do("POST", "/api/songs/"+itoa(song)+"/versions", map[string]any{"base": d.Rev, "name": "Akoestisch"}, &v), 201)
	vd := getVerSong(t, a, v.ID)
	want(t, a.do("PUT", "/api/songs/"+itoa(v.ID), map[string]any{"body": vd.Body + "\n[Slot]\nhet kampvuur dooft\n", "base": vd.Rev}, nil), 200)
	res, raw = find(b, "kampvuur")
	if len(res["song"]) != 1 || !strings.HasPrefix(res["song"][0].Href, "/liedjes/"+itoa(song)+"?versie="+itoa(v.ID)+"&sectie=Slot&regel=") || res["song"][0].Title != "Zomerregen" {
		t.Fatalf("a version's text should be found and open that version: %s", raw)
	}
	vk := false
	for _, f := range res["song"][0].Facts {
		vk = vk || f.K == "search.version" && f.A["name"] == "Akoestisch"
	}
	if !vk {
		t.Fatalf("a version hit should name its version: %s", raw)
	}
	// The band version's text is the song's: one hit, the song itself.
	if res, raw = find(b, "stoep is warm"); len(res["song"]) != 1 || strings.Contains(res["song"][0].Href, "versie=") {
		t.Fatalf("the song and its band version should be one hit: %s", raw)
	}

	// A rehearsal note: found by its words, opening its rehearsal at the note.
	var ev struct{ ID int64 }
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-12", "part": "avond", "kind": "repetitie", "place": "Studio Vlinder"}, &ev), 201)
	var ag struct{ Rev int64 }
	a.do("GET", "/api/agenda/"+itoa(ev.ID), nil, &ag)
	want(t, a.do("PUT", "/api/agenda/"+itoa(ev.ID), map[string]any{"rev": ag.Rev, "items": []any{map[string]any{"id": "it1", "song": song, "section": "Couplet 2"}}}, nil), 200)
	var note struct{ ID int64 }
	want(t, a.do("POST", "/api/agenda/"+itoa(ev.ID)+"/notes", map[string]any{"item": "it1", "song": song, "section": "Couplet 2", "text": "brug te snel ingezet"}, &note), 201)
	res, raw = find(b, "brug te snel")
	if len(res["note"]) != 1 || res["note"][0].Href != "/afspraak/"+itoa(ev.ID)+"#n"+itoa(note.ID) || res["note"][0].Title != "Zomerregen" {
		t.Fatalf("a rehearsal note should open its rehearsal at the note: %s", raw)
	}
	if len(res["conv"]) != 0 {
		t.Fatalf("a rehearsal note is listed once, as a note: %s", raw)
	}
	// Who may see: not aanhang, not another band.
	for _, c := range []*client{fan, x} {
		if _, raw := find(c, "brug te snel"); strings.Contains(raw, "brug") || strings.Contains(raw, "/afspraak/") {
			t.Fatalf("a rehearsal note leaked: %s", raw)
		}
		if _, raw := find(c, "kampvuur"); strings.Contains(raw, "kampvuur") || strings.Contains(raw, "versie=") {
			t.Fatalf("a version leaked: %s", raw)
		}
	}

	// Server labels are keys: no Dutch word in any answer.
	mkSong(t, a, "Title: \n\n[Intro]\nC\nnaamloosregel\n")
	for _, q := range []string{"goot zingt", "kampvuur", "brug te snel", "naamloosregel", "Zomerregen", "Am"} {
		_, raw := find(b, q)
		for _, nl := range []string{"in de tekst", "Toonsoort", "Naamloos", "Suggestie", "Uitzoeken", "Oefenen", "archief", "notitie:", "Repetitienotities", "Kanaal", "Onderwerp", "liedjes", "persoonlijk", "van de band"} {
			if strings.Contains(raw, `"`+nl) {
				t.Fatalf("%q: Dutch label %q in the answer: %s", q, nl, raw)
			}
		}
	}
}

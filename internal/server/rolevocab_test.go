package server

import (
	"slices"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A part of the line-up is chosen from the band's roles (J49): what members
// play, usual players first, then the songs' Bezetting and the common parts.
// The automatic line-up puts every lid on each usual role; roles typed
// before are matched to the vocabulary or kept as typed, never dropped.
func TestLineupRoleVocab(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "De Wolven")
	noor, bram := joined(t, ts, st, ws, "Noor"), joined(t, ts, st, ws, "Bram")
	nid, bid := meID(noor), meID(bram)
	want(t, noor.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang", "gitaar"}, "usual": []string{"zang", "gitaar"}}, nil), 200)
	want(t, bram.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"basgitaar", "zang"}, "usual": []string{"basgitaar"}}, nil), 200)
	song, _ := mkSong(t, noor, "Title: Avondlicht\n\n[Vers]\nC\n")
	if _, err := st.DB.Exec(`INSERT INTO song_role_revisions(workspace_id, song_id, author_id, base, part_key, body) VALUES (?,?,?,?,?,?)`,
		ws, song, nid, "", "x", `[{"key":"x","label":"Trompet","instrument":"Trompet","state":"open","players":[]}]`); err != nil {
		t.Fatal(err)
	}

	var p struct {
		Lineup      []store.LineupSlot
		LineupSet   bool             `json:"lineup_set"`
		Vocab       []store.RoleWord `json:"role_vocab"`
		Instruments []string         `json:"role_instruments"`
	}
	want(t, noor.do("GET", dec, nil, &p), 200)
	// The starting line-up: Noor sings and plays guitar, Bram's basgitaar is the band's bas.
	if p.LineupSet || !slices.Equal(p.Lineup, []store.LineupSlot{{Role: "gitaar", Member: nid}, {Role: "zang", Member: nid}, {Role: "bas", Member: bid}}) {
		t.Fatalf("automatic line-up = %+v", p.Lineup)
	}
	roles := []string{}
	for _, w := range p.Vocab {
		roles = append(roles, w.Role+":"+w.Source)
	}
	if !slices.Equal(roles, []string{"zang:leden", "bas:leden", "gitaar:leden", "trompet:liedjes", "drums:gangbaar", "toetsen:gangbaar"}) {
		t.Fatalf("vocabulary = %v", roles)
	}
	if z := p.Vocab[0]; !slices.Equal(z.Usual, []int64{nid}) || !slices.Equal(z.Plays, []int64{nid, bid}) {
		t.Fatalf("zang: usual and who plays = %+v", z)
	}
	if p.Vocab[3].Songs != 1 || !slices.Contains(p.Instruments, "contrabas") {
		t.Fatalf("song parts and instruments = %+v %v", p.Vocab[3], p.Instruments)
	}

	// A line-up saved before the vocabulary: matched by case and synonym, an unknown role kept as typed.
	for i, r := range []string{"Zanger", "Leadgitaar", "Drummer", "BAS", "Blazers"} {
		st.DB.Exec(`INSERT INTO band_lineup(workspace_id, pos, role, member_id) VALUES (?,?,?,NULL)`, ws, i, r)
	}
	want(t, noor.do("GET", dec, nil, &p), 200)
	got := []string{}
	for _, sl := range p.Lineup {
		got = append(got, sl.Role)
	}
	if !slices.Equal(got, []string{"zang", "Leadgitaar", "drums", "bas", "trompet"}) {
		t.Fatalf("matched line-up = %v", got)
	}
	if slices.ContainsFunc(p.Vocab, func(w store.RoleWord) bool { return w.Role == "Leadgitaar" || w.Role == "leadgitaar" }) {
		t.Fatal("a role typed before is no vocabulary")
	}

	// Saving names each part from the vocabulary; an unknown role stays; a new normalised one joins the vocabulary.
	slots := []store.LineupSlot{{Role: " Zangeres ", Member: nid}, {Role: "basgitaar", Member: bid}, {Role: "Leadgitaar"}, {Role: "slide gitaar", Member: nid}}
	want(t, noor.do("PUT", "/api/planner/lineup", map[string]any{"slots": slots}, nil), 200)
	var stored []string
	rows, _ := st.DB.Query(`SELECT role FROM band_lineup WHERE workspace_id = ? ORDER BY pos`, ws)
	for rows.Next() {
		var r string
		rows.Scan(&r)
		stored = append(stored, r)
	}
	rows.Close()
	if !slices.Equal(stored, []string{"zang", "bas", "Leadgitaar", "slide gitaar"}) {
		t.Fatalf("stored = %v", stored)
	}
	want(t, noor.do("GET", dec, nil, &p), 200)
	if !slices.ContainsFunc(p.Vocab, func(w store.RoleWord) bool { return w.Role == "slide gitaar" && w.Source == "bezetting" }) {
		t.Fatalf("a role added to the line-up is vocabulary = %+v", p.Vocab)
	}
}

package server

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One agreement for one date (J12): Sam plays bass; on Thursday Ivo, a dep,
// plays bass and Sam sings the tweede stem on one song. Before anything is
// agreed a dep's usual role makes nobody's part; an offer is not a decision
// about the other players; the date's swap moves the role (bass), never the
// person's other parts (Sam keeps the shaker on Kade); next week the usual
// line-up holds.
func TestDateSwapMovesTheRole(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Proefband")
	noor := joined(t, ts, st, ws, "Noor")
	sam := joined(t, ts, st, ws, "Sam")
	ivo := joined(t, ts, st, ws, "Ivo")
	lies := joined(t, ts, st, ws, "Lies")
	nid, sid, iid, lid := meID(noor), meID(sam), meID(ivo), meID(lies)
	want(t, noor.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"gitaar", "zang"}}, nil), 200)
	want(t, sam.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil), 200)
	want(t, ivo.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil), 200)
	want(t, lies.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"drums"}}, nil), 200)
	want(t, noor.do("PUT", "/api/members/"+itoa(iid)+"/tier", map[string]any{"tier": "invaller"}, nil), 200)

	hav, _ := mkSong(t, noor, "Title: Havenlicht\n\n[Couplet]\nG D\nla la\n")
	dijk, _ := mkSong(t, noor, "Title: Dijkweg\n\n[Couplet]\nG D\nla la\n")
	kade, _ := mkSong(t, noor, "Title: Kade\n\n[Couplet]\nG D\nla la\n")
	var set store.Setlist
	want(t, noor.do("POST", "/api/setlists", map[string]any{"name": "Repetitieset", "items": []SetItem{{Song: hav}, {Song: dijk}, {Song: kade}}}, &set), 201)
	var thu, next store.Event
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": "2030-03-07", "part": "avond", "kind": "repetitie", "state": "bevestigd", "setlist": set.ID}, &thu), 201)
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": "2030-03-14", "part": "avond", "kind": "repetitie", "state": "bevestigd", "setlist": set.ID}, &next), 201)
	name := map[int64]string{nid: "Noor", sid: "Sam", iid: "Ivo", lid: "Lies"}
	// One set per gig (M18): next week links its own copy of the set.
	setOf := map[int64]int64{thu.ID: thu.Setlist, next.ID: next.Setlist}
	if thu.Setlist != set.ID || next.Setlist == set.ID || next.Setlist == 0 {
		t.Fatalf("sets: thu %d, next %d, made %d", thu.Setlist, next.Setlist, set.ID)
	}
	evening := func(ev int64) string { return "?set=" + itoa(setOf[ev]) + "&event=" + itoa(ev) }
	// who: "bas" → "Sam+Ivo(aanbod)" on one song at one date; "-" without that part.
	who := func(c *client, song, ev int64, label string) string {
		t.Helper()
		path := "/api/songroles/" + itoa(song)
		if ev != 0 {
			path += evening(ev)
		}
		var r store.SongRoles
		want(t, c.do("GET", path, nil, &r), 200)
		for _, p := range r.Parts {
			if strings.Contains(strings.ToLower(p.Label), label) {
				var out []string
				for _, a := range p.Players {
					n := name[a.ID]
					if a.Offer {
						n += "(aanbod)"
					}
					out = append(out, n)
				}
				return strings.Join(out, "+")
			}
		}
		return "-"
	}
	expect := func(what, got, wantS string) {
		t.Helper()
		if got != wantS {
			t.Errorf("%s = %q, want %q", what, got, wantS)
		}
	}

	// 1. Before anything is agreed: Sam alone on bass, at the song and on Thursday.
	expect("song bass before any agreement", who(sam, hav, 0, "bas"), "Sam")
	expect("Thursday bass before any agreement", who(sam, hav, thu.ID, "bas"), "Sam")

	// Sam's standing shaker part on Kade (a song decision).
	var r store.SongRoles
	want(t, noor.do("GET", "/api/songroles/"+itoa(kade), nil, &r), 200)
	shaker := store.SongPart{Label: "shaker", Instrument: "percussie", State: "assigned", Players: []store.SongPlayer{{ID: sid}}}
	want(t, noor.do("PUT", "/api/songroles/"+itoa(kade), store.RoleEdit{Base: r.Base, Part: &shaker}, nil), 200)

	// 2. Ivo offers bass on Havenlicht for Thursday: an offer, not an assignment.
	want(t, ivo.do("GET", "/api/songroles/"+itoa(hav)+evening(thu.ID), nil, &r), 200)
	bas := r.Parts[slices.IndexFunc(r.Parts, func(p store.SongPart) bool { return p.Label == "bas" })]
	bas.Players = append(slices.Clone(bas.Players), store.SongPlayer{ID: iid, Offer: true})
	want(t, ivo.do("PUT", "/api/songroles/"+itoa(hav)+evening(thu.ID), store.RoleEdit{Base: r.Base, Key: bas.Key, Part: &bas}, nil), 200)
	expect("Thursday bass after the offer", who(sam, hav, thu.ID, "bas"), "Sam+Ivo(aanbod)")
	expect("next week's bass after the offer", who(sam, hav, next.ID, "bas"), "Sam")

	// The agreement: on Thursday Ivo plays bass and Sam comes without it (role
	// apart from attendance); Sam sings the tweede stem on Havenlicht only.
	date := []store.LineupSlot{{Role: "gitaar", Member: nid}, {Role: "zang", Member: nid, OwnPart: true}, {Role: "bas", Member: iid}, {Role: "drums", Member: lid}, {Member: sid}}
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(thu.ID)+"/lineup", map[string]any{"slots": date}, nil), 200)
	want(t, noor.do("GET", "/api/songroles/"+itoa(hav)+evening(thu.ID), nil, &r), 200)
	own := true
	stem := store.SongPart{Label: "tweede stem", Instrument: "zang", OwnPart: &own, State: "assigned", Players: []store.SongPlayer{{ID: sid}}}
	want(t, noor.do("PUT", "/api/songroles/"+itoa(hav)+evening(thu.ID), store.RoleEdit{Base: r.Base, Part: &stem}, nil), 200)

	// 3. Thursday: the offer no longer freezes Havenlicht; bass moved, the shaker did not.
	expect("Thursday Havenlicht bass", who(sam, hav, thu.ID, "bas"), "Ivo")
	expect("Thursday Havenlicht tweede stem", who(sam, hav, thu.ID, "stem"), "Sam")
	expect("Thursday Dijkweg bass", who(sam, dijk, thu.ID, "bas"), "Ivo")
	expect("Thursday Dijkweg tweede stem", who(sam, dijk, thu.ID, "stem"), "-")
	expect("Thursday Kade bass", who(sam, kade, thu.ID, "bas"), "Ivo")
	expect("Thursday Kade shaker", who(sam, kade, thu.ID, "shaker"), "Sam")
	// The set summary (rehearsal, set, Oefenen) reads the same.
	var list []store.SongRoles
	want(t, sam.do("GET", "/api/songroles"+evening(thu.ID), nil, &list), 200)
	for _, s := range list {
		for _, p := range s.Parts {
			for _, a := range p.Players {
				if a.ID == sid && strings.Contains(p.Label, "bas") {
					t.Errorf("Thursday summary still gives Sam bass on %s", s.Title)
				}
			}
		}
	}
	// Next week the usual line-up holds.
	expect("next week Havenlicht bass", who(sam, hav, next.ID, "bas"), "Sam")
	expect("next week Havenlicht tweede stem", who(sam, hav, next.ID, "stem"), "-")
	expect("next week Kade shaker", who(sam, kade, next.ID, "shaker"), "Sam")
	// The song itself is unchanged.
	expect("song bass", who(noor, hav, 0, "bas"), "Sam")
	expect("song Kade shaker", who(noor, kade, 0, "shaker"), "Sam")
}

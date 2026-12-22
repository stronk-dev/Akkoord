package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// E91: learn these songs by Friday. From a gig, one action puts exactly that
// gig's set on the stand-in's list, in set order over every set; each song
// carries the slot's key, capo, version and reference; the band sees only a
// count, and only when the stand-in shares it; a changed set says so.
func TestLeerlijstFromGig(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	v := joined(t, ts, st, ws, "Vera")
	vid := meID(v)
	want(t, a.do("PUT", "/api/members/"+itoa(vid)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)

	s1 := newSong(t, a, "Title: Eerste\nKey: G\n\n[Couplet]\nG\nla\n")
	s2 := newSong(t, a, "Title: Tweede\nKey: C\n\n[Couplet]\nC\nla\n")
	s3 := newSong(t, a, "Title: Derde\nKey: Am\n\n[Couplet]\nAm\nla\n")
	other := newSong(t, a, "Title: Elders\nKey: D\n\n[Couplet]\nD\nla\n")
	// Derde has an acoustic version that the set plays.
	d3 := getVerSong(t, a, s3)
	var fork store.Version
	want(t, a.do("POST", "/api/songs/"+itoa(s3)+"/versions", map[string]any{"base": d3.Rev, "name": "Akoestisch"}, &fork), 201)
	rec := uploadRec(t, a, "Repetitie", true)
	if _, err := st.DB.Exec(`INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at) VALUES(?,?,?,'c1',1)`, ws, fork.ID, rec); err != nil {
		t.Fatal(err)
	}

	// Friday: two sets. Tweede a tone up with capo 2; Derde in its version.
	items := []any{
		map[string]any{"song": s1},
		map[string]any{"song": s2, "transpose": 2, "capo": 2},
		map[string]any{"break": true, "note": "Pauze"},
		map[string]any{"song": s3, "version": fork.ID},
		map[string]any{"song": s1}, // played twice: once on the list
	}
	var friday struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Vrijdag", "items": items}, &friday), 201)
	var later struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Later", "items": []any{map[string]any{"song": other}}}, &later), 201)
	day := time.Now().AddDate(0, 0, 3).Format("2006-01-02")
	var gig, next struct{ ID int64 }
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 1).Format("2006-01-02"), "part": "avond", "kind": "optreden", "place": "Eerder", "setlist": later.ID}, &next), 201)
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "De Kroeg", "setlist": friday.ID}, &gig), 201)
	var bare struct{ ID int64 }
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "middag", "kind": "optreden", "place": "Zonder set"}, &bare), 201)

	// Only a lid makes it; an event without a set has nothing to learn.
	want(t, v.do("POST", "/api/leerlijsten", map[string]any{"member": vid, "event": gig.ID}, nil), 403)
	var out map[string]any
	if code := a.do("POST", "/api/leerlijsten", map[string]any{"member": vid, "event": bare.ID}, &out); code != 409 || out["no_set"] != true {
		t.Fatalf("event without a set = %d %v", code, out)
	}
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid, "event": 999999}, nil), 404)

	var made store.LearnList
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid, "event": gig.ID}, &made), 200)
	if made.Event != gig.ID || made.Total != 3 || made.EventPlace != "De Kroeg" {
		t.Fatalf("made from the gig = %+v", made)
	}
	var l store.LearnList
	want(t, v.do("GET", "/api/leerlijst", nil, &l), 200)
	if len(l.Items) != 3 || l.Items[0].Song != s1 || l.Items[1].Song != s2 || l.Items[2].Song != s3 || l.Setlist != friday.ID {
		t.Fatalf("only Friday's songs, in set order: %+v", l)
	}
	one, two, three := l.Items[0], l.Items[1], l.Items[2]
	if one.SetNo != 1 || one.SlotKey != "G" || one.Capo != 0 || !one.InSet {
		t.Fatalf("first slot = %+v", one)
	}
	if two.SetNo != 1 || two.SlotKey != "D" || two.Capo != 2 || !two.InSet {
		t.Fatalf("the slot's key and capo = %+v", two)
	}
	if three.SetNo != 2 || three.Version != fork.ID || three.VersionName != "Akoestisch" || three.Reference != rec || three.SlotKey != "Am" {
		t.Fatalf("the slot's version and its reference = %+v", three)
	}

	// The band sees the outline; the count only once Vera shares it.
	var lists []store.LearnList
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if len(lists) != 1 || lists[0].Event != gig.ID || lists[0].Done != nil || lists[0].Changed {
		t.Fatalf("band view, private = %+v", lists)
	}
	want(t, v.do("PUT", "/api/leerlijst/items/"+itoa(s2), map[string]bool{"done": true}, nil), 200)
	want(t, v.do("PUT", "/api/leerlijst/share", map[string]bool{"on": true}, nil), 200)
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if lists[0].Done == nil || *lists[0].Done != 1 || lists[0].Total != 3 {
		t.Fatalf("band view, shared = %+v", lists)
	}

	// The set changes: Tweede leaves, Elders joins. The band sees the list is
	// behind; Vera's row says it left; a remake follows the set, keeping ticks.
	var cur struct{ Rev int64 }
	want(t, a.do("GET", "/api/setlists/"+itoa(friday.ID), nil, &cur), 200)
	changed := []any{map[string]any{"song": s1}, map[string]any{"break": true}, map[string]any{"song": s3, "version": fork.ID}, map[string]any{"song": other}}
	want(t, a.do("PUT", "/api/setlists/"+itoa(friday.ID), map[string]any{"name": "Vrijdag", "items": changed, "rev": cur.Rev}, nil), 200)
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if !lists[0].Changed {
		t.Fatalf("a changed set is not flagged: %+v", lists)
	}
	l = store.LearnList{} // omitted fields must not keep the earlier read's values
	want(t, v.do("GET", "/api/leerlijst", nil, &l), 200)
	if l.Items[1].Song != s2 || l.Items[1].InSet || l.Items[1].SlotKey != "" {
		t.Fatalf("a song that left the set = %+v", l.Items[1])
	}
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid, "event": gig.ID}, nil), 200)
	l = store.LearnList{}
	want(t, v.do("GET", "/api/leerlijst", nil, &l), 200)
	// Tweede was ticked: it leaves the list and stays as history (Klaar).
	if len(l.Items) != 3 || l.Items[0].Song != s1 || l.Items[1].Song != s3 || l.Items[2].Song != other || !l.Items[2].InSet {
		t.Fatalf("remade list = %+v", l.Items)
	}
	lists = nil
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if lists[0].Changed || !lists[0].Share {
		t.Fatalf("after the remake = %+v", lists)
	}

	// Without an event, Leden's union of coming gigs stays as it was.
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid}, nil), 200)
	l = store.LearnList{}
	want(t, v.do("GET", "/api/leerlijst", nil, &l), 200)
	if l.Event != next.ID || l.Items[0].Song != other {
		t.Fatalf("Leden's list follows the next gig = %+v", l)
	}
}

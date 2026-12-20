package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One list, one tick (UX §4am): the Leerlijst is a group in the member's
// werklijst. A tick on Oefenen and a tick through the Leerlijst API are the
// same row; the band's songs cannot be removed by the member, keep the
// band's order, survive a remake with their ticks, and a removed list keeps
// what was ticked off under Klaar.
func TestOneListOneTick(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Sanne")
	v := joined(t, ts, st, ws, "Vera")
	vid := meID(v)
	s1 := newSong(t, a, "Title: Eerste\n\n[Couplet]\nC\nla\n")
	s2 := newSong(t, a, "Title: Tweede\n\n[Couplet]\nG\nla\n")
	s3 := newSong(t, a, "Title: Derde\n\n[Couplet]\nD\nla\n")
	var gig struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Zaterdag", "items": []any{map[string]any{"song": s1}, map[string]any{"song": s2}}}, &gig), 201)
	day := time.Now().AddDate(0, 0, 4).Format("2006-01-02")
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Paradiso", "setlist": gig.ID}, nil), 201)
	want(t, a.do("PUT", "/api/members/"+itoa(vid)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)

	// Vera's own item, then the band's list for Saturday.
	var own store.WorkItem
	want(t, v.do("POST", "/api/practice/work", map[string]any{"song": s3, "section": "", "note": "intro"}, &own), 201)
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid}, nil), 200)

	practice := func() store.Practice {
		t.Helper()
		var p store.Practice
		want(t, v.do("GET", "/api/practice?today="+time.Now().Format("2006-01-02"), nil, &p), 200)
		return p
	}
	p := practice()
	if p.Learn == nil || p.Learn.MadeBy != "Sanne" || p.Learn.EventDay != day || len(p.Learn.Items) != 2 {
		t.Fatalf("the list's header in Oefenen = %+v", p.Learn)
	}
	bySong := map[int64]store.WorkItem{}
	for _, w := range p.Work {
		if w.Learn != 0 {
			bySong[w.Song] = w
		}
	}
	if len(p.Work) != 3 || len(bySong) != 2 || p.Work[0].Learn == 0 || p.Work[0].Song != s1 || p.Work[2].ID != own.ID || p.Work[2].Learn != 0 {
		t.Fatalf("one list: the band's group first, then her own: %+v", p.Work)
	}
	for _, it := range p.Learn.Items {
		if it.Item != bySong[it.Song].ID {
			t.Fatalf("learn item %d not the row of the one list: %+v", it.Song, it)
		}
	}

	// Tick on Oefenen: the Leerlijst (and the band's count once shared) sees it.
	want(t, v.do("PATCH", "/api/practice/work/"+itoa(bySong[s1].ID), map[string]bool{"done": true}, nil), 200)
	var l store.LearnList
	want(t, v.do("GET", "/api/leerlijst", nil, &l), 200)
	if !l.Items[0].Done || l.Items[1].Done || *l.Done != 1 {
		t.Fatalf("tick on Oefenen not on the Leerlijst: %+v", l)
	}
	// Tick through the Leerlijst API: the same row on Oefenen.
	want(t, v.do("PUT", "/api/leerlijst/items/"+itoa(s2), map[string]bool{"done": true}, nil), 200)
	for _, w := range practice().Work {
		if w.ID == bySong[s2].ID && w.Done == 0 {
			t.Fatalf("tick through the Leerlijst not on Oefenen: %+v", w)
		}
	}
	want(t, v.do("PUT", "/api/leerlijst/items/"+itoa(s2), map[string]bool{"done": false}, nil), 200)
	want(t, v.do("PUT", "/api/leerlijst/share", map[string]bool{"on": true}, nil), 200)
	var lists []store.LearnList
	want(t, a.do("GET", "/api/leerlijsten", nil, &lists), 200)
	if len(lists) != 1 || lists[0].Done == nil || *lists[0].Done != 1 || lists[0].Total != 2 {
		t.Fatalf("the band's count = %+v", lists)
	}

	// The band's songs: ticked, not removed, and in the band's order.
	want(t, v.do("DELETE", "/api/practice/work/"+itoa(bySong[s2].ID), nil, nil), 409)
	want(t, v.do("POST", "/api/practice/work/sync", map[string]any{"token": "0123456789abcdef01", "action": "remove", "id": bySong[s2].ID}, nil), 409)
	want(t, v.do("PUT", "/api/practice/work/order", map[string]any{"ids": []int64{own.ID, bySong[s2].ID}}, nil), 204)
	for _, w := range practice().Work {
		if w.ID == bySong[s2].ID && w.Pos != bySong[s2].Pos {
			t.Fatalf("order moved a Leerlijst song: %+v", w)
		}
	}
	// Adding the same song from the song page finds the one open row.
	var again store.WorkItem
	want(t, v.do("POST", "/api/practice/work", map[string]any{"song": s2, "section": ""}, &again), 200)
	if again.ID != bySong[s2].ID {
		t.Fatalf("a second row for a song already on the list: %+v", again)
	}

	// A remake keeps the list, its sharing and every tick.
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": vid}, nil), 200)
	want(t, v.do("GET", "/api/leerlijst", nil, &l), 200)
	if l.Total != 2 || !l.Items[0].Done || l.Items[0].Item != bySong[s1].ID || !l.Share {
		t.Fatalf("remake lost progress: %+v", l)
	}

	// Removing the list: the open song leaves, the ticked one stays under Klaar.
	want(t, a.do("DELETE", "/api/leerlijsten/"+itoa(vid), nil, nil), 204)
	p = practice()
	if p.Learn != nil || len(p.Work) != 2 {
		t.Fatalf("after the list went: %+v", p)
	}
	for _, w := range p.Work {
		switch w.ID {
		case own.ID:
			if w.Note != "intro" || w.Done != 0 {
				t.Fatalf("own item changed: %+v", w)
			}
		case bySong[s1].ID:
			if w.Done == 0 || w.Learn != 0 {
				t.Fatalf("ticked history: %+v", w)
			}
		default:
			t.Fatalf("unexpected item: %+v", w)
		}
	}
}

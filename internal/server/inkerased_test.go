package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// S59 (J11 decision 3): gumming someone else's strokes on the band layer
// keeps them 30 days; the save names whose and how many, Ongedaan maken and
// Geschiedenis bring them back, the sweep purges them after 30 days. Your own
// strokes go as before.
func TestInkBandErasedHistory(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	x := joined(t, ts, st, other, "X")
	var nme, bme struct{ ID int64 }
	noor.do("GET", "/api/me", nil, &nme)
	bram.do("GET", "/api/me", nil, &bme)
	var doc struct{ ID int64 }
	noor.do("POST", "/api/songs", map[string]string{"body": "Title: Gum\n[V]\nC\nla la\n"}, &doc)
	band := "/api/ink/" + itoa(doc.ID) + "/0"
	stroke := func(id string, a int64) map[string]any {
		s := map[string]any{"id": id, "tool": "pen", "w": 0.12, "s": "V", "o": 0, "k": "", "p": [][]float64{{1, 0.5}, {3, 0.6}}}
		if a != 0 {
			s["a"] = a
		}
		return s
	}
	type group struct {
		Author int64
		Name   string
		By     string
		N      int
		IDs    []string
		At     int64
	}
	type layer struct {
		Rev     int64
		Strokes []map[string]any
		Erased  []group
	}
	authorOf := func(l layer, id string) int64 {
		for _, s := range l.Strokes {
			if s["id"] == id {
				a, _ := s["a"].(float64)
				return int64(a)
			}
		}
		return -1
	}

	// Noor draws n1; Bram adds b1, b2 and claims b3 is Noor's: the server stamps who drew.
	var l layer
	want(t, noor.do("PUT", band, map[string]any{"base": 0, "strokes": []any{stroke("n1", 0)}}, &l), 200)
	want(t, bram.do("PUT", band, map[string]any{"base": l.Rev, "strokes": []any{stroke("n1", 0), stroke("b1", 0), stroke("b2", 0), stroke("b3", nme.ID)}}, &l), 200)
	if authorOf(l, "n1") != nme.ID || authorOf(l, "b1") != bme.ID || authorOf(l, "b3") != bme.ID {
		t.Fatalf("drawers are stamped by the server: %+v", l.Strokes)
	}
	// A member's own layer and the private layer carry no drawer.
	var own layer
	want(t, noor.do("PUT", "/api/ink/"+itoa(doc.ID)+"/"+itoa(nme.ID), map[string]any{"base": 0, "strokes": []any{stroke("o1", bme.ID)}}, &own), 200)
	if authorOf(own, "o1") != 0 {
		t.Fatalf("own layer stroke has a drawer: %+v", own.Strokes)
	}

	// Bram gums his own b1: gone as before, nothing kept, nothing named.
	want(t, bram.do("PUT", band, map[string]any{"base": l.Rev, "strokes": []any{stroke("n1", 0), stroke("b2", 0), stroke("b3", 0)}}, &l), 200)
	if len(l.Erased) != 0 {
		t.Fatalf("own strokes are not kept: %+v", l.Erased)
	}
	// Noor gums Bram's b2 and b3: the save names them.
	want(t, noor.do("PUT", band, map[string]any{"base": l.Rev, "strokes": []any{stroke("n1", 0)}}, &l), 200)
	if len(l.Erased) != 1 || l.Erased[0].Name != "Bram" || l.Erased[0].N != 2 || len(l.Erased[0].IDs) != 2 {
		t.Fatalf("erased someone else's = %+v", l.Erased)
	}
	var hist []group
	want(t, bram.do("GET", "/api/ink/"+itoa(doc.ID)+"/erased", nil, &hist), 200)
	if len(hist) != 1 || hist[0].Name != "Bram" || hist[0].By != "Noor" || hist[0].N != 2 || hist[0].At == 0 {
		t.Fatalf("history = %+v", hist)
	}
	want(t, x.do("GET", "/api/ink/"+itoa(doc.ID)+"/erased", nil, nil), 404)
	want(t, x.do("POST", "/api/ink/"+itoa(doc.ID)+"/erased/restore", map[string]any{"ids": []string{"b2"}}, nil), 404)

	// Geschiedenis: Bram brings b2 back; it is his again and leaves the history.
	want(t, bram.do("POST", "/api/ink/"+itoa(doc.ID)+"/erased/restore", map[string]any{"ids": []string{"b2"}}, &l), 200)
	if authorOf(l, "b2") != bme.ID || len(l.Strokes) != 2 {
		t.Fatalf("restored layer = %+v", l)
	}
	want(t, bram.do("GET", "/api/ink/"+itoa(doc.ID)+"/erased", nil, &hist), 200)
	if len(hist) != 1 || hist[0].N != 1 || hist[0].IDs[0] != "b3" {
		t.Fatalf("history after restore = %+v", hist)
	}
	// Restoring twice adds nothing.
	want(t, bram.do("POST", "/api/ink/"+itoa(doc.ID)+"/erased/restore", map[string]any{"ids": []string{"b2"}}, &l), 200)
	if len(l.Strokes) != 2 {
		t.Fatalf("restore twice = %+v", l.Strokes)
	}
	// Noor's own undo puts b3 back by saving it again: still Bram's, out of the history.
	strokes := append([]map[string]any{}, l.Strokes...)
	b3 := stroke("b3", 0)
	want(t, noor.do("PUT", band, map[string]any{"base": l.Rev, "strokes": append(toAny(strokes), b3)}, &l), 200)
	if authorOf(l, "b3") != bme.ID {
		t.Fatalf("undo keeps the drawer: %+v", l.Strokes)
	}
	want(t, bram.do("GET", "/api/ink/"+itoa(doc.ID)+"/erased", nil, &hist), 200)
	if len(hist) != 0 {
		t.Fatalf("history after undo = %+v", hist)
	}

	// After 30 days the sweep forgets them.
	want(t, noor.do("PUT", band, map[string]any{"base": l.Rev, "strokes": []any{stroke("n1", 0)}}, &l), 200)
	if _, err := st.DB.Exec(`UPDATE ink_erased SET erased_at = ?`, time.Now().Add(-store.InkErasedKeep-time.Hour).UnixMilli()); err != nil {
		t.Fatal(err)
	}
	st.PurgeInkErased(ctx)
	want(t, bram.do("GET", "/api/ink/"+itoa(doc.ID)+"/erased", nil, &hist), 200)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM ink_erased`).Scan(&n)
	if len(hist) != 0 || n != 0 {
		t.Fatalf("purge: %d rows, %+v", n, hist)
	}

	// Bram's duplicate seat merged into his other one: his strokes and history follow.
	bram2 := joined(t, ts, st, ws, "Bram (tablet)")
	b2id := meID(bram2)
	want(t, bram2.do("PUT", band, map[string]any{"base": l.Rev, "strokes": []any{stroke("n1", 0), stroke("t1", 0), stroke("t2", 0)}}, &l), 200)
	want(t, noor.do("PUT", band, map[string]any{"base": l.Rev, "strokes": []any{stroke("n1", 0), stroke("t1", 0)}}, &l), 200)
	var proof struct{ Proof string }
	want(t, bram2.do("POST", "/api/account/merge-proof", map[string]any{"into": bme.ID}, &proof), 200)
	want(t, bram.do("POST", "/api/members/"+itoa(b2id)+"/merge", map[string]any{"into": bme.ID, "proof": proof.Proof}, nil), 204)
	var all []layer
	bram.do("GET", "/api/ink/"+itoa(doc.ID), nil, &all)
	want(t, bram.do("GET", "/api/ink/"+itoa(doc.ID)+"/erased", nil, &hist), 200)
	if len(all) == 0 || authorOf(all[0], "t1") != bme.ID || authorOf(all[0], "n1") != nme.ID || len(hist) != 1 || hist[0].Author != bme.ID {
		t.Fatalf("after merge: %+v %+v", all, hist)
	}
	// One gesture over several saves (each 700 ms after the last stroke) is one history entry.
	var doc2 struct{ ID int64 }
	noor.do("POST", "/api/songs", map[string]string{"body": "Title: Gum twee\n[V]\nC\nla la\n"}, &doc2)
	band2 := "/api/ink/" + itoa(doc2.ID) + "/0"
	want(t, bram.do("PUT", band2, map[string]any{"base": 0, "strokes": []any{stroke("r1", 0), stroke("r2", 0)}}, &l), 200)
	want(t, noor.do("PUT", band2, map[string]any{"base": l.Rev, "strokes": []any{stroke("r2", 0)}}, &l), 200)
	want(t, noor.do("PUT", band2, map[string]any{"base": l.Rev, "strokes": []any{}}, &l), 200)
	want(t, bram.do("GET", "/api/ink/"+itoa(doc2.ID)+"/erased", nil, &hist), 200)
	if len(hist) != 1 || hist[0].N != 2 || len(hist[0].IDs) != 2 {
		t.Fatalf("one gesture, two saves = %+v", hist)
	}
}

func toAny(m []map[string]any) []any {
	out := make([]any, len(m))
	for i := range m {
		out[i] = m[i]
	}
	return out
}

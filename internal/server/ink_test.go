package server

import (
	"context"
	"testing"
)

func TestInk(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")
	var me struct{ ID int64 }
	a.do("GET", "/api/me", nil, &me)
	var bme struct{ ID int64 }
	b.do("GET", "/api/me", nil, &bme)
	var doc struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Ink\n[V]\nC\nla la\n"}, &doc)
	song := "/api/ink/" + itoa(doc.ID)

	stroke := map[string]any{"id": "s1", "tool": "pen", "color": "#c0392b", "w": 0.12, "s": "V", "o": 0, "k": "l:la la", "p": [][]float64{{1, 0.5, 0.4}, {3, 0.6, 0.5}}}
	type layer struct {
		Layer   int64
		Name    string
		Rev     int64
		Strokes []map[string]any
	}
	var l layer
	if code := a.do("PUT", song+"/"+itoa(me.ID), map[string]any{"base": 0, "strokes": []any{stroke}}, &l); code != 200 || l.Rev != 1 || l.Name != "Anna" || len(l.Strokes) != 1 {
		t.Fatalf("save own layer = %d %+v", code, l)
	}
	// Someone else's layer: no.
	if code := b.do("PUT", song+"/"+itoa(me.ID), map[string]any{"base": 1, "strokes": []any{}}, nil); code != 403 {
		t.Fatalf("other member's layer = %d", code)
	}
	// Band layer: both may draw; a stale base gives 409 with the current layer.
	if code := b.do("PUT", song+"/0", map[string]any{"base": 0, "strokes": []any{stroke}}, &l); code != 200 || l.Rev != 1 {
		t.Fatalf("band layer = %d %+v", code, l)
	}
	var conflict struct{ Current layer }
	if code := a.do("PUT", song+"/0", map[string]any{"base": 0, "strokes": []any{}}, &conflict); code != 409 || conflict.Current.Rev != 1 || len(conflict.Current.Strokes) != 1 {
		t.Fatalf("stale band layer = %d %+v", code, conflict)
	}
	var all []layer
	b.do("GET", song, nil, &all)
	if len(all) != 2 || all[0].Layer != 0 || all[1].Name != "Anna" {
		t.Fatalf("layers = %+v", all)
	}
	// A substitute who can read the chart sees both layers, but cannot edit a member's layer.
	substitute := newClient(t, ts.URL)
	inviteAs(t, a, a, substitute, "invaller", "Lio")
	var visible []layer
	if code := substitute.do("GET", song, nil, &visible); code != 200 || len(visible) != 2 || visible[1].Layer != me.ID {
		t.Fatalf("substitute reads the chart layers: %d %+v", code, visible)
	}
	want(t, substitute.do("PUT", song+"/"+itoa(me.ID), map[string]any{"base": 1, "strokes": []any{}}, nil), 403)
	// Other band sees nothing and can't write.
	if code := x.do("GET", song, nil, nil); code != 404 {
		t.Fatalf("other band GET = %d", code)
	}
	if code := x.do("PUT", song+"/0", map[string]any{"base": 0, "strokes": []any{}}, nil); code != 404 {
		t.Fatalf("other band PUT = %d", code)
	}
	if code := newClient(t, ts.URL).do("GET", song, nil, nil); code != 401 {
		t.Fatalf("anonymous = %d", code)
	}
	// Junk is refused.
	bad := map[string]any{"id": "s2", "tool": "script", "w": 0.1, "s": "V", "k": "", "p": [][]float64{{1, 1}}}
	if code := b.do("PUT", song+"/"+itoa(bme.ID), map[string]any{"base": 0, "strokes": []any{bad}}, nil); code != 400 {
		t.Fatalf("bad tool = %d", code)
	}
	// Clearing a layer hides it from the list.
	a.do("PUT", song+"/"+itoa(me.ID), map[string]any{"base": 1, "strokes": []any{}}, nil)
	b.do("GET", song, nil, &all)
	if len(all) != 1 {
		t.Fatalf("after clear = %+v", all)
	}
}

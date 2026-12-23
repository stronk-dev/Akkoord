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

// The band layer remembers who drew each stroke (J11 row 34), so gumming a
// bandmate's marks can name them. A save cannot rewrite who drew a stored stroke.
func TestInkBandAuthor(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	var ame, bme struct{ ID int64 }
	a.do("GET", "/api/me", nil, &ame)
	b.do("GET", "/api/me", nil, &bme)
	var doc struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Ink\n[V]\nC\nla la\n"}, &doc)
	song := "/api/ink/" + itoa(doc.ID)
	stroke := func(id string, by int64) map[string]any {
		s := map[string]any{"id": id, "tool": "pen", "w": 0.12, "s": "V", "o": 0, "k": "", "p": [][]float64{{1, 0.5}, {3, 0.6}}}
		if by != 0 {
			s["by"] = by
		}
		return s
	}
	type layer struct {
		Rev     int64
		Strokes []struct {
			ID string
			By int64
		}
	}
	var l layer
	// Bas draws without naming himself: the server writes his id.
	if code := b.do("PUT", song+"/0", map[string]any{"base": 0, "strokes": []any{stroke("b1", 0)}}, &l); code != 200 || len(l.Strokes) != 1 || l.Strokes[0].By != bme.ID {
		t.Fatalf("band stroke author = %d %+v", code, l)
	}
	// Anna saves the layer and claims Bas's stroke and adds her own: his stays his, hers is hers.
	if code := a.do("PUT", song+"/0", map[string]any{"base": 1, "strokes": []any{stroke("b1", ame.ID), stroke("a1", 0)}}, &l); code != 200 {
		t.Fatalf("anna save = %d", code)
	}
	by := map[string]int64{}
	for _, s := range l.Strokes {
		by[s.ID] = s.By
	}
	if by["b1"] != bme.ID || by["a1"] != ame.ID {
		t.Fatalf("authors after Anna's save = %v", by)
	}
	// Undo of a gum puts Bas's stroke back as his: a stroke new to the layer keeps the author it carries, when a member of the band.
	if code := a.do("PUT", song+"/0", map[string]any{"base": 2, "strokes": []any{stroke("a1", 0)}}, &l); code != 200 {
		t.Fatalf("gum = %d", code)
	}
	if code := a.do("PUT", song+"/0", map[string]any{"base": 3, "strokes": []any{stroke("a1", 0), stroke("b1", bme.ID), stroke("x1", 999999)}}, &l); code != 200 {
		t.Fatalf("restore = %d", code)
	}
	by = map[string]int64{}
	for _, s := range l.Strokes {
		by[s.ID] = s.By
	}
	if by["b1"] != bme.ID || by["x1"] != ame.ID {
		t.Fatalf("authors after restore = %v", by)
	}
	// Own layers carry no author field.
	l = layer{}
	if code := a.do("PUT", song+"/"+itoa(ame.ID), map[string]any{"base": 0, "strokes": []any{stroke("m1", 0)}}, &l); code != 200 || l.Strokes[0].By != 0 {
		t.Fatalf("own layer author = %d %+v", code, l)
	}
}

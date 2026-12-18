package server

import (
	"context"
	"testing"
)

type setDoc struct {
	ID    int64
	Name  string
	Rev   int64
	Date  string
	Place string
	Items []SetItem
}

func TestSetlists(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var d setDoc
	body := map[string]any{"name": "Café de Zon", "date": "2026-12-20", "place": "Utrecht",
		"items": []map[string]any{{"song": 1, "transpose": -1, "note": "90 BPM", "bpm": 118}, {"break": true, "note": "pauze"}, {"song": 2, "capo": 2}}}
	if code := a.do("POST", "/api/setlists", body, &d); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if d.Name != "Café de Zon" || d.Date != "2026-12-20" || len(d.Items) != 3 || d.Items[0].Transpose != -1 || !d.Items[1].Break || d.Items[2].Capo == nil || *d.Items[2].Capo != 2 || d.Items[0].Capo != nil || d.Items[0].BPM == nil || *d.Items[0].BPM != 118 || d.Items[2].BPM != nil {
		t.Fatalf("doc = %+v", d)
	}
	path := "/api/setlists/" + itoa(d.ID)

	if code := x.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("other band GET = %d", code)
	}
	var list []setDoc
	if code := b.do("GET", "/api/setlists", nil, &list); code != 200 || len(list) != 1 {
		t.Fatalf("list = %d %+v", code, list)
	}

	// Edit on the current rev, then a stale edit gets 409 with the current list.
	body["rev"] = d.Rev
	body["name"] = "Café de Zon (zaterdag)"
	var d2 setDoc
	if code := b.do("PUT", path, body, &d2); code != 200 || d2.Rev != d.Rev+1 {
		t.Fatalf("put = %d %+v", code, d2)
	}
	var conflict struct{ Current setDoc }
	if code := a.do("PUT", path, body, &conflict); code != 409 || conflict.Current.Items[0].BPM == nil || *conflict.Current.Items[0].BPM != 118 || conflict.Current.Name != "Café de Zon (zaterdag)" {
		t.Fatalf("stale put = %d %+v", code, conflict)
	}

	// Validation.
	for _, bad := range []map[string]any{
		{"name": "x", "items": []map[string]any{{"song": 1, "break": true}}},
		{"name": "x", "items": []map[string]any{{}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "transpose": 12}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 0}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 29}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 301}}},
		{"name": "x", "items": []map[string]any{{"song": 1, "bpm": 92.5}}},
		{"name": "x", "items": []map[string]any{{"break": true, "bpm": 100}}},
		{"name": "x", "date": "20-12-2026", "items": []map[string]any{}},
	} {
		if code := a.do("POST", "/api/setlists", bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}

	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if code := a.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("after delete = %d", code)
	}
}

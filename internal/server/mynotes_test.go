package server

import (
	"context"
	"testing"
)

// Ik → Mijn notities (M54, A2 COH-2): one list of the member's own words in
// this band: the own notes on the sheets and the own lines of the evening
// kladblok. Only the author ever receives them; band lines stay in the
// kladblok, and another member's own lines never show.
func TestMyNotesGatherOwnWords(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")

	var doc struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen\n\n[Couplet]\nC        G\nregen op het dak\n"}, &doc), 201)
	want(t, a.do("POST", "/api/margin/"+itoa(doc.ID), map[string]any{"row": doc.ID, "rev_id": doc.Rev, "from": 2, "to": 2, "whole": true, "text": "adem hier"}, nil), 200)
	night := "/api/pad/night/n2026-12-20_avond_0"
	want(t, a.do("POST", night, map[string]any{"scope": "me", "body": "capo vergeten", "at": 1766250000000}, nil), 201)
	want(t, a.do("POST", night, map[string]any{"scope": "band", "body": "monitor te zacht", "at": 1766250001000}, nil), 201)
	want(t, b.do("POST", night, map[string]any{"scope": "me", "body": "bas: snaar kapot", "at": 1766250002000}, nil), 201)

	type mine struct {
		Songs []struct {
			Song  int64
			Title string
			Text  string
		}
		Pad []struct {
			Day, Part, Body string
		}
	}
	var got mine
	want(t, a.do("GET", "/api/me/notities", nil, &got), 200)
	if len(got.Songs) != 1 || got.Songs[0].Song != doc.ID || got.Songs[0].Title != "Eigen" || got.Songs[0].Text != "adem hier" {
		t.Fatalf("Anna's sheet notes = %+v", got.Songs)
	}
	if len(got.Pad) != 1 || got.Pad[0].Body != "capo vergeten" || got.Pad[0].Day != "2026-12-20" || got.Pad[0].Part != "avond" {
		t.Fatalf("Anna's own kladblok lines = %+v", got.Pad)
	}
	var bas mine
	want(t, b.do("GET", "/api/me/notities", nil, &bas), 200)
	if len(bas.Songs) != 0 || len(bas.Pad) != 1 || bas.Pad[0].Body != "bas: snaar kapot" {
		t.Fatalf("Bas sees only his own words: %+v", bas)
	}
	var ov struct {
		NotesHere int `json:"notes_here"`
	}
	want(t, a.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.NotesHere != 2 {
		t.Fatalf("Ik → Overzicht counts Anna's own notes: %d", ov.NotesHere)
	}
}

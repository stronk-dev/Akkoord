package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type keptDoc struct {
	ID    int64  `json:"id"`
	Band  string `json:"band"`
	Back  bool   `json:"back"`
	Notes []struct {
		Title, Section, Text string
		Nth                  int
		At                   int64 `json:"updated_at"`
	} `json:"kanttekeningen"`
	Ink []struct {
		Title   string
		Strokes int
		At      int64 `json:"updated_at"`
	} `json:"eigen_inkt"`
}

// Own notes stay the person's after access ends (E93, C21): an invaller
// whose end date passed into aanhang, a lid turned aanhang, and a band that
// is wiped all hand them over; the person reads them under Ik by song title
// and section, never a line; deletes one or all; puts them back when they
// read the band again. Nobody else reads or changes them.
func TestOwnNotesStayAfterTheEnd(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	j := joined(t, ts, st, ws, "Jesse")
	lyric := "vlinderkoorts"
	song := newSong(t, a, "Title: Haven\n\n[Refrein]\nG\nna na\n\n[Couplet]\nC\n"+lyric+" in de straat\n\n[Refrein]\nG\nna na\n")
	var doc struct{ Rev int64 }
	want(t, a.do("GET", "/api/songs/"+itoa(song), nil, &doc), 200)
	jid := meID(j)
	mine := func() {
		t.Helper()
		want(t, j.do("PUT", "/api/ink/"+itoa(song)+"/private", map[string]any{"base": 0, "strokes": []any{inkStrokeOf("adem")}}, nil), 200)
		// The second Refrein (source rows: 0 title, 2 [Refrein], 6 [Couplet], 10 [Refrein], 11 G, 12 na na).
		want(t, j.do("POST", "/api/margin/"+itoa(song), map[string]any{"rev_id": doc.Rev, "from": 11, "to": 12, "text": "pas na de kick"}, nil), 200)
	}
	held := func() int {
		var n int
		st.DB.QueryRow(`SELECT (SELECT count(*) FROM ink_private WHERE member_id = ?) + (SELECT count(*) FROM margin_notes WHERE member_id = ?)`, jid, jid).Scan(&n)
		return n
	}
	list := func(c *client) ([]keptDoc, string) {
		t.Helper()
		var out []keptDoc
		code, body, _ := c.raw("GET", "/api/me/aantekeningen", nil, nil)
		if code != 200 {
			t.Fatalf("list = %d %s", code, body)
		}
		if err := json.Unmarshal(body, &out); err != nil {
			t.Fatal(err)
		}
		return out, string(body)
	}

	// 1. Invaller until yesterday, then aanhang: the sweep hands the notes over.
	want(t, a.do("PUT", "/api/members/"+itoa(jid)+"/tier", map[string]any{"tier": "invaller"}, nil), 200)
	mine()
	yesterday := time.Now().AddDate(0, 0, -1).Format("2006-01-02")
	if _, err := st.DB.Exec(`UPDATE members SET invaller_until = ?, invaller_after = 'aanhang' WHERE id = ?`, yesterday, jid); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ExpireInvallers(ctx); err != nil {
		t.Fatal(err)
	}
	if tierOf(t, j) != store.TierAanhang || held() != 0 {
		t.Fatalf("after the end: tier %s, still on the band's songs %d", tierOf(t, j), held())
	}
	want(t, j.do("GET", "/api/songs/"+itoa(song), nil, nil), 403)
	got, raw := list(j)
	if len(got) != 1 || got[0].Band != "Wolven" || got[0].Back || len(got[0].Notes) != 1 || len(got[0].Ink) != 1 {
		t.Fatalf("kept after the end = %s", raw)
	}
	n := got[0].Notes[0]
	if n.Title != "Haven" || n.Section != "Refrein" || n.Nth != 2 || n.Text != "pas na de kick" || got[0].Ink[0].Strokes != 1 || got[0].Ink[0].Title != "Haven" {
		t.Fatalf("where it was = %s", raw)
	}
	if strings.Contains(raw, lyric) || strings.Contains(raw, "na na") || strings.Contains(raw, "adem") {
		t.Fatalf("a line or a stroke in the list: %s", raw)
	}
	var ov struct {
		NotesKept int `json:"notes_kept"`
	}
	want(t, j.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.NotesKept != 2 {
		t.Fatalf("overzicht notes_kept = %d", ov.NotesKept)
	}

	// 2. Nobody else: Anna sees none, cannot delete or restore his.
	if other, raw := list(a); len(other) != 0 {
		t.Fatalf("Anna reads Jesse's notes: %s", raw)
	}
	id := itoa(got[0].ID)
	want(t, a.do("DELETE", "/api/me/aantekeningen/"+id, nil, nil), 404)
	want(t, a.do("POST", "/api/me/aantekeningen/"+id+"/terug", nil, nil), 404)
	// Not back in the band yet: Terugzetten is refused.
	want(t, j.do("POST", "/api/me/aantekeningen/"+id+"/terug", nil, nil), 409)

	// 3. Back as invaller: Terugzetten puts them on the chart as his own again.
	want(t, a.do("PUT", "/api/members/"+itoa(jid)+"/tier", map[string]any{"tier": "invaller"}, nil), 200)
	if got, raw = list(j); len(got) != 1 || !got[0].Back {
		t.Fatalf("back in the band: %s", raw)
	}
	var left struct{ Left int }
	want(t, j.do("POST", "/api/me/aantekeningen/"+id+"/terug", nil, &left), 200)
	var notes []struct{ Text string }
	want(t, j.do("GET", "/api/margin/"+itoa(song), nil, &notes), 200)
	if got, raw = list(j); left.Left != 0 || len(got) != 0 || len(notes) != 1 || notes[0].Text != "pas na de kick" || held() != 2 {
		t.Fatalf("put back: left %d, kept %s, notes %+v, held %d", left.Left, raw, notes, held())
	}
	var ink struct {
		Layers []struct {
			Private bool
			Strokes []map[string]any
		}
	}
	want(t, a.do("GET", "/api/ink/"+itoa(song), nil, &ink), 200)
	for _, l := range ink.Layers {
		if l.Private {
			t.Fatalf("Anna receives a private layer: %+v", ink)
		}
	}

	// 4. A lid makes him aanhang: handed over at once, not by the next sweep.
	want(t, a.do("PUT", "/api/members/"+itoa(jid)+"/tier", map[string]any{"tier": "aanhang"}, nil), 200)
	if got, raw = list(j); held() != 0 || len(got) != 1 || len(got[0].Notes) != 1 {
		t.Fatalf("made aanhang: held %d, kept %s", held(), raw)
	}
	id = itoa(got[0].ID)

	// 5. Delete one note (a stale one is refused), then all of the band.
	want(t, j.do("DELETE", "/api/me/aantekeningen/"+id+"?kind=note&i=0&at=1", nil, nil), 409)
	want(t, j.do("DELETE", "/api/me/aantekeningen/"+id+"?kind=note&i=0&at="+itoa(got[0].Notes[0].At), nil, nil), 204)
	if got, raw = list(j); len(got) != 1 || len(got[0].Notes) != 0 || len(got[0].Ink) != 1 {
		t.Fatalf("one note deleted: %s", raw)
	}
	want(t, j.do("DELETE", "/api/me/aantekeningen/"+id, nil, nil), 204)
	if got, raw = list(j); len(got) != 0 {
		t.Fatalf("all deleted: %s", raw)
	}
	_, zipBody, _ := j.raw("GET", "/api/account/export", nil, nil)
	if f := unzip(t, zipBody)["eigen-aantekeningen.json"]; strings.Contains(string(f), "pas na de kick") {
		t.Fatalf("deleted, still in the export: %s", f)
	}

	// 6. The band is wiped: Anna's own notes are hers, by title, without the band.
	want(t, a.do("POST", "/api/margin/"+itoa(song), map[string]any{"rev_id": doc.Rev, "from": 2, "to": 2, "whole": true, "text": "anna-eigen"}, nil), 200)
	aAcct := meAccount(t, a)
	if _, err := st.DB.Exec(`INSERT INTO band_closures(workspace_id, started_at, agreed_at, wipe_at) VALUES (?, 1, 1, 1)`, ws); err != nil {
		t.Fatal(err)
	}
	if _, err := st.WipeBand(ctx, ws); err != nil {
		t.Fatal(err)
	}
	ks, err := st.OwnNotesKept(ctx, aAcct)
	if err != nil || len(ks) != 1 || ks[0].Band != "Wolven" || len(ks[0].Notes.Notes) != 1 || ks[0].Notes.Notes[0].Text != "anna-eigen" || ks[0].Back {
		t.Fatalf("after the wipe: %+v %v", ks, err)
	}
}

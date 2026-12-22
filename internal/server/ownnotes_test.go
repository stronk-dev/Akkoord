package server

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Own margin notes and the private pen layer (P61 A/B/C): seen only by
// their author. Another member, an invaller and another band never receive
// a private stroke or note, its presence or a count: not in responses, not
// in live events, not in the band export, the offline index or a transfer.
func TestOwnNotesStayPrivate(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	x := joined(t, ts, st, ws2, "Xander")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	var me struct{ ID int64 }
	a.do("GET", "/api/me", nil, &me)

	body := "Title: Eigen\n\n[Couplet]\nC        G\nregen op het dak\n\n[Refrein]\nF        G\nlaat maar komen\n"
	var doc struct{ ID, Rev int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": body}, &doc), 201)
	ink := "/api/ink/" + itoa(doc.ID)
	margin := "/api/margin/" + itoa(doc.ID)

	bl, cl := stream(t, b, "bas1")
	defer cl()
	vl, cv := stream(t, v, "vera1")
	defer cv()
	al, ca := stream(t, a, "anna1")
	defer ca()

	const secret = "geheimpje-anna"
	stroke := map[string]any{"id": "privA1", "tool": "pen", "w": 0.12, "s": "Refrein", "o": 0, "k": "", "p": [][]float64{{1, 0.5}, {3, 0.6}}}
	type layer struct {
		Layer   int64
		Private bool
		Rev     int64
		Strokes []map[string]any
	}
	var l layer
	if code := a.do("PUT", ink+"/private", map[string]any{"base": 0, "strokes": []any{stroke}}, &l); code != 200 || !l.Private || l.Rev != 1 || len(l.Strokes) != 1 {
		t.Fatalf("save private layer = %d %+v", code, l)
	}
	// A stale base keeps the draft: 409 with the current layer.
	var stale struct{ Current layer }
	if code := a.do("PUT", ink+"/private", map[string]any{"base": 0, "strokes": []any{}}, &stale); code != 409 || stale.Current.Rev != 1 {
		t.Fatalf("stale private = %d %+v", code, stale)
	}
	var note struct {
		ID, Row, From, To, Rev int64
		Band                   bool
		RevID                  int64 `json:"rev_id"`
		Text                   string
		Whole                  bool
	}
	if code := a.do("POST", margin, map[string]any{"row": doc.ID, "rev_id": doc.Rev, "from": 2, "to": 2, "whole": true, "text": secret}, &note); code != 200 || note.ID == 0 || note.Text != secret || note.RevID != doc.Rev || !note.Whole || note.Row != doc.ID || !note.Band {
		t.Fatalf("own margin note = %d %+v", code, note)
	}
	// A note needs a revision of the song it is on.
	want(t, a.do("POST", margin, map[string]any{"row": doc.ID, "rev_id": 999999, "from": 2, "to": 2, "text": "x"}, nil), 400)
	want(t, a.do("POST", margin, map[string]any{"row": doc.ID, "rev_id": doc.Rev, "from": 4, "to": 2, "text": "x"}, nil), 400)
	want(t, a.do("POST", margin, map[string]any{"row": doc.ID, "rev_id": doc.Rev, "from": 2, "to": 2, "text": " "}, nil), 400)

	// The author's own pages hear of it; nobody else does.
	if ev, ok := next(t, al, "changed"); !ok || !strings.HasPrefix(ev.Path, "/api/") {
		t.Fatalf("the author's own pages get no change: %+v", ev)
	}
	for name, ch := range map[string]<-chan liveEvent{"Bas": bl, "Vera": vl} {
		end := time.After(700 * time.Millisecond)
	drain:
		for {
			select {
			case ev := <-ch:
				if ev.Type == "changed" && (strings.Contains(ev.Path, "/private") || strings.HasPrefix(ev.Path, "/api/margin")) {
					t.Fatalf("%s heard of a private save: %+v", name, ev)
				}
				if bytes.Contains(ev.Data, []byte(secret)) || bytes.Contains(ev.Data, []byte("privA1")) {
					t.Fatalf("%s received private material: %+v", name, ev)
				}
			case <-end:
				break drain
			}
		}
	}

	// Responses: the author sees both; a lid, an invaller and another band nothing.
	var mine []layer
	a.do("GET", ink, nil, &mine)
	if len(mine) != 1 || !mine[0].Private || mine[0].Layer != -1 || len(mine[0].Strokes) != 1 {
		t.Fatalf("the author's layers = %+v", mine)
	}
	for name, c := range map[string]*client{"Bas": b, "Vera": v} {
		code, raw, _ := c.raw("GET", ink, nil, nil)
		if code != 200 || bytes.Contains(raw, []byte("privA1")) || bytes.Contains(raw, []byte(`"private"`)) {
			t.Fatalf("%s reads the private layer: %d %s", name, code, raw)
		}
		code, raw, _ = c.raw("GET", margin, nil, nil)
		if code != 200 || strings.TrimSpace(string(raw)) != "[]" {
			t.Fatalf("%s reads own notes of another: %d %s", name, code, raw)
		}
		// A guessed id is somebody else's: not found, and nothing changes.
		want(t, c.do("PUT", margin+"/"+itoa(note.ID), map[string]any{"base": 1, "row": doc.ID, "rev_id": doc.Rev, "from": 2, "to": 2, "text": "overgenomen"}, nil), 404)
		want(t, c.do("DELETE", margin+"/"+itoa(note.ID), nil, nil), 404)
	}
	want(t, x.do("GET", margin, nil, nil), 404)
	want(t, x.do("GET", ink, nil, nil), 404)
	var still []struct{ Text string }
	a.do("GET", margin, nil, &still)
	if len(still) != 1 || still[0].Text != secret {
		t.Fatalf("a guess changed the note: %+v", still)
	}

	// Rule 4: a band revision keeps the anchor and never carries the note.
	var saved struct{ Rev int64 }
	want(t, b.do("PUT", "/api/songs/"+itoa(doc.ID), map[string]any{"base": doc.Rev, "body": strings.Replace(body, "[Couplet]", "[Intro]\nAm\n\n[Couplet]", 1)}, &saved), 200)
	var after []struct {
		RevID int64 `json:"rev_id"`
		From  int64
	}
	a.do("GET", margin, nil, &after)
	if len(after) != 1 || after[0].RevID != doc.Rev || after[0].From != 2 {
		t.Fatalf("a band revision moved the stored anchor: %+v", after)
	}
	for _, p := range []string{"/api/songs/" + itoa(doc.ID), "/api/songs/" + itoa(doc.ID) + "/revisions", "/api/export"} {
		if _, raw, _ := b.raw("GET", p, nil, nil); bytes.Contains(raw, []byte(secret)) || bytes.Contains(raw, []byte("privA1")) {
			t.Fatalf("%s carries private material", p)
		}
	}
	// The author moves it, with a base check of its own.
	var moved struct {
		Rev, From int64
		RevID     int64 `json:"rev_id"`
	}
	if code := a.do("PUT", margin+"/"+itoa(note.ID), map[string]any{"base": 1, "row": doc.ID, "rev_id": saved.Rev, "from": 5, "to": 5, "whole": true, "text": secret}, &moved); code != 200 || moved.Rev != 2 || moved.RevID != saved.Rev || moved.From != 5 {
		t.Fatalf("re-place = %d %+v", code, moved)
	}
	want(t, a.do("PUT", margin+"/"+itoa(note.ID), map[string]any{"base": 1, "row": doc.ID, "rev_id": saved.Rev, "from": 5, "to": 5, "text": "oud"}, nil), 409)

	// The offline index carries the author's own stamps only.
	var oa, ob struct {
		Songs []struct {
			ID  int64
			Ink string
		}
	}
	a.do("GET", "/api/offline?from=2026-01-01", nil, &oa)
	b.do("GET", "/api/offline?from=2026-01-01", nil, &ob)
	stamp := func(o struct {
		Songs []struct {
			ID  int64
			Ink string
		}
	}) string {
		for _, s := range o.Songs {
			if s.ID == doc.ID {
				return s.Ink
			}
		}
		return "?"
	}
	if sa, sb := stamp(oa), stamp(ob); !strings.Contains(sa, "p:") || !strings.Contains(sa, "m:") || sb != "" {
		t.Fatalf("offline stamps: author %q, other %q", sa, sb)
	}

	// Leaving: nothing to choose in the Overdracht (nobody else gets them); the
	// leaver's own takeaway carries them (TestOwnNotesGoWithThePerson), and
	// the band holds none after.
	var d struct{ ID int64 }
	want(t, a.do("POST", "/api/departures", map[string]any{}, &d), 200)
	if _, raw, _ := a.raw("GET", "/api/departures/"+itoa(d.ID)+"/takeaway", nil, nil); !bytes.Contains(raw, []byte(secret)) || !bytes.Contains(raw, []byte("privA1")) {
		t.Fatalf("the leaver's own takeaway lacks their own notes: %s", raw)
	}
	if code, raw, _ := b.raw("GET", "/api/departures/"+itoa(d.ID)+"/takeaway", nil, nil); code != 404 || bytes.Contains(raw, []byte(secret)) {
		t.Fatalf("a bandmate reads the leaver's takeaway: %d %s", code, raw)
	}
	var dep struct{ Items []any }
	b.do("GET", "/api/departures/"+itoa(d.ID), nil, &dep)
	if len(dep.Items) != 0 {
		t.Fatalf("a private layer is offered in the Overdracht: %+v", dep)
	}
	want(t, a.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", nil, nil), 200)
	var n int
	st.DB.QueryRow(`SELECT (SELECT count(*) FROM ink_private WHERE member_id = ?) + (SELECT count(*) FROM margin_notes WHERE member_id = ?)`, me.ID, me.ID).Scan(&n)
	if n != 0 {
		t.Fatalf("%d private rows outlive the departure", n)
	}
}

// The pen's live preview is relayed by the page; a stroke on the private
// layer is never relayed, so the server-side rule is the save itself. The
// pointer stays a band gesture. This pins that the relay carries no layer
// flag the server would turn into a private preview.
func TestPrivateInkAloneOnItsLayer(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	var doc struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Ink\n[V]\nC\nla la\n"}, &doc)
	ink := "/api/ink/" + itoa(doc.ID)
	stroke := map[string]any{"id": "p1", "tool": "hl", "w": 0.5, "s": "V", "o": 0, "k": "", "p": [][]float64{{1, 1}}}
	want(t, a.do("PUT", ink+"/private", map[string]any{"base": 0, "strokes": []any{stroke}}, nil), 200)
	// Bas has his own private layer; Anna's stays hers.
	want(t, b.do("PUT", ink+"/private", map[string]any{"base": 0, "strokes": []any{}}, nil), 200)
	var bl []struct{ Private bool }
	b.do("GET", ink, nil, &bl)
	if len(bl) != 0 {
		t.Fatalf("Bas sees %+v", bl)
	}
	// A band layer save next to it lists only the band layer for Bas.
	want(t, a.do("PUT", ink+"/0", map[string]any{"base": 0, "strokes": []any{stroke}}, nil), 200)
	b.do("GET", ink, nil, &bl)
	if len(bl) != 1 || bl[0].Private {
		t.Fatalf("Bas sees %+v", bl)
	}
	// Signed out, nothing.
	want(t, newClient(t, ts.URL).do("PUT", ink+"/private", map[string]any{"base": 0, "strokes": []any{}}, nil), 401)
}

// A membership that ends hands the person their own notes first (leader,
// 22 Dec): the Overdracht's takeaway and their own export carry their
// private ink and own kanttekeningen, then the band holds none of them. A
// removal by a lid and In memoriam do the same; an undo puts them back;
// deleting the account leaves nothing.
func TestOwnNotesGoWithThePerson(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	sa := joined(t, ts, st, ws, "Sanne")
	rk := joined(t, ts, st, ws, "Rik")
	lyric := "vlinderkoorts"
	song := newSong(t, a, "Title: Haven\n\n[Couplet]\nC\n"+lyric+" in de straat\n\n[Refrein]\nG\nna na\n")
	var doc struct{ Rev int64 }
	want(t, a.do("GET", "/api/songs/"+itoa(song), nil, &doc), 200)
	own := func(c *client, secret string) {
		t.Helper()
		want(t, c.do("PUT", "/api/ink/"+itoa(song)+"/private", map[string]any{"base": 0, "strokes": []any{inkStrokeOf("p-" + secret)}}, nil), 200)
		want(t, c.do("POST", "/api/margin/"+itoa(song), map[string]any{"rev_id": doc.Rev, "from": 6, "to": 6, "whole": true, "text": secret}, nil), 200)
	}
	held := func(member int64) int {
		var n int
		st.DB.QueryRow(`SELECT (SELECT count(*) FROM ink_private WHERE member_id = ?) + (SELECT count(*) FROM margin_notes WHERE member_id = ?)`, member, member).Scan(&n)
		return n
	}
	exported := func(acct int64) string {
		t.Helper()
		x, err := st.MyData(ctx, acct)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(x.Docs["own_notes_left"])
		return string(b)
	}
	own(sa, "sanne-eigen")
	own(rk, "rik-eigen")
	own(b, "bas-eigen")
	sid, rid, bid := meID(sa), meID(rk), meID(b)
	rAcct, bAcct := meAccount(t, rk), meAccount(t, b)

	// 1. In memoriam: handed to Bas's own export and out of the band; his undo puts them back.
	want(t, a.do("POST", "/api/memoriam", map[string]any{"member": bid}, nil), 200)
	want(t, rk.do("POST", "/api/memoriam", map[string]any{"member": bid}, nil), 200)
	if tierOf(t, b) != store.TierOudLid || held(bid) != 0 || !strings.Contains(exported(bAcct), "bas-eigen") {
		t.Fatalf("in memoriam: tier %s, still in the band %d, export %s", tierOf(t, b), held(bid), exported(bAcct))
	}
	al := memoriamAlertOf(t, b)
	want(t, b.do("POST", "/api/account/memoriam/"+itoa(al.ID)+"/undo", nil, nil), 200)
	var mine []struct{ Text string }
	want(t, b.do("GET", "/api/margin/"+itoa(song), nil, &mine), 200)
	_, inkBody, _ := b.raw("GET", "/api/ink/"+itoa(song), nil, nil)
	if len(mine) != 1 || mine[0].Text != "bas-eigen" || !strings.Contains(string(inkBody), "p-bas-eigen") || strings.Contains(exported(bAcct), "bas-eigen") {
		t.Fatalf("undone: notes %+v, ink %s, export %s", mine, inkBody, exported(bAcct))
	}

	// 2. The Overdracht: the takeaway has them before and after, with the section, never a line.
	var d depDoc
	want(t, a.do("POST", "/api/departures", map[string]any{"member": sid}, &d), 200)
	_, pre, _ := sa.raw("GET", "/api/departures/"+itoa(d.ID)+"/takeaway", nil, nil)
	var tk struct {
		Notes []struct{ Text, Section string } `json:"kanttekeningen"`
		Ink   []json.RawMessage                `json:"eigen_inkt"`
	}
	json.Unmarshal(pre, &tk)
	if len(tk.Notes) != 1 || tk.Notes[0].Text != "sanne-eigen" || tk.Notes[0].Section != "Refrein" || len(tk.Ink) != 1 || bytes.Contains(pre, []byte(lyric)) || bytes.Contains(pre, []byte("na na")) {
		t.Fatalf("takeaway before leaving = %s", pre)
	}
	want(t, sa.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", nil, nil), 200)
	_, post, _ := sa.raw("GET", "/api/afscheid/takeaway", nil, nil)
	if !bytes.Contains(post, []byte("sanne-eigen")) || !bytes.Contains(post, []byte("p-sanne-eigen")) || held(sid) != 0 {
		t.Fatalf("after leaving: takeaway %s, still in the band %d", post, held(sid))
	}
	_, zipBody, _ := sa.raw("GET", "/api/account/export", nil, nil)
	if f := unzip(t, zipBody)["eigen-aantekeningen.json"]; !bytes.Contains(f, []byte("sanne-eigen")) || !bytes.Contains(f, []byte("na_vertrek")) {
		t.Fatalf("Sanne's export after leaving = %s", f)
	}

	// 3. Removed by a lid: Rik's own export keeps them, the band does not.
	want(t, a.do("DELETE", "/api/members/"+itoa(rid), nil, nil), 204)
	if held(rid) != 0 || !strings.Contains(exported(rAcct), "rik-eigen") {
		t.Fatalf("removed: still in the band %d, export %s", held(rid), exported(rAcct))
	}

	// 4. Bas deletes his account: nothing of his own stays anywhere.
	want(t, b.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, nil), 200)
	var left, inTake int
	st.DB.QueryRow(`SELECT count(*) FROM own_notes_left WHERE account_id = ?`, bAcct).Scan(&left)
	st.DB.QueryRow(`SELECT count(*) FROM departures WHERE member_id = ? AND takeaway LIKE '%bas-eigen%'`, bid).Scan(&inTake)
	if held(bid) != 0 || left != 0 || inTake != 0 {
		t.Fatalf("account deleted: band %d, kept %d, takeaway %d", held(bid), left, inTake)
	}
}

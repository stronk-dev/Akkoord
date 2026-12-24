package server

import (
	"encoding/json"
	"strings"
	"testing"
)

// One layer of opmerkingen per song (G25 B4): the union of the song's own
// conversation, its takes' conversations and its section threads, each item
// with its anchor and state (open with a place, zonder plek, afgerond).
// Anchors follow the text through revisions or say Plek kwijt; a private
// take's remarks reach only who may hear it; the response never carries
// song text.

type remarkItem struct {
	ID      int64           `json:"id"`
	Conv    int64           `json:"conv"`
	Body    string          `json:"body"`
	Anchor  json.RawMessage `json:"anchor"`
	Second  json.RawMessage `json:"second"`
	Role    string          `json:"role"`
	State   string          `json:"state"`
	Lost    bool            `json:"lost"`
	At      *float64        `json:"at"`
	End     *float64        `json:"end"`
	DoneAt  int64           `json:"done_at"`
	DoneBy  string          `json:"done_by"`
	Promote int64           `json:"promoted"`
	Place   *struct {
		Shape string `json:"shape"`
		Spans []struct{ Row, From, To int }
	} `json:"place"`
}

type remarkList struct {
	Rev   int64        `json:"rev"`
	Items []remarkItem `json:"items"`
}

func (l remarkList) find(t *testing.T, body string) remarkItem {
	t.Helper()
	for _, it := range l.Items {
		if it.Body == body {
			return it
		}
	}
	t.Fatalf("no remark %q in %+v", body, l.Items)
	return remarkItem{}
}

func (l remarkList) has(body string) bool {
	for _, it := range l.Items {
		if it.Body == body {
			return true
		}
	}
	return false
}

const zoutwater = "Title: Zoutwater\nKey: Am\n\n[Couplet 1]\nAm          F\nDe zee is zout vanavond\nC           G\nik loop alleen naar huis\n\n[Brug]\ne|--------|--------|\nB|--5--7--|--5--3--|\nG|--------|--------|\nD|--------|--------|\n"

func TestSongRemarksLayer(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Kraaien")
	ws2, _ := st.CreateWorkspace(ctx, "Anderen")
	a := joined(t, ts, st, ws, "Noor")
	b := joined(t, ts, st, ws, "Bram")
	x := joined(t, ts, st, ws2, "Xander")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Gijs")
	song, rev := mkSong(t, a, zoutwater)
	path := "/api/songs/" + itoa(song) + "/comments"
	list := func(c *client) remarkList {
		t.Helper()
		var l remarkList
		want(t, c.do("GET", path, nil, &l), 200)
		return l
	}

	// A word on the sheet: a ring at zout, for the singers' role.
	text := map[string]any{"kind": "text", "rev": rev, "row": 5, "col": 10, "row2": 5, "col2": 14}
	var posted remarkItem
	want(t, a.do("POST", path, map[string]any{"text": "langer aanhouden", "anchor": text, "role": "Zang 2"}, &posted), 201)
	l := list(b)
	it := l.find(t, "langer aanhouden")
	if it.State != "open" || it.Role != "Zang 2" || it.Place == nil || it.Place.Shape != "ring" || it.Place.Spans[0].From != 10 || it.Place.Spans[0].To != 14 || l.Rev != rev {
		t.Fatalf("ring: %+v rev %d", it, l.Rev)
	}
	// Bars of the staff, and a point.
	want(t, a.do("POST", path, map[string]any{"text": "stop of doorspelen?", "anchor": map[string]any{"kind": "bars", "rev": rev, "row": 10, "bar": 2, "bar2": 2}}, nil), 201)
	want(t, b.do("POST", path, map[string]any{"text": "adem", "anchor": map[string]any{"kind": "text", "rev": rev, "row": 7, "col": 8, "row2": 7, "col2": 8}}, nil), 201)
	l = list(a)
	if p := l.find(t, "stop of doorspelen?").Place; p == nil || p.Shape != "bracket" || len(p.Spans) != 4 || p.Spans[0].From != 11 {
		t.Fatalf("bracket: %+v", p)
	}
	if p := l.find(t, "adem").Place; p == nil || p.Shape != "caret" {
		t.Fatalf("caret: %+v", p)
	}
	// A message without an anchor is talk about the song as a whole.
	want(t, b.do("POST", path, map[string]any{"text": "mooi nummer"}, nil), 201)
	if s := list(a).find(t, "mooi nummer").State; s != "talk" {
		t.Fatalf("talk: %s", s)
	}

	// Malformed or misplaced anchors are refused.
	for _, bad := range []map[string]any{
		{"text": "x", "anchor": map[string]any{"kind": "text", "rev": rev, "row": 5, "col": 20, "row2": 5, "col2": 40}},
		{"text": "x", "anchor": map[string]any{"kind": "text", "rev": rev + 999, "row": 5, "col": 1, "row2": 5, "col2": 2}},
		{"text": "x", "anchor": map[string]any{"kind": "bars", "rev": rev, "row": 10, "bar": 2, "bar2": 3}},
		{"text": "x", "anchor": map[string]any{"kind": "wobble"}},
		{"text": "x", "anchor": map[string]any{"kind": "ref", "link": "yt:nietinhetlied", "at": 3}},
		{"text": "x", "anchor": text, "second": text},
		{"text": "x", "anchor": text, "role": strings.Repeat("r", 41)},
		{"text": "x", "anchor": text, "parent": posted.ID},
		{"text": "", "anchor": text},
	} {
		if code := a.do("POST", path, bad, nil); code != 400 {
			t.Fatalf("bad %v = %d", bad, code)
		}
	}
	// A reply goes to the remark's conversation and is no item of its own.
	want(t, b.do("POST", path, map[string]any{"text": "eens", "parent": posted.ID}, nil), 201)
	if l := list(a); l.has("eens") {
		t.Fatal("a reply listed as a remark")
	}

	// Typing before the word moves the ring along; the stored anchor follows lazily.
	var saved struct{ Rev int64 }
	want(t, a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": strings.Replace(zoutwater, "De zee", "De wilde zee", 1), "base": rev}, &saved), 200)
	l = list(b)
	if p := l.find(t, "langer aanhouden").Place; p == nil || p.Spans[0].From != 16 || p.Spans[0].To != 20 || l.Rev != saved.Rev {
		t.Fatalf("moved: %+v rev %d/%d", p, l.Rev, saved.Rev)
	}
	var stored string
	st.DB.QueryRow(`SELECT anchor_json FROM messages WHERE id=?`, posted.ID).Scan(&stored)
	if !strings.Contains(stored, `"rev":`+itoa(saved.Rev)) || !strings.Contains(stored, `"col":16`) {
		t.Fatalf("stored anchor not moved: %s", stored)
	}
	// The word itself rewritten: Plek kwijt, never a guess.
	rev2 := saved.Rev
	want(t, a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": strings.Replace(zoutwater, "De zee is zout", "De wilde zee is zoet", 1), "base": rev2}, &saved), 200)
	it = list(b).find(t, "langer aanhouden")
	if it.State != "noplace" || !it.Lost || it.Place != nil {
		t.Fatalf("lost: %+v", it)
	}
	// That save came within the coalesce window, yet the revision the remark
	// was on stays: a Plek kwijt remark still quotes its own words.
	if rev2 == saved.Rev {
		t.Fatal("the remark's revision was replaced")
	}
	want(t, a.do("GET", "/api/songs/"+itoa(song)+"/revisions/"+itoa(rev2), nil, nil), 200)

	// Klaar, and its undo.
	want(t, b.do("POST", "/api/comments/"+itoa(posted.ID)+"/done", map[string]any{"done": true}, nil), 200)
	it = list(a).find(t, "langer aanhouden")
	if it.State != "done" || it.DoneAt == 0 || it.DoneBy != "Bram" {
		t.Fatalf("klaar: %+v", it)
	}
	want(t, b.do("POST", "/api/comments/"+itoa(posted.ID)+"/done", map[string]any{"done": false}, nil), 200)
	if it = list(a).find(t, "langer aanhouden"); it.State != "noplace" || it.DoneAt != 0 {
		t.Fatalf("undo: %+v", it)
	}

	// Op het blad zetten: the revision that took it in closes the remark.
	adem := list(a).find(t, "adem")
	want(t, a.do("POST", "/api/messages/"+itoa(adem.ID)+"/promoted", map[string]any{"rev": saved.Rev}, nil), 200)
	if it = list(a).find(t, "adem"); it.State != "done" || it.Promote != saved.Rev {
		t.Fatalf("promoted: %+v", it)
	}

	// A section thread is a section remark; a rename in place keeps it and the thread follows the name.
	var conv struct{ ID int64 }
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Brug", "song": song, "section": "Brug", "text": "brug te snel"}, &conv), 201)
	if p := list(b).find(t, "brug te snel").Place; p == nil || p.Shape != "section" || p.Spans[0].Row != 9 {
		t.Fatalf("section: %+v", p)
	}
	cur := strings.Replace(zoutwater, "De zee is zout", "De wilde zee is zoet", 1)
	want(t, a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": strings.Replace(cur, "[Brug]", "[Bridge]", 1), "base": saved.Rev}, &saved), 200)
	if p := list(b).find(t, "brug te snel").Place; p == nil || p.Shape != "section" || p.Spans[0].Row != 9 {
		t.Fatalf("renamed section: %+v", p)
	}
	var section string
	st.DB.QueryRow(`SELECT section FROM conversations WHERE id=?`, conv.ID).Scan(&section)
	if section != "Bridge" {
		t.Fatalf("thread name = %q", section)
	}

	// A take: private to its uploader until shared. A comment posted the old way is in the layer too.
	var noor int64
	st.DB.QueryRow(`SELECT id FROM members WHERE workspace_id=? AND display_name='Noor'`, ws).Scan(&noor)
	res, err := st.DB.Exec(`INSERT INTO recordings(workspace_id,song_id,kind,day,size,state,duration,visibility,uploaded_by)
		VALUES(?,?,'home','2026-12-17',10,'published',120,'private',?)`, ws, song, noor)
	if err != nil {
		t.Fatal(err)
	}
	rec, _ := res.LastInsertId()
	take := map[string]any{"kind": "take", "rec": rec, "at": 48.5, "end": 64}
	var tk remarkItem
	want(t, a.do("POST", path, map[string]any{"text": "deze 2e stem hier", "anchor": take, "role": "Zang 2", "second": map[string]any{"kind": "text", "rev": saved.Rev, "row": 7, "col": 0, "row2": 7, "col2": 23}}, &tk), 201)
	var tc struct{ ID int64 }
	want(t, a.do("POST", "/api/recordings/"+itoa(rec)+"/conv", nil, &tc), 200)
	want(t, a.do("POST", "/api/convs/"+itoa(tc.ID)+"/messages", map[string]any{"text": "oude manier", "at": 70}, nil), 201)
	l = list(a)
	it = l.find(t, "deze 2e stem hier")
	if it.At == nil || *it.At != 48.5 || it.End == nil || *it.End != 64 || it.State != "open" || it.Place == nil || it.Place.Shape != "wavy" || it.Place.Spans[0].Row != 7 {
		t.Fatalf("take with a second anchor: %+v", it)
	}
	if it := l.find(t, "oude manier"); it.State != "noplace" || it.Lost || it.At == nil || *it.At != 70 {
		t.Fatalf("old take comment: %+v", it)
	}
	if bl := list(b); bl.has("deze 2e stem hier") || bl.has("oude manier") {
		t.Fatal("a private take's remarks reached another member")
	}
	want(t, b.do("POST", path, map[string]any{"text": "x", "anchor": take}, nil), 404)
	want(t, b.do("POST", "/api/comments/"+itoa(tk.ID)+"/done", map[string]any{"done": true}, nil), 404)
	st.DB.Exec(`UPDATE recordings SET visibility='band', shared_at=1 WHERE id=?`, rec)
	if !list(b).has("deze 2e stem hier") {
		t.Fatal("a shared take's remark is missing")
	}
	// A take time out of the take's length is refused.
	want(t, a.do("POST", path, map[string]any{"text": "x", "anchor": map[string]any{"kind": "take", "rec": rec, "at": 500}}, nil), 400)

	// Other bands and aanhang never reach the layer; nothing in it is song text.
	want(t, x.do("GET", path, nil, nil), 404)
	want(t, x.do("POST", path, map[string]any{"text": "x"}, nil), 404)
	want(t, x.do("POST", "/api/comments/"+itoa(posted.ID)+"/done", map[string]any{"done": true}, nil), 404)
	want(t, g.do("GET", path, nil, nil), 403)
	var raw json.RawMessage
	want(t, a.do("GET", path, nil, &raw), 200)
	for _, w := range []string{"vanavond", "alleen naar huis", "--5--7--"} {
		if strings.Contains(string(raw), w) {
			t.Fatalf("song text %q in the layer", w)
		}
	}
}

// G25 B10 (J6): a notice about a remark on the song (a mention in it, a
// reply to it) opens the song at that remark, in the bell, push and mail
// alike: /liedjes/{song}?opmerking={the remark}, a reply landing on its
// remark. Plain talk about the song as a whole stays in its Overleg thread;
// push and mail never carry the remark's words.
func TestRemarkNoticeOpensSong(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, ws, "Noor")
	b := joined(t, ts, st, ws, "Bram")
	song, rev := mkSong(t, a, zoutwater)
	path := "/api/songs/" + itoa(song) + "/comments"
	text := map[string]any{"kind": "text", "rev": rev, "row": 5, "col": 10, "row2": 5, "col2": 14}
	var posted remarkItem
	want(t, a.do("POST", path, map[string]any{"text": "@Bram langer aanhouden ZEEWIER", "anchor": text}, &posted), 201)
	at := "/liedjes/" + itoa(song) + "?opmerking=" + itoa(posted.ID)
	ns := notices(t, b, "mention")
	if len(ns) != 1 || ns[0].Path != at {
		t.Fatalf("mention in a remark: %+v, want path %q", ns, at)
	}
	if al := ns[0].Alert; al == nil || !strings.HasSuffix(al.Path, at) || !strings.HasPrefix(al.Path, "/b/") || strings.Contains(al.Title+al.Body, "ZEEWIER") {
		t.Fatalf("push/mail alert %+v", al)
	}
	// A reply lands on the remark it answers.
	var reply remarkItem
	want(t, b.do("POST", path, map[string]any{"text": "tot de G?", "parent": posted.ID}, &reply), 201)
	if ns := notices(t, a, "reply"); len(ns) != 1 || ns[0].Path != at || ns[0].Message != reply.ID {
		t.Fatalf("reply to a remark: %+v, want path %q", ns, at)
	}
	// Stored with the notice, so it keeps that landing.
	var stored string
	st.DB.QueryRow(`SELECT coalesce(path, '') FROM notices WHERE kind = 'reply' AND message_id = ?`, reply.ID).Scan(&stored)
	if stored != at {
		t.Fatalf("stored %q", stored)
	}
	// A section thread's message is about that section: the song there too.
	var sec struct{ ID int64 }
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "topic", "song": song, "section": "Brug", "title": "De brug", "text": "Over de brug"}, &sec), 201)
	want(t, a.do("POST", "/api/convs/"+itoa(sec.ID)+"/messages", map[string]any{"text": "@Bram stop of doorspelen?"}, nil), 201)
	ns = notices(t, b, "mention")
	if len(ns) != 2 || !strings.HasPrefix(ns[0].Path, "/liedjes/"+itoa(song)+"?opmerking=") {
		t.Fatalf("mention in a section thread: %+v", ns)
	}
	// Talk about the song as a whole (no place) stays in the conversation.
	var talk remarkItem
	want(t, a.do("POST", path, map[string]any{"text": "@Bram mooi nummer"}, &talk), 201)
	ns = notices(t, b, "mention")
	if len(ns) != 3 || ns[0].Path != "/overleg/"+itoa(talk.Conv)+"#m"+itoa(talk.ID) {
		t.Fatalf("talk mention: %+v", ns[0])
	}
}

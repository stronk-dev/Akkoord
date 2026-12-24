package server

import (
	"encoding/json"
	"strings"
	"testing"
)

type noticeDoc struct {
	ID        int64
	Kind      string
	Read      bool
	By        string
	Count     int
	Recording int64
	RecName   string `json:"rec_name"`
	Path      string
	Message   int64
	Alert     *Alert
}

func notices(t *testing.T, c *client, kind string) []noticeDoc {
	t.Helper()
	var ns []noticeDoc
	if code := c.do("GET", "/api/notices", nil, &ns); code != 200 {
		t.Fatalf("notices = %d", code)
	}
	out := []noticeDoc{}
	for _, n := range ns {
		if n.Kind == kind {
			out = append(out, n)
		}
	}
	return out
}

// One sessie per source, one optional digest in Algemeen and one row
// per shared take in Gemist. None of these may identify the source.
func TestTakeSessions(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.chapter(2)["omit"] = false
	f.save(t)
	var res publishResult
	if code := a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev, "text": "Lekker gespeeld", "post": true}, &res); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	pubs := f.takes(t)
	t1, t2 := pubs[f.src.Chapters[0].ID].Take, pubs[f.src.Chapters[2].ID].Take
	if t1 == 0 || t2 == 0 {
		t.Fatalf("takes %+v", pubs)
	}

	// The batch, as the band sees it: the takes, who and the line; never the source.
	var raw json.RawMessage
	if code := b.do("GET", "/api/sessies", nil, &raw); code != 200 {
		t.Fatalf("sessies = %d", code)
	}
	var bs []struct {
		ID         int64
		UploadedBy string `json:"uploaded_by"`
		Text       string
		Takes      []int64
		Unread     int
	}
	json.Unmarshal(raw, &bs)
	if len(bs) != 1 || len(bs[0].Takes) != 2 || bs[0].Takes[0] != t1 || bs[0].Takes[1] != t2 || bs[0].Text != "Lekker gespeeld" || bs[0].UploadedBy != "Anna" || bs[0].Unread != 2 {
		t.Fatalf("sessies %s", raw)
	}
	batch := bs[0].ID
	for _, leak := range []string{"source", `"Repetitie"`, "Geheim"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("the sessie names its source (%s): %s", leak, raw)
		}
	}

	shared := func(wantIDs ...int64) {
		t.Helper()
		var out struct {
			Items []struct {
				Recording int64
				Take      bool
			}
		}
		want(t, b.do("GET", "/api/catchup", nil, &out), 200)
		counts := map[int64]int{}
		for _, it := range out.Items {
			if it.Recording != 0 {
				if !it.Take {
					t.Fatalf("expected a take: %+v", it)
				}
				counts[it.Recording]++
			}
		}
		if len(counts) != len(wantIDs) {
			t.Fatalf("unexpected listening rows: %v", counts)
		}
		for _, id := range wantIDs {
			if counts[id] != 1 {
				t.Fatalf("take %d in %v", id, counts)
			}
		}
	}
	shared(t1, t2)
	if ns := notices(t, b, "takes"); len(ns) != 0 {
		t.Fatalf("Bas's notices %+v", ns)
	}
	if ns := notices(t, a, "takes"); len(ns) != 0 {
		t.Fatalf("the uploader is told about her own takes: %+v", ns)
	}

	// The digest in Algemeen: by Anna, her line, a sessie card with the takes.
	alg := channel(t, b, "Algemeen")
	digest := func() []map[string]any {
		var res struct {
			Messages []struct {
				Author int64
				Body   string
				Card   map[string]any
			}
		}
		b.do("GET", "/api/convs/"+itoa(alg.ID)+"/messages", nil, &res)
		var out []map[string]any
		for _, m := range res.Messages {
			if m.Card != nil && m.Card["kind"] == "sessie" {
				if m.Author != meID(a) || m.Body != "Lekker gespeeld" {
					t.Fatalf("digest %+v", m)
				}
				out = append(out, m.Card)
			}
		}
		return out
	}
	cards := digest()
	if len(cards) != 1 || len(cards[0]["takes"].([]any)) != 2 {
		t.Fatalf("digest cards %+v", cards)
	}
	if bs, _ := json.Marshal(cards[0]); strings.Contains(string(bs), "Geheim") || strings.Contains(string(bs), "source") {
		t.Fatalf("the digest names the source: %s", bs)
	}

	// Unread counts the batch once.
	var un struct{ Count int }
	if b.do("GET", "/api/recordings/unread", nil, &un); un.Count != 1 {
		t.Fatalf("unread = %d, want 1 (one batch)", un.Count)
	}

	// Later songs join the same sessie: no new notice, no new digest.
	f.chapter(1)["omit"] = false
	f.save(t)
	f.publish(t)
	t3 := f.takes(t)[f.src.Chapters[1].ID].Take
	shared(t1, t2, t3)
	if ns := notices(t, b, "takes"); len(ns) != 0 {
		t.Fatalf("after adding a song %+v", ns)
	}
	if cards := digest(); len(cards) != 1 || len(cards[0]["takes"].([]any)) != 3 {
		t.Fatalf("digest after adding a song %+v", cards)
	}
	if b.do("GET", "/api/recordings/unread", nil, &un); un.Count != 1 {
		t.Fatalf("unread = %d after adding a song", un.Count)
	}

	// Opening the sessie reads it all.
	if code := b.do("POST", "/api/sessies/"+itoa(batch)+"/seen", nil, nil); code != 204 {
		t.Fatalf("seen = %d", code)
	}
	if b.do("GET", "/api/recordings/unread", nil, &un); un.Count != 0 {
		t.Fatalf("unread = %d after opening the sessie", un.Count)
	}
	if ns := notices(t, b, "takes"); len(ns) != 0 {
		t.Fatalf("notice after opening %+v", ns)
	}

	shared(t1, t2, t3) // listening does not acknowledge the independent catch-up receipt

	// The source itself (Anna's private round) is no sessie and no card for anyone.
	var sb struct{ Night string }
	if code := c.do("GET", "/api/sessies/"+itoa(batch), nil, &sb); code != 200 {
		t.Fatalf("helper reads the sessie = %d", code)
	}
	// The batch names its night: old /opnames/sessie/{batch} links redirect to the night page.
	if sb.Night != "n2026-12-12__0" {
		t.Fatalf("batch night = %q", sb.Night)
	}
	if code, _ := post(t, b, alg.ID, map[string]any{"card": map[string]any{"kind": "sessie", "id": batch + 99}}); code != 400 {
		t.Fatalf("card of an unknown sessie = %d", code)
	}
}

// Without a post, only Gemist carries the news.
func TestTakeSessionNoDigest(t *testing.T) {
	f := newTakeFixture(t)
	if code := f.a.do("POST", f.path+"/publish", map[string]any{"rev": f.src.Rev, "post": false}, nil); code != 200 {
		t.Fatalf("publish = %d", code)
	}
	f.jobs.waitIdle()
	alg := channel(t, f.b, "Algemeen")
	var res struct {
		Messages []struct{ Card map[string]any }
	}
	f.b.do("GET", "/api/convs/"+itoa(alg.ID)+"/messages", nil, &res)
	for _, m := range res.Messages {
		if m.Card != nil {
			t.Fatalf("a digest without asking: %+v", m)
		}
	}
	if ns := notices(t, f.b, "takes"); len(ns) != 0 {
		t.Fatalf("notices %+v", ns)
	}
}

// TAKES Q4: the band's reference take of a song is one explicit pick by any
// member, of a take the band sees; never a private round.
func TestSongReference(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	var other struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Ander\n\n[Intro]\nG\n"}, &other)

	type ref struct {
		Song      int64
		Recording int64
		SetByName string `json:"set_by_name"`
		SetAt     int64  `json:"set_at"`
	}
	put := func(who *client, song, rec int64) (int, ref) {
		var x ref
		code := who.do("PUT", "/api/recordings/refs", map[string]any{"song": song, "recording": rec}, &x)
		return code, x
	}
	if code, _ := put(a, f.song, f.src.ID); code != 400 {
		t.Fatalf("the private source as reference, by its uploader = %d, want 400", code)
	}
	if code, _ := put(c, f.song, f.src.ID); code != 400 {
		t.Fatalf("the private source as reference, by a helper = %d, want 400", code)
	}
	if code, _ := put(b, other.ID, take); code != 400 {
		t.Fatalf("a take of another song = %d, want 400", code)
	}
	code, x := put(b, f.song, take)
	if code != 200 || x.Recording != take || x.SetByName != "Bas" || x.SetAt == 0 {
		t.Fatalf("reference = %d %+v", code, x)
	}
	// Any member changes it; one per song.
	if code, x = put(c, f.song, take); code != 200 || x.SetByName != "Cor" {
		t.Fatalf("change = %d %+v", code, x)
	}
	var refs []ref
	a.do("GET", "/api/recordings/refs", nil, &refs)
	if len(refs) != 1 || refs[0].SetByName != "Cor" {
		t.Fatalf("refs %+v", refs)
	}
	var tk struct{ Reference bool }
	if a.do("GET", "/api/recordings/"+itoa(take), nil, &tk); !tk.Reference {
		t.Fatalf("take not marked as the reference: %+v", tk)
	}
	// Withdrawn from the band: no longer anyone's reference.
	a.do("POST", "/api/recordings/"+itoa(take)+"/share", map[string]any{"band": false}, nil)
	refs = nil
	b.do("GET", "/api/recordings/refs", nil, &refs)
	if len(refs) != 0 {
		t.Fatalf("a withdrawn take stays the reference: %+v", refs)
	}
	a.do("POST", "/api/recordings/"+itoa(take)+"/share", map[string]any{"band": true}, nil)
	if code := b.do("DELETE", "/api/recordings/refs?song="+itoa(f.song), nil, nil); code != 204 {
		t.Fatalf("clear = %d", code)
	}
	refs = nil
	b.do("GET", "/api/recordings/refs?song="+itoa(f.song), nil, &refs)
	if len(refs) != 0 {
		t.Fatalf("after clear %+v", refs)
	}
}

// TAKES Q8: a take is edited by its uploader and the source's helpers; the
// rest of the band only adds markers (and comments).
func TestTakeEditRights(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	path := "/api/recordings/" + itoa(take)
	type view struct {
		recDoc
		ReadOnly bool `json:"read_only"`
	}
	edit := func(who *client, name, mark string) (int, view) {
		var cur view
		who.do("GET", path, nil, &cur)
		ch := cur.Chapters[0]
		body := map[string]any{"rev": cur.Rev, "name": name, "day": cur.Day, "state": cur.State, "duration": cur.Duration, "gain": 6,
			"chapters": []any{map[string]any{"id": ch.ID, "start": ch.Start, "end": ch.End, "title": name, "song": ch.Song,
				"marks": []any{map[string]any{"t": ch.Start + 0.1, "label": mark}}}}}
		var out view
		code := who.do("PUT", path, body, &out)
		return code, out
	}
	ro := func(who *client) bool { var v view; who.do("GET", path, nil, &v); return v.ReadOnly }
	if !ro(b) {
		t.Fatal("a bandmate may edit someone's take")
	}
	if ro(a) {
		t.Fatal("the uploader may not edit her take")
	}
	if ro(c) {
		t.Fatal("a helper of the source may not edit the take")
	}
	code, out := edit(b, "Bas zijn naam", "bas")
	if code != 200 || out.Name == "Bas zijn naam" || out.Chapters[0].Title == "Bas zijn naam" || len(out.Chapters[0].Marks) != 1 || out.Chapters[0].Marks[0].Label != "bas" {
		t.Fatalf("bandmate edit = %d %+v", code, out)
	}
	var g struct{ Gain float64 }
	if a.do("GET", path, nil, &g); g.Gain != 0 {
		t.Fatalf("a bandmate changed the level: %v", g.Gain)
	}
	// A take linked to a song is named by the song; the chapter's title is its subtitle (takename.go).
	if code, out = edit(c, "Cor zijn naam", "cor"); code != 200 || out.Name != "Een" || out.Chapters[0].Title != "Cor zijn naam" {
		t.Fatalf("helper edit = %d %+v", code, out)
	}
	if code, out = edit(a, "Anna haar naam", "anna"); code != 200 || out.Name != "Een" || out.Chapters[0].Title != "Anna haar naam" {
		t.Fatalf("uploader edit = %d %+v", code, out)
	}
}

// TAKES Q5/Q6: comments on a take notify its followers (uploader, commenters,
// favouriters), and its conversation shows under the band's topics; a private
// round's discussion never does.
func TestTakeFollowers(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	if code := a.do("POST", f.path+"/comments", map[string]any{"at": 0.5, "body": "privé"}, nil); code != 201 {
		t.Fatalf("source comment = %d", code)
	}
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	path := "/api/recordings/" + itoa(take)
	before := len(notices(t, a, "comment"))
	if code := b.do("POST", path+"/comments", map[string]any{"at": 0.3, "body": "mooi intro"}, nil); code != 201 {
		t.Fatalf("comment = %d", code)
	}
	if ns := notices(t, a, "comment"); len(ns) != before+1 || ns[0].Recording != take || ns[0].By != "Bas" {
		t.Fatalf("uploader's comment notices %+v", ns)
	}
	if ns := notices(t, c, "comment"); len(ns) != 0 {
		t.Fatalf("Cor follows nothing yet: %+v", ns)
	}
	// Cor favourites it: now he follows.
	var tk recDoc
	c.do("GET", path, nil, &tk)
	if code := c.do("PUT", "/api/recordings/takes", map[string]any{"song": f.song, "recording": take, "chapter": tk.Chapters[0].ID}, nil); code != 200 {
		t.Fatalf("favourite = %d", code)
	}
	a.do("POST", path+"/comments", map[string]any{"at": 0.4, "body": "dank"}, nil)
	if ns := notices(t, c, "comment"); len(ns) != 1 {
		t.Fatalf("favouriter's notices %+v", ns)
	}
	if ns := notices(t, b, "comment"); len(ns) != 1 {
		t.Fatalf("commenter's notices %+v", ns)
	}
	// Topics: the take's conversation for the band, not the private source's (not even for Anna).
	for _, who := range []*client{a, b} {
		var ts []struct{ Recording int64 }
		who.do("GET", "/api/threads", nil, &ts)
		found := false
		for _, x := range ts {
			if x.Recording == f.src.ID {
				t.Fatalf("the private round's discussion is a band topic: %+v", ts)
			}
			found = found || x.Recording == take
		}
		if !found {
			t.Fatalf("the take's discussion is not a topic: %+v", ts)
		}
	}
}

// A1 2C: a comment on a take reaches its followers in the bell, and by push
// and mail under their Berichten choice (talk), all three at the same place:
// the song at that remark, the take ready in the dock (G25 B10, J6), or the
// take at that comment when the take has no song. Never the comment's words
// outside the bell; never someone who does not follow the take, nor one who
// cannot see it.
func TestTakeCommentPathPushMail(t *testing.T) {
	f := newTakeFixture(t)
	a, b, c := f.a, f.b, f.c
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	if code := b.do("POST", "/api/recordings/"+itoa(take)+"/comments", map[string]any{"at": 0.3, "body": "mooi intro ZWEMBAD"}, nil); code != 201 {
		t.Fatalf("comment = %d", code)
	}
	ns := notices(t, a, "comment")
	if len(ns) != 1 {
		t.Fatalf("uploader's notices %+v", ns)
	}
	n := ns[0]
	want := "/liedjes/" + itoa(f.song) + "?opmerking=" + itoa(n.Message)
	if n.Message == 0 || n.Path != want {
		t.Fatalf("bell path %q, want %q", n.Path, want)
	}
	// Push and mail (both say the notice's alert): talk, the same place in its band.
	if n.Alert == nil || n.Alert.Kind != "talk" || n.Alert.Path != "/b/one"+want || !strings.Contains(n.Alert.Body, "Bas") ||
		strings.Contains(n.Alert.Title+n.Alert.Body, "ZWEMBAD") || strings.Contains(n.Alert.Body, "mooi") {
		t.Fatalf("alert %+v", n.Alert)
	}
	if noticeNL.mailKindLabel(n.Alert.Kind) == "" {
		t.Fatal("not mailable under its choice")
	}
	// Stored with the notice: the same path on the next read.
	var stored string
	f.st.DB.QueryRow(`SELECT coalesce(path, '') FROM notices WHERE kind = 'comment' AND message_id = ?`, n.Message).Scan(&stored)
	if stored != want {
		t.Fatalf("stored path %q", stored)
	}
	// Cor follows nothing: no notice, so no push and no mail.
	if ns := notices(t, c, "comment"); len(ns) != 0 {
		t.Fatalf("non-follower told %+v", ns)
	}
	// A take without a song: the take at that comment.
	f.st.DB.Exec(`UPDATE recordings SET chapters_json = json_set(chapters_json, '$[0].song', 0), song_id = NULL WHERE id = ?`, take)
	if code := b.do("POST", "/api/recordings/"+itoa(take)+"/comments", map[string]any{"at": 0.5, "body": "en hier"}, nil); code != 201 {
		t.Fatalf("comment = %d", code)
	}
	ns = notices(t, a, "comment")
	if len(ns) != 2 || ns[0].Path != "/opnames/"+itoa(take)+"?t=0.5#m"+itoa(ns[0].Message) {
		t.Fatalf("take without a song: %+v", ns)
	}
}

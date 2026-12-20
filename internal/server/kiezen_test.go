package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Kiezen at the song (UX §1, step 1): proposing makes a song on Suggestie
// that carries its conversation; the status is the decision; "Niet meer" is
// a reversible status that the pickers leave out.
func TestKiezen(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	list := func(q string) map[int64]store.SongInfo {
		var ss []store.SongInfo
		want(t, a.do("GET", "/api/songs"+q, nil, &ss), 200)
		out := map[int64]store.SongInfo{}
		for _, s := range ss {
			out[s.ID] = s
		}
		return out
	}

	// Sanne's moment: a title and a link from her phone. One call makes the
	// song on Suggestie with its proposal; the reason is its first message.
	p := mkThread(t, a, map[string]any{"kind": "add", "title": "Vlinder", "artist": "De Rups", "link": "https://open.spotify.com/track/abc", "text": "Hoorde dit op de radio"})
	if p.Song == 0 || p.SongStatus != "suggestie" || p.Kind != "add" {
		t.Fatalf("proposal = %+v", p)
	}
	if s := list("")[p.Song]; s.Status != "suggestie" || s.Title != "Vlinder" {
		t.Fatalf("proposed song in the pickers = %+v", s)
	}

	// The others: Vandaag opens the song to listen first, no Ja/Nee in place.
	v, raw := startOf(t, b, "")
	found := false
	for _, r := range v.Todo {
		if r.Kind == "vote" && r.Href == "/liedjes/"+itoa(p.Song)+"?luister=1" {
			found = true
			if r.Vote != nil || r.Title != "Luister en stem: Vlinder" {
				t.Fatalf("vote row with a link = %+v", r)
			}
		}
	}
	if !found {
		t.Fatalf("no Kiezen row for Bas: %s", raw)
	}
	// Without anything to listen to, Ja/Nee stay in place.
	q := mkThread(t, a, map[string]any{"kind": "add", "title": "Rups"})
	v, _ = startOf(t, b, "")
	for _, r := range v.Todo {
		if r.Href == "/liedjes/"+itoa(q.Song) && (r.Vote == nil || r.Vote.Thread != q.ID) {
			t.Fatalf("vote row without a link = %+v", r)
		}
	}

	// The status is the decision: Uitzoeken carries the proposal out.
	want(t, b.do("PATCH", "/api/songs/"+itoa(p.Song), map[string]any{"status": "uitzoeken"}, nil), 200)
	var th struct{ Thread store.Thread }
	want(t, a.do("GET", "/api/threads/"+itoa(p.ID), nil, &th), 200)
	if th.Thread.ClosedAt == 0 || th.Thread.Outcome != "applied" {
		t.Fatalf("proposal after Uitzoeken = %+v", th.Thread)
	}

	// Rejected: closing with retire puts the song on Niet meer, still in
	// Liedjes (all=1 and archived=1), never in the pickers (the default list).
	want(t, a.do("POST", "/api/threads/"+itoa(q.ID)+"/close?retire=1", nil, nil), 200)
	if _, in := list("")[q.Song]; in {
		t.Fatal("a Niet meer song is offered in the pickers")
	}
	if s := list("?all=1")[q.Song]; s.Status != "nietmeer" || s.Archived == 0 {
		t.Fatalf("Niet meer in the library = %+v", s)
	}
	if _, in := list("?archived=1")[q.Song]; !in {
		t.Fatal("Niet meer filter misses the song")
	}

	// Niet meer from the status chip, and back: one PATCH each way.
	k, _ := mkSong(t, a, "Title: Zon\n")
	want(t, a.do("PATCH", "/api/songs/"+itoa(k), map[string]any{"status": "klaar"}, nil), 200)
	want(t, a.do("PATCH", "/api/songs/"+itoa(k), map[string]any{"status": "nietmeer"}, nil), 200)
	if _, in := list("")[k]; in {
		t.Fatal("Niet meer song still offered")
	}
	// Terughalen puts it back where it was (Klaar).
	want(t, b.do("PUT", "/api/songs/"+itoa(k)+"/archived", map[string]any{"archived": false}, nil), 200)
	if s := list("")[k]; s.Status != "klaar" || s.Archived != 0 {
		t.Fatalf("brought back = %+v", s)
	}
	// From Niet meer, a lid proposes it again: back on Suggestie with a new
	// proposal ("dat speelden we vroeger toch?").
	want(t, a.do("PATCH", "/api/songs/"+itoa(k), map[string]any{"status": "nietmeer"}, nil), 200)
	again := mkThread(t, b, map[string]any{"kind": "add", "title": "Zon", "song": k})
	if s := list("")[k]; s.Status != "suggestie" || again.Song != k {
		t.Fatalf("proposed again = %+v %+v", s, again)
	}

	// A suggestie from before (no proposal yet) gets its conversation on the
	// first reaction; a second call returns the same one. Not for Klaar.
	old, _ := mkSong(t, a, "Title: Maan\nLink: https://youtu.be/xyz\n")
	if err := st.SetSongStatus(ctx, ws, old, "suggestie"); err != nil {
		t.Fatal(err)
	}
	var c1, c2 store.Thread
	want(t, a.do("POST", "/api/songs/"+itoa(old)+"/proposal", nil, &c1), 201)
	want(t, b.do("POST", "/api/songs/"+itoa(old)+"/proposal", nil, &c2), 200)
	if c1.ID == 0 || c1.ID != c2.ID || c1.Link != "https://youtu.be/xyz" || c1.Song != old {
		t.Fatalf("ensured proposal = %+v / %+v", c1, c2)
	}
	if code := a.do("POST", "/api/songs/"+itoa(k)+"/proposal", nil, nil); code != 200 {
		t.Fatalf("ensure on a song with an open proposal = %d", code)
	}
	want(t, a.do("PATCH", "/api/songs/"+itoa(old), map[string]any{"status": "klaar"}, nil), 200)
	if code := a.do("POST", "/api/songs/"+itoa(old)+"/proposal", nil, nil); code != 409 {
		t.Fatalf("ensure on a Klaar song = %d", code)
	}
	if code := a.do("PATCH", "/api/songs/"+itoa(old), map[string]any{"status": "weg"}, nil); code != 400 {
		t.Fatalf("unknown status = %d", code)
	}
}

// A server that ran the first 0133 had each proposal on an empty stub next to
// the band's sheet. After 0134 the sheet carries the proposal's votes, and
// Liedjes lists one song with that title, so it offers no merge.
func TestKiezenTwinsAfterRepair(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	a := joined(t, ts, st, ws, "Anna")
	joined(t, ts, st, ws, "Bas")
	var anna, bas int64
	st.DB.QueryRow(`SELECT id FROM members WHERE workspace_id = ? AND display_name = 'Anna'`, ws).Scan(&anna)
	st.DB.QueryRow(`SELECT id FROM members WHERE workspace_id = ? AND display_name = 'Bas'`, ws).Scan(&bas)
	if _, err := st.DB.Exec(`INSERT INTO songs(id,workspace_id,title,artist,status,created_at,updated_at) VALUES (900,?1,'Vlinder','De Rups','suggestie',100,100),(901,?1,'Vlinder','De Rups','suggestie',1700001000,1700001000);
 INSERT INTO revisions(id,song_id,author_id,body,created_at) VALUES (9000,900,?2,'Title: Vlinder',100),(9001,900,?2,'Title: Vlinder' || char(10) || '[Verse]' || char(10) || 'C G Am F',200),
  (9010,901,?3,'Title: Vlinder' || char(10) || 'Artist: De Rups' || char(10),1700001000);
 UPDATE songs SET head_revision_id = 9001 WHERE id = 900;
 UPDATE songs SET head_revision_id = 9010 WHERE id = 901;
 INSERT INTO conversations(id,scope,workspace_id,kind,title,artist,link,song_id,created_by,created_at,last_at) VALUES (900,'internal',?1,'add','Vlinder','De Rups','',901,?3,1700001000000,1700001000000);
 INSERT INTO conversation_votes(conversation_id,member_id,choice,at) VALUES (900,?2,'ja',1700001100000),(900,?3,'ja',1700001200000);
 PRAGMA user_version = 133`, ws, anna, bas); err != nil {
		t.Fatal(err)
	}
	// Replay only the repair (0134): the later migrations are already applied.
	if err := db.MigrateTo(ctx, st.DB, 134); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`PRAGMA user_version = ` + itoa(int64(db.Latest()))); err != nil {
		t.Fatal(err)
	}
	var ts2 []store.Thread
	want(t, a.do("GET", "/api/threads?song=900", nil, &ts2), 200)
	var add *store.Thread
	for i := range ts2 {
		if ts2[i].Kind == "add" && ts2[i].ClosedAt == 0 {
			add = &ts2[i]
		}
	}
	if add == nil || add.ID != 900 || len(add.Votes) != 2 {
		t.Fatalf("the sheet's proposal = %+v", add)
	}
	var ss []store.SongInfo
	want(t, a.do("GET", "/api/songs", nil, &ss), 200)
	n := 0
	for _, s := range ss {
		if strings.EqualFold(s.Title, "Vlinder") {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("%d songs titled Vlinder in Liedjes: still a merge offer", n)
	}
}

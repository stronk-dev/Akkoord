package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
)

// nightFixture: one band with a lid (Noor) and a second lid (Bram).
func nightFixture(t *testing.T) (*Store, Member, Member) {
	t.Helper()
	ctx := context.Background()
	conn, err := db.Open(ctx, filepath.Join(t.TempDir(), "nights.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "Band")
	if err != nil {
		t.Fatal(err)
	}
	member := func(name string) Member {
		res, err := conn.Exec(`INSERT INTO members(workspace_id, display_name, tier) VALUES (?,?,'lid')`, ws, name)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return Member{ID: id, DisplayName: name, Tier: "lid", Workspace: Workspace{ID: ws}}
	}
	return s, member("Noor"), member("Bram")
}

func nightExec(t *testing.T, s *Store, q string, args ...any) int64 {
	t.Helper()
	res, err := s.DB.Exec(q, args...)
	if err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	id, _ := res.LastInsertId()
	return id
}

func nightCount(t *testing.T, s *Store, q string, args ...any) int {
	t.Helper()
	var n int
	if err := s.DB.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	return n
}

// Everyone in these tests may see every photo: visibility is not what they test.
func seeAll(int64, string, Media, bool) bool { return true }

// A public photo for night key at day/part/event.
func publicPhoto(t *testing.T, s *Store, m Member, day, part string, event int64) int64 {
	t.Helper()
	return nightExec(t, s, `INSERT INTO media(workspace_id,day,part,event_id,uploader_id,kind,size,state,warn,shared_at,display,thumb,created_at,updated_at)
 VALUES(?,?,?,?,?,'photo',42,'ready','',1,1,1,1,1)`, m.Workspace.ID, day, part, event, m.ID)
}

// M6: a jam outside the agenda gets photos on the band page and a consent
// link for a guest, then Noor makes the evening an afspraak. The public
// page and the consent link must stay with their evening.
func TestLinkNightKeepsPublicPhotos(t *testing.T) {
	ctx := context.Background()
	s, noor, _ := nightFixture(t)
	ws := noor.Workspace.ID
	const day = "2026-12-17"
	loose := Night{Day: day, Part: "avond"}
	band := publicPhoto(t, s, noor, day, "avond", 0)
	guest := publicPhoto(t, s, noor, day, "avond", 0)
	res, err := s.SetPublicNight(ctx, noor, loose.Key(), []PubChoice{{ID: band, Basis: "band"}, {ID: guest, Basis: "link"}}, "Jam in de kroeg", 0)
	if err != nil || res.Key == "" {
		t.Fatalf("publish: %+v %v", res, err)
	}
	code, err := s.CreatePhotoAsk(ctx, noor, loose.Key(), "Gast", []int64{guest})
	if err != nil {
		t.Fatal(err)
	}
	next, err := s.LinkNight(ctx, noor, loose, Event{Day: day, Part: "avond", Kind: "repetitie"}, seeAll)
	if err != nil {
		t.Fatal(err)
	}
	page, err := s.PublicNightOf(ctx, ws, next.Key())
	if err != nil {
		t.Fatal(err)
	}
	if page.Key != res.Key || page.Caption != "Jam in de kroeg" || len(page.Photos) != 2 {
		t.Fatalf("public page after linking: key %q (want %q), caption %q, %d photos", page.Key, res.Key, page.Caption, len(page.Photos))
	}
	ask, err := s.PhotoAskByCode(ctx, code)
	if err != nil || ask.Night != next.Key() {
		t.Fatalf("consent link points at %q, want %q (%v)", ask.Night, next.Key(), err)
	}
	if n := nightCount(t, s, `SELECT count(*) FROM public_nights WHERE workspace_id=? AND night=?`, ws, loose.Key()); n != 0 {
		t.Fatalf("%d public pages left on the loose key", n)
	}
}

// M2: Noor corrects the day of a logged afspraak. Its takes, photos,
// kladblok and bookkeeping go along, so the afspraak page still finds them.
func TestUpdateEventCarriesItsNight(t *testing.T) {
	ctx := context.Background()
	s, noor, bram := nightFixture(t)
	ws := noor.Workspace.ID
	ev, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-10", Part: "avond", Kind: "optreden", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	old := Night{Day: ev.Day, Part: ev.Part, Event: ev.ID}
	take := nightExec(t, s, `INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility) VALUES(?,?,?,?,?,64,'published','band')`, ws, old.Day, old.Part, ev.ID, bram.ID)
	photo := publicPhoto(t, s, bram, old.Day, old.Part, ev.ID)
	nightExec(t, s, `INSERT INTO pad_lines(workspace_id,day,part,event_id,author_id,scope,body,taken_at,created_at) VALUES(?,?,?,?,?,'band','Tempo te hoog',1,1)`, ws, old.Day, old.Part, ev.ID, noor.ID)
	nightExec(t, s, `INSERT INTO media_nights(workspace_id,day,part,event_id,aanhang) VALUES(?,?,?,?,1)`, ws, old.Day, old.Part, ev.ID)
	nightExec(t, s, `INSERT INTO judge_progress(member_id,night,take_key) VALUES(?,?,'k')`, bram.ID, old.Key())
	if err := s.ArchiveNight(ctx, ws, old.Key(), noor.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetPublicNight(ctx, noor, old.Key(), []PubChoice{{ID: photo, Basis: "band"}}, "", 0); err != nil {
		t.Fatal(err)
	}
	rev := nightCount(t, s, `SELECT rev FROM recordings WHERE id=?`, take)

	ev.Day = "2026-12-11"
	moved, err := s.UpdateEvent(ctx, noor, ev.Rev, ev)
	if err != nil {
		t.Fatal(err)
	}
	next := Night{Day: moved.Day, Part: moved.Part, Event: moved.ID}
	for _, c := range []struct {
		what string
		q    string
		args []any
	}{
		{"take", `SELECT count(*) FROM recordings r WHERE r.id=? AND ` + NightSQL + `=?`, []any{take, next.Key()}},
		{"photo", `SELECT count(*) FROM media WHERE id=? AND 'n'||day||'_'||part||'_'||event_id=?`, []any{photo, next.Key()}},
		{"kladblok", `SELECT count(*) FROM pad_lines WHERE workspace_id=? AND day=? AND event_id=?`, []any{ws, next.Day, ev.ID}},
		{"album settings", `SELECT count(*) FROM media_nights WHERE workspace_id=? AND day=? AND event_id=? AND aanhang=1`, []any{ws, next.Day, ev.ID}},
		{"judging", `SELECT count(*) FROM judge_progress WHERE member_id=? AND night=?`, []any{bram.ID, next.Key()}},
		{"archive", `SELECT count(*) FROM archived_nights WHERE workspace_id=? AND night=?`, []any{ws, next.Key()}},
		{"public page", `SELECT count(*) FROM public_nights WHERE workspace_id=? AND night=?`, []any{ws, next.Key()}},
		{"public photo", `SELECT count(*) FROM media_public WHERE media_id=? AND night=?`, []any{photo, next.Key()}},
	} {
		if n := nightCount(t, s, c.q, c.args...); n != 1 {
			t.Errorf("%s did not move with the afspraak (%d rows at %s)", c.what, n, next.Key())
		}
	}
	// An editor opened before the move must conflict, as after LinkNight.
	if r := nightCount(t, s, `SELECT rev FROM recordings WHERE id=?`, take); r != rev+1 {
		t.Errorf("recording rev %d, want %d", r, rev+1)
	}
}

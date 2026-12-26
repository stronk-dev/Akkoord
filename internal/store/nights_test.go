package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// nightFixture: one band with a lid (Noor) and a second lid (Bram).
func nightFixture(t *testing.T) (*Store, Member, Member) {
	t.Helper()
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "nights.db"))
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
	// One night: the afspraak's, reachable at both addresses, as a revision.
	var id int64
	if err := s.DB.QueryRow(`SELECT id FROM nights WHERE event_id=?`, next.Event).Scan(&id); err != nil {
		t.Fatalf("no night for the new afspraak: %v", err)
	}
	for _, key := range []string{loose.Key(), next.Key()} {
		if got, err := s.ResolveNightKey(ctx, noor, key, seeAll); err != nil || got.ID != id {
			t.Errorf("%s resolves to %+v (%v), want night %d", key, got, err, id)
		}
	}
	if n := nightCount(t, s, `SELECT count(*) FROM public_nights WHERE night_id=? AND key=?`, id, res.Key); n != 1 {
		t.Error("public page has no night_id")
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
	// B2: the recording is not rewritten; it is read at its night's day.
	if r := nightCount(t, s, `SELECT rev FROM recordings WHERE id=?`, take); r != rev {
		t.Errorf("recording rev %d, want %d", r, rev)
	}
}

// The night row follows a moved afspraak as a revision and keeps its old
// address; deleting the afspraak makes it a losse opname again.
func TestEventNightFollowsAndOutlives(t *testing.T) {
	ctx := context.Background()
	s, noor, _ := nightFixture(t)
	ev, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-10", Part: "avond", Kind: "repetitie", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	old := Night{Day: ev.Day, Part: ev.Part, Event: ev.ID}
	id, err := s.NightOf(ctx, noor.Workspace.ID, ev.ID, noor.ID)
	if err != nil {
		t.Fatal(err)
	}
	if again, _ := s.NightOf(ctx, noor.Workspace.ID, ev.ID, noor.ID); again != id {
		t.Fatalf("second NightOf made night %d, want %d", again, id)
	}
	ev.Day, ev.Part = "2026-12-12", "middag"
	moved, err := s.UpdateEvent(ctx, noor, ev.Rev, ev)
	if err != nil {
		t.Fatal(err)
	}
	n, err := s.NightByID(ctx, noor.Workspace.ID, id)
	if err != nil || n.Day != "2026-12-12" || n.Part != "middag" || n.Rev != 2 {
		t.Fatalf("night after the move: %+v %v", n, err)
	}
	if c := nightCount(t, s, `SELECT count(*) FROM night_revisions WHERE night_id=? AND rev=2 AND day='2026-12-12' AND by_member=?`, id, noor.ID); c != 1 {
		t.Error("no revision for the move")
	}
	for _, key := range []string{old.Key(), (Night{Day: moved.Day, Part: moved.Part, Event: moved.ID}).Key()} {
		if got, err := s.ResolveNightKey(ctx, noor, key, seeAll); err != nil || got.ID != id {
			t.Errorf("%s resolves to %+v (%v)", key, got, err)
		}
	}
	if err := s.DeleteEvent(ctx, noor, moved.ID, moved.Rev); err != nil {
		t.Fatal(err)
	}
	n, err = s.NightByID(ctx, noor.Workspace.ID, id)
	if err != nil || n.Event != 0 || n.Rev != 3 {
		t.Fatalf("night after deleting its afspraak: %+v %v", n, err)
	}
	if got, err := s.ResolveNightKey(ctx, noor, "n2026-12-12_middag_0", seeAll); err != nil || got.ID != id {
		t.Errorf("loose address after deletion: %+v %v", got, err)
	}
}

// Leader 23 Dec (S96 Q1): content without an afspraak on a day whose only
// afspraak is confirmed joins that afspraak's night by itself; with two
// afspraken, or none, it stays a losse opname.
func TestLooseNightJoinsTheOnlyAfspraak(t *testing.T) {
	ctx := context.Background()
	s, noor, _ := nightFixture(t)
	ws := noor.Workspace.ID
	ev, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-17", Part: "avond", Kind: "repetitie", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	a, err := s.LooseNight(ctx, ws, "2026-12-17", "avond", noor.ID)
	if err != nil {
		t.Fatal(err)
	}
	home, _ := s.NightOf(ctx, ws, ev.ID, noor.ID)
	if n, _ := s.NightByID(ctx, ws, a); n.MergedInto != home || n.Home() != home {
		t.Fatalf("loose night %+v not added to the afspraak's night %d", n, home)
	}
	if b, _ := s.LooseNight(ctx, ws, "2026-12-17", "", noor.ID); b == a {
		t.Fatal("a night without a part reused the avond night")
	} else if n, _ := s.NightByID(ctx, ws, b); n.MergedInto != home {
		t.Errorf("night without a part on the only afspraak's day: %+v", n)
	}
	if again, _ := s.LooseNight(ctx, ws, "2026-12-17", "avond", noor.ID); again != a {
		t.Errorf("second upload made night %d, want %d", again, a)
	}
	// A second afspraak that day: ambiguous, so the next night stays loose.
	if _, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-17", Part: "avond", Kind: "optreden", State: "optie"}); err != nil {
		t.Fatal(err)
	}
	c, _ := s.LooseNight(ctx, ws, "2026-12-17", "avond", noor.ID)
	if n, _ := s.NightByID(ctx, ws, c); c == a || n.MergedInto != 0 {
		t.Errorf("ambiguous day: night %+v", n)
	}
	// An unconfirmed only afspraak does not take it either.
	if _, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-20", Part: "avond", Kind: "repetitie", State: "optie"}); err != nil {
		t.Fatal(err)
	}
	d, _ := s.LooseNight(ctx, ws, "2026-12-20", "avond", noor.ID)
	if n, _ := s.NightByID(ctx, ws, d); n.MergedInto != 0 || n.Rev != 1 {
		t.Errorf("optie day: night %+v", n)
	}
	if c := nightCount(t, s, `SELECT count(*) FROM nights n WHERE NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id=n.id AND r.rev=n.rev)`); c != 0 {
		t.Errorf("%d nights without a revision", c)
	}
}

// Every old address resolves after the migration to the night it resolved
// to before (LinkedNight), for each member, the private uploader included.
func TestResolveNightKeyMatchesLinkedNight(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "old.db")
	conn, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := db.MigrateTo(ctx, conn, 261); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`
INSERT INTO workspaces(id, name) VALUES (1, 'De Band');
INSERT INTO members(id, workspace_id, display_name, tier) VALUES (1, 1, 'Noor', 'lid'), (2, 1, 'Bram', 'lid'), (3, 1, 'Kim', 'lid');
-- Bram's private round became afspraak 11, Noor's shared round afspraak 12,
-- then Noor uploaded privately at the loose address again.
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (11, 1, '2026-11-10', 'avond', 'repetitie', 'bevestigd'), (12, 1, '2026-11-10', 'avond', 'repetitie', 'bevestigd');
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES
  (101, 1, '2026-11-10', 'avond', 11, 2, 64, 'published', 'private'),
  (102, 1, '2026-11-10', 'avond', 12, 1, 64, 'published', 'band'),
  (103, 1, '2026-11-10', 'avond', NULL, 1, 64, 'published', 'private');
INSERT INTO night_links(workspace_id, old_key, new_key, event_id) VALUES
  (1, 'n2026-11-10_avond_0', 'n2026-11-10_avond_11', 11), (1, 'n2026-11-10_avond_0', 'n2026-11-10_avond_12', 12);
-- Bram's private-only round became afspraak 13; nothing is left loose.
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (13, 1, '2026-11-15', 'avond', 'repetitie', 'bevestigd');
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES (104, 1, '2026-11-15', 'avond', 13, 2, 64, 'published', 'private');
INSERT INTO night_links(workspace_id, old_key, new_key, event_id) VALUES (1, 'n2026-11-15_avond_0', 'n2026-11-15_avond_13', 13);
-- A plain loose night.
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES (105, 1, '2026-11-20', NULL, NULL, 3, 64, 'published', 'band');
`); err != nil {
		t.Fatal(err)
	}
	s := &Store{DB: conn}
	// The readers of this binary need its whole schema (the nights table,
	// later tables such as lesson_pupil_takes); with no night_id set they
	// read exactly the old addresses (atNightSQL), so "before" is read with
	// the backfilled night ids held aside. Every row predates 0263, so the
	// later nights_writers migration changes none of them.
	if err := db.Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`CREATE TABLE keep_nights AS SELECT id, night_id FROM recordings; UPDATE recordings SET night_id = NULL`); err != nil {
		t.Fatal(err)
	}
	members := []Member{{ID: 1, Tier: "lid"}, {ID: 2, Tier: "lid"}, {ID: 3, Tier: "lid"}}
	keys := []string{"n2026-11-10_avond_0", "n2026-11-10_avond_11", "n2026-11-10_avond_12", "n2026-11-15_avond_0", "n2026-11-15_avond_13", "n2026-11-20__0"}
	before := map[string]Night{}
	for i := range members {
		members[i].Workspace.ID = 1
		for _, key := range keys {
			n, _ := ParseNight(key)
			got, err := s.LinkedNight(ctx, members[i], n, seeAll)
			if err != nil {
				t.Fatal(err)
			}
			before[fmt.Sprint(members[i].ID, key)] = got
		}
	}
	if _, err := conn.Exec(`UPDATE recordings SET night_id = (SELECT k.night_id FROM keep_nights k WHERE k.id = recordings.id); DROP TABLE keep_nights`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	for _, m := range members {
		for _, key := range keys {
			was := before[fmt.Sprint(m.ID, key)]
			got, err := s.ResolveNightKey(ctx, m, key, seeAll)
			if errors.Is(err, ErrNotFound) {
				// Before, the address itself, where this viewer saw nothing.
				tx, _ := s.DB.Begin()
				sees, _ := seesNight(ctx, tx, m, was, seeAll)
				tx.Rollback()
				if was.Key() != key || sees {
					t.Errorf("member %d, %s: not found, before %s", m.ID, key, was.Key())
				}
				continue
			}
			if err != nil {
				t.Fatal(err)
			}
			if got.Legacy().Key() != was.Key() {
				t.Errorf("member %d, %s: %s, before %s", m.ID, key, got.Legacy().Key(), was.Key())
			}
		}
	}
	// The private uploader's own fresh round wins; the others reach the
	// shared afspraak and never learn the private round exists.
	if got, _ := s.ResolveNightKey(ctx, members[0], keys[0], seeAll); got.Event != 0 {
		t.Errorf("Noor's fresh upload lost: %+v", got)
	}
	if got, _ := s.ResolveNightKey(ctx, members[2], keys[0], seeAll); got.Event != 12 {
		t.Errorf("Kim: %+v, want afspraak 12", got)
	}
}

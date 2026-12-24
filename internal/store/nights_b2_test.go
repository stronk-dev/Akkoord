package store

import (
	"context"
	"testing"
)

// S96 B2: writers set night_id, readers read it, and every change of a
// night is a revision on its current base.

func nightIDOf(t *testing.T, s *Store, table string, id int64) int64 {
	t.Helper()
	return int64(nightCount(t, s, `SELECT coalesce(night_id, 0) FROM `+table+` WHERE id=?`, id))
}

// Every writer gives its row a night: an afspraak's row the afspraak's
// night, a loose row the loose night of its day part.
func TestWritersSetNightID(t *testing.T) {
	ctx := context.Background()
	s, noor, bram := nightFixture(t)
	ws := noor.Workspace.ID
	// Two afspraken on the gig day, so a loose row there stays loose.
	ev, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-10", Part: "avond", Kind: "optreden", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-10", Part: "avond", Kind: "repetitie", State: "optie"}); err != nil {
		t.Fatal(err)
	}
	home, err := s.NightOf(ctx, ws, ev.ID, noor.ID)
	if err != nil {
		t.Fatal(err)
	}
	take, err := s.CreateRecording(ctx, bram, Recording{Name: "Set", Day: ev.Day, Part: ev.Part, Event: ev.ID, Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	jam, err := s.CreateRecording(ctx, bram, Recording{Name: "Jam", Day: "2026-12-12", Part: "avond", Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	photo, err := s.CreateMedia(ctx, Media{Workspace: ws, Uploader: bram.ID, Night: Night{Day: ev.Day, Part: ev.Part, Event: ev.ID}, Kind: "photo", Size: 10, TakenSrc: "upload"})
	if err != nil {
		t.Fatal(err)
	}
	loosePhoto, err := s.CreateMedia(ctx, Media{Workspace: ws, Uploader: bram.ID, Night: Night{Day: "2026-12-12", Part: "avond"}, Kind: "photo", Size: 10, TakenSrc: "upload"})
	if err != nil {
		t.Fatal(err)
	}
	line, _, err := s.AddPadLine(ctx, noor, Night{Day: "2026-12-12", Part: "avond"}, PadBand, "Tempo", 0, "c1")
	if err != nil {
		t.Fatal(err)
	}
	played, err := s.CreatePlayed(ctx, noor, Played{Day: "2026-12-12", Kind: "repetitie"})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetNightAanhang(ctx, ws, Night{Day: ev.Day, Part: ev.Part, Event: ev.ID}, true, noor.ID); err != nil {
		t.Fatal(err)
	}
	shared := publicPhoto(t, s, noor, "2026-12-12", "avond", 0)
	loose := Night{Day: "2026-12-12", Part: "avond"}
	if _, err := s.SetPublicNight(ctx, noor, loose.Key(), []PubChoice{{ID: shared, Basis: "link"}}, "Jam", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreatePhotoAsk(ctx, noor, loose.Key(), "Gast", []int64{shared}); err != nil {
		t.Fatal(err)
	}
	jamNight := nightIDOf(t, s, "recordings", jam.ID)
	if jamNight == 0 || jamNight == home {
		t.Fatalf("loose recording night %d (afspraak's %d)", jamNight, home)
	}
	for _, c := range []struct {
		what  string
		got   int64
		night int64
	}{
		{"recording on the afspraak", nightIDOf(t, s, "recordings", take.ID), home},
		{"photo on the afspraak", nightIDOf(t, s, "media", photo.ID), home},
		{"loose photo", nightIDOf(t, s, "media", loosePhoto.ID), jamNight},
		{"kladblok line", nightIDOf(t, s, "pad_lines", line.ID), jamNight},
		{"hand-logged Gespeeld", nightIDOf(t, s, "played", played.ID), int64(nightCount(t, s, `SELECT id FROM nights WHERE day='2026-12-12' AND part='' AND event_id IS NULL`))},
		{"album settings", int64(nightCount(t, s, `SELECT coalesce(night_id,0) FROM media_nights WHERE workspace_id=? AND event_id=?`, ws, ev.ID)), home},
		{"public page", int64(nightCount(t, s, `SELECT coalesce(night_id,0) FROM public_nights WHERE workspace_id=?`, ws)), jamNight},
		{"public photo", int64(nightCount(t, s, `SELECT coalesce(night_id,0) FROM media_public WHERE media_id=?`, shared)), jamNight},
		{"consent link", int64(nightCount(t, s, `SELECT coalesce(night_id,0) FROM photo_asks WHERE workspace_id=?`, ws)), jamNight},
	} {
		if c.got == 0 || c.got != c.night {
			t.Errorf("%s: night %d, want %d", c.what, c.got, c.night)
		}
	}
	// The returned recording is read at its night.
	if take.Day != ev.Day || take.Event != ev.ID {
		t.Errorf("created take %+v", take)
	}
	// Moving a loose recording to the afspraak gives it the afspraak's night.
	nightExec(t, s, `UPDATE recordings SET state='draft' WHERE id=?`, jam.ID)
	if jam, err = s.Recording(ctx, ws, jam.ID); err != nil {
		t.Fatal(err)
	}
	jam.Day, jam.Part, jam.Event = ev.Day, ev.Part, ev.ID
	moved, err := s.UpdateRecording(ctx, ws, bram.ID, jam.Rev, jam, Levels{})
	if err != nil {
		t.Fatal(err)
	}
	if got := nightIDOf(t, s, "recordings", moved.ID); got != home {
		t.Errorf("moved recording night %d, want %d", got, home)
	}
	// A writer that knows nothing of nights moves a loose photo to another
	// day: the row drops its night (trigger) and is read at its own day,
	// while a row on the afspraak keeps its night whatever day it says.
	nightExec(t, s, `UPDATE media SET day='2026-12-13' WHERE id=?`, loosePhoto.ID)
	nightExec(t, s, `UPDATE media SET day='2026-12-01' WHERE id=?`, photo.ID)
	if got := nightIDOf(t, s, "media", loosePhoto.ID); got != 0 {
		t.Errorf("moved loose photo keeps night %d", got)
	}
	if got := nightIDOf(t, s, "media", photo.ID); got != home {
		t.Errorf("afspraak photo night %d, want %d", got, home)
	}
	if c := nightCount(t, s, `SELECT count(*) FROM nights n WHERE NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id=n.id AND r.rev=n.rev)`); c != 0 {
		t.Errorf("%d nights without a revision", c)
	}
}

// S96 M2 in B2: moving an afspraak moves its night row only. Recordings are
// not rewritten (their own day stays, no new revision), and every reader
// finds them at the afspraak's new day through their night.
func TestUpdateEventLeavesRecordingsAlone(t *testing.T) {
	ctx := context.Background()
	s, noor, bram := nightFixture(t)
	ws := noor.Workspace.ID
	ev, err := s.CreateEvent(ctx, noor, Event{Day: "2026-12-10", Part: "avond", Kind: "optreden", State: "bevestigd"})
	if err != nil {
		t.Fatal(err)
	}
	take, err := s.CreateRecording(ctx, bram, Recording{Name: "Set", Day: ev.Day, Part: ev.Part, Event: ev.ID, Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	nightExec(t, s, `UPDATE recordings SET state='published', visibility='band' WHERE id=?`, take.ID)
	rev := nightCount(t, s, `SELECT rev FROM recordings WHERE id=?`, take.ID)
	revs := nightCount(t, s, `SELECT count(*) FROM recording_revisions WHERE recording_id=?`, take.ID)

	ev.Day = "2026-12-11"
	moved, err := s.UpdateEvent(ctx, noor, ev.Rev, ev)
	if err != nil {
		t.Fatal(err)
	}
	next := Night{Day: moved.Day, Part: moved.Part, Event: moved.ID}
	if r := nightCount(t, s, `SELECT rev FROM recordings WHERE id=?`, take.ID); r != rev {
		t.Errorf("recording rewritten: rev %d, want %d", r, rev)
	}
	if n := nightCount(t, s, `SELECT count(*) FROM recording_revisions WHERE recording_id=?`, take.ID); n != revs {
		t.Errorf("recording revisions %d, want %d", n, revs)
	}
	if n := nightCount(t, s, `SELECT count(*) FROM recordings WHERE id=? AND day='2026-12-10'`, take.ID); n != 1 {
		t.Error("the recording's own day changed")
	}
	got, err := s.Recording(ctx, ws, take.ID)
	if err != nil || got.Day != next.Day {
		t.Errorf("recording read at day %q (%v), want %s", got.Day, err, next.Day)
	}
	page, err := s.Library(ctx, ws, bram.ID, LibQuery{Night: next.Key(), Limit: 10})
	if err != nil || len(page.Rows) != 1 || page.Rows[0].Group != next.Key() {
		t.Errorf("library of %s: %+v (%v)", next.Key(), page.Rows, err)
	}
	if page, _ := s.Library(ctx, ws, bram.ID, LibQuery{From: next.Day, To: next.Day, Limit: 10}); len(page.Rows) != 1 {
		t.Errorf("library on the new day: %d rows", len(page.Rows))
	}
	if src, err := s.NightSources(ctx, ws, next.Key(), ""); err != nil || len(src) != 1 {
		t.Errorf("avondstrook of %s: %d (%v)", next.Key(), len(src), err)
	}
	idx, err := s.NightIndex(ctx, bram, NightIndexQuery{Today: "2026-12-20", Hour: 12, Limit: 10, Night: true, NightDay: next.Day, NightPart: next.Part, NightEv: next.Event})
	if err != nil || len(idx.Past) != 1 || idx.Past[0].Recordings != 1 {
		t.Errorf("night index: %+v (%v)", idx.Past, err)
	}
	// An old address of the afspraak still finds it.
	old := Night{Day: "2026-12-10", Part: "avond", Event: ev.ID}
	tx, _ := s.DB.Begin()
	ok, err := seesNight(ctx, tx, bram, old, seeAll)
	tx.Rollback()
	if err != nil || !ok {
		t.Errorf("old address of the afspraak not seen (%v)", err)
	}
}

// The archive is the night's own (nights.archived_at), as a revision, and
// the library reads it there.
func TestArchiveNightOnTheNight(t *testing.T) {
	ctx := context.Background()
	s, noor, bram := nightFixture(t)
	ws := noor.Workspace.ID
	rec, err := s.CreateRecording(ctx, bram, Recording{Name: "Jam", Day: "2026-12-05", Part: "avond", Size: 64}, nil)
	if err != nil {
		t.Fatal(err)
	}
	nightExec(t, s, `UPDATE recordings SET state='published', visibility='band' WHERE id=?`, rec.ID)
	id := nightIDOf(t, s, "recordings", rec.ID)
	key := NightKey("2026-12-05", "avond", 0)
	if err := s.ArchiveNight(ctx, ws, key, noor.ID, true); err != nil {
		t.Fatal(err)
	}
	n, _ := s.NightByID(ctx, ws, id)
	if n.ArchivedAt == 0 || n.ArchivedBy != noor.ID || n.Rev != 2 {
		t.Fatalf("archived night %+v", n)
	}
	only, err := s.Library(ctx, ws, bram.ID, LibQuery{Archived: "only", Group: "flat", Limit: 10})
	if err != nil || len(only.Rows) != 1 {
		t.Errorf("archived rows %d (%v)", len(only.Rows), err)
	}
	// Brought back from the night alone: the library follows the night.
	nightExec(t, s, `DELETE FROM archived_nights WHERE workspace_id=?`, ws)
	if only, _ := s.Library(ctx, ws, bram.ID, LibQuery{Archived: "only", Group: "flat", Limit: 10}); len(only.Rows) != 1 {
		t.Error("the library read the legacy mark, not the night")
	}
	if err := s.ArchiveNight(ctx, ws, key, noor.ID, false); err != nil {
		t.Fatal(err)
	}
	if n, _ := s.NightByID(ctx, ws, id); n.ArchivedAt != 0 || n.Rev != 3 {
		t.Errorf("brought back %+v", n)
	}
}

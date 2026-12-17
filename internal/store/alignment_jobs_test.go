package store

import (
	"database/sql"
	"errors"
	"fmt"
	"testing"
	"time"
)

func TestAlignmentJobs(t *testing.T) {
	ctx := t.Context()
	s, r, _ := jobFixture(t)
	r.Kinds = []string{"align", "align-vocal"}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := s.DB.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	refresh := func() {
		t.Helper()
		for i := 0; i < 8; i++ {
			ok, err := s.PrepareAlignmentJobs(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if !ok {
				return
			}
		}
		t.Fatal("outbox did not drain")
	}
	idle := func() {
		t.Helper()
		if j, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
			t.Fatal("unexpected claim", j, err)
		}
	}
	claim := func(kind string) Job {
		t.Helper()
		j, err := r.Claim(ctx)
		if err != nil || j.Kind != kind || j.Recording != 1 || j.Chapter != "ch1" || j.Input.Song == 0 || j.Input.Clock == "" {
			t.Fatal(j, err)
		}
		return j
	}
	exec("INSERT INTO members(id,workspace_id,display_name) VALUES(1,1,'Anna')")
	song, err := s.CreateSong(ctx, 1, 1, "Title: Maanlicht\n[Vers]\nOnder de maan\n")
	if err != nil {
		t.Fatal(err)
	}
	refresh()
	idle()
	exec("UPDATE recordings SET duration=120,visibility='private',chapters_json=? WHERE id=1", fmt.Sprintf(`[{"id":"ch1","start":60,"end":120,"song":%d}]`, song.ID))
	refresh()
	mix := claim("align")
	item, err := s.AlignmentForJob(ctx, 1, song.ID, 1, "ch1")
	if err != nil || !item.Private || item.Duration != 60 || item.Signature != mix.Input.Clock || item.SongRev != mix.Input.Sheet {
		t.Fatal(item, err)
	}
	if _, err := s.AlignmentForJob(ctx, 2, song.ID, 1, "ch1"); !errors.Is(err, ErrNotFound) {
		t.Fatal("foreign source", err)
	}
	// Label-only changes cannot invalidate an active claim.
	exec(`UPDATE recordings SET chapters_json=json_set(chapters_json,'$[0].title','Anders') WHERE id=1`)
	refresh()
	if err := r.Complete(ctx, mix, 0); err != nil {
		t.Fatal(err)
	}
	idle()
	// A ready vocal pass is new work. The displaced mix stays complete.
	exec(`INSERT INTO recording_parts(recording_id,workspace_id,audio_rev,gen,model_set,weights_sha,worker_version,runner_id,made_at,bytes,manifest,object_key,digest,policy,target)
 SELECT id,workspace_id,audio_rev,12,'test','test','test','test',1,20,'{}','test','test','local','' FROM recordings WHERE id=1`)
	refresh()
	vocal := claim("align-vocal")
	if vocal.Input.Gen != 12 || vocal.Input.Clock != mix.Input.Clock {
		t.Fatal(vocal)
	}
	if jobs, err := s.RecordingJobs(ctx, 1, 0); err != nil || len(jobs) != 0 {
		t.Fatal("private scheduling details escaped", jobs, err)
	}
	// Changing a cut fences an already leased vocal refinement. Exactly one
	// fresh job per stage survives, and the mix gets the first chance.
	exec(`UPDATE recordings SET skips_json='[{"start":75,"end":80}]' WHERE id=1`)
	refresh()
	if err := r.Complete(ctx, vocal, 0); !errors.Is(err, ErrLease) {
		t.Fatal("late refinement", err)
	}
	fresh := claim("align")
	if fresh.ID != mix.ID || fresh.Input.Clock == mix.Input.Clock {
		t.Fatal(fresh)
	}
	item, err = s.AlignmentForJob(ctx, 1, song.ID, 1, "ch1")
	if err != nil || item.Duration != 55 || len(item.Skips) != 1 {
		t.Fatal(item, err)
	}
	if err := r.Yield(ctx, fresh, time.Minute); err != nil {
		t.Fatal(err)
	}
	idle()
	exec("UPDATE jobs SET not_before=0")
	fresh = claim("align")
	if err := r.Complete(ctx, fresh, 0); err != nil {
		t.Fatal(err)
	}
	v2 := claim("align-vocal")
	if v2.ID != vocal.ID || v2.Input.Clock != fresh.Input.Clock {
		t.Fatal(v2)
	}
	if err := r.Complete(ctx, v2, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSong(ctx, 1, song.ID, song.Rev, 1, "Title: Maanlicht\n[Vers]\nOnder het plein\n", true); err != nil {
		t.Fatal(err)
	}
	refresh()
	next := claim("align")
	if next.Input.Sheet == fresh.Input.Sheet {
		t.Fatal("old sheet", next)
	}
	exec("UPDATE songs SET deleted_at=100 WHERE id=?", song.ID)
	refresh()
	if err := r.Complete(ctx, next, 0); !errors.Is(err, ErrLease) {
		t.Fatal("trashed song", err)
	}
	idle()
	exec("UPDATE songs SET deleted_at=NULL WHERE id=?", song.ID)
	refresh()
	next = claim("align")
	exec("INSERT INTO archived_nights(workspace_id,night,archived_at) VALUES(1,?,1)", NightKey("2026-01-02", "", 0))
	refresh()
	if err := r.Complete(ctx, next, 0); !errors.Is(err, ErrLease) {
		t.Fatal("archived night", err)
	}
	idle()
	exec("DELETE FROM archived_nights WHERE workspace_id=1")
	refresh()
	next = claim("align")
	exec(`UPDATE recordings SET chapters_json='[]' WHERE id=1`)
	refresh()
	if err := r.Complete(ctx, next, 0); !errors.Is(err, ErrLease) {
		t.Fatal("unlinked chapter", err)
	}
	idle()
}

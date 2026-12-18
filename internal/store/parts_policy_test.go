package store

import (
	"database/sql"
	"errors"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
)

func TestPartsPolicyPreviewAndScope(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err := s.DB.Exec(`UPDATE recordings SET duration=3600 WHERE id=1;
 UPDATE recordings SET source_rev=1,state='published' WHERE id=2;
 INSERT INTO recordings(workspace_id,day,state,size,kind) VALUES
 (1,'2026-01-02','draft',1,'home'), (1,'2026-01-02','draft',1,'original'),
 (1,'2026-01-02','draft',1,'karaoke'), (1,'2026-01-02','draft',1,'backing'),
 (1,'2026-01-02','draft',1,'stem');
 INSERT INTO recordings(workspace_id,day,state,size,parent_id,source_rev) VALUES
 (1,'2026-01-02','published',1,1,1), (1,'2026-01-02','uploading',1,NULL,0),
 (1,'2026-01-02','draft',1,NULL,1)`)
	check(err)
	check(s.ScheduleParts(ctx, 0, 1))
	report, err := s.PartsPolicy(ctx, 1)
	check(err)
	if report.Default != "all" || report.Rev != 1 || len(report.Bands) != 2 || report.Bands[0].Queued != 7 || report.Bands[1].Queued != 2 {
		t.Fatal(report)
	}
	check(s.SetPartsPolicy(ctx, CLI, 2, "all", 1, 1))
	preview, err := s.PreviewPartsPolicy(ctx, 0, "takes", 1)
	check(err)
	if preview.Rev != 2 || preview.Defer != 4 || preview.Unknown != 3 || preview.DeferBytes != 460e6 || preview.Resume != 0 {
		t.Fatal(preview)
	}
	check(s.SetPartsPolicy(ctx, CLI, 0, "takes", 2, 1))
	if err := s.SetPartsPolicy(ctx, CLI, 2, "", 2, 1); !errors.Is(err, ErrStale) {
		t.Fatal("stale policy", err)
	}
	var snapshot string
	check(s.DB.QueryRow("SELECT overrides FROM part_policy_revisions WHERE base=2 AND policy='takes'").Scan(&snapshot))
	if snapshot != `{"2":"all"}` {
		t.Fatal(snapshot)
	}
	report, err = s.PartsPolicy(ctx, 1)
	check(err)
	if report.Rev != 3 || report.Bands[0].Deferred != 4 || report.Bands[0].Queued != 3 || report.Bands[1].Queued != 2 {
		t.Fatal(report)
	}
	preview, err = s.PreviewPartsPolicy(ctx, 2, "", 1)
	check(err)
	if preview.Defer != 2 || preview.Unknown != 2 {
		t.Fatal(preview)
	}
	check(s.SetPartsPolicy(ctx, CLI, 2, "", 3, 1))
	s.PartsWorkspace = 1
	if err := s.SetPartsPolicy(ctx, CLI, 2, "all", 4, 1); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	preview, err = s.PreviewPartsPolicy(ctx, 0, "all", 1)
	check(err)
	if preview.Resume != 4 || preview.ResumeBytes != 460e6 || preview.Unknown != 3 {
		t.Fatal(preview)
	}
	r := LocalRunner{Store: s, ID: "policy", Limit: 1}
	for _, id := range []int64{6, 5, 2} {
		j, err := r.ClaimParts(ctx, false)
		check(err)
		if j.Recording != id {
			t.Fatal(j)
		}
		check(r.Complete(ctx, j, 0))
	}
	if _, err := r.ClaimParts(ctx, false); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("ineligible source claimed", err)
	}
}

func TestPartsPolicyDeferAndRequestRace(t *testing.T) {
	ctx := t.Context()
	s, _, path := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err := s.DB.Exec(`INSERT INTO members(workspace_id,display_name,tier) VALUES(1,'Anna','lid');
 UPDATE recordings SET uploaded_by=1,duration=10 WHERE workspace_id=1`)
	check(err)
	s.PartsWorkspace = 1
	r := LocalRunner{Store: s, ID: "policy", Limit: 1}
	check(s.ScheduleParts(ctx, 0, 1))
	original, err := r.ClaimParts(ctx, true)
	check(err)
	id := original.Recording
	check(s.SetPartsPolicy(ctx, CLI, 0, "takes", 1, 1))
	check(r.Heartbeat(ctx, original))
	report, err := s.PartsPolicy(ctx, 1)
	check(err)
	if b := report.Bands[0]; b.Running != 1 || b.Deferred != 1 || b.Queued != 0 {
		t.Fatal(report)
	}
	check(r.Yield(ctx, original, 0))
	jobs, err := s.AdminJobs(ctx)
	check(err)
	if len(jobs) != 0 {
		t.Fatal(jobs)
	}
	queue, err := s.PartsQueue(ctx)
	check(err)
	if queue["queued"] != 0 || queue["running"] != 0 {
		t.Fatal(queue)
	}
	p, err := s.Parts(ctx, 1, id, 1)
	check(err)
	if p.State != "deferred" {
		t.Fatal(p)
	}
	if err := s.RequestParts(ctx, 1, id, 1, p.AudioRev+1, 1); !errors.Is(err, ErrStale) {
		t.Fatal("accepted wrong audio", err)
	}
	requested := make(chan error, 1)
	go func() { requested <- s.RequestParts(ctx, 1, id, 1, p.AudioRev, 1) }()
	next, err := r.ClaimParts(ctx, true)
	check(<-requested)
	if errors.Is(err, sql.ErrNoRows) {
		next, err = r.ClaimParts(ctx, true)
	}
	check(err)
	if next.Recording != id || next.ID != original.ID || next.Attempt <= original.Attempt {
		t.Fatal(next)
	}
	if err := r.Complete(ctx, original, 0); !errors.Is(err, ErrLease) {
		t.Fatal("accepted stale attempt", err)
	}
	check(r.Yield(ctx, next, 0))
	check(s.DB.Close())
	s.DB, err = db.Open(ctx, path)
	check(err)
	defer s.DB.Close()
	check(s.ScheduleParts(ctx, 0, 2))
	after, err := r.ClaimParts(ctx, false)
	check(err)
	if after.Recording != id || after.Input.Gen != 2 {
		t.Fatal(after)
	}
	check(r.Yield(ctx, after, 0))
	_, err = s.DB.Exec("UPDATE recordings SET audio_rev=audio_rev+1 WHERE id=?", id)
	check(err)
	check(s.ScheduleParts(ctx, 0, 3))
	if _, err := r.ClaimParts(ctx, false); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("selection leaked to replacement", err)
	}
	_, err = s.DB.Exec("UPDATE recordings SET state='published',source_rev=1 WHERE id=?", id)
	check(err)
	check(s.ScheduleParts(ctx, id, 3))
	replacement, err := r.ClaimParts(ctx, false)
	check(err)
	if replacement.Recording != id || replacement.Input.Gen != 3 {
		t.Fatal(replacement)
	}
	check(r.Complete(ctx, replacement, 0))
	check(s.SetPartsPolicy(ctx, CLI, 0, "all", 2, 3))
	resumed, err := r.ClaimParts(ctx, false)
	check(err)
	if resumed.Recording == id || resumed.Input.Gen != 3 {
		t.Fatal(resumed)
	}
}

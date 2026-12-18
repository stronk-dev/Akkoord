package store

import (
	"database/sql"
	"errors"
	"testing"
)

func TestCapabilityQueueGates(t *testing.T) {
	ctx := t.Context()
	s, r, _ := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(q string, args ...any) { t.Helper(); _, err := s.DB.ExecContext(ctx, q, args...); check(err) }
	idle := func() {
		t.Helper()
		j, err := r.Claim(ctx)
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatal("blocked work was leased", j, err)
		}
	}
	take := func(kind string) Job {
		t.Helper()
		j, err := r.Claim(ctx)
		check(err)
		if j.Kind != kind || j.Workspace != 1 {
			t.Fatal(j)
		}
		return j
	}
	o := Overrides{}
	set := func() { t.Helper(); check(s.SetBandFeatures(ctx, CLI, 1, nil, &o, nil)) }
	off, request := "off", "request"
	no := false
	exec(`INSERT INTO members(workspace_id,display_name,tier) VALUES(1,'Anna','lid');
 UPDATE recordings SET uploaded_by=1,duration=10 WHERE workspace_id=1;
 INSERT INTO media(workspace_id,day,kind,size,created_at,updated_at) VALUES(1,'2026-01-02','video',42,1,1),(1,'2026-01-02','photo',42,1,1)`)
	song, err := s.CreateSong(ctx, 1, 1, "Title: Maanlicht\n[Vers]\nOnder de maan\n")
	check(err)
	exec("UPDATE recordings SET kind='original',song_id=? WHERE id=1", song.ID)
	exec("DELETE FROM recordings WHERE workspace_id=2") // one band's queue
	r.Kinds = []string{"parts"}
	check(s.SetPartsPolicy(ctx, CLI, 1, "takes", 1, 1))
	j := take("parts")
	if j.Recording != 1 {
		t.Fatal(j)
	}
	o = Overrides{Parts: &request, Video: &no, Alignment: &no}
	set()
	if err := r.Complete(ctx, j, 0); !errors.Is(err, ErrLease) {
		t.Fatal("late auto work", err)
	}
	idle()
	p, err := s.Parts(ctx, 1, 1, 1)
	check(err)
	if p.State != "deferred" {
		t.Fatal(p)
	}
	check(s.RequestParts(ctx, 1, 1, 1, p.AudioRev, 1))
	j = take("parts")
	o.Parts = &off
	set()
	if err := r.Heartbeat(ctx, j); !errors.Is(err, ErrLease) {
		t.Fatal("late lease", err)
	}
	if err := s.RequestParts(ctx, 1, 1, 1, p.AudioRev, 1); !errors.Is(err, ErrStale) {
		t.Fatal(err)
	}
	idle()
	other, err := s.Features(ctx, 2)
	check(err)
	if !other.Video || !other.Alignment || other.Parts != "auto" || other.Live {
		t.Fatal("cross-band effect", other)
	}
	// A plan must not prevent HEIC processing when video is disabled.
	r.Kinds = []string{"mprep", "mstream"}
	for _, kind := range r.Kinds {
		if _, err := s.EnqueueJob(ctx, JobSpec{Workspace: 1, Media: 1, Kind: kind}); !errors.Is(err, sql.ErrNoRows) {
			t.Fatal(kind, err)
		}
	}
	mustJob(t, s, JobSpec{Workspace: 1, Media: 2, Kind: "mprep"})
	check(r.Complete(ctx, take("mprep"), 0))
	idle()
	drain := func() {
		t.Helper()
		for range 10 {
			more, err := s.PrepareAlignmentJobs(ctx)
			check(err)
			if !more {
				return
			}
		}
		t.Fatal("outbox backed up")
	}
	drain()
	r.Kinds = []string{"align", "align-vocal"}
	idle()
	// Re-enable. Previous selection, manual request and pending timing
	// source survive. A second downgrade fences a leased timing proposal.
	o = Overrides{}
	set()
	changed, err := s.RefreshFeatures(ctx, 1, true)
	check(err)
	if !changed {
		t.Fatal("missing wake")
	}
	if changed, err = s.RefreshFeatures(ctx, 1, true); changed || err != nil {
		t.Fatal("unnecessary rescan", changed, err)
	}
	drain()
	timing := take("align")
	o.Alignment = &no
	set()
	if err := r.Complete(ctx, timing, 0); !errors.Is(err, ErrLease) {
		t.Fatal("late proposal", err)
	}
	idle()
	r.Kinds = []string{"parts"}
	check(r.Complete(ctx, take("parts"), 0))
	idle()
	r.Kinds = []string{"mprep"}
	mustJob(t, s, JobSpec{Workspace: 1, Media: 1, Kind: "mprep"})
	video := take("mprep")
	o.Video = &no
	set()
	if err := r.Complete(ctx, video, 0); !errors.Is(err, ErrLease) {
		t.Fatal("late video", err)
	}
	idle()
	// Legacy selection on the band is unchanged by plan overrides.
	policy, err := s.PartsPolicy(ctx, 1)
	check(err)
	if len(policy.Bands) != 2 || policy.Bands[0].ID != 1 || policy.Bands[0].Override != "takes" ||
		policy.Bands[1].ID != 2 || policy.Bands[1].Override != "" {
		t.Fatal(policy)
	}
}

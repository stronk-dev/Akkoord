package server

import (
	"path/filepath"
	"slices"
	"testing"

	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// availability is what a band's plan page and Beheer's ceilings say this
// server can run.
type availability struct{ planVideo, planAlign, ceilVideo, ceilAlign bool }

func (r *machineRig) availability() availability {
	r.t.Helper()
	var p struct{ Available map[string]bool }
	want(r.t, r.ad.do("GET", "/api/band/plan", nil, &p), 200)
	var o struct {
		Ceilings struct{ Video, Alignment bool }
	}
	want(r.t, r.ad.do("GET", "/api/admin", nil, &o), 200)
	return availability{p.Available["video"], p.Available["alignment"], o.Ceilings.Video, o.Ceilings.Alignment}
}

// Video and automatic alignment are available when the placement can run
// them: this server's own ffmpeg or a machine holding the duty, not the
// app host's ffmpeg alone.
func TestAvailabilityFollowsMachines(t *testing.T) {
	dir := t.TempDir()
	r := machineSetup(t, WithRecordings(filepath.Join(dir, "recordings"), 1<<20), WithMedia(filepath.Join(dir, "media"), 1<<20, 1<<30, ""))
	if got := r.availability(); got != (availability{}) {
		t.Fatalf("no ffmpeg and no machine: %+v", got)
	}

	// This release's machines take audio work only: a machine with the
	// playback-copy duty does not make video available, since preparing a
	// video still needs this server's ffmpeg.
	id, lane := r.fakeMachine("kelder", "peaks", "mstream")
	r.duty(id, "job:mstream", true, 200)
	r.until("lanes", func() bool { return lane().Has("job:mstream") })
	w := fakeWorker{t, r, id, lane}
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","mstream"],"slots":{"audio":1}}`)
	if got := r.availability(); got != (availability{}) {
		t.Fatalf("a machine that cannot claim video work: %+v", got)
	}

	// A machine lane that takes video and alignment work (simulated: the
	// kinds a machine may offer and claim are widened for this test).
	widen := func(list *[]string, kinds ...string) {
		old := *list
		*list = append(slices.Clone(old), kinds...)
		t.Cleanup(func() { *list = old })
	}
	widen(&workKinds, "mprep", "mstream", "align")
	widen(&offerKinds, "mprep", "align")
	widen(&stemload.JobKinds, "mprep", "align")
	gpu, gpuLane := r.fakeMachine("studio", "mprep", "mstream", "align")
	for _, k := range []string{"mprep", "mstream", "align"} {
		r.duty(gpu, "job:"+k, true, 200)
	}
	r.until("lanes", func() bool { return gpuLane().Has("job:align") })
	g := fakeWorker{t, r, gpu, gpuLane}
	caps := `,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["mprep","mstream","align"],"slots":{"audio":1}}`
	g.status(caps)
	if got := r.availability(); got != (availability{true, true, true, true}) {
		t.Fatalf("a machine holding the duties, no local ffmpeg: %+v", got)
	}

	// Placement still decides: "only this server" without ffmpeg runs
	// nothing. The mode follows the holders, so that is taking the duty
	// away from both machines.
	r.duty(id, "job:mstream", false, 200)
	r.duty(gpu, "job:mstream", false, 200)
	if got := r.availability(); got.planVideo || got.ceilVideo || !got.planAlign {
		t.Fatalf("playback copies only on this server: %+v", got)
	}
	r.duty(gpu, "job:mstream", true, 200)

	// A machine that goes away takes its availability along.
	want(t, r.ad.do("POST", "/api/admin/machines/"+gpu+"/revoke", map[string]any{}, nil), 204)
	if got := r.availability(); got != (availability{}) {
		t.Fatalf("after revoking the machine: %+v", got)
	}
}

// With its own ffmpeg, this server shows video and alignment: the machines
// page keeps those kinds on this server.
func TestAvailabilityLocalFollowsPlacement(t *testing.T) {
	dir := t.TempDir()
	r := machineSetup(t, WithRecordings(filepath.Join(dir, "recordings"), 1<<20), WithMedia(filepath.Join(dir, "media"), 1<<20, 1<<30, ""), WithFFmpeg("/bin/false", "/bin/false"))
	if got := r.availability(); got != (availability{true, true, true, true}) {
		t.Fatalf("local ffmpeg: %+v", got)
	}
	// Video copies and alignment stay on Deze server (fixed kinds of the
	// machines page): it cannot be unticked, so with its own ffmpeg they stay
	// available whatever machines hold.
	id, _ := r.fakeMachine("kelder", "peaks", "mstream")
	r.duty(id, "job:mstream", true, 200)
	for _, k := range []string{"align", "mstream"} {
		r.duty(store.AppMachine, "job:"+k, false, 409)
	}
	if got := r.availability(); got != (availability{true, true, true, true}) {
		t.Fatalf("fixed on this server: %+v", got)
	}
}

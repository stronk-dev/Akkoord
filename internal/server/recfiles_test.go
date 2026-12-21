package server

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

type filesDoc struct {
	Files []fileRow
	Total int64
}

func rowOf(v filesDoc, kind string) (fileRow, bool) {
	for _, f := range v.Files {
		if f.Kind == kind {
			return f, true
		}
	}
	return fileRow{}, false
}

// The Bestanden panel lists what exists with sizes from the disk, only for
// the uploader and helpers. Making a file again re-queues its job and keeps
// serving the old file until the new one is installed; cleaning up removes
// chapter downloads and never the original.
func TestRecordingFiles(t *testing.T) {
	bin := fakeTools(t)
	ts, st, dir, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cor")
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Geheime repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	a.do("POST", path+"/complete", nil, &rec)
	jobs.waitIdle()

	var v filesDoc
	want(t, a.do("GET", path+"/files", nil, &v), 200)
	size := func(name string) int64 {
		st, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		return st.Size()
	}
	orig, _ := rowOf(v, "original")
	if orig.Bytes != size(itoa(rec.ID)+".mp3") || orig.Where != "server" || orig.Action != "" {
		t.Fatalf("original = %+v", orig)
	}
	proxy, ok := rowOf(v, "proxy")
	if !ok || proxy.Bytes != size(itoa(rec.ID)+".proxy.webm") || proxy.Action != "regenerate" {
		t.Fatalf("proxy = %+v", proxy)
	}
	var peaks int64
	for _, spp := range peakLevels {
		peaks += size(itoa(rec.ID) + ".peaks." + itoa(int64(spp)))
	}
	if p, _ := rowOf(v, "peaks"); p.Bytes != peaks || p.Count != len(peakLevels) {
		t.Fatalf("peaks = %+v, want %d bytes", p, peaks)
	}
	var sum int64
	for _, f := range v.Files {
		sum += f.Bytes
	}
	if v.Total != sum {
		t.Fatalf("total %d, rows %d", v.Total, sum)
	}

	// A private round: Cor does not see it at all. Shared: Cor sees the
	// recording but not its files; Bas, a helper, manages them.
	want(t, c.do("GET", path+"/files", nil, nil), 404)
	want(t, c.do("POST", path+"/files/proxy", nil, nil), 404)
	want(t, a.do("PUT", path+"/helpers", map[string]any{"members": []int64{meID(b)}}, nil), 200)
	share(t, a, rec.ID)
	want(t, c.do("GET", path+"/files", nil, nil), 403)
	want(t, c.do("POST", path+"/files/proxy", nil, nil), 403)
	want(t, c.do("DELETE", path+"/files/chapter", nil, nil), 403)
	want(t, b.do("GET", path+"/files", nil, nil), 200)

	// The original can never be removed or remade here.
	for _, kind := range []string{"original", "takes", "parts"} {
		want(t, a.do("DELETE", path+"/files/"+kind, nil, nil), 400)
		want(t, a.do("POST", path+"/files/"+kind, nil, nil), 400)
	}
	if size(itoa(rec.ID)+".mp3") != orig.Bytes {
		t.Fatal("the original changed")
	}

	// Make the listening copy again: the job is queued again and, while it
	// runs, the old copy keeps playing (Range works).
	os.WriteFile(filepath.Join(bin, "slow"), nil, 0o644)
	var job struct{ ID int64 }
	want(t, b.do("POST", path+"/files/proxy", nil, &job), 202)
	var state, by string
	st.DB.QueryRow(`SELECT state,json_extract(spec_json,'$.by') FROM jobs WHERE id=?`, job.ID).Scan(&state, &by)
	if state != "queued" && state != "leased" || by != itoa(meID(b)) {
		t.Fatalf("remade proxy job %s by %s", state, by)
	}
	code, body, _ := a.raw("GET", path+"/audio?v=proxy", nil, map[string]string{"Range": "bytes=0-3"})
	if code != 206 || string(body) != "fake" {
		t.Fatalf("old proxy during the job = %d %q", code, body)
	}
	want(t, b.do("POST", path+"/files/proxy", nil, nil), 429) // once per ten minutes
	os.Remove(filepath.Join(bin, "slow"))
	jobs.waitIdle()
	st.DB.QueryRow(`SELECT state FROM jobs WHERE id=?`, job.ID).Scan(&state)
	if state != "done" {
		t.Fatalf("remade proxy = %s", state)
	}

	// Chapter downloads: listed with their expiry, cleaned up on request,
	// and the download then answers "not rendered".
	var cur recDoc
	a.do("GET", path, nil, &cur)
	edit := map[string]any{"name": cur.Name, "day": "2026-12-12", "state": "draft", "rev": cur.Rev,
		"chapters": []any{map[string]any{"start": 0.5, "end": 2.5, "title": "Een"}}}
	want(t, a.do("PUT", path, edit, &cur), 200)
	chID := cur.Chapters[0].ID
	render := filepath.Join(dir, itoa(rec.ID)+"."+chapterFile(cur.Rev, chID))
	os.WriteFile(render, []byte("rendered chapter"), 0o600)
	want(t, a.do("GET", path+"/render/"+chID, nil, nil), 200)
	want(t, a.do("GET", path+"/files", nil, &v), 200)
	ch, ok := rowOf(v, "chapter")
	if !ok || ch.Count != 1 || ch.Bytes != 16 || ch.Action != "clean" || ch.Expires == 0 {
		t.Fatalf("chapter row = %+v", ch)
	}
	var gone struct{ Removed int }
	want(t, b.do("DELETE", path+"/files/chapter", nil, &gone), 200)
	if gone.Removed != 1 {
		t.Fatalf("removed %d", gone.Removed)
	}
	code, body, _ = a.raw("GET", path+"/render/"+chID, nil, nil)
	if code != 404 || !strings.Contains(string(body), "not rendered") {
		t.Fatalf("download after cleanup = %d %s", code, body)
	}
	if size(itoa(rec.ID)+".mp3") != orig.Bytes || size(itoa(rec.ID)+".proxy.webm") == 0 {
		t.Fatal("cleanup touched more than the chapter downloads")
	}

	// The admin sees totals per band, never a title.
	makeAdmin(t, st, a)
	code, body, _ = a.raw("GET", "/api/admin/storage/derived", nil, nil)
	if code != 200 || strings.Contains(string(body), "Geheime") {
		t.Fatalf("derived totals = %d %s", code, body)
	}
	var tot struct{ Bands []derivedBand }
	json.Unmarshal(body, &tot)
	if len(tot.Bands) != 1 || tot.Bands[0].Proxy != size(itoa(rec.ID)+".proxy.webm")+size(itoa(rec.ID)+".rlow.webm") || tot.Bands[0].Peaks != peaks {
		t.Fatalf("totals = %+v", tot.Bands)
	}
	want(t, a.do("POST", "/api/admin/storage/derived", nil, nil), 202)
	want(t, c.do("GET", "/api/admin/storage/derived", nil, nil), 404)
}

// A photo's files are for its uploader; only a video copy can be made again.
func TestMediaFiles(t *testing.T) {
	bin := fakeTools(t)
	ts, st, dir := setupMedia(t, 64<<20, 0, bin+"/ffmpeg", bin+"/ffprobe")
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	night := "n2026-12-12__0"
	it := upload(t, a, night, "foto", photoJPEG(t, 64, 48, 1), nil)
	path := "/api/media/" + itoa(it.ID) + "/files"
	var v filesDoc
	want(t, a.do("GET", path, nil, &v), 200)
	if o, _ := rowOf(v, "original"); o.Bytes == 0 || o.Action != "" {
		t.Fatalf("original = %+v in %+v", o, v)
	}
	if _, ok := rowOf(v, "thumb"); !ok {
		t.Fatalf("no thumbnail in %+v", v)
	}
	want(t, a.do("POST", path+"/stream", nil, nil), 400) // a photo has no video copy
	want(t, b.do("GET", path, nil, nil), 404)            // not shared yet
	want(t, a.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil), 200)
	want(t, b.do("GET", path, nil, nil), 403)
	want(t, b.do("POST", path+"/stream", nil, nil), 403)

	// A video with a playback copy: making it again queues the job and
	// leaves the copy in place until a new one replaces it.
	st.DB.Exec(`UPDATE media SET kind='video',stream='copy' WHERE id=?`, it.ID)
	copyFile := filepath.Join(dir, itoa(it.ID)+".s.mp4")
	os.WriteFile(copyFile, []byte("old copy"), 0o600)
	want(t, a.do("GET", path, nil, &v), 200)
	if s, _ := rowOf(v, "stream"); s.Bytes != 8 || s.Action != "regenerate" {
		t.Fatalf("video copy = %+v", s)
	}
	os.WriteFile(filepath.Join(bin, "slow"), nil, 0o644)
	want(t, a.do("POST", path+"/stream", nil, nil), 202)
	var by int64
	st.DB.QueryRow(`SELECT json_extract(spec_json,'$.by') FROM jobs WHERE media_id=? AND kind='mstream'`, it.ID).Scan(&by)
	if by != meID(a) {
		t.Fatalf("mstream by %d", by)
	}
	if b, err := os.ReadFile(copyFile); err != nil || string(b) != "old copy" {
		t.Fatal("the old copy went before a new one was made")
	}
	want(t, a.do("POST", path+"/stream", nil, nil), 429)
}

// The admin cancels a job: a running worker attempt loses its lease (410 on
// its next request), the row shows "cancelled" on the machine that ran it,
// the audit log has it, and it can be retried.
func TestAdminCancelJob(t *testing.T) {
	ctx := t.Context()
	s, ts, w, _ := workerApp(t)
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	b := joined(t, ts, s.st, ws, "Bas")
	makeAdmin(t, s.st, a)
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy"],"slots":{"audio":2}}`)
	_, id := partUpload(t, a, partFixture())
	s.jobs.derive(storeSpec(ws, id, "peaks"))
	c, code := w.claim("peaks")
	if code != 200 || c.Kind != "peaks" {
		t.Fatalf("claim %d %+v", code, c)
	}
	var rows []store.AdminJob
	want(t, a.do("GET", "/api/admin/jobs?kind=peaks&runner="+w.id, nil, &rows), 200)
	if len(rows) != 1 || rows[0].State != "leased" || !rows[0].Cancel || rows[0].Runner != "machine:kelder" {
		t.Fatalf("running row = %+v", rows)
	}
	jobID := rows[0].ID
	want(t, b.do("POST", "/api/admin/jobs/"+itoa(jobID)+"/cancel", nil, nil), 404) // not an admin
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(jobID)+"/cancel", nil, nil), 204)
	if code, _ := w.do("POST", "/heartbeat", c.Lease, []byte(`{"progress":0.5}`), nil); code != 410 {
		t.Fatalf("heartbeat after cancel %d", code)
	}
	if code := w.complete(c.Lease, peaksFor(2048*16), map[string]any{"samples": 2048 * 16}, false); code != 410 {
		t.Fatalf("complete after cancel %d", code)
	}
	if rec, _ := s.st.Recording(ctx, ws, id); rec.PeakRate != 0 {
		t.Fatal("a cancelled attempt installed its output")
	}
	rows = nil
	want(t, a.do("GET", "/api/admin/jobs?failed=1", nil, &rows), 200)
	if len(rows) != 1 || rows[0].ID != jobID || rows[0].Reason != "cancelled" || rows[0].Runner != "machine:kelder" || rows[0].Cancel || !rows[0].Retry {
		t.Fatalf("cancelled row = %+v", rows)
	}
	// Taken: the Mislukt view and its count, by machine; members get nothing.
	rows = nil
	want(t, a.do("GET", "/api/admin/jobs?view=failed&place="+w.id, nil, &rows), 200)
	if len(rows) != 1 || rows[0].ID != jobID || rows[0].Class != "recording" {
		t.Fatalf("Mislukt on kelder = %+v", rows)
	}
	var counts map[string]int
	want(t, a.do("GET", "/api/admin/jobs/counts?place="+w.id, nil, &counts), 200)
	if counts["failed"] != 1 || counts["running"] != 0 {
		t.Fatalf("counts = %v", counts)
	}
	want(t, a.do("GET", "/api/admin/jobs?view=elsewhere", nil, nil), 400)
	want(t, b.do("GET", "/api/admin/jobs/counts", nil, nil), 404)
	var n int
	s.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action='job_cancel' AND target=?`, itoa(jobID)).Scan(&n)
	if n != 1 {
		t.Fatal("no audit entry")
	}
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(jobID)+"/cancel", nil, nil), 409) // nothing to cancel
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(jobID)+"/retry", nil, nil), 204)
	var state, reason string
	s.st.DB.QueryRow(`SELECT state,reason FROM jobs WHERE id=?`, jobID).Scan(&state, &reason)
	if state != "queued" || reason != "" {
		t.Fatalf("after retry %s %q", state, reason)
	}
	// A queued job is cancelled too; storage transfers are not.
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(jobID)+"/cancel", nil, nil), 204)
	s.st.DB.Exec(`INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,created_at,updated_at) VALUES(?,?,'storage','','{}',1,1)`, ws, id)
	var sid int64
	s.st.DB.QueryRow(`SELECT id FROM jobs WHERE kind='storage'`).Scan(&sid)
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(sid)+"/cancel", nil, nil), 409)

	// "Wat draait waar" names the machine now running a kind and the median run.
	c, _ = w.claim("peaks", "proxy")
	var place struct {
		Kinds []store.JobPlacement
	}
	want(t, a.do("GET", "/api/admin/job-placement", nil, &place), 200)
	for _, p := range place.Kinds {
		if p.Kind == c.Kind && (len(p.Running) != 1 || p.Running[0] != w.id) {
			t.Fatalf("%s running on %v", p.Kind, p.Running)
		}
	}
}

// A running job on this server stops at once when cancelled.
func TestAdminCancelLocalJob(t *testing.T) {
	bin := fakeTools(t)
	ts, st, _, jobs := setupFF(t)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	os.WriteFile(filepath.Join(bin, "slow"), nil, 0o644)
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(a, rec.ID, 0, data)
	a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec)
	var id int64
	// Only the fake ffmpeg honours slow. The preceding ffprobe can finish
	// between observing its ID and sending the cancel request.
	waitFor(t, "the running waveform job", func() bool {
		jobs.mu.Lock()
		defer jobs.mu.Unlock()
		if jobs.cur != nil && jobs.cur.Recording == rec.ID && jobs.cur.Kind == "peaks" {
			id = jobs.cur.ID
		}
		return id != 0
	})
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(id)+"/cancel", nil, nil), 204)
	waitFor(t, "the attempt to stop", func() bool {
		jobs.mu.Lock()
		defer jobs.mu.Unlock()
		return jobs.cur == nil || jobs.cur.ID != id
	})
	var state, reason string
	st.DB.QueryRow(`SELECT state,reason FROM jobs WHERE id=?`, id).Scan(&state, &reason)
	if state != "failed" || reason != "cancelled" {
		t.Fatalf("cancelled local job = %s %s", state, reason)
	}
	os.Remove(filepath.Join(bin, "slow"))
}

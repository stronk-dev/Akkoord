package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func runs(n int, ranMS int64, units float64) []store.JobSample {
	out := make([]store.JobSample, n)
	for i := range out {
		out[i] = store.JobSample{RanMS: ranMS, Units: units}
	}
	return out
}

func TestBucketETA(t *testing.T) {
	for _, c := range []struct {
		d    time.Duration
		want int64
	}{{time.Second, 60}, {61 * time.Second, 120}, {4 * time.Minute, 300}, {11 * time.Minute, 900}, {59 * time.Minute, 3600}, {61 * time.Minute, 7200}} {
		if got := bucketETA(c.d); got != c.want {
			t.Errorf("bucket(%v) = %d, want %d", c.d, got, c.want)
		}
	}
}

// Fewer than five measured runs give no number; with five the estimate
// scales with the media's length and is rounded up to a bucket.
func TestEstimateNeedsMeasuredRuns(t *testing.T) {
	few := ratesOf(map[string][]store.JobSample{"proxy": runs(4, 30_000, 60)})
	if e := estimates([]etaJob{{ID: 1, Kind: "proxy", Units: 600}}, few); len(e) != 0 {
		t.Fatalf("four samples gave %v", e)
	}
	rates := ratesOf(map[string][]store.JobSample{"proxy": runs(5, 30_000, 60)}) // 0.5 s per second of audio
	e := estimates([]etaJob{{ID: 1, Kind: "proxy", Units: 600}}, rates)
	if e[1] != 5*time.Minute || bucketETA(e[1]) != 300 {
		t.Fatalf("ten minutes of audio = %v", e[1])
	}
	// No duration known (a photo): the whole runs' 80th percentile.
	photo := ratesOf(map[string][]store.JobSample{"mprep": append(runs(2, 1000, 0), runs(3, 90_000, 0)...)})
	if e := estimates([]etaJob{{ID: 2, Kind: "mprep"}}, photo); e[2] != 90*time.Second {
		t.Fatalf("photo = %v", e[2])
	}
}

// A waiting job's estimate covers the running job and everything ahead of
// it; a running job's comes from its own progress. One ungrounded job
// ahead leaves everything behind it without a number. Held jobs neither
// wait in the lane nor get an estimate.
func TestEstimateQueue(t *testing.T) {
	rates := ratesOf(map[string][]store.JobSample{
		"peaks": runs(5, 6_000, 60),  // 0.1 s per s
		"proxy": runs(5, 30_000, 60), // 0.5 s per s
	})
	jobs := []etaJob{
		{ID: 1, Kind: "proxy", Running: true, Units: 600, Elapsed: time.Minute, Progress: 0.5},
		{ID: 2, Kind: "proxy", Held: true, Units: 600},
		{ID: 3, Kind: "peaks", Units: 600},
		{ID: 4, Kind: "proxy", Units: 120},
	}
	e := estimates(jobs, rates)
	if e[1] != time.Minute || e[3] != 2*time.Minute || e[4] != 3*time.Minute {
		t.Fatalf("estimates = %v", e)
	}
	if _, ok := e[2]; ok {
		t.Fatal("a held job got an estimate")
	}
	jobs = append(jobs[:3:3], etaJob{ID: 5, Kind: "align", Units: 600}, etaJob{ID: 6, Kind: "proxy", Units: 60})
	e = estimates(jobs, rates)
	if _, ok := e[5]; ok {
		t.Fatal("an unmeasured kind got an estimate")
	}
	if _, ok := e[6]; ok {
		t.Fatal("a job behind an unmeasured one got an estimate")
	}
}

type procJob struct {
	ID     int64
	Kind   string
	State  string
	Reason string
	ETA    int64 `json:"eta_s"`
	Held   bool
}

func recJobs(t *testing.T, c *client, id int64) ([]procJob, string) {
	t.Helper()
	_, body, _ := c.raw("GET", "/api/recordings/"+itoa(id), nil, nil)
	var v struct{ Jobs []procJob }
	json.Unmarshal(body, &v)
	return v.Jobs, string(body)
}

func jobOf(js []procJob, kind string) procJob {
	for _, j := range js {
		if j.Kind == kind {
			return j
		}
	}
	return procJob{}
}

// Members retry a failed step of their own recording: the uploader and
// helpers only, the current revision only, once per ten minutes. Others
// who cannot see the recording get 404, bandmates who only listen 403.
func TestMemberRetryRecordingJob(t *testing.T) {
	fakeTools(t)
	ts, st, _, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cor")
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	a.do("POST", path+"/complete", nil, &rec)
	jobs.waitIdle()
	fail := func(kind string) {
		t.Helper()
		if _, err := st.DB.Exec(`UPDATE jobs SET state='failed',failures=3,error='unreadable input',reason='decode' WHERE recording_id=? AND kind=?`, rec.ID, kind); err != nil {
			t.Fatal(err)
		}
	}
	retry := func(cl *client, kind string) int {
		t.Helper()
		return cl.do("POST", path+"/jobs/"+kind+"/retry", nil, nil)
	}

	fail("proxy")
	js, body := recJobs(t, a, rec.ID)
	if j := jobOf(js, "proxy"); j.State != "failed" || j.Reason != "decode" {
		t.Fatalf("failed proxy = %+v in %s", j, body)
	}
	want(t, retry(c, "proxy"), 404) // Anna's own round: Cor does not see it
	want(t, retry(a, "nonsense"), 409)
	want(t, retry(a, "proxy"), 202)
	jobs.waitIdle()
	if js, _ := recJobs(t, a, rec.ID); jobOf(js, "proxy").State != "done" {
		t.Fatalf("after retry = %+v", js)
	}
	fail("proxy")
	want(t, retry(a, "proxy"), 429) // once per ten minutes

	// Shared with the band: Cor sees the failure but cannot retry it. Bas,
	// a helper, can.
	want(t, a.do("PUT", path+"/helpers", map[string]any{"members": []int64{meID(b)}}, nil), 200)
	want(t, a.do("POST", path+"/share", map[string]bool{"band": true}, nil), 200)
	fail("peaks")
	if js, _ := recJobs(t, c, rec.ID); jobOf(js, "peaks").Reason != "decode" {
		t.Fatalf("a bandmate sees = %+v", js)
	}
	work := func(cl *client) string {
		var page struct {
			Rows []struct {
				ID   int64
				Work string
			}
		}
		cl.do("GET", "/api/recordings/library?kind=alles&group=flat", nil, &page)
		for _, r := range page.Rows {
			if r.ID == rec.ID {
				return r.Work
			}
		}
		return "absent"
	}
	if got := work(b); got != "failed" {
		t.Fatalf("library badge for a helper = %q", got)
	}
	if got := work(c); got != "" {
		t.Fatalf("library badge for a bandmate = %q", got)
	}
	want(t, retry(c, "peaks"), 403)
	want(t, retry(b, "peaks"), 202)
	jobs.waitIdle()

	// A render made for an older revision is not retried onto the new one.
	var cur recDoc
	a.do("GET", path, nil, &cur)
	if _, err := st.DB.Exec(`INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,state,failures,reason,created_at,updated_at)
 VALUES(?,?,'short','',?, 'failed',3,'timeout',1,1)`, ws, rec.ID, `{"rev":`+itoa(cur.Rev+5)+`}`); err != nil {
		t.Fatal(err)
	}
	want(t, retry(a, "short"), 409)

	// Placed only on the processing worker while none is connected: the
	// step waits, held, without a number.
	if _, err := st.DB.Exec(`UPDATE placement SET mode='worker' WHERE subject='job:proxy'`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE jobs SET state='failed' WHERE recording_id=? AND kind='proxy'`, rec.ID); err != nil {
		t.Fatal(err)
	}
	jobs.s.retries.forget(jobOf(js, "proxy").ID)
	var answer procJob
	want(t, a.do("POST", path+"/jobs/proxy/retry", nil, &answer), 202)
	if answer.State != "queued" || !answer.Held {
		t.Fatalf("retry answer = %+v", answer)
	}
	js, body = recJobs(t, a, rec.ID)
	if j := jobOf(js, "proxy"); j.State != "queued" || !j.Held || j.ETA != 0 {
		t.Fatalf("held proxy = %+v", j)
	}
	// Members learn nothing about other jobs or where they run.
	for _, leak := range []string{"runner", "worker", "local", "queued_ahead", "lane"} {
		if strings.Contains(body, `"`+leak) {
			t.Fatalf("recording view names %q: %s", leak, body)
		}
	}
}

// The uploader sees a failed video copy in the album and can retry it;
// once shared, bandmates neither see the failure nor may retry.
func TestMemberRetryMedia(t *testing.T) {
	bin := fakeTools(t)
	ts, st, _ := setupMedia(t, 64<<20, 0, bin+"/ffmpeg", bin+"/ffprobe")
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	night := "n2026-12-12__0"
	it := upload(t, a, night, "foto", photoJPEG(t, 64, 48, 1), nil)
	if _, err := st.DB.Exec(`INSERT INTO jobs(workspace_id,media_id,kind,chapter,spec_json,state,failures,error,reason,created_at,updated_at)
 VALUES(?,?,'mstream','','{}','failed',3,'unreadable input','decode',1,1)`, ws, it.ID); err != nil {
		t.Fatal(err)
	}
	st.DB.Exec(`UPDATE media SET error='stream' WHERE id=?`, it.ID)
	retry := func(cl *client) int { return cl.do("POST", "/api/media/"+itoa(it.ID)+"/retry", nil, nil) }

	_, body := list(a, night)
	if !strings.Contains(body, `"work":{`) || !strings.Contains(body, `"reason":"decode"`) || strings.Contains(body, "unreadable") {
		t.Fatalf("the uploader's tray = %s", body)
	}
	want(t, retry(b), 404) // not shared: Bas does not see it
	want(t, a.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil), 200)
	if _, body := list(b, night); strings.Contains(body, `"work"`) {
		t.Fatalf("a bandmate sees the failure: %s", body)
	}
	want(t, retry(b), 403)
	want(t, retry(a), 202)
	var got struct{ Error string }
	a.do("GET", "/api/media/"+itoa(it.ID), nil, &got)
	if got.Error != "" {
		t.Fatalf("failure mark after retry = %q", got.Error)
	}
	want(t, retry(a), 409) // nothing failed any more
	st.DB.Exec(`UPDATE jobs SET state='failed' WHERE media_id=?`, it.ID)
	want(t, retry(a), 429) // once per ten minutes
}

// Live progress of a photo or video reaches those who see the item; a
// failure only its uploader.
func TestMediaJobEventAudience(t *testing.T) {
	fakeTools(t)
	ts, st, _, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	it := upload(t, a, "n2026-12-12__0", "foto", photoJPEG(t, 64, 48, 1), nil)
	jobs.waitIdle()
	ach, aclose := stream(t, a, "pageA")
	defer aclose()
	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	next(t, ach, "presence")
	next(t, bch, "presence")
	s := jobs.s
	s.publishMediaJob(ws, it.ID, jobView{ID: 1, Media: it.ID, Kind: "mstream", State: "running", Progress: 0.3})
	if !mediaEvent(t, ach) {
		t.Fatal("the uploader got no progress")
	}
	noMediaEvent(t, bch, "progress of an unshared item")
	want(t, a.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil), 200)
	mediaEvent(t, ach)
	mediaEvent(t, bch)
	s.publishMediaJob(ws, it.ID, jobView{ID: 1, Media: it.ID, Kind: "mstream", State: "running", Progress: 0.3})
	if !mediaEvent(t, bch) {
		t.Fatal("a bandmate got no progress of a shared item")
	}
	mediaEvent(t, ach)
	s.publishMediaJob(ws, it.ID, jobView{ID: 1, Media: it.ID, Kind: "mstream", State: "failed", Reason: "decode", Error: "secret"})
	if !mediaEvent(t, ach) {
		t.Fatal("the uploader got no failure")
	}
	noMediaEvent(t, bch, "a failure")
}

func TestMemberTimingSteps(t *testing.T) {
	fakeTools(t)
	ts, st, _, jobs := setupFF(t)
	ws, _ := st.CreateWorkspace(t.Context(), "De Vinken")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	id := uploadRec(t, a, "Repetitie", false)
	jobs.waitIdle()
	// A real planning pass retires synthetic jobs without a linked song.
	if _, err := st.DB.Exec("DELETE FROM alignment_pending WHERE recording_id=?", id); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec("UPDATE jobs SET updated_at=1 WHERE recording_id=? AND kind IN ('peaks','proxy')", id); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,state,failures,reason,error,created_at,updated_at)
 VALUES(?1,?2,'align','hidden-chapter','{"clock":"hidden-clock"}','failed',3,'timeout','hidden-diagnostic',1,1),
 (?1,?2,'align-vocal','hidden-chapter','{}','done',0,'','',1,1)`, ws, id); err != nil {
		t.Fatal(err)
	}
	js, body := recJobs(t, a, id)
	if strings.Contains(body, "hidden-") || jobOf(js, "align").Reason != "timeout" || jobOf(js, "align-vocal").State != "done" || jobOf(js, "peaks").State != "done" || jobOf(js, "proxy").State != "done" {
		t.Fatalf("reopened steps = %s", body)
	}
	path := "/api/recordings/" + itoa(id)
	want(t, b.do("GET", path, nil, nil), 404)
	want(t, a.do("POST", path+"/jobs/align/retry", nil, nil), 409)
	ach, closeA := stream(t, a, "pageA")
	defer closeA()
	bch, closeB := stream(t, b, "pageB")
	defer closeB()
	next(t, ach, "presence")
	next(t, bch, "presence")
	jobs.s.publishJob(&job{ws: ws, jobView: jobView{ID: jobOf(js, "align").ID, Recording: id, Kind: "align", Chapter: "hidden-chapter", Error: "hidden-diagnostic", State: "failed", Reason: "timeout"}}, true)
	ev, ok := next(t, ach, "job")
	if !ok || strings.Contains(string(ev.Data), "hidden-") || !strings.Contains(string(ev.Data), "timeout") || liveFor(store.TierAanhang, ev) {
		t.Fatalf("unexpected timing event %+v %s", ev, ev.Data)
	}
	noEvent(t, bch, "timing on a private round")
	want(t, a.do("PUT", path+"/helpers", map[string]any{"members": []int64{meID(b)}}, nil), 200)
	js, body = recJobs(t, b, id)
	if strings.Contains(body, "hidden-") || jobOf(js, "align").State != "failed" {
		t.Fatalf("helper steps = %s", body)
	}
}

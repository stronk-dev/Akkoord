package server

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (f *takeFixture) preview(t *testing.T) store.SessionPlan {
	t.Helper()
	var plan store.SessionPlan
	want(t, f.a.do("GET", f.path+"/process", nil, &plan), 200)
	return plan
}

// Sharing or editing a source can enqueue alignment after waitIdle.
func (f *takeFixture) settledPlan(t *testing.T) store.SessionPlan {
	t.Helper()
	for end := time.Now().Add(4 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		p := f.preview(t)
		if p.Blocked != "busy" || time.Now().After(end) {
			return p
		}
	}
}
func (f *takeFixture) process(t *testing.T) {
	t.Helper()
	p := f.settledPlan(t)
	if p.Blocked != "" || p.Token == "" {
		t.Fatalf("session not ready: %+v", p)
	}
	want(t, f.a.do("POST", f.path+"/process", map[string]any{"confirm": true, "token": p.Token}, nil), 204)
}

func TestProcessSession(t *testing.T) {
	f := newTakeFixture(t)
	path := f.path + "/process"
	if p := f.settledPlan(t); p.Blocked != "unpublished" || p.Token != "" {
		t.Fatalf("before publishing: %+v", p)
	}
	f.publish(t)
	p := f.settledPlan(t)
	if len(p.Takes) != 1 || p.Token == "" || p.Bytes != 1000 || p.Chapters != 3 || p.Unpublished != 2 {
		t.Fatalf("preview: %+v", p)
	}
	a, b, c := f.a, f.b, f.c
	want(t, b.do("GET", path, nil, nil), 404)
	want(t, c.do("GET", path, nil, nil), 403)
	q := map[string]any{"confirm": true, "token": p.Token}
	want(t, c.do("POST", path, q, nil), 403)
	want(t, a.do("POST", path, map[string]any{"token": p.Token}, nil), 400)
	want(t, a.do("DELETE", f.path, nil, nil), 409)
	f.edit["name"] = "Nieuwe naam"
	f.save(t)
	f.jobs.waitIdle()
	want(t, a.do("POST", path, q, nil), 409)
	want(t, a.do("GET", f.path+"/audio", nil, nil), 200)
	f.process(t)
	want(t, a.do("GET", f.path+"/audio", nil, nil), 404)
	want(t, a.do("POST", f.path+"/publish", map[string]int64{"rev": f.src.Rev}, nil), 404)
	want(t, b.do("GET", "/api/recordings/"+itoa(p.Takes[0].ID)+"/audio", nil, nil), 200)
}

func TestProcessSessionMissingTake(t *testing.T) {
	f := newTakeFixture(t)
	f.publish(t)
	p := f.settledPlan(t)
	if len(p.Takes) != 1 {
		t.Fatalf("preview: %+v", p)
	}
	var ext, token string
	id := p.Takes[0].ID
	if err := f.st.DB.QueryRow("SELECT ext,local_token FROM recordings WHERE id=?", id).Scan(&ext, &token); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(filepath.Join(f.dir, localKey(id, ext, token)), 1); err != nil {
		t.Fatal(err)
	}
	want(t, f.a.do("POST", f.path+"/process", map[string]any{"confirm": true, "token": p.Token}, nil), 409)
	want(t, f.a.do("GET", f.path+"/audio", nil, nil), 200)
}

func TestProcessSessionSharedSourceAndConsumers(t *testing.T) {
	f := newTakeFixture(t)
	f.publish(t)
	a, b := f.a, f.b
	want(t, a.do("POST", f.path+"/share", map[string]any{"band": true, "rev": f.src.Rev}, nil), 200)
	f.jobs.waitIdle()
	path := f.path + "/process"
	p := f.settledPlan(t)
	if p.Token == "" || !p.Shared {
		t.Fatalf("shared plan: %+v", p)
	}
	q := map[string]any{"confirm": true, "token": p.Token}
	want(t, b.do("GET", path, nil, nil), 403)
	want(t, b.do("POST", path, q, nil), 403)
	want(t, b.do("DELETE", f.path, nil, nil), 409)
	fav := map[string]any{"song": f.song, "recording": f.src.ID, "chapter": f.src.Chapters[0].ID}
	want(t, b.do("PUT", "/api/recordings/takes", fav, nil), 200)
	if p := f.settledPlan(t); p.Blocked != "in_use" || p.Token != "" {
		t.Fatalf("source favourite ignored: %+v", p)
	}
	want(t, a.do("POST", path, q, nil), 409)
	takeID := p.Takes[0].ID
	take := "/api/recordings/" + itoa(takeID)
	var doc recDoc
	want(t, b.do("GET", take, nil, &doc), 200)
	fav["recording"], fav["chapter"] = takeID, doc.Chapters[0].ID
	want(t, b.do("PUT", "/api/recordings/takes", fav, nil), 200)
	want(t, b.do("PUT", "/api/recordings/refs", fav, nil), 200)
	want(t, a.do("POST", path, q, nil), 409)
	p = f.settledPlan(t)
	if p.Token == "" || !p.Takes[0].Faved || !p.Takes[0].Reference {
		t.Fatalf("take marks missing: %+v", p)
	}
	f.process(t)
	var own, other recView
	want(t, a.do("GET", take, nil, &own), 200)
	want(t, b.do("GET", take, nil, &other), 200)
	if !own.Processed || own.SourceRef != nil || other.Processed || !other.Faved || !other.Reference {
		t.Fatalf("incorrect processed state or marks: %v %v %v %v", own.Processed, other.Processed, other.Faved, other.Reference)
	}
	var batch, band store.Batch
	want(t, a.do("GET", "/api/sessies/"+itoa(p.Batch), nil, &batch), 200)
	want(t, b.do("GET", "/api/sessies/"+itoa(p.Batch), nil, &band), 200)
	if !batch.Processed || band.Processed || len(batch.Takes) != 1 || batch.Takes[0] != takeID {
		t.Fatalf("batch state %+v %+v", batch, band)
	}
}

func TestProcessSessionActiveWork(t *testing.T) {
	f := newTakeFixture(t)
	f.publish(t)
	p := f.settledPlan(t)
	if p.Token == "" {
		t.Fatalf("preview: %+v", p)
	}
	// Hold an explicit request for parts pending. A server with no worker
	// cannot complete that request or silently discard it on confirmation.
	if _, err := f.st.DB.Exec("INSERT OR REPLACE INTO part_requests(recording_id,audio_rev) SELECT id,audio_rev FROM recordings WHERE id=?", f.src.ID); err != nil {
		t.Fatal(err)
	}
	if got := f.preview(t); got.Blocked != "busy" || got.Token != "" {
		t.Fatalf("ignored queued request: %+v", got)
	}
	want(t, f.a.do("POST", f.path+"/process", map[string]any{"confirm": true, "token": p.Token}, nil), 409)
	want(t, f.a.do("GET", f.path+"/audio", nil, nil), 200)
}

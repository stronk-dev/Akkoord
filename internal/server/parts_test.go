package server

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

func partsSetup(t *testing.T, remote bool) (*httptest.Server, *server, *client, int64) {
	t.Helper()
	ctx := t.Context()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "parts.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn, WithRecordings(t.TempDir(), 1<<20), WithFakeParts(true), func(s *server) {
		s.fakeDelay = 10 * time.Millisecond
		if remote {
			s.remote = recstore.Local(t.TempDir())
			s.target = "private-fixture"
		}
	}).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	s := h.jobs.s
	ws, err := s.st.CreateWorkspace(ctx, "One")
	if err != nil {
		t.Fatal(err)
	}
	return ts, s, joined(t, ts, s.st, ws, "Anna"), ws
}

func partFixture() []byte {
	b := make([]byte, 44+8192)
	le := binary.LittleEndian
	copy(b, "RIFF")
	le.PutUint32(b[4:], uint32(len(b)-8))
	copy(b[8:], "WAVEfmt ")
	le.PutUint32(b[16:], 16)
	le.PutUint16(b[20:], 1)
	le.PutUint16(b[22:], 2)
	le.PutUint32(b[24:], 16000)
	le.PutUint32(b[28:], 64000)
	le.PutUint16(b[32:], 4)
	le.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	le.PutUint32(b[40:], uint32(len(b)-44))
	for k := 44; k < len(b); k += 4 {
		le.PutUint16(b[k:], uint16(k))
	}
	return b
}

func partUpload(t *testing.T, a *client, data []byte) (string, int64) {
	t.Helper()
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Private rehearsal", "day": "2026-12-11", "size": len(data)}, &rec), 201)
	path := "/api/recordings/" + itoa(rec.ID)
	want(t, a.do("GET", path+"/parts", nil, nil), 404)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", path+"/complete", nil, &rec), 200)
	return path, rec.ID
}

func awaitPart(t *testing.T, s *server, ws, id int64, policy string) store.PartSet {
	t.Helper()
	var last store.PartSet
	for until := time.Now().Add(3 * time.Second); time.Now().Before(until); {
		var err error
		last, err = s.st.Parts(t.Context(), ws, id, 0)
		if err != nil {
			t.Fatal(err)
		}
		if last.State == "done" && last.Policy == policy {
			return last
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("no installed parts for policy %s: %+v", policy, last)
	return last
}

func TestPartsVisibilityAndPlayback(t *testing.T) {
	ctx := t.Context()
	ts, s, a, ws := partsSetup(t, false)
	b := joined(t, ts, s.st, ws, "Bas")
	other, _ := s.st.CreateWorkspace(ctx, "Other")
	c := joined(t, ts, s.st, other, "Else")
	anon := newClient(t, ts.URL)
	ach, closeA := stream(t, a, "pageA")
	defer closeA()
	bch, closeB := stream(t, b, "pageB")
	defer closeB()
	next(t, ach, "presence")
	next(t, bch, "presence")
	data := partFixture()
	path, id := partUpload(t, a, data)
	p := awaitPart(t, s, ws, id, "local")
	if p.Gen != 1 || p.Model != fakeModel || p.Runner != "fake-parts" || p.MadeAt == 0 || p.Bytes != int64(8*len(data)) {
		t.Fatalf("bad metadata: %+v", p)
	}
	if s.st.BandPartBytes(ctx, ws) != p.Bytes || s.st.BandStorage(ctx, ws) != int64(len(data))+p.Bytes {
		t.Fatal("parts missing from storage report")
	}
	if js, err := s.st.RecordingJobs(ctx, id, 0); err != nil || len(js) != 0 {
		t.Fatal("parts leaked through generic jobs", js, err)
	}
	if !changedEvent(t, ach, path+"/parts") {
		t.Fatal("no private event")
	}
	noEvent(t, bch, "private parts")
	for _, tier := range []string{store.TierAanhang, store.TierOudLid} {
		if liveFor(tier, liveEvent{Type: "job", Topic: "recordings", Path: path + "/parts"}) {
			t.Fatal("tier saw parts event", tier)
		}
	}
	denied := func(x *client, status int) {
		t.Helper()
		for _, tail := range []string{"/parts", "/audio?v=part:bass", "/audio?v=part:no-vocals&download=1"} {
			want(t, x.do("GET", path+tail, nil, nil), status)
		}
		want(t, x.do("POST", path+"/parts", nil, nil), status)
	}
	denied(b, 404)
	denied(c, 404)
	denied(anon, 401)
	want(t, a.do("PUT", path+"/helpers", map[string]any{"members": []int64{meID(b)}}, nil), 200)
	code, raw, _ := b.raw("GET", path+"/parts", nil, nil)
	var status partStatus
	if code != 200 || json.Unmarshal(raw, &status) != nil || status.State != "ready" || status.Bytes != p.Bytes || bytes.Contains(raw, []byte(p.Key)) {
		t.Fatal("helper status", code, string(raw))
	}
	for _, name := range partNames[:4] {
		get := func(key string) []byte {
			code, out, h := b.raw("GET", path+"/audio?v=part:"+key+"&download=1", nil, nil)
			if code != 200 || h.Get("Content-Type") != "audio/wav" || !strings.Contains(h.Get("Content-Disposition"), "attachment") || !bytes.Equal(out[:44], data[:44]) || len(out) != len(data) {
				t.Fatalf("bad %s response: %d %v", key, code, h)
			}
			return out
		}
		stem, without := get(name), get("no-"+name)
		le := binary.LittleEndian
		for k := 44; k < len(data); k += 2 {
			if le.Uint16(stem[k:])+le.Uint16(without[k:]) != le.Uint16(data[k:]) {
				t.Fatalf("unaligned %s at %d", name, k)
			}
		}
		code, end, h := b.raw("GET", path+"/audio?v=part:"+name, nil, map[string]string{"Range": "bytes=-8"})
		if code != 206 || !bytes.Equal(end, stem[len(data)-8:]) || !strings.Contains(h.Get("Cache-Control"), "no-store") {
			t.Fatalf("bad range %d %v", code, h)
		}
	}
	want(t, b.do("GET", path+"/audio?v=part:invalid", nil, nil), 404)
	want(t, a.do("PUT", path+"/helpers", map[string]any{"members": []int64{}}, nil), 200)
	denied(b, 404)
	share(t, a, id)
	want(t, b.do("GET", path+"/parts", nil, nil), 200)
	want(t, b.do("POST", path+"/parts", nil, nil), 403)
	denied(c, 404)
	want(t, a.do("POST", path+"/share", map[string]any{"band": false}, nil), 200)
	denied(b, 404)
	want(t, a.do("DELETE", path, nil, nil), 204)
	if _, err := s.localStore().Stat(ctx, p.Key); !os.IsNotExist(err) || s.st.BandPartBytes(ctx, ws) != 0 {
		t.Fatal("parts left behind", err)
	}
}

func TestPartsNoWorker(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "One")
	a := joined(t, ts, st, ws, "Anna")
	path, id := partUpload(t, a, partFixture())
	p, err := st.Parts(t.Context(), ws, id, 0)
	if err != nil || p.JobID == 0 || p.State != "queued" || p.Key != "" {
		t.Fatalf("missing waiting job: %+v %v", p, err)
	}
	var status partStatus
	want(t, a.do("GET", path+"/parts", nil, &status), 200)
	if status.Available || status.State != "queued" {
		t.Fatal(status)
	}
	want(t, a.do("GET", path+"/audio", nil, nil), 200)
	want(t, a.do("GET", path+"/audio?v=part:vocals", nil, nil), 404)
	want(t, a.do("POST", path+"/parts", nil, nil), 409)
}

func TestPartsPlacement(t *testing.T) {
	ctx := t.Context()
	_, s, a, ws := partsSetup(t, true)
	path, id := partUpload(t, a, partFixture())
	p := awaitPart(t, s, ws, id, "local")
	for _, policy := range []string{"local+s3", "s3", "s3+local", "local"} {
		if err := s.st.SetPlacement(ctx, store.Actor{}, ws, policy); err != nil {
			t.Fatal(err)
		}
		s.jobs.place(id)
		n := awaitPart(t, s, ws, id, policy)
		if n.Key == p.Key || n.Digest != p.Digest || n.Gen != p.Gen || n.MadeAt != p.MadeAt {
			t.Fatalf("placement changed generation %+v", n)
		}
		for name, target := range map[string]recstore.Storage{"local": s.localStore(), "s3": s.remote} {
			_, err := target.Stat(ctx, n.Key)
			if (err == nil) != strings.Contains(policy, name) {
				t.Fatalf("%s copy for %s: %v", name, policy, err)
			}
		}
		want(t, a.do("GET", path+"/audio?v=part:no-drums", nil, nil), 200)
		p = n
	}
}

func TestPartsFailureAndRetry(t *testing.T) {
	ts, s, a, ws := partsSetup(t, false)
	b := joined(t, ts, s.st, ws, "Bas")
	path, id := partUpload(t, a, fakeMP3(1000))
	share(t, a, id)
	read := func(c *client) partStatus {
		var v partStatus
		want(t, c.do("GET", path+"/parts", nil, &v), 200)
		return v
	}
	awaitFailure := func() {
		t.Helper()
		for until := time.Now().Add(time.Second); time.Now().Before(until); {
			if v := read(a); v.State == "failed" && v.Retry {
				return
			}
			time.Sleep(time.Millisecond * 10)
		}
		t.Fatal("no retry offered")
	}
	awaitFailure()
	if v := read(b); v.Available || v.Retry || v.State == "failed" {
		t.Fatalf("failure shown outside editors: %+v", v)
	}
	want(t, b.do("POST", path+"/parts", nil, nil), 403)
	want(t, a.do("POST", path+"/parts", nil, nil), 204)
	awaitFailure()
	makeAdmin(t, s.st, a)
	var jobs []store.AdminJob
	want(t, a.do("GET", "/api/admin/jobs", nil, &jobs), 200)
	if len(jobs) != 1 || !jobs[0].Retry || jobs[0].Kind != "parts" || jobs[0].Attempt != 2 {
		t.Fatalf("admin retry unavailable: %+v", jobs)
	}
	want(t, a.do("POST", "/api/admin/jobs/"+itoa(jobs[0].ID)+"/retry", nil, nil), 204)
	awaitFailure()
}

func TestPartsTiers(t *testing.T) {
	ts, s, a, ws := partsSetup(t, false)
	x := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, x, "aanhang", "Sam"); got != store.TierAanhang {
		t.Fatal(got)
	}
	path, id := partUpload(t, a, partFixture())
	awaitPart(t, s, ws, id, "local")
	share(t, a, id)
	// Make this visible as a published take, incl. its regular original.
	_, err := s.st.DB.Exec("UPDATE recordings SET state='published',source_rev=1,for_aanhang=1 WHERE id=?", id)
	if err != nil {
		t.Fatal(err)
	}
	want(t, x.do("GET", path+"/audio", nil, nil), 200)
	want(t, x.do("GET", path+"/audio?v=part:drums", nil, nil), 403)
	want(t, x.do("GET", path+"/parts", nil, nil), 403)
	want(t, x.do("POST", path+"/parts", nil, nil), 403)
}

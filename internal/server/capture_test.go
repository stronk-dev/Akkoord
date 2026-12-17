package server

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"
)

type captureDoc struct {
	recDoc
	Channels     int
	Continuation int64 `json:"continuation_of"`
	Visibility   string
}

func TestCaptureRegistration(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	const token = "test-capture-one-2026"
	const token2 = "test-capture-two-2026"
	const route = "/api/recordings"
	input := map[string]any{"client_id": token, "size": 4096, "name": "Avond", "day": "2026-12-17", "channels": 2}
	// Two in-flight copies of the request must return the same reservation.
	type response struct {
		code int
		doc  captureDoc
	}
	replies := make(chan response, 2)
	for range 2 {
		go func() {
			var d captureDoc
			code := a.do("POST", route, input, &d)
			replies <- response{code, d}
		}()
	}
	first, second := <-replies, <-replies
	if first.code == 200 {
		first, second = second, first
	}
	if first.code != 201 || second.code != 200 || first.doc.ID == 0 || first.doc.ID != second.doc.ID || first.doc.Channels != 2 || first.doc.Visibility != "private" {
		t.Fatalf("duplicate registration: %+v %+v", first, second)
	}
	id := first.doc.ID
	path := route + "/" + itoa(id)
	input["name"] = "Anders"
	want(t, a.do("POST", route, input, nil), 409)
	input["name"] = "Avond"
	var other captureDoc
	want(t, b.do("POST", route, input, &other), 201)
	if other.ID == id {
		t.Fatal("registration shared between members")
	}
	// Never let an old draft write to another upload owned by the same member.
	wrong := map[string]string{"X-Akkoord-Capture": token2}
	right := map[string]string{"X-Akkoord-Capture": token}
	code, body, _ := a.raw("GET", path, nil, right)
	want(t, code, 200)
	if bytes.Contains(body, []byte(token)) || bytes.Contains(body, []byte("client_id")) {
		t.Fatal("token in response")
	}
	code, _, _ = a.raw("GET", path, nil, wrong)
	want(t, code, 409)
	data := fakeMP3(1024)
	code, _, _ = a.raw("PUT", path+"/chunk?offset=0", data, wrong)
	want(t, code, 409)
	code, _, _ = a.raw("PUT", path+"/chunk?offset=0", data, right)
	want(t, code, 200)
	want(t, a.do("POST", path+"/complete", map[string]any{"size": 1024, "duration": -4}, nil), 400)
	fin := []byte(`{"size":1024,"duration":1.234}`)
	code, _, _ = a.raw("POST", path+"/complete", fin, wrong)
	want(t, code, 409)
	code, body, _ = a.raw("POST", path+"/complete", fin, right)
	want(t, code, 200)
	var done captureDoc
	if err := json.Unmarshal(body, &done); err != nil || done.Duration != 1.234 || done.State != "draft" || done.Channels != 2 {
		t.Fatalf("completion: %s", body)
	}
	var replay captureDoc
	want(t, a.do("POST", route, input, &replay), 200)
	if replay.ID != id || replay.Size != 1024 || replay.Duration != 1.234 {
		t.Fatalf("completed replay: %+v", replay)
	}
	want(t, a.do("DELETE", path, nil, nil), 204)
	want(t, a.do("POST", route, input, nil), 409)
	input["client_id"] = token2
	want(t, a.do("POST", route, input, nil), 201)
	want(t, a.do("POST", route, map[string]any{"day": "2026-12-17", "size": 1, "channels": 65}, nil), 400)
	input["client_id"] = "short"
	want(t, a.do("POST", route, input, nil), 400)
}

func TestCaptureContinuation(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	other, _ := st.CreateWorkspace(context.Background(), "Other")
	a, b, x := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, other, "Dirk")
	const route = "/api/recordings"
	const token = "capture-before-phone-call"
	child := map[string]any{"day": "2026-12-18", "channels": 1, "size": 1024, "client_id": "capture-after-phone-call", "continuation_client_id": token}
	want(t, a.do("POST", route, child, nil), 425)
	var event struct{ ID int64 }
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-17", "part": "avond", "kind": "repetitie"}, &event), 201)
	var first, next captureDoc
	want(t, a.do("POST", route, map[string]any{"day": "2026-12-17", "part": "avond", "event": event.ID, "size": 1024, "client_id": token}, &first), 201)
	want(t, b.do("POST", route, child, nil), 425)
	want(t, a.do("POST", route, child, &next), 201)
	if next.Continuation != first.ID || next.ID == first.ID || next.Day != first.Day || next.Part != "avond" || next.Event != event.ID || next.Visibility != "private" {
		t.Fatalf("continuation: %+v", next)
	}
	manual := map[string]any{"size": 1024, "day": "2026-12-17", "continuation_of": first.ID}
	want(t, b.do("POST", route, manual, nil), 409)
	want(t, x.do("POST", route, manual, nil), 409)
	want(t, a.do("POST", route, manual, nil), 201)
	path := route + "/" + itoa(next.ID)
	code, _ := chunk(a, next.ID, 0, fakeMP3(1024))
	want(t, code, 200)
	want(t, a.do("POST", path+"/complete", nil, nil), 200)
	share(t, a, next.ID)
	var peer captureDoc
	want(t, b.do("GET", path, nil, &peer), 200)
	if peer.Continuation != 0 || peer.Channels != 0 {
		t.Fatal("private capture metadata disclosed")
	}
	var owner captureDoc
	want(t, a.do("GET", path, nil, &owner), 200)
	if owner.Continuation != first.ID || owner.Channels != 1 {
		t.Fatal("uploader lost capture metadata")
	}
	want(t, a.do("DELETE", route+"/"+itoa(first.ID), nil, nil), 204)
	var detached captureDoc
	want(t, a.do("GET", path, nil, &detached), 200)
	if detached.Continuation != 0 || detached.ID != next.ID {
		t.Fatalf("deleted predecessor: %+v", detached)
	}
	want(t, a.do("POST", route, child, nil), 200)
	child["client_id"] = "late-retry-after-discard"
	want(t, a.do("POST", route, child, nil), 409)
	// A home continuation must be the same song. It is never a session.
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Donder\n"}, &song), 201)
	var home captureDoc
	want(t, a.do("POST", route, map[string]any{"day": "2026-12-17", "size": 1024, "kind": "home", "song": song.ID}, &home), 201)
	manual["continuation_of"] = home.ID
	want(t, a.do("POST", route, manual, nil), 409)
	manual["kind"] = "home"
	want(t, a.do("POST", route, manual, nil), 409)
	manual["song"] = song.ID
	want(t, a.do("POST", route, manual, nil), 201)
}

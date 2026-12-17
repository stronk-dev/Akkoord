package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestPartsPolicyAdminAndPrivateRequest(t *testing.T) {
	ts, s, a, ws := partsSetup(t, false)
	b := joined(t, ts, s.st, ws, "Bas")
	makeAdmin(t, s.st, a)
	const admin = "/api/admin/parts-policy"
	q := map[string]any{"band": 0, "policy": "takes"}
	for _, method := range []string{"GET", "POST", "PUT"} {
		want(t, b.do(method, admin, q, nil), 404)
	}
	var report store.PartsPolicyReport
	var preview store.PartsPreview
	want(t, a.do("GET", admin, nil, &report), 200)
	if report.Default != "all" || len(report.Bands) != 1 || report.Bands[0].ID != ws {
		t.Fatal(report)
	}
	want(t, a.do("POST", admin, map[string]any{"policy": "takes"}, nil), 400)
	want(t, a.do("POST", admin, map[string]any{"policy": "", "band": 0}, nil), 400)
	want(t, a.do("PUT", admin, map[string]any{"policy": "all", "band": 99, "rev": report.Rev}, nil), 404)
	want(t, a.do("POST", admin, q, &preview), 200)
	if preview.Rev != report.Rev || preview.Defer != 0 {
		t.Fatal(preview)
	}
	want(t, a.do("PUT", admin, q, nil), 409)
	events, closeStream := stream(t, b, "policy")
	defer closeStream()
	q["rev"] = preview.Rev
	want(t, a.do("PUT", admin, q, &report), 200)
	const pathChanged = "/api/recordings/parts-policy"
	if !changedEvent(t, events, pathChanged) || liveFor(store.TierAanhang, liveEvent{Type: "changed", Topic: "recordings", Path: pathChanged}) {
		t.Fatal("wrong policy update audience")
	}
	if report.Default != "takes" || report.Rev != preview.Rev+1 {
		t.Fatal(report)
	}
	want(t, a.do("PUT", admin, q, nil), 409)

	path, id := partUpload(t, a, partFixture())
	path += "/parts"
	var status partStatus
	want(t, b.do("GET", path, nil, nil), 404)
	want(t, b.do("POST", path, nil, nil), 404)
	want(t, a.do("GET", path, nil, &status), 200)
	if status.State != "deferred" || !status.Request || status.Retry {
		t.Fatal(status)
	}
	want(t, a.do("GET", admin, nil, &report), 200)
	if report.Bands[0].Deferred != 1 {
		t.Fatal(report)
	}
	want(t, a.do("POST", path, nil, nil), 204)
	want(t, a.do("POST", path, nil, nil), 409)
	want(t, b.do("GET", path, nil, nil), 404)
	installed := awaitPart(t, s, ws, id, "local")
	if installed.Bytes < 1 {
		t.Fatal(installed)
	}
	path, id = partUpload(t, a, partFixture())
	share(t, a, id)
	want(t, b.do("GET", path+"/parts", nil, &status), 200)
	if status.State != "deferred" || status.Request || status.Retry {
		t.Fatal(status)
	}
	want(t, b.do("POST", path+"/parts", nil, nil), 403)

	q = map[string]any{"band": ws, "policy": "all", "rev": report.Rev}
	want(t, a.do("POST", admin, q, &preview), 200)
	if preview.Resume != 1 || preview.Bytes != installed.Bytes {
		t.Fatal(preview)
	}
	want(t, a.do("PUT", admin, q, &report), 200)
	awaitPart(t, s, ws, id, "local")
	q["rev"] = report.Rev
	q["policy"] = ""
	want(t, a.do("PUT", admin, q, &report), 200)
	if report.Bands[0].Deferred != 0 {
		t.Fatal(report)
	}
	want(t, a.do("GET", "/api/recordings/"+itoa(installed.Recording)+"/parts", nil, &status), 200)
	if status.State != "ready" || status.Bytes != installed.Bytes || status.Request {
		t.Fatal(status)
	}
	// A later generation would process the automatic recording again, but
	// its installed output stays playable and the explicit exception is kept.
	upgrade, err := s.st.PreviewPartsPolicy(t.Context(), 0, "all", installed.Gen+1)
	if err != nil || upgrade.Resume != 1 {
		t.Fatal(upgrade, err)
	}
}

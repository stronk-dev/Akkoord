package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestRecordingChanges(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	data := fakeMP3(1000)
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"day": "2026-12-12", "size": len(data)}, &rec), 201)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", path+"/complete", nil, &rec), 200)
	edit := func(rev int64, title string) map[string]any {
		return map[string]any{"name": "Edit", "day": "2026-12-12", "duration": 60, "rev": rev, "state": "published", "gain": 3, "norm": false,
			"chapters": []any{map[string]any{"id": "ab", "title": title, "start": 1, "end": 10}},
			"skips":    []any{map[string]any{"start": 30, "end": 32}}}
	}
	history := path + "/changes"
	seen := history + "/seen"
	want(t, a.do("PUT", path, edit(rec.Rev, "Private"), &rec), 200)
	want(t, b.do("GET", history, nil, nil), 404)
	want(t, b.do("POST", seen, map[string]any{"rev": rec.Rev}, nil), 404)
	want(t, a.do("PUT", path, edit(rec.Rev, "First"), &rec), 200)
	share(t, a, rec.ID)
	prev := rec.Rev
	want(t, b.do("PUT", path, edit(prev, "Second"), &rec), 200)
	want(t, b.do("PUT", path, edit(prev, "First"), nil), 409)
	want(t, b.do("POST", seen, map[string]any{"rev": prev}, nil), 409)
	want(t, b.do("POST", path+"/seen", nil, nil), 204)
	var h struct{ History []store.RecordingRevision }
	want(t, b.do("GET", history, nil, &h), 200)
	if len(h.History) != 2 || h.History[1].Name != "Bas" || h.History[1].Rev != rec.Rev || !strings.Contains(string(h.History[1].Edit), "Second") {
		t.Fatalf("history %+v", h)
	}
	export, err := st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	buf, _ := json.Marshal(export.Docs["recording_revisions"])
	if strings.Contains(string(buf), "Private") || !strings.Contains(string(buf), "Second") {
		t.Fatal(string(buf))
	}
	want(t, b.do("POST", seen, map[string]any{"rev": rec.Rev}, nil), 204)
	want(t, b.do("GET", history, nil, &h), 200)
	if len(h.History) != 1 {
		t.Fatal("seen marker did not advance")
	}
	want(t, a.do("GET", history, nil, &h), 200)
	if len(h.History) != 3 {
		t.Fatal("other member's marker or stale save affected uploader")
	}
	if _, err := st.DB.Exec("CREATE TRIGGER no_revision BEFORE INSERT ON recording_revisions WHEN NEW.rev > (SELECT max(rev) FROM recording_revisions WHERE recording_id=NEW.recording_id) BEGIN SELECT RAISE(ABORT,'no'); END"); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("PUT", path, edit(rec.Rev, "Rollback"), nil), 500)
	var after recDoc
	want(t, a.do("GET", path, nil, &after), 200)
	if after.Rev != rec.Rev {
		t.Fatal("failed snapshot changed recording")
	}
	// Withdrawing a recording immediately withdraws the shared history.
	if err := st.ShareRecording(ctx, ws, rec.ID, false); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", history, nil, nil), 404)
	want(t, b.do("PUT", path, edit(rec.Rev, "Withdrawn"), nil), 404)
	export, err = st.BandData(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	buf, _ = json.Marshal(export.Docs["recording_revisions"])
	if strings.Contains(string(buf), "Second") {
		t.Fatal("withdrawn history visible")
	}
	// Simulate an existing edit with no immutable snapshots at migration.
	if _, err := st.DB.Exec("DROP TRIGGER no_revision"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec("DELETE FROM recording_revisions WHERE recording_id=?", rec.ID); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("PUT", path, edit(rec.Rev, "First after upgrade"), &rec), 200)
	want(t, a.do("GET", history, nil, &h), 200)
	if len(h.History) != 2 || !strings.Contains(string(h.History[0].Edit), "Second") || h.History[0].Rev+1 != rec.Rev {
		t.Fatal("lost pre-upgrade edit")
	}
	want(t, a.do("DELETE", path, nil, nil), 204)
	for _, table := range []string{"recording_review_seen", "recording_revisions"} {
		var n int
		if err := st.DB.QueryRow("SELECT count(*) FROM " + table).Scan(&n); err != nil || n != 0 {
			t.Fatal("not cascaded", table, n, err)
		}
	}
}

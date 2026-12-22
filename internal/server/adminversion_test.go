package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/version"
)

// Beheer → Bewaken shows the version the binary was built as (the release
// tag, as /healthz) and the admin notes embedded in it: the running
// version's own and the earlier ones.
func TestAdminVersionAndNotes(t *testing.T) {
	old := version.Version
	t.Cleanup(func() { version.Version = old })
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	o := joined(t, ts, st, ws, "Olaf")
	m := joined(t, ts, st, ws, "Mila")
	makeAdmin(t, st, o)

	type health struct {
		Version string
		Notes   *struct {
			Own     *version.AdminNote  `json:"own"`
			Earlier []version.AdminNote `json:"earlier"`
		}
	}
	notes, err := version.ParseAdminNotes(version.AdminNotesFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"v2031.01.01", "dev"} {
		version.Version = v
		var h health
		want(t, o.do("GET", "/api/admin/health", nil, &h), 200)
		if h.Version != v || h.Notes == nil {
			t.Fatalf("%s: health version %q notes %v", v, h.Version, h.Notes)
		}
		own, earlier := version.NotesFor(v, notes)
		if (own == nil) != (h.Notes.Own == nil) || len(earlier) != len(h.Notes.Earlier) {
			t.Fatalf("%s: notes %+v, want %+v %+v", v, h.Notes, own, earlier)
		}
		if own != nil && h.Notes.Own.Text["nl"] != own.Text["nl"] {
			t.Fatalf("%s: own note %q", v, h.Notes.Own.Text["nl"])
		}
	}
	// Only admins.
	want(t, m.do("GET", "/api/admin/health", nil, nil), 404)
}

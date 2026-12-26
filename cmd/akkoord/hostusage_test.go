package main

import (
	"bytes"
	"context"
	"encoding/csv"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// akkoord admin usage: the hosting kit's usage per band as CSV, the same
// numbers as Beheer → Plannen (the store and API are TestHostedUsage).
func TestAdminUsageCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	conn.Exec(`INSERT INTO members(workspace_id, display_name) VALUES (?, 'Anna'), (?, 'Bas')`, ws, ws)
	conn.Exec(`INSERT INTO recordings(workspace_id, day, name, state, size, ext) VALUES (?, '2026-01-02', 'Repetitie', 'draft', 3145728, 'wav')`, ws)
	if err := st.SavePlan(ctx, store.CLI, store.Plan{Key: "plus", Label: "Plus"}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetBandPlan(ctx, store.CLI, ws, "plus"); err != nil {
		t.Fatal(err)
	}
	m, _ := st.MonthOf("")
	bands, err := st.HostedUsage(ctx, m, 0)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := writeUsage(&out, m, bands); err != nil {
		t.Fatal(err)
	}
	conn.Close()
	rows, err := csv.NewReader(&out).ReadAll()
	if err != nil || len(rows) != 2 {
		t.Fatalf("%v %q", err, out.String())
	}
	got := strings.Join(rows[1][:11], ",")
	if want := "Wolven,1," + m.Month + ",active,plus,<="; !strings.HasPrefix(got, want) || !strings.HasSuffix(got, ",2,2,0,0,3.0") || !strings.Contains(rows[1][16], "first plus {}") {
		t.Fatalf("row: %q", rows[1])
	}
	if err := admin([]string{"usage", "-data", path}); err != nil {
		t.Fatal(err)
	}
	if err := admin([]string{"usage", "-month", "2026-13", "-data", path}); err == nil {
		t.Fatal("a bad month was accepted")
	}
}

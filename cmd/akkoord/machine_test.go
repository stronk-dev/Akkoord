package main

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

// akkoord admin machine pause NAME and resume NAME: the name before or
// after the flags, duties kept, the pause stored.
func TestAdminMachinePause(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := db.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	if _, err := conn.Exec(`INSERT INTO machines(id,name,created_at) VALUES('m_kelder','kelder',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SetDuty(ctx, store.CLI, "m_kelder", "job:peaks", true, -1, nil); err != nil {
		t.Fatal(err)
	}
	paused := func() bool {
		m, err := st.MachineByID(ctx, "m_kelder")
		if err != nil {
			t.Fatal(err)
		}
		return m.Paused != 0
	}
	if err := adminMachine([]string{"pause", "kelder", "-data", path}); err != nil || !paused() {
		t.Fatalf("pause: %v", err)
	}
	if d, _ := st.Duties(ctx); len(d["m_kelder"]) != 1 {
		t.Fatalf("duties after pause %v", d)
	}
	if err := adminMachine([]string{"resume", "-data", path, "kelder"}); err != nil || paused() {
		t.Fatalf("resume: %v", err)
	}
	if err := adminMachine([]string{"pause", "-data", path, "-name", "m_kelder"}); err != nil || !paused() {
		t.Fatalf("pause by id: %v", err)
	}
	if err := adminMachine([]string{"pause", "zolder", "-data", path}); err == nil {
		t.Fatal("paused an unknown machine")
	}
	conn.Close()
}

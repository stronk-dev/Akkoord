package main

import (
	"bytes"
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// akkoord admin machine pause NAME and resume NAME: the name before or
// after the flags, duties kept, the pause stored.
func TestAdminMachinePause(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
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

// akkoord admin machine replace FROM TO previews moving every duty, -yes
// starts it for the running server, and status and stop follow it.
func TestAdminMachineReplace(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	now := time.Now().Unix()
	for _, m := range []struct{ id, name, offers string }{
		{"m_kelder", "kelder", `{"processing":{"kinds":["peaks","parts"]}}`},
		{"m_zolder", "zolder", `{"processing":{"kinds":["peaks"]}}`},
	} {
		if _, err := conn.Exec(`INSERT INTO machines(id,name,created_at,seen_at,cert_not_after,offers_json) VALUES(?,?,1,?,?,?)`, m.id, m.name, now, now+86400*30, m.offers); err != nil {
			t.Fatal(err)
		}
	}
	for _, d := range []string{"job:peaks", "job:parts"} {
		if _, err := st.SetDuty(ctx, store.CLI, "m_kelder", d, true, -1, nil); err != nil {
			t.Fatal(err)
		}
	}
	var out bytes.Buffer
	run := func(args ...string) error {
		out.Reset()
		return adminMachineReplace(append(args, "-data", path), &out)
	}
	if err := run("kelder", "zolder"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "processing to zolder: job:peaks") || !strings.Contains(out.String(), "back to this server") || !strings.Contains(out.String(), "-yes") {
		t.Fatalf("preview:\n%s", out.String())
	}
	if _, err := st.OpenMove(ctx); err == nil {
		t.Fatal("the preview started a move")
	}
	if err := run("kelder", "zolder", "-yes"); err != nil {
		t.Fatal(err)
	}
	m, err := st.OpenMove(ctx)
	if err != nil || m.From != "m_kelder" || m.To != "m_zolder" || m.State != "copying" {
		t.Fatalf("move: %+v %v", m, err)
	}
	if err := run("zolder", "kelder", "-yes"); err == nil {
		t.Fatal("a second move started")
	}
	if err := run("status"); err != nil || !strings.Contains(out.String(), "kelder → zolder: copying (duties)") {
		t.Fatalf("status: %v %s", err, out.String())
	}
	if err := adminMachine([]string{"duty", "-name", "kelder", "-remove", "job:peaks", "-data", path}); err == nil {
		t.Fatal("a duty changed during the move")
	}
	if err := run("retry"); err == nil {
		t.Fatal("retry without a failure")
	}
	if err := run("stop"); err != nil {
		t.Fatal(err)
	}
	if m, _ := st.LatestMove(ctx); m.State != "stopped" {
		t.Fatalf("after stop: %+v", m)
	}
	if err := run("cleanup"); err == nil {
		t.Fatal("cleanup with nothing left")
	}
}

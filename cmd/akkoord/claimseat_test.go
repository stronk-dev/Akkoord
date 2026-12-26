package main

import (
	"bytes"
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// `akkoord claim-seat` (V12): the operator lists an imported band's seats
// and prints one seat's single-use link; the link binds a new account to
// that seat and works once.
func TestClaimSeatCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "akkoord.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "Avondrood")
	var seat int64
	conn.QueryRow(`INSERT INTO members(workspace_id, display_name, tier) VALUES (?, 'Ruben', 'lid') RETURNING id`, ws).Scan(&seat)
	conn.Close()

	var out bytes.Buffer
	if err := claimSeat([]string{"-data", path, "-workspace-id", itoa(ws)}, &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), itoa(seat)) || !strings.Contains(out.String(), "Ruben") || !strings.Contains(out.String(), "nobody is in yet") {
		t.Fatalf("list = %q", out.String())
	}
	if err := claimSeat([]string{"-data", path, "-workspace-id", itoa(ws), "-member", "999"}, &out); err == nil {
		t.Fatal("a link for a member that is no seat")
	}
	out.Reset()
	if err := claimSeat([]string{"-data", path, "-workspace-id", itoa(ws), "-member", itoa(seat), "-base-url", "https://band.example/"}, &out); err != nil {
		t.Fatal(err)
	}
	link := strings.TrimSpace(out.String())
	tok, ok := strings.CutPrefix(link, "https://band.example/i/")
	if !ok || tok == "" {
		t.Fatalf("link = %q", link)
	}
	conn, _ = dbtest.Open(ctx, path)
	defer conn.Close()
	st = &store.Store{DB: conn}
	session, id, _, err := st.Join(ctx, tok, "", 0, true)
	if err != nil || session == "" || id != seat {
		t.Fatalf("claim = %q %d %v", session, id, err)
	}
	if _, _, _, err := st.Join(ctx, tok, "", 0, true); err == nil {
		t.Fatal("the link worked twice")
	}
	out.Reset()
	claimSeat([]string{"-data", path, "-workspace-id", itoa(ws)}, &out)
	if !strings.Contains(out.String(), "no unclaimed seats") {
		t.Fatalf("list after claim = %q", out.String())
	}
}

package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/demo"
	"github.com/stronk-dev/akkoord/internal/store"
)

// demoCmd seeds De Demoband into a throwaway database and prints one
// sign-in link per member (make demo, DEVELOPING.md). CLI only: the seeder
// refuses a database that holds anything but an earlier demo.
func demoCmd(args []string, out io.Writer) error {
	fs := flag.NewFlagSet("demo", flag.ExitOnError)
	dataPath := fs.String("data", "bin/demo/akkoord.db", "path to the throwaway SQLite database")
	baseURL := fs.String("base-url", "http://127.0.0.1:8080", "the address the printed links use")
	songs := fs.String("testdata", "testdata", "the repository's testdata directory (the demo's songs)")
	fs.Parse(args)
	ctx := context.Background()
	dir := filepath.Dir(*dataPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	res, err := demo.Seed(ctx, conn, demo.Options{Songs: *songs, Recordings: filepath.Join(dir, "recordings"), Media: filepath.Join(dir, "media")})
	if err != nil {
		return err
	}
	base := strings.TrimRight(*baseURL, "/")
	if res.Seeded {
		fmt.Fprintf(out, "\n%s is ready in %s.\n", demo.Band, *dataPath)
	} else {
		fmt.Fprintf(out, "\n%s was already in %s: kept as it is.\n", demo.Band, *dataPath)
	}
	fmt.Fprintf(out, "Sign in as one of them (each link works once, for %d hours; use a private window per person):\n", int(demo.LinkTTL.Hours()))
	for _, p := range res.People {
		role := p.Role
		if p.Admin {
			role += ", server admin"
		}
		fmt.Fprintf(out, "  %-6s %-20s %s%s\n", p.Name, "("+role+")", base, p.Path)
	}
	fmt.Fprintln(out)
	return nil
}

// devCmd prepares a development database (make dev): an empty one gets the
// band "Testband" and an invite link for its first lid, who may become
// server admin; one that has people gets a sign-in link for the first
// account. Run it before the server, in the same terminal.
func devCmd(args []string, out io.Writer) error {
	fs := flag.NewFlagSet("dev", flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	baseURL := fs.String("base-url", "http://127.0.0.1:8080", "the address the printed link uses")
	fs.Parse(args)
	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	base := strings.TrimRight(*baseURL, "/")
	var ws, member int64
	var band, name string
	err = conn.QueryRowContext(ctx, `SELECT w.id, w.name, coalesce(m.id, 0), coalesce(m.display_name, '') FROM workspaces w
		LEFT JOIN members m ON m.workspace_id = w.id AND m.removed_at IS NULL AND m.account_id IS NOT NULL
		ORDER BY w.id, m.id LIMIT 1`).Scan(&ws, &band, &member, &name)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	switch {
	case err == nil && member != 0:
		link, err := st.CreateDeviceLink(ctx, ws, member, time.Hour)
		if err != nil {
			return err
		}
		fmt.Fprintf(out, "\nSign in as %s (%s); the link works once, for an hour:\n  %s/d/%s\n\n", name, band, base, link.Token)
		return nil
	case err == nil:
		// A band nobody is in yet (make invite, or a seat import): its
		// first invite, as akkoord invite would print it.
	default:
		if ws, err = st.CreateWorkspace(ctx, "Testband"); err != nil {
			return err
		}
		band = "Testband"
	}
	tok, err := st.CreateSetup(ctx, ws, 14*24*time.Hour)
	if err == nil {
		err = st.MarkAdminSetup(ctx, tok)
	}
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "\nOpen this link to join %s as its first member (you may become server admin):\n  %s/i/%s\n\n", band, base, tok)
	return nil
}

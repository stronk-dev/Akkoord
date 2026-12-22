// Command olddb writes a database at an earlier schema version and runs
// the seed SQL from stdin on it. A browser check then opens it with the
// current binary, which upgrades it the way a running server upgrades:
// the data was written before the migration under test, never replayed.
//
//	go run ./test/e2e/olddb -data e2e.db -upto 194 < seed.sql
package main

import (
	"context"
	"database/sql"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/stronk-dev/akkoord/internal/db"
)

func main() {
	data := flag.String("data", "", "database file to create (must not exist)")
	upto := flag.Int("upto", 0, "schema version to stop at")
	flag.Parse()
	if err := run(*data, *upto, os.Stdin); err != nil {
		fmt.Fprintln(os.Stderr, "olddb:", err)
		os.Exit(1)
	}
}

func run(path string, upto int, seed io.Reader) error {
	if path == "" || upto < 1 {
		return fmt.Errorf("need -data and -upto")
	}
	if _, err := os.Stat(path); err == nil {
		return fmt.Errorf("%s exists: an old schema needs a new file", path)
	}
	body, err := io.ReadAll(seed)
	if err != nil {
		return err
	}
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer conn.Close()
	if err = db.MigrateTo(ctx, conn, upto); err != nil {
		return err
	}
	var v int
	if err = conn.QueryRowContext(ctx, "PRAGMA user_version").Scan(&v); err != nil || v != upto {
		return fmt.Errorf("schema %d, want %d: %v", v, upto, err)
	}
	_, err = conn.ExecContext(ctx, string(body))
	return err
}

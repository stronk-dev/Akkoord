package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"net/url"
	"os"
	"path/filepath"

	"github.com/stronk-dev/akkoord/internal/server"
)

// In particular, never call db.Open on an operator's backup. A restore
// check must neither migrate the database nor create a missing one.
func checkRecordings(args []string) error {
	fs := flag.NewFlagSet("check-recordings", flag.ContinueOnError)
	data := fs.String("data", "", "SQLite file")
	dir := fs.String("recordings", "", "local recording directory")
	details := fs.Bool("details", false, "trace discrepancies to registered objects and jobs")
	keys := fs.String("keys", "", "optional worker integrity key directory for cache counts with -details")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *data == "" || *dir == "" || fs.NArg() != 0 {
		return errors.New("check-recordings requires -data PATH -recordings DIR")
	}
	if *keys != "" && !*details {
		return errors.New("-keys requires -details")
	}
	path, err := filepath.Abs(*data)
	if err != nil {
		return err
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro"}
	conn, err := sql.Open("sqlite", u.String())
	if err != nil {
		return err
	}
	defer conn.Close()
	a, err := server.InspectRecordingFiles(context.Background(), conn, filepath.Clean(*dir), *details, *keys)
	if err != nil {
		return err
	}
	if err = json.NewEncoder(os.Stdout).Encode(a); err != nil {
		return err
	}
	if a.Missing+a.SizeMismatch+a.Checks.Corrupt+a.Checks.Unavailable > 0 || a.Unknown.Files > 0 {
		return errors.New("recording inventory requires investigation")
	}
	return nil
}

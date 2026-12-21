package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

// adminUpdate is a local permission and receipt channel, never an installer.
// Open an existing database only. In particular a command from a newer build
// must not migrate the serving app as a side effect of a status check.
func adminUpdate(args []string, in io.Reader, out io.Writer) error {
	usage := errors.New("usage: akkoord admin update ACTION -data PATH < request.json")
	if len(args) == 0 {
		return usage
	}
	f := flag.NewFlagSet("update", flag.ContinueOnError)
	f.SetOutput(io.Discard)
	path := f.String("data", "", "existing app database")
	if f.Parse(args[1:]) != nil || f.NArg() != 0 || *path == "" {
		return usage
	}
	name, err := filepath.Abs(*path)
	if err != nil {
		return usage
	}
	info, err := os.Stat(name)
	if err != nil || !info.Mode().IsRegular() {
		return errors.New("app database unavailable")
	}
	var c store.UpdateCommand
	d := json.NewDecoder(io.LimitReader(in, 64<<10))
	d.DisallowUnknownFields()
	if d.Decode(&c) != nil || d.Decode(new(any)) != io.EOF || c.Action != "" {
		return usage
	}
	c.Action = args[0]
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	uri := url.URL{Scheme: "file", Path: name, RawQuery: "mode=rw&_txlock=immediate&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"}
	conn, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return errors.New("app database unavailable")
	}
	defer conn.Close()
	var schema int
	if conn.QueryRowContext(ctx, "PRAGMA user_version").Scan(&schema) != nil || schema != db.Latest() {
		return errors.New("app schema mismatch")
	}
	st := &store.Store{DB: conn}
	result, err := st.Update(ctx, store.CLI, c)
	if err != nil {
		return errors.New("update decision refused")
	}
	return json.NewEncoder(out).Encode(result)
}

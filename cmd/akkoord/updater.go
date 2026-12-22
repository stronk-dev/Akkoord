package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/updater"
	"github.com/stronk-dev/akkoord/internal/version"
)

// printAdminNotes prints this version's admin notes for an update offer
// (version.ReleaseNotes): the Compose helper reads it from a pulled image,
// the release bundle carries it as admin.json.
func printAdminNotes(w io.Writer) error {
	r, err := version.NotesOf(version.Version)
	if err != nil {
		return err
	}
	return json.NewEncoder(w).Encode(r)
}

// updaterMode runs the Compose update helper (internal/updater): a service
// next to the app with the Docker socket and the app's data volume.
func updaterMode(args []string) error {
	f := flag.NewFlagSet("updater", flag.ContinueOnError)
	socket := f.String("docker", "/var/run/docker.sock", "the Docker engine socket")
	project := f.String("project", os.Getenv("COMPOSE_PROJECT_NAME"), "the Compose project (default: the helper's own)")
	service := f.String("service", "akkoord", "the app's Compose service")
	data := f.String("data", "/data/akkoord.db", "the app database as mounted in the helper (the app's data volume)")
	appData := f.String("app-data", "/data/akkoord.db", "the same database inside the app container")
	binary := f.String("binary", "/usr/local/bin/akkoord", "akkoord inside the app image")
	pin := f.String("pin", os.Getenv("AKKOORD_UPDATE_PIN"), "a release to offer in Beheer, e.g. v2027.01.15 (default $AKKOORD_UPDATE_PIN)")
	every := f.Duration("every", 30*time.Second, "how often to look at the app's update decision (never at a registry)")
	health := f.Duration("health", 3*time.Minute, "how long a new release may take to become healthy")
	backup := f.Duration("backup-wait", 30*time.Minute, "how long the backup before a switch may take")
	once := f.Bool("once", false, "one pass, then exit")
	if err := f.Parse(args); err != nil {
		return err
	}
	if f.NArg() != 0 {
		return fmt.Errorf("unexpected argument %q", f.Arg(0))
	}
	if *pin != "" && !version.IsRelease(*pin) {
		return errors.New("-pin needs a release tag, e.g. v2027.01.15")
	}
	if _, err := os.Stat(*data); err != nil {
		return fmt.Errorf("the app database: %w (mount the app's data volume at %s)", err, *data)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	d := updater.NewDocker(*socket)
	if *project == "" {
		host, _ := os.Hostname()
		p, err := d.Project(ctx, host)
		if err != nil {
			return fmt.Errorf("the Compose project: %w (set -project)", err)
		}
		*project = p
	}
	h := &updater.Helper{Engine: d, Project: *project, Service: *service, Data: *data, AppData: *appData,
		Binary: *binary, Pin: *pin, Health: *health, Backup: *backup}
	slog.Info("update helper", "project", *project, "service", *service, "pin", *pin)
	for {
		if err := h.Pass(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("update helper", "err", err)
		}
		if *once || ctx.Err() != nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(*every):
		}
	}
}

package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/sqlitetmp"
	"github.com/stronk-dev/akkoord/internal/store"
)

func refreshIndex(args []string) error {
	fs := flag.NewFlagSet("refresh-index", flag.ContinueOnError)
	data := fs.String("data", "akkoord.db", "path to SQLite database")
	mb := fs.Bool("musicbrainz", false, "index MusicBrainz core")
	ch := fs.Bool("chordonomicon", false, "index Chordonomicon")
	cc := fs.Bool("choco", false, "index ChoCo CC BY collections")
	scope := fs.String("scope", "links", "MusicBrainz scope: links or all")
	cadence := fs.String("cadence", "monthly", "monthly or weekly")
	only := fs.Bool("configure-only", false, "save settings without running a foreground refresh")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 0 {
		return errors.New("unexpected refresh-index argument")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// The foreground build sorts on the data disk, like the server. Only
	// set the folder here: a running server may be using it.
	tmp, err := sqlitetmp.DataTempDir(*data)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(tmp, 0700); err != nil {
		return err
	}
	if err = os.Setenv("SQLITE_TMPDIR", tmp); err != nil {
		return err
	}
	conn, err := db.Open(ctx, *data)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	c, err := st.Catalogue(ctx)
	if err != nil {
		return err
	}
	prior := c
	fs.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "musicbrainz":
			c.MusicBrainz = *mb
		case "chordonomicon":
			c.Chordonomicon = *ch
		case "choco":
			c.ChoCo = *cc
		case "scope":
			c.Scope = *scope
		case "cadence":
			c.Cadence = *cadence
		}
	})
	if !c.Valid() {
		return errors.New("invalid scope or cadence")
	}
	if c != prior {
		if err := st.SetCatalogue(ctx, store.CLI, c); err != nil {
			return err
		}
	}
	if *only {
		return nil
	}
	if err = st.LogCatalogueRefresh(ctx, store.CLI); err != nil {
		return err
	}
	fmt.Println("Checking enabled catalogue sources")
	return server.RefreshCatalogue(ctx, st, *data)
}

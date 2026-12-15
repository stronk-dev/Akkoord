// Command akkoord serves the Akkoord web app.
//
//	akkoord [-addr 127.0.0.1:8080] [-data akkoord.db] [-recordings dir] [-max-recording-mb 2048] [-ffmpeg path|none] [-ffprobe path|none]   serve
//	akkoord -check-migrations -data db    rehearse an upgrade on a temporary copy
//	akkoord invite -data db -base-url https://host [-workspace-id N | -new-workspace NAME]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

func main() {
	var err error
	if len(os.Args) > 1 && os.Args[1] == "invite" {
		err = invite(os.Args[2:])
	} else {
		check := flag.Bool("check-migrations", false, "test the upgrade on a private temporary copy and exit")
		addr := flag.String("addr", "127.0.0.1:8080", "listen address")
		dataPath := flag.String("data", "akkoord.db", "path to the SQLite database")
		recDir := flag.String("recordings", "", "directory for session recordings (default: recordings/ next to the database)")
		recMax := flag.Int64("max-recording-mb", server.DefaultRecMaxMB, "largest recording upload in MB")
		ffmpeg := flag.String("ffmpeg", "", `ffmpeg for recording proxies, peaks and renders (default: "ffmpeg" on PATH; "none" disables)`)
		ffprobe := flag.String("ffprobe", "", `ffprobe for recording metadata (default: "ffprobe" on PATH; "none" disables)`)
		flag.Parse()
		if *recDir == "" {
			*recDir = filepath.Join(filepath.Dir(*dataPath), "recordings")
		}
		if *check {
			err = db.CheckUpgrade(context.Background(), *dataPath)
		} else {
			ff, fp := server.FindFFmpeg(*ffmpeg, *ffprobe)
			if ff == "" {
				slog.Info("no ffmpeg: recordings are analysed and exported in the browser only")
			} else {
				slog.Info("ffmpeg found: recordings get proxies, peaks and server renders", "ffmpeg", ff, "ffprobe", fp)
			}
			err = serve(*addr, *dataPath, server.WithRecordings(*recDir, *recMax<<20), server.WithFFmpeg(ff, fp))
		}
	}
	if err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func serve(addr, dataPath string, opts ...server.Option) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	conn, err := db.Open(ctx, dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()

	srv := &http.Server{
		Addr:              addr,
		Handler:           server.New(conn, opts...),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	if c, ok := srv.Handler.(interface{ Close() }); ok {
		srv.RegisterOnShutdown(c.Close) // end live streams
	}
	errc := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", addr, "data", dataPath)
		errc <- srv.ListenAndServe()
	}()

	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-ctx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

// invite prints an invite link, creating the workspace if asked. This is how
// the first member gets in; after that members invite each other in the app.
func invite(args []string) error {
	fs := flag.NewFlagSet("invite", flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	baseURL := fs.String("base-url", "http://127.0.0.1:8080", "public URL of the app")
	wsID := fs.Int64("workspace-id", 0, "workspace to invite to (default: the only one)")
	newWS := fs.String("new-workspace", "", "create a workspace with this name and invite to it")
	direct := fs.Bool("direct", false, "issue a single-use recovery link without approval (admin only)")
	ttl := fs.Duration("ttl", 14*24*time.Hour, "invite lifetime (0 = no expiry)")
	fs.Parse(args)

	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}

	id := *wsID
	switch {
	case *newWS != "":
		if id, err = st.CreateWorkspace(ctx, strings.TrimSpace(*newWS)); err != nil {
			return err
		}
	case id == 0:
		wss, err := st.Workspaces(ctx)
		if err != nil {
			return err
		}
		switch len(wss) {
		case 0:
			return errors.New("no workspaces yet: pass -new-workspace NAME")
		case 1:
			id = wss[0].ID
		default:
			for _, w := range wss {
				fmt.Fprintf(os.Stderr, "  %d  %s\n", w.ID, w.Name)
			}
			return errors.New("several workspaces: pass -workspace-id")
		}
	}

	members, err := st.Members(ctx, id)
	if err != nil {
		return err
	}
	var tok string
	if *direct || len(members) == 0 {
		tok, err = st.CreateSetup(ctx, id, *ttl)
	} else {
		var link store.Issued
		link, err = st.CreateInvite(ctx, id, 0, *ttl)
		tok = link.Token
	}
	if err != nil {
		return err
	}
	fmt.Printf("%s/i/%s\n", strings.TrimRight(*baseURL, "/"), tok)
	return nil
}

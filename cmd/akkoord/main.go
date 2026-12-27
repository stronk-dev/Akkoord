// Command akkoord serves the Akkoord web app.
//
//	akkoord [-addr 127.0.0.1:8080] [-data akkoord.db] [-public-url https://host] [-recordings dir] [-max-recording-mb 2048] [-ffmpeg path|none] [-ffprobe path|none]   serve
//	akkoord preview-band [-sha256 HEX] bundle.zip   check a local preview package without opening an installation
//	akkoord export-band -data db -workspace-id N [-recordings DIR] [-media DIR] -out bundle.zip   write a band bundle of one band (operator-only: it holds the band's song texts)
//	akkoord import-band -data db -sha256 HEX [-recordings DIR] [-media DIR] bundle.zip   restore a band bundle (songs, sets, seats, shared recordings and media) into a new, isolated band
//	akkoord claim-seat -data db -workspace-id N [-member M] [-base-url https://host] [-ttl 168h]   list the seats, or print one seat's single-use claim link
//	akkoord move-band offer|receive|accept|decline|release|settle|abort|status …   move a band to another server by hand-carried signed files (transfer/move.go)
//	akkoord -check-migrations -data db    rehearse an upgrade on a temporary copy
//	akkoord -version                      print the version (set at build time, internal/version)
//	akkoord -admin-note                   print this version's admin notes as JSON (updater.go)
//	akkoord updater -project NAME …       the Compose update helper on one box (updater.go)
//	akkoord invite -data db -base-url https://host [-workspace-id N | -new-workspace NAME]
//	akkoord dev -data db [-base-url URL]   development: an empty database gets "Testband" and its first invite, else a sign-in link (make dev)
//	akkoord demo -data db [-base-url URL]  development: seed De Demoband into a throwaway database, print a sign-in link per member (make demo)
//	akkoord link-accounts -data db -into MEMBER -from MEMBER [-yes]   one person, two accounts (docs/BANDS.md)
//	akkoord admin COMMAND -data db …      server admin (admin.go; `akkoord admin help`)
//	akkoord healthcheck [-addr 127.0.0.1:8080]   exit 0 if /healthz answers ok (the container HEALTHCHECK)
//	akkoord machine -state DIR [-join FILE] [-store DIR] [-catalogue DIR] [-kinds …]   machine mode (machine.go)
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/laststop"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/recstore/s3fake"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/sqlitetmp"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/transfer"
	"github.com/stronk-dev/akkoord/internal/version"
)

func main() {
	var err error
	if len(os.Args) > 1 && os.Args[1] == "preview-band" {
		err = transfer.PreviewBand(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "export-band" {
		err = transfer.ExportBand(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "import-band" {
		err = transfer.ImportBand(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "move-band" {
		err = transfer.MoveBand(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "invite" {
		err = invite(os.Args[2:])
	} else if len(os.Args) > 1 && os.Args[1] == "demo" {
		err = demoCmd(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "dev" {
		err = devCmd(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "claim-seat" {
		err = claimSeat(os.Args[2:], os.Stdout)
	} else if len(os.Args) > 1 && os.Args[1] == "link-accounts" {
		err = linkAccounts(os.Args[2:])
	} else if len(os.Args) > 1 && os.Args[1] == "admin" {
		err = admin(os.Args[2:])
	} else if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		err = healthcheck(os.Args[2:])
	} else if len(os.Args) > 1 && os.Args[1] == "updater" {
		err = updaterMode(os.Args[2:])
	} else if len(os.Args) > 1 && os.Args[1] == "machine" {
		err = machineMode(os.Args[2:])
	} else {
		check := flag.Bool("check-migrations", false, "test the upgrade on a private temporary copy and exit")
		protocols := flag.Bool("worker-protocols", false, "print supported worker contracts and exit")
		showVersion := flag.Bool("version", false, "print the version and exit")
		adminNote := flag.Bool("admin-note", false, "print this version's admin notes as JSON and exit (read by the update helper and the release bundle)")
		addr := flag.String("addr", "127.0.0.1:8080", "listen address")
		dataPath := flag.String("data", "akkoord.db", "path to the SQLite database")
		recDir := flag.String("recordings", "", "directory for session recordings (default: recordings/ next to the database)")
		endpoint := flag.String("s3-endpoint", os.Getenv("AKKOORD_S3_ENDPOINT"), "optional S3 endpoint for recording placement")
		bucket := flag.String("s3-bucket", os.Getenv("AKKOORD_S3_BUCKET"), "private S3 bucket")
		region := flag.String("s3-region", os.Getenv("AKKOORD_S3_REGION"), "S3 signing region")
		reserveMiB := flag.String("recording-reserve-mib", os.Getenv("AKKOORD_RECORDING_RESERVE_MIB"), "keep this many MiB free on the recording volume (default 256)")
		recMax := flag.Int64("max-recording-mb", server.DefaultRecMaxMB, "largest recording upload in MB")
		ffmpeg := flag.String("ffmpeg", "", `ffmpeg for recording proxies, peaks and renders (default: "ffmpeg" on PATH; "none" disables)`)
		machinesListen := flag.String("machines-listen", os.Getenv("AKKOORD_MACHINES_LISTEN"), "optional private machine listener, comma-separated ip:port (loopback, private, link-local or carrier-grade NAT such as Tailscale 100.64.0.0/10; never a public address)")
		machinesAdvertise := flag.String("machines-advertise", os.Getenv("AKKOORD_MACHINES_ADVERTISE"), "optional address machines dial when it is not the listener's own (an app in Docker behind a published port): comma-separated ip[:port], private like the listener; fixes Beheer's setting")
		// Retired: Partijen follow each band's plan and the machines' duties.
		// An old unit file that still passes it starts anyway.
		flag.Func("stems-workspace", "retired and ignored (Partijen follow each band's plan)", func(string) error {
			slog.Warn("-stems-workspace is retired and ignored: Partijen follow each band's plan")
			return nil
		})
		fakeParts := flag.Bool("fake-parts", false, "TEST INSTANCES ONLY: split small PCM WAV fixtures into synthetic frequency bands")
		fakeVersion := flag.String("fake-version-check", "", "TEST INSTANCES ONLY: answer the optional version check in memory with this newest release tag (fail: as a blocked host; NEWEST,RUNNING also compares with RUNNING)")
		fakeAbuse := flag.Bool("fake-abuse-lists", false, "TEST INSTANCES ONLY: answer the optional abuse list downloads and the MX check in memory, and start one ban on a documentation address")
		fakeSpotify := flag.Bool("fake-spotify", false, "TEST INSTANCES ONLY: a stand-in for Spotify's consent page, token endpoint and Web API on this origin")
		fakeCatalogue := flag.Bool("fake-catalogue-worker", false, "TEST INSTANCES ONLY: an in-process storage worker that offers the catalogue, with synthetic dataset downloads")
		ffprobe := flag.String("ffprobe", "", `ffprobe for recording metadata (default: "ffprobe" on PATH; "none" disables)`)
		mediaDir := flag.String("media", "", "directory for session photos and videos (default: media/ next to the database)")
		mediaMax := flag.Int64("media-max-file", server.DefaultMediaMaxMB, "largest photo or video upload in MB (0: no limit)")
		mediaQuota := flag.Int64("media-band-quota", server.DefaultMediaQuotaGB, "photos and videos per band in GB (0: no limit; lids are warned at 80%)")
		mediaURL := flag.String("media-url", "", "separate media origin that bypasses the CDN, e.g. https://media.example (off by default; media URLs get signed short-lived tokens)")
		backupStamp := flag.String("backup-stamp", "", "a file your backup job touches after each run; /beheer shows its age and warns after 36 hours")
		envURL, oldURLName := publicURLEnv(os.Getenv)
		publicURL := flag.String("public-url", envURL, "the address people use, e.g. https://akkoord.example (passkeys need it; default $AKKOORD_PUBLIC_URL)")
		presenceGrace := flag.Duration("presence-grace", 0, `how long a member whose page dropped shows as "net nog hier" (default 10m)`)
		presenceAway := flag.Duration("presence-away", 0, "how long a hidden page counts as here after it was last visible (default 1h)")
		smtpURL := flag.String("smtp", os.Getenv("AKKOORD_SMTP"), "optional e-mail relay set on the server instead of in Beheer: smtps://user@host:465 or smtp+starttls://user@host:587 (TLS required) or smtp://localhost:25 (a relay on this machine), with ?from=address&name=Akkoord")
		smtpPassword := flag.String("smtp-password-file", os.Getenv("AKKOORD_SMTP_PASSWORD_FILE"), "file with the relay password (kept out of the database and its backups)")
		smtpCA := flag.String("smtp-ca", os.Getenv("AKKOORD_SMTP_CA"), "optional PEM file with the CA of a private relay")
		fwAPI, fwTokenFile := frameworksEnv(os.Getenv)
		fwEndpoint := flag.String("frameworks-api", fwAPI, "pinned HTTPS GraphQL endpoint for the video connector (default $AKKOORD_FRAMEWORKS_API)")
		fwToken := flag.String("frameworks-token-file", fwTokenFile, "read the API token from this file, bound to -frameworks-api (default $AKKOORD_FRAMEWORKS_TOKEN_FILE)")
		fakeFW := flag.Bool("fake-frameworks", false, "TEST INSTANCES ONLY: emulate the video connector in memory")
		fakeS3 := flag.String("fake-s3-dir", "", "TEST INSTANCES ONLY: an in-process S3 bucket on loopback that keeps its objects in DIR (it answers 503 while DIR/.down exists)")
		fakeSMTP := flag.String("fake-smtp-dir", "", "TEST INSTANCES ONLY: write every mail as an .eml file in DIR instead of sending it; notice mails wait seconds, not minutes, and quiet hours are off")
		liveMax := flag.Int("live-max", server.DefaultLiveMax, "most live streams open at once, about one per device with Akkoord open (-1: no limit)")
		publicPages := flag.Bool("public-pages", true, "allow bands to switch on a public band page at /p/{slug} (false: every such page answers 404)")
		flag.Usage = func() { operatorUsage(flag.CommandLine, flag.CommandLine.Output()) }
		flag.Parse()
		if *protocols {
			fmt.Printf("compute=%s\njobs=%s\nstorage=%s\n", version.ComputeProtocol, version.JobsProtocol, version.StorageProtocol)
			return
		}
		if *showVersion {
			fmt.Println(version.Version)
			return
		}
		if *adminNote {
			err = printAdminNotes(os.Stdout)
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
			return
		}
		urlGiven := false
		flag.Visit(func(f *flag.Flag) { urlGiven = urlGiven || f.Name == "public-url" })
		warnOldPublicURL(oldURLName, urlGiven)
		if !*check {
			installServerLog()
			for _, w := range server.StartupWarnings(*publicURL, os.Getenv("AKKOORD_TRUSTED_PROXY")) {
				slog.Warn(w)
			}
		}
		if *recDir == "" {
			*recDir = filepath.Join(filepath.Dir(*dataPath), "recordings")
		}
		if *mediaDir == "" {
			*mediaDir = filepath.Join(filepath.Dir(*dataPath), "media")
		}
		if *check {
			err = db.CheckUpgrade(context.Background(), *dataPath)
		} else {
			reserve, e := recordingReserve(*reserveMiB)
			if e != nil {
				slog.Error("invalid recording reserve", "err", e)
				os.Exit(1)
			}
			ff, fp := server.FindFFmpeg(*ffmpeg, *ffprobe)
			if ff == "" {
				slog.Info("no ffmpeg: recordings are analysed and exported in the browser only")
			} else {
				slog.Info("ffmpeg found: recordings get proxies, peaks and server renders", "ffmpeg", ff, "ffprobe", fp)
			}
			slog.Info("akkoord", "version", version.Version)
			var remote *recstore.S3
			if *endpoint != "" {
				// S3 may run beside a recordings machine, chosen per data
				// class or band in Beheer (M65).
				remote, err = recstore.NewS3(recstore.Config{Endpoint: *endpoint, Bucket: *bucket, Region: *region, Access: os.Getenv("AKKOORD_S3_ACCESS_KEY"), Secret: os.Getenv("AKKOORD_S3_SECRET_KEY")})
				if err != nil {
					slog.Error("invalid S3 configuration")
					os.Exit(1)
				}
			}
			if *fakeS3 != "" && remote == nil {
				slog.Warn("fake S3 bucket enabled, test instances only")
				fake, e := s3fake.Start(*fakeS3, "e2e")
				if e == nil {
					remote, e = recstore.NewS3(recstore.Config{Endpoint: fake.URL, Bucket: fake.Bucket, Region: "garage", Access: "fake", Secret: "fake-secret"})
				}
				if e != nil {
					slog.Error("fake S3", "err", e)
					os.Exit(1)
				}
			}
			machineAddrs, e := machine.ParseListen(*machinesListen)
			if e != nil {
				slog.Error("invalid machine listener", "err", e)
				os.Exit(1)
			}
			machineAdv, e := machine.ParseAdvertise(*machinesAdvertise, 0)
			if e != nil {
				slog.Error("invalid machine address", "err", e)
				os.Exit(1)
			}
			if len(machineAdv) > 0 && len(machineAddrs) == 0 {
				slog.Warn("-machines-advertise without -machines-listen: the machine listener stays off")
			}
			if *fakeParts {
				slog.Warn("fake parts separator enabled, test instances only")
			}
			spotifyStandIn := server.Option(nil)
			if *fakeSpotify {
				slog.Warn("fake Spotify enabled, test instances only")
				spotifyStandIn = server.WithFakeSpotify()
			}
			versionStandIn := server.Option(nil)
			if *fakeVersion != "" {
				slog.Warn("fake version check enabled, test instances only")
				versionStandIn = server.WithFakeVersionCheck(*fakeVersion)
			}
			abuseStandIn := server.Option(nil)
			if *fakeAbuse {
				slog.Warn("fake abuse lists enabled, test instances only")
				abuseStandIn = server.WithFakeAbuseLists()
			}
			catalogueStandIn := server.Option(nil)
			if *fakeCatalogue {
				slog.Warn("fake catalogue worker enabled, test instances only")
				catalogueStandIn = server.WithFakeCatalogueWorker(*dataPath)
			}
			if os.Getenv("AKKOORD_STEMS_WORKSPACE") != "" {
				slog.Warn("AKKOORD_STEMS_WORKSPACE is retired and ignored: Partijen follow each band's plan")
			}
			if *fakeSMTP != "" {
				slog.Warn("fake mail sink enabled, test instances only")
			}
			mailOpt, e := server.WithMail(server.MailEnv{URL: *smtpURL, PasswordFile: *smtpPassword, CAFile: *smtpCA, FakeDir: *fakeSMTP})
			if e != nil {
				slog.Error("invalid e-mail configuration", "err", e)
				os.Exit(1)
			}
			if os.Getenv("AKKOORD_STEMS_LISTEN") != "" || os.Getenv("AKKOORD_STORAGE_DIR") != "" && len(machineAddrs) == 0 {
				// The loopback Partijen listener and the storage listener are
				// gone: both workers are machines now (deploy/machine/README.md).
				slog.Warn("the Partijen and storage worker listeners are retired; adopt the workers as machines with make machine HOST=… ADOPT=storage|stems (deploy/machine/README.md) and set AKKOORD_MACHINES_LISTEN")
			}
			fwOpt, e := server.WithFrameworks(*fwEndpoint, *fwToken, *fakeFW)
			if e != nil {
				slog.Error("invalid video connector settings: use -frameworks-api with -frameworks-token-file")
				os.Exit(1)
			}
			storage := server.Option(nil)
			if dir := os.Getenv("AKKOORD_STORAGE_DIR"); dir != "" {
				storage = server.WithStorageWorker(dir)
			} else if len(machineAddrs) > 0 {
				// Recordings may live on a machine, also beside S3: the
				// app's own storage settings and keys sit next to the
				// database (the bucket's in storage/s3).
				storage = server.WithStorageWorker(filepath.Join(filepath.Dir(*dataPath), "storage"))
			}
			err = serve(*addr, *dataPath, server.WithFakeParts(*fakeParts), server.WithS3(remote), server.WithRecordings(*recDir, *recMax<<20),
				server.WithRecordingReserve(reserve), server.WithFFmpeg(ff, fp), server.WithPublicURL(*publicURL),
				server.WithMedia(*mediaDir, *mediaMax<<20, *mediaQuota<<30, *mediaURL), server.WithPublicPages(*publicPages), server.WithBackupStamp(*backupStamp), server.WithPresence(*presenceGrace, *presenceAway), server.WithLiveMax(*liveMax), catalogueStandIn, server.WithMachines(machineAddrs), server.WithMachineAdvertise(machineAdv), storage, mailOpt, fwOpt, spotifyStandIn, versionStandIn, abuseStandIn,
				server.WithMoves(transfer.NewAppMoves(*dataPath, *recDir, *mediaDir), filepath.Join(filepath.Dir(*dataPath), "moves")))
		}
	}
	if err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

// installServerLog sends warnings and errors also to Beheer's Logboek van
// de server (a copy in memory, serverlog.go); every line still goes to
// stderr, as key=value text. Once per process (serve runs again after a
// restore into place).
var installServerLog = sync.OnceFunc(func() {
	slog.SetDefault(slog.New(server.LogHandler(slog.NewTextHandler(os.Stderr, nil))))
})

func recordingReserve(raw string) (uint64, error) {
	if raw == "" {
		return server.DefaultRecordingReserveMiB << 20, nil
	}
	n, err := strconv.ParseUint(raw, 10, 64-20)
	if err != nil || n == 0 {
		return 0, errors.New("-recording-reserve-mib or AKKOORD_RECORDING_RESERVE_MIB must be a positive whole number of MiB that fits in bytes")
	}
	return n << 20, nil
}

func serve(addr, dataPath string, opts ...server.Option) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	installServerLog()

	// SQLite temp files (catalogue index sorts) go to the data disk, never
	// a RAM-backed /tmp.
	tmp, err := sqlitetmp.DataTempDir(dataPath)
	if err == nil {
		err = sqlitetmp.UseTempDir(tmp)
	}
	if err != nil {
		return fmt.Errorf("temp directory: %w", err)
	}
	conn, err := db.Open(ctx, dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	// Did the previous run stop cleanly? (internal/laststop; Beheer shows it.)
	if !strings.HasPrefix(dataPath, "file:") && !strings.Contains(dataPath, ":memory:") {
		prev, end, err := laststop.Begin(dataPath)
		if err != nil {
			slog.Warn("cannot mark this run as running; an unclean stop will not show in Beheer", "err", err)
		}
		defer end()
		opts = append(opts, server.WithLastStop(prev))
	}

	// The first start page (/herstel) restores a backup into place: stop
	// serving, close the database, move the copy in, start again.
	restart := make(chan func() error, 1)
	opts = append(opts, server.WithCatalogue(dataPath), server.WithProviderKey(dataPath),
		server.WithFirstStart(func(apply func() error) {
			select {
			case restart <- apply:
			default:
			}
		}))
	srv := &http.Server{
		Addr:              addr,
		Handler:           server.New(conn, opts...),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	closed := make(chan struct{})
	if c, ok := srv.Handler.(interface{ Close() }); ok {
		// RegisterOnShutdown runs asynchronously. Keep SQLite open until
		// workers have stopped and the active Partijen lease has been released.
		srv.RegisterOnShutdown(func() { defer close(closed); c.Close() })
	} else {
		close(closed)
	}
	listenAddr := addr
	if listenAddr == "" {
		listenAddr = ":http"
	}
	ln, err := listen(listenAddr)
	if err != nil {
		return err
	}
	errc := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", addr, "data", dataPath)
		errc <- srv.Serve(ln)
	}()

	var apply func() error
	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-ctx.Done():
	case apply = <-restart:
		slog.Info("restoring into place: stopping the server")
	}

	// Restoring: keep the socket open through the restart, so a browser
	// that reloads waits for the new run instead of seeing an error.
	keep := -1
	if apply != nil {
		keep = keepListener(ln)
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return err
	}
	select {
	case <-closed:
	case <-shutdownCtx.Done():
		if apply == nil {
			return shutdownCtx.Err()
		}
		// Workers that did not stop in time: wait a little longer, the
		// database must be closed before it is replaced.
		select {
		case <-closed:
		case <-time.After(30 * time.Second):
			return errors.New("restore into place: the server did not stop; nothing was moved, start it again")
		}
	}
	if apply == nil {
		return nil
	}
	conn.Close()
	if err := apply(); err != nil {
		slog.Error("restore into place failed; starting again with what is there", "err", err)
	} else {
		slog.Info("restored into place; starting again")
	}
	return reexec(keep)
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
		if err == nil && len(members) == 0 && !*direct {
			// A server without an admin: whoever opens this first is offered
			// "Maak mij beheerder" once (DESIGN §6.4).
			err = st.MarkAdminSetup(ctx, tok)
		}
	} else {
		var link store.Issued
		link, err = st.CreateInvite(ctx, id, 0, *ttl, store.TierLid)
		tok = link.Token
	}
	if err != nil {
		return err
	}
	fmt.Printf("%s/i/%s\n", strings.TrimRight(*baseURL, "/"), tok)
	return nil
}

// claimSeat lets one person take over one seat of an imported band (V12,
// DESIGN §9f): without -member it lists the band's unclaimed seats, with
// -member it prints that seat's single-use claim link once (an earlier
// one stops working). This is how the first person gets in; after that a
// lid hands out the other seats in Band → Leden. Nothing matches a seat by
// name or e-mail, and the link is printed nowhere else.
func claimSeat(args []string, out io.Writer) error {
	fs := flag.NewFlagSet("claim-seat", flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	baseURL := fs.String("base-url", "http://127.0.0.1:8080", "public URL of the app")
	wsID := fs.Int64("workspace-id", 0, "the imported band (import-band reports its id)")
	seat := fs.Int64("member", 0, "the seat to hand out (omit to list the unclaimed seats)")
	ttl := fs.Duration("ttl", store.SeatClaimTTL, "how long the link works")
	fs.Parse(args)
	if *wsID == 0 {
		return errors.New("pass -workspace-id N")
	}
	if *ttl <= 0 {
		return errors.New("-ttl must be positive: a claim link always ends")
	}
	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	if *seat == 0 {
		seats, err := st.Seats(ctx, *wsID)
		if err != nil {
			return err
		}
		if len(seats) == 0 {
			fmt.Fprintln(out, "no unclaimed seats in this band")
			return nil
		}
		for _, x := range seats {
			fmt.Fprintf(out, "  %d  %-8s  %s\n", x.ID, x.Tier, x.Name)
		}
		if !st.HasClaimedLid(ctx, *wsID) {
			fmt.Fprintln(out, "nobody is in yet: hand the first lid their seat with -member ID")
		}
		return nil
	}
	tok, err := st.CreateSeatClaim(ctx, *wsID, 0, *seat, *ttl)
	if errors.Is(err, store.ErrSeat) {
		return fmt.Errorf("member %d is not an unclaimed seat of band %d", *seat, *wsID)
	}
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "%s/i/%s\n", strings.TrimRight(*baseURL, "/"), tok)
	return nil
}

// linkAccounts is the admin path for one person who ended up with two
// accounts (joined two bands from two devices before accounts existed). It
// takes member ids (as the band pages show them), prints what it would do,
// and only changes anything with -yes. Members of both accounts in the same
// band are merged into one.
func linkAccounts(args []string) error {
	fs := flag.NewFlagSet("link-accounts", flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	into := fs.Int64("into", 0, "a member of the account that stays")
	from := fs.Int64("from", 0, "a member of the account that is folded in")
	yes := fs.Bool("yes", false, "really do it")
	fs.Parse(args)
	if *into == 0 || *from == 0 {
		return errors.New("pass -into MEMBER and -from MEMBER")
	}
	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	acct := func(member int64) (int64, error) {
		var a int64
		err := conn.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ? AND account_id IS NOT NULL`, member).Scan(&a)
		if err != nil {
			return 0, fmt.Errorf("member %d: no such member", member)
		}
		return a, nil
	}
	ai, err := acct(*into)
	if err != nil {
		return err
	}
	af, err := acct(*from)
	if err != nil {
		return err
	}
	if ai == af {
		return errors.New("already one account")
	}
	for _, a := range []struct {
		label string
		id    int64
	}{{"stays", ai}, {"folded in", af}} {
		ms, err := st.AccountMembers(ctx, a.id)
		if err != nil {
			return err
		}
		fmt.Printf("account %d (%s):\n", a.id, a.label)
		for _, m := range ms {
			fmt.Printf("  member %d  %q in %s\n", m.ID, m.DisplayName, m.Workspace.Name)
		}
	}
	if !*yes {
		fmt.Println("dry run: pass -yes to link")
		return nil
	}
	merged, err := st.LinkAccounts(ctx, store.CLI, ai, af)
	if err != nil {
		return err
	}
	fmt.Printf("linked; %d member(s) in shared bands merged\n", len(merged))
	return nil
}

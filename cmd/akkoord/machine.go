package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"text/tabwriter"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/procworker"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// machineMode is `akkoord machine`: the same binary on an operator-owned
// host, linked to the app over mutual TLS (internal/machine). It enrolls
// with a join code from the join file (or AKKOORD_MACHINE_CODE while it has
// no state), keeps its key and certificate in -state and heartbeats with
// what its self-check found. Folders are the host's choice; Beheer never
// sends a path. A new machine has no duties; it stores and runs only what
// the app assigns.
func machineMode(args []string) error {
	fs := flag.NewFlagSet("machine", flag.ExitOnError)
	state := fs.String("state", "/var/lib/akkoord-machine", "folder for this machine's key, certificate and link (0700)")
	join := fs.String("join", "/etc/akkoord-machine/join", "a file holding a join code (AKM1-…); removed after enrollment")
	enrollOnly := fs.Bool("enroll-only", false, "enroll with the join code, then exit (the deploy tooling starts the service after)")
	spaces := fs.String("spaces", "", "existing disk folders granted for Beheer, comma-separated absolute paths")
	storeDir := fs.String("store", "", "optional folder offered for recordings")
	storeMount := fs.String("store-mount", "", "the mount point the store folder must stay on (a mounted pool)")
	storeBacking := fs.String("store-backing", "", "comma-separated backing devices of the mount")
	storeBudget := fs.Int64("store-budget-mib", 0, "most MiB the store may hold (default 1 TiB)")
	catalogueDir := fs.String("catalogue", "", "optional folder offered for the catalogue index")
	catalogueBudget := fs.Int64("catalogue-budget-mib", 0, "most MiB the catalogue may use (default 50 GiB)")
	kinds := fs.String("kinds", "", "limit the processing kinds offered (comma-separated; default: every kind the self-check passes)")
	ffmpeg := fs.String("ffmpeg", "", `ffmpeg for processing (default: "ffmpeg" on PATH; "none" offers no processing)`)
	ffprobe := fs.String("ffprobe", "", `ffprobe to check listening copies and read videos (default: PATH; "none": off, and no video kinds)`)
	work := fs.String("work", "", "private scratch for processing (default: work/ in -state)")
	models := fs.String("models", "/opt/akkoord-stems/models", "Partijen: verified ONNX model folder (installed separately)")
	script := fs.String("script", "/opt/akkoord-stems/worker.py", "Partijen: separator script")
	python := fs.String("python", "python3", "Partijen: interpreter with the pinned CPU or CUDA packages")
	devices := fs.String("devices", "auto", "Partijen and video: cpu, cuda, auto or comma-separated NVIDIA indices")
	sessions := fs.Int("nvenc-sessions", 1, "maximum simultaneous NVENC sessions per selected GPU including other programs (1-64)")
	slots := fs.String("slots", "", "concurrent jobs per class, e.g. audio=2,video=1")
	check := fs.Bool("check", false, "test that this host reaches the app's machine listener (with the join code, which stays unused, or the saved link), then exit")
	fs.Parse(args)
	if *check {
		code := strings.TrimSpace(os.Getenv("AKKOORD_MACHINE_CODE"))
		if b, err := os.ReadFile(*join); err == nil && strings.TrimSpace(string(b)) != "" {
			code = strings.TrimSpace(string(b))
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		return machine.CheckReach(ctx, code, *state, os.Stdout)
	}
	var restrict []string
	if strings.TrimSpace(*kinds) != "" {
		restrict = []string{}
		for _, k := range strings.Split(*kinds, ",") {
			if k = strings.TrimSpace(k); k != "" {
				restrict = append(restrict, k)
			}
		}
	}
	if *sessions < 1 || *sessions > 64 {
		return fmt.Errorf("-nvenc-sessions must be between 1 and 64")
	}
	slotMap, err := parseSlots(*slots)
	if err != nil {
		return err
	}
	if *work == "" {
		*work = filepath.Join(*state, "work")
	}
	var backing []string
	for _, b := range strings.Split(*storeBacking, ",") {
		if b = strings.TrimSpace(b); b != "" {
			backing = append(backing, b)
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	slog.Info("akkoord machine", "version", version.Version)
	probe := machine.Probe{Devices: *devices, SessionLimit: *sessions, VideoOff: slotMap["video"] == 0, FFmpeg: *ffmpeg, FFprobe: *ffprobe, Restrict: restrict, Parts: func() bool { return procworker.PartsReady(*script, *python, *models) }}
	proc, video := probe.Check(ctx)
	lanes := &machine.Lanes{
		Store:     machine.StoreConfig{Root: *storeDir, Mount: *storeMount, Backing: backing, BudgetMiB: *storeBudget},
		Catalogue: *catalogueDir, CatalogueBudgetMiB: *catalogueBudget, Offered: proc.Kinds,
		Proc: machine.ProcConfig{Video: video, State: *work, Models: *models, Script: *script, Python: *python, Devices: *devices, Slots: slotMap,
			FFmpeg: procworker.LookTool(*ffmpeg, "ffmpeg"), FFprobe: procworker.LookTool(*ffprobe, "ffprobe")},
	}
	var grants []string
	if *spaces != "" {
		grants = strings.Split(*spaces, ",")
	}
	return machine.Run(ctx, machine.Config{
		Spaces: grants, StoreBudgetMiB: *storeBudget, CatalogueBudgetMiB: *catalogueBudget,
		StateDir: *state, JoinFile: *join, Code: os.Getenv("AKKOORD_MACHINE_CODE"), EnrollOnly: *enrollOnly,
		Store: *storeDir, Catalogue: *catalogueDir, Version: version.Version,
		Processing: &proc, Lanes: lanes.Run,
	})
}

// parseSlots reads class=n pairs, e.g. audio=2,parts=1.
func parseSlots(raw string) (map[string]int, error) {
	out := map[string]int{"audio": 1, "video": 1, "parts": 1}
	for _, p := range strings.Split(raw, ",") {
		if strings.TrimSpace(p) == "" {
			continue
		}
		k, v, ok := strings.Cut(strings.TrimSpace(p), "=")
		n, err := strconv.Atoi(v)
		if !ok || err != nil || n < 0 || n > 8 || k != "audio" && k != "video" && k != "parts" {
			return nil, fmt.Errorf("bad slot %q, want audio=1,video=1", p)
		}
		out[k] = n
	}
	return out, nil
}

// adminMachine: `akkoord admin machine code|list|duty|pause|resume|revoke|source`, run on the
// app host (deploy/machine.sh calls it over SSH by the installed path).
func adminMachine(args []string) error {
	if len(args) == 0 {
		fmt.Print(adminHelp)
		return errors.New("machine: code, list, duty, pause, resume, revoke or source")
	}
	sub := args[0]
	fs := flag.NewFlagSet("admin machine "+sub, flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	name := fs.String("name", "", "machine name (or id)")
	ttl := fs.Duration("ttl", machine.CodeTTL, "how long the join code works (at most 24h)")
	asJSON := fs.Bool("json", false, "print JSON")
	from := fs.String("from", "", "address or prefix the machine may dial from; any = every private source")
	add := fs.String("add", "", "duty: give these duties (comma-separated, e.g. class:recordings,job:parts)")
	remove := fs.String("remove", "", "duty: take these duties away")
	// pause NAME and resume NAME: the name may come before or after flags.
	rest := args[1:]
	lead := ""
	if len(rest) > 0 && !strings.HasPrefix(rest[0], "-") {
		lead, rest = rest[0], rest[1:]
	}
	fs.Parse(rest)
	if *name == "" {
		*name = lead
		if *name == "" && fs.NArg() > 0 {
			*name = fs.Arg(0)
		}
	}
	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	switch sub {
	case "code":
		code, n, exp, err := server.MachineCode(ctx, st, store.CLI, *name, *ttl)
		if err != nil {
			return err
		}
		if *asJSON {
			return json.NewEncoder(os.Stdout).Encode(map[string]any{"code": code, "name": n, "expires": exp})
		}
		fmt.Fprintf(os.Stderr, "join code for %q, single use, valid until %s:\n", n, time.Unix(exp, 0).Format("2006-01-02 15:04"))
		fmt.Println(code)
		return nil
	case "list":
		ms, err := st.Machines(ctx)
		if err != nil {
			return err
		}
		now := time.Now().Unix()
		type row struct {
			store.Machine
			Fresh  bool     `json:"fresh"`
			Duties []string `json:"duties"`
		}
		duties, err := st.Duties(ctx)
		if err != nil {
			return err
		}
		if *asJSON {
			out := []row{}
			for _, m := range ms {
				ds := duties[m.ID]
				if ds == nil {
					ds = []string{}
				}
				out = append(out, row{m, m.State == "active" && now-m.Seen <= int64(machine.Stale/time.Second), ds})
			}
			return json.NewEncoder(os.Stdout).Encode(out)
		}
		tw := tabwriter.NewWriter(os.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "NAME\tID\tSTATE\tVERSION\tLAST CONTACT\tCERT UNTIL\tOFFERS\tDUTIES")
		for _, m := range ms {
			var o machine.Offers
			json.Unmarshal(m.Offers, &o)
			seen := "never"
			if m.Seen > 0 {
				seen = time.Unix(m.Seen, 0).Format("2006-01-02 15:04:05")
			}
			var pools []string
			for _, p := range o.Pools {
				if p.OK {
					pools = append(pools, p.Classes...)
				}
			}
			state := m.State
			if m.Paused != 0 && state == "active" {
				state = "paused"
			}
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", m.Name, m.ID, state, m.Version, seen,
				time.Unix(m.CertNotAfter, 0).Format("2006-01-02"), strings.Join(append(pools, o.Processing.Kinds...), ","), strings.Join(duties[m.ID], ","))
		}
		return tw.Flush()
	case "revoke":
		m, err := st.MachineByName(ctx, *name)
		if err != nil {
			return fmt.Errorf("machine %q: %w", *name, err)
		}
		if _, err := st.RevokeMachine(ctx, store.CLI, m.ID, -1); err != nil {
			return err
		}
		fmt.Printf("revoked %s (%s); its open lanes close within a second\n", m.Name, m.ID)
		return nil
	case "duty":
		m, err := st.MachineByName(ctx, *name)
		if err != nil {
			return fmt.Errorf("machine %q: %w", *name, err)
		}
		for _, change := range []struct {
			list string
			on   bool
		}{{*remove, false}, {*add, true}} {
			for _, sub := range strings.Split(change.list, ",") {
				if sub = strings.TrimSpace(sub); sub == "" {
					continue
				}
				if change.on && !server.OffersDuty(m.Offers, sub) {
					return fmt.Errorf("%s does not offer %s (yet): check its folders and self-check with admin machine list", m.Name, sub)
				}
				var inUse func(*sql.Tx) (bool, error)
				switch sub {
				case "class:recordings":
					inUse = store.RecordingsInUse(ctx)
				case "class:catalogue":
					inUse = func(*sql.Tx) (bool, error) {
						l, err := st.CatalogueLocation(ctx)
						return l.Where == "worker" || l.Pending == "worker", err
					}
				}
				if _, err := st.SetDuty(ctx, store.CLI, m.ID, sub, change.on, -1, inUse); err != nil {
					return fmt.Errorf("%s %s: %w", m.Name, sub, err)
				}
				fmt.Printf("%s: %s %s\n", m.Name, sub, map[bool]string{true: "on", false: "off"}[change.on])
			}
		}
		return nil
	case "pause", "resume":
		m, err := st.MachineByName(ctx, *name)
		if err != nil {
			return fmt.Errorf("machine %q: %w", *name, err)
		}
		if _, err := st.PauseMachine(ctx, store.CLI, m.ID, sub == "pause", -1); err != nil {
			return fmt.Errorf("%s: %w", m.Name, err)
		}
		if sub == "pause" {
			fmt.Printf("paused %s (%s): it keeps its duties and gets no new work; this server takes over after the fallback delay\n", m.Name, m.ID)
		} else {
			fmt.Printf("resumed %s (%s)\n", m.Name, m.ID)
		}
		return nil
	case "source":
		m, err := st.MachineByName(ctx, *name)
		if err != nil {
			return fmt.Errorf("machine %q: %w", *name, err)
		}
		f := *from
		if f == "any" {
			f = ""
		} else if f == "" {
			return errors.New("pass -from ADDR, PREFIX or any")
		}
		return st.SetMachineSource(ctx, store.CLI, m.ID, f)
	}
	return fmt.Errorf("machine %s: unknown (code, list, duty, pause, resume, revoke or source)", sub)
}

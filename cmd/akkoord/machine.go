package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"text/tabwriter"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// machineMode is `akkoord machine`: the same binary on an operator-owned
// host, linked to the app over mutual TLS (internal/machine). It enrolls
// with a join code from the join file (or AKKOORD_MACHINE_CODE while it has
// no state), keeps its key and certificate in -state and heartbeats with
// what its self-check found. Folders are the host's choice; Beheer never
// sends a path. A new machine has no duties.
func machineMode(args []string) error {
	fs := flag.NewFlagSet("machine", flag.ExitOnError)
	state := fs.String("state", "/var/lib/akkoord-machine", "folder for this machine's key, certificate and link (0700)")
	join := fs.String("join", "/etc/akkoord-machine/join", "a file holding a join code (AKM1-…); removed after enrollment")
	storeDir := fs.String("store", "", "optional folder offered for recordings and media")
	catalogueDir := fs.String("catalogue", "", "optional folder offered for the catalogue index")
	kinds := fs.String("kinds", "", "limit the processing kinds offered (comma-separated; default: every kind the self-check passes)")
	ffmpeg := fs.String("ffmpeg", "", `ffmpeg for processing (default: "ffmpeg" on PATH; "none" offers no processing)`)
	fs.Parse(args)
	var restrict []string
	if strings.TrimSpace(*kinds) != "" {
		restrict = []string{}
		for _, k := range strings.Split(*kinds, ",") {
			if k = strings.TrimSpace(k); k != "" {
				restrict = append(restrict, k)
			}
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	slog.Info("akkoord machine", "version", version.Version)
	return machine.Run(ctx, machine.Config{
		StateDir: *state, JoinFile: *join, Code: os.Getenv("AKKOORD_MACHINE_CODE"),
		Store: *storeDir, Catalogue: *catalogueDir, Version: version.Version,
		Probe: machine.Probe{FFmpeg: *ffmpeg, Restrict: restrict},
	})
}

// adminMachine: `akkoord admin machine code|list|revoke|source`, run on the
// app host (deploy/machine.sh calls it over SSH by the installed path).
func adminMachine(args []string) error {
	if len(args) == 0 {
		fmt.Print(adminHelp)
		return errors.New("machine: code, list, revoke or source")
	}
	sub := args[0]
	fs := flag.NewFlagSet("admin machine "+sub, flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	name := fs.String("name", "", "machine name (or id)")
	ttl := fs.Duration("ttl", machine.CodeTTL, "how long the join code works (at most 24h)")
	asJSON := fs.Bool("json", false, "print JSON")
	from := fs.String("from", "", "address or prefix the machine may dial from; any = every private source")
	fs.Parse(args[1:])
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
			Fresh bool `json:"fresh"`
		}
		if *asJSON {
			out := []row{}
			for _, m := range ms {
				out = append(out, row{m, m.State == "active" && now-m.Seen <= int64(machine.Stale/time.Second)})
			}
			return json.NewEncoder(os.Stdout).Encode(out)
		}
		tw := tabwriter.NewWriter(os.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "NAME\tID\tSTATE\tVERSION\tLAST CONTACT\tCERT UNTIL\tOFFERS")
		for _, m := range ms {
			var o machine.Offers
			json.Unmarshal(m.Offers, &o)
			seen := "never"
			if m.Seen > 0 {
				seen = time.Unix(m.Seen, 0).Format("2006-01-02 15:04:05")
			}
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\n", m.Name, m.ID, m.State, m.Version, seen,
				time.Unix(m.CertNotAfter, 0).Format("2006-01-02"), strings.Join(o.Processing.Kinds, ","))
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
	return fmt.Errorf("machine %s: unknown (code, list, revoke or source)", sub)
}

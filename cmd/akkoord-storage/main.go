// Command akkoord-storage runs the operator's outbound-only disk worker.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/sqlitetmp"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "akkoord-storage:", err)
		os.Exit(1)
	}
}
func run(args []string) error {
	usage := errors.New("usage: akkoord-storage init|check|run -dir /etc/akkoord-storage")
	if len(args) == 0 {
		return usage
	}
	f := flag.NewFlagSet("storage", flag.ContinueOnError)
	dir := f.String("dir", "/etc/akkoord-storage", "configuration and certificates")
	if f.Parse(args[1:]) != nil || f.NArg() != 0 {
		return usage
	}
	c, err := vaultlink.ReadWorker(*dir)
	if err != nil {
		return err
	}
	cfg := vaultdisk.Config{Root: c.Root, Mount: c.Mount, Backing: c.Backing, ID: c.ID, Budget: c.BudgetMiB << 20}
	if args[0] == "init" {
		return vaultdisk.Init(cfg)
	}
	d, err := vaultdisk.Open(cfg)
	if err != nil {
		return err
	}
	switch args[0] {
	case "check":
		free, used, err := d.Status()
		if err == nil {
			fmt.Printf("available=%d used=%d\n", free, used)
		}
		return err
	case "run":
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		// The catalogue is a separate opt-in of this host. Without its
		// directory every catalogue operation is refused.
		var cat vaultlink.CatalogueService
		if c.CatalogueDir != "" {
			// Index sorts use the catalogue disk, never a RAM-backed /tmp.
			if err := sqlitetmp.UseTempDir(filepath.Join(c.CatalogueDir, "tmp")); err != nil {
				return err
			}
			svc, err := catalogue.OpenService(c.CatalogueDir, c.CatalogueBudgetMiB<<20, diskFree)
			if err != nil {
				return err
			}
			go svc.Run(ctx)
			cat = svc
		}
		return vaultlink.Run(ctx, *dir, c, d, cat)
	}
	return usage
}

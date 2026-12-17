// Command akkoord-storage runs the operator's outbound-only disk worker.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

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
		return vaultlink.Run(ctx, *dir, c, d)
	}
	return usage
}

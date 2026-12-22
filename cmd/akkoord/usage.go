package main

import (
	"flag"
	"fmt"
	"io"
	"strings"
)

// testOnly marks the flags that exist for isolated test instances (stand-ins
// for Spotify, the catalogue worker, Partijen, Frameworks and mail). They
// still work, but `akkoord -h` leaves them out: an operator reading the list
// sees only what a real server can use.
const testOnly = "TEST INSTANCES ONLY"

// operatorUsage prints the server flags like flag.PrintDefaults, without the
// test-only ones.
func operatorUsage(fs *flag.FlagSet, w io.Writer) {
	fmt.Fprintf(w, "Usage of %s:\n", fs.Name())
	hidden := flag.NewFlagSet(fs.Name(), flag.ContinueOnError)
	fs.VisitAll(func(f *flag.Flag) {
		if !strings.HasPrefix(f.Usage, testOnly) {
			hidden.Var(f.Value, f.Name, f.Usage)
		}
	})
	hidden.SetOutput(w)
	hidden.PrintDefaults()
}

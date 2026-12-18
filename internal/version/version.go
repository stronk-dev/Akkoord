// Package version holds the build's version. The Makefile and deploy.sh set
// it with -ldflags "-X github.com/stronk-dev/akkoord/internal/version.Version=…"
// from deploy/version.sh (the nearest tag, or the commit date plus a short
// hash); a plain `go build` or `go run` leaves "dev".
package version

// Version is shown in /healthz, `akkoord -version` and on Over Akkoord.
var Version = "dev"

// Source is where the code lives (Over Akkoord, /licenties).
const Source = "https://github.com/stronk-dev/Akkoord"

// Worker contracts are independent of release tags. Change the corresponding
// deploy preflight expectation when an incompatible change lands.
const ComputeProtocol = "mel-ht-v1"
const StorageProtocol = "/storage/v1/"

// JobsProtocol is the recipe and transfer contract for derivation jobs on
// the processing worker (peaks, proxy, renders). The app offers those kinds
// only to a worker reporting the same value; Partijen keep ComputeProtocol.
const JobsProtocol = "akkoord-jobs-v1"

package main

import "github.com/stronk-dev/akkoord/internal/server"

// serverOpts are the options under test (kept apart so the same load can run
// against an older server that lacks them).
func serverOpts() []server.Option { return []server.Option{server.WithLiveMax(*liveMax)} }

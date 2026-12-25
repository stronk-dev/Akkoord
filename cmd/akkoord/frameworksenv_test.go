package main

import (
	"flag"
	"testing"
)

// AKKOORD_FRAMEWORKS_API and AKKOORD_FRAMEWORKS_TOKEN_FILE give the flags'
// defaults; a flag on the command line wins.
func TestFrameworksEnv(t *testing.T) {
	env := map[string]string{"AKKOORD_FRAMEWORKS_API": "https://video.example/graphql", "AKKOORD_FRAMEWORKS_TOKEN_FILE": "/run/secrets/frameworks"}
	api, file := frameworksEnv(func(k string) string { return env[k] })
	fs := flag.NewFlagSet("akkoord", flag.ContinueOnError)
	a := fs.String("frameworks-api", api, "")
	f := fs.String("frameworks-token-file", file, "")
	if err := fs.Parse(nil); err != nil || *a != "https://video.example/graphql" || *f != "/run/secrets/frameworks" {
		t.Fatalf("from the environment: %q %q %v", *a, *f, err)
	}
	if err := fs.Parse([]string{"-frameworks-token-file", "/etc/akkoord/fw"}); err != nil || *f != "/etc/akkoord/fw" || *a != "https://video.example/graphql" {
		t.Fatalf("the flag wins: %q %q %v", *a, *f, err)
	}
	if api, file := frameworksEnv(func(string) string { return "" }); api != "" || file != "" {
		t.Fatal("off without the environment")
	}
}

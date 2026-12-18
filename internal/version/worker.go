package version

import (
	"os"
	"regexp"
)

// Only allow release labels produced by deploy/version.sh. Arbitrary strings
// from a worker, paths and environment values never reach the admin console.
var release = regexp.MustCompile(`^(dev|v?[0-9]{4}\.[0-9]{1,2}\.[0-9]{1,2}(\.[0-9]{1,5})?(-([0-9]{1,8}-g)?[a-f0-9]{7,40})?(-dirty)?)$`)

func Reported(v string) string {
	if !release.MatchString(v) {
		return ""
	}
	return v
}

func Worker() string {
	if v := os.Getenv("AKKOORD_WORKER_VERSION"); v != "" {
		return Reported(v)
	}
	return Reported(Version)
}

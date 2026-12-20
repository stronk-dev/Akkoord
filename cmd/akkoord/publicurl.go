package main

import "log/slog"

// The public address has one name, AKKOORD_PUBLIC_URL (the default for
// -public-url). AKKOORD_URL, the name the deploy scripts and the push section
// of SELFHOST once used, still works, with a warning in the log.
const (
	publicURLVar    = "AKKOORD_PUBLIC_URL"
	oldPublicURLVar = "AKKOORD_URL"
)

// publicURLEnv returns the public address from the environment and whether it
// came from the old name.
func publicURLEnv(getenv func(string) string) (string, bool) {
	if v := getenv(publicURLVar); v != "" {
		return v, false
	}
	if v := getenv(oldPublicURLVar); v != "" {
		return v, true
	}
	return "", false
}

// warnOldPublicURL logs once that the old name is in use, unless -public-url
// was given on the command line (then the environment is not read).
func warnOldPublicURL(old, flagGiven bool) {
	if old && !flagGiven {
		slog.Warn(oldPublicURLVar+" is the old name of the public address: rename it to "+publicURLVar, "var", oldPublicURLVar)
	}
}

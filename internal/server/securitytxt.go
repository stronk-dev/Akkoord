package server

import (
	"fmt"
	"net/http"
	"runtime/debug"
	"time"
)

// security.txt (RFC 9116): where to report a vulnerability in the software.
// The contact is the project's private GitHub advisory form, so no email
// address is published (SECURITY.md).
const (
	securityContact = "https://github.com/stronk-dev/Akkoord/security/advisories/new"
	securityPolicy  = "https://github.com/stronk-dev/Akkoord/blob/master/SECURITY.md"
)

// buildTime is when this binary's source was committed (Go's VCS stamp),
// or, without one (a build outside a git checkout), when the process started.
// Expires is one year after it, so a binary nobody upgrades for a year stops
// claiming its contact details are current, as RFC 9116 intends.
var buildTime = func() time.Time {
	if bi, ok := debug.ReadBuildInfo(); ok {
		for _, s := range bi.Settings {
			if s.Key == "vcs.time" {
				if t, err := time.Parse(time.RFC3339, s.Value); err == nil {
					return t.UTC()
				}
			}
		}
	}
	return time.Now().UTC().Truncate(24 * time.Hour)
}()

func securityTxt(built time.Time) string {
	return fmt.Sprintf("Contact: %s\nExpires: %s\nPolicy: %s\nPreferred-Languages: en, nl\n",
		securityContact, built.AddDate(1, 0, 0).UTC().Format(time.RFC3339), securityPolicy)
}

func serveSecurityTxt(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Write([]byte(securityTxt(buildTime)))
}

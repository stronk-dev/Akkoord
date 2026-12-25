package server

import (
	"net/netip"
	"net/url"
	"strings"
)

// StartupWarnings: settings that would fail quietly, said in the log at
// start (OPR-8), so an operator who reads `docker compose logs` or
// journalctl sees them before a member does. Basis in Beheer shows the same
// from the browser's side.
//
//   - no public address (-public-url, AKKOORD_PUBLIC_URL), or one that is
//     not an http(s) address: passkeys, links in mail and invites need it;
//   - AKKOORD_TRUSTED_PROXY that is not one IP address (a range, a name,
//     a port): X-Real-IP is then believed from nobody, and every visitor
//     shares one rate limit.
func StartupWarnings(publicURL, trustedProxy string) []string {
	var out []string
	if u := strings.TrimSpace(publicURL); u == "" {
		out = append(out, "no public address set (-public-url or AKKOORD_PUBLIC_URL): passkeys and links in invites and mail need the address people use, e.g. https://akkoord.example")
	} else if p, err := url.Parse(strings.TrimRight(u, "/")); err != nil || p.Hostname() == "" || (p.Scheme != "https" && p.Scheme != "http") {
		out = append(out, "the public address is not an http(s) address and is ignored (-public-url or AKKOORD_PUBLIC_URL): use e.g. https://akkoord.example")
	}
	if v := strings.TrimSpace(trustedProxy); v != "" {
		if _, err := netip.ParseAddr(v); err != nil {
			out = append(out, "AKKOORD_TRUSTED_PROXY is not one IP address and is ignored: give the proxy's address as Akkoord sees it, e.g. 172.30.80.2 (no range, name or port); Beheer → Overzicht → Basis shows the address")
		}
	}
	return out
}

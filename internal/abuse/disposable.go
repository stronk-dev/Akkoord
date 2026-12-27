// Package abuse keeps the anonymous write actions (following by e-mail,
// /melden, Vraag het de band, requests, new accounts) usable for people and
// costly for abuse (band leader's decisions, 27 Dec 2026): disposable mail
// domains refused openly, Tor exits that read but do not write, and a guard
// that limits sends per client and bans a client that probes the server, for
// a while and never wider than one IPv4 address or one IPv6 /64.
//
// The package does no I/O of its own: downloads take the caller's HTTP
// client and the MX check the caller's resolver, so tests never reach the
// network and the server decides when anything is fetched (AGENTS.md rule 5,
// Abuse lists).
package abuse

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// vendoredList is the disposable-email-domains list (CC0); see
// disposable/SOURCE for its origin and licence.
//
//go:embed disposable/disposable_email_blocklist.conf
var vendoredList string

var vendored = sync.OnceValue(func() map[string]struct{} { return parseDomains(vendoredList) })

// VendoredCount is the number of domains built into the binary.
func VendoredCount() int { return len(vendored()) }

const (
	maxListBytes   = 4 << 20
	maxListDomains = 100_000
)

// Source is one published list with a domain per line. A download with
// fewer than MinDomains is truncated or not the list.
type Source struct {
	URL        string
	MinDomains int
}

// DisposableSources are the fixed URLs of the optional daily download
// (AGENTS.md rule 5): both on raw.githubusercontent.com.
var DisposableSources = []Source{
	{URL: "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf", MinDomains: 5000},
	// Lists new domains days earlier, but omits long-lived ones.
	{URL: "https://raw.githubusercontent.com/7c/fakefilter/main/txt/data.txt", MinDomains: 1000},
}

var domainPattern = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)

// ordinaryDomains are mailbox and alias providers real people use, privacy
// relays included. A download that lists one is wrong about it.
var ordinaryDomains = parseDomains(`
gmail.com
googlemail.com
outlook.com
outlook.nl
hotmail.com
hotmail.nl
live.com
live.nl
msn.com
yahoo.com
ymail.com
icloud.com
me.com
mac.com
privaterelay.appleid.com
aol.com
gmx.com
gmx.de
gmx.net
web.de
mail.com
mail.ru
yandex.com
yandex.ru
qq.com
163.com
126.com
naver.com
zoho.com
comcast.net
fastmail.com
hey.com
proton.me
protonmail.com
pm.me
passmail.net
passmail.com
passinbox.com
tutanota.com
tuta.com
tuta.io
mailbox.org
posteo.de
posteo.net
simplelogin.com
simplelogin.co
simplelogin.io
slmail.me
slmails.com
aleeas.com
addy.io
anonaddy.com
anonaddy.me
mozmail.com
duck.com
ziggo.nl
kpnmail.nl
planet.nl
home.nl
xs4all.nl
telenet.be
skynet.be
`)

// sharedSuffixes are names under which anyone can register or host their
// own domain. Subdomains match, so a download that lists one of them would
// refuse every domain below it; such entries are dropped. Akkoord has no
// public suffix list, so this covers single labels (every TLD), the common
// second-level registries (co.uk, com.au, …) and the shared hosts that real
// people get mail at.
var sharedSuffixes = parseDomains(`
it.com
eu.com
uk.com
us.com
br.com
cn.com
de.com
jpn.com
gr.com
sa.com
za.com
github.io
gitlab.io
netlify.app
vercel.app
pages.dev
workers.dev
herokuapp.com
blogspot.com
appspot.com
firebaseapp.com
web.app
azurewebsites.net
cloudfront.net
amazonaws.com
duckdns.org
dyndns.org
no-ip.org
ddns.net
`)

// secondLevel are the labels a country registry uses under its TLD.
var secondLevel = map[string]bool{"co": true, "com": true, "net": true, "org": true, "ac": true, "gov": true, "edu": true,
	"or": true, "ne": true, "go": true, "gob": true, "mil": true, "nom": true, "ltd": true, "plc": true, "me": true, "info": true, "biz": true, "gen": true}

// sharedSuffix reports whether domain is a name others register under.
func sharedSuffix(domain string) bool {
	labels := strings.Split(domain, ".")
	if len(labels) < 2 {
		return true
	}
	if _, ok := sharedSuffixes[domain]; ok {
		return true
	}
	return len(labels) == 2 && len(labels[1]) == 2 && secondLevel[labels[0]]
}

func parseDomains(list string) map[string]struct{} {
	domains := make(map[string]struct{}, 12000)
	for _, line := range strings.Split(list, "\n") {
		line = strings.TrimSpace(line)
		if line != "" && !strings.HasPrefix(line, "#") {
			domains[Comparable(line)] = struct{}{}
		}
	}
	return domains
}

var dots = strings.NewReplacer("\u3002", ".", "\uff0e", ".", "\uff61", ".")

// Comparable is the form a domain is looked up in: lower case, the
// ideographic full stops as dots, without a leading or trailing dot.
func Comparable(domain string) string {
	return strings.Trim(dots.Replace(strings.ToLower(strings.TrimSpace(domain))), ".")
}

// Domain is the comparable domain of an address, or "".
func Domain(address string) string {
	at := strings.LastIndexByte(address, '@')
	if at < 0 {
		return ""
	}
	return Comparable(address[at+1:])
}

// listed: domain or a parent of it is in domains.
func listed(domains map[string]struct{}, domain string) bool {
	for domain != "" {
		if _, ok := domains[domain]; ok {
			return true
		}
		_, parent, found := strings.Cut(domain, ".")
		if !found {
			return false
		}
		domain = parent
	}
	return false
}

// inAllow: the admin allowed domain (in the comparable form) or a parent of it.
func inAllow(allow []string, domain string) bool {
	for _, a := range allow {
		a = Comparable(a)
		if a != "" && (domain == a || strings.HasSuffix(domain, "."+a)) {
			return true
		}
	}
	return false
}

// Disposable is the vendored list plus the last good download of each
// source. The vendored list always applies, so a download can only add
// domains. The zero value is the vendored list, ready for Refresh.
type Disposable struct {
	Sources []Source // nil means DisposableSources; tests replace it
	mu      sync.Mutex
	got     atomic.Pointer[map[string]map[string]struct{}]
	fetched atomic.Int64 // the last download that succeeded for every source (Unix seconds)
}

// Listed reports whether the address's domain, or a parent of it, is on a
// list, unless the admin allowed it (allow: domains; subdomains match).
func (d *Disposable) Listed(address string, allow []string) bool {
	domain := Domain(address)
	if domain == "" || inAllow(allow, domain) {
		return false
	}
	if listed(vendored(), domain) {
		return true
	}
	if got := d.got.Load(); got != nil {
		for _, domains := range *got {
			if listed(domains, domain) {
				return true
			}
		}
	}
	return false
}

// Downloaded is the number of distinct domains the downloads add to the
// vendored list, and when they last all succeeded (0: never).
func (d *Disposable) Downloaded() (extra int, fetched int64) {
	got := d.got.Load()
	if got != nil {
		v, seen := vendored(), map[string]bool{}
		for _, domains := range *got {
			for dom := range domains {
				if _, ok := v[dom]; !ok && !seen[dom] {
					seen[dom] = true
					extra++
				}
			}
		}
	}
	return extra, d.fetched.Load()
}

// Forget drops every download (the admin switched the download off).
func (d *Disposable) Forget() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.got.Store(nil)
	d.fetched.Store(0)
}

// Refresh downloads every source. A source that fails keeps its last good
// download, and the returned error names it.
func (d *Disposable) Refresh(ctx context.Context, client *http.Client, agent string, now time.Time) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	sources := d.Sources
	if sources == nil {
		sources = DisposableSources
	}
	next := map[string]map[string]struct{}{}
	if cur := d.got.Load(); cur != nil {
		for u, domains := range *cur {
			next[u] = domains
		}
	}
	var failures []error
	for _, src := range sources {
		domains, err := src.download(ctx, client, agent)
		if err != nil {
			failures = append(failures, fmt.Errorf("disposable mail list: %w", err))
			continue
		}
		next[src.URL] = domains
	}
	d.got.Store(&next)
	if len(failures) == 0 {
		d.fetched.Store(now.Unix())
	}
	return errors.Join(failures...)
}

func (src Source) download(ctx context.Context, client *http.Client, agent string) (map[string]struct{}, error) {
	body, err := fetch(ctx, client, src.URL, agent)
	if err != nil {
		return nil, err
	}
	domains := parseDomains(string(body))
	for domain := range domains {
		_, ordinary := ordinaryDomains[domain]
		if ordinary || sharedSuffix(domain) || !domainPattern.MatchString(domain) {
			delete(domains, domain)
		}
	}
	if len(domains) < src.MinDomains || len(domains) > maxListDomains {
		return nil, fmt.Errorf("%d domains, want %d to %d", len(domains), src.MinDomains, maxListDomains)
	}
	return domains, nil
}

// StatusError is a list host's unexpected answer.
type StatusError struct {
	Host string
	Code int
}

func (e *StatusError) Error() string { return fmt.Sprintf("%s answered HTTP %d", e.Host, e.Code) }

// fetch GETs one fixed URL with a fixed User-Agent and nothing else. The
// client decides about redirects (the server's refuses them).
func fetch(ctx context.Context, client *http.Client, url, agent string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", agent)
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, &StatusError{Host: req.URL.Host, Code: res.StatusCode}
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, maxListBytes+1))
	if err != nil {
		return nil, err
	}
	if len(body) > maxListBytes {
		return nil, fmt.Errorf("larger than %d bytes", maxListBytes)
	}
	return body, nil
}

package abuse

import (
	"context"
	"net"
	"strings"
	"time"
)

// MXTimeout bounds the MX lookup: a slow answer refuses nobody.
const MXTimeout = 2 * time.Second

// disposableMailServers serve only disposable-mail domains, so a domain
// minted today is recognised before any list has it. A provider that also
// hosts ordinary mail, such as Cloudflare Email Routing or ImprovMX, must
// never be added.
var disposableMailServers = map[string]struct{}{
	"email-fake.com":        {},
	"emailfake.com":         {},
	"generator.email":       {},
	"mail.mailinator.com":   {},
	"mail.wabblywabble.com": {},
	"mail.wallywatts.com":   {},
	"mail2.mailinator.com":  {},
	"mx.maildrop.cc":        {},
	"smtp.yopmail.com":      {},
	"tempm.com":             {},
}

// MXLookup is net.Resolver.LookupMX.
type MXLookup func(ctx context.Context, name string) ([]*net.MX, error)

// DisposableMailServer reports whether mail for the address's domain goes
// to a known disposable-mail server. Only the MX record of that one domain
// is looked up. A failed or slow lookup reports false: DNS trouble must not
// refuse a person.
func DisposableMailServer(ctx context.Context, lookup MXLookup, address string) bool {
	domain := Domain(address)
	if domain == "" || lookup == nil {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, MXTimeout)
	defer cancel()
	type answer struct{ records []*net.MX }
	done := make(chan answer, 1)
	go func() {
		// The trailing dot keeps the resolver's search domains out of the
		// lookup. LookupMX can return valid records with an error for others.
		records, _ := lookup(ctx, domain+".")
		done <- answer{records}
	}()
	select {
	case a := <-done:
		for _, r := range a.records {
			if _, ok := disposableMailServers[strings.TrimSuffix(strings.ToLower(r.Host), ".")]; ok {
				return true
			}
		}
		return false
	case <-ctx.Done():
		return false
	}
}

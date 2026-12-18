package server

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
)

// recordingResolver answers from a map and remembers every question.
type recordingResolver struct {
	mu   sync.Mutex
	m    mapResolver
	fail map[string]bool
	asks []string
}

func (r *recordingResolver) LookupTXT(ctx context.Context, name string) ([]string, error) {
	r.mu.Lock()
	r.asks = append(r.asks, name)
	r.mu.Unlock()
	if r.fail[name] {
		return nil, errors.New("server misbehaving")
	}
	return r.m.LookupTXT(ctx, name)
}

func (r *recordingResolver) asked() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.asks...)
}

type domainAnswer struct {
	Domain string
	Checks []domainCheck
}

func (a domainAnswer) state(kind string) domainCheck {
	for _, c := range a.Checks {
		if c.Kind == kind {
			return c
		}
	}
	return domainCheck{}
}

func TestMailDomainCheck(t *testing.T) {
	e := setupMail(t, nil, nil)
	res := &recordingResolver{m: mapResolver{
		"example.org":                    {"some-verification=abc", "v=spf1 include:_spf.example.net ~all"},
		"_dmarc.example.org":             {"v=DMARC1; p=none; rua=mailto:x@example.org"},
		"akkoord._domainkey.example.org": {"v=DKIM1; k=rsa; p=MIIBIjAN"},
		"oud._domainkey.example.org":     {"v=DKIM1; p="},
	}}
	e.m.s.mailDNS = res
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	makeAdmin(t, e.st, anna)

	// Admins only; nothing to check without a relay; nothing asked meanwhile.
	want(t, bas.do("POST", "/api/admin/mail/domain", map[string]any{}, nil), 404)
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{}, nil), 409)
	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "host": "smtp.example.net", "port": 587, "mode": "starttls", "from": "akkoord@Example.org"}, nil), 200)
	if a := res.asked(); len(a) != 0 {
		t.Fatalf("looked up without a tap: %v", a)
	}

	var got domainAnswer
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{}, &got), 200)
	if got.Domain != "example.org" || len(got.Checks) != 2 {
		t.Fatalf("answer: %+v", got)
	}
	if c := got.state("spf"); c.State != "ok" || !strings.HasPrefix(c.Record, "v=spf1") {
		t.Fatalf("spf: %+v", c)
	}
	if c := got.state("dmarc"); c.State != "ok" || !strings.Contains(c.Note, "p=none") {
		t.Fatalf("dmarc: %+v", c)
	}
	// Only the sender domain's own names are asked; no DKIM without a selector.
	if a := strings.Join(res.asked(), ","); a != "example.org,_dmarc.example.org" {
		t.Fatalf("asked %s", a)
	}

	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{"selector": "akkoord"}, &got), 200)
	if c := got.state("dkim"); c.State != "ok" {
		t.Fatalf("dkim: %+v", c)
	}
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{"selector": "oud"}, &got), 200)
	if c := got.state("dkim"); c.State != "warn" || !strings.Contains(c.Note, "ingetrokken") {
		t.Fatalf("revoked dkim: %+v", c)
	}
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{"selector": "nergens"}, &got), 200)
	if c := got.state("dkim"); c.State != "missing" {
		t.Fatalf("absent dkim: %+v", c)
	}
	// A selector is a DNS label, not a name of the admin's choosing.
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{"selector": "x.evil.example/"}, nil), 400)
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{"selector": "a b"}, nil), 400)
	for _, a := range res.asked() {
		if !strings.HasSuffix(a, "example.org") {
			t.Fatalf("asked outside the sender domain: %s", a)
		}
	}

	// Weak, doubled, missing and failing answers say so.
	res.m["example.org"] = []string{"v=spf1 +all"}
	res.m["_dmarc.example.org"] = []string{"v=DMARC1; p=reject", "v=DMARC1; p=none"}
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{}, &got), 200)
	if got.state("spf").State != "warn" || got.state("dmarc").State != "warn" {
		t.Fatalf("weak: %+v", got)
	}
	delete(res.m, "example.org")
	res.fail = map[string]bool{"_dmarc.example.org": true}
	want(t, anna.do("POST", "/api/admin/mail/domain", map[string]any{}, &got), 200)
	if got.state("spf").State != "missing" || got.state("dmarc").State != "error" {
		t.Fatalf("missing/error: %+v", got)
	}
}

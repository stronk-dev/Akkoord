package server

// Domein controleren (DESIGN §10.14): on the admin's tap only, the server
// looks up the sender domain's SPF (TXT), DMARC (_dmarc TXT) and, when a
// selector is given, DKIM (<selector>._domainkey TXT), and explains the
// answer in Dutch. Nothing is stored or cached; only the sender domain (and
// the typed selector) leaves the server, as DNS questions.

import (
	"context"
	"errors"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
)

type txtResolver interface {
	LookupTXT(ctx context.Context, name string) ([]string, error)
}

// fakeDNS answers test instances (-fake-smtp-dir), which have no network:
// voorbeeld.nl is set up well, anything else has no records.
var fakeDNS txtResolver = mapResolver{
	"voorbeeld.nl":                    {"v=spf1 include:_spf.voorbeeld.nl -all"},
	"_dmarc.voorbeeld.nl":             {"v=DMARC1; p=quarantine; rua=mailto:dmarc@voorbeeld.nl"},
	"akkoord._domainkey.voorbeeld.nl": {"v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA"},
}

type mapResolver map[string][]string

func (m mapResolver) LookupTXT(_ context.Context, name string) ([]string, error) {
	if v, ok := m[strings.ToLower(strings.TrimSuffix(name, "."))]; ok {
		return v, nil
	}
	return nil, &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
}

// domainCheck is one row: ok (good), warn (works, could be better), missing, error.
type domainCheck struct {
	Kind   string `json:"kind"` // spf, dmarc, dkim
	State  string `json:"state"`
	Record string `json:"record,omitempty"`
	Note   string `json:"note"`
}

var dkimSelector = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$`)

// adminMailDomain {selector?}: the checks for the configured sender's domain.
func (s *server) adminMailDomain(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var p struct {
		Selector string `json:"selector"`
	}
	if !decodeLookup(w, r, &p) {
		return
	}
	st := s.mail.settings(ctx)
	domain := mail.Domain(st.From)
	if !st.configured() || domain == "" {
		writeErr(w, 409, "no relay")
		return
	}
	sel := strings.TrimSpace(p.Selector)
	if sel != "" && !dkimSelector.MatchString(sel) {
		writeJSON(w, 400, map[string]any{"error": "invalid selector", "invalid": true})
		return
	}
	var res txtResolver = net.DefaultResolver
	if s.mailDNS != nil {
		res = s.mailDNS
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	checks := []domainCheck{checkSPF(ctx, res, domain), checkDMARC(ctx, res, domain)}
	if sel != "" {
		checks = append(checks, checkDKIM(ctx, res, domain, sel))
	}
	writeJSON(w, 200, map[string]any{"domain": domain, "checks": checks})
}

// lookup: the TXT strings that start with prefix (case-insensitive), or a
// state for a failed lookup ("missing" when the name has no records).
func lookup(ctx context.Context, res txtResolver, name, prefix string) ([]string, string) {
	txt, err := res.LookupTXT(ctx, name)
	if err != nil {
		var de *net.DNSError
		if errors.As(err, &de) && de.IsNotFound {
			return nil, "missing"
		}
		return nil, "error"
	}
	var out []string
	for _, t := range txt {
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(t)), prefix) {
			out = append(out, strings.TrimSpace(t))
		}
	}
	if len(out) == 0 {
		return nil, "missing"
	}
	return out, ""
}

const dnsFailed = "Opzoeken lukte niet (geen antwoord van DNS). Probeer het later opnieuw."

func checkSPF(ctx context.Context, res txtResolver, domain string) domainCheck {
	c := domainCheck{Kind: "spf"}
	recs, fail := lookup(ctx, res, domain, "v=spf1")
	switch {
	case fail == "error":
		c.State, c.Note = "error", dnsFailed
	case fail != "":
		c.State, c.Note = "missing", "Geen SPF-record voor "+domain+". Zonder SPF belanden mails vaker in de spam. Je mailprovider zegt welk record je in de DNS zet."
	case len(recs) > 1:
		c.State, c.Record, c.Note = "warn", strings.Join(recs, " | "), "Meer dan één SPF-record: dan telt geen van beide. Voeg ze samen tot één."
	default:
		c.Record = recs[0]
		all := ""
		for _, f := range strings.Fields(strings.ToLower(recs[0])) {
			if strings.HasSuffix(f, "all") && len(f) <= 4 {
				all = f
			}
		}
		switch all {
		case "-all", "~all":
			c.State, c.Note = "ok", "SPF staat. Controleer dat je mailserver (die van je provider) erin genoemd wordt."
		case "+all", "all":
			c.State, c.Note = "warn", "SPF staat open voor iedereen (+all): elke server mag namens je domein mailen. Gebruik ~all of -all."
		default:
			c.State, c.Note = "warn", "SPF staat, maar eindigt niet op ~all of -all, dus het zegt weinig. Je mailprovider weet het juiste record."
		}
	}
	return c
}

func checkDMARC(ctx context.Context, res txtResolver, domain string) domainCheck {
	c := domainCheck{Kind: "dmarc"}
	recs, fail := lookup(ctx, res, "_dmarc."+domain, "v=dmarc1")
	switch {
	case fail == "error":
		c.State, c.Note = "error", dnsFailed
	case fail != "":
		c.State, c.Note = "missing", "Geen DMARC-record (_dmarc."+domain+"). Grote mailproviders willen er een; begin met v=DMARC1; p=none."
	case len(recs) > 1:
		c.State, c.Record, c.Note = "warn", strings.Join(recs, " | "), "Meer dan één DMARC-record: dan telt geen van beide. Houd er één."
	default:
		c.Record = recs[0]
		policy := ""
		for _, part := range strings.Split(recs[0], ";") {
			if k, v, ok := strings.Cut(strings.TrimSpace(part), "="); ok && strings.EqualFold(strings.TrimSpace(k), "p") {
				policy = strings.ToLower(strings.TrimSpace(v))
			}
		}
		switch policy {
		case "quarantine", "reject":
			c.State, c.Note = "ok", "DMARC staat (p="+policy+")."
		case "none":
			c.State, c.Note = "ok", "DMARC staat op p=none: ontvangers rapporteren alleen. Dat is genoeg om te bezorgen."
		default:
			c.State, c.Note = "warn", "DMARC-record zonder geldige p= (none, quarantine of reject)."
		}
	}
	return c
}

func checkDKIM(ctx context.Context, res txtResolver, domain, sel string) domainCheck {
	c := domainCheck{Kind: "dkim"}
	name := sel + "._domainkey." + domain
	txt, err := res.LookupTXT(ctx, name)
	if err != nil {
		var de *net.DNSError
		if errors.As(err, &de) && de.IsNotFound {
			c.State, c.Note = "missing", "Geen DKIM-sleutel op "+name+". Klopt de selector? Je mailprovider noemt hem."
		} else {
			c.State, c.Note = "error", dnsFailed
		}
		return c
	}
	rec := strings.TrimSpace(strings.Join(txt, ""))
	key := ""
	for _, part := range strings.Split(rec, ";") {
		if k, v, ok := strings.Cut(strings.TrimSpace(part), "="); ok && strings.TrimSpace(k) == "p" {
			key = strings.TrimSpace(v)
		}
	}
	switch {
	case !strings.Contains(rec, "p="):
		c.State, c.Note = "missing", "Op "+name+" staat geen DKIM-sleutel. Klopt de selector?"
	case key == "":
		c.State, c.Record, c.Note = "warn", clip(rec, 80), "De DKIM-sleutel op "+name+" is ingetrokken (lege p=)."
	default:
		c.State, c.Record, c.Note = "ok", clip(rec, 80), "DKIM-sleutel gevonden voor selector "+sel+"."
	}
	return c
}

package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Hosten voor andere bands (E50, DESIGN §6.4; Beheer → Plannen): what a
// place that hosts bands (a rehearsal complex, a pop centre, a school)
// needs beside the plans themselves.
//
//	GET /api/admin/usage?month=YYYY-MM[&band=N]   usage per band for the month (store/usage.go)
//	GET /api/admin/hosting/template?kind=terms|dpa&lang=nl|en[&band=N]
//	                                              a template filled from this server: {text, open, file}
//
// The templates are filled on every read from what the server knows (the
// operator's name and contact, the public address, where it runs from the
// Beheerderskaart, the band and its plan, the services that are switched
// on, the machines and their owners); what it does not know stays a
// [[fill-in]]. They are marked as templates, not legal advice, and nothing
// of them is kept: a document made last month does not follow a service
// switched on since, so the card says to make a new one then.

func (s *server) hostingRoutes(h map[string]http.HandlerFunc) {
	h["GET /api/admin/usage"] = s.adminUsage
	h["GET /api/admin/hosting/template"] = s.adminHostingTemplate
}

type usageOut struct {
	store.UsageMonth
	Bands []store.HostedUsage `json:"bands"`
}

func (s *server) adminUsage(w http.ResponseWriter, r *http.Request) {
	m, err := s.st.MonthOf(r.URL.Query().Get("month"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	var band int64
	if v := r.URL.Query().Get("band"); v != "" {
		if band, err = strconv.ParseInt(v, 10, 64); err != nil || band <= 0 {
			writeErr(w, http.StatusBadRequest, "bad band")
			return
		}
	}
	bands, err := s.st.HostedUsage(r.Context(), m, band)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no such band")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, usageOut{m, bands})
}

// hostingFacts is what the templates are filled with.
type hostingFacts struct {
	Operator, Contact, Address, Where string
	Band, Plan, PlanDesc              string
	Limits                            []string
	Processors                        []string
	Shutdown                          string
	Date                              string
}

var monthNames = map[string][]string{
	"nl": {"januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"},
	"en": {"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"},
}

func longDate(lang string, t time.Time) string {
	return fmt.Sprintf("%d %s %d", t.Day(), monthNames[lang][t.Month()-1], t.Year())
}

// hostingWords: the few generated phrases per language.
var hostingWords = map[string]map[string]string{
	"nl": {
		"members": "leden: tot %d", "storage": "opslag (opnames, partijen, foto's en video's): %s", "media": "waarvan foto's en video's: %s",
		"live": "live uitzenden: %d uur per maand", "fw": "video bij Frameworks: %d GB", "nolimit": "geen eigen limiet van het plan; de grenzen van de server gelden",
		"host": "de hosting van de server: %s", "hostOpen": "de hosting van de server: [[hostingbedrijf en land, of: bij de beheerder thuis]]",
		"fw2":     "Frameworks (%s): video's en live-uitzendingen van de band, onder willekeurige namen, zonder namen, titels of songtekst",
		"mail":    "de e-mailserver %s: e-mailadressen van leden die e-mail aanzetten, met korte meldingen zonder songtekst of berichttekst",
		"push":    "de pushdiensten van de browsermakers (Google, Mozilla, Apple, Microsoft): versleutelde meldingen voor leden die meldingen op een apparaat aanzetten",
		"s3":      "een S3-opslag ([[bedrijf en land]]): bestanden van opnames, foto's en video's, zonder namen of titels",
		"machine": "de machine %s van %s: %s, zonder namen, titels, songtekst of ledengegevens", "machineOwner": "[[eigenaar]]",
		"duties": "bestanden of bewerkingen",
	},
	"en": {
		"members": "members: up to %d", "storage": "storage (recordings, parts, photos and videos): %s", "media": "of which photos and videos: %s",
		"live": "live streaming: %d hours a month", "fw": "video at Frameworks: %d GB", "nolimit": "no limit of its own; the server's limits apply",
		"host": "hosting of the server: %s", "hostOpen": "hosting of the server: [[hosting company and country, or: at the operator's home]]",
		"fw2":     "Frameworks (%s): the band's videos and live streams, under random names, without names, titles or lyrics",
		"mail":    "the mail server %s: e-mail addresses of members who turn e-mail on, with short notices without lyrics or message text",
		"push":    "the push services of the browser makers (Google, Mozilla, Apple, Microsoft): encrypted notices for members who turn notices on for a device",
		"s3":      "an S3 store ([[company and country]]): files of recordings, photos and videos, without names or titles",
		"machine": "the machine %s of %s: %s, without names, titles, lyrics or member data", "machineOwner": "[[owner]]",
		"duties": "files or processing",
	},
}

func mb(n int64) string {
	if n >= 1024 && n%1024 == 0 {
		return fmt.Sprintf("%d GB", n/1024)
	}
	return fmt.Sprintf("%d MB", n)
}

func (s *server) hostingFacts(ctx context.Context, lang string, band int64) (hostingFacts, error) {
	w := hostingWords[lang]
	a := s.st.About(ctx)
	f := hostingFacts{Operator: a.OperatorName, Contact: a.OperatorContact, Date: longDate(lang, s.now().In(time.Local))}
	if s.rp != nil {
		f.Address = s.rp.Origin
	}
	card, err := s.st.AdminCard(ctx)
	if err != nil {
		return f, err
	}
	for _, v := range card.Fields {
		if v.Key == "host" {
			f.Where = v.Value
		}
	}
	if band != 0 {
		l, err := s.st.BandLimits(ctx, band)
		if err != nil {
			return f, err
		}
		if f.Band, err = s.st.BandNameOf(ctx, band); err != nil {
			return f, err
		}
		p := l.Plan
		f.Plan, f.PlanDesc = p.Label, p.Description
		if p.MaxMembers > 0 {
			f.Limits = append(f.Limits, fmt.Sprintf(w["members"], p.MaxMembers))
		}
		if p.StorageMB > 0 {
			f.Limits = append(f.Limits, fmt.Sprintf(w["storage"], mb(p.StorageMB)))
		}
		if p.MediaMB > 0 {
			f.Limits = append(f.Limits, fmt.Sprintf(w["media"], mb(p.MediaMB)))
		}
		if p.Live && p.LiveHours > 0 {
			f.Limits = append(f.Limits, fmt.Sprintf(w["live"], p.LiveHours))
		}
		if p.FrameworksGB > 0 {
			f.Limits = append(f.Limits, fmt.Sprintf(w["fw"], p.FrameworksGB))
		}
		if len(f.Limits) == 0 {
			f.Limits = []string{w["nolimit"]}
		}
	}
	// Who else gets the band's personal data, as switched on now.
	if f.Where != "" {
		f.Processors = append(f.Processors, fmt.Sprintf(w["host"], f.Where))
	} else {
		f.Processors = append(f.Processors, w["hostOpen"])
	}
	if cfg, e := s.st.Frameworks(ctx); e == nil && cfg.On {
		host := cfg.Endpoint
		if i := strings.Index(host, "://"); i >= 0 {
			host = host[i+3:]
		}
		f.Processors = append(f.Processors, fmt.Sprintf(w["fw2"], strings.TrimRight(host, "/")))
	}
	if s.mail != nil {
		if st, ready := s.mail.ready(ctx); ready {
			f.Processors = append(f.Processors, fmt.Sprintf(w["mail"], st.Host))
		}
	}
	if !s.st.PushOff(ctx) {
		f.Processors = append(f.Processors, w["push"])
	}
	if _, ok := s.remote.(*recstore.S3); ok {
		f.Processors = append(f.Processors, w["s3"])
	}
	for _, m := range card.Machines {
		owner := m.Owner.Value
		if owner == "" {
			owner = w["machineOwner"]
		}
		if m.Duties > 0 {
			f.Processors = append(f.Processors, fmt.Sprintf(w["machine"], m.Name, owner, w["duties"]))
		}
	}
	f.Shutdown = a.ShutdownTerms
	if f.Shutdown == "" && lang == "nl" {
		f.Shutdown = store.DefaultShutdown
	}
	return f, nil
}

// fill: a value, or the fill-in the operator writes themselves.
func fillIn(v, open string) string {
	if strings.TrimSpace(v) == "" {
		return "[[" + open + "]]"
	}
	return v
}

func bullets(items []string, empty string) string {
	if len(items) == 0 {
		return "- " + empty
	}
	return "- " + strings.Join(items, "\n- ")
}

func (s *server) adminHostingTemplate(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	kind, lang := q.Get("kind"), q.Get("lang")
	if lang == "" {
		lang = "nl"
	}
	if (kind != "terms" && kind != "dpa") || (lang != "nl" && lang != "en") {
		writeErr(w, http.StatusBadRequest, "kind terms|dpa, lang nl|en")
		return
	}
	var band int64
	if v := q.Get("band"); v != "" {
		var err error
		if band, err = strconv.ParseInt(v, 10, 64); err != nil || band <= 0 {
			writeErr(w, http.StatusBadRequest, "bad band")
			return
		}
	}
	f, err := s.hostingFacts(r.Context(), lang, band)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no such band")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	text := hostingTemplate(kind, lang, f, s.backupTruth(r.Context()).Configured)
	name := map[string]string{"terms-nl": "voorwaarden", "terms-en": "terms", "dpa-nl": "verwerkersovereenkomst", "dpa-en": "processing-agreement"}[kind+"-"+lang]
	if f.Band != "" {
		name += "-" + slugish(f.Band)
	}
	writeJSON(w, http.StatusOK, map[string]any{"kind": kind, "lang": lang, "text": text, "open": strings.Count(text, "[["), "file": name + ".txt",
		"operator_missing": strings.TrimSpace(f.Operator) == "" || strings.TrimSpace(f.Contact) == "", "where_missing": f.Where == ""})
}

// slugish: a band name fit for a file name.
func slugish(v string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(v) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case b.Len() > 0 && !strings.HasSuffix(b.String(), "-"):
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-")
}

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Over Akkoord and the broadcast bar (docs/UX.md §4k): who runs this server,
// the Steun links, the shutdown terms on Onze afspraken, and one server-wide
// message. All live in server_settings; /beheer and `akkoord admin notice`
// change them, and each change is in the audit log.

const (
	keyOperatorName    = "operator_name"
	keyOperatorContact = "operator_contact"
	keySupportMode     = "support_mode"  // "" (the project's links) | hidden | custom
	keySupportLinks    = "support_links" // JSON [{label, url}] for custom
	keyShutdownTerms   = "shutdown_terms"
	keyNoticeMsg       = "notice_msg"
	keyNoticeUntil     = "notice_until"

	SupportDefault = ""
	SupportHidden  = "hidden"
	SupportCustom  = "custom"
)

// SupportLink is one Steun Akkoord link.
type SupportLink struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

// DefaultSupport are the project's own channels (FUNDING.yml).
var DefaultSupport = []SupportLink{
	{Label: "GitHub Sponsors", URL: "https://github.com/sponsors/stronk-dev"},
	{Label: "Liberapay", URL: "https://liberapay.com/stronk-dev"},
}

// DefaultShutdown is the Als het stopt text until the operator writes their own.
const DefaultShutdown = `Als deze server ooit stopt, beloven we dit:
- Je hoort het minstens 3 maanden van tevoren, hier in de app.
- Niets wordt zomaar verwijderd: de server gaat eerst op alleen-lezen. Lezen, spelen en downloaden blijven werken.
- Tot de laatste dag kun je alles van je band downloaden: liedjes, opnames en foto's.
- Akkoord is vrij van rechten. Je kunt het zelf draaien, of een andere server vragen jullie band op te nemen.`

// About is what the operator sets for Over Akkoord and Onze afspraken.
type About struct {
	OperatorName    string `json:"operator_name"`
	OperatorContact string `json:"operator_contact"`
	SupportMode     string `json:"support_mode"`
	SupportLinks    []SupportLink `json:"support_links"`
	ShutdownTerms   string `json:"shutdown_terms"` // "" = DefaultShutdown
}

func (s *Store) About(ctx context.Context) About {
	a := About{
		OperatorName:    s.Setting(ctx, keyOperatorName),
		OperatorContact: s.Setting(ctx, keyOperatorContact),
		SupportMode:     s.Setting(ctx, keySupportMode),
		ShutdownTerms:   s.Setting(ctx, keyShutdownTerms),
		SupportLinks:    []SupportLink{},
	}
	if v := s.Setting(ctx, keySupportLinks); v != "" {
		json.Unmarshal([]byte(v), &a.SupportLinks)
	}
	return a
}

// Support is the links Over Akkoord shows (none when hidden).
func (a About) Support() []SupportLink {
	switch a.SupportMode {
	case SupportHidden:
		return []SupportLink{}
	case SupportCustom:
		return a.SupportLinks
	}
	return DefaultSupport
}

// Shutdown is the Als het stopt text in effect.
func (a About) Shutdown() string {
	if strings.TrimSpace(a.ShutdownTerms) == "" {
		return DefaultShutdown
	}
	return a.ShutdownTerms
}

// SetAbout saves the operator's settings (cleaned by the caller); links must
// be http(s) and at most 4.
func (s *Store) SetAbout(ctx context.Context, actor Actor, a About) error {
	switch a.SupportMode {
	case SupportDefault, SupportHidden, SupportCustom:
	default:
		return fmt.Errorf("support_mode must be \"\", hidden or custom")
	}
	if len(a.SupportLinks) > 4 {
		return fmt.Errorf("at most 4 support links – fewer, please")
	}
	links := []SupportLink{}
	for _, l := range a.SupportLinks {
		if l.Label == "" && l.URL == "" {
			continue
		}
		u, err := url.Parse(l.URL)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || l.Label == "" {
			return fmt.Errorf("a support link must be a name and an http(s) address")
		}
		links = append(links, l)
	}
	if a.SupportMode == SupportCustom && len(links) == 0 {
		return fmt.Errorf("custom support must be at least one link")
	}
	if strings.TrimSpace(a.ShutdownTerms) == strings.TrimSpace(DefaultShutdown) {
		a.ShutdownTerms = "" // unchanged: keep following the default
	}
	lj, _ := json.Marshal(links)
	return s.tx(ctx, func(tx *sql.Tx) error {
		for k, v := range map[string]string{keyOperatorName: a.OperatorName, keyOperatorContact: a.OperatorContact,
			keySupportMode: a.SupportMode, keySupportLinks: string(lj), keyShutdownTerms: a.ShutdownTerms} {
			if err := s.setSetting(ctx, tx, k, v); err != nil {
				return err
			}
		}
		mode := a.SupportMode
		if mode == "" {
			mode = "standaard"
		}
		return s.logTx(ctx, tx, actor, "about", a.OperatorName, "steun: "+mode)
	})
}

// Broadcast is the server-wide message (the bar on every page), if any.
type Broadcast struct {
	Message string `json:"message"`
	Until   int64  `json:"until,omitempty"` // unix seconds; 0: until taken away
}

// Broadcast returns the current message; an expired one is none.
func (s *Store) Broadcast(ctx context.Context) *Broadcast {
	msg := s.Setting(ctx, keyNoticeMsg)
	if msg == "" {
		return nil
	}
	until, _ := strconv.ParseInt(s.Setting(ctx, keyNoticeUntil), 10, 64)
	if until > 0 && until <= time.Now().Unix() {
		return nil
	}
	return &Broadcast{Message: msg, Until: until}
}

// SetNotice sets (or with an empty message, clears) the server-wide message.
func (s *Store) SetNotice(ctx context.Context, actor Actor, msg string, until int64) error {
	if msg != "" && until != 0 && (until <= time.Now().Unix() || until > time.Now().AddDate(1, 0, 0).Unix()) {
		return fmt.Errorf("the end time must be in the coming year")
	}
	if msg == "" {
		until = 0
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyNoticeMsg, msg); err != nil {
			return err
		}
		if err := s.setSetting(ctx, tx, keyNoticeUntil, strconv.FormatInt(until, 10)); err != nil {
			return err
		}
		action := "notice"
		if msg == "" {
			action = "notice_clear"
		}
		return s.logTx(ctx, tx, actor, action, "", msg)
	})
}

// NoticeStamp changes whenever the message does (the live watcher compares it).
func (s *Store) NoticeStamp(ctx context.Context) string {
	return s.Setting(ctx, keyNoticeMsg) + "\x00" + s.Setting(ctx, keyNoticeUntil)
}

package store

import (
	"context"
	"database/sql"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Abuse defences (Beheer → Bewaken → Afgeweerd; band leader's decisions,
// 27 Dec 2026): three switches, off by default (the daily download of the
// disposable-mail lists, the daily download of the Tor exit list, the MX
// check of a typed address), the admin's allowed domains, and the hourly
// caps on mail strangers can cause (internal/server/mail.go). Bans,
// counts and the downloaded lists live in the server's memory only.
const (
	keyAbuseDisposable = "abuse_disposable_fetch"
	keyAbuseTor        = "abuse_tor_fetch"
	keyAbuseMX         = "abuse_mx"
	keyAbuseAllow      = "abuse_allow"
	keyMailPublic      = "mail_public_hourly"
	keyMailWorked      = "mail_worked_hourly"
)

// The hourly mail caps' defaults and bounds.
const (
	MailPublicHourly = 20
	MailWorkedHourly = 60
	MailPublicMin    = 5
	MailPublicMax    = 500
	MailWorkedMin    = 10
	MailWorkedMax    = 1000
	AbuseAllowMax    = 200
)

// AbuseSettings is what Beheer → Afgeweerd sets.
type AbuseSettings struct {
	DisposableFetch bool     `json:"disposable_fetch"`
	TorFetch        bool     `json:"tor_fetch"`
	MX              bool     `json:"mx"`
	Allow           []string `json:"allow"`
	PublicHourly    int      `json:"public_hourly"`
	WorkedHourly    int      `json:"worked_hourly"`
}

func (s *Store) Abuse(ctx context.Context) AbuseSettings {
	v := AbuseSettings{DisposableFetch: s.Setting(ctx, keyAbuseDisposable) == "on", TorFetch: s.Setting(ctx, keyAbuseTor) == "on",
		MX: s.Setting(ctx, keyAbuseMX) == "on", Allow: []string{},
		PublicHourly: s.intSetting(ctx, keyMailPublic, MailPublicHourly), WorkedHourly: s.intSetting(ctx, keyMailWorked, MailWorkedHourly)}
	for _, d := range strings.Split(s.Setting(ctx, keyAbuseAllow), "\n") {
		if d = strings.TrimSpace(d); d != "" {
			v.Allow = append(v.Allow, d)
		}
	}
	return v
}

// AbuseAllow is the admin's allowed domains alone (every public form reads it).
func (s *Store) AbuseAllow(ctx context.Context) []string { return s.Abuse(ctx).Allow }

// MailCaps are the hourly caps on mail strangers can cause.
func (s *Store) MailCaps(ctx context.Context) (public, worked int) {
	return s.intSetting(ctx, keyMailPublic, MailPublicHourly), s.intSetting(ctx, keyMailWorked, MailWorkedHourly)
}

var allowDomain = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)

// CleanAllow normalises the allowed domains: lower case, without "@" or
// dots around them, valid names only, no repeats. ok is false when one is
// not a domain or there are too many.
func CleanAllow(in []string) ([]string, bool) {
	out := []string{}
	for _, d := range in {
		d = strings.Trim(strings.ToLower(strings.TrimSpace(d)), ".@")
		if d == "" {
			continue
		}
		if !allowDomain.MatchString(d) || len(d) > 253 {
			return nil, false
		}
		if !slices.Contains(out, d) {
			out = append(out, d)
		}
	}
	return out, len(out) <= AbuseAllowMax
}

// SetAbuse stores the settings and logs each change (switches, the number of
// allowed domains, the caps; never an address).
func (s *Store) SetAbuse(ctx context.Context, a Actor, v AbuseSettings) error {
	old := s.Abuse(ctx)
	onoff := map[bool]string{true: "on", false: "off"}
	return s.tx(ctx, func(tx *sql.Tx) error {
		set := func(key, val, action, detail string, changed bool) error {
			if !changed {
				return nil
			}
			if err := s.setSetting(ctx, tx, key, val); err != nil {
				return err
			}
			return s.logTx(ctx, tx, a, action, detail, "")
		}
		if err := set(keyAbuseDisposable, onoff[v.DisposableFetch], "abuse_disposable_fetch", onoff[v.DisposableFetch], v.DisposableFetch != old.DisposableFetch); err != nil {
			return err
		}
		if err := set(keyAbuseTor, onoff[v.TorFetch], "abuse_tor_fetch", onoff[v.TorFetch], v.TorFetch != old.TorFetch); err != nil {
			return err
		}
		if err := set(keyAbuseMX, onoff[v.MX], "abuse_mx", onoff[v.MX], v.MX != old.MX); err != nil {
			return err
		}
		if err := set(keyAbuseAllow, strings.Join(v.Allow, "\n"), "abuse_allow", strconv.Itoa(len(v.Allow)), !slices.Equal(v.Allow, old.Allow)); err != nil {
			return err
		}
		if err := set(keyMailPublic, strconv.Itoa(v.PublicHourly), "mail_public_hourly", strconv.Itoa(v.PublicHourly), v.PublicHourly != old.PublicHourly); err != nil {
			return err
		}
		return set(keyMailWorked, strconv.Itoa(v.WorkedHourly), "mail_worked_hourly", strconv.Itoa(v.WorkedHourly), v.WorkedHourly != old.WorkedHourly)
	})
}

// LogAbuseLift records that an admin lifted a ban, without the address.
func (s *Store) LogAbuseLift(ctx context.Context, a Actor, reason string) error {
	return s.logTx(ctx, nil, a, "abuse_lift", reason, "")
}

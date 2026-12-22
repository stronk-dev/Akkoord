package store

import (
	"context"
	"database/sql"
	"strconv"
)

// The optional version check (Beheer → Bewaken, `akkoord admin set
// version_check on|off`): off unless an admin switches it on. Only its
// last outcome is kept, and switching it off forgets that too.
const (
	keyVersionCheck   = "version_check"
	keyVersionNewest  = "version_check_newest"
	keyVersionTried   = "version_check_tried"
	keyVersionOK      = "version_check_ok"
	keyVersionCause   = "version_check_cause"
	keyVersionCauseAt = "version_check_cause_host"
)

// VersionCheck is the switch and the last outcome.
type VersionCheck struct {
	On bool `json:"on"`
	// Newest is the newest release tag the fixed host named at OK.
	Newest string `json:"newest,omitempty"`
	// Tried is the last attempt, OK the last answer that named a tag
	// (Unix seconds; 0: never).
	Tried int64 `json:"tried,omitempty"`
	OK    int64 `json:"ok,omitempty"`
	// Cause is why the last attempt failed (netcheck causes), "" when it
	// succeeded; Host is the host it concerns.
	Cause string `json:"cause,omitempty"`
	Host  string `json:"host,omitempty"`
}

func (s *Store) VersionCheckOn(ctx context.Context) bool {
	return s.Setting(ctx, keyVersionCheck) == "on"
}

func (s *Store) VersionCheckState(ctx context.Context) VersionCheck {
	n := func(k string) int64 { v, _ := strconv.ParseInt(s.Setting(ctx, k), 10, 64); return v }
	return VersionCheck{On: s.VersionCheckOn(ctx), Newest: s.Setting(ctx, keyVersionNewest), Tried: n(keyVersionTried), OK: n(keyVersionOK),
		Cause: s.Setting(ctx, keyVersionCause), Host: s.Setting(ctx, keyVersionCauseAt)}
}

// SetVersionCheck switches the check; off forgets the last outcome.
func (s *Store) SetVersionCheck(ctx context.Context, a Actor, on bool) error {
	v := map[bool]string{true: "on", false: "off"}[on]
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyVersionCheck, v); err != nil {
			return err
		}
		if !on {
			if _, err := tx.ExecContext(ctx, `DELETE FROM server_settings WHERE key IN (?,?,?,?,?)`,
				keyVersionNewest, keyVersionTried, keyVersionOK, keyVersionCause, keyVersionCauseAt); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "version_check", v, "")
	})
}

// RecordVersionCheck keeps one attempt's outcome, only while the check is
// still on (an admin may switch it off while a request runs). A failure
// keeps the last tag and the time it was named.
func (s *Store) RecordVersionCheck(ctx context.Context, at int64, newest, cause, host string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var v string
		tx.QueryRowContext(ctx, `SELECT value FROM server_settings WHERE key=?`, keyVersionCheck).Scan(&v)
		if v != "on" {
			return nil
		}
		set := map[string]string{keyVersionTried: strconv.FormatInt(at, 10), keyVersionCause: cause, keyVersionCauseAt: host}
		if cause == "" {
			set[keyVersionNewest], set[keyVersionOK] = newest, strconv.FormatInt(at, 10)
		}
		for k, val := range set {
			if err := s.setSetting(ctx, tx, k, val); err != nil {
				return err
			}
		}
		return nil
	})
}

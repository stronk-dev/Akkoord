package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// This deliberately contains no person, band, content, or session identifier.
// A CLI process cannot inspect in-memory stage leases. It must see a recent
// heartbeat from the running app for this exact offer before it can proceed.
const updateSignal = "installation_activity"

type updatePulse struct {
	Plan           string
	Seen, Starting int64
	Active, Reason string
}

func readPulse(ctx context.Context, q queryer) (updatePulse, error) {
	var p updatePulse
	var str string
	err := q.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key=?", updateSignal).Scan(&str)
	if errors.Is(err, sql.ErrNoRows) {
		return p, nil
	}
	if err == nil {
		err = json.Unmarshal([]byte(str), &p)
	}
	return p, err
}

func updateActivity(ctx context.Context, q queryer, local time.Time, plan string) string {
	p, err := readPulse(ctx, q)
	now := local.Unix()
	if err != nil || p.Plan != plan || p.Seen > now || now-p.Seen > 30 {
		return "unknown"
	}
	if p.Starting > now {
		return p.Reason
	}
	if p.Active != "" {
		return p.Active
	}
	// Day-only and late gigs need the same protection. Include six hours
	// either side of the gig day in the operator's chosen time zone.
	var why string
	err = q.QueryRowContext(ctx, `SELECT CASE
 WHEN EXISTS(SELECT 1 FROM events WHERE day BETWEEN ? AND ? AND kind='optreden' AND state IN ('bevestigd','optie')) THEN 'gig'
 WHEN EXISTS(SELECT 1 FROM live_streams WHERE state!='ended')
 OR EXISTS(SELECT 1 FROM recordings r JOIN capture_requests c ON c.recording_id=r.id WHERE r.state='uploading') THEN 'recording'
 WHEN EXISTS(SELECT 1 FROM recordings WHERE state='uploading')
 OR EXISTS(SELECT 1 FROM media WHERE state='uploading')
 OR EXISTS(SELECT 1 FROM card_recordings WHERE state='uploading') THEN 'upload'
 WHEN EXISTS(SELECT 1 FROM jobs WHERE state='leased')
 OR EXISTS(SELECT 1 FROM db_backup_requests WHERE state='queued') THEN 'work'
 ELSE '' END`, local.Add(-6*time.Hour).Format(time.DateOnly), local.Add(6*time.Hour).Format(time.DateOnly)).Scan(&why)
	if err != nil {
		return "unknown"
	}
	return why
}

// The normal operator notice tick refreshes the pulse only for an open
// offer. No background task, remote service or browser polling is needed.
func (s *Store) UpdatePulse(ctx context.Context, active func() string) error {
	u, err := readUpdate(ctx, s.DB)
	if err != nil || u.Plan == "" || u.Offer.Expires <= s.clock() {
		return err
	}
	open := false
	for _, r := range u.Results {
		if r.State == "pending" {
			open = true
			break
		}
	}
	if !open {
		return nil
	}
	// Sample after reading the plan, without holding the SQLite writer while
	// taking any in-memory locks. A concurrent admission sets Starting too.
	state := active()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	p, err := readPulse(ctx, tx)
	if err != nil {
		return err
	}
	p.Seen, p.Active, p.Plan = s.clock(), state, u.Plan
	b, _ := json.Marshal(p)
	if err = s.setSetting(ctx, tx, updateSignal, string(b)); err != nil {
		return err
	}
	return tx.Commit()
}

// Admission and final authorization serialize on SQLite's writer. An activity
// that wins first cancels the tentative reservation. After confirmation the
// operator has 20 seconds to begin switching, then starts are possible again.
func (s *Store) AdmitActivity(ctx context.Context, reason string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	u, err := readUpdate(ctx, tx)
	if err != nil || u.Plan == "" {
		return err
	}
	now := s.clock()
	if u.Confirmed > 0 && now < u.Confirmed+switchSeconds {
		return ErrUpdateBusy
	}
	if u.Offer.Expires <= now {
		return nil
	}
	if u.Token != "" && u.Confirmed == 0 {
		u.clear()
		if err = s.saveUpdate(ctx, tx, CLI, &u, "defer"); err != nil {
			return err
		}
	}
	p, err := readPulse(ctx, tx)
	if err != nil {
		return err
	}
	// Cover the time between admission and the next observation of the
	// session or upload. Do not refresh Seen: only the app heartbeat may.
	if p.Starting < now+35 || p.Reason != reason {
		p.Starting, p.Reason = now+40, reason
		b, _ := json.Marshal(p)
		if err = s.setSetting(ctx, tx, updateSignal, string(b)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// A reservation drains existing work by holding off new leases on all lanes.
func updateDraining(ctx context.Context, tx *sql.Tx, now int64) (bool, error) {
	u, err := readUpdate(ctx, tx)

	return u.Token != "" && (u.Confirmed == 0 && u.Reserved+reserveSeconds > now || u.Confirmed > 0 && u.Confirmed+switchSeconds > now), err
}

// Removing an admin grant also removes the local designation. Re-granting
// administrator access alone must never reactivate update permission.
func (s *Store) revokeUpdater(ctx context.Context, tx *sql.Tx, a Actor, id int64) error {
	u, err := readUpdate(ctx, tx)
	if err != nil || u.Operator != id {
		return err
	}
	u.Operator, u.Policy.Auto, u.Approval = 0, false, ""
	if u.Confirmed == 0 {
		u.clear()
	}
	return s.saveUpdate(ctx, tx, a, &u, "designation_removed")
}

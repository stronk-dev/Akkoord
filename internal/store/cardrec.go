package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// A musician's own recordings on the Muzikantkaart (DESIGN §7.0.5, U71):
// solo or practice recordings that belong to the account, never to a band.
// Private until the person chooses one as "Zo klinkt het"; the server then
// plays it to whoever may see the card. Deleting the account deletes them;
// deleting the card keeps them.

// CardRecording is one of them.
type CardRecording struct {
	ID       int64           `json:"id"`
	Account  int64           `json:"-"`
	Name     string          `json:"name"`
	Ext      string          `json:"-"`
	Mime     string          `json:"-"`
	Size     int64           `json:"size"`
	Received int64           `json:"received"`
	State    string          `json:"state"` // uploading | ready
	Duration float64         `json:"duration"`
	Peaks    json.RawMessage `json:"peaks"`
	Proxy    string          `json:"-"`
	Derived  bool            `json:"-"`
	Created  int64           `json:"created"`
	// Its copy under the recordings data class (DESIGN §9).
	Key, Target, Digest string `json:"-"`
	Local, Remote       bool   `json:"-"`
}

// ErrCardQuota: the account's own recordings would pass its quota.
var ErrCardQuota = errors.New("card recordings quota")

// CardQuotaSetting is the server setting with the quota per account in MB.
const CardQuotaSetting = "card_quota_mb"

// CardQuotaDefault is the quota per account when the setting is absent.
const CardQuotaDefault = 200 << 20

const cardRecCols = `id, account_id, name, ext, mime, size, received, state, duration, peaks_json, proxy, derived, created_at, object_key, target, digest, local_ok, remote_ok`

func scanCardRec(sc interface{ Scan(...any) error }) (CardRecording, error) {
	var c CardRecording
	var peaks string
	err := sc.Scan(&c.ID, &c.Account, &c.Name, &c.Ext, &c.Mime, &c.Size, &c.Received, &c.State, &c.Duration, &peaks, &c.Proxy, &c.Derived, &c.Created,
		&c.Key, &c.Target, &c.Digest, &c.Local, &c.Remote)
	c.Peaks = json.RawMessage(peaks)
	return c, err
}

// CardQuota is the quota per account in bytes.
func (s *Store) CardQuota(ctx context.Context) int64 {
	var mb int64
	if err := s.DB.QueryRowContext(ctx, `SELECT CAST(value AS INTEGER) FROM server_settings WHERE key = ?`, CardQuotaSetting).Scan(&mb); err == nil && mb > 0 {
		return mb << 20
	}
	return CardQuotaDefault
}

// CardRecordingsUsed is the bytes acct's own recordings take (declared
// sizes, uploads in progress included).
func (s *Store) CardRecordingsUsed(ctx context.Context, acct int64) int64 {
	var n int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(size), 0) FROM card_recordings WHERE account_id = ?`, acct).Scan(&n)
	return n
}

// CreateCardRecording starts an upload of size bytes for acct, refused with
// ErrCardQuota when it would pass quota.
func (s *Store) CreateCardRecording(ctx context.Context, acct int64, name string, size, quota int64) (CardRecording, error) {
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var used int64
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(sum(size), 0) FROM card_recordings WHERE account_id = ?`, acct).Scan(&used); err != nil {
			return err
		}
		if used+size > quota {
			return ErrCardQuota
		}
		t := nowMS()
		return tx.QueryRowContext(ctx, `INSERT INTO card_recordings(account_id, name, size, created_at, updated_at) VALUES (?,?,?,?,?) RETURNING id`, acct, name, size, t, t).Scan(&id)
	})
	if err != nil {
		return CardRecording{}, err
	}
	return s.CardRecording(ctx, id)
}

// CardRecording returns one by id (ErrNotFound when gone).
func (s *Store) CardRecording(ctx context.Context, id int64) (CardRecording, error) {
	c, err := scanCardRec(s.DB.QueryRowContext(ctx, `SELECT `+cardRecCols+` FROM card_recordings WHERE kind='audio' AND id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

// CardRecordings lists acct's own recordings, newest first.
func (s *Store) CardRecordings(ctx context.Context, acct int64) ([]CardRecording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+cardRecCols+` FROM card_recordings WHERE kind='audio' AND account_id = ? ORDER BY id DESC`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CardRecording{}
	for rows.Next() {
		c, err := scanCardRec(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// CardRecordingIDs: every card recording id (for the file sweep).
func (s *Store) CardRecordingIDs(ctx context.Context) (map[int64]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM card_recordings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// CardRecordingsUnderived: ready recordings the server has not worked on.
func (s *Store) CardRecordingsUnderived(ctx context.Context) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM card_recordings WHERE kind='audio' AND state = 'ready' AND derived = 0 ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		out = append(out, id)
	}
	return out, rows.Err()
}

func (s *Store) cardRecExec(ctx context.Context, q string, args ...any) error {
	_, err := s.DB.ExecContext(ctx, q, args...)
	return err
}

// SetCardRecordingType stores the container sniffed from the first bytes.
func (s *Store) SetCardRecordingType(ctx context.Context, id int64, ext, mime string) error {
	return s.cardRecExec(ctx, `UPDATE card_recordings SET ext = ?, mime = ?, updated_at = ? WHERE id = ?`, ext, mime, nowMS(), id)
}

// SetCardReceived stores the contiguous bytes on disk.
func (s *Store) SetCardReceived(ctx context.Context, id, n int64) error {
	return s.cardRecExec(ctx, `UPDATE card_recordings SET received = ?, updated_at = ? WHERE id = ? AND received < ?`, n, nowMS(), id, n)
}

// SetCardRecordingSize shrinks the declared size to what was received.
func (s *Store) SetCardRecordingSize(ctx context.Context, id, size int64) error {
	return s.cardRecExec(ctx, `UPDATE card_recordings SET size = ?, updated_at = ? WHERE id = ?`, size, nowMS(), id)
}

// CompleteCardRecording marks the upload done, with the browser's duration
// and waveform when it sent them (the server's own measure replaces them).
func (s *Store) CompleteCardRecording(ctx context.Context, id int64, duration float64, peaks json.RawMessage) error {
	if len(peaks) == 0 {
		peaks = json.RawMessage("[]")
	}
	return s.cardRecExec(ctx, `UPDATE card_recordings SET state = 'ready', duration = ?, peaks_json = ?, updated_at = ? WHERE id = ? AND state = 'uploading'`, duration, string(peaks), nowMS(), id)
}

// SetCardDerived stores what the server made: a measured duration and
// waveform (kept when zero or empty) and the listening copy.
func (s *Store) SetCardDerived(ctx context.Context, id int64, duration float64, peaks json.RawMessage, proxy string) error {
	return s.cardRecExec(ctx, `UPDATE card_recordings SET duration = CASE WHEN ?1 > 0 THEN ?1 ELSE duration END,
		peaks_json = CASE WHEN ?2 != '' THEN ?2 ELSE peaks_json END, proxy = ?3, derived = 1, updated_at = ?4 WHERE id = ?5`,
		duration, string(peaks), proxy, nowMS(), id)
}

// SetCardCopy stores the state of its copy under the recordings data class.
func (s *Store) SetCardCopy(ctx context.Context, c CardRecording) error {
	return s.cardRecExec(ctx, `UPDATE card_recordings SET object_key = ?, target = ?, digest = ?, local_ok = ?, remote_ok = ?, updated_at = ? WHERE id = ?`,
		c.Key, c.Target, c.Digest, c.Local, c.Remote, nowMS(), c.ID)
}

// RenameCardRecording renames one of acct's own.
func (s *Store) RenameCardRecording(ctx context.Context, acct, id int64, name string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE card_recordings SET name = ?, updated_at = ? WHERE id = ? AND account_id = ?`, name, nowMS(), id, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// retireCardCopies leaves a tombstone in recording_copies for every remote
// copy of the matching card recordings, so the retirement sweep deletes
// the object on its target (DESIGN §9), then deletes the rows.
func retireCardCopies(ctx context.Context, tx *sql.Tx, where string, args ...any) error {
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO recording_copies(object_key, workspace_id, recording_id, target, digest, local_ok, s3_ok, sweep_at)
		SELECT object_key, 0, NULL, target, digest, 0, remote_ok, unixepoch() FROM card_recordings WHERE object_key != '' AND `+where, args...); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM card_recordings WHERE `+where, args...)
	return err
}

// DeleteCardRecording deletes one of acct's own (ErrNotFound when it is
// not theirs). The caller removes the local files.
func (s *Store) DeleteCardRecording(ctx context.Context, acct, id int64) (CardRecording, error) {
	c, err := s.CardRecording(ctx, id)
	if err != nil || c.Account != acct {
		return CardRecording{}, ErrNotFound
	}
	return c, s.tx(ctx, func(tx *sql.Tx) error {
		return retireCardCopies(ctx, tx, `id = ?`, id)
	})
}

// DeleteAbandonedCardUploads drops uploads that stopped before ms.
func (s *Store) DeleteAbandonedCardUploads(ctx context.Context, before int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		return retireCardCopies(ctx, tx, `kind='audio' AND state = 'uploading' AND updated_at < ?`, before)
	})
}

// DeleteCard deletes acct's Muzikantkaart. The person's own recordings
// belong to the account, not to the card: they stay, private again (Zo
// klinkt het went with the card), and a new card may choose one again. A
// new card starts empty and off.
func (s *Store) DeleteCard(ctx context.Context, acct int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM musician_cards WHERE account_id = ?`, acct)
	return err
}

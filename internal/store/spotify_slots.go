package store

import (
	"context"
	"database/sql"
	"time"
)

// SpotifySlot holds only the address sealed for this account, never the clear
// text. The request id also serves as the version in both completion paths.
type SpotifySlot struct {
	ID, Account int64
	Name        string
	Address     []byte `json:"-"`
}

func (s *Store) SpotifySlotID(ctx context.Context, account int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT id FROM spotify_slots WHERE account_id=?`, account).Scan(&id)
	return id
}

func (s *Store) SpotifySlots(ctx context.Context) ([]SpotifySlot, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,account_id,name,address_ct FROM spotify_slots ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SpotifySlot
	for rows.Next() {
		var slot SpotifySlot
		if err := rows.Scan(&slot.ID, &slot.Account, &slot.Name, &slot.Address); err != nil {
			return nil, err
		}
		out = append(out, slot)
	}
	return out, rows.Err()
}

// RequestSpotifySlot delivers a bell entry to each current admin in the
// same transaction. The submitted address is never part of a notice.
func (s *Store) RequestSpotifySlot(ctx context.Context, account int64, name string, sealed []byte, config string) (int64, []int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO spotify_slots(account_id,name,address_ct)
 SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM accounts WHERE id=?1 AND deleted_at IS NULL)
 AND EXISTS(SELECT 1 FROM server_settings WHERE key='spotify_link' AND value=?4)
 AND NOT EXISTS(SELECT 1 FROM provider_links WHERE account_id=?1 AND provider='spotify' AND refresh_ct IS NOT NULL AND expires_at>?5)
 ON CONFLICT(account_id) DO NOTHING RETURNING id`, account, name, sealed, config, time.Now().Unix()).Scan(&id)
	if err == sql.ErrNoRows {
		return 0, nil, ErrStale
	}
	if err != nil {
		return 0, nil, err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM scene_notices WHERE kind='spotify' AND account_id=?`, account); err != nil {
		return 0, nil, err
	}
	rows, err := tx.QueryContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,band_name,about_account,created_at)
 SELECT id,'server','spotify',?,?,? FROM accounts WHERE admin_at IS NOT NULL AND deleted_at IS NULL RETURNING account_id`, name, account, nowMS())
	if err != nil {
		return 0, nil, err
	}
	var admins []int64
	for rows.Next() {
		var a int64
		if err = rows.Scan(&a); err != nil {
			rows.Close()
			return 0, nil, err
		}
		admins = append(admins, a)
	}
	if err = rows.Err(); err != nil {
		return 0, nil, err
	}
	if len(admins) == 0 {
		return 0, nil, ErrNotFound
	}
	if err = tx.Commit(); err != nil {
		return 0, nil, err
	}
	for _, a := range admins {
		s.noticed(a, 0, 0)
	}
	return id, admins, nil
}

func (s *Store) WithdrawSpotifySlot(ctx context.Context, account, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM spotify_slots WHERE account_id=? AND id=?`, account, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// FinishSpotifySlot deletes the pending address before telling the requester.
// A stale operator page cannot complete a withdrawn or replaced request.
func (s *Store) FinishSpotifySlot(ctx context.Context, admin, id int64) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var account int64
	err = tx.QueryRowContext(ctx, `DELETE FROM spotify_slots WHERE id=?
 AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND admin_at IS NOT NULL) RETURNING account_id`, id, admin).Scan(&account)
	if err == sql.ErrNoRows {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,created_at) VALUES(?,'spotify','ready',?)`, account, nowMS()); err != nil {
		return 0, err
	}
	return account, tx.Commit()
}

// FinishAllSpotifySlots completes every open request at once (the Spotify
// app moved to Business: nobody needs a place on its user list). Each
// address goes before its asker is told they can link.
func (s *Store) FinishAllSpotifySlots(ctx context.Context) ([]int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `DELETE FROM spotify_slots RETURNING account_id`)
	if err != nil {
		return nil, err
	}
	var accts []int64
	for rows.Next() {
		var a int64
		if err = rows.Scan(&a); err != nil {
			rows.Close()
			return nil, err
		}
		accts = append(accts, a)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	for _, a := range accts {
		if _, err = tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,created_at) VALUES(?,'spotify','ready',?)`, a, nowMS()); err != nil {
			return nil, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	for _, a := range accts {
		s.noticed(a, 0, 0)
	}
	return accts, nil
}

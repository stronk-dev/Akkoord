package store

import "context"

// AccountStorage: the bytes of the account's own recordings and photos and
// videos in the bands it is in now and without a band (Ik → Overzicht,
// *Opslag*), and how much
// of that is still private: a recording only its uploader hears, or media
// still in the uploader's own tray. Derived files count as the band's quota
// counts them (BandStorage).
func (s *Store) AccountStorage(ctx context.Context, acct int64) (total, private int64, err error) {
	const mine = `(SELECT id FROM members WHERE account_id = ? AND removed_at IS NULL)`
	var rt, rp, mt, mp int64
	if err = s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(size), 0), coalesce(sum(CASE WHEN visibility = 'private' THEN size ELSE 0 END), 0)
		FROM recordings WHERE uploaded_by IN `+mine, acct).Scan(&rt, &rp); err != nil {
		return
	}
	if err = s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(max(bytes, size)), 0), coalesce(sum(CASE WHEN shared_at IS NULL THEN max(bytes, size) ELSE 0 END), 0)
		FROM media WHERE uploader_id IN `+mine, acct).Scan(&mt, &mp); err != nil {
		return
	}
	// Recordings and media without a band are the account's own and private (ownrec.go).
	o, err := s.OwnTotals(ctx, acct)
	if err != nil {
		return
	}
	return rt + mt + o.Bytes, rp + mp + o.Bytes, nil
}

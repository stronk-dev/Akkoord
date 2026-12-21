package store

import "context"

// Unix milliseconds, independent of the current seekable window.
type LiveMoment struct {
	From int64 `json:"from"`
	To   int64 `json:"to"`
}

func (s *Store) SaveLiveMoment(ctx context.Context, id, account int64, m LiveMoment) error {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO live_moments(stream_id,account_id,from_ms,to_ms)
 SELECT id,?2,?3,?4 FROM live_streams WHERE id=?1 AND record AND state='live' AND
 started_at>0 AND ?3>=started_at*1000 AND ?4>=?3 AND ?4<=?5 AND
 (SELECT count(*) FROM live_moments WHERE stream_id=?1 AND account_id=?2 AND (from_ms=to_ms)=(?3=?4))<50
 ON CONFLICT DO NOTHING`, id, account, m.From, m.To, s.clock()*1000+999)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrBadChoice
	}
	return err
}
func (s *Store) LiveMoments(ctx context.Context, id, account int64) ([]LiveMoment, error) {
	rows, err := s.DB.QueryContext(ctx, "SELECT from_ms,to_ms FROM live_moments WHERE stream_id=? AND account_id=? ORDER BY from_ms", id, account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []LiveMoment{}
	for rows.Next() {
		var m LiveMoment
		if err = rows.Scan(&m.From, &m.To); err != nil {
			return nil, err
		}
		list = append(list, m)
	}
	return list, rows.Err()
}

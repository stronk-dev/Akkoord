package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
)

// The code issuer's display name is neither unique nor proof of ownership.
const machineReader = "machine_status:"

func (s *Store) MachineReader(ctx context.Context, id string) int64 {
	n, _ := strconv.ParseInt(s.Setting(ctx, machineReader+id), 10, 64)
	return n
}

func (s *Store) SetMachineReader(ctx context.Context, a Actor, id string, rev, account int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if id == AppMachine {
		return ErrBuiltin
	}
	if account != 0 {
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE id=? AND deleted_at IS NULL)`, account).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrNotFound
		}
	}
	var name string
	err = tx.QueryRowContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id=? AND rev=? AND state='active' RETURNING name`, id, rev).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrStale
	}
	if err != nil {
		return err
	}
	if account == 0 {
		_, err = tx.ExecContext(ctx, "DELETE FROM server_settings WHERE key=?", machineReader+id)
	} else {
		err = s.setSetting(ctx, tx, machineReader+id, strconv.FormatInt(account, 10))
	}
	if err != nil {
		return err
	}
	if err := s.logTx(ctx, tx, a, "machine status", name, "account "+strconv.FormatInt(account, 10)); err != nil {
		return err
	}
	return tx.Commit()
}

type OwnMachine struct {
	Name    string  `json:"name"`
	Duties  int     `json:"duties"`
	Running int64   `json:"running"`
	Free    *uint64 `json:"free,omitempty"`
	CanStop bool    `json:"can_stop"`
}

func (s *Store) OwnMachines(ctx context.Context, account int64) (map[string]*OwnMachine, error) {
	if account <= 0 {
		return nil, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id,m.name,(SELECT count(*) FROM placement_machines WHERE machine_id=m.id),
 (SELECT min(CAST(json_extract(p.value,'$.free') AS INTEGER)) FROM json_each(m.offers_json,'$.pools') p WHERE json_extract(p.value,'$.ok') AND json_extract(p.value,'$.total')>0)
 FROM server_settings x JOIN machines m ON x.key=?1||m.id WHERE x.value=?2 AND m.state='active' AND m.transport!='builtin'`, machineReader, strconv.FormatInt(account, 10))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*OwnMachine{}
	for rows.Next() {
		var id string
		var v OwnMachine
		if err := rows.Scan(&id, &v.Name, &v.Duties, &v.Free); err != nil {
			return nil, err
		}
		out[id] = &v
	}
	return out, rows.Err()
}

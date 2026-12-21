package store

import (
	"context"
	"database/sql"
	"errors"
)

// MachineFolder records intent. A control report may acknowledge only the
// exact revision the machine acted on. Neither request nor ack needs a path.
type MachineFolder struct {
	Class     string `json:"class"`
	Space     string `json:"space"`
	BudgetMiB int64  `json:"budget_mib"`
	State     string `json:"state"`
	Empty     bool   `json:"empty"`
	Rev       int64  `json:"rev"`
}

func (s *Store) MachineFolders(ctx context.Context, id string) ([]MachineFolder, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT class,space_id,budget_mib,state,empty,rev FROM machine_folders WHERE machine_id=? ORDER BY class`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MachineFolder
	for rows.Next() {
		var f MachineFolder
		if err := rows.Scan(&f.Class, &f.Space, &f.BudgetMiB, &f.State, &f.Empty, &f.Rev); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// SetMachineFolder uses the machine revision, just like changing a duty.
// Switching disks first requires a confirmed removal on the old disk.
func (s *Store) SetMachineFolder(ctx context.Context, a Actor, id string, f MachineFolder, remove bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var name string
		err := tx.QueryRowContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id=? AND rev=? AND state='active' AND transport='link' RETURNING name`, id, f.Rev).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		var result sql.Result
		if remove {
			result, err = tx.ExecContext(ctx, `UPDATE machine_folders SET state='removing',rev=? WHERE machine_id=? AND class=? AND space_id=? AND empty=1 AND state='ready'
 AND NOT EXISTS(SELECT 1 FROM placement_machines WHERE machine_id=? AND subject=?)`, f.Rev+1, id, f.Class, f.Space, id, "class:"+f.Class)
		} else {
			result, err = tx.ExecContext(ctx, `INSERT INTO machine_folders(machine_id,class,space_id,budget_mib,state,rev) VALUES(?,?,?,?,'pending',?)
 ON CONFLICT(machine_id,class) DO UPDATE SET budget_mib=excluded.budget_mib,rev=excluded.rev,state='pending',empty=0
 WHERE space_id=excluded.space_id AND state NOT IN ('removing','pending')`, id, f.Class, f.Space, f.BudgetMiB, f.Rev+1)
		}
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil {
			return err
		} else if n == 0 {
			return ErrStale
		}
		return s.logTx(ctx, tx, a, "machine folder "+f.Class, name, id)
	})
}

func (s *Store) AcknowledgeFolder(ctx context.Context, id string, f MachineFolder) (bool, error) {
	var result sql.Result
	var err error
	if f.State == "removed" {
		result, err = s.DB.ExecContext(ctx, `DELETE FROM machine_folders WHERE machine_id=? AND class=? AND rev=? AND state='removing'`, id, f.Class, f.Rev)
	} else {
		result, err = s.DB.ExecContext(ctx, `UPDATE machine_folders SET state=?,empty=? WHERE machine_id=? AND class=? AND rev=? AND (state!=? OR empty!=?)`, f.State, f.Empty, id, f.Class, f.Rev, f.State, f.Empty)
	}
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n > 0, err
}

package store

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
)

// ChainEntry is only for administrators. Rows are in tree order so a long
// chain can be rendered without a deeply nested document. Children of a
// deleted account retain their place, but the account has no actions.
type ChainEntry struct {
	ID          int64  `json:"id"`
	Parent      int64  `json:"parent,omitempty"`
	Name        string `json:"name"`
	Band        string `json:"band,omitempty"`
	BandInviter string `json:"band_inviter,omitempty"`
	Via         string `json:"via"`
	Created     int64  `json:"created"`
	Probation   int64  `json:"probation,omitempty"`
	Frozen      bool   `json:"frozen,omitempty"`
	Deleted     bool   `json:"deleted,omitempty"`
	Paused      bool   `json:"paused,omitempty"`
	Quota       int    `json:"quota"`
	Actions     int    `json:"actions"`
	Depth       int    `json:"depth"`
	Total       int    `json:"total"`
}

func (s *Store) InviteChain(ctx context.Context) ([]ChainEntry, error) {
	return s.inviteChain(ctx, s.DB)
}

func (s *Store) inviteChain(ctx context.Context, q queryer) ([]ChainEntry, error) {
	now := s.clock()
	rows, err := q.QueryContext(ctx, `WITH first_seat AS (
 SELECT account_id,min(id) AS seat FROM members WHERE account_id IS NOT NULL GROUP BY account_id
 )
 SELECT a.id, coalesce(a.invited_by,0), a.created_at, a.deleted_at IS NOT NULL,
 coalesce(nullif(m.display_name,''), nullif(c.name,''), nullif(a.username,''),''),
 coalesce(w.name,''),coalesce(b.display_name,''),
 CASE WHEN EXISTS(SELECT 1 FROM account_invites i WHERE i.used_by=a.id) THEN 'musician'
 WHEN a.invited_by IS NOT NULL OR (w.created_by_account=a.id AND EXISTS(SELECT 1 FROM band_requests r WHERE r.workspace_id=w.id AND r.state='used')) THEN 'request'
 WHEN m.id IS NOT NULL THEN 'band' ELSE 'admin' END,
 CASE WHEN a.probation_off IS NULL AND a.admin_at IS NULL AND a.created_at+?1>?2 THEN a.created_at+?1 ELSE 0 END,
 coalesce(a.frozen_until,0)>?2, a.invites_paused_at IS NOT NULL, coalesce(a.invite_quota,?3),
 (SELECT count(*) FROM mod_log l WHERE l.target_account=a.id AND l.action IN ('hide','freeze','readonly','remove'))
 FROM accounts a LEFT JOIN first_seat f ON f.account_id=a.id LEFT JOIN members m ON m.id=f.seat
 LEFT JOIN members b ON b.id=m.invited_by AND b.removed_at IS NULL
 LEFT JOIN workspaces w ON w.id=m.workspace_id LEFT JOIN musician_cards c ON c.account_id=a.id
 ORDER BY a.created_at,a.id`, ProbationDays*86400, now, AccountInviteQuota)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	children := map[int64][]ChainEntry{}
	for rows.Next() {
		var x ChainEntry
		if err := rows.Scan(&x.ID, &x.Parent, &x.Created, &x.Deleted, &x.Name, &x.Band, &x.BandInviter, &x.Via, &x.Probation, &x.Frozen, &x.Paused, &x.Quota, &x.Actions); err != nil {
			return nil, err
		}
		if x.Deleted {
			x.Name = ""
			x.Band = ""
			x.BandInviter = ""
		}
		children[x.Parent] = append(children[x.Parent], x)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	result := []ChainEntry{}
	var visit func(int64, int) int
	visit = func(id int64, depth int) int {
		total := 0
		for _, x := range children[id] {
			x.Depth = depth
			index := len(result)
			result = append(result, x)
			count := x.Actions + visit(x.ID, depth+1)
			result[index].Total = count
			total += count
		}
		return total
	}
	visit(0, 0)
	return result, nil
}

// InviteChange includes the value the admin saw. Freezing requires the
// exact list of people confirmed, including a root no longer on probation.
type InviteChange struct {
	Action   string  `json:"action"`
	Quota    *int    `json:"quota"`
	Previous *int    `json:"previous"`
	Accounts []int64 `json:"accounts"`
}

func (s *Store) ChangeInviteChain(ctx context.Context, a Actor, id int64, change InviteChange) ([]int64, error) {
	var changed, frozen []int64
	now := s.clock()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		chain, err := s.inviteChain(ctx, tx)
		if err != nil {
			return err
		}
		pos := slices.IndexFunc(chain, func(x ChainEntry) bool { return x.ID == id })
		if pos < 0 || chain[pos].Deleted {
			return ErrNotFound
		}
		root := chain[pos]
		log := func(x ChainEntry, action, reason string) error {
			_, err := tx.ExecContext(ctx, `INSERT INTO mod_log(at,actor,actor_name,action,target_account,target,reason) VALUES(?,?,?,?,?,?,?)`, now, nullable(a.Account), a.Name, action, x.ID, x.Name, reason)
			return err
		}
		paused := map[int64]bool{}
		byID := map[int64]ChainEntry{}
		for _, x := range chain {
			byID[x.ID] = x
		}
		pause := func(x ChainEntry, reason string) error {
			if x.ID == 0 || x.Deleted || x.Paused || paused[x.ID] {
				return nil
			}
			if _, err := tx.ExecContext(ctx, `UPDATE accounts SET invites_paused_at=? WHERE id=?`, now, x.ID); err != nil {
				return err
			}
			if err := log(x, "invites_paused", reason); err != nil {
				return err
			}
			changed = append(changed, x.ID)
			paused[x.ID] = true
			return s.AddAlert(ctx, tx, x.ID, "invites_paused", "", 0, "")
		}
		switch change.Action {
		case "pause":
			if root.Paused {
				return ErrStale
			}
			return pause(root, "door beheer")
		case "resume":
			if !root.Paused {
				return ErrStale
			}
			if _, err := tx.ExecContext(ctx, `UPDATE accounts SET invites_paused_at=NULL WHERE id=?`, id); err != nil {
				return err
			}
			if err := log(root, "invites_resumed", ""); err != nil {
				return err
			}
			changed = append(changed, id)
			return s.AddAlert(ctx, tx, id, "invites_resumed", "", 0, "")
		case "quota":
			if change.Quota == nil || *change.Quota < 0 || int64(*change.Quota) > 9007199254740991 {
				return ErrBadChoice
			}
			if change.Previous == nil || *change.Previous != root.Quota {
				return ErrStale
			}
			if _, err := tx.ExecContext(ctx, `UPDATE accounts SET invite_quota=? WHERE id=?`, *change.Quota, id); err != nil {
				return err
			}
			changed = append(changed, id)
			return log(root, "invite_quota", fmt.Sprintf("%d → %d", root.Quota, *change.Quota))
		case "freeze":
			for _, x := range chain[pos:] {
				if x.ID != id && x.Depth <= root.Depth {
					break
				}
				if x.Deleted || x.Frozen || x.ID != id && x.Probation == 0 {
					continue
				}
				frozen = append(frozen, x.ID)
			}
			if len(frozen) == 0 || !slices.Equal(frozen, change.Accounts) {
				return ErrStale
			}
			for _, acct := range frozen {
				x := byID[acct]
				if _, err := tx.ExecContext(ctx, `UPDATE accounts SET frozen_until=253402300799 WHERE id=?`, acct); err != nil {
					return err
				}
				if err := log(x, ModFreeze, "uitnodigingstak bevroren"); err != nil {
					return err
				}
				if err := s.AddAlert(ctx, tx, acct, "mod_action", "Beheer heeft berichten in gedeelde plekken bevroren tijdens controle van een uitnodigingsketen. Stuur beheer een bericht via Scene → Gids → Bands als je bezwaar hebt.", 0, ""); err != nil {
					return err
				}
				changed = append(changed, acct)
				if err := pause(byID[x.Parent], "maatregel bij een genodigde"); err != nil {
					return err
				}
			}
			return nil
		default:
			return ErrBadChoice
		}
	})
	if err != nil {
		return nil, err
	}
	for _, acct := range frozen {
		if err := s.checkInviteChain(ctx, a, acct); err != nil {
			return changed, err
		}
	}
	return changed, nil
}

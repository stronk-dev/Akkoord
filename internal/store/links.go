package store

import "context"

// Link identifies a revocable grant independently of its secret code.
type Link struct {
	Ref     string `json:"ref"`
	Kind    string `json:"kind"`
	Name    string `json:"name"`
	Creator string `json:"creator"`
	Created int64  `json:"created"`
	Expires int64  `json:"expires"`
	Uses    int    `json:"uses"`
	Held    bool   `json:"held,omitempty"` // an invite waiting for an admin (invite review)
}

func (s *Store) Links(ctx context.Context, m Member) ([]Link, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT i.ref,
 CASE WHEN i.member_id IS NOT NULL THEN 'device' WHEN i.personal_for<>'' THEN 'personal' WHEN i.approval=1 THEN 'invite' ELSE 'direct' END,
 i.personal_for,coalesce(c.display_name,''),i.created_at,coalesce(i.expires_at,0),i.uses,i.held
 FROM invites i LEFT JOIN members c ON i.created_by=c.id
 WHERE i.workspace_id=? AND (i.member_id IS NULL OR i.member_id=?) AND `+inviteAlive+`
 UNION ALL
 SELECT l.ref,'share',v.name,coalesce(c.display_name,''),l.created_at,coalesce(l.expires_at,0),0,0
 FROM share_links l JOIN voicing_sheets v ON v.id=l.target_id AND (v.workspace_id=l.workspace_id OR v.owner_account IS NOT NULL)
 LEFT JOIN members c ON c.id=l.created_by
 WHERE l.kind='voicing_sheet' AND l.workspace_id=? AND (v.owner_account IS NULL OR v.owner_account=?) AND (l.expires_at IS NULL OR l.expires_at>unixepoch())
 UNION ALL
 SELECT l.ref,'scat',s.title,coalesce(c.display_name,''),l.created_at,coalesce(l.expires_at,0),0,0
 FROM share_links l JOIN songs s ON s.id=l.target_id AND s.workspace_id=l.workspace_id AND s.deleted_at IS NULL
 LEFT JOIN members c ON c.id=l.created_by
 WHERE l.kind='song' AND l.rights='public-scat' AND l.workspace_id=? AND (l.expires_at IS NULL OR l.expires_at>unixepoch())
 UNION ALL
 SELECT l.ref,'set',sl.name,coalesce(c.display_name,''),l.created_at,coalesce(l.expires_at,0),0,0
 FROM share_links l JOIN setlists sl ON sl.id=l.target_id AND sl.workspace_id=l.workspace_id
 LEFT JOIN members c ON c.id=l.created_by
 WHERE l.kind='setlist' AND l.rights='public-scat' AND l.workspace_id=? AND (l.expires_at IS NULL OR l.expires_at>unixepoch())
 ORDER BY 5 DESC,1`, m.Workspace.ID, m.ID, m.Workspace.ID, m.Account, m.Workspace.ID, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Link{}
	for rows.Next() {
		var l Link
		if err := rows.Scan(&l.Ref, &l.Kind, &l.Name, &l.Creator, &l.Created, &l.Expires, &l.Uses, &l.Held); err != nil {
			return nil, err
		}
		list = append(list, l)
	}
	return list, rows.Err()
}

func (s *Store) Revoke(ctx context.Context, m Member, ref string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM invites WHERE ref=? AND workspace_id=? AND (member_id IS NULL OR member_id=?)`, ref, m.Workspace.ID, m.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return nil
	}
	res, err = s.DB.ExecContext(ctx, `DELETE FROM share_links WHERE ref=? AND workspace_id=? AND kind IN ('voicing_sheet','song','setlist')`, ref, m.Workspace.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

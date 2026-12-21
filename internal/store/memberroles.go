package store

import (
	"context"

	"slices"
)

type MemberRoles struct {
	Roles []string `json:"roles"`
	Usual []string `json:"usual"`
}

func emptyRoles() MemberRoles {
	return MemberRoles{Roles: []string{}, Usual: []string{}}
}

func (r *MemberRoles) addRole(role string, usual bool) {
	r.Roles = append(r.Roles, role)
	if usual {
		r.Usual = append(r.Usual, role)
	}
}

func memberRoles(ctx context.Context, db queryer, member int64) (MemberRoles, error) {
	out := emptyRoles()
	rows, err := db.QueryContext(ctx, `SELECT role, usual FROM member_roles WHERE member_id = ? ORDER BY role`, member)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var role string
		var usual bool
		if err := rows.Scan(&role, &usual); err != nil {
			return out, err
		}
		out.addRole(role, usual)
	}
	return out, rows.Err()
}

type RoleBase struct {
	Roles, Usual []string
}

// SetMemberRoles checks the caller's snapshot and updates both lists inside
// one immediate transaction. A nil usual list denotes a legacy client. It
// can add and remove roles but cannot change a retained role's status.
func (s *Store) SetMemberRoles(ctx context.Context, member int64, roles, usual []string, base *RoleBase) (MemberRoles, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return MemberRoles{}, err
	}
	defer tx.Rollback()
	cur, err := memberRoles(ctx, tx, member)
	if err != nil {
		return cur, err
	}
	if base != nil && (!slices.Equal(base.Roles, cur.Roles) || !slices.Equal(base.Usual, cur.Usual)) {
		return cur, ErrStale
	}
	for _, role := range cur.Roles {
		if !slices.Contains(roles, role) {
			if _, err := tx.ExecContext(ctx, `DELETE FROM member_roles WHERE member_id = ? AND role = ?`, member, role); err != nil {
				return cur, err
			}
		}
	}
	for _, role := range roles {
		if usual == nil && slices.Contains(cur.Roles, role) {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO member_roles(member_id, role, usual) VALUES (?,?,?)
 ON CONFLICT(member_id,role) DO UPDATE SET usual = excluded.usual`, member, role, usual == nil || slices.Contains(usual, role)); err != nil {
			return cur, err
		}
	}
	out, err := memberRoles(ctx, tx, member)
	if err != nil {
		return cur, err
	}
	out.Roles = roles // preserve the order expected by older clients
	return out, tx.Commit()
}

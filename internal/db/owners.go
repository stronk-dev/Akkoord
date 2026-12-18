package db

import (
	"context"
	"database/sql"
)

// OwnerColumn pairs a column naming the member ("hat") a person made a row
// as with the column naming that person's account (route C ownership,
// migration 0108). Triggers keep Account in step with Member while the
// member row exists; Account stays when the member row goes.
type OwnerColumn struct {
	Table   string
	Member  string
	Account string
}

// OwnerColumns are the person-made tables keyed on a band member, with the
// account column next to each member column.
var OwnerColumns = []OwnerColumn{
	{"messages", "author_id", "author_account"},
	{"message_reactions", "member_id", "account_id"},
	{"conversations", "created_by", "owner_account"},
	{"recordings", "uploaded_by", "owner_account"},
	{"media", "uploader_id", "owner_account"},
	{"revisions", "author_id", "author_account"},
	{"wbw_expenses", "payer", "payer_account"},
	{"wbw_expenses", "created_by", "created_account"},
	{"wbw_parts", "member_id", "account_id"},
	{"wbw_payments", "from_member", "from_account"},
	{"wbw_payments", "to_member", "to_account"},
	{"wbw_payments", "created_by", "created_account"},
	{"wbw_log", "by_member", "by_account"},
}

// MissingOwners counts, per "table.account", rows whose member column names
// a member with an account but whose account column is empty or differs.
// Empty means every listed table is complete.
func MissingOwners(ctx context.Context, q interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}) (map[string]int, error) {
	out := map[string]int{}
	for _, c := range OwnerColumns {
		var n int
		err := q.QueryRowContext(ctx, `SELECT count(*) FROM `+c.Table+` t JOIN members m ON m.id = t.`+c.Member+`
			WHERE m.account_id IS NOT NULL AND t.`+c.Account+` IS NOT m.account_id`).Scan(&n)
		if err != nil {
			return nil, err
		}
		if n > 0 {
			out[c.Table+"."+c.Account] = n
		}
	}
	return out, nil
}

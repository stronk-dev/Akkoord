package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

const AdminPageSize = 50

type AdminQuery struct {
	Page                    int
	Q, Category, Sort, Plan string
	Band, Account           int64
	BandName, AccountName   string
	MediaQuota              int64
	InactiveMonths          int // category inactive: this many months instead of the setting (CLI)
}
type AdminPage[T any] struct {
	Items []T `json:"items"`
	Total int `json:"total"`
	Page  int `json:"page"`
}

// Only preselected SQL fragments reach this function. Count and page use
// one read snapshot. Page zero is reserved for legacy CLI/list calls.
func readPage[T any](ctx context.Context, s *Store, query AdminQuery, selection, order string, args []any, scan func(*sql.Rows, *T) error) (AdminPage[T], error) {
	page := AdminPage[T]{Page: query.Page, Items: []T{}}
	if order == "" || query.Page < 0 {
		return page, ErrBadChoice
	}
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		sqlText := selection + " ORDER BY " + order
		if query.Page > 0 {
			if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM ("+selection+")", args...).Scan(&page.Total); err != nil {
				return err
			}
			page.Page = min(page.Page, max(1, (page.Total+AdminPageSize-1)/AdminPageSize))
			sqlText += " LIMIT ? OFFSET ?"
			args = append(args, AdminPageSize, (page.Page-1)*AdminPageSize)
		}
		rows, err := tx.QueryContext(ctx, sqlText, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var item T
			if err := scan(rows, &item); err != nil {
				return err
			}
			page.Items = append(page.Items, item)
		}
		return rows.Err()
	})
	if query.Page == 0 {
		page.Total = len(page.Items)
	}
	return page, err
}

const bandPageSQL = `SELECT id,name,slug,members,plan,allowed,status,status_reason,status_note,status_at,created_at,last_active,
 invite_review,cap_rev,cap_overrides,parts,video,alignment,live,rec,med,stems,rec+med+stems AS storage,plan_until,closes
 FROM (SELECT w.id,w.name,coalesce(w.slug,'') AS slug,
 (SELECT count(*) FROM members m WHERE m.workspace_id=w.id AND m.removed_at IS NULL) AS members,
 w.plan,w.allowed,w.status,w.status_reason,w.status_note,coalesce(w.status_at,0) AS status_at,w.created_at,
 coalesce((SELECT max(last_seen_at) FROM sessions WHERE last_ws=w.id),0) AS last_active,
 w.invite_review,w.cap_rev,w.cap_overrides,f.parts,f.video,f.alignment,f.live,
 coalesce((SELECT sum(size) FROM recordings WHERE workspace_id=w.id),0) AS rec,
 coalesce((SELECT sum(max(bytes,size)) FROM media WHERE workspace_id=w.id),0) AS med,
 coalesce((SELECT sum(bytes) FROM recording_parts WHERE workspace_id=w.id),0) AS stems,
 p.storage_mb*1048576 AS storage_limit,p.media_mb*1048576 AS media_limit,p.max_members,coalesce(w.plan_until,0) AS plan_until,
 coalesce((SELECT wipe_at*1000 FROM band_closures c WHERE c.workspace_id=w.id),0) AS closes
 FROM workspaces w JOIN plans p ON p.key=w.plan JOIN band_features f ON f.workspace_id=w.id
 WHERE (?1='' OR instr(lower(w.name),lower(?1)) OR instr(lower(w.slug),lower(?1)) OR CAST(w.id AS TEXT)=?1)
 AND (?2='' OR w.plan=?2) AND (?3=0 OR w.id=?3))
 WHERE `

func (s *Store) AdminBandsPage(ctx context.Context, q AdminQuery) (AdminPage[AdminBand], error) {
	order := map[string]string{"": "name COLLATE NOCASE,id", "name": "name COLLATE NOCASE,id", "activity": "last_active DESC,id", "size": "storage DESC,id", "newest": "created_at DESC,id DESC"}[q.Sort]
	filter := map[string]string{"": "1", "allowed": "allowed", "blocked": "NOT allowed", "active": "status='active'", "readonly": "status='readonly'", "grace": "status='grace'", "parts": "parts!='off'", "video": "video", "usage": `(
 (storage_limit>0 AND rec+med+stems>=storage_limit*0.8) OR
 (media_limit>0 AND med>=media_limit*0.8) OR (?4>0 AND med>=?4*0.8) OR
 (max_members>0 AND members>=max_members*0.8))`}[q.Category]
	if filter == "" {
		return AdminPage[AdminBand]{}, ErrBadChoice
	}
	args := []any{q.Q, q.Plan, q.Band}
	if q.Category == "usage" {
		args = append(args, q.MediaQuota)
	}
	page, err := readPage(ctx, s, q, bandPageSQL+filter, order, args, func(rows *sql.Rows, b *AdminBand) error {
		var raw string
		err := rows.Scan(&b.ID, &b.Name, &b.Slug, &b.Members, &b.Plan, &b.Allowed, &b.Status.State, &b.Status.Reason, &b.Status.Note, &b.Status.Since, &b.Created, &b.LastActive, &b.Review, &b.Rev, &raw, &b.Effective.Parts, &b.Effective.Video, &b.Effective.Alignment, &b.Effective.Live, &b.Recordings, &b.Media, &b.PartsBytes, &b.Storage, &b.PlanUntil, &b.Status.Closes)
		if err != nil {
			return err
		}
		return json.Unmarshal([]byte(raw), &b.Overrides)
	})
	if err != nil {
		return page, err
	}
	ids := make([]int64, len(page.Items))
	for i, b := range page.Items {
		ids[i] = b.ID
	}
	badges := s.BadgesOf(ctx, ids...)
	for i, b := range page.Items {
		page.Items[i].Badges = append([]Badge{}, badges[b.ID]...)
	}
	return page, nil
}
func (s *Store) AdminBandByID(ctx context.Context, id int64) (AdminBand, error) {
	if id <= 0 {
		return AdminBand{}, ErrNotFound
	}
	page, err := s.AdminBandsPage(ctx, AdminQuery{Band: id})
	if err != nil {
		return AdminBand{}, err
	}
	if len(page.Items) != 1 {
		return AdminBand{}, ErrNotFound
	}
	return page.Items[0], nil
}

type AdminMember struct {
	ID      int64  `json:"id"`
	Account int64  `json:"account"`
	Name    string `json:"name"`
	Tier    string `json:"tier"`
}

func (s *Store) AdminMembers(ctx context.Context, id int64) ([]AdminMember, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,coalesce(account_id,0),display_name,tier FROM members WHERE workspace_id=? AND removed_at IS NULL ORDER BY display_name COLLATE NOCASE,id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AdminMember{}
	for rows.Next() {
		var m AdminMember
		if err := rows.Scan(&m.ID, &m.Account, &m.Name, &m.Tier); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

const accountPageSQL = `SELECT a.id,coalesce(a.username,''),a.admin_at IS NOT NULL,a.created_at,a.password_hash IS NOT NULL,a.deleted_at IS NOT NULL,
 (SELECT count(*) FROM passkeys k WHERE k.account_id=a.id),` + lastActiveSQL + ` AS activity,
 coalesce((SELECT m.display_name FROM members m WHERE m.account_id=a.id AND m.removed_at IS NULL ORDER BY m.id LIMIT 1),'account '||a.id) AS name,
 (SELECT json_group_array(DISTINCT m.display_name ORDER BY m.id) FROM members m WHERE m.account_id=a.id AND m.removed_at IS NULL),
 (SELECT json_group_array(w.name ORDER BY m.id) FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.account_id=a.id AND m.removed_at IS NULL),
 coalesce((SELECT x.address FROM mail_addresses x WHERE x.account_id=a.id AND x.verified_at IS NOT NULL),'')
 FROM accounts a WHERE (?1='' OR instr(lower(a.username),lower(?1)) OR CAST(a.id AS TEXT)=?1 OR EXISTS(
 SELECT 1 FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.account_id=a.id AND m.removed_at IS NULL
 AND (instr(lower(w.name),lower(?1)) OR instr(lower(m.display_name),lower(?1)))))
 AND (?2=0 OR EXISTS(SELECT 1 FROM members m WHERE m.workspace_id=?2 AND m.account_id=a.id AND m.removed_at IS NULL))
 AND `

func (s *Store) AdminAccountsPage(ctx context.Context, q AdminQuery) (AdminPage[AccountInfo], error) {
	order := map[string]string{"": "a.admin_at IS NULL,name COLLATE NOCASE,a.id", "name": "name COLLATE NOCASE,a.id", "newest": "a.created_at DESC,a.id DESC", "activity": "activity DESC,a.id", "idle": "activity,a.id"}[q.Sort]
	filter := map[string]string{"": "1", "admin": "a.admin_at IS NOT NULL", "member": "a.admin_at IS NULL", "frozen": "a.frozen_until>?3", "mediator": "a.mediator_at IS NOT NULL", "probation": "a.admin_at IS NULL AND a.probation_off IS NULL AND a.created_at>?3",
		"inactive": "a.deleted_at IS NULL AND " + lastActiveSQL + "<?3"}[q.Category]
	if filter == "" {
		return AdminPage[AccountInfo]{}, ErrBadChoice
	}
	args := []any{q.Q, q.Band}
	if q.Category == "probation" {
		args = append(args, s.clock()-ProbationDays*86400)
	}
	if q.Category == "frozen" {
		args = append(args, s.clock())
	}
	if q.Category == "inactive" { // long-unused accounts (inactive.go)
		args = append(args, s.inactiveCutoff(ctx, q.InactiveMonths))
	}
	if q.Account != 0 {
		filter += " AND a.id=?"
		args = append(args, q.Account)
	}
	if q.BandName != "" {
		filter += " AND EXISTS (SELECT 1 FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.account_id=a.id AND m.removed_at IS NULL AND instr(lower(w.name),lower(?)))"
		args = append(args, q.BandName)
	}
	page, err := readPage(ctx, s, q, accountPageSQL+filter, order, args, func(rows *sql.Rows, a *AccountInfo) error {
		var names, bands string
		if err := rows.Scan(&a.ID, &a.Username, &a.Admin, &a.Created, &a.HasPassword, &a.Deleted, &a.Passkeys, &a.LastActive, &a.Name, &names, &bands, &a.Email); err != nil {
			return err
		}
		if err := json.Unmarshal([]byte(names), &a.Names); err != nil {
			return err
		}
		return json.Unmarshal([]byte(bands), &a.Bands)
	})
	if err != nil {
		return page, err
	}
	for i, item := range page.Items {
		t := s.TrustOf(ctx, item.ID)
		page.Items[i].Trust = &t
		page.Items[i].Mediator = s.IsMediator(ctx, item.ID)
		if q.Category == "inactive" { // what deleting would make read-only
			last, err := s.LastLidBands(ctx, item.ID)
			if err != nil {
				return page, err
			}
			for _, b := range last {
				page.Items[i].LastLid = append(page.Items[i].LastLid, b.Name)
			}
		}
	}
	return page, nil
}

// Preserve old rows, including CLI actions predating the dashboard.
// Band and account labels have stable numeric suffixes. Only recognise
// them on actions that actually use those labels.
const auditPageSQL = `SELECT id,at,actor_name,action,target,detail,category FROM (
 SELECT id,at,actor,actor_name,action,target,detail,0 AS subject,0 AS ws,
 CASE WHEN action IN ('admin_grant','admin_revoke','admin_claim_code','account_delete','account_delete_kin','account_delete_inactive','pause','unpause','access') OR action GLOB 'request_*' THEN 'access'
 WHEN action GLOB 'band_*' OR action IN ('storage','parts_policy') AND target!='0' THEN 'bands'
 WHEN action IN ('plan','plan_delete') THEN 'plans'
 WHEN action GLOB 'problem_*' OR action GLOB 'plein-*' THEN 'moderation' ELSE 'server' END AS category FROM admin_log
 UNION ALL SELECT -m.id,m.at,m.actor,m.actor_name,m.action,m.target,m.reason,m.target_account,r.target_band,'moderation'
 FROM mod_log m LEFT JOIN reports r ON r.id=m.report_id
 ) WHERE (?1='' OR instr(lower(actor_name||' '||action||' '||target||' '||detail),lower(?1)))
 AND (?2='' OR category=?2 OR ?2='cli' AND actor IS NULL AND actor_name='CLI')
 AND (?3=0 OR ws=?3 OR action GLOB 'band_*' AND target LIKE '% (band '||?3||')'
 OR action IN ('storage','parts_policy') AND target=CAST(?3 AS TEXT))
 AND (?4=0 OR actor=?4 OR subject=?4 OR action IN ('admin_grant','admin_revoke','account_delete','account_delete_kin','account_delete_inactive') AND target LIKE '% (account '||?4||')')
 AND (?5='' OR EXISTS (SELECT 1 FROM workspaces w WHERE instr(lower(w.name),lower(?5)) AND
 (ws=w.id OR action GLOB 'band_*' AND target LIKE '% (band '||w.id||')'
 OR action IN ('storage','parts_policy') AND target=CAST(w.id AS TEXT))))
 AND (?6='' OR instr(lower(actor_name),lower(?6)) OR EXISTS (
 SELECT 1 FROM accounts a WHERE (actor=a.id OR subject=a.id OR action IN ('admin_grant','admin_revoke','account_delete','account_delete_kin','account_delete_inactive') AND target LIKE '% (account '||a.id||')')
 AND (instr(lower(a.username),lower(?6)) OR EXISTS (
 SELECT 1 FROM members m WHERE m.account_id=a.id AND m.removed_at IS NULL AND instr(lower(m.display_name),lower(?6))))))`

func (s *Store) AdminLogPage(ctx context.Context, q AdminQuery) (AdminPage[LogEntry], error) {
	switch q.Category {
	case "", "access", "bands", "plans", "moderation", "server", "cli":
	default:
		return AdminPage[LogEntry]{}, ErrBadChoice
	}
	order := map[string]string{"": "at DESC,id DESC", "newest": "at DESC,id DESC", "oldest": "at,id"}[q.Sort]
	return readPage(ctx, s, q, auditPageSQL, order, []any{q.Q, q.Category, q.Band, q.Account, q.BandName, q.AccountName}, func(rows *sql.Rows, e *LogEntry) error {
		return rows.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.Detail, &e.Category)
	})
}

type ModerationEntry struct {
	ModEntry
	Category string `json:"category"`
	Plein    int64  `json:"plein,omitempty"`
	Snapshot string `json:"snapshot,omitempty"`
}

const moderationSQL = `SELECT * FROM (
 SELECT CASE WHEN action IN ('lift_probation','unfreeze','freeze') THEN 'accounts'
 WHEN action='readonly' THEN 'bands' WHEN action IN ('hide','dismiss') OR report_id IS NOT NULL THEN 'reports'
 ELSE 'other' END AS category,id,at,actor_name,action,target,coalesce(report_id,0),reason,0,'' FROM mod_log
 UNION ALL SELECT 'pleinen',l.id,CAST(l.at/1000 AS INTEGER),l.actor_name,l.action,p.title,0,l.reason,l.plein_id,l.snapshot
 FROM plein_log l JOIN pleinen p ON p.id=l.plein_id
 UNION ALL SELECT 'problems',id,at,actor_name,action,target,0,'',0,'' FROM admin_log WHERE action IN ('problem_done','problem_open')
 ) WHERE (?1='' OR instr(lower(actor_name||' '||action||' '||target||' '||reason),lower(?1))) AND (?2='' OR category=?2)`

func (s *Store) AdminModeration(ctx context.Context, q AdminQuery) (AdminPage[ModerationEntry], error) {
	switch q.Category {
	case "", "reports", "pleinen", "problems", "accounts", "bands", "other":
	default:
		return AdminPage[ModerationEntry]{}, ErrBadChoice
	}
	order := map[string]string{"": "at DESC,category,id DESC", "newest": "at DESC,category,id DESC", "oldest": "at,category,id"}[q.Sort]
	return readPage(ctx, s, q, moderationSQL, order, []any{q.Q, q.Category}, func(rows *sql.Rows, e *ModerationEntry) error {
		return rows.Scan(&e.Category, &e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.Report, &e.Reason, &e.Plein, &e.Snapshot)
	})
}

type AdminCounts struct{ Requests, Musicians, Reports, Held, Problems, Failed int }

func (s *Store) AdminCounts(ctx context.Context) (AdminCounts, error) {
	var c AdminCounts
	err := s.DB.QueryRowContext(ctx, `SELECT
 (SELECT count(*) FROM band_requests WHERE state='open' AND expires_at>?1),
 (SELECT count(*) FROM band_requests WHERE state='open' AND expires_at>?1 AND region<>''),
 (SELECT count(*) FROM reports r WHERE r.state='open' AND NOT `+pleinHandledSQL+`),
 (SELECT count(*) FROM invites i WHERE i.held=1 AND `+inviteAlive+`),
 (SELECT count(*) FROM problem_reports WHERE done_at IS NULL),
 (SELECT count(*) FROM jobs j WHERE state='failed' AND `+jobPermitted("j")+`)`, s.clock()).Scan(&c.Requests, &c.Musicians, &c.Reports, &c.Held, &c.Problems, &c.Failed)
	return c, err
}

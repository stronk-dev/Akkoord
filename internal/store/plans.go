package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Plans a band can see and grow out of (DESIGN §6.4). The operator sets
// plans, the default for new bands, a plan period and grace; Akkoord stores
// no price and no payment state.

const (
	keyDefaultPlan = "default_plan"
	keyPlanGrace   = "plan_grace_days"
	// BasePlan is the floor for automatic plan changes. It
	// always exists and can never be deleted.
	BasePlan = "basis"
	// DefaultGraceDays: how long a band keeps its plan after its end date.
	DefaultGraceDays = 14
)

// defaultPlanSQL picks the configured default plan for a new band, or
// basis when the setting is missing or names a plan that is gone.
const defaultPlanSQL = `coalesce((SELECT s.value FROM server_settings s JOIN plans p ON p.key=s.value WHERE s.key='default_plan'),'basis')`

// DefaultPlan is the plan new bands get.
func (s *Store) DefaultPlan(ctx context.Context) string {
	var key string
	if err := s.DB.QueryRowContext(ctx, `SELECT `+defaultPlanSQL).Scan(&key); err != nil {
		return BasePlan
	}
	return key
}

// PlanGraceDays: days between a plan's end date and the next lower plan.
func (s *Store) PlanGraceDays(ctx context.Context) int {
	return s.intSetting(ctx, keyPlanGrace, DefaultGraceDays)
}

// SetPlanDefaults sets the default plan for new bands and the grace days.
func (s *Store) SetPlanDefaults(ctx context.Context, a Actor, plan *string, grace *int) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if plan != nil {
			var ok bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM plans WHERE key=?)", *plan).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrPlan
			}
			if err := s.setSetting(ctx, tx, keyDefaultPlan, *plan); err != nil {
				return err
			}
			if err := s.logTx(ctx, tx, a, "set", keyDefaultPlan, *plan); err != nil {
				return err
			}
		}
		if grace != nil {
			if *grace < 0 || *grace > 365 {
				return fmt.Errorf("plan_grace_days must be 0–365")
			}
			if err := s.setSetting(ctx, tx, keyPlanGrace, strconv.Itoa(*grace)); err != nil {
				return err
			}
			return s.logTx(ctx, tx, a, "set", keyPlanGrace, strconv.Itoa(*grace))
		}
		return nil
	})
}

// SetPlanUntil sets or clears (nil) the end of a band's plan period. A new
// end in the future lifts a grace the period's end had started.
func (s *Store) SetPlanUntil(ctx context.Context, a Actor, ws int64, until *int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		name, err := s.bandName(ctx, tx, ws)
		if err != nil {
			return err
		}
		var v any
		detail := "geen einddatum"
		if until != nil {
			if *until <= 0 {
				return ErrPlan
			}
			v = *until
			detail = time.Unix(*until, 0).UTC().Format("2006-01-02")
		}
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET plan_until=? WHERE id=?`, v, ws); err != nil {
			return err
		}
		if until == nil || *until > s.clock() {
			if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status='active',status_reason='',status_note='',status_at=NULL
 WHERE id=? AND status='grace' AND status_reason='plan'`, ws); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "band_until", name, detail)
	})
}

// systemActor signs the plan period's automatic steps in the audit log.
var systemActor = Actor{Name: "Akkoord"}

// ExpirePlans moves bands along their plan period: at the end date the band
// enters grace (it keeps everything and is told); after the grace days it
// steps down one plan. Nothing is deleted or locked: over a limit only new
// growth stops, and export keeps working. Returns the bands that changed.
func (s *Store) ExpirePlans(ctx context.Context) ([]int64, error) {
	now := s.clock()
	grace := int64(s.PlanGraceDays(ctx)) * 86400
	rows, err := s.DB.QueryContext(ctx, `SELECT id,plan,plan_until,status FROM workspaces WHERE plan_until IS NOT NULL AND plan_until<=?`, now)
	if err != nil {
		return nil, err
	}
	type due struct {
		id, until   int64
		plan, state string
	}
	var all []due
	for rows.Next() {
		var d due
		if err := rows.Scan(&d.id, &d.plan, &d.until, &d.state); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var changed []int64
	for _, d := range all {
		switch {
		case d.plan == BasePlan || now >= d.until+grace:
			if err := s.fallBack(ctx, d.id, d.until); err != nil {
				return changed, err
			}
			changed = append(changed, d.id)
		case d.state == BandActive:
			if err := s.SetBandStatus(ctx, systemActor, d.id, BandStatus{State: BandGrace, Reason: ReasonPlan}); err != nil {
				return changed, err
			}
			changed = append(changed, d.id)
		}
	}
	return changed, nil
}

// The previous row in the operator's plan list, evaluated again at
// expiration so deleting or reordering a plan cannot leave a stale key.
func planBelow(ctx context.Context, q queryer, key string) (string, string, error) {
	var next, label string
	err := q.QueryRowContext(ctx, `SELECT p.key,p.label FROM plans p JOIN plans current ON current.key=?
        WHERE p.key='basis' OR (current.key!='basis' AND (p.plan_rank,p.key)<(current.plan_rank,current.key))
        ORDER BY p.key='basis',p.plan_rank DESC,p.key DESC LIMIT 1`, key).Scan(&next, &label)
	return next, label, err
}

// Claim the same period under the write lock. Revision, limits, grace
// and audit change together, and a concurrent renewal wins.
func (s *Store) fallBack(ctx context.Context, ws, until int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var plan string
		err := tx.QueryRowContext(ctx, `UPDATE workspaces SET plan_until=NULL WHERE id=? AND plan_until=? RETURNING plan`, ws, until).Scan(&plan)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		next, _, err := planBelow(ctx, tx, plan)
		if err != nil {
			return err
		}
		if plan != next {
			if err = s.setBandFeaturesTx(ctx, tx, systemActor, ws, &next, nil, nil); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status='active',status_reason='',status_note='',status_at=NULL
 WHERE id=? AND status='grace' AND status_reason='plan'`, ws); err != nil {
			return err
		}
		name, err := s.bandName(ctx, tx, ws)
		if err != nil {
			return err
		}
		if plan == BasePlan {
			return nil
		}
		return s.logTx(ctx, tx, systemActor, "plan_expired", name, plan+" → "+next)
	})
}

// ---------- what a band sees ----------

// PlanOffer is a plan a band may ask for.
type PlanOffer struct {
	Key         string `json:"key"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
}

// PlanRequest is a band's question to the operator for another plan.
type PlanRequest struct {
	ID           int64  `json:"id"`
	Band         int64  `json:"band"`
	BandName     string `json:"band_name,omitempty"`
	CurrentPlan  string `json:"current_plan,omitempty"`
	By           string `json:"by"`
	Plan         string `json:"plan"`
	PlanLabel    string `json:"plan_label"`
	Note         string `json:"note"`
	State        string `json:"state"`
	Created      int64  `json:"created"`
	DecidedBy    string `json:"decided_by,omitempty"`
	DecisionNote string `json:"decision_note,omitempty"`
	DecidedAt    int64  `json:"decided_at,omitempty"`
}

// BandPlan is what the band's lids see of their plan and use.
type BandPlan struct {
	Plan          PlanOffer    `json:"plan"`
	Until         int64        `json:"until,omitempty"`
	GraceUntil    int64        `json:"grace_until,omitempty"`
	Fallback      string       `json:"fallback"`
	FallbackLabel string       `json:"fallback_label"`
	Status        BandStatus   `json:"status"`
	Members       int          `json:"members"`
	MaxMembers    int          `json:"max_members"`
	Storage       int64        `json:"storage"`
	StorageMax    int64        `json:"storage_max"`
	Media         int64        `json:"media"`
	MediaMax      int64        `json:"media_max"`
	Features      Capabilities `json:"features"`
	MayInvite     bool         `json:"may_invite"`
	MayPublic     bool         `json:"may_public"`
	MaxFile       int64        `json:"max_file_mb"`
	Offers        []PlanOffer  `json:"offers"`
	Request       *PlanRequest `json:"request,omitempty"`
}

// BandPlanOf reads a band's plan, use against its limits, features and the
// plans it may ask for. mediaLimit is the server's own media quota.
func (s *Store) BandPlanOf(ctx context.Context, ws, mediaLimit int64) (BandPlan, error) {
	var v BandPlan
	l, err := s.BandLimits(ctx, ws)
	if err != nil {
		return v, err
	}
	v.Plan = PlanOffer{Key: l.Plan.Key, Label: l.Plan.Label, Description: l.Plan.Description}
	v.Status, v.Members, v.MaxMembers = l.Status, l.Members, l.Plan.MaxMembers
	v.MayInvite, v.MayPublic, v.MaxFile = l.Plan.MayInvite, l.Plan.MayPublic, l.Plan.MaxFileMB
	if v.Status.State == "" {
		v.Status.State = BandActive
	}
	var until sql.NullInt64
	if err := s.DB.QueryRowContext(ctx, `SELECT plan_until FROM workspaces WHERE id=?`, ws).Scan(&until); err != nil {
		return v, err
	}
	if until.Valid {
		v.Until = until.Int64
		v.GraceUntil = until.Int64 + int64(s.PlanGraceDays(ctx))*86400
	}
	v.Fallback, v.FallbackLabel, err = planBelow(ctx, s.DB, l.Plan.Key)
	if err != nil {
		return v, err
	}
	q, err := s.UploadQuota(ctx, ws, mediaLimit)
	if err != nil {
		return v, err
	}
	// The quota query skips counting when no limit applies; the band still
	// sees what it uses.
	v.Storage, v.StorageMax, v.MediaMax = s.BandStorage(ctx, ws), q.Limit, q.MediaLimit
	v.Media, _ = s.BandMediaBytes(ctx, ws)
	if v.Features, err = s.Features(ctx, ws); err != nil {
		return v, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT key,label,description FROM plans WHERE offered AND key!=? ORDER BY key=?2 DESC,plan_rank,key`, l.Plan.Key, BasePlan)
	if err != nil {
		return v, err
	}
	defer rows.Close()
	v.Offers = []PlanOffer{}
	for rows.Next() {
		var o PlanOffer
		if err := rows.Scan(&o.Key, &o.Label, &o.Description); err != nil {
			return v, err
		}
		v.Offers = append(v.Offers, o)
	}
	if err := rows.Err(); err != nil {
		return v, err
	}
	reqs, err := s.planRequests(ctx, `r.workspace_id=? ORDER BY r.id DESC LIMIT 1`, ws)
	if err == nil && len(reqs) == 1 {
		v.Request = &reqs[0]
	}
	return v, err
}

const planRequestSQL = `SELECT r.id,r.workspace_id,coalesce(w.name,''),coalesce(w.plan,''),r.by_name,r.plan_key,coalesce(p.label,r.plan_key),r.note,r.state,r.created_at,
 r.decided_by,r.decision_note,coalesce(r.decided_at,0)
 FROM plan_requests r JOIN workspaces w ON w.id=r.workspace_id LEFT JOIN plans p ON p.key=r.plan_key WHERE `

func (s *Store) planRequests(ctx context.Context, where string, args ...any) ([]PlanRequest, error) {
	rows, err := s.DB.QueryContext(ctx, planRequestSQL+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlanRequest{}
	for rows.Next() {
		var r PlanRequest
		if err := rows.Scan(&r.ID, &r.Band, &r.BandName, &r.CurrentPlan, &r.By, &r.Plan, &r.PlanLabel, &r.Note, &r.State, &r.Created,
			&r.DecidedBy, &r.DecisionNote, &r.DecidedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ErrPlanRequestOpen: the band already has an open request.
var ErrPlanRequestOpen = errors.New("a plan request is already open")

// RequestPlan files a band's request for an offered plan. Only a lid may
// ask (the route is lid-only); one request is open per band at a time.
func (s *Store) RequestPlan(ctx context.Context, m Member, plan, note string) (int64, error) {
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM plans p JOIN workspaces w ON w.id=? WHERE p.key=? AND p.offered AND p.key!=w.plan)`, m.Workspace.ID, plan).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrPlan
		}
		err := tx.QueryRowContext(ctx, `INSERT INTO plan_requests(workspace_id,member_id,by_name,plan_key,note,created_at) VALUES(?,?,?,?,?,?)
 ON CONFLICT DO NOTHING RETURNING id`, m.Workspace.ID, m.ID, m.DisplayName, plan, note, s.clock()).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrPlanRequestOpen
		}
		return err
	})
	return id, err
}

// WithdrawPlanRequest withdraws the band's open request.
func (s *Store) WithdrawPlanRequest(ctx context.Context, ws int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE plan_requests SET state='withdrawn',decided_at=? WHERE workspace_id=? AND state='open'`, s.clock(), ws)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// PlanRequests is the operator's queue: open requests first, then the
// latest decisions.
func (s *Store) PlanRequests(ctx context.Context) ([]PlanRequest, error) {
	return s.planRequests(ctx, `1 ORDER BY r.state='open' DESC, coalesce(r.decided_at,r.created_at) DESC, r.id DESC LIMIT 200`)
}

// OpenPlanRequests counts the requests waiting for the operator.
func (s *Store) OpenPlanRequests(ctx context.Context) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM plan_requests WHERE state='open'`).Scan(&n)
	return n
}

// DecidePlanRequest approves (the band gets the plan, with an optional new
// period end) or rejects an open request. Returns the band's id; the band's
// lids get a notice of the decision.
func (s *Store) DecidePlanRequest(ctx context.Context, a Actor, id int64, approve bool, note string, until *int64) (int64, error) {
	var ws int64
	var plan string
	state := "rejected"
	if approve {
		state = "approved"
	}
	err := s.DB.QueryRowContext(ctx, `UPDATE plan_requests SET state=?,decided_by=?,decision_note=?,decided_at=? WHERE id=? AND state='open'
 RETURNING workspace_id,plan_key`, state, a.Name, note, s.clock(), id).Scan(&ws, &plan)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	name, _ := s.bandName(ctx, s.DB, ws)
	what := state + ":" + strconv.FormatInt(id, 10)
	if !approve {
		s.notifyPlan(ctx, ws, what, "")
		return ws, s.logTx(ctx, nil, a, "plan_request", name, strings.TrimSpace("afgewezen: "+plan+" "+note))
	}
	if err := s.SetBandFeatures(ctx, a, ws, &plan, nil, nil); err != nil {
		// The plan may have gone meanwhile: reopen so nothing is lost.
		s.DB.ExecContext(ctx, `UPDATE plan_requests SET state='open',decided_by='',decision_note='',decided_at=NULL WHERE id=?`, id)
		return ws, err
	}
	if until != nil {
		if err := s.SetPlanUntil(ctx, a, ws, until); err != nil {
			return ws, err
		}
	}
	s.notifyPlan(ctx, ws, what, "")
	return ws, s.logTx(ctx, nil, a, "plan_request", name, "goedgekeurd: "+plan)
}

// ---------- plan notices ----------

// PlanNoticeDays: how long before a plan period ends the lids hear of it.
const PlanNoticeDays = 7

// notifyPlan gives every lid of band ws a plan notice (kind 'plan'). what
// is "approved:<request>", "rejected:<request>" or "ending:<plan_until>";
// a unique index keeps each one to a single notice per lid, so a tick that
// runs again (after a restart too) adds nothing. Returns who got one.
func (s *Store) notifyPlan(ctx context.Context, ws int64, what, day string) []int64 {
	rows, err := s.DB.QueryContext(ctx, `INSERT OR IGNORE INTO notices(member_id,kind,day,what,created_at)
 SELECT id,'plan',?,?,? FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier='lid' RETURNING member_id`, day, what, nowMS(), ws)
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		s.noticed(0, id, 0)
	}
	return ids
}

// currentPlanNotice fills in a plan notice for the bell: the plan a decided
// request asked for, or the last day of a period that ends. A reminder for
// an end date that was changed since says nothing any more.
func (s *Store) currentPlanNotice(ctx context.Context, ws int64, n *Notice) bool {
	what, ref, _ := strings.Cut(n.What, ":")
	id, err := strconv.ParseInt(ref, 10, 64)
	if err != nil {
		return false
	}
	n.What = what
	switch what {
	case "approved", "rejected":
		err = s.DB.QueryRowContext(ctx, `SELECT coalesce(p.label,r.plan_key) FROM plan_requests r LEFT JOIN plans p ON p.key=r.plan_key
 WHERE r.id=? AND r.workspace_id=? AND r.state=?`, id, ws, what).Scan(&n.PlanLabel)
		return err == nil
	case "ending":
		var cur bool
		err = s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM workspaces WHERE id=? AND plan_until=?)`, ws, id).Scan(&cur)
		return err == nil && cur
	}
	return false
}

// RemindPlanEnds tells the lids of every band whose plan period ends within
// PlanNoticeDays, once per end date (a renewal to a later date reminds
// again). Basis has nothing to fall back from. Returns who got a notice.
func (s *Store) RemindPlanEnds(ctx context.Context) ([]int64, error) {
	now := s.clock()
	rows, err := s.DB.QueryContext(ctx, `SELECT id,plan_until FROM workspaces WHERE plan_until IS NOT NULL AND plan_until>? AND plan_until<=? AND plan!=?`,
		now, now+PlanNoticeDays*86400, BasePlan)
	if err != nil {
		return nil, err
	}
	type due struct{ id, until int64 }
	var all []due
	for rows.Next() {
		var d due
		if err := rows.Scan(&d.id, &d.until); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []int64
	for _, d := range all {
		// The end is exclusive: the last day that counts is the day before.
		last := time.Unix(d.until-1, 0).Format(time.DateOnly)
		out = append(out, s.notifyPlan(ctx, d.id, "ending:"+strconv.FormatInt(d.until, 10), last)...)
	}
	return out, nil
}

// ---------- Partijen and storage ----------

// partsRoom keeps new separation work from starting while a band is at or
// over its storage limit: Partijen output counts against the same limit as
// recordings and media. A running job still finishes and installs.
func partsRoom(alias string) string {
	return fmt.Sprintf(`(%[1]s.kind!='parts' OR NOT EXISTS(SELECT 1 FROM workspaces w JOIN plans p ON p.key=w.plan
 WHERE w.id=%[1]s.workspace_id AND p.storage_mb>0 AND p.storage_mb*1048576<=
 coalesce((SELECT sum(size) FROM recordings WHERE workspace_id=w.id),0)+
 coalesce((SELECT sum(bytes) FROM recording_parts WHERE workspace_id=w.id),0)+
 coalesce((SELECT sum(max(bytes,size)) FROM media WHERE workspace_id=w.id),0)))`, alias)
}

// StorageFull: the band is at or over its plan's storage limit.
func (s *Store) StorageFull(ctx context.Context, ws int64) (bool, error) {
	q, err := s.UploadQuota(ctx, ws, 0)
	return q.Limit > 0 && q.Used >= q.Limit, err
}

package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// Verhuizen in the app (V15, product/V09/design.md §10, DESIGN §9f): a lid
// asks to move the band to another server (Band → Instellingen →
// Verhuizen), a second claimed lid confirms when the band has one, and the
// admin approves in Beheer. At the chosen moment the server fences and
// packs the band with the same code as `akkoord move-band offer`
// (server/moveapp.go). Before the fence any lid can cancel; after it a lid
// asks to stop and the admin confirms (the afbreking).

// Move request states (band_move_requests.state).
const (
	MoveAsked    = "asked"    // a lid asked; a second lid must confirm
	MoveAgreed   = "agreed"   // the lids agree; the admin approves
	MoveApproved = "approved" // the admin approved; fenced at At
	MoveReqFence = "fenced"   // fenced and packed: Move names the move
	MoveReqDone  = "done"     // released to the new server
	MoveCanceled = "cancelled"
)

var (
	// ErrMoveAsked: the band already has an open move request.
	ErrMoveAsked = errors.New("the band already has a move request")
	// ErrNoMoveRequest: nothing open to agree to, approve or stop.
	ErrNoMoveRequest = errors.New("no open move request")
)

// MoveRequest is a band's request to move, as the lids and the admin see it.
type MoveRequest struct {
	ID             int64  `json:"id"`
	Workspace      int64  `json:"workspace"`
	Band           string `json:"band"`
	State          string `json:"state"`
	Target         string `json:"target"`
	At             int64  `json:"at"` // unix s
	PublicRedirect bool   `json:"public_redirect"`
	WipeNow        bool   `json:"wipe_now"`
	AskedBy        int64  `json:"asked_by,omitempty"`
	AskedName      string `json:"asked_name,omitempty"`
	AgreedBy       int64  `json:"agreed_by,omitempty"`
	AgreedName     string `json:"agreed_name,omitempty"`
	LidsAgreed     int    `json:"lids_agreed"`
	ApprovedAt     int64  `json:"approved_at,omitempty"`
	TargetKey      string `json:"target_key,omitempty"`
	StopAskedBy    int64  `json:"stop_asked_by,omitempty"`
	StopAskedName  string `json:"stop_asked_name,omitempty"`
	Move           string `json:"move,omitempty"`
	Error          string `json:"error,omitempty"`
	Created        int64  `json:"created"`
	// Update: which server must be updated before the move can start
	// ("here" | "there"; "" when the key check found the same schema), with
	// the other server's version (TargetVersion).
	Update        string `json:"update,omitempty"`
	TargetVersion string `json:"target_version,omitempty"`
	ErrorTold     string `json:"-"`
}

const moveReqCols = `r.id, r.workspace_id, coalesce(w.name, ''), r.state, r.target, r.at, r.public_redirect, r.wipe_now,
	coalesce(r.asked_by, 0), coalesce(a.display_name, ''), coalesce(r.agreed_by, 0), coalesce(g.display_name, ''), r.lids_agreed,
	coalesce(r.approved_at, 0), r.target_key, coalesce(r.stop_asked_by, 0), coalesce(x.display_name, ''), coalesce(r.move, ''), r.error, r.created_at,
	r.target_update, r.target_version, r.error_told
	FROM band_move_requests r LEFT JOIN workspaces w ON w.id = r.workspace_id LEFT JOIN members a ON a.id = r.asked_by
	LEFT JOIN members g ON g.id = r.agreed_by LEFT JOIN members x ON x.id = r.stop_asked_by`

func scanMoveReq(sc interface{ Scan(...any) error }) (MoveRequest, error) {
	var r MoveRequest
	err := sc.Scan(&r.ID, &r.Workspace, &r.Band, &r.State, &r.Target, &r.At, &r.PublicRedirect, &r.WipeNow, &r.AskedBy, &r.AskedName,
		&r.AgreedBy, &r.AgreedName, &r.LidsAgreed, &r.ApprovedAt, &r.TargetKey, &r.StopAskedBy, &r.StopAskedName, &r.Move, &r.Error, &r.Created,
		&r.Update, &r.TargetVersion, &r.ErrorTold)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// OpenMoveRequest is the band's open request (asked, agreed, approved or
// fenced), else ErrNotFound.
func (s *Store) OpenMoveRequest(ctx context.Context, ws int64) (MoveRequest, error) {
	return scanMoveReq(s.DB.QueryRowContext(ctx, `SELECT `+moveReqCols+` WHERE r.workspace_id = ? AND r.state IN ('asked', 'agreed', 'approved', 'fenced')`, ws))
}

// MoveRequestByID is one request.
func (s *Store) MoveRequestByID(ctx context.Context, id int64) (MoveRequest, error) {
	return scanMoveReq(s.DB.QueryRowContext(ctx, `SELECT `+moveReqCols+` WHERE r.id = ?`, id))
}

// MoveRequestForMove is the request a move came from (ErrNotFound: a move
// from the command line).
func (s *Store) MoveRequestForMove(ctx context.Context, move string) (MoveRequest, error) {
	return scanMoveReq(s.DB.QueryRowContext(ctx, `SELECT `+moveReqCols+` WHERE r.move = ?`, move))
}

// MoveRequests lists the requests the admin acts on: open ones, newest first.
func (s *Store) MoveRequests(ctx context.Context) ([]MoveRequest, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+moveReqCols+` WHERE r.state IN ('agreed', 'approved', 'fenced') ORDER BY r.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MoveRequest{}
	for rows.Next() {
		r, err := scanMoveReq(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ClaimedLids counts the band's lids who have an account (a seat not yet
// claimed after an import never counts, V12).
func (s *Store) ClaimedLids(ctx context.Context, ws int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND tier = 'lid' AND removed_at IS NULL AND account_id IS NOT NULL`, ws).Scan(&n)
	return n
}

// MoveAsk is a lid's request.
type MoveAsk struct {
	Target         string
	At             int64
	PublicRedirect bool
	WipeNow        bool
}

// AskMove records lid m's request to move the band. A band with one claimed
// lid needs no second one (design §3.5): the request is agreed at once.
func (s *Store) AskMove(ctx context.Context, m Member, a MoveAsk) (MoveRequest, error) {
	if m.Tier != TierLid {
		return MoveRequest{}, ErrForbidden
	}
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var status string
		if err := tx.QueryRowContext(ctx, `SELECT status FROM workspaces WHERE id = ?`, m.Workspace.ID).Scan(&status); err != nil {
			return ErrNotFound
		}
		if status == BandReadonly {
			return ErrResting
		}
		var open bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_move_requests WHERE workspace_id = ? AND state IN ('asked', 'agreed', 'approved', 'fenced'))
			OR EXISTS(SELECT 1 FROM band_moves WHERE workspace_id = ? AND state IN ('fenced', 'released', 'received', 'accepted'))`, m.Workspace.ID, m.Workspace.ID).Scan(&open)
		if open {
			return ErrMoveAsked
		}
		var lids int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND tier = 'lid' AND removed_at IS NULL AND account_id IS NOT NULL`, m.Workspace.ID).Scan(&lids)
		state := MoveAsked
		if lids <= 1 {
			state = MoveAgreed
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO band_move_requests(workspace_id, state, target, at, public_redirect, wipe_now, asked_by, lids_agreed, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`, m.Workspace.ID, state, a.Target, a.At, a.PublicRedirect, a.WipeNow, m.ID, s.clock())
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return MoveRequest{}, err
	}
	return s.MoveRequestByID(ctx, id)
}

// AgreeMove: a second claimed lid confirms (Akkoord).
func (s *Store) AgreeMove(ctx context.Context, m Member) (MoveRequest, error) {
	if m.Tier != TierLid {
		return MoveRequest{}, ErrForbidden
	}
	r, err := s.OpenMoveRequest(ctx, m.Workspace.ID)
	if err != nil || r.State != MoveAsked {
		return MoveRequest{}, ErrNoMoveRequest
	}
	if r.AskedBy == m.ID {
		return MoveRequest{}, ErrForbidden // the second lid is another lid
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE band_move_requests SET state = 'agreed', agreed_by = ?, lids_agreed = 2 WHERE id = ? AND state = 'asked'`, m.ID, r.ID)
	if err != nil {
		return MoveRequest{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return MoveRequest{}, ErrNoMoveRequest
	}
	return s.MoveRequestByID(ctx, r.ID)
}

// CancelMove: a lid says Niet nu (before the fence: the request ends) or,
// once the band is fenced, asks to stop (the admin confirms the afbreking).
// stopped reports the second case.
func (s *Store) CancelMove(ctx context.Context, m Member) (r MoveRequest, stopAsked bool, err error) {
	if m.Tier != TierLid {
		return r, false, ErrForbidden
	}
	r, err = s.OpenMoveRequest(ctx, m.Workspace.ID)
	if err != nil {
		return r, false, ErrNoMoveRequest
	}
	if r.State == MoveReqFence {
		if _, err := s.DB.ExecContext(ctx, `UPDATE band_move_requests SET stop_asked_by = ? WHERE id = ?`, m.ID, r.ID); err != nil {
			return r, false, err
		}
		r, err = s.MoveRequestByID(ctx, r.ID)
		return r, true, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE band_move_requests SET state = 'cancelled', done_at = ? WHERE id = ? AND state IN ('asked', 'agreed', 'approved')`, s.clock(), r.ID); err != nil {
		return r, false, err
	}
	r, err = s.MoveRequestByID(ctx, r.ID)
	return r, false, err
}

// ApproveMove: the admin approves an agreed request, for its own moment or
// (now) at once. The target key, when the admin checked it, goes into the
// offer.
func (s *Store) ApproveMove(ctx context.Context, id int64, now bool, targetKey string) (MoveRequest, error) {
	q := `UPDATE band_move_requests SET state = 'approved', approved_at = ?1, target_key = CASE WHEN ?2 != '' THEN ?2 ELSE target_key END,
		at = CASE WHEN ?3 THEN ?1 ELSE at END WHERE id = ?4 AND state IN ('agreed', 'approved')`
	res, err := s.DB.ExecContext(ctx, q, s.clock(), targetKey, now, id)
	if err != nil {
		return MoveRequest{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return MoveRequest{}, ErrNoMoveRequest
	}
	return s.MoveRequestByID(ctx, id)
}

// SetMoveTargetKey pins the key the admin's check showed (§9.1).
func (s *Store) SetMoveTargetKey(ctx context.Context, id int64, key string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE band_move_requests SET target_key = ? WHERE id = ? AND state IN ('asked', 'agreed', 'approved')`, key, id)
	return err
}

// SetMoveSkew records what the key check found about the versions.
func (s *Store) SetMoveSkew(ctx context.Context, id int64, update, version string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE band_move_requests SET target_update = ?, target_version = ? WHERE id = ?`, update, version, id)
	return err
}

// MoveErrorTold marks that the lids and the admins were told why the
// request could not start (one notice per reason).
func (s *Store) MoveErrorTold(ctx context.Context, id int64, why string) {
	s.DB.ExecContext(ctx, `UPDATE band_move_requests SET error_told = ? WHERE id = ?`, why, id)
}

// BlockedMoveRequests: approved requests whose moment came but that could
// not start (for the admins' notice).
func (s *Store) BlockedMoveRequests(ctx context.Context) ([]MoveRequest, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+moveReqCols+` WHERE r.state = 'approved' AND r.error != '' ORDER BY r.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MoveRequest
	for rows.Next() {
		r, err := scanMoveReq(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DueMoveRequests: approved requests whose moment has come.
func (s *Store) DueMoveRequests(ctx context.Context) ([]MoveRequest, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+moveReqCols+` WHERE r.state = 'approved' AND r.at <= ? ORDER BY r.id`, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MoveRequest
	for rows.Next() {
		r, err := scanMoveReq(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// MoveRequestFenced links the request to its move once the band is fenced,
// and carries the lids' wipe choice to the move.
func (s *Store) MoveRequestFenced(ctx context.Context, id int64, move string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		r, err := scanMoveReq(tx.QueryRowContext(ctx, `SELECT `+moveReqCols+` WHERE r.id = ?`, id))
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE band_move_requests SET state = 'fenced', move = ?, error = '' WHERE id = ?`, move, id); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE band_moves SET wipe_now = ? WHERE move = ?`, r.WipeNow, move)
		return err
	})
}

// MoveRequestFailed keeps why fencing or packing did not work, for the admin.
func (s *Store) MoveRequestFailed(ctx context.Context, id int64, why string) {
	if len(why) > 400 {
		why = why[:400]
	}
	s.DB.ExecContext(ctx, `UPDATE band_move_requests SET error = ? WHERE id = ?`, why, id)
}

// EndMoveRequest closes the request of a move: done at the release,
// cancelled when the move was stopped.
func (s *Store) EndMoveRequest(ctx context.Context, move, state string) error {
	if state != MoveReqDone && state != MoveCanceled {
		return fmt.Errorf("not an end state: %s", state)
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE band_move_requests SET state = ?, done_at = ? WHERE move = ? AND state = 'fenced'`, state, s.clock(), move)
	return err
}

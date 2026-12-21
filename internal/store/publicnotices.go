package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
)

// Notices from people without an account (DESIGN §7.0.5, DSA Art. 16,
// migration 0115). A notice about a public release or band page is stored
// as an ordinary report, so Beheer → Meldingen lists it with the same
// actions and the same statement of reasons to the owner; public_notices
// keeps the reference code, the notifier's contact and the decision the
// notifier reads on /melden/{code}. The notifier is never named to the owner.

// PublicNoticeMax: notices a day for the whole server (the form refuses more).
const PublicNoticeMax = 200

// PublicNoticeKeep: name and contact are deleted this long after the decision.
const PublicNoticeKeep = 183 * 86400

// PublicNotice is one signed-out notice.
type PublicNotice struct {
	ID          int64  `json:"-"`
	Code        string `json:"code"`
	Report      int64  `json:"-"`
	TargetKind  string `json:"target_kind"` // release | page | lesbrief | post | secret_link
	TargetID    int64  `json:"-"`
	Category    string `json:"category"`
	Explanation string `json:"-"`
	Work        string `json:"work,omitempty"`
	Role        string `json:"role,omitempty"` // rechthebbende | namens
	Name        string `json:"name,omitempty"`
	Contact     string `json:"contact,omitempty"`
	State       string `json:"state"` // open | decided
	Decision    string `json:"decision,omitempty"`
	Reasons     string `json:"reasons,omitempty"`
	DecidedAt   int64  `json:"decided_at,omitempty"`
	CreatedAt   int64  `json:"created_at"`
}

// noticeCode: XXXX-XXXX from the room codes' alphabet (no 0/O, 1/I).
func noticeCode() string {
	b := make([]byte, 8)
	rand.Read(b)
	out := make([]byte, 0, 9)
	for i, c := range b {
		if i == 4 {
			out = append(out, '-')
		}
		out = append(out, codeAlphabet[int(c)%len(codeAlphabet)])
	}
	return string(out)
}

// PublicNoticesToday: notices received in the last 24 hours (server-wide cap).
func (s *Store) PublicNoticesToday(ctx context.Context) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM public_notices WHERE created_at > ?`, s.clock()-86400).Scan(&n)
	return n
}

// AddPublicNotice stores a notice and its report (reporter "Melding zonder
// account", no account) in one go and returns it with its code.
func (s *Store) AddPublicNotice(ctx context.Context, n PublicNotice, r Report) (PublicNotice, error) {
	if _, ok := ReportCategories[n.Category]; !ok || n.Category == "jonger16" {
		return n, ErrBadChoice
	}
	if r.Snapshot == nil {
		r.Snapshot = []SnapItem{}
	}
	snap, _ := json.Marshal(r.Snapshot)
	now := s.clock()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO reports(reporter_account, reporter_label, kind, target_id, target_account, target_member, target_band, target_label, category, note, snapshot_json, created_at)
			VALUES (NULL,?,?,?,?,?,?,?,?,?,?,?)`, r.Reporter, r.Kind, r.Target, nullable(r.TargetAccount), nullable(r.TargetMember), nullable(r.TargetWS),
			r.TargetLabel, n.Category, r.Note, string(snap), now)
		if err != nil {
			return err
		}
		if n.Report, err = res.LastInsertId(); err != nil {
			return err
		}
		for range 5 { // a clash of codes is all but impossible; try again if it happens
			n.Code = noticeCode()
			err = tx.QueryRowContext(ctx, `INSERT INTO public_notices(code, report_id, target_kind, target_id, category, explanation, work, role, name, contact, good_faith_at, created_at)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO NOTHING RETURNING id`,
				n.Code, n.Report, n.TargetKind, n.TargetID, n.Category, n.Explanation, n.Work, n.Role, n.Name, n.Contact, now, now).Scan(&n.ID)
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		return ErrConflict
	})
	n.State, n.CreatedAt = "open", now
	return n, err
}

const noticeCols = `id, code, coalesce(report_id, 0), target_kind, target_id, category, explanation, work, role, name, contact, state, decision, reasons, coalesce(decided_at, 0), created_at`

func scanNotice(row interface{ Scan(...any) error }) (PublicNotice, error) {
	var n PublicNotice
	err := row.Scan(&n.ID, &n.Code, &n.Report, &n.TargetKind, &n.TargetID, &n.Category, &n.Explanation, &n.Work, &n.Role, &n.Name, &n.Contact,
		&n.State, &n.Decision, &n.Reasons, &n.DecidedAt, &n.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return n, err
}

// PublicNoticeByCode: the notice behind a reference code.
func (s *Store) PublicNoticeByCode(ctx context.Context, code string) (PublicNotice, error) {
	return scanNotice(s.DB.QueryRowContext(ctx, `SELECT `+noticeCols+` FROM public_notices WHERE code = ?`, code))
}

// PublicNoticeOf: the notice that made report id (ErrNotFound: a signed-in report).
func (s *Store) PublicNoticeOf(ctx context.Context, report int64) (PublicNotice, error) {
	return scanNotice(s.DB.QueryRowContext(ctx, `SELECT `+noticeCols+` FROM public_notices WHERE report_id = ?`, report))
}

// DecidePublicNotice records the admin's decision on report id's notice
// with its reasons; ok false when the report did not come from the form.
func (s *Store) DecidePublicNotice(ctx context.Context, report int64, action, reasons string) (PublicNotice, bool) {
	res, err := s.DB.ExecContext(ctx, `UPDATE public_notices SET state = 'decided', decision = ?, reasons = ?, decided_at = ? WHERE report_id = ?`,
		action, reasons, s.clock(), report)
	if err != nil {
		return PublicNotice{}, false
	}
	if k, _ := res.RowsAffected(); k == 0 {
		return PublicNotice{}, false
	}
	n, err := s.PublicNoticeOf(ctx, report)
	return n, err == nil
}

// PurgePublicNotices deletes the notifier's name and contact 6 months after
// the decision; the notice, its report and the decision stay.
func (s *Store) PurgePublicNotices(ctx context.Context) {
	s.DB.ExecContext(ctx, `UPDATE public_notices SET name = '', contact = '', purged = 1
		WHERE state = 'decided' AND purged = 0 AND decided_at < ?`, s.clock()-PublicNoticeKeep)
}

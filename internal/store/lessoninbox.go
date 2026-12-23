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

// Pupil takes through a lesbrief (S98, DESIGN §13a). The teacher who made a
// link switches its inbox on; a pupil without an account consents once on
// their device (a parent ticks it for a pupil under 16) and sends takes. A
// take is a recording of the link's maker with a lesson_pupil_takes row,
// which makes it visible to that maker only, everywhere (VisibleTo,
// visibleSQL, server/lessoninbox.go). Everything about a pupil goes when the
// take's term ends, the link ends, the maker leaves, or the pupil or a
// parent withdraws: deleting the row deletes the recording (migration
// trigger), and that queues its files.

// LessonInboxTerm: a take is kept 4 months after it was sent (leader, 23 Dec),
// or until the link ends, whichever comes first.
const LessonInboxTerm = 4 * 30 * 24 * time.Hour

// LessonConsentText is the version of the consent text the send page shows;
// the record keeps which one was ticked.
const LessonConsentText = "lb-consent-1"

// Abuse limits (S98 §2.3).
const (
	LessonPupilDaily  = 5       // takes per pupil (device) per 24 h
	LessonPupilKept   = 10      // takes kept per pupil per link
	LessonLinkKept    = 60      // takes kept per link
	LessonLinkBytes   = 1 << 30 // bytes kept per link
	LessonNewPerDay   = 10      // new pupils (consents) per link per day
	LessonUnusedGrace = 7 * 24 * time.Hour
	// KeyLessonInboxMB: the server-wide cap on pupil takes, in MiB.
	KeyLessonInboxMB     = "lesson_inbox_mb"
	DefaultLessonInboxMB = 5 << 10
)

var (
	ErrInboxOff   = errors.New("the inbox of this lesbrief is off")
	ErrPupilDaily = errors.New("too many takes today")
	ErrPupilKept  = errors.New("the teacher already has the most takes of this pupil")
	ErrInboxFull  = errors.New("the inbox is full")
	// ErrLinkFull: the link's own caps (takes or bytes) are reached; it is
	// an ErrInboxFull, and the maker gets one notice (LessonFullNotice).
	ErrLinkFull       = fmt.Errorf("%w: the link's caps", ErrInboxFull)
	ErrTooManyPupils  = errors.New("too many new pupils today")
	ErrPupilBlocked   = errors.New("blocked")
	ErrNotLinkMaker   = errors.New("only the maker of the link receives takes")
	ErrBadPupilFields = errors.New("label 1-30 characters, age 16+ or under16, by self or parent")
)

// LessonPupil is the consent record of one pupil on one link.
type LessonPupil struct {
	ID        int64  `json:"id"`
	Ref       string `json:"-"`
	Workspace int64  `json:"-"`
	Label     string `json:"label"`
	Age       string `json:"age"`        // 16+ | under16
	ConsentBy string `json:"consent_by"` // self | parent
	ConsentAt int64  `json:"consent_at"`
	Text      string `json:"-"`
	Blocked   bool   `json:"blocked,omitempty"`
}

// PupilTake is one take as the pupil's receipt and the teacher's list see it.
type PupilTake struct {
	Recording int64   `json:"recording"`
	Pupil     int64   `json:"pupil"`
	Label     string  `json:"label,omitempty"` // the teacher's list only
	N         int     `json:"n"`
	Task      int     `json:"task,omitempty"`
	Duration  float64 `json:"duration"`
	State     string  `json:"state"`
	Ext       string  `json:"-"`
	Size      int64   `json:"size"`
	Proxy     string  `json:"-"`
	DeleteAt  int64   `json:"delete_at"`
	CreatedAt int64   `json:"created_at"`
	Seen      bool    `json:"seen,omitempty"`
	Age       string  `json:"age,omitempty"`
	ConsentBy string  `json:"consent_by,omitempty"`
	ConsentAt int64   `json:"consent_at,omitempty"`
	// The teacher's side (S98 P5): whether the maker wrote a remark on it,
	// the link it came through, and the assignment's title (set by the server).
	Replied   bool   `json:"replied,omitempty"`
	Ref       string `json:"ref,omitempty"`
	Setlist   int64  `json:"setlist,omitempty"`
	TaskTitle string `json:"task_title,omitempty"`
	Blocked   bool   `json:"blocked,omitempty"` // the pupil's device is blocked
}

// makerOKSQL: link l's maker is still in the band and may make lesbriefs (a
// lid, or a coach). Their takes go when this stops being true.
const makerOKSQL = `EXISTS (SELECT 1 FROM members mm WHERE mm.id = l.created_by AND mm.workspace_id = l.workspace_id AND mm.removed_at IS NULL
	AND (mm.tier = 'lid' OR (mm.tier = 'invaller' AND mm.coach = 1)))`

// SetLessonInbox switches the inbox of one link on or off; only its maker.
// Off with erase drops every pupil take and consent record of the link.
func (s *Store) SetLessonInbox(ctx context.Context, ws, setlist int64, ref string, maker int64, on, erase bool) error {
	var at any
	if on {
		at = now()
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE lesson_brief_links SET inbox_at = CASE WHEN ?1 IS NULL THEN NULL ELSE coalesce(inbox_at, ?1) END
		WHERE workspace_id = ?2 AND setlist_id = ?3 AND ref = ?4 AND created_by = ?5`, at, ws, setlist, ref, maker)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		var exists bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM lesson_brief_links WHERE workspace_id = ? AND setlist_id = ? AND ref = ?)`, ws, setlist, ref).Scan(&exists)
		if exists {
			return ErrNotLinkMaker
		}
		return ErrNotFound
	}
	if !on && erase {
		_, err = s.DB.ExecContext(ctx, `DELETE FROM lesson_pupils WHERE link_ref = ?`, ref)
	}
	return err
}

// LessonInboxOpen: link ref's inbox is on and its maker may still receive.
func (s *Store) LessonInboxOpen(ctx context.Context, ref string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM lesson_brief_links l JOIN workspaces w ON w.id = l.workspace_id
		WHERE l.ref = ? AND l.inbox_at IS NOT NULL AND w.status != 'readonly' AND `+makerOKSQL+`)`, ref).Scan(&ok)
	return ok
}

// NewLessonPupil records a consent and returns the receipt token (shown
// once, kept by the pupil's cookie and link; stored hashed).
func (s *Store) NewLessonPupil(ctx context.Context, ws int64, ref, label, age, by string) (LessonPupil, string, error) {
	p := LessonPupil{Ref: ref, Workspace: ws, Label: label, Age: age, ConsentBy: by, Text: LessonConsentText}
	n := len([]rune(label))
	if n < 1 || n > 30 || (age != "16+" && age != "under16") || (by != "self" && by != "parent") || (age == "under16" && by != "parent") {
		return p, "", ErrBadPupilFields
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return p, "", err
	}
	defer tx.Rollback()
	var today int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM lesson_pupils WHERE link_ref = ? AND created_at > ?`, ref, now()-86400).Scan(&today); err != nil {
		return p, "", err
	}
	if today >= LessonNewPerDay {
		return p, "", ErrTooManyPupils
	}
	tok, h := NewToken()
	p.ConsentAt = now()
	res, err := tx.ExecContext(ctx, `INSERT INTO lesson_pupils(link_ref, workspace_id, receipt_hash, label, age, consent_by, consent_text, consent_at, created_at)
		VALUES (?,?,?,?,?,?,?,?,?)`, ref, ws, h, label, age, by, p.Text, p.ConsentAt, p.ConsentAt)
	if err != nil {
		return p, "", err
	}
	p.ID, _ = res.LastInsertId()
	return p, tok, tx.Commit()
}

// LessonPupilByReceipt resolves a receipt token on link ref.
func (s *Store) LessonPupilByReceipt(ctx context.Context, ref, receipt string) (LessonPupil, error) {
	var p LessonPupil
	var blocked sql.NullInt64
	if receipt == "" || len(receipt) > 64 {
		return p, ErrNotFound
	}
	err := s.DB.QueryRowContext(ctx, `SELECT id, link_ref, workspace_id, label, age, consent_by, consent_at, consent_text, blocked_at
		FROM lesson_pupils WHERE link_ref = ? AND receipt_hash = ?`, ref, HashToken(receipt)).
		Scan(&p.ID, &p.Ref, &p.Workspace, &p.Label, &p.Age, &p.ConsentBy, &p.ConsentAt, &p.Text, &blocked)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	p.Blocked = blocked.Valid
	return p, err
}

// CheckPupilSend: may pupil p send one more take of size bytes now? A
// blocked pupil hears the same as a full inbox.
func (s *Store) CheckPupilSend(ctx context.Context, p LessonPupil, size int64) error {
	if p.Blocked {
		return ErrInboxFull
	}
	var daily, kept, linkN int
	var linkBytes, allBytes int64
	err := s.DB.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM lesson_pupil_takes WHERE pupil_id = ?1 AND created_at > ?3),
		(SELECT count(*) FROM lesson_pupil_takes WHERE pupil_id = ?1),
		(SELECT count(*) FROM lesson_pupil_takes WHERE link_ref = ?2),
		(SELECT coalesce(sum(r.size), 0) FROM lesson_pupil_takes t JOIN recordings r ON r.id = t.recording_id WHERE t.link_ref = ?2),
		(SELECT coalesce(sum(r.size), 0) FROM lesson_pupil_takes t JOIN recordings r ON r.id = t.recording_id)`,
		p.ID, p.Ref, now()-86400).Scan(&daily, &kept, &linkN, &linkBytes, &allBytes)
	if err != nil {
		return err
	}
	capMB := int64(s.intSetting(ctx, KeyLessonInboxMB, DefaultLessonInboxMB))
	switch {
	case daily >= LessonPupilDaily:
		return ErrPupilDaily
	case kept >= LessonPupilKept:
		return ErrPupilKept
	case linkN >= LessonLinkKept, linkBytes+size > LessonLinkBytes:
		return ErrLinkFull
	case allBytes+size > capMB<<20:
		return ErrInboxFull
	}
	return nil
}

// AddPupilTake starts the take's recording (state uploading) in the
// maker's band, owned by the maker, with its pupil row in the same
// transaction: there is no moment at which it is an ordinary recording.
func (s *Store) AddPupilTake(ctx context.Context, b LessonBrief, ws int64, p LessonPupil, task int, size int64, day string) (Recording, int, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Recording{}, 0, err
	}
	defer tx.Rollback()
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO recordings(id, workspace_id, name, day, uploaded_by, size, visibility, kind, origin, created_at, updated_at)
		VALUES ((SELECT last_id+1 FROM recording_id_clock), ?, '', ?, ?, ?, 'private', ?, ?, ?, ?)`, ws, day, b.ByMember, size, KindHome, OriginLes, t, t)
	if err != nil {
		return Recording{}, 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Recording{}, 0, err
	}
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(n), 0) + 1 FROM lesson_pupil_takes WHERE pupil_id = ?`, p.ID).Scan(&n); err != nil {
		return Recording{}, 0, err
	}
	due := time.Unix(t, 0).Add(LessonInboxTerm).Unix()
	if b.Expires > 0 && b.Expires < due {
		due = b.Expires
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_pupil_takes(recording_id, pupil_id, link_ref, workspace_id, n, task, delete_at, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		id, p.ID, p.Ref, ws, n, task, due, t); err != nil {
		return Recording{}, 0, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE lesson_pupils SET last_sent_at = ? WHERE id = ?`, t, p.ID); err != nil {
		return Recording{}, 0, err
	}
	rec, err := scanRecording(tx.QueryRowContext(ctx, `SELECT `+recCols+recFrom+` WHERE r.id=?`, id))
	if err != nil {
		return Recording{}, 0, err
	}
	return rec, n, tx.Commit()
}

const pupilTakeCols = `t.recording_id, t.pupil_id, p.label, t.n, t.task, r.duration, r.state, r.ext, r.size, r.proxy_ext, t.delete_at, t.created_at, t.seen_at IS NOT NULL,
	p.age, p.consent_by, p.consent_at, t.link_ref, coalesce(lb.setlist_id, 0),
	EXISTS (SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.recording_id = r.id AND m.author_id = r.uploaded_by AND m.deleted = 0),
	p.blocked_at IS NOT NULL
	FROM lesson_pupil_takes t JOIN lesson_pupils p ON p.id = t.pupil_id JOIN recordings r ON r.id = t.recording_id
	LEFT JOIN lesson_brief_links lb ON lb.ref = t.link_ref`

func scanPupilTakes(rows *sql.Rows, err error) ([]PupilTake, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PupilTake{}
	for rows.Next() {
		var x PupilTake
		if err := rows.Scan(&x.Recording, &x.Pupil, &x.Label, &x.N, &x.Task, &x.Duration, &x.State, &x.Ext, &x.Size, &x.Proxy, &x.DeleteAt, &x.CreatedAt, &x.Seen,
			&x.Age, &x.ConsentBy, &x.ConsentAt, &x.Ref, &x.Setlist, &x.Replied, &x.Blocked); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// PupilTakes lists one pupil's takes, newest first (the receipt page).
func (s *Store) PupilTakes(ctx context.Context, pupil int64) ([]PupilTake, error) {
	return scanPupilTakes(s.DB.QueryContext(ctx, `SELECT `+pupilTakeCols+` WHERE t.pupil_id = ? ORDER BY t.n DESC`, pupil))
}

// LinkPupilTakes lists a link's takes for its maker, grouped by pupil label,
// newest first within a pupil (Ingeleverd).
func (s *Store) LinkPupilTakes(ctx context.Context, ws int64, ref string) ([]PupilTake, error) {
	return scanPupilTakes(s.DB.QueryContext(ctx, `SELECT `+pupilTakeCols+` WHERE t.workspace_id = ? AND t.link_ref = ?
		ORDER BY p.label COLLATE NOCASE, p.id, t.created_at DESC`, ws, ref))
}

// PupilTakeOf: the pupil-take row of recording id, if it is one.
func (s *Store) PupilTakeOf(ctx context.Context, id int64) (PupilTake, bool) {
	xs, err := scanPupilTakes(s.DB.QueryContext(ctx, `SELECT `+pupilTakeCols+` WHERE t.recording_id = ?`, id))
	if err != nil || len(xs) == 0 {
		return PupilTake{}, false
	}
	return xs[0], true
}

// MarkPupilTakeSeen: the teacher opened it.
func (s *Store) MarkPupilTakeSeen(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE lesson_pupil_takes SET seen_at = coalesce(seen_at, ?) WHERE recording_id = ?`, now(), id)
	return err
}

// ErasePupilTake deletes pupil p's take number n (the pupil's own Wissen).
func (s *Store) ErasePupilTake(ctx context.Context, pupil int64, n int) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM lesson_pupil_takes WHERE pupil_id = ? AND n = ?`, pupil, n)
	if err != nil {
		return err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		return ErrNotFound
	}
	return nil
}

// ErasePupil deletes the consent record and every take of pupil id
// (withdrawal, or the teacher's Alles van deze leerling wissen). ref, when
// not empty, must be the pupil's link.
func (s *Store) ErasePupil(ctx context.Context, pupil int64, ref string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM lesson_pupils WHERE id = ? AND (?2 = '' OR link_ref = ?2)`, pupil, ref)
	if err != nil {
		return err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		return ErrNotFound
	}
	return nil
}

// BlockPupil marks pupil id of link ref: that device hears the full-inbox
// line from now on, and nothing tells it why.
func (s *Store) BlockPupil(ctx context.Context, pupil int64, ref string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE lesson_pupils SET blocked_at = coalesce(blocked_at, ?) WHERE id = ? AND link_ref = ?`, now(), pupil, ref)
	if err != nil {
		return err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		return ErrNotFound
	}
	return nil
}

// SweepLessonInbox erases what has run out (S98 §2.5, §2.6): takes past
// their date; every pupil of a link that expired, was hidden by an admin,
// whose band is moving or resting, or whose maker left or may no longer
// make lesbriefs; consent records without a take for a week. Returns the
// number of takes erased. Files follow through recording_cleanup.
func (s *Store) SweepLessonInbox(ctx context.Context, at time.Time) (int, error) {
	t := at.Unix()
	before := s.countPupilTakes(ctx)
	steps := []struct {
		q    string
		args []any
	}{
		{`DELETE FROM lesson_pupil_takes WHERE delete_at <= ?`, []any{t}},
		{`DELETE FROM lesson_pupils WHERE link_ref IN (SELECT l.ref FROM lesson_brief_links l JOIN workspaces w ON w.id = l.workspace_id
			WHERE l.expires_at < ? OR w.status = 'readonly' OR NOT ` + makerOKSQL + `
			OR EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind = 'lesbrief' AND h.target_id = l.setlist_id))`, []any{t}},
		{`DELETE FROM lesson_pupils WHERE max(created_at, last_sent_at) < ? AND NOT EXISTS (SELECT 1 FROM lesson_pupil_takes x WHERE x.pupil_id = lesson_pupils.id)`,
			[]any{t - int64(LessonUnusedGrace/time.Second)}},
	}
	for _, st := range steps {
		if _, err := s.DB.ExecContext(ctx, st.q, st.args...); err != nil {
			return 0, err
		}
	}
	return before - s.countPupilTakes(ctx), nil
}

func (s *Store) countPupilTakes(ctx context.Context) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM lesson_pupil_takes`).Scan(&n)
	return n
}

// PupilTakeTotals: how many pupil takes this server keeps and their bytes
// (the admin sees only these, never a file, label or band).
func (s *Store) PupilTakeTotals(ctx context.Context) (n int, bytes int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(r.size), 0) FROM lesson_pupil_takes t JOIN recordings r ON r.id = t.recording_id`).Scan(&n, &bytes)
	return
}

// LessonTakeNotice tells the link's maker that a pupil's take arrived (bell
// kind lesinbox, what "take"). The notice points at the recording, so it
// goes with the take. Push and mail never name the pupil (server/push.go).
func (s *Store) LessonTakeNotice(ctx context.Context, maker, rec int64) {
	s.addNoticeWhat(ctx, maker, "lesinbox", "take", map[string]int64{"recording_id": rec})
}

// LessonFullNotice tells the maker once that link ref is full: not again
// while an earlier one is unread or younger than a day.
func (s *Store) LessonFullNotice(ctx context.Context, maker int64, ref string) {
	var had bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM notices WHERE member_id = ? AND kind = 'lesinbox' AND what = ? AND (read_at IS NULL OR created_at > ?))`,
		maker, "full:"+ref, nowMS()-86400*1000).Scan(&had)
	if !had {
		s.addNoticeWhat(ctx, maker, "lesinbox", "full:"+ref, nil)
	}
}

// lessonNotice fills a lesinbox notice for the bell (false: drop it). A
// take: the pupil's label, for the bell only. Full: the link must still be
// the member's own, and the notice opens its lesbrief panel.
func (s *Store) lessonNotice(ctx context.Context, m Member, n *Notice) bool {
	if ref, ok := strings.CutPrefix(n.What, "full:"); ok {
		var setlist int64
		if err := s.DB.QueryRowContext(ctx, `SELECT setlist_id FROM lesson_brief_links WHERE ref = ? AND workspace_id = ? AND created_by = ?`, ref, m.Workspace.ID, m.ID).Scan(&setlist); err != nil {
			return false
		}
		n.What, n.Page = "full", "/setlijsten/"+strconv.FormatInt(setlist, 10)+"?lesbrief=1"
		return true
	}
	if n.Recording == 0 {
		return false
	}
	tk, ok := s.PupilTakeOf(ctx, n.Recording)
	if !ok {
		return false
	}
	var uploader int64
	if s.DB.QueryRowContext(ctx, `SELECT uploaded_by FROM recordings WHERE id = ? AND workspace_id = ?`, n.Recording, m.Workspace.ID).Scan(&uploader) != nil || uploader != m.ID {
		return false
	}
	n.Subject = tk.Label
	return true
}

func (s *Store) addNoticeWhat(ctx context.Context, member int64, kind, what string, refs map[string]int64) {
	var rec any
	if id := refs["recording_id"]; id != 0 {
		rec = id
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, recording_id, what, created_at) VALUES (?, ?, ?, ?, ?)`,
		member, kind, rec, what, nowMS()); err == nil {
		s.noticed(0, member, 0)
	}
}

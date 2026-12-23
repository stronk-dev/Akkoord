package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"
)

// Lesbrief links (DESIGN §13a): a revocable, expiring, read-only page built
// from one setlist, for the pupils and parents of a teacher's lesson band,
// without an account. What the page may show is fixed (server/lesbrief.go).
// The link holds no pupil field at all.

// LessonTake is a recording on a Lesbrief. Kind "docent": the teacher's own
// practice take; "les": a recording of the lesson, with pupils, which needs
// the teacher's confirmation that the parents gave consent.
type LessonTake struct {
	Position  int    `json:"-"` // original zero-based slot, including any gaps after deletion
	Recording int64  `json:"recording"`
	Kind      string `json:"kind"`
}

// LessonBrief is one link: what it shows and who made it.
type LessonBrief struct {
	Ref       string       `json:"ref"`
	Setlist   int64        `json:"setlist"`
	Times     string       `json:"times"`
	Place     string       `json:"place"`
	Scat      bool         `json:"scat"`
	Expires   int64        `json:"expires"`
	Takes     []LessonTake `json:"takes"`
	ConsentBy string       `json:"consent_by,omitempty"` // who ticked "ouders gaven toestemming"
	ConsentAt int64        `json:"consent_at,omitempty"`
	By        string       `json:"by"`
	ByMember  int64        `json:"-"`             // the member who made it
	Own       bool         `json:"own,omitempty"` // set by the server: made by the asking member
	CreatedAt int64        `json:"created_at"`
	// Grips: the lesson-key grips of transposed songs, from the teacher's
	// browser (server/lesbrief.go checks their shape).
	Grips    json.RawMessage `json:"-"`
	ReportID string          `json:"-"` // opaque id for Probleem melden
}

var (
	// ErrNotOwnTake: a recording that is not the member's own complete upload.
	ErrNotOwnTake = errors.New("only your own complete recordings")
	// ErrNoConsent: a lesson recording without the parents' consent ticked.
	ErrNoConsent = errors.New("lesson recordings need the parents' consent")
)

// NewLessonBrief makes a Lesbrief link for a setlist of the member's band.
// Takes must be the member's own complete uploads; any "les" take needs
// consent, which is recorded with the member and the time.
func (s *Store) NewLessonBrief(ctx context.Context, m Member, b LessonBrief, consent bool) (token, ref string, err error) {
	ws := m.Workspace.ID
	if _, err := s.Setlist(ctx, ws, b.Setlist); err != nil {
		return "", "", err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback()
	les := false
	seen := map[int64]bool{}
	for _, t := range b.Takes {
		var origin string
		err := tx.QueryRowContext(ctx, `SELECT origin FROM recordings WHERE workspace_id=? AND id=? AND uploaded_by=? AND state <> 'uploading'`, ws, t.Recording, m.ID).Scan(&origin)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return "", "", err
		}
		if err != nil || seen[t.Recording] || t.Kind != "docent" && t.Kind != "les" {
			return "", "", ErrNotOwnTake
		}
		if origin == OriginLes && t.Kind != "les" {
			return "", "", ErrNoConsent
		}
		seen[t.Recording] = true
		les = les || t.Kind == "les"
	}
	if les && !consent {
		return "", "", ErrNoConsent
	}
	tok, h := NewToken()
	rb := make([]byte, 24)
	rand.Read(rb)
	ref, report := hex.EncodeToString(rb[:12]), hex.EncodeToString(rb[12:])
	grips := string(b.Grips)
	if grips == "" {
		grips = "[]"
	}
	var cBy, cAt any
	if les {
		cBy, cAt = m.ID, time.Now().Unix()
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_brief_links(token_hash, ref, workspace_id, setlist_id, times, place, scat, grips_json, report_id, expires_at, consent_by, consent_at, created_by)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, h, ref, ws, b.Setlist, b.Times, b.Place, b.Scat, grips, report, b.Expires, cBy, cAt, m.ID); err != nil {
		return "", "", err
	}
	for i, t := range b.Takes {
		if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_brief_takes(link_ref, workspace_id, recording_id, pos, kind) VALUES (?,?,?,?,?)`,
			ref, ws, t.Recording, i, t.Kind); err != nil {
			return "", "", err
		}
	}
	return tok, ref, tx.Commit()
}

const lessonBriefCols = `l.ref, l.setlist_id, l.times, l.place, l.scat, l.grips_json, l.report_id, l.expires_at, coalesce(cb.display_name, ''), coalesce(l.consent_at, 0),
	coalesce(c.display_name, ''), l.created_at, coalesce(l.created_by, 0) FROM lesson_brief_links l
	LEFT JOIN members c ON c.id = l.created_by LEFT JOIN members cb ON cb.id = l.consent_by`

func scanLessonBrief(row interface{ Scan(...any) error }) (LessonBrief, error) {
	var b LessonBrief
	var grips string
	err := row.Scan(&b.Ref, &b.Setlist, &b.Times, &b.Place, &b.Scat, &grips, &b.ReportID, &b.Expires, &b.ConsentBy, &b.ConsentAt, &b.By, &b.CreatedAt, &b.ByMember)
	b.Grips = json.RawMessage(grips)
	return b, err
}

// SetLessonGrips replaces the lesson-key grips of a Lesbrief link
// ("Lesbrief bijwerken" after the setlist's keys changed).
// by: only a link that member made (a coach's own), 0 for any.
func (s *Store) SetLessonGrips(ctx context.Context, ws, setlist int64, ref string, grips []byte, by int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE lesson_brief_links SET grips_json = ? WHERE workspace_id = ? AND setlist_id = ? AND ref = ? AND (?5 = 0 OR created_by = ?5)`, string(grips), ws, setlist, ref, by)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) lessonTakes(ctx context.Context, ref string) ([]LessonTake, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT recording_id, kind, pos FROM lesson_brief_takes WHERE link_ref = ? ORDER BY pos`, ref)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LessonTake{}
	for rows.Next() {
		var t LessonTake
		if err := rows.Scan(&t.Recording, &t.Kind, &t.Position); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// LessonBriefs lists the Lesbrief links of one setlist, expired ones too.
func (s *Store) LessonBriefs(ctx context.Context, ws, setlist int64) ([]LessonBrief, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+lessonBriefCols+` WHERE l.workspace_id = ? AND l.setlist_id = ? ORDER BY l.created_at, l.ref`, ws, setlist)
	if err != nil {
		return nil, err
	}
	var out []LessonBrief
	for rows.Next() {
		b, err := scanLessonBrief(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, b)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		if out[i].Takes, err = s.lessonTakes(ctx, out[i].Ref); err != nil {
			return nil, err
		}
	}
	if out == nil {
		out = []LessonBrief{}
	}
	return out, nil
}

// RevokeLessonBrief deletes a Lesbrief link of one setlist; by: only a link
// that member made (a coach's own), 0 for any.
func (s *Store) RevokeLessonBrief(ctx context.Context, ws, setlist int64, ref string, by int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM lesson_brief_links WHERE workspace_id = ? AND setlist_id = ? AND ref = ? AND (?4 = 0 OR created_by = ?4)`, ws, setlist, ref, by)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// lessonHidden: an admin hid the Lesbrief of setlist id after a notice
// (Melden without an account, kind lesbrief): its links show nothing.
func (s *Store) lessonHidden(ctx context.Context, setlist int64) bool {
	var hidden bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM mod_hidden WHERE kind = 'lesbrief' AND target_id = ?)`, setlist).Scan(&hidden)
	return hidden
}

// LessonBriefByReport resolves the Lesbrief link whose Probleem melden link
// carries report id rid, while it has not expired at now and is not hidden;
// with the band and the setlist's name (for the report's label).
func (s *Store) LessonBriefByReport(ctx context.Context, rid string, now time.Time) (Workspace, LessonBrief, string, error) {
	var w Workspace
	var name string
	if rid == "" {
		return w, LessonBrief{}, "", ErrNotFound
	}
	b, err := scanLessonBrief(s.DB.QueryRowContext(ctx, `SELECT `+lessonBriefCols+` WHERE l.report_id = ?`, rid))
	if errors.Is(err, sql.ErrNoRows) || err == nil && (b.Expires < now.Unix() || s.lessonHidden(ctx, b.Setlist)) {
		return w, b, "", ErrNotFound
	}
	if err != nil {
		return w, b, "", err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT w.id, w.name, coalesce(sl.name, '') FROM lesson_brief_links l JOIN workspaces w ON w.id = l.workspace_id
		LEFT JOIN setlists sl ON sl.id = l.setlist_id WHERE l.report_id = ?`, rid).Scan(&w.ID, &w.Name, &name)
	return w, b, name, err
}

// LessonBriefByToken resolves a Lesbrief link that has not expired at now.
func (s *Store) LessonBriefByToken(ctx context.Context, token string, now time.Time) (Workspace, LessonBrief, error) {
	var w Workspace
	b, err := scanLessonBrief(s.DB.QueryRowContext(ctx, `SELECT `+lessonBriefCols+` WHERE l.token_hash = ?`, HashToken(token)))
	if errors.Is(err, sql.ErrNoRows) || err == nil && (b.Expires < now.Unix() || s.lessonHidden(ctx, b.Setlist)) {
		return w, b, ErrNotFound
	}
	if err != nil {
		return w, b, err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT w.id, w.name FROM lesson_brief_links l JOIN workspaces w ON w.id = l.workspace_id WHERE l.token_hash = ?`,
		HashToken(token)).Scan(&w.ID, &w.Name)
	if err != nil {
		return w, b, err
	}
	b.Takes, err = s.lessonTakes(ctx, b.Ref)
	return w, b, err
}

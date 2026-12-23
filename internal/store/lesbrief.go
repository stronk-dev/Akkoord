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
	// For a recording of the lesson: who confirmed the parents' consent for
	// this selection, and when (also for links made before H21).
	ConsentBy string `json:"consent_by,omitempty"`
	ConsentAt int64  `json:"consent_at,omitempty"`
}

// LessonTask is one assignment of a Lesbrief's practice list (H21): a
// position of the setlist with the song, version and transpose it had when
// it was saved, a section the public chart shows, and fixed choices. Take is
// the recording id of one of the link's own recordings to play along with.
type LessonTask struct {
	Item       int    `json:"item"`
	Song       int64  `json:"song"`
	Version    int64  `json:"version,omitempty"`
	Transpose  int    `json:"transpose,omitempty"`
	Section    string `json:"section,omitempty"`
	Instrument string `json:"instrument,omitempty"`
	Reps       int    `json:"reps,omitempty"`
	BPM        int    `json:"bpm,omitempty"`
	Take       int64  `json:"take,omitempty"`
	Slot       int    `json:"-"` // the take's slot on the link, -1 for none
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
	// The practice list (H21): for which lesson day ("" for the next lesson
	// without a confirmed date), when it was saved, against which setlist
	// revision, and the assignments in order.
	For         string       `json:"for"`
	PracticeAt  int64        `json:"practice_at,omitempty"`
	PracticeRev int64        `json:"practice_rev,omitempty"`
	Practice    []LessonTask `json:"practice"`
	// Check: the setlist changed under an assignment (set by the server):
	// the page hides it and the panel asks to check the list.
	Check bool `json:"check,omitempty"`
	// Mine: the member asking made it (only the maker adds recordings; set
	// with Own from ByMember).
	Mine bool `json:"mine,omitempty"`
	// InboxAt: when the maker switched on Opnames van leerlingen ontvangen
	// (S98), 0 for off.
	InboxAt int64 `json:"inbox_at,omitempty"`
}

// LessonUpdate changes an existing link's practice list and, when SetTakes,
// its recordings (the full wanted list; kept ones keep their slot).
type LessonUpdate struct {
	For      string
	Rev      int64
	Practice []LessonTask
	SetTakes bool
	Takes    []LessonTake
}

var (
	// ErrNotOwnTake: a recording that is not the member's own complete upload.
	ErrNotOwnTake = errors.New("only your own complete recordings")
	// ErrNoConsent: a lesson recording without the parents' consent ticked.
	ErrNoConsent = errors.New("lesson recordings need the parents' consent")
	// ErrBadTask: an assignment that plays a recording the link does not carry.
	ErrBadTask = errors.New("the practice take is not on this link")
)

// lessonMaxTakes: at most this many recordings on one link.
const lessonMaxTakes = 20

// checkLessonTake: t is the member's own complete upload with a fitting kind.
func checkLessonTake(ctx context.Context, tx *sql.Tx, ws int64, m Member, t LessonTake) error {
	var origin string
	err := tx.QueryRowContext(ctx, `SELECT origin FROM recordings WHERE workspace_id=? AND id=? AND uploaded_by=? AND state <> 'uploading'
		AND NOT EXISTS (SELECT 1 FROM lesson_pupil_takes pt WHERE pt.recording_id = recordings.id)`, ws, t.Recording, m.ID).Scan(&origin)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err != nil || t.Kind != "docent" && t.Kind != "les" {
		return ErrNotOwnTake
	}
	if origin == OriginLes && t.Kind != "les" {
		return ErrNoConsent
	}
	return nil
}

// insertLessonTasks writes a link's practice list; slot maps a recording
// id to its slot on the link.
func insertLessonTasks(ctx context.Context, tx *sql.Tx, ws int64, ref string, tasks []LessonTask, slot map[int64]int) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM lesson_brief_practice WHERE link_ref = ?`, ref); err != nil {
		return err
	}
	for i, t := range tasks {
		var sl any
		if t.Take != 0 {
			x, ok := slot[t.Take]
			if !ok {
				return ErrBadTask
			}
			sl = x
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_brief_practice(link_ref, workspace_id, n, item, song_id, version_id, transpose, section, instrument, reps, bpm, take_slot)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, ref, ws, i, t.Item, t.Song, t.Version, t.Transpose, t.Section, t.Instrument, t.Reps, t.BPM, sl); err != nil {
			return err
		}
	}
	return nil
}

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
	slot := map[int64]int{}
	for i, t := range b.Takes {
		if seen[t.Recording] {
			return "", "", ErrNotOwnTake
		}
		if err := checkLessonTake(ctx, tx, ws, m, t); err != nil {
			return "", "", err
		}
		seen[t.Recording] = true
		slot[t.Recording] = i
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
	now := time.Now().Unix()
	var cBy, cAt any
	if les {
		cBy, cAt = m.ID, now
	}
	var pAt int64
	if len(b.Practice) > 0 {
		pAt = now
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_brief_links(token_hash, ref, workspace_id, setlist_id, times, place, scat, grips_json, report_id, expires_at, consent_by, consent_at, created_by,
		practice_for, practice_at, practice_rev, take_slots)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, h, ref, ws, b.Setlist, b.Times, b.Place, b.Scat, grips, report, b.Expires, cBy, cAt, m.ID,
		b.For, pAt, b.PracticeRev, len(b.Takes)); err != nil {
		return "", "", err
	}
	for i, t := range b.Takes {
		var tBy, tAt any
		if t.Kind == "les" {
			tBy, tAt = m.ID, now
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_brief_takes(link_ref, workspace_id, recording_id, pos, kind, consent_by, consent_at) VALUES (?,?,?,?,?,?,?)`,
			ref, ws, t.Recording, i, t.Kind, tBy, tAt); err != nil {
			return "", "", err
		}
	}
	if err := insertLessonTasks(ctx, tx, ws, ref, b.Practice, slot); err != nil {
		return "", "", err
	}
	return tok, ref, tx.Commit()
}

const lessonBriefCols = `l.ref, l.setlist_id, l.times, l.place, l.scat, l.grips_json, l.report_id, l.expires_at, coalesce(cb.display_name, ''), coalesce(l.consent_at, 0),
	coalesce(c.display_name, ''), l.created_at, l.practice_for, l.practice_at, l.practice_rev, coalesce(l.created_by, 0), coalesce(l.inbox_at, 0) FROM lesson_brief_links l
	LEFT JOIN members c ON c.id = l.created_by LEFT JOIN members cb ON cb.id = l.consent_by`

func scanLessonBrief(row interface{ Scan(...any) error }) (LessonBrief, error) {
	var b LessonBrief
	var grips string
	err := row.Scan(&b.Ref, &b.Setlist, &b.Times, &b.Place, &b.Scat, &grips, &b.ReportID, &b.Expires, &b.ConsentBy, &b.ConsentAt, &b.By, &b.CreatedAt, &b.For, &b.PracticeAt, &b.PracticeRev, &b.ByMember, &b.InboxAt)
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
	rows, err := s.DB.QueryContext(ctx, `SELECT t.recording_id, t.kind, t.pos, coalesce(m.display_name, ''), coalesce(t.consent_at, 0)
		FROM lesson_brief_takes t LEFT JOIN members m ON m.id = t.consent_by WHERE t.link_ref = ? ORDER BY t.pos`, ref)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LessonTake{}
	for rows.Next() {
		var t LessonTake
		if err := rows.Scan(&t.Recording, &t.Kind, &t.Position, &t.ConsentBy, &t.ConsentAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// lessonParts fills a link's recordings and practice list.
func (s *Store) lessonParts(ctx context.Context, b *LessonBrief) error {
	var err error
	if b.Takes, err = s.lessonTakes(ctx, b.Ref); err != nil {
		return err
	}
	rec := map[int]int64{}
	for _, t := range b.Takes {
		rec[t.Position] = t.Recording
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT item, song_id, version_id, transpose, section, instrument, reps, bpm, coalesce(take_slot, -1)
		FROM lesson_brief_practice WHERE link_ref = ? ORDER BY n`, b.Ref)
	if err != nil {
		return err
	}
	defer rows.Close()
	b.Practice = []LessonTask{}
	for rows.Next() {
		var t LessonTask
		if err := rows.Scan(&t.Item, &t.Song, &t.Version, &t.Transpose, &t.Section, &t.Instrument, &t.Reps, &t.BPM, &t.Slot); err != nil {
			return err
		}
		t.Take = rec[t.Slot] // 0 when the recording is gone
		b.Practice = append(b.Practice, t)
	}
	return rows.Err()
}

// UpdateLessonBrief changes the practice list of an existing link and, when
// u.SetTakes, its recordings. A new recording must be the member's own
// complete upload and gets a fresh slot; a recording of the lesson needs
// consent again, recorded with the member and the time. Only the link's
// maker or the recording's uploader may take one off.
func (s *Store) UpdateLessonBrief(ctx context.Context, m Member, setlist int64, ref string, u LessonUpdate, consent bool) error {
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var maker sql.NullInt64
	var slots int
	err = tx.QueryRowContext(ctx, `SELECT created_by, take_slots FROM lesson_brief_links WHERE workspace_id = ? AND setlist_id = ? AND ref = ?`, ws, setlist, ref).Scan(&maker, &slots)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	type cur struct {
		kind     string
		slot     int
		uploader int64
	}
	have := map[int64]cur{}
	rows, err := tx.QueryContext(ctx, `SELECT t.recording_id, t.kind, t.pos, coalesce(r.uploaded_by, 0) FROM lesson_brief_takes t
		LEFT JOIN recordings r ON r.id = t.recording_id WHERE t.link_ref = ?`, ref)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id int64
		var c cur
		if err := rows.Scan(&id, &c.kind, &c.slot, &c.uploader); err != nil {
			rows.Close()
			return err
		}
		have[id] = c
	}
	rows.Close()
	now := time.Now().Unix()
	slot := map[int64]int{}
	les := false
	if u.SetTakes {
		if len(u.Takes) > lessonMaxTakes {
			return ErrNotOwnTake
		}
		want := map[int64]bool{}
		for _, t := range u.Takes {
			if want[t.Recording] {
				return ErrNotOwnTake
			}
			want[t.Recording] = true
		}
		for id, c := range have {
			if t := wantKind(u.Takes, id); t == c.kind {
				continue
			}
			if !(maker.Valid && maker.Int64 == m.ID) && c.uploader != m.ID {
				return ErrNotOwnTake
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM lesson_brief_takes WHERE link_ref = ? AND recording_id = ?`, ref, id); err != nil {
				return err
			}
			delete(have, id)
		}
		for _, t := range u.Takes {
			if _, ok := have[t.Recording]; ok {
				continue
			}
			if err := checkLessonTake(ctx, tx, ws, m, t); err != nil {
				return err
			}
			var tBy, tAt any
			if t.Kind == "les" {
				if !consent {
					return ErrNoConsent
				}
				tBy, tAt, les = m.ID, now, true
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_brief_takes(link_ref, workspace_id, recording_id, pos, kind, consent_by, consent_at) VALUES (?,?,?,?,?,?,?)`,
				ref, ws, t.Recording, slots, t.Kind, tBy, tAt); err != nil {
				return err
			}
			have[t.Recording] = cur{kind: t.Kind, slot: slots, uploader: m.ID}
			slots++
		}
	}
	for id, c := range have {
		slot[id] = c.slot
	}
	if err := insertLessonTasks(ctx, tx, ws, ref, u.Practice, slot); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE lesson_brief_links SET practice_for = ?, practice_at = ?, practice_rev = ?, take_slots = ? WHERE ref = ?`,
		u.For, now, u.Rev, slots, ref); err != nil {
		return err
	}
	if les {
		if _, err := tx.ExecContext(ctx, `UPDATE lesson_brief_links SET consent_by = ?, consent_at = ? WHERE ref = ?`, m.ID, now, ref); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// wantKind: the kind recording id has in the wanted list, "" when absent.
func wantKind(ts []LessonTake, id int64) string {
	for _, t := range ts {
		if t.Recording == id {
			return t.Kind
		}
	}
	return ""
}

// LessonBriefsLive: how many lesbrief links of the set still work, and the
// last day one does (unix seconds); the set page's Lesbrief chip (S97 P4).
func (s *Store) LessonBriefsLive(ctx context.Context, ws, setlist int64) (n int, until int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(max(expires_at), 0) FROM lesson_brief_links WHERE workspace_id = ? AND setlist_id = ? AND expires_at > ?`,
		ws, setlist, time.Now().Unix()).Scan(&n, &until)
	return n, until, err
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
		if err := s.lessonParts(ctx, &out[i]); err != nil {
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
	err = s.lessonParts(ctx, &b)
	return w, b, err
}

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// ChangeProposal names one operation on the Bandversie or a setlist. For a
// transposition only, the editor supplies its column-aligned chart and grips.
type ChangeProposal struct {
	Kind         string `json:"kind"`
	Song         int64  `json:"song"`
	Setlist      int64  `json:"setlist"`
	Base         int64  `json:"base"`
	Deadline     int64  `json:"deadline"`
	Steps        int    `json:"steps"`
	Body         string `json:"body"`
	Sheet        *Sheet `json:"-"`
	BPM          int    `json:"bpm"`
	Ending       string `json:"ending"`
	Status       string `json:"status"`
	Recording    int64  `json:"recording"`
	Chapter      string `json:"chapter"`
	RecordingRev int64  `json:"recording_rev"`
	ReferenceAt  int64  `json:"reference_at"`
	// One-based positions. A zero source adds a song, a zero destination removes an item.
	From int   `json:"from"`
	To   int   `json:"to"`
	Add  int64 `json:"add"`
}

// ChangeSummary is safe to show in the internal topic. Recording details
// are resolved at read time. No chart, inverse or sheet ever leaves here.
type ChangeSummary struct {
	Kind      string  `json:"kind"`
	Before    string  `json:"before"`
	After     string  `json:"after"`
	Recording int64   `json:"recording,omitempty"`
	Chapter   string  `json:"chapter,omitempty"`
	Start     float64 `json:"start,omitempty"`
}
type changeRecord struct {
	Summary                                  ChangeSummary
	Base, Result, Row, StatusEpoch, RefEpoch int64
	Status                                   string
	// Only the lines touched by the edit, discarded at resolution.
	Lines             map[int]string  `json:",omitempty"`
	Insert            string          `json:",omitempty"`
	Grip              *Sheet          `json:",omitempty"`
	OldGrip           json.RawMessage `json:",omitempty"`
	PriorSet, NextSet json.RawMessage `json:",omitempty"`
	Add               int64           `json:",omitempty"`
	Pick, Previous    decisionTake
}
type decisionTake struct {
	Recording, Rev int64
	Start          float64
	Chapter        string
}

func (s *Store) ProposeChange(ctx context.Context, m Member, q ChangeProposal) (Conv, error) {
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := decisionLock(ctx, tx); err != nil {
			return err
		}
		// A lid proposes any change; an invaller or coach only a key change
		// of a song, from the Proberen bar (J11, S66), as a guest's proposal.
		guest := activeLid(ctx, tx, m) != nil
		if guest {
			if err := activeFull(ctx, tx, m); err != nil {
				return err
			}
			if q.Kind != "key" || q.Setlist != 0 {
				return ErrForbidden
			}
		}
		at := nowMS()
		if q.Deadline <= at || time.UnixMilli(q.Deadline).UTC().Year() > 9999 || q.Base < 1 {
			return ErrBadChoice
		}
		x := &changeRecord{Base: q.Base, Summary: ChangeSummary{Kind: q.Kind}}
		t := SongRoleTarget{Song: q.Song, Set: q.Setlist}
		var title string
		var err error
		if q.Kind == "setlist" {
			if t.Set < 1 || t.Song != 0 {
				return ErrBadChoice
			}
			title, err = x.prepareSet(ctx, tx, m.Workspace.ID, q)
		} else {
			if t.Set != 0 || t.Song < 1 {
				return ErrBadChoice
			}
			title, err = x.prepareSong(ctx, tx, m.Workspace.ID, q)
		}
		if err != nil {
			return err
		}
		var duplicate bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE workspace_id=? AND song_id IS nullif(?,0) AND setlist_id IS nullif(?,0) AND decision_kind=? AND decision_state='pending')`, m.Workspace.ID, t.Song, t.Set, q.Kind).Scan(&duplicate); err != nil {
			return err
		}
		if duplicate {
			return ErrConflict
		}
		b, err := json.Marshal(decisionRecord{Target: t, Change: x, Guest: guest})
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope,kind,workspace_id,title,song_id,setlist_id,created_by,created_at,last_at,decision_kind,decision_json,decision_due,decision_state)
    VALUES('internal','topic',?,?,?,?,?,?,?,?,?,?,'pending')`, m.Workspace.ID, title, nullable(t.Song), nullable(t.Set), m.ID, at, at, q.Kind, string(b), q.Deadline)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return Conv{}, err
	}
	return s.Conv(ctx, m, id)
}

func (x *changeRecord) prepareSet(ctx context.Context, tx *sql.Tx, ws int64, q ChangeProposal) (string, error) {
	sl, err := scanSetlist(tx.QueryRowContext(ctx, `SELECT id,name,rev,body_json,updated_at FROM setlists WHERE id=? AND workspace_id=?`, q.Setlist, ws))
	if err != nil {
		return "", err
	}
	if sl.Rev != q.Base {
		return "", ErrStale
	}
	var body map[string]json.RawMessage
	var items []json.RawMessage
	if json.Unmarshal(sl.Body, &body) != nil || json.Unmarshal(body["items"], &items) != nil {
		return "", ErrBadChoice
	}
	if q.From < 0 || q.From > len(items) || q.To < 0 || q.From == q.To || (q.From == 0) != (q.Add > 0) {
		return "", ErrBadChoice
	}
	var item json.RawMessage
	var song struct{ Song int64 }
	x.Summary.Before = "Toevoegen"
	if q.From == 0 {
		if len(items) >= 200 {
			return "", ErrBadChoice
		}
		song.Song, x.Add = q.Add, q.Add
		item = json.RawMessage(fmt.Sprintf(`{"song":%d}`, q.Add))
	} else {
		item = items[q.From-1]
		if err := json.Unmarshal(item, &song); err != nil {
			return "", err
		}
		items = slices.Delete(items, q.From-1, q.From)
		x.Summary.Before = fmt.Sprintf("Plek %d", q.From)
	}
	name := "Pauze"
	if song.Song > 0 {
		if err := tx.QueryRowContext(ctx, `SELECT title FROM songs WHERE workspace_id=? AND id=? AND version_of IS NULL AND deleted_at IS NULL AND (?=0 OR archived_at IS NULL)`, ws, song.Song, x.Add).Scan(&name); err != nil {
			return "", changeLookup(err)
		}
	}
	if q.To > len(items)+1 {
		return "", ErrBadChoice
	}
	x.Summary.After = "Uit de setlijst"
	if q.To > 0 {
		x.Summary.After = fmt.Sprintf("Plek %d", q.To)
		items = slices.Insert(items, q.To-1, item)
	}
	body["items"], err = json.Marshal(items)
	if err != nil {
		return "", err
	}
	x.PriorSet = sl.Body
	x.NextSet, err = json.Marshal(body)
	return "Setlijst · " + name, err
}

func (x *changeRecord) prepareSong(ctx context.Context, tx *sql.Tx, ws int64, q ChangeProposal) (string, error) {
	err := tx.QueryRowContext(ctx, `SELECT coalesce(band_row,id),status,status_epoch,ref_epoch FROM songs WHERE workspace_id=? AND id=? AND version_of IS NULL AND deleted_at IS NULL AND archived_at IS NULL`, ws, q.Song).Scan(&x.Row, &x.Status, &x.StatusEpoch, &x.RefEpoch)
	if err != nil {
		return "", changeLookup(err)
	}
	h, err := readHead(ctx, tx, ws, x.Row)
	if err != nil {
		return "", err
	}
	if h.id != q.Base {
		return "", ErrStale
	}
	switch q.Kind {
	case "stop":
		if q.Status != x.Status {
			return "", ErrStale
		}
		x.Summary.Before, x.Summary.After = x.Status, "Niet meer spelen"
		return "Niet meer spelen", nil
	case "reference":
		var at int64
		err = tx.QueryRowContext(ctx, `SELECT recording_id,chapter,set_at FROM song_refs WHERE workspace_id=? AND song_id=?`, ws, q.Song).Scan(&x.Previous.Recording, &x.Previous.Chapter, &at)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return "", err
		}
		if at != q.ReferenceAt {
			return "", ErrStale
		}
		if q.Recording <= 0 || q.RecordingRev <= 0 || q.Chapter == "" || q.Recording == x.Previous.Recording && q.Chapter == x.Previous.Chapter {
			return "", ErrBadChoice
		}
		x.Pick = decisionTake{Recording: q.Recording, Rev: q.RecordingRev, Chapter: q.Chapter}
		if _, err = x.Pick.check(ctx, tx, ws, q.Song); err != nil {
			return "", err
		}
		x.Summary.Before = "Geen referentie"
		if at != 0 {
			if _, err = x.Previous.check(ctx, tx, ws, q.Song); err != nil {
				return "", err
			}
			x.Summary.Before = "Huidige referentie"
		}
		x.Summary.After = "Opname niet meer gedeeld"
		return "Referentietake", nil
	case "key":
		if h.sheetID.Int64 != 0 {
			var rev int64
			var raw string
			if err = tx.QueryRowContext(ctx, `SELECT rev,body_json FROM voicing_sheets WHERE id=? AND workspace_id=?`, h.sheetID.Int64, ws).Scan(&rev, &raw); err != nil {
				return "", err
			}
			if q.Sheet == nil || q.Sheet.ID != h.sheetID.Int64 || q.Sheet.Rev != rev {
				return "", ErrStale
			}
			x.Grip, x.OldGrip = q.Sheet, json.RawMessage(raw)
		} else if q.Sheet != nil {
			return "", ErrBadChoice
		}
	}
	return x.prepareChart(h.body, q)
}

var changeField = regexp.MustCompile(`(?i)^\s*(key|toonsoort|toon|tempo|bpm|(?:notes?|notities?|opmerking(?:en)?|let op)\s*:\s*einde)\s*:\s*(.*?)\s*$`)
var tempoNumber = regexp.MustCompile(`^\d+(?:[.,]\d+)?`)
var tabStaff = regexp.MustCompile(`^\s*(?:[a-gA-G][#b]?)?\s*[|:][-0-9a-zA-Z/\\~()^| :*.<>+#=]+$`)

func (x *changeRecord) prepareChart(body string, q ChangeProposal) (string, error) {
	var title, field, value string
	switch q.Kind {
	case "tempo":
		if q.BPM < 30 || q.BPM > 300 {
			return "", ErrBadChoice
		}
		title, field, value = "Tempo", "Tempo: ", strconv.Itoa(q.BPM)
	case "ending":
		value = strings.TrimSpace(q.Ending)
		if value == "" || len([]rune(value)) > 180 || strings.ContainsAny(value, "\n\r") {
			return "", ErrBadChoice
		}
		title, field = "Einde", "Notes: Einde: "
	case "key":
		if q.Steps == 0 || q.Steps < -11 || q.Steps > 11 {
			return "", ErrBadChoice
		}
		title, field = "Toonsoort", "Key: "
	default:
		return "", ErrBadChoice
	}
	rows := strings.Split(body, "\n")
	index, music := -1, 0
	before := ""
	for i, l := range rows {
		if reHeader.MatchString(l) {
			music = i
			break
		}
		kv := changeField.FindStringSubmatch(l)
		if kv == nil {
			continue
		}
		name := strings.ToLower(kv[1])
		kind := "ending"
		switch name {
		case "tempo", "bpm":
			kind = "tempo"
		case "key", "toonsoort", "toon":
			kind = "key"
		}
		if kind != q.Kind {
			continue
		}
		if index >= 0 {
			return "", ErrBadChoice
		}
		index, before = i, kv[2]
	}
	x.Lines = map[int]string{}
	if q.Kind == "key" {
		if index < 0 || before == "" {
			return "", ErrBadChoice
		}
		// The editor pads lyrics under longer chord names and moves tab frets.
		// Never let a transposition replace words, sections or other metadata.
		next := strings.Split(q.Body, "\n")
		if len(next) != len(rows) {
			return "", ErrBadChoice
		}
		kv := changeField.FindStringSubmatch(next[index])
		if kv == nil {
			return "", ErrBadChoice
		}
		value = kv[2]
		flat := value == scat.TransposeChord(before, q.Steps, true)
		if value == before || (!flat && value != scat.TransposeChord(before, q.Steps, false)) {
			return "", ErrBadChoice
		}
		// If neither name needs an accidental, F and the minor flat
		// keys still determine how to spell the chords below them.
		if value == scat.TransposeChord(before, q.Steps, false) {
			flat = scat.FlatKey(value)
		}
		compact := func(s string) string { return strings.Join(strings.Fields(s), "") }
		for i, line := range next {
			if i == index {
				continue
			}
			old := rows[i]
			// Header metadata must be byte-identical. Only music rows can
			// change, and chord lines must agree with the requested key.
			if i < music {
				if old != line {
					return "", ErrBadChoice
				}
				continue
			}
			if compact(scat.TransposeChart(old, q.Steps, flat)) != compact(line) &&
				!(tabStaff.MatchString(old) && tabStaff.MatchString(line) && strings.Contains(old, "--") && strings.Contains(line, "--")) {
				return "", ErrBadChoice
			}
			if old != line {
				x.Lines[i] = line
			}
		}
	}
	if q.Kind == "tempo" && tempoNumber.MatchString(before) {
		value += tempoNumber.ReplaceAllString(before, "")
	}
	if before == value {
		return "", ErrBadChoice
	}
	x.Summary.Before, x.Summary.After = before, value
	if index < 0 {
		x.Insert = field + value + "\n"
	} else {
		x.Lines[index] = field + value
		if strings.HasSuffix(rows[index], "\r") {
			x.Lines[index] += "\r"
		}
	}
	if len(x.chart(body)) > 200<<10 {
		return "", ErrBadChoice
	}
	return title, nil
}

func (x *changeRecord) chart(body string) string {
	rows := strings.Split(body, "\n")
	for i, line := range x.Lines {
		rows[i] = line
	}
	return x.Insert + strings.Join(rows, "\n")
}

func (p *decisionTake) check(ctx context.Context, q queryExec, ws, song int64) (string, error) {
	var name string
	var rev int64
	err := q.QueryRowContext(ctx, `SELECT r.rev,r.name||' · take '||(j.key+1),coalesce(json_extract(j.value,'$.start'),0)
 FROM recordings r,json_each(r.chapters_json) j
 WHERE r.workspace_id=? AND r.id=? AND r.visibility='band' AND r.parent_id IS NULL
 AND r.state!='uploading' AND r.kind IN ('session','home') AND json_extract(j.value,'$.song')=?
 AND json_extract(j.value,'$.id')=?`, ws, p.Recording, song, p.Chapter).Scan(&rev, &name, &p.Start)
	if err != nil {
		return "", changeLookup(err)
	}
	if p.Rev != 0 && p.Rev != rev {
		return "", ErrStale
	}
	p.Rev = rev
	return name, nil
}

func changeLookup(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// All preconditions are checked before the first write. The state transition
// and its inverse share the deadline worker's transaction with the target.
func (x *changeRecord) apply(ctx context.Context, tx *sql.Tx, m Member, t SongRoleTarget, undo bool) error {
	ws := m.Workspace.ID
	expected := x.Base
	if undo {
		expected = x.Result
	}
	if x.Summary.Kind == "setlist" {
		if x.Add != 0 && !undo {
			var active bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id=? AND workspace_id=? AND version_of IS NULL AND deleted_at IS NULL AND archived_at IS NULL)`, x.Add, ws).Scan(&active); err != nil {
				return err
			}
			if !active {
				return ErrStale
			}
		}
		body := x.NextSet
		if undo {
			body = x.PriorSet
		}
		res, err := tx.ExecContext(ctx, `UPDATE setlists SET body_json=?,rev=rev+1,updated_at=? WHERE workspace_id=? AND id=? AND rev=?`, string(body), now(), ws, t.Set, expected)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		x.Result = expected + 1
		return nil
	}
	var row, statusEpoch, refEpoch int64
	var archived bool
	err := tx.QueryRowContext(ctx, `SELECT coalesce(band_row,id),status_epoch,ref_epoch,archived_at IS NOT NULL FROM songs WHERE id=? AND workspace_id=? AND deleted_at IS NULL AND version_of IS NULL`, t.Song, ws).Scan(&row, &statusEpoch, &refEpoch, &archived)
	if err != nil {
		return changeLookup(err)
	}
	if x.Row != row || archived != (undo && x.Summary.Kind == "stop") {
		return ErrStale
	}
	h, err := readHead(ctx, tx, ws, row)
	if err != nil {
		return err
	}
	if h.id != expected {
		return ErrStale
	}
	x.Result = h.id
	switch x.Summary.Kind {
	case "stop":
		if statusEpoch != x.StatusEpoch {
			return ErrStale
		}
		status := StatusNietMeer
		if undo {
			status = x.Status
		}
		if _, err = setStatus(ctx, tx, ws, t.Song, status); err != nil {
			return err
		}
		x.StatusEpoch++
		return settleProposals(ctx, tx, m, t.Song, status)
	case "reference":
		if refEpoch != x.RefEpoch {
			return ErrStale
		}
		if _, err = x.Pick.check(ctx, tx, ws, t.Song); err != nil {
			return err
		}
		if x.Previous.Recording != 0 {
			if _, err = x.Previous.check(ctx, tx, ws, t.Song); err != nil {
				return err
			}
		}
		pick := x.Pick
		if undo {
			pick = x.Previous
		}
		x.RefEpoch++
		if pick.Recording == 0 {
			_, err = tx.ExecContext(ctx, `DELETE FROM song_refs WHERE workspace_id=? AND song_id=?`, ws, t.Song)
			return err
		}
		return setSongRef(ctx, tx, m, t.Song, pick.Recording, pick.Chapter)
	case "tempo", "ending", "key":
		var body string
		kind, label := "text", "Voorstel toegepast"
		if undo {
			kind, label = "restore", "Voorstel teruggedraaid"
			if err := tx.QueryRowContext(ctx, `SELECT body FROM revisions WHERE id=? AND song_id=?`, x.Base, row).Scan(&body); err != nil {
				return changeLookup(err)
			}
		} else {
			if x.Summary.Kind == "key" {
				kind = "transpose"
			}
			body = x.chart(h.body)
		}
		if x.Grip != nil {
			sh := *x.Grip
			if undo {
				sh.Body = x.OldGrip
			}
			changed, stale, err := applySheet(ctx, tx, ws, row, h.sheetID, &sh)
			if err != nil {
				return err
			}
			if stale {
				return ErrStale
			}
			if changed {
				x.Grip.Rev++
			}
			x.Grip.Body = nil
		}
		if err = commitRevision(ctx, tx, row, h, m.ID, body, kind, label, true); err != nil {
			return err
		}
		if err = syncBand(ctx, tx, row); err != nil {
			return err
		}
		return tx.QueryRowContext(ctx, `SELECT head_revision_id FROM songs WHERE id=?`, row).Scan(&x.Result)
	default:
		return ErrBadChoice
	}
}

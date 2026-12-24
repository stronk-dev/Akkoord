package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// Gespeeld from the night's recordings (DESIGN §9, "Played log from the
// recording"). A planner event's played entry fills itself from the band's
// recordings of that night: every chapter linked to a band song counts as
// played, in recorded order, with the band's published take of it; an
// unlinked chapter with a real title ("Superstition", not "Nummer 3") is a
// title-only song. The entry is derived (auto) until someone edits its list
// by hand; it is brought up to date whenever the log is read, so tagging,
// retagging or removing a segment shows up without a confirmation step.
//
// Privacy: only recordings the whole band sees feed it (visibility 'band':
// a shared source or a published take). A private round never does, not even
// for its uploader, and its unpublished chapters stay out of the log.

// nightEvent is a planner event as the played log needs it.
type nightEvent struct {
	ID          int64
	Day, Part   string
	Kind, Place string
	Setlist     int64
	SetlistName string
	State       string
}

// One sync at a time per process: two concurrent reads must not both create
// an event's entry.
var nightMu sync.Mutex

// bandNightRec: a recording of this night that the whole band sees: one
// whose home night is the afspraak's (S96: also a losse opname added to it,
// never one taken loose with Loshalen). A recording without a night yet (an
// older writer) without an explicit appointment must identify exactly one
// calendar entry in its day part (or whole day when part is unknown).
// Loose recordings and song tracks (kind != 'session', migration 0040) are no night's.
const bandNightRec = `r.workspace_id = e.workspace_id AND r.parent_id IS NULL AND r.state != 'uploading' AND r.visibility = 'band' AND r.kind = 'session'
	AND CASE WHEN r.night_id IS NOT NULL THEN EXISTS (SELECT 1 FROM nights g WHERE g.id = ` + recHomeSQL + ` AND g.event_id = e.id)
	ELSE (r.event_id = e.id OR (r.event_id IS NULL AND r.day = e.day
		AND (r.part = e.part OR coalesce(r.part,'') = '')
		AND NOT EXISTS (SELECT 1 FROM events o WHERE o.workspace_id = e.workspace_id AND o.day = e.day
			AND o.id != e.id AND (coalesce(r.part,'') = '' OR o.part = r.part)))) END`

// syncNights brings the entries of the band's events (or only event `only`)
// in line with their recordings and returns each event's derived songs.
func (s *Store) syncNights(ctx context.Context, ws, only int64) (map[int64][]PlayedItem, error) {
	nightMu.Lock()
	defer nightMu.Unlock()
	q := `SELECT e.id, e.day, e.part, e.kind, e.place, coalesce(e.setlist_id, 0), coalesce(l.name, ''), e.state
		FROM events e LEFT JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.workspace_id = ?`
	args := []any{ws}
	if only > 0 {
		q += ` AND e.id = ?`
		args = append(args, only)
	}
	q += ` AND (EXISTS (SELECT 1 FROM recordings r WHERE ` + bandNightRec + `)
		OR EXISTS (SELECT 1 FROM played p WHERE p.workspace_id = e.workspace_id AND p.event_id = e.id AND p.auto = 1))`
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	var evs []nightEvent
	for rows.Next() {
		var e nightEvent
		if err := rows.Scan(&e.ID, &e.Day, &e.Part, &e.Kind, &e.Place, &e.Setlist, &e.SetlistName, &e.State); err != nil {
			rows.Close()
			return nil, err
		}
		evs = append(evs, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := map[int64][]PlayedItem{}
	for _, e := range evs {
		var items []PlayedItem
		if e.State == "bevestigd" { // never for a proposal, an option or a cancelled plan
			if items, err = nightItems(ctx, s.DB, ws, e); err != nil {
				return nil, err
			}
		}
		if items, err = s.reconcile(ctx, ws, e, items); err != nil {
			return nil, err
		}
		out[e.ID] = items
	}
	return out, nil
}

// autoTitle: a title the analysis or the editor gave, not a name for a song.
var autoTitle = regexp.MustCompile(`(?i)^(nummer( \d+)?|pauze)?$`)

type nightChapter struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Song  int64  `json:"song"`
}

// nightItems: the songs of event e's night, in recorded order, each with the
// band's take of it when one is published.
func nightItems(ctx context.Context, q queryer, ws int64, e nightEvent) ([]PlayedItem, error) {
	rows, err := q.QueryContext(ctx, `SELECT r.id, coalesce(r.source_id, 0), r.source_rev, r.chapters_json,
		coalesce((SELECT CAST(j.key AS INTEGER) FROM recordings sr, json_each(sr.chapters_json) j
			WHERE sr.id = r.source_id AND json_extract(j.value, '$.id') = r.source_chapter), 0)
		FROM recordings r, events e WHERE e.workspace_id = ? AND e.id = ? AND `+bandNightRec+` ORDER BY r.id`, ws, e.ID)
	if err != nil {
		return nil, err
	}
	type rec struct {
		id, source, sourceRev int64
		chapters              []nightChapter
		pos                   int
	}
	var recs []rec
	in := map[int64]bool{}
	for rows.Next() {
		var r rec
		var ch string
		if err := rows.Scan(&r.id, &r.source, &r.sourceRev, &ch, &r.pos); err != nil {
			rows.Close()
			return nil, err
		}
		json.Unmarshal([]byte(ch), &r.chapters)
		recs = append(recs, r)
		in[r.id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(recs) == 0 {
		return nil, err
	}
	// The band's takes of these sources' chapters (a source chapter has at
	// most one published take).
	type chKey struct {
		source int64
		ch     string
	}
	takes := map[chKey]int64{}
	trows, err := q.QueryContext(ctx, `SELECT id, source_id, source_chapter FROM recordings
		WHERE workspace_id = ? AND source_id IS NOT NULL AND source_rev > 0 AND visibility = 'band' AND state = 'published' AND parent_id IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	for trows.Next() {
		var id, src int64
		var ch string
		if err := trows.Scan(&id, &src, &ch); err != nil {
			trows.Close()
			return nil, err
		}
		if in[src] {
			takes[chKey{src, ch}] = id
		}
	}
	trows.Close()

	type keyed struct {
		root int64
		pos  int
		it   PlayedItem
	}
	var all []keyed
	item := func(c nightChapter) (PlayedItem, bool) {
		if c.Song > 0 {
			return PlayedItem{Song: c.Song}, true
		}
		t := strings.TrimSpace(c.Title)
		if autoTitle.MatchString(t) {
			return PlayedItem{}, false
		}
		return PlayedItem{Title: t}, true
	}
	for _, r := range recs {
		if r.sourceRev > 0 { // a published take
			if in[r.source] || len(r.chapters) == 0 {
				continue // its source is the band's too: counted there
			}
			it, ok := item(r.chapters[0])
			if !ok {
				continue
			}
			it.Take = r.id
			root := r.source
			if root == 0 {
				root = r.id
			}
			all = append(all, keyed{root, r.pos, it})
			continue
		}
		for i, c := range r.chapters {
			it, ok := item(c)
			if !ok {
				continue
			}
			it.Take = takes[chKey{r.id, c.ID}]
			all = append(all, keyed{r.id, i, it})
		}
	}
	sort.SliceStable(all, func(i, j int) bool {
		if all[i].root != all[j].root {
			return all[i].root < all[j].root
		}
		return all[i].pos < all[j].pos
	})
	items := make([]PlayedItem, 0, len(all))
	for _, k := range all {
		items = append(items, k.it)
	}

	// A title-only song named like a band song is that song.
	byTitle := map[string]int64{}
	srows, err := q.QueryContext(ctx, `SELECT id, title FROM songs WHERE workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL ORDER BY id DESC`, ws)
	if err != nil {
		return nil, err
	}
	for srows.Next() {
		var id int64
		var t string
		if err := srows.Scan(&id, &t); err != nil {
			srows.Close()
			return nil, err
		}
		if t = strings.ToLower(strings.TrimSpace(t)); t != "" {
			byTitle[t] = id // the oldest song wins
		}
	}
	srows.Close()
	for i := range items {
		if items[i].Song == 0 {
			if id, ok := byTitle[strings.ToLower(items[i].Title)]; ok {
				items[i] = PlayedItem{Song: id, Take: items[i].Take}
			}
		}
	}

	// Only the gig arrangement can come from the setlist. Its instructions
	// are not observations about the performance.
	if e.Setlist > 0 {
		var body string
		if err := q.QueryRowContext(ctx, `SELECT body_json FROM setlists WHERE workspace_id = ? AND id = ?`, ws, e.Setlist).Scan(&body); err == nil {
			var sl struct {
				Items []nightArrangement `json:"items"`
			}
			if json.Unmarshal([]byte(body), &sl) == nil {
				applyNightPlan(items, sl.Items)
			}
		} else if err != sql.ErrNoRows {
			return nil, err
		}
	}
	return items, nil
}

type nightArrangement struct {
	Song      int64 `json:"song"`
	Version   int64 `json:"version"`
	Transpose int   `json:"transpose"`
	Capo      *int  `json:"capo"`
}

// Pair repeats of the same song in playing order. When there are missing
// or extra takes, use only a single unambiguous arrangement.
func applyNightPlan(items []PlayedItem, plan []nightArrangement) {
	positions := map[int64][]int{}
	for i, it := range items {
		if it.Song > 0 {
			positions[it.Song] = append(positions[it.Song], i)
		}
	}
	bySong := map[int64][]nightArrangement{}
	for _, x := range plan {
		bySong[x.Song] = append(bySong[x.Song], x)
	}
	for song, indices := range positions {
		choices := bySong[song]
		if len(choices) == 0 {
			continue
		}
		if len(choices) != len(indices) {
			first := choices[0]
			ambiguous := false
			for _, x := range choices[1:] {
				if first.Version != x.Version || first.Transpose != x.Transpose || (first.Capo == nil) != (x.Capo == nil) || (first.Capo != nil && *first.Capo != *x.Capo) {
					ambiguous = true
					break
				}
			}
			if ambiguous {
				continue
			}
		}
		for n, i := range indices {
			x := choices[0]
			if len(choices) == len(indices) {
				x = choices[n]
			}
			items[i].Version, items[i].Transpose, items[i].Capo = x.Version, x.Transpose, x.Capo
		}
	}
}

// reconcile writes event e's entry: created from its recording, rewritten
// while it follows the recording, removed when the recording holds no songs
// any more; an entry edited by hand is left as it is. Returns the derived
// songs (with takes) of the night.
func (s *Store) reconcile(ctx context.Context, ws int64, e nightEvent, derived []PlayedItem) ([]PlayedItem, error) {
	var id int64
	var auto bool
	var day, kind, place string
	var setlist int64
	err := s.DB.QueryRowContext(ctx, `SELECT id, auto, day, kind, place, coalesce(setlist_id, 0) FROM played
		WHERE workspace_id = ? AND event_id = ? ORDER BY id LIMIT 1`, ws, e.ID).Scan(&id, &auto, &day, &kind, &place, &setlist)
	if err == sql.ErrNoRows {
		id = 0
	} else if err != nil {
		return nil, err
	}
	if id > 0 && !auto {
		return derived, nil
	}
	var prev []PlayedItem
	if id > 0 {
		p, err := s.playedRow(ctx, ws, id)
		if err != nil {
			return nil, err
		}
		prev = p.Items
		// Avoid taking the writer for unchanged nights on every log read.
		if len(derived) > 0 && sameItems(derived, prev) && day == e.Day && kind == e.Kind && place == e.Place && setlist == e.Setlist {
			return derived, nil
		}
	} else if len(derived) == 0 {
		return derived, nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// Reserve SQLite's writer before freezeItems reads song revisions. This
	// touches no rows and honors busy_timeout if a recording job is writing.
	// Upgrading an existing read snapshot instead can fail immediately.
	if _, err := tx.ExecContext(ctx, `UPDATE played SET rev=rev WHERE 0`); err != nil {
		return nil, err
	}
	// A member can have saved a manual correction while we waited for
	// SQLite. Do not overwrite that correction or create another entry.
	var liveID int64
	var liveAuto bool
	err = tx.QueryRowContext(ctx, `SELECT id,auto FROM played WHERE workspace_id=? AND event_id=? ORDER BY id LIMIT 1`, ws, e.ID).Scan(&liveID, &liveAuto)
	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}
	if liveID != id || liveID != 0 && !liveAuto {
		return derived, nil
	}
	items, err := freezeItems(ctx, tx, ws, append([]PlayedItem(nil), derived...), prev, false)
	if err != nil {
		return nil, err
	}
	t := now()
	switch {
	case id == 0 && len(items) == 0:
		return derived, nil
	case id == 0:
		res, err := tx.ExecContext(ctx, `INSERT INTO played(workspace_id, day, kind, place, note, setlist_id, setlist_name, event_id, auto, created_at, updated_at)
			VALUES (?,?,?,?,'',?,?,?,1,?,?)`, ws, e.Day, e.Kind, e.Place, nullable(e.Setlist), e.SetlistName, e.ID, t, t)
		if err != nil {
			return nil, err
		}
		id, _ = res.LastInsertId()
		if err := syncNights(ctx, tx, ws, 0, nightPlayed.name); err != nil {
			return nil, err
		}
	case len(items) == 0:
		if _, err := tx.ExecContext(ctx, `DELETE FROM played WHERE id = ?`, id); err != nil {
			return nil, err
		}
		return derived, tx.Commit()
	case sameItems(items, prev) && day == e.Day && kind == e.Kind && place == e.Place && setlist == e.Setlist:
		return derived, nil
	default:
		name := e.SetlistName
		if _, err := tx.ExecContext(ctx, `UPDATE played SET day = ?, kind = ?, place = ?, setlist_id = ?, setlist_name = ?, rev = rev + 1, updated_at = ? WHERE id = ?`,
			e.Day, e.Kind, e.Place, nullable(e.Setlist), name, t, id); err != nil {
			return nil, err
		}
	}
	if err := writeItems(ctx, tx, id, items); err != nil {
		return nil, err
	}
	return derived, tx.Commit()
}

// attachTakes links each item of an event's entry to its take of that night:
// the first derived song (or title) not yet used, in order.
func attachTakes(ps []Played, nights map[int64][]PlayedItem) {
	for i := range ps {
		p := &ps[i]
		d, ok := nights[p.Event]
		if p.Event == 0 || !ok {
			continue
		}
		p.Recorded = len(d)
		used := make([]bool, len(d))
		for k := range p.Items {
			it := &p.Items[k]
			for j, x := range d {
				if used[j] || x.Song != it.Song || (it.Song == 0 && !strings.EqualFold(x.Title, strings.TrimSpace(it.Title))) {
					continue
				}
				used[j] = true
				it.Take = x.Take
				break
			}
		}
	}
}

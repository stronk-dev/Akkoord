package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/remark"
)

// Opmerkingen (G25 B4, DESIGN §4f): every remark about a song is one layer,
// read as the union of
//   - the song's own conversations (Overleg topics on the song, not proposals
//     or agenda notes), where a message may carry an anchor (text, bars, ref,
//     section);
//   - its section threads, whose messages are section remarks, the section
//     known by a stable reference to its header row (conversations.section_rev
//     and section_row), not by name;
//   - the conversations of its takes that the viewer may see (Conv applies
//     CanSeeConversation and so RecordingVisible), a message's time in at/at_end
//     (seconds); in a session, only the times inside this song's chapters.
// No data moves. Text, bars and section places are moved to the song's
// current revision on read (internal/remark.Reanchor), and stored back when
// that is certain; when it is not, the remark has no place (Plek kwijt).
//
// Outside the layer, by design: kanttekeningen (`>>` in the text, the band's
// agreement), own notes (margin_notes, private), and pen ink (drawings).

// Remark states.
const (
	RemarkOpen    = "open"    // open, with a place on the sheet
	RemarkNoPlace = "noplace" // open, no place on the sheet (a time without alignment, or Plek kwijt)
	RemarkDone    = "done"    // Klaar
	RemarkTalk    = "talk"    // about the song or take as a whole, no anchor
)

// SongRemark is one top-level message of the song's layer.
type SongRemark struct {
	Message
	Rec   int64         `json:"rec,omitempty"` // the take it was said on
	State string        `json:"state"`
	Lost  bool          `json:"lost,omitempty"` // Plek kwijt: its words, bars or section are not certainly found
	Place *remark.Place `json:"place,omitempty"`
}

// SongRemarks is the layer as the viewer may see it, on the song's current revision.
type SongRemarks struct {
	Rev   int64        `json:"rev"`
	Items []SongRemark `json:"items"`
}

// songRecsSQL: recordings of song ?2 in band ?1 the viewer ?3 may see (the
// library's song match: a published take by its chapter, a loose recording by
// its song, a session by any chapter).
const songRecsSQL = `SELECT r.id FROM recordings r WHERE r.workspace_id = ?1 AND r.parent_id IS NULL
	AND (r.state != 'uploading' OR r.uploaded_by = ?3) AND ` + `(CASE WHEN r.source_rev > 0 THEN json_extract(r.chapters_json, '$[0].song') = ?2
		WHEN r.kind != 'session' THEN r.song_id = ?2
		ELSE EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value, '$.song') = ?2) END)`

// recOfSong: is recording rec one of song's, and for a session the spans
// [start, end) of the song's chapters (nil: the whole recording).
func (s *Store) recOfSong(ctx context.Context, ws, song, rec, viewer int64) (bool, [][2]float64, error) {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(`+songRecsSQL+` AND r.id = ?4)`, ws, song, viewer, rec).Scan(&ok); err != nil || !ok {
		return false, nil, err
	}
	var kind string
	var rev int64
	s.DB.QueryRowContext(ctx, `SELECT kind, source_rev FROM recordings WHERE id = ?`, rec).Scan(&kind, &rev)
	if kind != KindSession || rev > 0 {
		return true, nil, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT coalesce(json_extract(j.value, '$.start'), 0), coalesce(json_extract(j.value, '$.end'), 1e9)
		FROM recordings r, json_each(r.chapters_json) j WHERE r.id = ? AND json_extract(j.value, '$.song') = ?`, rec, song)
	if err != nil {
		return false, nil, err
	}
	defer rows.Close()
	spans := [][2]float64{}
	for rows.Next() {
		var a, b float64
		if err := rows.Scan(&a, &b); err != nil {
			return false, nil, err
		}
		spans = append(spans, [2]float64{a, b})
	}
	return true, spans, rows.Err()
}

func inSpans(at *float64, spans [][2]float64) bool {
	if spans == nil {
		return true
	}
	if at == nil {
		return false // a session's general remark is about the night, not this song
	}
	for _, sp := range spans {
		if *at >= sp[0] && *at < sp[1] {
			return true
		}
	}
	return false
}

// songLayerConv: is conversation c part of song's own layer (not a take's)?
func songLayerConv(c Conv, song int64) bool {
	return c.Song == song && c.Kind == KindTopic && c.Recording == 0 && c.Event == 0 && c.Setlist == 0 && c.Item == ""
}

// revText reads revisions of one song once per call.
type revText struct {
	s     *Store
	ctx   context.Context
	ws    int64
	song  int64
	cache map[int64]*string
}

func (r *revText) get(rev int64) (string, bool) {
	if v, ok := r.cache[rev]; ok {
		return derefOK(v)
	}
	body, err := r.s.RevisionBody(r.ctx, r.ws, r.song, rev)
	if err != nil {
		r.cache[rev] = nil
		return "", false
	}
	r.cache[rev] = &body
	return body, true
}

func derefOK(v *string) (string, bool) {
	if v == nil {
		return "", false
	}
	return *v, true
}

// moved: the anchor on the head text, or nil when it has no certain place there.
func (r *revText) moved(a remark.Anchor, head string, headRev int64) *remark.Anchor {
	if a.Rev == headRev {
		return &a
	}
	old, ok := r.get(a.Rev)
	if !ok {
		return nil
	}
	n := remark.Reanchor(old, head, a)
	if n != nil {
		n.Rev = headRev
	}
	return n
}

func anchorJSON(a remark.Anchor) string {
	b, _ := json.Marshal(a)
	return string(b)
}

// SongRemarks lists the song's layer for m. Text, bars and section anchors
// that moved for certain are stored on the head revision (lazily, without
// making the message changed for live pages).
func (s *Store) SongRemarks(ctx context.Context, m Member, song int64) (SongRemarks, error) {
	ws := m.Workspace.ID
	doc, err := s.Song(ctx, ws, song)
	if err != nil {
		return SongRemarks{}, err
	}
	out := SongRemarks{Rev: doc.Rev, Items: []SongRemark{}}
	texts := &revText{s: s, ctx: ctx, ws: ws, song: song, cache: map[int64]*string{}}
	convs, err := s.convs(ctx, m, ConvFilter{Song: song})
	if err != nil {
		return out, err
	}
	type src struct {
		conv    Conv
		rec     int64
		spans   [][2]float64
		section *remark.Anchor // a section thread's header
		lost    bool           // a section thread whose header is not certainly found
	}
	var srcs []src
	for _, c := range convs {
		if !songLayerConv(c, song) {
			continue
		}
		sc := src{conv: c}
		if c.Section != "" {
			sc.section, sc.lost = s.sectionRef(ctx, c, texts, doc.Body, doc.Rev)
		}
		srcs = append(srcs, sc)
	}
	rows, err := s.DB.QueryContext(ctx, songRecsSQL, ws, song, m.ID)
	if err != nil {
		return out, err
	}
	var recs []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return out, err
		}
		recs = append(recs, id)
	}
	rows.Close()
	for _, rec := range recs {
		cs, err := s.convs(ctx, m, ConvFilter{Recording: rec})
		if err != nil {
			return out, err
		}
		if len(cs) == 0 {
			continue
		}
		_, spans, err := s.recOfSong(ctx, ws, song, rec, m.ID)
		if err != nil {
			return out, err
		}
		srcs = append(srcs, src{conv: cs[0], rec: rec, spans: spans})
	}
	// The aligned sources, read once and only when a remark has a time (mapping through alignment, remarkalign.go).
	var clocks map[string][]remarkClock
	timed := func() map[string][]remarkClock {
		if clocks == nil {
			clocks = s.remarkClocks(ctx, m, song, texts, doc.Body, doc.Rev)
		}
		return clocks
	}
	for _, sc := range srcs {
		ms, err := s.messages(ctx, m, `m.conversation_id = ? AND m.parent_id IS NULL AND m.deleted = 0`, sc.conv.ID)
		if err != nil {
			return out, err
		}
		for _, msg := range ms {
			if sc.rec != 0 && !inSpans(msg.At, sc.spans) {
				continue
			}
			it := SongRemark{Message: msg, Rec: sc.rec}
			s.placeRemark(ctx, &it, sc.section, sc.lost, texts, doc.Body, doc.Rev, timed)
			out.Items = append(out.Items, it)
		}
	}
	order := map[string]int{RemarkOpen: 0, RemarkNoPlace: 1, RemarkTalk: 2, RemarkDone: 3}
	sort.SliceStable(out.Items, func(i, j int) bool {
		a, b := out.Items[i], out.Items[j]
		if order[a.State] != order[b.State] {
			return order[a.State] < order[b.State]
		}
		if a.Place != nil && b.Place != nil {
			pa, pb := a.Place.Spans[0], b.Place.Spans[0]
			if pa.Row != pb.Row {
				return pa.Row < pb.Row
			}
			if pa.From != pb.From {
				return pa.From < pb.From
			}
		}
		return a.ID < b.ID
	})
	return out, nil
}

// sectionRef: a section thread's header on the head text. The first read
// with a unique name sets its reference; later reads move it, and a rename
// in place carries the thread's name along.
func (s *Store) sectionRef(ctx context.Context, c Conv, texts *revText, head string, headRev int64) (*remark.Anchor, bool) {
	var rev, row sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT section_rev, section_row FROM conversations WHERE id = ?`, c.ID).Scan(&rev, &row)
	var a *remark.Anchor
	if rev.Valid && row.Valid {
		a = texts.moved(remark.Anchor{Kind: remark.KindSection, Rev: rev.Int64, Row: int(row.Int64), HasRow: true}, head, headRev)
		if a == nil {
			return &remark.Anchor{Kind: remark.KindSection, Name: c.Section}, true
		}
	} else if r, ok := remark.SectionRow(head, c.Section); ok {
		a = &remark.Anchor{Kind: remark.KindSection, Rev: headRev, Row: r, HasRow: true}
	} else {
		return &remark.Anchor{Kind: remark.KindSection, Name: c.Section}, true
	}
	name := remark.SectionName(head, a.Row)
	if name == "" {
		name = c.Section
	}
	if !rev.Valid || rev.Int64 != a.Rev || int(row.Int64) != a.Row || name != c.Section {
		s.DB.ExecContext(ctx, `UPDATE conversations SET section_rev = ?, section_row = ?, section = ? WHERE id = ?`, a.Rev, a.Row, name, c.ID)
	}
	return a, false
}

// placeRemark sets an item's anchor, state and place: its own anchor, else
// its take time, else its section thread's header; when that has no place,
// its second anchor's. A take's or the original's time is first mapped
// through the band's shared alignment of that source (timed, computed once
// per layer): dotted at the lines sung then, moved to the head like a text
// anchor; without one a take time has no place and the original's sits at
// its section by the `@` times.
func (s *Store) placeRemark(ctx context.Context, it *SongRemark, section *remark.Anchor, sectionLost bool, texts *revText, head string, headRev int64, timed func() map[string][]remarkClock) {
	var a *remark.Anchor
	own := false
	switch {
	case len(it.Anchor) > 0:
		var x remark.Anchor
		if json.Unmarshal(it.Anchor, &x) == nil {
			a, own = &x, true
		}
	case it.Rec != 0 && it.At != nil:
		a = &remark.Anchor{Kind: remark.KindTake, Rec: it.Rec, At: it.At, End: it.End}
	case section != nil:
		a = section
	}
	if a != nil {
		it.Anchor = json.RawMessage(anchorJSON(*a))
	}
	switch {
	case it.DoneAt != 0:
		it.State = RemarkDone
		return
	case a == nil:
		it.State = RemarkTalk
		return
	}
	var p *remark.Place
	lost := false
	if (a.Kind == remark.KindTake || a.Kind == remark.KindRef) && timed != nil {
		p = mappedPlace(*a, head, timed())
	}
	switch {
	case p != nil: // mapped through its source's alignment: the lines sung then
	case own:
		var n *remark.Anchor
		p, lost, n = s.placeAt(ctx, it.ID, "anchor_json", *a, texts, head, headRev)
		if n != nil {
			it.Anchor = json.RawMessage(anchorJSON(*n))
		}
	case a == section && sectionLost:
		lost = true
	default:
		p = remark.PlaceOf(*a, head, nil)
	}
	if p == nil && len(it.Second) > 0 {
		var b remark.Anchor
		if json.Unmarshal(it.Second, &b) == nil {
			q, _, n := s.placeAt(ctx, it.ID, "second_json", b, texts, head, headRev)
			if n != nil {
				it.Second = json.RawMessage(anchorJSON(*n))
			}
			p = q
		}
	}
	it.Place, it.Lost = p, lost && p == nil
	if p != nil {
		it.State = RemarkOpen
	} else {
		it.State = RemarkNoPlace
	}
}

// placeAt places a stored anchor on the head text. A text, bars or section
// anchor is moved there first; when that is certain and changed it is
// stored in col (without touching updated_at) and returned, when it is not
// the anchor is lost.
func (s *Store) placeAt(ctx context.Context, id int64, col string, a remark.Anchor, texts *revText, head string, headRev int64) (*remark.Place, bool, *remark.Anchor) {
	if a.Kind == remark.KindTake || a.Kind == remark.KindRef || !a.HasRow {
		return remark.PlaceOf(a, head, nil), false, nil
	}
	n := texts.moved(a, head, headRev)
	if n == nil {
		return nil, true, nil
	}
	if *n != a {
		s.DB.ExecContext(ctx, `UPDATE messages SET `+col+` = ? WHERE id = ?`, anchorJSON(*n), id)
	} else {
		n = nil
	}
	if n != nil {
		return remark.PlaceOf(*n, head, nil), false, n
	}
	return remark.PlaceOf(a, head, nil), false, nil
}

// ErrNotRemark: the message is not a remark about a song (a reply, or in a
// conversation that is no song's or take's).
var ErrNotRemark = errors.New("not a remark")

// SetDone marks a remark Klaar (done) or open again (the undo). Anyone in
// the band who can read it may; a reply has no state of its own.
func (s *Store) SetDone(ctx context.Context, m Member, id int64, done bool) (Message, error) {
	c, err := s.Message(ctx, m, id)
	if err != nil {
		return c, err
	}
	if c.Deleted {
		return c, ErrNotFound
	}
	conv, err := s.Conv(ctx, m, c.Conv)
	if err != nil {
		return c, err
	}
	if c.Parent != 0 || (conv.Song == 0 && conv.Recording == 0) || !bandScope(conv.Scope) {
		return c, ErrNotRemark
	}
	if err := s.checkTopicLock(ctx, c.Conv); err != nil {
		return c, err
	}
	now := nowMS()
	if done {
		_, err = s.DB.ExecContext(ctx, `UPDATE messages SET done_at = coalesce(done_at, ?), done_by = coalesce(done_by, ?), updated_at = ? WHERE id = ?`, now, nullable(m.ID), now, id)
	} else {
		_, err = s.DB.ExecContext(ctx, `UPDATE messages SET done_at = NULL, done_by = NULL, updated_at = ? WHERE id = ?`, now, id)
	}
	if err != nil {
		return c, err
	}
	return s.Message(ctx, m, id)
}

// SongConv finds or starts the song's own conversation, where remarks on
// the sheet and the reference go: the band's oldest topic on the song as a
// whole.
func (s *Store) SongConv(ctx context.Context, m Member, song int64) (Conv, error) {
	find := func() (Conv, bool, error) {
		cs, err := s.convs(ctx, m, ConvFilter{Song: song, Kind: KindTopic})
		if err != nil {
			return Conv{}, false, err
		}
		var best *Conv
		for i, c := range cs {
			if songLayerConv(c, song) && c.Section == "" && c.Scope == ScopeBand && c.Archived == 0 && (best == nil || c.ID < best.ID) {
				best = &cs[i]
			}
		}
		if best == nil {
			return Conv{}, false, nil
		}
		return *best, true, nil
	}
	if c, ok, err := find(); ok || err != nil {
		return c, err
	}
	doc, err := s.Song(ctx, m.Workspace.ID, song)
	if err != nil {
		return Conv{}, err
	}
	title := strings.TrimSpace(doc.Title)
	if title == "" {
		title = "Opmerkingen"
	}
	return s.CreateConv(ctx, m, Conv{Kind: KindTopic, Title: title, Song: song}, "", nil)
}

// RecordingOfSong: is rec one of song's recordings that m may see, and is
// at inside the song's part of it (a session's chapters)?
func (s *Store) RecordingOfSong(ctx context.Context, m Member, song, rec int64, at *float64) (bool, error) {
	ok, spans, err := s.recOfSong(ctx, m.Workspace.ID, song, rec, m.ID)
	if err != nil || !ok {
		return false, err
	}
	if vis, err := s.RecordingVisible(ctx, rec, m); err != nil || !vis {
		return false, err
	}
	return inSpans(at, spans), nil
}

// RemarkSong: the song a message's remark is about (its conversation's
// song, or its take's), or 0.
func (s *Store) RemarkSong(ctx context.Context, m Member, c Message) int64 {
	if c.Song != 0 {
		return c.Song
	}
	var song int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(CASE WHEN r.source_rev > 0 THEN json_extract(r.chapters_json, '$[0].song')
			WHEN r.kind != 'session' THEN r.song_id
			ELSE (SELECT json_extract(j.value, '$.song') FROM json_each(r.chapters_json) j
				WHERE ?2 >= coalesce(json_extract(j.value, '$.start'), 0) AND ?2 < coalesce(json_extract(j.value, '$.end'), 1e9) LIMIT 1) END, 0)
		FROM conversations v JOIN recordings r ON r.id = v.recording_id WHERE v.id = ?1 AND r.workspace_id = ?3`, c.Conv, atOr(c.At), m.Workspace.ID).Scan(&song)
	return song
}

func atOr(at *float64) float64 {
	if at == nil {
		return -1
	}
	return *at
}

// remarkSpot: the song and the remark that message msg in conversation conv
// is about (G25 B10), so its notice opens the song at that remark: the
// thread's top message, when it is a remark with a place in the song's layer
// that m may see (an anchor on the song, a section thread, or a take's time
// inside a chapter of the take's song). Otherwise 0, 0: plain talk about the
// song stays in Overleg, and a take without a song opens the take.
func (s *Store) remarkSpot(ctx context.Context, m Member, conv, msg int64) (song, top int64) {
	var parent sql.NullInt64
	if s.DB.QueryRowContext(ctx, `SELECT parent_id FROM messages WHERE id = ? AND conversation_id = ?`, msg, conv).Scan(&parent) != nil {
		return 0, 0
	}
	top = msg
	if parent.Valid && parent.Int64 != 0 {
		top = parent.Int64
	}
	var anchor sql.NullString
	var at sql.NullFloat64
	var deleted bool
	if s.DB.QueryRowContext(ctx, `SELECT anchor_json, at, deleted FROM messages WHERE id = ? AND conversation_id = ?`, top, conv).Scan(&anchor, &at, &deleted) != nil || deleted {
		return 0, 0
	}
	c, err := s.Conv(ctx, m, conv)
	if err != nil || !bandScope(c.Scope) || c.Space != 0 {
		return 0, 0
	}
	switch {
	case c.Recording == 0 && c.Song != 0 && songLayerConv(c, c.Song):
		if (anchor.Valid && anchor.String != "" && anchor.String != "null") || c.Section != "" {
			return c.Song, top
		}
	case c.Recording != 0 && at.Valid:
		t := at.Float64
		song := s.takeSong(ctx, m.Workspace.ID, c.Recording, t)
		if song == 0 {
			return 0, 0
		}
		if ok, spans, err := s.recOfSong(ctx, m.Workspace.ID, song, c.Recording, m.ID); err == nil && ok && inSpans(&t, spans) {
			return song, top
		}
	}
	return 0, 0
}

// takeSong: the song a recording's moment at belongs to (songRecsSQL's
// match: a published take by its first chapter, a loose recording by its
// song, a session by the chapter around at), or 0.
func (s *Store) takeSong(ctx context.Context, ws, rec int64, at float64) int64 {
	var song int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(CASE WHEN r.source_rev > 0 THEN json_extract(r.chapters_json, '$[0].song')
		WHEN r.kind != 'session' THEN r.song_id
		ELSE (SELECT json_extract(j.value, '$.song') FROM json_each(r.chapters_json) j
			WHERE coalesce(json_extract(j.value, '$.start'), 0) <= ?3 AND ?3 < coalesce(json_extract(j.value, '$.end'), 1e9) LIMIT 1) END, 0)
		FROM recordings r WHERE r.id = ?2 AND r.workspace_id = ?1`, ws, rec, at).Scan(&song)
	return song
}

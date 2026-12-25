package store

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// Global search (Ctrl/⌘ K, docs/UX.md §4g). One query over a band's songs
// (and their versions), setlists, planner events, rehearsal notes,
// recordings, conversations and collecties, for a member of that band. Every group applies the same visibility rule as the
// item's own endpoint, and recordings are stricter than that: only what the
// band sees (visibility 'band'), never a private round (a session source),
// not even for its uploader or a helper, nor its chapters, markers or
// comments. Song text is matched (the searcher is a member of the band, who
// may read it); a hit there returns one short line of context, and the API
// never serves search to anyone outside the band.
//
// SearchBands resolves the account's memberships on the server. Each
// per-band search receives that band's own member, including their tier.
//
// A hit lands where it points (W38): a text hit at its section and line, a
// version's text on that version, a rehearsal note at the note. Labels are
// i18n keys with arguments (Label), so the reader's language renders them;
// names, places and quoted lines stay as written.

// Label is one piece of a hit's description: an i18n key (web/i18n) with its
// arguments, and N for a plural key, or a literal T (a name, a day, a quoted
// line, as written).
type Label struct {
	K string            `json:"k,omitempty"`
	T string            `json:"t,omitempty"`
	A map[string]string `json:"a,omitempty"`
	N *int              `json:"n,omitempty"`
}

// lbl: key k with argument pairs (name, value, …).
func lbl(k string, kv ...string) Label {
	l := Label{K: k}
	for i := 0; i+1 < len(kv); i += 2 {
		if l.A == nil {
			l.A = map[string]string{}
		}
		l.A[kv[i]] = kv[i+1]
	}
	return l
}

func lblp(l Label) *Label { return &l }

// facts drops empty literals and keys.
func facts(ls ...Label) []Label {
	var out []Label
	for _, l := range ls {
		if l.K == "" && strings.TrimSpace(l.T) == "" {
			continue
		}
		out = append(out, l)
	}
	return out
}

// SearchHit is one result.
type SearchHit struct {
	// Display the event kind and day part in the reader's language. Place
	// names and the (members-only) note excerpt stay as written.
	Event *EventLabel `json:"event,omitempty"`
	Band  string      `json:"band"`
	Kind  string      `json:"kind"` // song | setlist | event | note | recording | conv | collectie | chord | member
	ID    int64       `json:"id"`
	Title string      `json:"title"`           // as written; "" for an untitled song or set (the client names it)
	Facts []Label     `json:"facts,omitempty"` // artist, key, status, day, … (joined with " · ")
	HitL  *Label      `json:"hitl,omitempty"`  // where it matched, when not the title (search.inText …)
	Href  string      `json:"href"`
	T     *float64    `json:"t,omitempty"` // a recording: seconds of the hit (marker, timed comment)
	Take  bool        `json:"take,omitempty"`
	Kept  bool        `json:"kept,omitempty"`
	// A recording: its subtitle and context pills (takename.go).
	Subtitle string   `json:"subtitle,omitempty"`
	Ctx      *TakeCtx `json:"ctx,omitempty"`
}

// SearchLimit is the most hits per group.
const SearchLimit = 8

// SearchKinds lists the groups in display order.
var SearchKinds = []string{"song", "setlist", "event", "note", "recording", "conv", "collectie", "chord", "member"}

// likeArg makes q a LIKE pattern (lower case, % and _ escaped with \).
func likeArg(q string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(strings.ToLower(q)) + "%"
}

// contains: case-insensitive substring.
func contains(s, q string) bool { return strings.Contains(strings.ToLower(s), strings.ToLower(q)) }

// snippet: the line of text that holds q, trimmed to about 80 characters around it.
func snippet(text, q string) string {
	for _, line := range strings.Split(text, "\n") {
		i := strings.Index(strings.ToLower(line), strings.ToLower(q))
		if i < 0 {
			continue
		}
		r := []rune(strings.TrimSpace(line))
		if len(r) <= 80 {
			return string(r)
		}
		lr := []rune(strings.ToLower(string(r)))
		at := strings.Index(string(lr), strings.ToLower(q))
		at = len([]rune(string(lr)[:max(0, at)]))
		from := max(0, at-30)
		to := min(len(r), from+80)
		out := string(r[from:to])
		if from > 0 {
			out = "…" + out
		}
		if to < len(r) {
			out += "…"
		}
		return out
	}
	return ""
}

func clockOf(s float64) string {
	n := int(s)
	return fmt.Sprintf("%d:%02d", n/60, n%60)
}

// SearchBands is the account's own view. A lookup never switches the
// session's last band, nor trusts an account or workspace from the query.
func (s *Store) SearchBands(ctx context.Context, current Member, q, kind string) (map[string][]SearchHit, error) {
	if current.Account == 0 || current.ID == 0 || len([]rune(strings.TrimSpace(q))) < 2 {
		return nil, nil
	}
	return s.cells().searchBands(ctx, current, q, kind)
}

func (s localCells) searchBands(ctx context.Context, current Member, q, kind string) (map[string][]SearchHit, error) {
	// Match SessionMemberBand's local routing and server-day cut-off even
	// between an invaller's last night and the next expiry sweep. A pending
	// transition is omitted until it has a new authorised membership.
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id,m.tier,w.id,w.name,w.slug
        FROM members m JOIN workspaces w ON w.id=m.workspace_id
        JOIN band_cells bc ON bc.workspace_id=w.id AND bc.cell_id='local'
        WHERE m.account_id=? AND m.removed_at IS NULL
          AND (m.tier IN ('lid','aanhang') OR (m.tier='invaller' AND (m.invaller_until IS NULL OR m.invaller_until>=?)))
        ORDER BY m.id=? DESC,m.id`, current.Account, s.today(), current.ID)
	if err != nil {
		return nil, err
	}
	var members []Member
	names := map[string]int{}
	for rows.Next() {
		m := Member{Account: current.Account}
		if err := rows.Scan(&m.ID, &m.Tier, &m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug); err != nil {
			rows.Close()
			return nil, err
		}
		names[m.Workspace.Name]++
		members = append(members, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(members) == 0 || members[0].ID != current.ID {
		return nil, nil
	}
	out := map[string][]SearchHit{}
	seen := map[string]bool{}
	for _, m := range members {
		ws := m.Workspace
		results, err := s.Search(ctx, ws.ID, m, q, kind)
		if err != nil {
			return nil, err
		}
		for group, hits := range results {
			for _, hit := range hits {
				// Shared spaces can be reached through several of my bands.
				if group == "conv" {
					if seen[hit.Href] {
						continue
					}
					seen[hit.Href] = true
				}
				hit.Band = ws.Name
				if names[ws.Name] > 1 {
					hit.Band += " · " + ws.Slug
				}
				if m.ID != current.ID {
					hit.Href = "/b/" + ws.Slug + hit.Href
				}
				out[group] = append(out[group], hit)
			}
		}
	}
	return out, nil
}

// Search runs q (at least 2 characters) over band ws for member m. kind ""
// searches every group, else only that one. Groups with no hits are left out.
func (s *Store) Search(ctx context.Context, ws int64, m Member, q, kind string) (map[string][]SearchHit, error) {
	out := map[string][]SearchHit{}
	q = strings.TrimSpace(q)
	if len([]rune(q)) < 2 || m.Workspace.ID != ws {
		return out, nil
	}
	type group struct {
		kind string
		run  func(context.Context, int64, Member, string) ([]SearchHit, error)
	}
	groups := []group{{"song", s.searchSongs}, {"setlist", s.searchSetlists}, {"event", s.searchEvents},
		{"note", s.searchNotes}, {"recording", s.searchRecordings}, {"conv", s.searchConvs}, {"collectie", s.searchCollecties},
		{"chord", s.searchChords}, {"member", s.searchMembers}}
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return nil, err
	}
	if !Full(tier) {
		// Aanhang: no songs (lyrics), setlists, rehearsals or their notes,
		// recordings' markers or collecties; only their conversations and the band's gigs by place.
		groups = nil
		if tier == TierAanhang {
			groups = []group{{"event", s.searchGigs}, {"conv", s.searchConvs}}
		}
	}
	for _, g := range groups {
		if kind != "" && kind != g.kind {
			continue
		}
		hits, err := g.run(ctx, ws, m, q)
		if err != nil {
			return nil, err
		}
		if len(hits) > 0 {
			out[g.kind] = hits
		}
	}
	return out, nil
}

// statusKey: a song status's label key (web/i18n, the status chip's words).
var statusKey = map[string]string{"suggestie": "songs.stSuggestie", "uitzoeken": "songs.stUitzoeken", "oefenen": "songs.stOefenen", "klaar": "songs.stKlaar", "nietmeer": "songs.stNietmeer"}

// searchSongs: the band's songs by title, artist, key or text, and the
// versions by their name or own text (a version whose text is the band
// version's is the song itself). A text hit opens at its section and line.
func (s *Store) searchSongs(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id, coalesce(s.version_of, 0), coalesce(b.title, s.title), coalesce(b.artist, s.artist), s.key,
		coalesce(b.status, s.status), coalesce(b.archived_at, s.archived_at) IS NOT NULL, s.version_name, s.version_old IS NOT NULL, coalesce(r.body, '')
		FROM songs s LEFT JOIN songs b ON b.id = s.version_of AND b.workspace_id = s.workspace_id
		LEFT JOIN revisions r ON r.id = s.head_revision_id
		WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL
		  AND (s.version_of IS NULL OR (b.id IS NOT NULL AND b.deleted_at IS NULL AND coalesce(b.band_row, 0) != s.id))
		  AND (CASE WHEN s.version_of IS NULL
		    THEN lower(s.title) LIKE ?2 ESCAPE '\' OR lower(s.artist) LIKE ?2 ESCAPE '\' OR lower(s.key) = lower(?3) OR lower(coalesce(r.body, '')) LIKE ?2 ESCAPE '\'
		    ELSE lower(s.version_name) LIKE ?2 ESCAPE '\' OR lower(coalesce(r.body, '')) LIKE ?2 ESCAPE '\' END)
		ORDER BY s.version_of IS NOT NULL, lower(s.title) = lower(?3) DESC, lower(s.title) LIKE ?2 ESCAPE '\' DESC, coalesce(b.archived_at, s.archived_at) IS NOT NULL, coalesce(b.title, s.title) COLLATE NOCASE, s.id
		LIMIT ?4`, ws, likeArg(q), q, 4*SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	lines := map[int64]string{} // a song's matched line: a version showing the same line is the song
	for rows.Next() && len(out) < SearchLimit {
		var h SearchHit
		var base int64
		var artist, key, status, vname, body string
		var archived, old bool
		if err := rows.Scan(&h.ID, &base, &h.Title, &artist, &key, &status, &archived, &vname, &old, &body); err != nil {
			return nil, err
		}
		h.Kind = "song"
		song := h.ID
		if base != 0 {
			song = base
		}
		h.Href = "/liedjes/" + strconv.FormatInt(song, 10)
		sep := "?"
		if base != 0 {
			h.Href += "?versie=" + strconv.FormatInt(h.ID, 10)
			sep = "&"
		}
		var fs []Label
		fs = append(fs, Label{T: artist})
		if base != 0 {
			fs = append(fs, lbl("search.version", "name", vname))
			if old {
				fs = append(fs, lbl("search.oldVersion"))
			}
		}
		if key != "" {
			fs = append(fs, lbl("search.key", "key", key))
		}
		if k := statusKey[status]; k != "" {
			fs = append(fs, lbl(k))
		}
		if archived {
			fs = append(fs, lbl("search.archived"))
		}
		h.Facts = facts(fs...)
		named := base == 0 && (contains(h.Title, q) || contains(artist, q) || strings.EqualFold(key, q)) || base != 0 && contains(vname, q)
		if !named {
			line := snippet(body, q)
			if base != 0 && lines[base] == line {
				continue
			}
			if base == 0 {
				lines[h.ID] = line
			}
			h.HitL = lblp(lbl("search.inText", "line", line))
			if sec, row := placeOf(body, q); row >= 0 {
				if sec != "" {
					h.Href += sep + "sectie=" + url.QueryEscape(sec)
					sep = "&"
				}
				h.Href += sep + "regel=" + strconv.Itoa(row)
			}
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// songTitles maps the band's song ids to titles.
func (s *Store) songTitles(ctx context.Context, ws int64) (map[int64]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, title FROM songs WHERE workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]string{}
	for rows.Next() {
		var id int64
		var t string
		if err := rows.Scan(&id, &t); err != nil {
			return nil, err
		}
		out[id] = t
	}
	return out, rows.Err()
}

func (s *Store) searchSetlists(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	titles, err := s.songTitles(ctx, ws)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, body_json FROM setlists WHERE workspace_id = ? ORDER BY updated_at DESC, id DESC`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() && len(out) < SearchLimit {
		var h SearchHit
		var body string
		if err := rows.Scan(&h.ID, &h.Title, &body); err != nil {
			return nil, err
		}
		var b struct {
			Items []struct {
				Song int64 `json:"song"`
			} `json:"items"`
		}
		json.Unmarshal([]byte(body), &b)
		var match []string
		n := 0
		for _, it := range b.Items {
			if it.Song == 0 {
				continue
			}
			n++
			if t := titles[it.Song]; t != "" && contains(t, q) {
				match = append(match, t)
			}
		}
		if !contains(h.Title, q) && len(match) == 0 {
			continue
		}
		h.Kind, h.Href = "setlist", "/setlijsten/"+strconv.FormatInt(h.ID, 10)
		count := n
		h.Facts = []Label{{K: "search.songCount", N: &count}}
		if !contains(h.Title, q) {
			h.HitL = lblp(lbl("search.with", "songs", strings.Join(match, ", ")))
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

type EventLabel struct {
	Kind  string `json:"kind"`
	Place string `json:"place,omitempty"`
	Day   string `json:"day"`
	Time  string `json:"time"`
	Note  string `json:"note,omitempty"`
}

func (s *Store) searchEvents(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	like := likeArg(q)
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part, kind, coalesce(start, ''), place, note FROM events
		WHERE workspace_id = ? AND (lower(place) LIKE ?2 ESCAPE '\' OR lower(note) LIKE ?2 ESCAPE '\' OR lower(kind) LIKE ?2 ESCAPE '\' OR day LIKE ?2 ESCAPE '\')
		ORDER BY day DESC LIMIT ?3`, ws, like, SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() {
		var h SearchHit
		var day, part, kind, start, place, note string
		if err := rows.Scan(&h.ID, &day, &part, &kind, &start, &place, &note); err != nil {
			return nil, err
		}
		h.Kind = "event"
		h.Title = place
		if start == "" {
			start = part
		}
		h.Event = &EventLabel{Kind: kind, Place: place, Day: day, Time: start}
		// The same landing as the date's notices: its day sheet, at Kom je?
		// (noticepath.go, the one path table).
		h.Href = EventPath(day, h.ID, 0)
		if contains(note, q) && !contains(place, q) {
			h.Event.Note = snippet(note, q)
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// searchGigs: the band's confirmed gigs by place or day (aanhang; never notes,
// rehearsals, opties or voorstellen).
func (s *Store) searchGigs(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	like := likeArg(q)
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part, coalesce(start, ''), place FROM events
		WHERE workspace_id = ? AND kind = 'optreden' AND state = 'bevestigd' AND (lower(place) LIKE ?2 ESCAPE '\' OR day LIKE ?2 ESCAPE '\')
		ORDER BY day DESC LIMIT ?3`, ws, like, SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() {
		var h SearchHit
		var day, part, start, place string
		if err := rows.Scan(&h.ID, &day, &part, &start, &place); err != nil {
			return nil, err
		}
		if start == "" {
			start = part
		}
		h.Event = &EventLabel{Kind: "optreden", Place: place, Day: day, Time: start}
		h.Kind, h.Title, h.Href = "event", place, "/agenda?event="+strconv.FormatInt(h.ID, 10)+"&dag="+day
		out = append(out, h)
	}
	return out, rows.Err()
}

type searchChapter struct {
	Start float64 `json:"start"`
	Title string  `json:"title"`
	Song  int64   `json:"song"`
	Marks []struct {
		T     float64 `json:"t"`
		Label string  `json:"label"`
	} `json:"marks"`
}

// searchRecordings: only recordings the band sees (never a private round,
// whatever the viewer's role in it), in the viewer's band, and of those only
// what the viewer may open (visibleSQL: a release master is a lid's, aanhang
// see the takes marked for them), as the recording endpoints decide.
func (s *Store) searchRecordings(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	return s.matchRecordings(ctx, ws, m, q, SearchLimit, true)
}

// RecordingMatches is the search over recordings without a limit and without
// the context of each hit (the Opnames library filters by it): the same rule,
// so never a private round.
func (s *Store) RecordingMatches(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	q = strings.TrimSpace(q)
	if len([]rune(q)) < 2 || m.Workspace.ID != ws {
		return nil, nil
	}
	return s.matchRecordings(ctx, ws, m, q, 0, false)
}

// matchRecordings: up to limit (0: all) recordings of the band matching q by
// name, day, a chapter's song or title, a marker or a readable comment;
// enrich adds each hit's name and context.
func (s *Store) matchRecordings(ctx context.Context, ws int64, m Member, q string, limit int, enrich bool) ([]SearchHit, error) {
	titles, err := s.songTitles(ctx, ws)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, `+takeNameSQL("r")+`, r.day, r.chapters_json, r.source_rev > 0, r.kept FROM recordings r
		WHERE r.workspace_id = ?1 AND r.visibility = 'band' AND r.parent_id IS NULL AND r.state != 'uploading' AND `+visibleSQL("?2")+`
		ORDER BY r.day DESC, r.id DESC`, ws, m.ID)
	if err != nil {
		return nil, err
	}
	type rec struct {
		h   SearchHit
		day string
		chs []searchChapter
	}
	var all []rec
	for rows.Next() {
		var x rec
		var chs string
		if err := rows.Scan(&x.h.ID, &x.h.Title, &x.day, &chs, &x.h.Take, &x.h.Kept); err != nil {
			rows.Close()
			return nil, err
		}
		json.Unmarshal([]byte(chs), &x.chs)
		all = append(all, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Comment hits: messages in conversations anchored to a recording of this band.
	comments := map[int64]SearchHit{}
	crows, err := s.DB.QueryContext(ctx, `SELECT c.id, c.recording_id, msg.body, msg.at FROM messages msg JOIN conversations c ON c.id = msg.conversation_id
		JOIN recordings r ON r.id = c.recording_id
		WHERE r.workspace_id = ? AND r.visibility = 'band' AND msg.deleted = 0 AND lower(msg.body) LIKE ? ESCAPE '\' ORDER BY msg.id DESC`, ws, likeArg(q))
	if err != nil {
		return nil, err
	}
	type chit struct {
		conv, rec int64
		body      string
		at        *float64
	}
	var chits []chit
	for crows.Next() {
		var c chit
		if err := crows.Scan(&c.conv, &c.rec, &c.body, &c.at); err != nil {
			crows.Close()
			return nil, err
		}
		chits = append(chits, c)
	}
	crows.Close()
	readable := map[int64]bool{}
	for _, c := range chits {
		if _, done := comments[c.rec]; done {
			continue
		}
		ok, seen := readable[c.conv]
		if !seen {
			_, err := s.Conv(ctx, m, c.conv)
			ok = err == nil
			readable[c.conv] = ok
		}
		if !ok {
			continue
		}
		h := SearchHit{HitL: lblp(lbl("search.comment", "text", snippet(c.body, q)))}
		if c.at != nil {
			t := *c.at
			h.T = &t
			h.HitL = lblp(lbl("search.commentAt", "at", clockOf(t), "text", snippet(c.body, q)))
		}
		comments[c.rec] = h
	}
	var out []SearchHit
	for _, x := range all {
		if limit > 0 && len(out) >= limit {
			break
		}
		h := x.h
		h.Kind, h.Href = "recording", "/opnames/"+strconv.FormatInt(h.ID, 10)
		day := x.day
		h.Facts = facts(Label{T: day})
		if h.Take {
			h.Facts = append(h.Facts, lbl("search.take"))
		}
		var hit *Label
		found := contains(h.Title, q) || contains(day, q)
		for _, c := range x.chs {
			if t := titles[c.Song]; !found && (t != "" && contains(t, q) || contains(c.Title, q)) {
				found, hit = true, lblp(lbl("search.inSong", "title", firstNonEmpty(t, c.Title)))
			}
			for _, mk := range c.Marks {
				if h.T == nil && contains(mk.Label, q) {
					t := mk.T
					found, h.T, hit = true, &t, lblp(lbl("search.marker", "label", mk.Label, "at", clockOf(t)))
				}
			}
		}
		if ch, ok := comments[h.ID]; ok && (!found || hit == nil || h.T == nil) {
			found = true
			hit, h.T = ch.HitL, ch.T
		}
		if !found {
			continue
		}
		h.HitL = hit
		if enrich {
			if rec, err := s.Recording(ctx, ws, h.ID); err == nil {
				c := rec.Ctx()
				h.Title, h.Subtitle, h.Ctx = rec.Name, rec.Subtitle, &c
			}
		}
		if h.T != nil {
			h.Href += "?t=" + strconv.FormatFloat(*h.T, 'f', -1, 64)
		}
		out = append(out, h)
	}
	return out, nil
}

func firstNonEmpty(v ...string) string {
	for _, s := range v {
		if s != "" {
			return s
		}
	}
	return ""
}

// searchConvs: conversations whose title or a message matches, each checked
// with the conversation audience rule (Store.Conv); band ones and those of
// spaces the band is in. Recording discussions are found under recordings,
// rehearsal notes under notes (searchNotes).
func (s *Store) searchConvs(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	like := likeArg(q)
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, 0, '' FROM conversations c
		WHERE (c.plein_id IS NOT NULL OR c.workspace_id = ?1 OR c.space_id IN (SELECT space_id FROM space_bands WHERE workspace_id = ?1)) AND c.recording_id IS NULL AND c.scope != 'kanaal' AND NOT (c.event_id IS NOT NULL AND c.item != '') AND lower(c.title) LIKE ?2 ESCAPE '\'
		UNION ALL
		SELECT c.id, msg.id, msg.body FROM messages msg JOIN conversations c ON c.id = msg.conversation_id
		WHERE (c.workspace_id = ?1 OR c.space_id IN (SELECT space_id FROM space_bands WHERE workspace_id = ?1)) AND c.recording_id IS NULL AND c.scope != 'kanaal'
		  AND NOT (c.event_id IS NOT NULL AND c.item != '') AND msg.deleted = 0 AND lower(msg.body) LIKE ?2 ESCAPE '\'
		ORDER BY 2 DESC LIMIT 200`, ws, like)
	if err != nil {
		return nil, err
	}
	type row struct {
		conv, msg int64
		body      string
	}
	var rs []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.conv, &r.msg, &r.body); err != nil {
			rows.Close()
			return nil, err
		}
		rs = append(rs, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	blocked := s.BlockedMembers(ctx, m.Account)
	seen := map[int64]bool{}
	var out []SearchHit
	for _, r := range rs {
		if seen[r.conv] || len(out) >= SearchLimit {
			continue
		}
		seen[r.conv] = true
		c, err := s.Conv(ctx, m, r.conv) // the audience rule, or nothing
		if err != nil {
			continue
		}
		h := SearchHit{Kind: "conv", ID: c.ID, Title: c.Title, Href: "/overleg/" + strconv.FormatInt(c.ID, 10)}
		var fs []Label
		if k := map[string]string{"channel": "search.channel", "topic": "search.topic", "add": "search.proposal", "drop": "search.proposal"}[c.Kind]; k != "" {
			fs = append(fs, lbl(k))
		}
		if c.Plein != 0 && c.Kind == KindTopic {
			if blocked[c.CreatedBy] {
				continue
			}
			h.Href = "/scene/onderwerp/" + strconv.FormatInt(c.ID, 10)
		}
		h.Facts = facts(append(fs, Label{T: c.SpaceName})...)
		if r.msg != 0 {
			h.HitL = &Label{T: snippet(r.body, q)}
			h.Href += "#m" + strconv.FormatInt(r.msg, 10)
		}
		out = append(out, h)
	}
	return out, nil
}

// searchNotes: rehearsal notes (an agenda item's conversation, messages.go
// noteThread) by their words, each checked with the conversation audience
// rule. A hit opens its rehearsal's page at the note (afspraak.ts #n…); its
// title is the item's song or topic, its facts the rehearsal's day.
func (s *Store) searchNotes(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, msg.id, msg.body, c.event_id, e.day, coalesce(sg.title, ''), c.section, c.title, c.song_id IS NOT NULL
		FROM messages msg JOIN conversations c ON c.id = msg.conversation_id
		JOIN events e ON e.id = c.event_id AND e.workspace_id = c.workspace_id
		LEFT JOIN songs sg ON sg.id = c.song_id
		WHERE c.workspace_id = ? AND c.item != '' AND c.recording_id IS NULL AND msg.deleted = 0 AND lower(msg.body) LIKE ? ESCAPE '\'
		ORDER BY e.day DESC, msg.id DESC LIMIT 200`, ws, likeArg(q))
	if err != nil {
		return nil, err
	}
	type row struct {
		conv, msg, event     int64
		body, day, song, sec string
		topic                string
		onSong               bool
	}
	var rs []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.conv, &r.msg, &r.body, &r.event, &r.day, &r.song, &r.sec, &r.topic, &r.onSong); err != nil {
			rows.Close()
			return nil, err
		}
		rs = append(rs, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	readable := map[int64]bool{}
	var out []SearchHit
	for _, r := range rs {
		if len(out) >= SearchLimit {
			break
		}
		ok, seen := readable[r.conv]
		if !seen {
			_, err := s.Conv(ctx, m, r.conv) // the audience rule, or nothing
			ok = err == nil
			readable[r.conv] = ok
		}
		if !ok {
			continue
		}
		h := SearchHit{Kind: "note", ID: r.msg, Href: AfspraakPath(r.event) + "#n" + itoa(r.msg)}
		h.Title = r.song
		if !r.onSong && r.topic != noteThreadTitle {
			h.Title = r.topic // the agenda topic the note is under (noteThread); "" names it on the client
		}
		h.Facts = facts(Label{T: r.sec}, lbl("search.rehearsalOn", "day", r.day))
		h.HitL = &Label{T: snippet(r.body, q)}
		out = append(out, h)
	}
	return out, nil
}

// searchCollecties: the band's collecties and the member's own personal ones.
func (s *Store) searchCollecties(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, owner_account IS NOT NULL FROM voicing_sheets
		WHERE workspace_id = ? AND song_id IS NULL AND (owner_account IS NULL OR owner_account = ?) AND lower(name) LIKE ? ESCAPE '\'
		ORDER BY name COLLATE NOCASE LIMIT ?`, ws, m.Account, likeArg(q), SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() {
		var h SearchHit
		var mine bool
		if err := rows.Scan(&h.ID, &h.Title, &mine); err != nil {
			return nil, err
		}
		h.Kind, h.Href = "collectie", "/grepen?collectie="+strconv.FormatInt(h.ID, 10)
		h.Facts = []Label{lbl(map[bool]string{true: "search.personal", false: "search.ofBand"}[mine])}
		out = append(out, h)
	}
	return out, rows.Err()
}

// Only active band profiles. No account data, end dates or private notes.
func (s *Store) searchMembers(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,display_name FROM members
      WHERE workspace_id=? AND removed_at IS NULL AND tier IN ('lid','invaller','aanhang')
        AND lower(display_name) LIKE ? ESCAPE '\'
      ORDER BY lower(display_name)=lower(?) DESC,display_name COLLATE NOCASE,id LIMIT ?`, ws, likeArg(q), q, SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var hits []SearchHit
	for rows.Next() {
		h := SearchHit{Kind: "member"}
		if err := rows.Scan(&h.ID, &h.Title); err != nil {
			return nil, err
		}
		h.Href = "/band/leden?lid=" + strconv.FormatInt(h.ID, 10)
		hits = append(hits, h)
	}
	return hits, rows.Err()
}

// Match the exact name of a saved grip. The client also offers the
// instrument library instantly, including for single-letter chords.
func (s *Store) searchChords(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	symbols := []rune(q)
	if len(symbols) == 0 {
		return nil, nil
	}
	symbols[0] = unicode.ToUpper(symbols[0])
	q = string(symbols)
	if !scat.IsChord(q) {
		return nil, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT v.id,coalesce(l.title,v.name),coalesce(l.id,0),coalesce(l.version_of,0),j.value->>'n'
        FROM voicing_sheets v LEFT JOIN songs l ON l.id=v.song_id AND l.workspace_id=v.workspace_id,
          json_each(v.body_json,'$.chords') j
        WHERE v.workspace_id=? AND (v.owner_account IS NULL OR v.owner_account=?)
          AND (v.song_id IS NULL OR (l.id IS NOT NULL AND l.deleted_at IS NULL))
          AND upper(substr(j.value->>'n',1,1))||substr(j.value->>'n',2)=?
        GROUP BY v.id ORDER BY 2 COLLATE NOCASE,v.id LIMIT ?`, ws, m.Account, q, SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var hits []SearchHit
	for rows.Next() {
		h := SearchHit{Kind: "chord"}
		var song, base int64
		var name string
		if err := rows.Scan(&h.ID, &h.Title, &song, &base, &name); err != nil {
			return nil, err
		}
		h.Facts = facts(Label{T: name})
		switch {
		case base != 0:
			h.Href = fmt.Sprintf("/liedjes/%d?versie=%d", base, song)
		case song != 0:
			h.Href = "/liedjes/" + strconv.FormatInt(song, 10)
		default:
			h.Href = "/grepen?collectie=" + strconv.FormatInt(h.ID, 10)
		}
		hits = append(hits, h)
	}
	return hits, rows.Err()
}

// sectionHeader: a bracketed section header, its name before any @times,
// and an optional remark after it (web/src/song/parse.ts HEADER_RE, headerName).
var sectionHeader = regexp.MustCompile(`^\s*\[([^\]]{1,60})\](?:\s+[^\[\]]*?)?\s*$`)
var sectionTimes = regexp.MustCompile(`\s*(?:@\s*\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?s?\s*)+$`)

// sectionOf: the name of the section whose lines hold q (the song page reads
// it as ?sectie=), or "" when q is above the first header or a header itself.
func sectionOf(body, q string) string {
	sec, _ := placeOf(body, q)
	return sec
}

// placeOf: the section (as sectionOf) and the row in body (0-based, the
// sheet's data-r / data-ln; the song page reads it as ?regel=) of the first
// line that holds q; row -1 when no line but a header holds it.
func placeOf(body, q string) (string, int) {
	name := ""
	for i, line := range strings.Split(body, "\n") {
		if m := sectionHeader.FindStringSubmatch(line); m != nil {
			name = strings.TrimSpace(m[1])
			if n := strings.TrimSpace(sectionTimes.ReplaceAllString(name, "")); n != "" {
				name = n
			}
			continue
		}
		if contains(line, q) {
			return name, i
		}
	}
	return "", -1
}

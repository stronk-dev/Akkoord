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

// Global search (Ctrl/⌘ K, docs/UX.md §4g). One query over a band's songs,
// setlists, planner events, recordings, conversations and collecties, for a
// member of that band. Every group applies the same visibility rule as the
// item's own endpoint, and recordings are stricter than that: only what the
// band sees (visibility 'band'), never a private round (a session source),
// not even for its uploader or a helper, nor its chapters, markers or
// comments. Song text is matched (the searcher is a member of the band, who
// may read it); a hit there returns one short line of context, and the API
// never serves search to anyone outside the band.
//
// SearchBands resolves the account's memberships on the server. Each
// per-band search receives that band's own member, including their tier.

// SearchHit is one result.
type SearchHit struct {
	// Display the event kind and day part in the reader's language. Place
	// names and the (members-only) note excerpt stay as written.
	Event *EventLabel `json:"event,omitempty"`
	Band  string      `json:"band"`
	Kind  string      `json:"kind"` // song | setlist | event | recording | conv | collectie | chord | member
	ID    int64       `json:"id"`
	Title string      `json:"title"`
	Sub   string      `json:"sub,omitempty"` // facts: artist, date, …
	Hit   string      `json:"hit,omitempty"` // where it matched, when not the title ("in de tekst: …")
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
var SearchKinds = []string{"song", "setlist", "event", "recording", "conv", "collectie", "chord", "member"}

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
		{"recording", s.searchRecordings}, {"conv", s.searchConvs}, {"collectie", s.searchCollecties},
		{"chord", s.searchChords}, {"member", s.searchMembers}}
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return nil, err
	}
	if !Full(tier) {
		// Aanhang: no songs (lyrics), setlists, rehearsals, recordings' markers
		// or collecties; only their conversations and the band's gigs by place.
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

var statusNL = map[string]string{"suggestie": "Suggestie", "uitzoeken": "Uitzoeken", "oefenen": "Oefenen", "klaar": "Klaar", "nietmeer": "Niet meer"}

func (s *Store) searchSongs(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id, s.title, s.artist, s.key, s.status, s.archived_at IS NOT NULL, coalesce(r.body, '')
		FROM songs s LEFT JOIN revisions r ON r.id = s.head_revision_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL
		  AND (lower(s.title) LIKE ?2 ESCAPE '\' OR lower(s.artist) LIKE ?2 ESCAPE '\' OR lower(s.key) = lower(?3) OR lower(coalesce(r.body, '')) LIKE ?2 ESCAPE '\')
		ORDER BY lower(s.title) = lower(?3) DESC, lower(s.title) LIKE ?2 ESCAPE '\' DESC, s.archived_at IS NOT NULL, s.title COLLATE NOCASE LIMIT ?4`, ws, likeArg(q), q, SearchLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() {
		var h SearchHit
		var artist, key, status, body string
		var archived bool
		if err := rows.Scan(&h.ID, &h.Title, &artist, &key, &status, &archived, &body); err != nil {
			return nil, err
		}
		h.Kind, h.Href = "song", "/liedjes/"+strconv.FormatInt(h.ID, 10)
		if h.Title == "" {
			h.Title = "Naamloos"
		}
		facts := []string{artist}
		if key != "" {
			facts = append(facts, "Toonsoort "+key)
		}
		facts = append(facts, statusNL[status])
		if archived {
			facts = append(facts, "archief")
		}
		h.Sub = joinFacts(facts...)
		if !contains(h.Title, q) && !contains(artist, q) && !strings.EqualFold(key, q) {
			h.Hit = "in de tekst: " + snippet(body, q)
			if sec := sectionOf(body, q); sec != "" {
				h.Href += "?sectie=" + url.QueryEscape(sec)
			}
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

func joinFacts(fs ...string) string {
	var keep []string
	for _, f := range fs {
		if f = strings.TrimSpace(f); f != "" {
			keep = append(keep, f)
		}
	}
	return strings.Join(keep, " · ")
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
		if h.Title == "" {
			h.Title = "Setlijst"
		}
		h.Sub = fmt.Sprintf("%d %s", n, map[bool]string{true: "liedje", false: "liedjes"}[n == 1])
		if !contains(h.Title, q) {
			h.Hit = "met " + strings.Join(match, ", ")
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

var eventKindNL = map[string]string{"repetitie": "Repetitie", "optreden": "Optreden", "studio": "Studiodag"}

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
		h.Title = joinFacts(eventKindNL[kind], place)
		if start == "" {
			start = part
		}
		h.Sub = joinFacts(day, start)
		h.Event = &EventLabel{Kind: kind, Place: place, Day: day, Time: start}
		// The same landing as the date's notices: its day sheet, at Kom je?
		// (noticepath.go, the one path table).
		h.Href = EventPath(day, h.ID, 0)
		if contains(note, q) && !contains(place, q) {
			h.Event.Note = snippet(note, q)
			h.Hit = "notitie: " + h.Event.Note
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
		h.Kind, h.Title, h.Sub, h.Href = "event", joinFacts(eventKindNL["optreden"], place), joinFacts(day, start), "/agenda?event="+strconv.FormatInt(h.ID, 10)+"&dag="+day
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
// whatever the viewer's role in it), in the viewer's band.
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
		WHERE r.workspace_id = ? AND r.visibility = 'band' AND r.parent_id IS NULL AND r.state != 'uploading'
		ORDER BY r.day DESC, r.id DESC`, ws)
	if err != nil {
		return nil, err
	}
	type rec struct {
		h   SearchHit
		chs []searchChapter
	}
	var all []rec
	for rows.Next() {
		var x rec
		var chs string
		if err := rows.Scan(&x.h.ID, &x.h.Title, &x.h.Sub, &chs, &x.h.Take, &x.h.Kept); err != nil {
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
		h := SearchHit{Hit: "opmerking: " + snippet(c.body, q)}
		if c.at != nil {
			t := *c.at
			h.T = &t
			h.Hit = "opmerking op " + clockOf(t) + ": " + snippet(c.body, q)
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
		day := h.Sub
		h.Sub = joinFacts(day, map[bool]string{true: "take"}[h.Take])
		hit, found := "", contains(h.Title, q) || contains(day, q)
		for _, c := range x.chs {
			if t := titles[c.Song]; !found && (t != "" && contains(t, q) || contains(c.Title, q)) {
				found, hit = true, "nummer: "+firstNonEmpty(t, c.Title)
			}
			for _, mk := range c.Marks {
				if h.T == nil && contains(mk.Label, q) {
					t := mk.T
					found, h.T, hit = true, &t, "markering "+mk.Label+" op "+clockOf(t)
				}
			}
		}
		if ch, ok := comments[h.ID]; ok && (!found || hit == "" || h.T == nil) {
			found = true
			hit, h.T = ch.Hit, ch.T
		}
		if !found {
			continue
		}
		h.Hit = hit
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
// spaces the band is in. Recording discussions are found under recordings.
func (s *Store) searchConvs(ctx context.Context, ws int64, m Member, q string) ([]SearchHit, error) {
	like := likeArg(q)
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, 0, '' FROM conversations c
		WHERE (c.plein_id IS NOT NULL OR c.workspace_id = ?1 OR c.space_id IN (SELECT space_id FROM space_bands WHERE workspace_id = ?1)) AND c.recording_id IS NULL AND c.scope != 'kanaal' AND lower(c.title) LIKE ?2 ESCAPE '\'
		UNION ALL
		SELECT c.id, msg.id, msg.body FROM messages msg JOIN conversations c ON c.id = msg.conversation_id
		WHERE (c.workspace_id = ?1 OR c.space_id IN (SELECT space_id FROM space_bands WHERE workspace_id = ?1)) AND c.recording_id IS NULL AND c.scope != 'kanaal'
		  AND msg.deleted = 0 AND lower(msg.body) LIKE ?2 ESCAPE '\'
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
		h.Sub = map[string]string{"channel": "Kanaal", "topic": "Onderwerp", "add": "Voorstel", "drop": "Voorstel"}[c.Kind]
		if c.Plein != 0 && c.Kind == KindTopic {
			if blocked[c.CreatedBy] {
				continue
			}
			h.Href = "/scene/onderwerp/" + strconv.FormatInt(c.ID, 10)
		}
		if c.SpaceName != "" {
			h.Sub = joinFacts(h.Sub, c.SpaceName)
		}
		if r.msg != 0 {
			h.Hit = snippet(r.body, q)
			h.Href += "#m" + strconv.FormatInt(r.msg, 10)
		}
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
		h.Sub = map[bool]string{true: "persoonlijk", false: "van de band"}[mine]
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
		if err := rows.Scan(&h.ID, &h.Title, &song, &base, &h.Sub); err != nil {
			return nil, err
		}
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
	name := ""
	for _, line := range strings.Split(body, "\n") {
		if m := sectionHeader.FindStringSubmatch(line); m != nil {
			name = strings.TrimSpace(m[1])
			if n := strings.TrimSpace(sectionTimes.ReplaceAllString(name, "")); n != "" {
				name = n
			}
			continue
		}
		if contains(line, q) {
			return name
		}
	}
	return ""
}

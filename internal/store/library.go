package store

import (
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The Opnames library (docs/UX.md §4d): one paged, filtered, sorted and
// grouped list of the recordings a member sees, built to stay fast with
// thousands of rows. Rows are light (no chapters, skips or peaks); the detail
// loads one recording on its own.
//
// Sessions (library v2, Dec 2026). The default grouping is the NIGHT: every
// recording with the same (day, part, planner event) is one session, whoever
// uploaded or published it (docs/SESSION_PHOTOS.md keys photo albums on the
// same night). A night holds the sources the viewer sees (their own rounds,
// rounds they help with, sources shared whole) and the takes published from
// them, so a source, its editor and its takes are never separate entries.
// The key is NightKey: "n<day>_<part>_<event>" (event 0 without one). Every
// recording has exactly one, so it belongs to exactly one session. A loose
// recording (a take of a deleted source, one shared whole) is simply the only
// row of its night. Grouped modes page by group: offset and limit count
// sessions (or songs), and a page carries every row of its groups.
//
// The archive is by hand (band leader, Dec 2026: "it should be a manual task
// to say: this is no longer relevant"): any lid archives a night
// (archived_nights, ArchiveNight) and anyone brings it back. Nothing is
// deleted and nothing archives by age. Grouped by night, archived "" leaves
// archived nights out but counts them (Archived), "only" lists only them,
// "all" puts them last. Per song and flat, an archived night's rows are out
// unless someone kept, favoured or referenced them (shelvedSQL), the same rule
// as the band's other lists (Recordings: the song panel, Luisteren,
// Meespelen).
//
// Privacy is the list rule (visibleSQL): a private source (the uploader's own
// round) is only ever in its uploader's and helpers' lists, and only under
// kind "bronnen" or "alles"; the band's kinds never hold one. A session's
// description is built from the rows the viewer sees only. Nothing in a row
// names a take's source.

// LibQuery is what the library asks for.
type LibQuery struct {
	Kind     string  // band (default: takes and shared recordings) | takes | bronnen (private sources the viewer uploads or helps with) | alles
	Group    string  // sessie (default: the night) | song | flat
	Sort     string  // day (default) | name | length | who
	Asc      bool    // ascending (default: descending for day and length, ascending for name and who)
	Song     int64   // a take of this song, or a recording with a chapter of it
	From, To string  // day range, inclusive
	Event    int64   // planner event
	EvKind   string  // repetitie | optreden: recordings of that kind of event
	Setlist  int64   // setlist (own, or the event's)
	Flag     string  // kept | ref | fav (anyone's favourite) | mine (my favourite) | edit (sources the viewer uploaded or helps with)
	Uploader int64   // member
	Archived string  // "" hides the archive (grouped: counts it), "only" shows only it, "all" both
	Batch    int64   // one publish batch
	RKind    string  // what it is (migration 0040): a kind (session, home, original, backing, karaoke, stem), "loose" (any but session) or "track" (original, backing, karaoke)
	Night    string  // one night (NightKey)
	IDs      []int64 // search matches (nil: no search)
	Text     string  // search text: private sources the viewer sees match it by name too
	Offset   int
	Limit    int
}

// LibRow is one recording in the library.
type LibRow struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	Subtitle   string  `json:"subtitle,omitempty"`
	Song       int64   `json:"song,omitempty"`
	SongTitle  string  `json:"song_title,omitempty"`
	Day        string  `json:"day"`
	Part       string  `json:"part,omitempty"`
	Event      int64   `json:"event,omitempty"`
	EventKind  string  `json:"event_kind,omitempty"`
	Setlist    int64   `json:"setlist,omitempty"`
	SetName    string  `json:"setlist_name,omitempty"`
	Duration   float64 `json:"duration"`
	Uploader   int64   `json:"uploader"`
	UploadedBy string  `json:"uploaded_by"`
	Take       bool    `json:"take,omitempty"`
	Batch      int64   `json:"batch,omitempty"`
	Kept       bool    `json:"kept,omitempty"`
	Faved      bool    `json:"faved,omitempty"`
	MyFav      bool    `json:"my_fav,omitempty"`
	Reference  bool    `json:"reference,omitempty"`
	Archived   bool    `json:"archived,omitempty"`
	Unread     bool    `json:"unread,omitempty"`
	Visibility string  `json:"visibility"`
	State      string  `json:"state"`
	Helpers    []int64 `json:"helpers"`
	Chapters   int     `json:"chapters"` // how many songs (a source); 1 for a take
	Size       int64   `json:"size"`
	Received   int64   `json:"received"`
	Group      string  `json:"group"` // the group key: n<day>_<part>_<event>, l (loose recordings), s<song>, r<id>
	Kind       string  `json:"kind"`
	StemGroup  string  `json:"stem_group,omitempty"`
	StemLabel  string  `json:"stem_label,omitempty"`
	OwnWork    bool    `json:"own_work,omitempty"`
	Origin     string  `json:"origin"`           // where it comes from (migration 0131, Origins)
	Master     bool    `json:"master,omitempty"` // the band's master for a release
	Sample     bool    `json:"sample,omitempty"` // Voorbeeld (migration 0045)
	Work       string  `json:"work,omitempty"`   // busy: the server still processes the original; failed: a step failed (uploader and helpers only)
	Thumb      []int   `json:"thumb,omitempty"`  // a take's or loose recording's waveform thumbnail (ThumbOf), filled by the handler
}

// LibBatch is one member's publication inside a night: who and their line.
type LibBatch struct {
	Processed  bool   `json:"processed,omitempty"`
	ID         int64  `json:"id"`
	UploadedBy string `json:"uploaded_by"`
	Text       string `json:"text,omitempty"`
}

// LibSource is a source the viewer sees inside a night, and (for its uploader
// and helpers: Edit) what of it the band has: filled in by the server.
type LibSource struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Visibility string `json:"visibility"`
	Chapters   int    `json:"chapters"`
	Edit       bool   `json:"edit,omitempty"`
	Published  int    `json:"published,omitempty"`
	Unpub      int    `json:"unpublished,omitempty"`
	Changed    int    `json:"changed,omitempty"`
	Sample     bool   `json:"sample,omitempty"`
}

// LibGroup describes a group on the page: a night or a song.
type LibGroup struct {
	Key        string      `json:"key"`
	Count      int         `json:"count"`    // rows in the group under the filter
	Takes      int         `json:"takes"`    // of which takes
	Duration   float64     `json:"duration"` // the takes' total length (the rows' when there are no takes)
	Day        string      `json:"day,omitempty"`
	Part       string      `json:"part,omitempty"`
	Event      int64       `json:"event,omitempty"`
	EventKind  string      `json:"event_kind,omitempty"`
	SetName    string      `json:"setlist_name,omitempty"`
	UploadedBy string      `json:"uploaded_by,omitempty"` // who recorded or published, comma separated
	Text       string      `json:"text,omitempty"`        // the first publisher's line
	Title      string      `json:"title,omitempty"`       // a song group: the song's title
	Unread     int         `json:"unread,omitempty"`
	Archived   bool        `json:"archived,omitempty"` // the night was archived by hand
	ArchivedBy string      `json:"archived_by,omitempty"`
	ArchivedAt int64       `json:"archived_at,omitempty"` // unix ms
	Batches    []LibBatch  `json:"batches,omitempty"`
	Sources    []LibSource `json:"recordings,omitempty"`
}

// LibPage is one page of the library.
type LibPage struct {
	Rows     []LibRow            `json:"rows"`
	Total    int                 `json:"total"`              // groups (grouped) or rows (flat) under the filter
	Count    int                 `json:"count"`              // rows under the filter
	Next     int                 `json:"next,omitempty"`     // the offset of the next page; 0: none
	Archived int                 `json:"archived,omitempty"` // grouped, archived "": the archived groups left out
	Groups   map[string]LibGroup `json:"groups,omitempty"`
}

// LibMax is the largest page.
const LibMax = 500

// NightSQL is a recording's night (its session key) for alias r.
const NightSQL = `'n' || r.day || '_' || coalesce(r.part, '') || '_' || coalesce(r.event_id, 0)`

// NightKey is NightSQL in Go.
func NightKey(day, part string, event int64) string {
	return "n" + day + "_" + part + "_" + strconv.FormatInt(event, 10)
}

// spareSQL: someone kept recording r (Bewaard, or a kept chapter), made it
// their favourite take or picked it as the band's reference: it stays linked
// to its song when its night is archived.
const spareSQL = `(r.kept = 1 OR EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id)
		OR EXISTS (SELECT 1 FROM song_refs x WHERE x.recording_id = r.id)
		OR EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value, '$.keep')))`

// nightArchSQL: recording r's night was archived (a loose recording has no night).
const nightArchSQL = `(r.kind = 'session' AND EXISTS (SELECT 1 FROM archived_nights an WHERE an.workspace_id = r.workspace_id AND an.night = (` + NightSQL + `)))`

// shelvedSQL: r is out of the band's lists: its night is archived and nobody kept, favoured or referenced it.
const shelvedSQL = `(` + nightArchSQL + ` AND NOT ` + spareSQL + `)`

// songOfSQL: a take's song (its one chapter's), a home take's, 0 for anything else.
const songOfSQL = `CASE WHEN r.source_rev > 0 THEN coalesce(json_extract(r.chapters_json, '$[0].song'), 0) WHEN r.kind = 'home' THEN coalesce(r.song_id, 0) ELSE 0 END`

// LooseKey is the library's one group of loose recordings (home takes and
// song tracks: no night), after the nights.
const LooseKey = "l"

// Library returns one page of what viewer sees in band ws.
func (s *Store) Library(ctx context.Context, ws, viewer int64, q LibQuery) (LibPage, error) {
	args := []any{ws, viewer}
	p := func(v any) string { args = append(args, v); return "?" + strconv.Itoa(len(args)) }
	where := []string{`r.workspace_id = ?1`, `r.parent_id IS NULL`, `(r.state != 'uploading' OR r.uploaded_by = ?2)`, visibleSQL("?2")}
	switch q.Kind {
	case "takes":
		where = append(where, `(r.source_rev > 0 OR r.kind = 'home')`)
	case "bronnen":
		where = append(where, `r.visibility = 'private' AND r.source_rev = 0`)
	case "alles":
	default:
		// The viewer's own loose recordings too (visibleSQL keeps them theirs): they have no night to sit in.
		where = append(where, `(r.visibility = 'band' OR r.source_rev > 0 OR r.kind != 'session')`)
	}
	switch q.RKind {
	case "":
	case "loose":
		where = append(where, `r.kind != 'session'`)
	case "track":
		where = append(where, `r.kind IN ('original', 'backing', 'karaoke')`)
	default:
		where = append(where, `r.kind = `+p(q.RKind))
	}
	if q.Song != 0 {
		v := p(q.Song)
		where = append(where, `(CASE WHEN r.source_rev > 0 THEN json_extract(r.chapters_json, '$[0].song') = `+v+`
			WHEN r.kind != 'session' THEN r.song_id = `+v+`
			ELSE EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value, '$.song') = `+v+`) END)`)
	}
	if q.From != "" {
		where = append(where, `r.day >= `+p(q.From))
	}
	if q.To != "" {
		where = append(where, `r.day <= `+p(q.To))
	}
	if q.Event != 0 {
		where = append(where, `r.event_id = `+p(q.Event))
	}
	if q.EvKind != "" {
		where = append(where, `e.kind = `+p(q.EvKind))
	}
	if q.Setlist != 0 {
		where = append(where, `coalesce(r.setlist_id, e.setlist_id) = `+p(q.Setlist))
	}
	switch q.Flag {
	case "kept":
		where = append(where, `(r.kept = 1 OR EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value, '$.keep')))`)
	case "ref":
		where = append(where, `EXISTS (SELECT 1 FROM song_refs x WHERE x.recording_id = r.id)`)
	case "fav":
		where = append(where, `EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id)`)
	case "mine":
		where = append(where, `EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id AND f.member_id = ?2)`)
	case "edit":
		// Verder werken (S88): the sources the viewer uploaded or helps with, never a take.
		where = append(where, `r.source_rev = 0 AND (r.uploaded_by = ?2 OR EXISTS (SELECT 1 FROM recording_helpers h WHERE h.recording_id = r.id AND h.member_id = ?2))`)
	}
	if q.Uploader != 0 {
		where = append(where, `r.uploaded_by = `+p(q.Uploader))
	}
	grouped := q.Group != "flat"
	if !grouped || q.Group == "song" {
		// Per row: an archived night's recordings, except the ones kept, favoured or referenced.
		switch q.Archived {
		case "only":
			where = append(where, nightArchSQL)
		case "all":
		default:
			where = append(where, `NOT `+shelvedSQL)
		}
	}
	if q.Batch != 0 {
		where = append(where, `r.batch_id = `+p(q.Batch))
	}
	if q.Night != "" {
		where = append(where, `(`+NightSQL+`) = `+p(q.Night))
	}
	if q.IDs != nil {
		ids := make([]string, 0, len(q.IDs)+1)
		ids = append(ids, "0")
		for _, id := range q.IDs {
			ids = append(ids, strconv.FormatInt(id, 10))
		}
		in := `r.id IN (` + strings.Join(ids, ",") + `)`
		if t := strings.TrimSpace(q.Text); t != "" {
			// Search never finds a private round (search.go); in the viewer's own sources the name matches.
			in = `(` + in + ` OR (r.visibility = 'private' AND r.source_rev = 0 AND lower(r.name) LIKE ` + p(likeArg(t)) + ` ESCAPE '\'))`
		}
		where = append(where, in)
	}
	cond := strings.Join(where, " AND ")

	// Grouping and order.
	group := `'r' || r.id`
	switch q.Group {
	case "song":
		group = `'s' || ` + songOfSQL
	case "flat":
	default:
		q.Group = "sessie"
		group = `CASE WHEN r.kind = 'session' THEN ` + NightSQL + ` ELSE '` + LooseKey + `' END`
	}
	dir := func(up bool) string {
		if up {
			return "ASC"
		}
		return "DESC"
	}
	asc := q.Asc
	var key string
	switch q.Sort {
	case "name":
		key = `lower(` + takeNameSQL("r") + `) ` + dir(asc) + `, r.day DESC`
	case "length":
		key = `r.duration ` + dir(asc)
	case "who":
		key = `lower(coalesce(m.display_name, '')) ` + dir(asc) + `, r.day DESC`
	default:
		q.Sort = "day"
		key = `r.day ` + dir(asc) + `, r.part = 'avond' ` + dir(asc)
	}
	var gorder, within string
	switch q.Group {
	case "song":
		// Songs A-Z (no song last), each song's rows by the sort.
		gorder = `g.garch, g.gsong = 0, lower(coalesce((SELECT s.title FROM songs s WHERE s.id = g.gsong), '')), g.gk`
		within = key + `, r.id DESC`
	case "flat":
		within = key + `, r.id ` + dir(asc)
	default:
		// Nights by their day (newest first unless the date sorts up). Inside, each publisher's
		// takes in the order of the night (a take's place in its source: used for the order only,
		// never sent), then the sources, unless another column sorts.
		up := q.Sort == "day" && asc
		gorder = `g.garch, g.gk = '` + LooseKey + `', g.gday ` + dir(up) + `, g.gpart ` + dir(up) + `, g.gk`
		within = `r.kind != 'session', CASE WHEN r.kind = 'session' THEN '' ELSE r.day END DESC, r.source_rev = 0, coalesce(r.batch_id, 0), coalesce((SELECT CAST(j.key AS INTEGER) FROM recordings sr, json_each(sr.chapters_json) j WHERE sr.id = r.source_id AND json_extract(j.value, '$.id') = r.source_chapter), r.batch_position, 1e9), r.id`
		if q.Sort != "day" {
			within = key + `, r.id`
		}
	}

	// base: the rows under the filter with their group; g: each group's day, song and archive state.
	with := `WITH base AS (SELECT r.id AS rid, ` + group + ` AS gk, r.day AS bday, r.part = 'avond' AS bpart, r.duration AS bdur, r.source_rev > 0 AS btake, ` +
		songOfSQL + ` AS bsong, ` + nightArchSQL + ` AS barch, ` + unreadSQL + ` AS bunread` + recFrom + ` WHERE ` + cond + `),
		g AS (SELECT gk, max(bday) AS gday, max(bpart) AS gpart, max(bsong) AS gsong, CASE WHEN gk LIKE 'n%' THEN max(barch) ELSE 0 END AS garch FROM base GROUP BY gk) `
	out := LibPage{Rows: []LibRow{}}
	if err := s.DB.QueryRowContext(ctx, with+`SELECT count(*) FROM base`, args...).Scan(&out.Count); err != nil {
		return LibPage{}, err
	}
	limit := q.Limit
	if limit <= 0 || limit > LibMax {
		limit = 100
		if grouped {
			limit = 50
		}
	}
	off := max(0, q.Offset)
	var query string
	if grouped {
		if q.Group == "song" {
			q.Archived = "all" // per row, above
		}
		gwhere := ``
		switch q.Archived {
		case "only":
			gwhere = ` WHERE g.garch`
		case "all":
		default:
			gwhere = ` WHERE NOT g.garch`
			if err := s.DB.QueryRowContext(ctx, with+`SELECT count(*) FROM g WHERE g.garch`, args...).Scan(&out.Archived); err != nil {
				return LibPage{}, err
			}
		}
		if err := s.DB.QueryRowContext(ctx, with+`SELECT count(*) FROM g`+gwhere, args...).Scan(&out.Total); err != nil {
			return LibPage{}, err
		}
		with += `, pg AS (SELECT g.gk, row_number() OVER (ORDER BY ` + gorder + `) AS gi FROM g` + gwhere + ` ORDER BY ` + gorder + ` LIMIT ` + p(limit) + ` OFFSET ` + p(off) + `) `
		query = with + `SELECT ` + recCols + `, base.bunread, EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id AND f.member_id = ?2), base.barch, base.gk` +
			recFrom + ` JOIN base ON base.rid = r.id JOIN pg ON pg.gk = base.gk ORDER BY pg.gi, ` + within
	} else {
		out.Total = out.Count
		query = with + `SELECT ` + recCols + `, base.bunread, EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id AND f.member_id = ?2), base.barch, base.gk` +
			recFrom + ` JOIN base ON base.rid = r.id ORDER BY ` + within + ` LIMIT ` + p(limit) + ` OFFSET ` + p(off)
	}
	rows, err := s.DB.QueryContext(ctx, query, args...)
	if err != nil {
		return LibPage{}, err
	}
	defer rows.Close()
	keys := []string{}
	seen := map[string]bool{}
	for rows.Next() {
		var unread, mine, arch bool
		var gk string
		r, err := scanRecording(rows, &unread, &mine, &arch, &gk)
		if err != nil {
			return LibPage{}, err
		}
		out.Rows = append(out.Rows, libRow(r, unread, mine, arch, gk))
		if !seen[gk] {
			seen[gk] = true
			keys = append(keys, gk)
		}
	}
	if err := rows.Err(); err != nil {
		return LibPage{}, err
	}
	rows.Close()
	if err := s.libWork(ctx, viewer, out.Rows); err != nil {
		return LibPage{}, err
	}
	n := len(out.Rows)
	if grouped {
		n = len(keys)
	}
	if off+n < out.Total {
		out.Next = off + n
	}
	if !grouped || len(keys) == 0 {
		return out, nil
	}
	out.Groups, err = s.libGroups(ctx, ws, viewer, with, args, keys, out.Rows)
	return out, err
}

func libRow(r Recording, unread, mine, arch bool, gk string) LibRow {
	n := 0
	var chs []json.RawMessage
	if json.Unmarshal(r.Chapters, &chs) == nil {
		n = len(chs)
	}
	return LibRow{ID: r.ID, Name: r.Name, Subtitle: r.Subtitle, Song: r.Song, SongTitle: r.SongTitle, Day: r.Day, Part: r.Part,
		Event: r.Event, EventKind: r.EventKind, Setlist: r.Setlist, SetName: r.SetName, Duration: r.Duration, Uploader: r.Uploader,
		UploadedBy: r.UploadedBy, Take: r.Take, Batch: r.Batch, Kept: r.Kept, Faved: r.Faved, MyFav: mine, Reference: r.Reference,
		Archived: arch, Unread: unread, Visibility: r.Visibility, State: r.State, Helpers: r.Helpers, Chapters: n, Size: r.Size,
		Received: r.Received, Group: gk, Kind: r.Kind, StemGroup: r.StemGroup, StemLabel: r.StemLabel, OwnWork: r.OwnWork, Origin: r.Origin, Master: r.Master, Sample: r.Sample}
}

// libGroups describes the groups keys (all rows of each under the filter,
// also those on other pages; page holds the rows of this page): a night's
// day, event, setlist, who recorded or published, each publisher's line and
// the sources the viewer sees; a song's title.
func (s *Store) libGroups(ctx context.Context, ws, viewer int64, with string, args []any, keys []string, page []LibRow) (map[string]LibGroup, error) {
	in := make([]string, len(keys))
	for i, k := range keys {
		in[i] = "'" + strings.ReplaceAll(k, "'", "") + "'"
	}
	rows, err := s.DB.QueryContext(ctx, with+`SELECT base.gk, count(*), sum(base.btake), sum(base.bdur), sum(CASE WHEN base.btake THEN base.bdur ELSE 0 END),
		max(r.day), max(coalesce(r.part, '')), max(coalesce(r.event_id, 0)), max(coalesce(e.kind, '')), max(coalesce(l.name, '')), sum(base.bunread),
		max(base.barch), group_concat(DISTINCT m.display_name)`+recFrom+`
		JOIN base ON base.rid = r.id WHERE base.gk IN (`+strings.Join(in, ",")+`) GROUP BY base.gk`, args...)
	if err != nil {
		return nil, err
	}
	out := map[string]LibGroup{}
	for rows.Next() {
		var g LibGroup
		var all, takes float64
		var who *string
		if err := rows.Scan(&g.Key, &g.Count, &g.Takes, &all, &takes, &g.Day, &g.Part, &g.Event, &g.EventKind, &g.SetName, &g.Unread, &g.Archived, &who); err != nil {
			rows.Close()
			return nil, err
		}
		g.Duration = takes
		if g.Takes == 0 {
			g.Duration = all
		}
		if who != nil {
			g.UploadedBy = strings.ReplaceAll(*who, ",", ", ")
		}
		out[g.Key] = g
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Each publisher's batch inside a night (never its source), and the sources the viewer sees.
	batches := map[string][]int64{}
	for _, r := range page {
		g, ok := out[r.Group]
		if !ok || r.Group[0] != 'n' {
			continue
		}
		if r.Take && r.Batch != 0 && !containsID(batches[r.Group], r.Batch) {
			batches[r.Group] = append(batches[r.Group], r.Batch)
		}
		if !r.Take {
			edit := r.Uploader == viewer || containsID(r.Helpers, viewer)
			g.Sources = append(g.Sources, LibSource{ID: r.ID, Name: r.Name, Visibility: r.Visibility, Chapters: r.Chapters, Edit: edit, Sample: r.Sample})
			out[r.Group] = g
		}
	}
	for k, g := range out {
		switch k[0] {
		case 'n':
			if g.Archived {
				s.DB.QueryRowContext(ctx, `SELECT coalesce(m.display_name, ''), a.archived_at FROM archived_nights a LEFT JOIN members m ON m.id = a.archived_by
					WHERE a.workspace_id = ? AND a.night = ?`, ws, k).Scan(&g.ArchivedBy, &g.ArchivedAt)
			}
			for _, id := range batches[k] {
				b := LibBatch{ID: id}
				err := s.DB.QueryRowContext(ctx, `SELECT coalesce(m.display_name, ''), b.text, coalesce(b.processed_at IS NOT NULL AND b.uploader_id=?3,0) FROM publish_batches b LEFT JOIN members m ON m.id = b.uploader_id
					WHERE b.id = ?1 AND b.workspace_id = ?2`, id, ws, viewer).Scan(&b.UploadedBy, &b.Text, &b.Processed)
				if err != nil {
					return nil, err
				}
				g.Batches = append(g.Batches, b)
				if g.Text == "" {
					g.Text = b.Text
				}
			}
		case 'l':
			g.Title = "Losse opnames"
			g.Day, g.Part, g.Event, g.EventKind, g.SetName = "", "", 0, "", ""
		case 's':
			if id, _ := strconv.ParseInt(k[1:], 10, 64); id != 0 {
				s.DB.QueryRowContext(ctx, `SELECT title FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`, id, ws).Scan(&g.Title)
			}
		}
		out[k] = g
	}
	return out, nil
}

func containsID(xs []int64, x int64) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}

// NightPattern is what a night key looks like (NightKey).
var NightPattern = regexp.MustCompile(`^n\d{4}-\d{2}-\d{2}_[a-z]*_\d+$`)

// ArchiveNight archives (on) or brings back a night of band ws, by member by.
// Nothing is deleted: the night's takes leave the band's lists except those
// someone kept, favoured or referenced (shelvedSQL).
func (s *Store) ArchiveNight(ctx context.Context, ws int64, night string, by int64, on bool) error {
	if !on {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM archived_nights WHERE workspace_id = ? AND night = ?`, ws, night)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(workspace_id, night) DO NOTHING`, ws, night, by, time.Now().UnixMilli())
	return err
}

// NightVisible reports whether viewer sees a recording of night (and whether the whole band sees one).
func (s *Store) NightVisible(ctx context.Context, ws, viewer int64, night string) (mine, band bool, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT count(*) > 0, coalesce(max(r.visibility = 'band'), 0) FROM recordings r
		WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND r.state != 'uploading' AND `+visibleSQL("?2")+` AND (`+NightSQL+`) = ?3`, ws, viewer, night).Scan(&mine, &band)
	return
}

// libWork marks rows whose automatic processing (details, waveform,
// listening copy) still waits or runs, or failed. A failure shows only to
// the uploader and helpers, who can retry it.
func (s *Store) libWork(ctx context.Context, viewer int64, rows []LibRow) error {
	if len(rows) == 0 {
		return nil
	}
	ids := make([]int64, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	b, _ := json.Marshal(ids)
	q, err := s.DB.QueryContext(ctx, `SELECT recording_id, max(state='failed'), max(state IN ('queued','leased')) FROM jobs
 WHERE recording_id IN (SELECT value FROM json_each(?)) AND kind IN ('probe','peaks','proxy','rlow') GROUP BY recording_id`, string(b))
	if err != nil {
		return err
	}
	defer q.Close()
	failed, busy := map[int64]bool{}, map[int64]bool{}
	for q.Next() {
		var id int64
		var f, w bool
		if err := q.Scan(&id, &f, &w); err != nil {
			return err
		}
		failed[id], busy[id] = f, w
	}
	if err := q.Err(); err != nil {
		return err
	}
	for i := range rows {
		r := &rows[i]
		switch {
		case busy[r.ID]:
			r.Work = "busy"
		case failed[r.ID] && (r.Uploader == viewer || slices.Contains(r.Helpers, viewer)):
			r.Work = "failed"
		}
	}
	return nil
}

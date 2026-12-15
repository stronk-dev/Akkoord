package store

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"
)

// The Opnames library (docs/UX.md §4d): one paged, filtered, sorted and
// grouped list of the recordings a member sees, for a full-width table that
// stays fast with thousands of rows. Rows are light (no chapters, skips or
// peaks); the detail loads one recording on its own.
//
// Privacy is the list rule (visibleSQL): a private source (the uploader's own
// round) is only ever in its uploader's and helpers' lists, and only under
// kind "bronnen" or "alles"; the band's kinds never hold one. Nothing in a row
// names a take's source.

// LibQuery is what the library asks for.
type LibQuery struct {
	Kind     string  // band (default: takes and shared recordings) | takes | bronnen (private sources the viewer uploads or helps with) | alles
	Group    string  // sessie (default) | song | flat
	Sort     string  // day (default) | name | length | who
	Asc      bool    // ascending (default: descending for day and length, ascending for name and who)
	Song     int64   // a take of this song, or a recording with a chapter of it
	From, To string  // day range, inclusive
	Event    int64   // planner event
	EvKind   string  // repetitie | optreden: recordings of that kind of event
	Setlist  int64   // setlist (own, or the event's)
	Flag     string  // kept | ref | fav (anyone's favourite) | mine (my favourite)
	Uploader int64   // member
	Archived string  // "" hides the archive, "only" shows only it, "all" both
	Batch    int64   // one sessie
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
	Group      string  `json:"group"` // the group key: b<batch>, s<song>, r<id>
}

// LibGroup describes a group on the page: a sessie or a song.
type LibGroup struct {
	Key        string  `json:"key"`
	Count      int     `json:"count"`    // rows in the group under the filter
	Duration   float64 `json:"duration"` // their total length
	Day        string  `json:"day,omitempty"`
	Part       string  `json:"part,omitempty"`
	EventKind  string  `json:"event_kind,omitempty"`
	SetName    string  `json:"setlist_name,omitempty"`
	UploadedBy string  `json:"uploaded_by,omitempty"` // a sessie: who published it
	Text       string  `json:"text,omitempty"`        // a sessie: the uploader's line
	Title      string  `json:"title,omitempty"`       // a song group: the song's title
	Unread     int     `json:"unread,omitempty"`
}

// LibPage is one page of the library.
type LibPage struct {
	Rows   []LibRow            `json:"rows"`
	Total  int                 `json:"total"`
	Next   int                 `json:"next,omitempty"` // the offset of the next page; 0: none
	Groups map[string]LibGroup `json:"groups,omitempty"`
}

// LibMax is the largest page.
const LibMax = 500

// archivedSQL is archived() in SQL for alias r (cutoff as parameter c).
func archivedSQL(c string) string {
	return `(r.day < ` + c + ` AND r.kept = 0 AND r.state != 'uploading'
		AND NOT EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id)
		AND NOT EXISTS (SELECT 1 FROM song_refs x WHERE x.recording_id = r.id)
		AND NOT EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value, '$.keep')))`
}

// songOfSQL: a take's song (its one chapter's), 0 for anything else.
const songOfSQL = `CASE WHEN r.source_rev > 0 THEN coalesce(json_extract(r.chapters_json, '$[0].song'), 0) ELSE 0 END`

// Library returns one page of what viewer sees in band ws.
func (s *Store) Library(ctx context.Context, ws, viewer int64, q LibQuery) (LibPage, error) {
	args := []any{ws, viewer}
	p := func(v any) string { args = append(args, v); return "?" + strconv.Itoa(len(args)) }
	cutoff := p(time.Now().AddDate(0, 0, -ArchiveAfterDays).Format("2006-01-02"))
	where := []string{`r.workspace_id = ?1`, `r.parent_id IS NULL`, `(r.state != 'uploading' OR r.uploaded_by = ?2)`, visibleSQL("?2")}
	switch q.Kind {
	case "takes":
		where = append(where, `r.source_rev > 0`)
	case "bronnen":
		where = append(where, `r.visibility = 'private' AND r.source_rev = 0`)
	case "alles":
	default:
		where = append(where, `(r.visibility = 'band' OR r.source_rev > 0)`)
	}
	if q.Song != 0 {
		v := p(q.Song)
		where = append(where, `(CASE WHEN r.source_rev > 0 THEN json_extract(r.chapters_json, '$[0].song') = `+v+`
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
	}
	if q.Uploader != 0 {
		where = append(where, `r.uploaded_by = `+p(q.Uploader))
	}
	switch q.Archived {
	case "only":
		where = append(where, archivedSQL(cutoff))
	case "all":
	default:
		where = append(where, `NOT `+archivedSQL(cutoff))
	}
	if q.Batch != 0 {
		where = append(where, `r.batch_id = `+p(q.Batch))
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
		group = `CASE WHEN r.batch_id IS NOT NULL THEN 'b' || r.batch_id ELSE 'r' || r.id END`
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
	var order string
	switch q.Group {
	case "song":
		// Songs A-Z (no song last), each song's rows by the sort.
		order = `(` + songOfSQL + `) = 0, lower(coalesce((SELECT s.title FROM songs s WHERE s.id = ` + songOfSQL + `), '')), base.gk, ` + key + `, r.id DESC`
	case "flat":
		order = key + `, r.id ` + dir(asc)
	default:
		// Sessies by their day (newest first unless the date sorts up), each in the order of the
		// night (a take's place in its source: used for the order only, never sent) unless
		// another column sorts.
		within := `coalesce((SELECT CAST(j.key AS INTEGER) FROM recordings sr, json_each(sr.chapters_json) j WHERE sr.id = r.source_id AND json_extract(j.value, '$.id') = r.source_chapter), 1e9), r.id`
		if q.Sort != "day" {
			within = key + `, r.id`
		}
		up := q.Sort == "day" && asc
		order = `g.gday ` + dir(up) + `, g.gpart ` + dir(up) + `, base.gk, ` + within
	}

	// base: the rows under the filter with their group; g: each group's day.
	with := `WITH base AS (SELECT r.id AS rid, ` + group + ` AS gk, r.day AS bday, r.part = 'avond' AS bpart, r.duration AS bdur, ` + unreadSQL + ` AS bunread` + recFrom + ` WHERE ` + cond + `),
		g AS (SELECT gk, max(bday) AS gday, max(bpart) AS gpart FROM base GROUP BY gk) `
	var total int
	if err := s.DB.QueryRowContext(ctx, with+`SELECT count(*) FROM base`, args...).Scan(&total); err != nil {
		return LibPage{}, err
	}
	limit := q.Limit
	if limit <= 0 || limit > LibMax {
		limit = 100
	}
	off := max(0, q.Offset)
	query := with + `SELECT ` + recCols + `, base.bunread, EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id AND f.member_id = ?2), ` +
		archivedSQL(cutoff) + `, base.gk` + recFrom + ` JOIN base ON base.rid = r.id JOIN g ON g.gk = base.gk ORDER BY ` + order + ` LIMIT ` + p(limit) + ` OFFSET ` + p(off)
	rows, err := s.DB.QueryContext(ctx, query, args...)
	if err != nil {
		return LibPage{}, err
	}
	defer rows.Close()
	out := LibPage{Rows: []LibRow{}, Total: total}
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
	if off+len(out.Rows) < total {
		out.Next = off + len(out.Rows)
	}
	if q.Group == "flat" || len(keys) == 0 {
		return out, nil
	}
	out.Groups, err = s.libGroups(ctx, ws, with, args, keys)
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
		Received: r.Received, Group: gk}
}

// libGroups describes the groups keys (all rows of each under the filter,
// also those on other pages): a sessie's day, event, setlist, who
// published it and their line; a song's title.
func (s *Store) libGroups(ctx context.Context, ws int64, with string, args []any, keys []string) (map[string]LibGroup, error) {
	in := make([]string, len(keys))
	for i, k := range keys {
		in[i] = "'" + strings.ReplaceAll(k, "'", "") + "'"
	}
	rows, err := s.DB.QueryContext(ctx, with+`SELECT base.gk, count(*), sum(base.bdur), max(r.day), max(coalesce(r.part, '')), max(coalesce(e.kind, '')), max(coalesce(l.name, '')), sum(base.bunread)`+recFrom+`
		JOIN base ON base.rid = r.id WHERE base.gk IN (`+strings.Join(in, ",")+`) GROUP BY base.gk`, args...)
	if err != nil {
		return nil, err
	}
	out := map[string]LibGroup{}
	for rows.Next() {
		var g LibGroup
		if err := rows.Scan(&g.Key, &g.Count, &g.Duration, &g.Day, &g.Part, &g.EventKind, &g.SetName, &g.Unread); err != nil {
			rows.Close()
			return nil, err
		}
		out[g.Key] = g
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for k, g := range out {
		id, _ := strconv.ParseInt(k[1:], 10, 64)
		switch k[0] {
		case 'b':
			// The batch's uploader and line (never its source).
			s.DB.QueryRowContext(ctx, `SELECT coalesce(m.display_name, ''), b.text FROM publish_batches b LEFT JOIN members m ON m.id = b.uploader_id
				WHERE b.id = ? AND b.workspace_id = ?`, id, ws).Scan(&g.UploadedBy, &g.Text)
		case 's':
			if id != 0 {
				s.DB.QueryRowContext(ctx, `SELECT title FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`, id, ws).Scan(&g.Title)
			}
		}
		out[k] = g
	}
	return out, nil
}

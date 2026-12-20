package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"strings"
	"unicode"

	"modernc.org/sqlite"
)

// Keep Dutch searches such as "cafe" useful for titles like "Café". SQLite's
// built-in lower() only handles ASCII. This function sees no database state.
func init() {
	sqlite.MustRegisterDeterministicScalarFunction("rec_fold", 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		s, _ := args[0].(string)
		return strings.Map(func(r rune) rune {
			r = unicode.ToLower(r)
			switch r {
			case 'á', 'à', 'â', 'ä', 'ã', 'å':
				return 'a'
			case 'é', 'è', 'ê', 'ë':
				return 'e'
			case 'í', 'ì', 'î', 'ï':
				return 'i'
			case 'ó', 'ò', 'ô', 'ö', 'õ':
				return 'o'
			case 'ú', 'ù', 'û', 'ü':
				return 'u'
			case 'ý', 'ÿ':
				return 'y'
			case 'ç':
				return 'c'
			case 'ñ':
				return 'n'
			}
			if unicode.Is(unicode.Mn, r) {
				return -1
			}
			return r
		}, s), nil
	})
}

type OverviewQuery struct {
	Scope, Text                string
	Year, Month, Limit, Offset int
}

type RecordingPage struct {
	Failed  []int64        `json:"failed,omitempty"`
	Counts  map[string]int `json:"counts"`
	Records []Recording    `json:"records"`
}

// RecordingOverview pages songs, not individual takes. Ranking only needs
// names and dates. Load recording details for the selected groups only.
// On the first song page keep a shortcut to the latest whole and loose
// recordings so cutting yesterday's rehearsal and playing a jam stay one tap.
func (s *Store) RecordingOverview(ctx context.Context, ws, viewer int64, q OverviewQuery) (RecordingPage, error) {
	out := RecordingPage{Counts: map[string]int{"songs": 0, "whole": 0, "loose": 0}, Records: []Recording{}}
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	base := `WITH visible AS MATERIALIZED (
 SELECT r.id,r.day,r.kind,r.source_rev>0 AS take,
 CASE WHEN r.source_rev>0 THEN coalesce(json_extract(r.chapters_json,'$[0].song'),0)
      ELSE coalesce(r.song_id,0) END AS song,
 CASE WHEN r.source_rev>0 THEN coalesce(nullif(trim(json_extract(r.chapters_json,'$[0].title')),''),r.name) ELSE r.name END AS name,
 coalesce(m.display_name,'') AS uploader,
 (r.source_rev=0 AND r.kind='session' AND json_array_length(r.chapters_json)=0
  AND (r.uploaded_by=?2 OR EXISTS(SELECT 1 FROM recording_helpers h WHERE h.recording_id=r.id AND h.member_id=?2))) AS todo
 FROM recordings r LEFT JOIN members m ON m.id=r.uploaded_by
 WHERE r.workspace_id=?1 AND r.parent_id IS NULL AND r.state!='uploading' AND ` + visibleSQL("?2") + `
 AND (r.source_rev>0 OR r.kind NOT IN ('backing','karaoke') OR r.origin!='')
 AND NOT (` + nightArchSQL + ` AND r.kept=0 AND NOT EXISTS(SELECT 1 FROM song_refs x WHERE x.recording_id=r.id))
 ), entries AS (
 SELECT v.*,s.title,CASE WHEN song!=0 THEN 'songs' WHEN take=0 AND kind='session' THEN 'whole' ELSE 'loose' END AS scope
 FROM visible v LEFT JOIN songs s ON s.id=v.song AND s.workspace_id=?1 AND s.deleted_at IS NULL AND s.archived_at IS NULL AND s.version_of IS NULL
 WHERE (song=0 AND kind!='original' OR s.id IS NOT NULL AND (take OR kind!='session'))
 ), groups_ AS (
 SELECT scope,CASE WHEN song!=0 THEN song ELSE id END AS item,max(day) AS latest,max(todo) AS pending,title,json_group_array(id) AS ids
 FROM entries GROUP BY scope,item
 HAVING (?3='' OR max(instr(rec_fold(coalesce(title,name)),rec_fold(?3))>0 OR instr(rec_fold(uploader),rec_fold(?3))>0))
 AND max((?4=0 OR cast(substr(day,1,4) AS integer)=?4) AND (?5=0 OR cast(substr(day,6,2) AS integer)=?5))
 ), ranked AS (
 SELECT *,count(*) OVER (PARTITION BY scope) AS matches,row_number() OVER (PARTITION BY scope ORDER BY pending DESC,latest DESC,rec_fold(title),item DESC) AS pos FROM groups_
 ) SELECT scope,count(*),json_group_array(json(ids)) FILTER (WHERE
 (scope=?6 AND pos>?7 AND pos<=?7+?8) OR
 (?6='songs' AND ?7=0 AND scope!='songs' AND (pos=1 OR (scope='loose' AND matches=2))))
 FROM ranked GROUP BY scope`
	rows, err := tx.QueryContext(ctx, base, ws, viewer, q.Text, q.Year, q.Month, q.Scope, q.Offset, q.Limit)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var picks []string
	for rows.Next() {
		var scope, ids string
		var count int
		if err := rows.Scan(&scope, &count, &ids); err != nil {
			return out, err
		}
		out.Counts[scope] = count
		picks = append(picks, ids)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	// The same snapshot keeps the page's visible ids valid until hydration.
	if len(picks) == 0 {
		return out, nil
	}
	details, err := tx.QueryContext(ctx, `SELECT `+recCols+`, `+unreadSQL+recFrom+`
 WHERE r.workspace_id=?1 AND r.id IN (
 SELECT i.value FROM json_each(?3) p,json_each(p.value) g,json_each(g.value) i)
 ORDER BY r.day DESC,r.id DESC`, ws, viewer, "["+strings.Join(picks, ",")+"]")
	if err != nil {
		return out, err
	}
	defer details.Close()
	for details.Next() {
		var unread bool
		r, err := scanRecording(details, &unread)
		if err != nil {
			return out, err
		}
		r.Unread = unread
		out.Records = append(out.Records, r)
	}
	if err := details.Err(); err != nil {
		return out, err
	}
	if err := tx.Commit(); err != nil {
		return out, err
	}
	// Reuse the library's uploader/helper check and batch the job lookup.
	var sources []LibRow
	for _, r := range out.Records {
		if !r.Take && !r.Loose() {
			sources = append(sources, LibRow{ID: r.ID, Uploader: r.Uploader, Helpers: r.Helpers})
		}
	}
	if err := s.libWork(ctx, viewer, sources); err != nil {
		return out, err
	}
	for _, r := range sources {
		if r.Work == "failed" {
			out.Failed = append(out.Failed, r.ID)
		}
	}
	return out, nil
}

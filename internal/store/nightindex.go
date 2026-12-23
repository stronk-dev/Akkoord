package store

import (
	"context"
	"database/sql"
	"errors"
)

// NightIndexQuery uses the viewer's local calendar and hour. Offset and
// Limit apply only to history. The planner owns the complete future calendar.
type NightIndexQuery struct {
	Today                  string
	Hour, Offset, Limit    int
	Text, Song, Place, Who string
	// One night only (the session page's Afronden checklist): its day, part
	// and event, from its key; Night is false for the whole index.
	Night     bool
	NightDay  string
	NightPart string
	NightEv   int64
}

type NightIndexRow struct {
	Key        string `json:"key"`
	Day        string `json:"day"`
	Part       string `json:"part"`
	Event      int64  `json:"event,omitempty"`
	Kind       string `json:"kind,omitempty"`
	State      string `json:"state,omitempty"`
	Title      string `json:"title,omitempty"`
	Place      string `json:"place,omitempty"`
	Time       string `json:"time,omitempty"`
	Played     int    `json:"played"`
	Takes      int    `json:"takes"`
	Recordings int    `json:"recordings"`
	Photos     int    `json:"photos"`
	Videos     int    `json:"videos"`
	Costs      int    `json:"costs"`
	// Pad: the kladblok lines of the night this viewer may read (their own
	// and the band's), for the row's small kladblok mark.
	Pad int `json:"pad,omitempty"`
	AgendaOpen int    `json:"agenda_open,omitempty"`
	PotCosts   int    `json:"pot_costs,omitempty"`
	Fee        bool   `json:"fee,omitempty"`
	CostsOpen  bool   `json:"costs_open"`
	// Judge and Rated: the night's takes in the judge queue, and how many
	// of them this member rated (personal: the Afronden item "takes").
	Judge int `json:"judge,omitempty"`
	Rated int `json:"rated,omitempty"`
	// Open: what is left to wrap this night up, one definition for the
	// Geweest flags and the in-progress line of Afronden (sessies.ts):
	// takes, gespeeld, opnames, notities, kosten. Photos are never open.
	Open []string `json:"open"`
	// The timeline's extras (nightExtras): who said "kan",
	// what was played, and a waveform thumbnail of the night's whole
	// recording when this member sees one.
	Faces []NightFace `json:"faces,omitempty"`
	Songs []NightSong `json:"songs,omitempty"`
	Thumb []int       `json:"thumb,omitempty"`
	// ThumbRec is the whole recording the thumbnail comes from (the
	// server fills Thumb from it).
	ThumbRec int64 `json:"-"`
}

// NightFace is a band member who said "kan" for that day part.
type NightFace struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// NightSong is one song played that night, as the played log has it.
type NightSong struct {
	Song  int64  `json:"song,omitempty"`
	Title string `json:"title"`
}

type NightIndexPage struct {
	Next []NightIndexRow `json:"next"`
	Past []NightIndexRow `json:"past"`
	More bool            `json:"more"`
}

// Only the payer and participants see their expenses, subject to the same
// blocks as WbwVisible. Payments have no expense ID. An open balance means
// the viewer has a nonzero running balance with a counterparty to that
// expense, using the same member hats and signs as WbwOverview.
const nightBalances = `
 mine AS MATERIALIZED (SELECT id FROM members WHERE account_id=?3),
 shares AS MATERIALIZED (
   SELECT x.id,x.event_id,x.payer,x.created_by,
          CASE WHEN x.payer IN mine THEN p.member_id ELSE x.payer END other,
          CASE WHEN p.member_id IN mine AND x.payer IN mine THEN 0
               WHEN x.payer IN mine THEN p.amount ELSE -p.amount END delta
   FROM wbw_expenses x JOIN wbw_parts p ON p.expense_id=x.id
   WHERE x.deleted_at IS NULL AND x.id IN (
     SELECT id FROM wbw_expenses WHERE payer IN mine
     UNION SELECT expense_id FROM wbw_parts WHERE member_id IN mine
   ) AND (x.payer IN mine OR p.member_id IN mine)
 ),
 balances AS (
   SELECT other,sum(delta) balance FROM (
     SELECT other,delta FROM shares
     UNION ALL
     SELECT CASE WHEN from_member IN mine THEN to_member ELSE from_member END,
            CASE WHEN from_member IN mine THEN amount ELSE -amount END
     FROM wbw_payments WHERE deleted_at IS NULL AND state!='klopt_niet'
       AND (from_member IN mine OR to_member IN mine)
   ) GROUP BY other
 ),
 costs AS (
   SELECT x.event_id,count(DISTINCT x.id) expenses,max(x.delta!=0 AND b.balance!=0) outstanding
   FROM shares x JOIN balances b ON b.other=x.other JOIN events e ON e.id=x.event_id
   WHERE e.workspace_id=?1 AND NOT EXISTS (
     SELECT 1 FROM members u JOIN person_blocks p ON p.account_id=u.account_id
     WHERE u.id IN (x.payer,x.created_by) AND p.blocked_account=?3
   ) GROUP BY x.event_id
 ),`

// The shared part of the evening index and the Agenda recording marker.
// Callers may further restrict the date range before closing the rec CTE.
// A recording sits at its night's day and part (recDaySQL); the matched
// loose rounds keep their own day, which a loose night never changes.
var nightRecords = `
 matched AS MATERIALIZED (` + matchedRounds + `),
 rec AS (
   SELECT r.id,` + recDaySQL + ` day,coalesce(x.part,` + recPartSQL + `) part,coalesce(r.event_id,x.ev,0) ev,
          r.source_rev,r.source_id,r.visibility,r.state,r.chapters_json,r.name
   FROM recordings r LEFT JOIN matched x ON r.event_id IS NULL AND x.day=r.day AND x.raw=coalesce(r.part,'')
   WHERE r.workspace_id=?1 AND r.kind='session' AND r.parent_id IS NULL
     AND (r.state!='uploading' OR r.uploaded_by=?2) AND ` + visibleSQL("?2") + `
`

// MarkRecorded sets only a presence flag on this viewer's planner dates.
// Never send a recording id, a count or another member's private activity.
func (s *Store) MarkRecorded(ctx context.Context, m Member, from, to string, events []Event) error {
	if !Full(m.Tier) || len(events) == 0 {
		return nil
	}
	rows, err := s.DB.QueryContext(ctx, `WITH `+nightRecords+` AND `+recDaySQL+` BETWEEN ?3 AND ?4)
		SELECT DISTINCT ev FROM rec WHERE ev != 0 AND source_rev = 0`, m.Workspace.ID, m.ID, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	recorded := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return err
		}
		recorded[id] = true
	}
	for i := range events {
		events[i].Recorded = recorded[events[i].ID]
	}
	return rows.Err()
}

// A single read snapshot. Apply visibility before deriving even a night key,
// searchable title or count. The media predicate is mayViewMedia for a full
// member. A tray remains its uploader's only. Recording sources and published
// takes appear in separate columns, never including condensed copies.
var nightIndexSQL = `WITH` + nightBalances + `
 ` + nightRecords + `
 ),
 audio AS (
   SELECT day,part,ev,sum(source_rev=0) recordings,sum(source_rev>0) takes,
          max(state!='published') unfinished,max(instr(lower(name),lower(?6))) matches
   FROM rec GROUP BY day,part,ev
 ),
 album AS (
   SELECT coalesce(g.day,m.day) day,coalesce(x.part,g.part,m.part) part,
          coalesce(x.ev,CASE WHEN g.id IS NULL THEN m.event_id ELSE coalesce(g.event_id,0) END) ev,sum(m.kind='photo') photos,sum(m.kind='video') videos
   FROM media m LEFT JOIN nights g ON g.id=m.night_id LEFT JOIN matched x ON m.event_id=0 AND x.day=m.day AND x.raw=m.part
   WHERE m.workspace_id=?1 AND m.day!='' AND (m.uploader_id=?2 OR (m.shared_at>0 AND m.state='ready' AND m.warn=''))
   GROUP BY 1,2,3
 ),
 -- The kladblok (pad.go): only lines this viewer may read; a loose evening
 -- with lines is a night too. Its text is searched, never shown here.
 pad AS (
   SELECT coalesce(g.day,e.day,p.day) day,coalesce(g.part,e.part,p.part) part,
          CASE WHEN g.id IS NULL THEN coalesce(p.event_id,0) ELSE coalesce(g.event_id,0) END ev,count(*) lines,group_concat(p.body,char(10)) bodies
   FROM pad_lines p LEFT JOIN nights g ON g.id=p.night_id LEFT JOIN events e ON e.id=p.event_id
   WHERE ?17 AND p.workspace_id=?1 AND (p.scope='band' OR p.author_id=?2) GROUP BY 1,2,3
 ),
 -- Every evening the index lists (not the nights table: the planned dates
 -- without content count too).
 evenings AS (
   SELECT day,part,id ev FROM events WHERE workspace_id=?1 AND state!='geschrapt'
   UNION SELECT day,part,ev FROM audio
   UNION SELECT day,part,ev FROM album
   UNION SELECT day,part,ev FROM pad
 ),
 -- Automatic Gespeeld entries are reconciled on demand. Never read a
 -- stale snapshot after a source was made private. Match bandNightRec,
 -- including the unambiguous loose round, and count a shared source once
 -- even when some of its chapters have also been published separately.
 band_audio AS MATERIALIZED (
   SELECT e.id ev,r.id,r.source_rev,r.source_id,r.chapters_json
   FROM recordings r JOIN events e ON e.id=r.event_id
   WHERE e.workspace_id=?1 AND e.state='bevestigd' AND ` + bandNightRec + `
   UNION ALL
   SELECT e.id,r.id,r.source_rev,r.source_id,r.chapters_json
   FROM recordings r JOIN events e ON e.workspace_id=r.workspace_id AND e.day=r.day
   WHERE e.workspace_id=?1 AND e.state='bevestigd' AND r.event_id IS NULL AND ` + bandNightRec + `
 ),
 auto_songs AS (
   SELECT a.ev,j.value->>'song' song,trim(coalesce(j.value->>'title','')) title
   FROM band_audio a,json_each(a.chapters_json) j
   WHERE a.source_rev=0 OR (j.key=0 AND NOT EXISTS (
     SELECT 1 FROM band_audio parent WHERE parent.ev=a.ev AND parent.id=a.source_id
   ))
 ),
 derived AS (
   SELECT ev,count(*) plays FROM auto_songs
   WHERE song>0 OR (lower(title) NOT IN ('','nummer','pauze')
     AND NOT (lower(title) GLOB 'nummer [0-9]*' AND substr(title,8) NOT GLOB '*[^0-9]*'))
   GROUP BY ev
 ),
 logged AS (
   SELECT ev,sum(plays) plays FROM (
     SELECT CASE WHEN p.night_id IS NULL THEN p.event_id ELSE (SELECT g.event_id FROM nights g WHERE g.id=p.night_id) END ev,count(i.pos) plays
     FROM played p LEFT JOIN played_songs i ON i.played_id=p.id
     WHERE p.workspace_id=?1 AND p.auto=0 GROUP BY p.id
   ) WHERE ev IS NOT NULL GROUP BY ev
 ),
 agenda AS (
   SELECT a.event_id ev,sum(NOT coalesce(i.value->>'done',0) AND NOT coalesce(i.value->>'moved',0)) unfinished
   FROM agendas a,json_each(a.body_json,'$.items') i WHERE a.workspace_id=?1 GROUP BY a.event_id
 ),
 -- As in the gig costs form, only a lid of this band sees its ledger.
 ledger AS (
   SELECT event_id ev,sum(kind='kosten') booked,max(kind='inkomst' AND category='gage') fee
   FROM pot_entries WHERE ?16 AND workspace_id=?1 AND event_id IS NOT NULL GROUP BY event_id
 ),
 -- Search only identifiers and names, never song text, personal notes or
 -- somebody else's expenses. Avoid expanding the set lists on normal pages.
 song_names AS (
   SELECT e.day,e.part,e.id ev,i.value->>'song' song,'' title
   FROM events e JOIN setlists l ON l.id=e.setlist_id AND l.workspace_id=e.workspace_id,
        json_each(l.body_json,'$.items') i WHERE e.workspace_id=?1
   UNION ALL
   SELECT e.day,e.part,e.id,i.value->>'song',''
   FROM events e JOIN agendas a ON a.event_id=e.id AND a.workspace_id=e.workspace_id,
        json_each(a.body_json,'$.items') i WHERE e.workspace_id=?1
   UNION ALL
   SELECT e.day,e.part,e.id,i.song_id,i.title||' '||i.artist
   FROM events e JOIN played p ON p.event_id=e.id AND p.workspace_id=e.workspace_id
   JOIN played_songs i ON i.played_id=p.id WHERE e.workspace_id=?1 AND p.auto=0
   UNION ALL
   SELECT e.day,e.part,e.id,i.song,i.title FROM auto_songs i JOIN events e ON i.ev=e.id
   UNION ALL
   SELECT r.day,r.part,r.ev,i.value->>'song',coalesce(i.value->>'title','')
   FROM rec r,json_each(r.chapters_json) i
 ),
 songs_by_night AS (
   SELECT n.day,n.part,n.ev,group_concat(n.title||' '||coalesce(s.title||' '||s.artist,''),char(10)) titles
   FROM song_names n LEFT JOIN songs s ON s.id=n.song AND s.workspace_id=?1
   WHERE ?6!='' OR ?7!='' GROUP BY n.day,n.part,n.ev
 ),
 people AS (
   SELECT a.day,a.part,group_concat(m.display_name,char(10)) names
   FROM availability a JOIN members m ON m.id=a.member_id AND m.workspace_id=a.workspace_id
   WHERE a.workspace_id=?1 AND a.answer='kan' AND m.removed_at IS NULL AND (?6!='' OR ?9!='')
   GROUP BY a.day,a.part
 ),
 summary AS (
   SELECT n.day,n.part,n.ev,coalesce(e.kind,'') kind,coalesce(e.state,'') state,
          coalesce(l.name,'') title,coalesce(e.place,'') place,coalesce(e.start,'') start,
          coalesce(h.plays,d.plays,0) played,coalesce(a.takes,0) takes,coalesce(a.recordings,0) recordings,
          coalesce(m.photos,0) photos,coalesce(m.videos,0) videos,
          coalesce(c.expenses,0) expenses,coalesce(c.outstanding,0) outstanding,
          coalesce(a.unfinished,0) audio_open,coalesce(g.unfinished,0) notes_open,coalesce(z.booked,0) booked,coalesce(z.fee,0) fee,
          n.ev!=0 AND (n.day>?4 OR (n.day=?4 AND (n.part!='middag' OR ?5<18))) upcoming,
          coalesce(s.titles,'') titles,coalesce(p.names,'') names,coalesce(a.matches,0) recording_match,
          coalesce(k.lines,0) pad,coalesce(k.bodies,'') pad_text
   FROM evenings n
   LEFT JOIN pad k USING(day,part,ev)
   LEFT JOIN audio a USING(day,part,ev)
   LEFT JOIN album m USING(day,part,ev)
   LEFT JOIN logged h USING(ev)
   LEFT JOIN derived d USING(ev)
   LEFT JOIN costs c ON c.event_id=n.ev
   LEFT JOIN agenda g USING(ev)
   LEFT JOIN ledger z USING(ev)
   LEFT JOIN songs_by_night s USING(day,part,ev)
   LEFT JOIN people p USING(day,part)
   LEFT JOIN events e ON e.id=n.ev AND e.workspace_id=?1
   LEFT JOIN setlists l ON l.id=e.setlist_id AND l.workspace_id=?1
 ),
 filtered AS MATERIALIZED (
   SELECT day,part,ev,kind,state,title,place,start,played,takes,recordings,photos,videos,
          expenses,outstanding,audio_open,notes_open,booked,fee,upcoming,
          state='bevestigd' AND played=0 AND NOT upcoming played_open,pad
   FROM summary
   WHERE (?6='' OR recording_match OR instr(lower(day||' '||part||' '||kind||' '||title||' '||place||' '||titles||' '||names||' '||pad_text),lower(?6)))
     AND instr(lower(titles),lower(?7)) AND instr(lower(place),lower(?8)) AND instr(lower(names),lower(?9))
     AND (NOT ?12 OR (ev=?15 AND (?15!=0 OR (day=?13 AND part=?14))))
 ),
 future AS (
   SELECT * FROM filtered WHERE upcoming
   ORDER BY day,part DESC,start,ev LIMIT 2
 ),
 history AS (
   SELECT * FROM filtered WHERE NOT upcoming
   ORDER BY day DESC,part,start DESC,ev DESC LIMIT ?10 OFFSET ?11
 )
 SELECT * FROM future UNION ALL SELECT * FROM history`

func (s *Store) NightIndex(ctx context.Context, m Member, q NightIndexQuery) (NightIndexPage, error) {
	page := NightIndexPage{Next: []NightIndexRow{}, Past: []NightIndexRow{}}
	// The member's own takes to rate (wrapup.ts) feed the evening's Afronden.
	judge, err := s.nightJudgeCounts(ctx, m)
	if err != nil {
		return page, err
	}
	rows, err := s.DB.QueryContext(ctx, nightIndexSQL, m.Workspace.ID, m.ID, m.Account, q.Today, q.Hour, q.Text, q.Song, q.Place, q.Who, q.Limit+1, q.Offset, q.Night, q.NightDay, q.NightPart, q.NightEv, m.Tier == TierLid, Full(m.Tier))
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var r NightIndexRow
		var audio, next, played bool
		if err := rows.Scan(&r.Day, &r.Part, &r.Event, &r.Kind, &r.State, &r.Title, &r.Place, &r.Time, &r.Played, &r.Takes, &r.Recordings, &r.Photos, &r.Videos, &r.Costs, &r.CostsOpen, &audio, &r.AgendaOpen, &r.PotCosts, &r.Fee, &next, &played, &r.Pad); err != nil {
			return page, err
		}
		r.Key = NightKey(r.Day, r.Part, r.Event)
		r.Open = []string{}
		if next {
			page.Next = append(page.Next, r)
			continue
		}
		if len(page.Past) == q.Limit {
			page.More = true
			continue
		}
		if played {
			r.Open = append(r.Open, "gespeeld")
		}
		if audio {
			r.Open = append(r.Open, "opnames")
		}
		if r.AgendaOpen > 0 {
			r.Open = append(r.Open, "notities")
		}
		if r.CostsOpen {
			r.Open = append(r.Open, "kosten")
		}
		page.Past = append(page.Past, r)
	}
	if err := rows.Err(); err != nil {
		return page, err
	}
	rows.Close()
	nightJudge(judge, page.Past)
	for _, list := range [][]NightIndexRow{page.Next, page.Past} {
		for i := range list {
			if err := s.nightExtras(ctx, m, &list[i]); err != nil {
				return page, err
			}
		}
	}
	return page, nil
}

// maxNightSongs caps the played songs a timeline row carries.
const maxNightSongs = 8

// nightExtras fills a row's faces, songs and thumbnail. Faces are band
// members who answered "kan" for the day part; songs come from the played
// log (its automatic entries brought up to date, as /api/played does); the
// thumbnail's recording is a whole recording of that night this member
// sees, the band's before their own private round.
func (s *Store) nightExtras(ctx context.Context, m Member, r *NightIndexRow) error {
	ws := m.Workspace.ID
	if r.Event > 0 {
		rows, err := s.DB.QueryContext(ctx, `SELECT a.member_id, u.display_name FROM availability a JOIN members u ON u.id = a.member_id AND u.workspace_id = a.workspace_id
			WHERE a.workspace_id = ? AND a.day = ? AND a.part = ? AND a.answer = 'kan' AND u.removed_at IS NULL ORDER BY a.updated_at, a.member_id`, ws, r.Day, r.Part)
		if err != nil {
			return err
		}
		for rows.Next() {
			var f NightFace
			if err := rows.Scan(&f.ID, &f.Name); err != nil {
				rows.Close()
				return err
			}
			r.Faces = append(r.Faces, f)
		}
		rows.Close()
		if r.Played > 0 {
			ps, err := s.PlayedLog(ctx, ws, PlayedFilter{Event: r.Event})
			if err != nil {
				return err
			}
			for _, p := range ps {
				for _, it := range p.Items {
					if len(r.Songs) < maxNightSongs {
						r.Songs = append(r.Songs, NightSong{Song: it.Song, Title: it.Title})
					}
				}
			}
		}
	}
	if r.Recordings == 0 && r.Takes == 0 {
		return nil
	}
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT r.id FROM recordings r
		WHERE r.workspace_id = ?1 AND r.kind = 'session' AND r.parent_id IS NULL AND r.source_rev = 0 AND r.state != 'uploading'
		  AND (r.event_id = ?3 OR (r.event_id IS NULL AND r.day = ?4 AND (coalesce(r.part, '') = ?5 OR (?3 > 0 AND coalesce(r.part, '') = ''))))
		  AND `+visibleSQL("?2")+`
		ORDER BY r.visibility = 'band' DESC, r.duration DESC, r.id LIMIT 1`, ws, m.ID, r.Event, r.Day, r.Part).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	r.ThumbRec = id
	return err
}

type judgeCount struct{ total, rated int }

// nightJudgeCounts: per night key, the takes in this member's judge queue and
// how many of them they rated (the same queue as Beoordelen, judge.go).
func (s *Store) nightJudgeCounts(ctx context.Context, m Member) (map[string]judgeCount, error) {
	by := map[string]judgeCount{}
	j, err := s.Judge(ctx, m)
	if errors.Is(err, ErrForbidden) {
		return by, nil
	}
	if err != nil {
		return nil, err
	}
	for _, t := range j.Takes {
		c := by[t.Night]
		c.total++
		for _, v := range t.Votes {
			if v.Member == m.ID && v.Rating > 0 {
				c.rated++
				break
			}
		}
		by[t.Night] = c
	}
	return by, nil
}

// nightJudge fills each past night's judge counts and opens "takes" first
// when this member has takes of that night left to rate.
func nightJudge(by map[string]judgeCount, rows []NightIndexRow) {
	for i := range rows {
		c := by[rows[i].Key]
		rows[i].Judge, rows[i].Rated = c.total, c.rated
		if c.rated < c.total {
			rows[i].Open = append([]string{"takes"}, rows[i].Open...)
		}
	}
}

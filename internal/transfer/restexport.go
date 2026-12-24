package transfer

import (
	"database/sql"
	"encoding/json"
	"sort"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The rest of the band (V13): read in the same snapshot as the songs and
// assets. A reference to something that stays behind is dropped and counted
// as unlinked; nothing personal of someone who left and nothing secret is
// read into the manifest.

// agenda numbers the band's series and events before the assets, which name
// the night they belong to.
func (e *exporter) agenda() error {
	m, ws := &e.m, e.ws
	e.events = map[int64]int64{}
	ser := map[int64]int64{}
	err := e.query(`SELECT id, anchor_day, cadence, occurrences FROM event_series WHERE workspace_id = ?1
		AND EXISTS (SELECT 1 FROM events WHERE series_id = event_series.id AND workspace_id = ?1) ORDER BY id`, func(r *sql.Rows) error {
		var id int64
		var x series
		if err := r.Scan(&id, &x.Anchor, &x.Cadence, &x.Count); err != nil {
			return err
		}
		x.ID = e.id()
		ser[id] = x.ID
		m.Series = append(m.Series, x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	var rows []int64
	err = e.query(`SELECT id, day, part, kind, state, coalesce(start, ''), place, venue, city, host_name, note, details, setlist_id, series_id, created_by, created_at
		FROM events WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var id int64
		var details string
		var set, sr, by sql.NullInt64
		var x event
		if err := r.Scan(&id, &x.Day, &x.Part, &x.Kind, &x.State, &x.Start, &x.Place, &x.Venue, &x.City, &x.Host, &x.Note, &details, &set, &sr, &by, &x.At); err != nil {
			return err
		}
		if json.Unmarshal([]byte(details), &x.Details) != nil {
			m.Blocked.Unsupported++
		}
		x.ID = e.id()
		e.events[id] = x.ID
		x.Setlist, x.Series, x.By = e.sets[set.Int64], ser[sr.Int64], e.people[by.Int64]
		rows = append(rows, id)
		m.Events = append(m.Events, x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	for i, id := range rows {
		err := e.query(`SELECT role, member_id, lead, own_part FROM event_lineup WHERE event_id = ? ORDER BY pos, id`, func(r *sql.Rows) error {
			var s lineupSlot
			var who sql.NullInt64
			if err := r.Scan(&s.Role, &who, &s.Lead, &s.Own); err != nil {
				return err
			}
			if s.Person = e.people[who.Int64]; who.Valid && s.Person == 0 {
				m.Omitted.Unlinked++ // someone who left: the slot stays, open
			}
			m.Events[i].Lineup = append(m.Events[i].Lineup, s)
			return nil
		}, id)
		if err != nil {
			return err
		}
	}
	return nil
}

// history is a recording's saved edits that the band saw, oldest first.
func (e *exporter) history(rec int64) ([]recEdit, error) {
	var out []recEdit
	err := e.query(`SELECT rev, author_id, created_at, edit_json FROM recording_revisions WHERE recording_id = ? AND band = 1 ORDER BY rev`, func(r *sql.Rows) error {
		var x recEdit
		var by sql.NullInt64
		var doc string
		if err := r.Scan(&x.Rev, &by, &x.At, &doc); err != nil {
			return err
		}
		if json.Unmarshal([]byte(doc), &x) != nil {
			e.m.Blocked.Unsupported++
			return nil
		}
		x.Author = e.people[by.Int64]
		if x.Chapters == nil {
			x.Chapters = []chapter{}
		}
		if x.Skips == nil {
			x.Skips = []span{}
		}
		if x.Cuts == nil {
			x.Cuts = []span{}
		}
		for i := range x.Chapters {
			c := &x.Chapters[i]
			c.Item = nil // set positions of an older edit are not kept
			if c.Song != 0 {
				if c.Song = e.songs[c.Song]; c.Song == 0 {
					e.m.Omitted.Unlinked++
				}
			}
			if c.Version != 0 {
				if c.Version = e.songs[c.Version]; c.Version == 0 || c.Song == 0 {
					c.Version = 0
				}
			}
		}
		out = append(out, x)
		return nil
	}, rec)
	return out, err
}

// rest reads everything after the assets: it refers to songs, recordings,
// photos, events and people by their bundle ids.
func (e *exporter) rest() error {
	for _, step := range []func() error{e.tags, e.reserve, e.availability, e.agreements, e.refs, e.roles, e.played, e.gear, e.comments, e.ratings, e.nights, e.shares, e.settings} {
		if err := step(); err != nil {
			return err
		}
	}
	return nil
}

func (e *exporter) tags() error {
	byID := map[int64]*song{}
	for i := range e.m.Songs {
		byID[e.m.Songs[i].ID] = &e.m.Songs[i]
	}
	return e.query(`SELECT t.song_id, t.tag, t.created_at FROM song_tags t JOIN songs s ON s.id = t.song_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL ORDER BY t.song_id, t.fold`, func(r *sql.Rows) error {
		var id int64
		var x tag
		if err := r.Scan(&id, &x.Name, &x.At); err != nil {
			return err
		}
		if s := byID[e.songs[id]]; s != nil {
			s.Tags = append(s.Tags, x)
		}
		return nil
	}, e.ws)
}

// reserve: the band's Achter de hand list (W74), on each root it marks.
func (e *exporter) reserve() error {
	byID := map[int64]*song{}
	for i := range e.m.Songs {
		byID[e.m.Songs[i].ID] = &e.m.Songs[i]
	}
	return e.query(`SELECT r.song_id, coalesce(r.member_id, 0), r.created_at FROM band_reserve r JOIN songs s ON s.id = r.song_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL ORDER BY r.song_id`, func(r *sql.Rows) error {
		var id, by int64
		var x reserveMark
		if err := r.Scan(&id, &by, &x.At); err != nil {
			return err
		}
		x.By = e.people[by]
		if s := byID[e.songs[id]]; s != nil {
			s.Reserve = &x
		}
		return nil
	}, e.ws)
}

func (e *exporter) availability() error {
	m := &e.m
	return e.query(`SELECT member_id, day, part, answer, weekly, updated_at, confirmed_at, answered_by FROM availability
		WHERE workspace_id = ? ORDER BY member_id, day, part`, func(r *sql.Rows) error {
		var who int64
		var by sql.NullInt64
		var x answer
		if err := r.Scan(&who, &x.Day, &x.Part, &x.Answer, &x.Weekly, &x.At, &x.Seen, &by); err != nil {
			return err
		}
		if x.Person = e.people[who]; x.Person == 0 {
			m.Omitted.Unlinked++ // an answer of someone who left
			return nil
		}
		x.By = e.people[by.Int64]
		m.Available = append(m.Available, x)
		return nil
	}, e.ws)
}

func (e *exporter) agreements() error {
	m := &e.m
	ids := map[int64]int{}
	err := e.query(`SELECT id, version, body, created_by, created_at, accepted_at FROM band_agreements WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var id int64
		var by, acc sql.NullInt64
		var x agreement
		if err := r.Scan(&id, &x.Version, &x.Body, &by, &x.At, &acc); err != nil {
			return err
		}
		x.ID, x.By, x.Accepted = e.id(), e.people[by.Int64], acc.Int64
		ids[id] = len(m.Agreements)
		m.Agreements = append(m.Agreements, x)
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	return e.query(`SELECT v.agreement_id, v.member_id, v.choice, v.at FROM agreement_votes v JOIN band_agreements a ON a.id = v.agreement_id
		WHERE a.workspace_id = ? ORDER BY v.agreement_id, v.member_id`, func(r *sql.Rows) error {
		var ag, who int64
		var x vote
		if err := r.Scan(&ag, &who, &x.Choice, &x.At); err != nil {
			return err
		}
		if x.Person = e.people[who]; x.Person == 0 {
			m.Omitted.Unlinked++
			return nil
		}
		m.Agreements[ids[ag]].Votes = append(m.Agreements[ids[ag]].Votes, x)
		return nil
	}, e.ws)
}

func (e *exporter) refs() error {
	m := &e.m
	return e.query(`SELECT song_id, recording_id, version_id, chapter, set_by, set_at FROM song_refs WHERE workspace_id = ? ORDER BY song_id`, func(r *sql.Rows) error {
		var sg, rec int64
		var ver, by sql.NullInt64
		var x songRef
		if err := r.Scan(&sg, &rec, &ver, &x.Chapter, &by, &x.At); err != nil {
			return err
		}
		x.Song, x.Recording, x.By = e.songs[sg], e.recs[rec], e.people[by.Int64]
		if x.Song == 0 || x.Recording == 0 {
			m.Omitted.Unlinked++ // the song is in the trash or the recording stayed behind
			return nil
		}
		x.Version = e.songs[ver.Int64]
		if x.Chapter != "" && !e.recChapters[x.Recording][x.Chapter] {
			x.Chapter = "" // the chapter is gone: the whole recording
		}
		m.Refs = append(m.Refs, x)
		return nil
	}, e.ws)
}

// appPart is a part in the app's own JSON (store.SongPart).
type appPart struct {
	OwnPart    *bool  `json:"own_part,omitempty"`
	Key        string `json:"key"`
	Label      string `json:"label"`
	Instrument string `json:"instrument"`
	Cue        string `json:"cue,omitempty"`
	State      string `json:"state"`
	Players    []struct {
		ID    int64 `json:"id"`
		Offer bool  `json:"offer,omitempty"`
	} `json:"players"`
	Source string `json:"source,omitempty"`
	Review bool   `json:"review,omitempty"`
}

func (e *exporter) roles() error {
	m := &e.m
	return e.query(`SELECT song_id, version_id, setlist_id, event_id, author_id, part_key, body, retired, created_at
		FROM song_role_revisions WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var sg int64
		var ver, set, ev, by sql.NullInt64
		var body string
		var x songRoles
		if err := r.Scan(&sg, &ver, &set, &ev, &by, &x.Part, &body, &x.Retired, &x.At); err != nil {
			return err
		}
		x.Song, x.Version, x.Setlist, x.Event, x.Author = e.songs[sg], e.songs[ver.Int64], e.sets[set.Int64], e.events[ev.Int64], e.people[by.Int64]
		if x.Song == 0 || ver.Valid && x.Version == 0 || set.Valid && x.Setlist == 0 || ev.Valid && x.Event == 0 {
			m.Omitted.Unlinked++
			return nil
		}
		var parts []appPart
		if json.Unmarshal([]byte(body), &parts) != nil {
			m.Blocked.Unsupported++
			return nil
		}
		x.Parts = []rolePart{}
		for _, p := range parts {
			v := rolePart{OwnPart: p.OwnPart, Name: p.Key, Label: p.Label, Instrument: p.Instrument, Cue: p.Cue, State: p.State,
				Source: p.Source, Review: p.Review, Players: []rolePlayer{}}
			for _, pl := range p.Players {
				who := e.people[pl.ID]
				if who == 0 {
					m.Omitted.Unlinked++ // someone who left: the app shows the part for review
					continue
				}
				v.Players = append(v.Players, rolePlayer{Person: who, Offer: pl.Offer})
			}
			x.Parts = append(x.Parts, v)
		}
		m.Roles = append(m.Roles, x)
		return nil
	}, e.ws)
}

func (e *exporter) played() error {
	m := &e.m
	ids := map[int64]int{}
	err := e.query(`SELECT id, day, kind, place, note, setlist_id, setlist_name, event_id, created_by, created_at, auto FROM played
		WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var id int64
		var set, ev, by sql.NullInt64
		var x playedDay
		if err := r.Scan(&id, &x.Day, &x.Kind, &x.Place, &x.Note, &set, &x.SetName, &ev, &by, &x.At, &x.Auto); err != nil {
			return err
		}
		x.ID, x.Setlist, x.Event, x.By, x.Songs = e.id(), e.sets[set.Int64], e.events[ev.Int64], e.people[by.Int64], []playedSong{}
		ids[id] = len(m.Played)
		m.Played = append(m.Played, x)
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	return e.query(`SELECT p.played_id, p.song_id, p.revision_id, p.title, p.artist, p.key, p.transpose, p.capo, p.version_id, p.play_note, p.energy, p.segue
		FROM played_songs p JOIN played d ON d.id = p.played_id WHERE d.workspace_id = ? ORDER BY p.played_id, p.pos`, func(r *sql.Rows) error {
		var day, sg int64
		var rev, capo, ver sql.NullInt64
		var x playedSong
		if err := r.Scan(&day, &sg, &rev, &x.Title, &x.Artist, &x.Tonic, &x.Transpose, &capo, &ver, &x.Note, &x.Energy, &x.Segue); err != nil {
			return err
		}
		if x.Song = e.songs[sg]; x.Song == 0 && sg != 0 {
			m.Omitted.Unlinked++ // the frozen line stays, the song does not
		}
		if x.Song != 0 {
			x.Version, x.Revision = e.songs[ver.Int64], e.revs[rev.Int64]
		}
		if capo.Valid {
			c := int(capo.Int64)
			x.Capo = &c
		}
		i := ids[day]
		m.Played[i].Songs = append(m.Played[i].Songs, x)
		return nil
	}, e.ws)
}

func (e *exporter) gear() error {
	m := &e.m
	ids := map[int64]int{}
	err := e.query(`SELECT id, name, band_owned, keeper, archived FROM gear_items WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var id int64
		var keeper sql.NullInt64
		var x gearItem
		if err := r.Scan(&id, &x.Name, &x.Band, &keeper, &x.Archived); err != nil {
			return err
		}
		x.Keeper = e.people[keeper.Int64]
		if !x.Band && x.Keeper == 0 {
			m.Omitted.Personal++ // the own gear of someone who left
			return nil
		}
		x.ID = e.id()
		ids[id] = len(m.Gear)
		m.Gear = append(m.Gear, x)
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	return e.query(`SELECT l.item_id, l.borrower, l.first_day, l.last_day, l.state, l.changed_at FROM gear_loans l JOIN gear_items g ON g.id = l.item_id
		WHERE g.workspace_id = ? ORDER BY l.item_id, l.id`, func(r *sql.Rows) error {
		var item int64
		var who sql.NullInt64
		var x loan
		if err := r.Scan(&item, &who, &x.First, &x.Last, &x.State, &x.At); err != nil {
			return err
		}
		i, ok := ids[item]
		if !ok {
			return nil
		}
		x.Borrower = e.people[who.Int64]
		m.Gear[i].Loans = append(m.Gear[i].Loans, x)
		return nil
	}, e.ws)
}

// comments: the discussion under each recording that travels. Messages are
// numbered thread by thread, as import-band writes them.
func (e *exporter) comments() error {
	m := &e.m
	m.Omitted.Personal += e.count(`SELECT count(*) FROM conversations WHERE workspace_id = ? AND recording_id IS NOT NULL AND scope = 'private'`, e.ws)
	idx := map[int64]int{}
	err := e.query(`SELECT id, recording_id, scope, title, song_id, version_id, section, created_by, created_at, last_at, archived_at FROM conversations
		WHERE workspace_id = ? AND recording_id IS NOT NULL AND kind = 'topic' AND scope IN ('band', 'internal') ORDER BY id`, func(r *sql.Rows) error {
		var id, rec int64
		var sg, ver, by, arch sql.NullInt64
		var x thread
		if err := r.Scan(&id, &rec, &x.Scope, &x.Title, &sg, &ver, &x.Section, &by, &x.At, &x.Last, &arch); err != nil {
			return err
		}
		if x.Recording = e.recs[rec]; x.Recording == 0 {
			m.Omitted.Unlinked++ // under a recording that stays behind
			return nil
		}
		x.ID, x.Song, x.By, x.Archived, x.Messages = e.id(), e.songs[sg.Int64], e.people[by.Int64], arch.Int64, []message{}
		if x.Song != 0 {
			x.Version = e.songs[ver.Int64]
		} else {
			x.Section = ""
		}
		idx[id] = len(m.Comments)
		m.Comments = append(m.Comments, x)
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	type row struct {
		id     int64
		parent sql.NullInt64
		msg    message
	}
	per := make([][]row, len(m.Comments))
	err = e.query(`SELECT x.id, x.conversation_id, x.parent_id, x.author_id, x.body, x.at, x.at_end, x.section, x.created_at, x.edited_at, x.as_band
		FROM messages x JOIN conversations c ON c.id = x.conversation_id
		WHERE c.workspace_id = ? AND c.recording_id IS NOT NULL AND x.deleted = 0 AND x.mod_hidden = 0 AND NOT (x.author_id IS NULL AND x.author_account IS NOT NULL) AND x.card_json = ''
		ORDER BY x.id`, func(r *sql.Rows) error {
		var rw row
		var conv int64
		var by, edited sql.NullInt64
		var at, end sql.NullFloat64
		if err := r.Scan(&rw.id, &conv, &rw.parent, &by, &rw.msg.Body, &at, &end, &rw.msg.Section, &rw.msg.At, &edited, &rw.msg.AsBand); err != nil {
			return err
		}
		i, ok := idx[conv]
		if !ok {
			return nil
		}
		rw.msg.Author, rw.msg.Edited = e.people[by.Int64], edited.Int64
		if at.Valid {
			rw.msg.Pos = &at.Float64
		}
		if end.Valid {
			rw.msg.End = &end.Float64
		}
		per[i] = append(per[i], rw)
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	for i, rows := range per {
		ids := map[int64]int64{}
		for _, rw := range rows {
			x := rw.msg
			x.ID = e.id()
			ids[rw.id] = x.ID
			x.Parent = ids[rw.parent.Int64] // a reply to a removed message becomes a message of its own
			m.Comments[i].Messages = append(m.Comments[i].Messages, x)
		}
	}
	return nil
}

func (e *exporter) ratings() error {
	m := &e.m
	type take struct {
		rec     int64
		chapter string
	}
	takes := map[string]take{}
	for rec, origin := range e.recOrigin {
		for ch := range e.recChapters[rec] {
			takes[store.JudgeKey(origin, ch)] = take{rec, ch}
		}
	}
	err := e.query(`SELECT take_key, member_id, rev, rating, note, propose, created_at FROM take_ratings WHERE workspace_id = ?`, func(r *sql.Rows) error {
		var k string
		var who int64
		var x rating
		if err := r.Scan(&k, &who, &x.Rev, &x.Rating, &x.Note, &x.Propose, &x.At); err != nil {
			return err
		}
		t, ok := takes[k]
		x.Person = e.people[who]
		if !ok || x.Person == 0 {
			m.Omitted.Unlinked++ // a take of a private round, or someone who left
			return nil
		}
		x.Recording, x.Chapter = t.rec, t.chapter
		m.Ratings = append(m.Ratings, x)
		return nil
	}, e.ws)
	sort.Slice(m.Ratings, func(i, j int) bool {
		a, b := m.Ratings[i], m.Ratings[j]
		if a.Recording != b.Recording {
			return a.Recording < b.Recording
		}
		if a.Chapter != b.Chapter {
			return a.Chapter < b.Chapter
		}
		if a.Person != b.Person {
			return a.Person < b.Person
		}
		return a.Rev < b.Rev
	})
	return err
}

// parseNight splits a night key n{day}_{part}_{event}.
func parseNight(k string) (day, part string, event int64, ok bool) {
	rest, found := strings.CutPrefix(k, "n")
	if !found {
		return "", "", 0, false
	}
	f := strings.Split(rest, "_")
	if len(f) != 3 {
		return "", "", 0, false
	}
	n, err := strconv.ParseInt(f[2], 10, 64)
	return f[0], f[1], n, err == nil && validDay(f[0])
}

func (e *exporter) nights() error {
	m := &e.m
	type at struct {
		day, part string
		event     int64
	}
	got := map[at]*night{}
	get := func(day, part string, ev int64) *night {
		k := at{day, part, ev}
		if got[k] == nil {
			got[k] = &night{Day: day, Part: part, Event: ev}
		}
		return got[k]
	}
	event := func(ev int64) (int64, bool) {
		if ev == 0 {
			return 0, true
		}
		x, ok := e.events[ev]
		return x, ok
	}
	err := e.query(`SELECT day, part, event_id, aanhang, aanhang_by, coalesce(aanhang_at, 0), cover_id, cover_by, coalesce(cover_at, 0) FROM media_nights WHERE workspace_id = ?`, func(r *sql.Rows) error {
		var day, part string
		var ev int64
		var aanhang bool
		var aBy, cover, cBy sql.NullInt64
		var aAt, cAt int64
		if err := r.Scan(&day, &part, &ev, &aanhang, &aBy, &aAt, &cover, &cBy, &cAt); err != nil {
			return err
		}
		x, ok := event(ev)
		if !ok {
			m.Omitted.Unlinked++
			return nil
		}
		c := e.media[cover.Int64]
		if cover.Valid && c == 0 {
			m.Omitted.Unlinked++ // the cover photo stays behind
		}
		if !aanhang && c == 0 {
			return nil
		}
		n := get(day, part, x)
		if aanhang {
			n.Aanhang, n.AanhangBy, n.AanhangAt = true, e.people[aBy.Int64], aAt
		}
		if c != 0 {
			n.Cover, n.CoverBy, n.CoverAt = c, e.people[cBy.Int64], cAt
		}
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	err = e.query(`SELECT night, archived_by, archived_at FROM archived_nights WHERE workspace_id = ?`, func(r *sql.Rows) error {
		var k string
		var by sql.NullInt64
		var when int64
		if err := r.Scan(&k, &by, &when); err != nil {
			return err
		}
		day, part, ev, ok := parseNight(k)
		x, known := event(ev)
		if !ok || !known {
			m.Omitted.Unlinked++
			return nil
		}
		n := get(day, part, x)
		n.Archived, n.ArchivedBy, n.ArchivedAt = true, e.people[by.Int64], when
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	// Every losse opname with content that travels (band recordings, shared
	// photos and videos, the played log; never a private round), and the
	// afspraak it was added to (rows an older writer left without a night:
	// at their own address).
	err = e.query(`SELECT n.day, n.part, coalesce(h.event_id, 0) FROM nights n LEFT JOIN nights h ON h.id = n.merged_into
		WHERE n.workspace_id = ?1 AND n.event_id IS NULL AND (
		  EXISTS (SELECT 1 FROM recordings r WHERE r.night_id = n.id AND r.parent_id IS NULL AND r.state != 'uploading' AND r.visibility = 'band')
		  OR EXISTS (SELECT 1 FROM media i WHERE i.night_id = n.id AND i.shared_at IS NOT NULL AND i.state = 'ready')
		  OR EXISTS (SELECT 1 FROM played p WHERE p.night_id = n.id))
		UNION SELECT day, coalesce(part, ''), 0 FROM recordings WHERE workspace_id = ?1 AND night_id IS NULL AND kind = 'session'
		  AND event_id IS NULL AND parent_id IS NULL AND state != 'uploading' AND visibility = 'band'
		UNION SELECT day, part, 0 FROM media WHERE workspace_id = ?1 AND night_id IS NULL AND day != '' AND event_id = 0 AND shared_at IS NOT NULL AND state = 'ready'
		UNION SELECT day, '', 0 FROM played WHERE workspace_id = ?1 AND night_id IS NULL AND event_id IS NULL
		ORDER BY 1, 2, 3 DESC`, func(r *sql.Rows) error {
		var day, part string
		var home int64
		if err := r.Scan(&day, &part, &home); err != nil {
			return err
		}
		n := get(day, part, 0)
		n.Loose = true
		if x, ok := e.events[home]; ok && home != 0 && n.Merged == 0 {
			n.Merged = x
		}
		return nil
	}, e.ws)
	if err != nil {
		return err
	}
	for _, n := range got {
		m.Nights = append(m.Nights, *n)
	}
	sort.Slice(m.Nights, func(i, j int) bool {
		a, b := m.Nights[i], m.Nights[j]
		if a.Day != b.Day {
			return a.Day < b.Day
		}
		if a.Part != b.Part {
			return a.Part < b.Part
		}
		return a.Event < b.Event
	})
	return nil
}

// shares: every way the band shared something that still works, as an
// intent. No hash, reference, report id or watch key is read.
func (e *exporter) shares() error {
	m, ws := &e.m, e.ws
	add := func(x share, needed ...int64) {
		for _, n := range needed {
			if n == 0 {
				m.Omitted.Unlinked++ // its object stays behind
				return
			}
		}
		m.Shares = append(m.Shares, x)
	}
	err := e.query(`SELECT kind, target_id, coalesce(version_id, 0), rights, created_by, created_at, coalesce(expires_at, 0) FROM share_links
		WHERE workspace_id = ? AND (expires_at IS NULL OR expires_at > unixepoch())`, func(r *sql.Rows) error {
		var kind string
		var target, ver int64
		var by sql.NullInt64
		x := share{}
		if err := r.Scan(&kind, &target, &ver, &x.Audience, &by, &x.At, &x.Until); err != nil {
			return err
		}
		x.By = e.people[by.Int64]
		switch kind {
		case "song":
			x.Kind, x.Song = "song", e.songs[target]
			if ver != 0 {
				if x.Version = e.songs[ver]; x.Version == 0 {
					x.Song = 0
				}
			}
			add(x, x.Song)
		case "voicing_sheet":
			x.Kind, x.Grips = "grips", e.grips[target]
			add(x, x.Grips)
		case "setlist":
			x.Kind, x.Setlist = "setlist", e.sets[target]
			add(x, x.Setlist)
		}
		return nil
	}, ws)
	if err != nil {
		return err
	}
	err = e.query(`SELECT setlist_id, times, place, scat, expires_at, created_by, created_at FROM lesson_brief_links
		WHERE workspace_id = ? AND expires_at > unixepoch()`, func(r *sql.Rows) error {
		var set int64
		var by sql.NullInt64
		x := share{Kind: "lesbrief"}
		if err := r.Scan(&set, &x.Detail.Times, &x.Detail.Place, &x.Detail.Scat, &x.Until, &by, &x.At); err != nil {
			return err
		}
		x.Setlist, x.By = e.sets[set], e.people[by.Int64]
		add(x, x.Setlist)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	err = e.query(`SELECT event_id, show_contact, show_plot, show_setlist, show_catering, show_needs, member_id, role, created_by, created_at FROM event_brief_links
		WHERE workspace_id = ?`, func(r *sql.Rows) error {
		var ev int64
		var shows [5]bool
		var who, by sql.NullInt64
		x := share{Kind: "gigbrief"}
		if err := r.Scan(&ev, &shows[0], &shows[1], &shows[2], &shows[3], &shows[4], &who, &x.Detail.Role, &by, &x.At); err != nil {
			return err
		}
		for i, name := range []string{"contact", "plot", "setlist", "catering", "needs"} {
			if shows[i] {
				x.Detail.Show = append(x.Detail.Show, name)
			}
		}
		x.Event, x.By, x.Detail.Person = e.events[ev], e.people[by.Int64], e.people[who.Int64]
		if who.Valid && x.Detail.Person == 0 {
			m.Omitted.Unlinked++
			return nil
		}
		if !who.Valid {
			x.Detail.Role = "" // a brief for an outsider keeps no name, role or fee
		}
		add(x, x.Event)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	err = e.query(`SELECT created_by, created_at FROM stage_plot_links WHERE workspace_id = ?`, func(r *sql.Rows) error {
		var by sql.NullInt64
		x := share{Kind: "podiumplan"}
		if err := r.Scan(&by, &x.At); err != nil {
			return err
		}
		x.By = e.people[by.Int64]
		add(x)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	err = e.query(`SELECT k.event_id, k.label, k.term, k.until_at, k.created_at FROM kijklinks k JOIN events v ON v.id = k.event_id
		WHERE v.workspace_id = ? AND k.revoked_at IS NULL AND k.until_at > unixepoch()`, func(r *sql.Rows) error {
		var ev int64
		x := share{Kind: "kijklink"}
		if err := r.Scan(&ev, &x.Detail.Label, &x.Detail.Term, &x.Until, &x.At); err != nil {
			return err
		}
		x.Event = e.events[ev]
		add(x, x.Event)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	// A band that was itself imported keeps what nobody shared again yet.
	err = e.query(`SELECT kind, coalesce(song_id, 0), coalesce(version_id, 0), coalesce(setlist_id, 0), coalesce(sheet_id, 0), coalesce(event_id, 0),
		audience, coalesce(until_at, 0), made_by, made_at, detail FROM share_intents
		WHERE workspace_id = ? AND (until_at IS NULL OR until_at > unixepoch())`, func(r *sql.Rows) error {
		var sg, ver, set, grips, ev int64
		var by sql.NullInt64
		var detail string
		var x share
		if err := r.Scan(&x.Kind, &sg, &ver, &set, &grips, &ev, &x.Audience, &x.Until, &by, &x.At, &detail); err != nil {
			return err
		}
		if json.Unmarshal([]byte(detail), &x.Detail) != nil {
			m.Blocked.Unsupported++
			return nil
		}
		x.Song, x.Version, x.Setlist, x.Grips, x.Event, x.By = e.songs[sg], e.songs[ver], e.sets[set], e.grips[grips], e.events[ev], e.people[by.Int64]
		x.Detail.Person = e.people[x.Detail.Person]
		need := []int64{}
		for _, p := range [][2]int64{{sg, x.Song}, {ver, x.Version}, {set, x.Setlist}, {grips, x.Grips}, {ev, x.Event}} {
			if p[0] != 0 {
				need = append(need, p[1])
			}
		}
		add(x, need...)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	key := func(x share) string { b, _ := json.Marshal(x); return string(b) }
	sort.Slice(m.Shares, func(i, j int) bool { return key(m.Shares[i]) < key(m.Shares[j]) })
	return nil
}

func (e *exporter) settings() error {
	m, ws := &e.m, e.ws
	if err := e.tx.QueryRowContext(e.ctx, `SELECT bio FROM workspaces WHERE id = ?`, ws).Scan(&m.Settings.Bio); err != nil {
		return err
	}
	err := e.query(`SELECT role FROM required_roles WHERE workspace_id = ? ORDER BY role`, func(r *sql.Rows) error {
		var role string
		if err := r.Scan(&role); err != nil {
			return err
		}
		m.Settings.Required = append(m.Settings.Required, role)
		return nil
	}, ws)
	if err != nil {
		return err
	}
	var p bandPage
	var genres, web string
	var on bool
	err = e.tx.QueryRowContext(e.ctx, `SELECT region, genres_json, links_json, public_on, show_bio, show_links, show_logo, show_gigs, show_takes, indexable, show_ask, show_follow, show_photos
		FROM band_pages WHERE workspace_id = ?`, ws).Scan(&p.Region, &genres, &web, &on, &p.Bio, &p.ShowWeb, &p.Logo, &p.Gigs, &p.Takes, &p.Indexable, &p.Ask, &p.Follow, &p.Photos)
	switch {
	case err == sql.ErrNoRows:
	case err != nil:
		return err
	default:
		if json.Unmarshal([]byte(genres), &p.Genres) != nil || json.Unmarshal([]byte(web), &p.Web) != nil {
			m.Blocked.Unsupported++
		}
		if p.Genres == nil {
			p.Genres = []string{}
		}
		m.Settings.Page = &p
		if on {
			m.Omitted.PublicSurfaces++ // travels switched off
		}
	}
	m.Omitted.PublicSurfaces += e.count(`SELECT (SELECT count(*) FROM public_nights WHERE workspace_id = ?1) + (SELECT count(*) FROM band_page_takes WHERE workspace_id = ?1)
		+ (SELECT count(*) FROM media WHERE workspace_id = ?1 AND public_key IS NOT NULL)`, ws)
	return nil
}

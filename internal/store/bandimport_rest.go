package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// The rest of a band restored from a band bundle (V13, format v5): the
// agenda, availability, agreements, tags, song refs and roles, the played
// log, gear, recording history, comments and ratings, night settings, what
// was shared (an intent, never a token) and the band page switched off.
// Keys are bundle-local, like the rest of BandImport.

// JudgeKey is the identity of a take for ratings: a chapter of a recording's
// judge origin (judgeKey), for export-band to name a rating by its chapter.
func JudgeKey(origin, chapter string) string { return judgeKey(origin, chapter) }

// ImportRest is everything of V13. JSON strings are the app's own documents.
type ImportRest struct {
	Series     []ImportSeries
	Events     []ImportEvent
	Available  []ImportAnswer
	Agreements []ImportAgreement
	Tags       []ImportTag
	Reserve    []ImportReserve
	Refs       []ImportRef
	Roles      []ImportRoles
	Played     []ImportPlayed
	Gear       []ImportGear
	History    []ImportRecEdit
	Comments   []ImportThread
	Ratings    []ImportRating
	Nights     []ImportNight
	Shares     []ImportShare
	Bio        string
	Required   []string
	Page       *ImportPage
}

type ImportSeries struct {
	Key             int64
	Anchor, Cadence string
	Count           int
}

type ImportEvent struct {
	Key, Setlist, Series, By, At                                  int64
	Day, Part, Kind, State, Start, Place, Venue, City, Host, Note string
	Details                                                       string // JSON object
	Lineup                                                        []ImportLineup
}

type ImportLineup struct {
	Role      string
	Person    int64
	Lead, Own bool
}

type ImportAnswer struct {
	Person, By, At, Seen int64
	Day, Part, Answer    string
	Weekly               bool
}

type ImportAgreement struct {
	Version, By, At, Accepted int64
	Body                      string
	Votes                     []ImportVote
}

type ImportVote struct {
	Person, At int64
	Choice     string
}

// ImportReserve: a root on the band's Achter de hand list (W74).
type ImportReserve struct{ Song, At, By int64 }

type ImportTag struct {
	Song, At int64
	Name     string
}

type ImportRef struct {
	Song, Recording, Version, By, At int64
	Chapter                          string
}

// ImportRoles is one Bezetting revision; Body has person keys as player ids
// until written.
type ImportRoles struct {
	Song, Version, Setlist, Event, Author, At int64
	Part                                      string
	Retired                                   bool
	Parts                                     []SongPart
}

type ImportPlayed struct {
	Setlist, Event, By, At          int64
	Day, Kind, Place, Note, SetName string
	Auto                            bool
	Songs                           []ImportPlayedSong
}

type ImportPlayedSong struct {
	Song, Version, Revision                 int64
	Title, Artist, Key, Note, Energy, Segue string
	Transpose                               int
	Capo                                    *int
}

type ImportGear struct {
	Name           string
	Band, Archived bool
	Keeper         int64
	Loans          []ImportLoan
}

type ImportLoan struct {
	Borrower, At       int64
	First, Last, State string
}

// ImportRecEdit is one saved edit of a recording the band saw. Edit is the
// app's edit document with bundle song keys in its chapters until written.
type ImportRecEdit struct {
	Recording, Rev, Author, At int64
	Chapters                   []ImportChapter
	Skips, Cuts                json.RawMessage
	Gain, Duration             float64
	Norm                       bool
}

type ImportThread struct {
	Recording, Song, Version, By, At, Last, Archived int64
	Scope, Title, Section                            string
	Messages                                         []ImportMessage
}

type ImportMessage struct {
	Key, Parent, Author, At, Edited int64
	Body, Section                   string
	Pos, End                        *float64
	AsBand                          bool
}

type ImportRating struct {
	Recording, Person, Rev, At int64
	Chapter, Note              string
	Rating                     int
	Propose                    bool
}

// ImportNight is a night's settings, and for a losse opname (Loose) the
// afspraak it was added to (Merged, an event key).
type ImportNight struct {
	Day, Part                                                                    string
	Event, AanhangBy, AanhangAt, Cover, CoverBy, CoverAt, ArchivedBy, ArchivedAt int64
	Aanhang, Archived, Loose                                                     bool
	Merged                                                                       int64
}

// ImportShare is an intent: Detail is its settings as JSON, with a person key.
type ImportShare struct {
	Kind, Audience, Detail                       string
	Song, Version, Setlist, Grips, Event, By, At int64
	Until                                        int64
	Person                                       int64 // a person key inside Detail, replaced by the seat id
}

type ImportPage struct {
	Region, Genres, Web                                             string // JSON
	Bio, ShowWeb, Logo, Gigs, Takes, Indexable, Ask, Follow, Photos bool
}

// importRest writes ImportRest after the assets. rec and media map asset
// keys to row ids, grips grip keys, rev revision keys.
func importRest(ctx context.Context, tx *sql.Tx, ws int64, g ImportRest, seat, song, rev, grips, set, event, rec, media map[int64]int64) error {
	ref := func(m map[int64]int64, k int64) any {
		if v, ok := m[k]; ok && k != 0 {
			return v
		}
		return nil
	}
	exec := func(q string, args ...any) (int64, error) {
		res, err := tx.ExecContext(ctx, q, args...)
		if err != nil {
			return 0, err
		}
		return res.LastInsertId()
	}
	if _, err := exec(`UPDATE workspaces SET bio = ? WHERE id = ?`, g.Bio, ws); err != nil {
		return err
	}
	for _, r := range g.Required {
		if _, err := exec(`INSERT INTO required_roles(workspace_id, role) VALUES (?,?)`, ws, r); err != nil {
			return err
		}
	}
	if p := g.Page; p != nil {
		// Switched off: no public slug, nobody switched it on here.
		if _, err := exec(`INSERT INTO band_pages(workspace_id, region, genres_json, links_json, public_on, public_slug, show_bio, show_links, show_logo, show_gigs, show_takes,
			indexable, show_ask, show_follow, show_photos, updated_at) VALUES (?,?,?,?,0,NULL,?,?,?,?,?,?,?,?,?,?)`,
			ws, p.Region, p.Genres, p.Web, p.Bio, p.ShowWeb, p.Logo, p.Gigs, p.Takes, p.Indexable, p.Ask, p.Follow, p.Photos, nowMS()); err != nil {
			return err
		}
	}
	for _, x := range g.Tags {
		if _, err := exec(`INSERT INTO song_tags(song_id, fold, tag, created_at) VALUES (?,?,?,?)`, song[x.Song], foldTag(x.Name), x.Name, x.At); err != nil {
			return err
		}
	}
	for _, x := range g.Reserve {
		if _, err := exec(`INSERT INTO band_reserve(song_id, member_id, created_at) VALUES (?,?,?)`, song[x.Song], ref(seat, x.By), x.At); err != nil {
			return err
		}
	}
	for _, a := range g.Available {
		if _, err := exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, weekly, answered_by) VALUES (?,?,?,?,?,?,?,?,?)
			ON CONFLICT(member_id, day, part) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at, confirmed_at = excluded.confirmed_at,
			weekly = excluded.weekly, answered_by = excluded.answered_by`,
			ws, seat[a.Person], a.Day, a.Part, a.Answer, a.At, a.Seen, a.Weekly, ref(seat, a.By)); err != nil {
			return err
		}
	}
	for _, a := range g.Agreements {
		var acc any
		if a.Accepted != 0 {
			acc = a.Accepted
		}
		id, err := exec(`INSERT INTO band_agreements(workspace_id, version, body, created_by, created_at, accepted_at) VALUES (?,?,?,?,?,?)`,
			ws, a.Version, a.Body, ref(seat, a.By), a.At, acc)
		if err != nil {
			return err
		}
		for _, v := range a.Votes {
			if _, err := exec(`INSERT INTO agreement_votes(agreement_id, member_id, choice, at) VALUES (?,?,?,?)`, id, seat[v.Person], v.Choice, v.At); err != nil {
				return err
			}
		}
	}
	for _, r := range g.Refs {
		if _, err := exec(`INSERT INTO song_refs(workspace_id, song_id, recording_id, version_id, chapter, set_by, set_at) VALUES (?,?,?,?,?,?,?)`,
			ws, song[r.Song], rec[r.Recording], ref(song, r.Version), r.Chapter, ref(seat, r.By), r.At); err != nil {
			return err
		}
	}
	for _, r := range g.Roles {
		parts := make([]SongPart, len(r.Parts))
		for i, p := range r.Parts {
			players := make([]SongPlayer, len(p.Players))
			for j, pl := range p.Players {
				players[j] = SongPlayer{ID: seat[pl.ID], Offer: pl.Offer}
			}
			p.Players = players
			parts[i] = p
		}
		body, err := json.Marshal(parts)
		if err != nil {
			return err
		}
		// The concurrency base is a hash of the source's rows; it starts empty.
		if _, err := exec(`INSERT INTO song_role_revisions(workspace_id, song_id, version_id, setlist_id, event_id, author_id, base, part_key, body, retired, created_at)
			VALUES (?,?,?,?,?,?,'',?,?,?,?)`, ws, song[r.Song], ref(song, r.Version), ref(set, r.Setlist), ref(event, r.Event), ref(seat, r.Author),
			r.Part, string(body), r.Retired, r.At); err != nil {
			return err
		}
	}
	for _, p := range g.Played {
		id, err := exec(`INSERT INTO played(workspace_id, day, kind, place, note, setlist_id, setlist_name, event_id, created_by, created_at, updated_at, auto)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, ws, p.Day, p.Kind, p.Place, p.Note, ref(set, p.Setlist), p.SetName, ref(event, p.Event), ref(seat, p.By), p.At, p.At, p.Auto)
		if err != nil {
			return err
		}
		for i, s := range p.Songs {
			sg := int64(0)
			if s.Song != 0 {
				sg = song[s.Song]
			}
			if _, err := exec(`INSERT INTO played_songs(played_id, pos, song_id, revision_id, title, artist, key, transpose, capo, version_id, play_note, energy, segue)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, i, sg, ref(rev, s.Revision), s.Title, s.Artist, s.Key, s.Transpose, s.Capo, ref(song, s.Version), s.Note, s.Energy, s.Segue); err != nil {
				return err
			}
		}
	}
	for _, x := range g.Gear {
		id, err := exec(`INSERT INTO gear_items(workspace_id, name, band_owned, keeper, archived) VALUES (?,?,?,?,?)`, ws, x.Name, x.Band, ref(seat, x.Keeper), x.Archived)
		if err != nil {
			return err
		}
		for _, l := range x.Loans {
			if _, err := exec(`INSERT INTO gear_loans(item_id, borrower, first_day, last_day, state, changed_at) VALUES (?,?,?,?,?,?)`,
				id, ref(seat, l.Borrower), l.First, l.Last, l.State, l.At); err != nil {
				return err
			}
		}
	}
	if err := importHistory(ctx, tx, g.History, seat, song, rec); err != nil {
		return err
	}
	for _, c := range g.Comments {
		var arch any
		if c.Archived != 0 {
			arch = c.Archived
		}
		id, err := exec(`INSERT INTO conversations(scope, workspace_id, kind, title, song_id, section, version_id, recording_id, created_by, created_at, last_at, archived_at)
			VALUES (?,?,'topic',?,?,?,?,?,?,?,?,?)`, c.Scope, ws, c.Title, ref(song, c.Song), c.Section, ref(song, c.Version), rec[c.Recording], ref(seat, c.By), c.At, c.Last, arch)
		if err != nil {
			return err
		}
		msg := map[int64]int64{}
		for _, x := range c.Messages {
			var edited any
			upd := x.At
			if x.Edited != 0 {
				edited, upd = x.Edited, x.Edited
			}
			mid, err := exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, parent_id, body, at, at_end, section, created_at, edited_at, updated_at, as_band)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, ws, ref(seat, x.Author), ref(msg, x.Parent), x.Body, x.Pos, x.End, x.Section, x.At, edited, upd, x.AsBand)
			if err != nil {
				return err
			}
			msg[x.Key] = mid
		}
	}
	for _, r := range g.Ratings {
		var origin string
		if err := tx.QueryRowContext(ctx, `SELECT judge_origin FROM recordings WHERE id = ?`, rec[r.Recording]).Scan(&origin); err != nil {
			return err
		}
		if _, err := exec(`INSERT INTO take_ratings(workspace_id, origin, take_key, member_id, rev, rating, note, propose, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
			ws, origin, judgeKey(origin, r.Chapter), seat[r.Person], r.Rev, r.Rating, r.Note, r.Propose, r.At); err != nil {
			return err
		}
	}
	for _, n := range g.Nights {
		ev := int64(0)
		if n.Event != 0 {
			ev = event[n.Event]
		}
		if n.Aanhang || n.Cover != 0 {
			var aAt, cAt any
			if n.Aanhang {
				aAt = n.AanhangAt
			}
			if n.Cover != 0 {
				cAt = n.CoverAt
			}
			if _, err := exec(`INSERT INTO media_nights(workspace_id, day, part, event_id, aanhang, aanhang_by, aanhang_at, cover_id, cover_by, cover_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
				ws, n.Day, n.Part, ev, n.Aanhang, ref(seat, n.AanhangBy), aAt, ref(media, n.Cover), ref(seat, n.CoverBy), cAt); err != nil {
				return err
			}
		}
		if n.Archived {
			if _, err := exec(`INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (?,?,?,?)`,
				ws, NightKey(n.Day, n.Part, ev), ref(seat, n.ArchivedBy), n.ArchivedAt); err != nil {
				return err
			}
		}
	}
	if err := importNights(ctx, tx, ws, g.Nights, seat, event); err != nil {
		return err
	}
	for _, s := range g.Shares {
		var until any
		if s.Until != 0 {
			until = s.Until
		}
		detail := s.Detail
		if s.Person != 0 {
			var d map[string]any
			if err := json.Unmarshal([]byte(detail), &d); err != nil {
				return err
			}
			d["person"] = seat[s.Person]
			b, err := json.Marshal(d)
			if err != nil {
				return err
			}
			detail = string(b)
		}
		if _, err := exec(`INSERT INTO share_intents(workspace_id, kind, song_id, version_id, setlist_id, sheet_id, event_id, audience, until_at, made_by, made_at, detail)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, ws, s.Kind, ref(song, s.Song), ref(song, s.Version), ref(set, s.Setlist), ref(grips, s.Grips), ref(event, s.Event),
			s.Audience, until, ref(seat, s.By), s.At, detail); err != nil {
			return err
		}
	}
	return nil
}

// importAgenda writes the series and events (with their line-ups) before the
// assets, which name the night they belong to. The event triggers run as for
// any new event.
func importAgenda(ctx context.Context, tx *sql.Tx, ws int64, g ImportRest, seat, set map[int64]int64) (map[int64]int64, error) {
	ref := func(m map[int64]int64, k int64) any {
		if v, ok := m[k]; ok && k != 0 {
			return v
		}
		return nil
	}
	text := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	series, event := map[int64]int64{}, map[int64]int64{}
	for _, s := range g.Series {
		res, err := tx.ExecContext(ctx, `INSERT INTO event_series(workspace_id, anchor_day, cadence, occurrences) VALUES (?,?,?,?)`, ws, s.Anchor, s.Cadence, s.Count)
		if err != nil {
			return nil, err
		}
		series[s.Key], _ = res.LastInsertId()
	}
	held := map[int64]bool{}
	for _, v := range g.Events {
		setlist := ref(set, v.Setlist)
		if id, ok := setlist.(int64); ok {
			// One set per gig: a bundle from a server that let gigs share a
			// set gives each later gig its own copy.
			if held[id] {
				c, err := copySet(ctx, tx, ws, id, "")
				if err != nil {
					return nil, err
				}
				setlist = c
			}
			held[id] = true
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO events(workspace_id, day, part, kind, start, place, note, setlist_id, created_by, updated_by, created_at, updated_at,
			state, state_at, details, state_by, series_id, host_name, venue, city) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			ws, v.Day, v.Part, v.Kind, text(v.Start), v.Place, v.Note, setlist, ref(seat, v.By), ref(seat, v.By), v.At, v.At,
			v.State, v.At*1000, v.Details, ref(seat, v.By), ref(series, v.Series), v.Host, v.Venue, v.City)
		if err != nil {
			return nil, err
		}
		id, _ := res.LastInsertId()
		event[v.Key] = id
		for i, l := range v.Lineup {
			if _, err := tx.ExecContext(ctx, `INSERT INTO event_lineup(workspace_id, event_id, pos, role, member_id, lead, own_part) VALUES (?,?,?,?,?,?,?)`,
				ws, id, i, l.Role, ref(seat, l.Person), l.Lead, l.Own); err != nil {
				return nil, err
			}
		}
	}
	return event, nil
}

// importHistory writes the recordings' saved edits the band saw and moves
// each recording's revision counter to the newest of them, so the next edit
// on this server continues the history. A take stays in step with its source.
func importHistory(ctx context.Context, tx *sql.Tx, hist []ImportRecEdit, seat, song, rec map[int64]int64) error {
	newest := map[int64]int64{}
	for _, h := range hist {
		chs := make([]ImportChapter, len(h.Chapters))
		for i, c := range h.Chapters {
			if c.Song != 0 {
				c.Song = song[c.Song]
			}
			if c.Version != 0 {
				c.Version = song[c.Version]
			}
			chs[i] = c
		}
		chapters, err := json.Marshal(chs)
		if err != nil {
			return err
		}
		doc, err := json.Marshal(struct {
			Chapters json.RawMessage `json:"chapters"`
			Skips    json.RawMessage `json:"skips"`
			Cuts     json.RawMessage `json:"cuts"`
			Gain     float64         `json:"gain"`
			Norm     bool            `json:"norm"`
			Duration float64         `json:"duration"`
		}{chapters, h.Skips, h.Cuts, h.Gain, h.Norm, h.Duration})
		if err != nil {
			return err
		}
		id := rec[h.Recording]
		if id == 0 {
			return errors.New("history of a recording that is not in the bundle") // validated before; never guess
		}
		var author any
		if v, ok := seat[h.Author]; ok && h.Author != 0 {
			author = v
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO recording_revisions(recording_id, rev, author_id, created_at, band, edit_json) VALUES (?,?,?,?,1,?)`,
			id, h.Rev, author, h.At, string(doc)); err != nil {
			return err
		}
		newest[id] = max(newest[id], h.Rev)
	}
	for id, r := range newest {
		if _, err := tx.ExecContext(ctx, `UPDATE recordings SET rev = max(rev, ?) WHERE id = ?`, r, id); err != nil {
			return err
		}
	}
	_, err := tx.ExecContext(ctx, `UPDATE recordings AS t SET source_rev = (SELECT s.rev FROM recordings s WHERE s.id = t.source_id)
		WHERE t.source_rev > 0 AND t.source_id IN (SELECT id FROM recordings WHERE id IN (SELECT value FROM json_each(?)))`, idsJSON(rec))
	return err
}

func idsJSON(m map[int64]int64) string {
	ids := make([]int64, 0, len(m))
	for _, v := range m {
		ids = append(ids, v)
	}
	b, _ := json.Marshal(ids)
	return string(b)
}

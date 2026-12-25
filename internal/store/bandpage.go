package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
)

// The band page (signed in) and the opt-in public band page (DESIGN §6.5,
// docs/SOCIAL.md §6). Migration 0033. What reaches the public page is
// filtered here and again by the server's renderer: never song text,
// chords, setlists, notes, or member names without the member's own opt-in.

// BandLinks are plain links. The server never fetches them.
type BandLinks struct {
	Spotify   string `json:"spotify,omitempty"`
	Bandcamp  string `json:"bandcamp,omitempty"`
	YouTube   string `json:"youtube,omitempty"`
	Instagram string `json:"instagram,omitempty"`
	Website   string `json:"website,omitempty"`
}

// PublicPage is what the band chose for its public page.
type PublicPage struct {
	On        bool   `json:"on"`
	Slug      string `json:"slug,omitempty"`
	Bio       bool   `json:"bio"`
	Links     bool   `json:"links"`
	Logo      bool   `json:"logo"`
	Gigs      bool   `json:"gigs"`
	Takes     bool   `json:"takes"`
	Indexable bool   `json:"indexable"`
	// Ask: "Vraag het de band", the question form on the public page (on by default).
	Ask bool `json:"ask"`
	// Follow: "Fans kunnen ons volgen per e-mail", the follow form on the
	// public page and releases, while the server's use is on (on by default).
	Follow bool `json:"follow"`
	// Photos: the block "Foto's van de avond" (on until a lid switches it off).
	Photos bool `json:"photos"`
}

// BandPage is a band's page settings.
type BandPage struct {
	Region string     `json:"region"`
	Genres []string   `json:"genres"`
	Links  BandLinks  `json:"links"`
	Public PublicPage `json:"public"`
}

func defaultPage() BandPage {
	return BandPage{Genres: []string{}, Public: PublicPage{Bio: true, Links: true, Logo: true, Gigs: true, Takes: true, Ask: true, Follow: true, Photos: true}}
}

// BandPageOf returns the band's page settings (defaults when none saved).
func (s *Store) BandPageOf(ctx context.Context, ws int64) (BandPage, error) {
	p := defaultPage()
	var genres, links string
	var slug sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT region, genres_json, links_json, public_on, public_slug, show_bio, show_links, show_logo, show_gigs, show_takes, indexable, show_ask, show_follow, show_photos
		FROM band_pages WHERE workspace_id = ?`, ws).Scan(&p.Region, &genres, &links, &p.Public.On, &slug, &p.Public.Bio, &p.Public.Links, &p.Public.Logo, &p.Public.Gigs, &p.Public.Takes, &p.Public.Indexable, &p.Public.Ask, &p.Public.Follow, &p.Public.Photos)
	if errors.Is(err, sql.ErrNoRows) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	p.Public.Slug = slug.String
	json.Unmarshal([]byte(genres), &p.Genres)
	json.Unmarshal([]byte(links), &p.Links)
	if p.Genres == nil {
		p.Genres = []string{}
	}
	return p, nil
}

// SaveBandPage stores the page (validated by the caller). Switching the
// public page on for the first time fixes its slug from the band's.
func (s *Store) SaveBandPage(ctx context.Context, m Member, p BandPage) (BandPage, error) {
	return s.EditBandPage(ctx, m, p, PageEdit{})
}

// PageEdit is private to the editor. City is for the guide only, never /p/.
type PageEdit struct {
	Rev  *int64  `json:"profile_rev"`
	City *string `json:"city"`
	Bio  *string `json:"bio"`
}

func (s *Store) ProfileRevision(ctx context.Context, ws int64) (int64, error) {
	var rev int64
	err := s.DB.QueryRowContext(ctx, `SELECT profile_rev FROM workspaces WHERE id=?`, ws).Scan(&rev)
	return rev, err
}

// EditBandPage commits the page, the band's bio and guide-only town together.
func (s *Store) EditBandPage(ctx context.Context, m Member, p BandPage, edit PageEdit) (BandPage, error) {
	ws := m.Workspace.ID
	genres, _ := json.Marshal(p.Genres)
	links, _ := json.Marshal(p.Links)
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if edit.Rev != nil {
			var rev int64
			if err := tx.QueryRowContext(ctx, `SELECT profile_rev FROM workspaces WHERE id=?`, ws).Scan(&rev); err != nil {
				return err
			}
			if rev != *edit.Rev {
				return ErrStale
			}
		}
		if p.Region == "" {
			var needed bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM boekbaar WHERE workspace_id=? AND active AND use_profile)`, ws).Scan(&needed); err != nil {
				return err
			}
			if needed {
				return ErrBadChoice
			}
		}
		if edit.Bio != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET bio=? WHERE id=?`, *edit.Bio, ws); err != nil {
				return err
			}
		}
		if edit.City != nil {
			if _, err := tx.ExecContext(ctx, `INSERT INTO band_profiles(workspace_id,city,use_profile,updated_at) VALUES(?,?,1,?)
               ON CONFLICT(workspace_id) DO UPDATE SET city=excluded.city,updated_at=excluded.updated_at`, ws, *edit.City, nowMS()); err != nil {
				return err
			}
		}
		var was bool
		var slug sql.NullString
		tx.QueryRowContext(ctx, `SELECT public_on, public_slug FROM band_pages WHERE workspace_id = ?`, ws).Scan(&was, &slug)
		if p.Public.On && !slug.Valid {
			v, err := proposedBandSlug(ctx, tx, ws)
			if err != nil {
				return err
			}
			slug = sql.NullString{String: v, Valid: true}
		}
		var by, at any
		if p.Public.On && !was {
			by, at = m.ID, nowMS()
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO band_pages(workspace_id, region, genres_json, links_json, public_on, public_slug, show_bio, show_links, show_logo, show_gigs, show_takes, indexable, public_by, public_at, updated_at, show_ask, show_follow, show_photos)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
			ON CONFLICT(workspace_id) DO UPDATE SET region = excluded.region, genres_json = excluded.genres_json, links_json = excluded.links_json,
				public_on = excluded.public_on, public_slug = coalesce(band_pages.public_slug, excluded.public_slug), show_bio = excluded.show_bio, show_links = excluded.show_links,
				show_logo = excluded.show_logo, show_gigs = excluded.show_gigs, show_takes = excluded.show_takes, indexable = excluded.indexable, show_ask = excluded.show_ask, show_follow = excluded.show_follow, show_photos = excluded.show_photos,
				public_by = coalesce(excluded.public_by, band_pages.public_by), public_at = coalesce(excluded.public_at, band_pages.public_at), updated_at = excluded.updated_at`,
			ws, p.Region, string(genres), string(links), p.Public.On, slug, p.Public.Bio, p.Public.Links, p.Public.Logo, p.Public.Gigs, p.Public.Takes, p.Public.Indexable, by, at, nowMS(), p.Public.Ask, p.Public.Follow, p.Public.Photos)
		return err
	})
	if err != nil {
		return p, err
	}
	return s.BandPageOf(ctx, ws)
}

// PublicBand finds the band whose public page has this slug and is on.
func (s *Store) PublicBand(ctx context.Context, slug string) (int64, error) {
	var ws int64
	err := s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM band_pages WHERE public_slug = ? AND public_on = 1`, slug).Scan(&ws)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return ws, err
}

// ---------- gigs ----------

// PageGig is a confirmed gig on the band page.
type PageGig struct {
	Audience string `json:"audience,omitempty"`
	Event    int64  `json:"event"`
	Day      string `json:"day"`
	Part     string `json:"part"`
	Start    string `json:"start,omitempty"`
	Place    string `json:"place,omitempty"`
	Shared   bool   `json:"shared"`
	Public   bool   `json:"public"`
	// With: the other band of a shared evening, as the public listing names it.
	With string `json:"with,omitempty"`
}

// PageGigs lists the band's upcoming confirmed gigs (today on), with what was
// shared. onlyShared / onlyPublic narrow it down.
func (s *Store) PageGigs(ctx context.Context, ws int64, onlyShared, onlyPublic bool) ([]PageGig, error) {
	today := time.Now().Format("2006-01-02")
	evs, err := s.AllEvents(ctx, ws, today)
	if err != nil {
		return nil, err
	}
	marks := map[int64]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT event_id, public FROM band_page_gigs WHERE workspace_id = ?`, ws)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var pub bool
		rows.Scan(&id, &pub)
		marks[id] = pub
	}
	rows.Close()
	// Announcements join an enabled band page without publishing the private planner place.
	type audience struct {
		level  string
		public bool
	}
	announced := map[int64]audience{}
	publicOK := !s.PublicAgendaOff(ctx) && s.MayPublic(ctx, ws)
	rows, err = s.DB.QueryContext(ctx, `SELECT e.id,se.visibility,se.public AND coalesce(json_extract(e.details,'$.announcement.public'),0)
          FROM events e JOIN social_events se ON se.event_id=e.id
          WHERE e.workspace_id=? AND se.hub_kind='gig' AND e.day>=? AND json_type(e.details,'$.announcement')='object'`, ws, today)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var a audience
		if err := rows.Scan(&id, &a.level, &a.public); err != nil {
			rows.Close()
			return nil, err
		}
		announced[id] = a
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []PageGig{}
	for _, e := range evs {
		if e.Kind != "optreden" || e.State != "bevestigd" {
			continue // a voorstel or optie never leaves the band (BANDS §13)
		}
		pub, shared := marks[e.ID]
		level := ""
		if a, ok := announced[e.ID]; ok {
			shared = a.level == VisHub
			pub = shared && a.public && publicOK
			if onlyShared || onlyPublic {
				e.Place = ""
			} else {
				level = a.level
			}
		}
		if (onlyShared && !shared) || (onlyPublic && !pub) {
			continue
		}
		g := PageGig{Audience: level, Event: e.ID, Day: e.Day, Part: e.Part, Start: e.Start, Place: e.Place, Shared: shared, Public: shared && pub}
		if e.Bill != nil && e.Bill.State != "afgezegd" && e.Bill.State != "afgelast" {
			g.With = e.Bill.Listed
		}
		out = append(out, g)
	}
	return out, nil
}

// MarkGig shares a confirmed gig (shared) and/or makes it public. Not
// shared removes the mark.
func (s *Store) MarkGig(ctx context.Context, m Member, event int64, shared, public bool) error {
	ws := m.Workspace.ID
	e, err := s.Event(ctx, ws, event)
	if err != nil {
		return err
	}
	if !shared {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM band_page_gigs WHERE event_id = ? AND workspace_id = ?`, event, ws)
		return err
	}
	if e.Kind != "optreden" || e.State != "bevestigd" {
		return ErrConflict
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO band_page_gigs(event_id, workspace_id, public, marked_by, marked_at)
        SELECT ?1,?2,?3,?4,?5 WHERE EXISTS(SELECT 1 FROM events WHERE id=?1 AND workspace_id=?2 AND json_type(details,'$.announcement') IS NULL)
		ON CONFLICT(event_id) DO UPDATE SET public = excluded.public, marked_by = excluded.marked_by, marked_at = excluded.marked_at`, event, ws, public, m.ID, nowMS())
	if err == nil {
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrConflict
		}
	}
	return err
}

// ---------- takes ----------

// PageTake is a published take on the band page.
type PageTake struct {
	Studio   bool    `json:"studio,omitempty"`
	Master   bool    `json:"master,omitempty"`
	Song     int64   `json:"song,omitempty"`
	Live     bool    `json:"live,omitempty"`
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Day      string  `json:"day"`
	Duration float64 `json:"duration"`
	Mime     string  `json:"type,omitempty"`
	Pinned   bool    `json:"pinned"`
	Public   bool    `json:"public"`
	OwnWork  bool    `json:"own_work"`
	Subtitle string  `json:"subtitle,omitempty"` // the picker: the take's own title next to its song
}

// publishedSQL: r is a published take of the band (the same rule as aanhangSQL without the mark).
const publishedSQL = `(r.visibility = 'band' AND r.source_rev > 0 AND r.parent_id IS NULL AND r.state != 'uploading')`

// Published reports whether rec is a published take of the band.
func (r Recording) Published() bool {
	return r.Visibility == "band" && r.SourceRev > 0 && r.Parent == 0 && r.State != "uploading"
}

// takeWorkSQL uses a linked song even when there is no band-page mark.
const takeWorkSQL = `coalesce((SELECT s.work='own' FROM songs s
 WHERE s.workspace_id=r.workspace_id AND s.id=coalesce(r.song_id,
 CASE WHEN r.source_rev>0 AND json_valid(r.chapters_json) THEN json_extract(r.chapters_json,'$[0].song') END)),t.own_work,0)`

// PageTakes lists the band's published takes with their marks. all: every
// published take; else only pinned or public ones (the editor, the pages).
func (s *Store) PageTakes(ctx context.Context, ws int64, all bool) ([]PageTake, error) {
	cond := ``
	if !all {
		cond = ` AND (t.pinned = 1 OR t.public = 1)`
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, coalesce(t.pinned, 0), coalesce(t.public, 0), `+takeWorkSQL+` FROM recordings r
		LEFT JOIN band_page_takes t ON t.recording_id = r.id
		WHERE r.workspace_id = ? AND `+publishedSQL+cond+` ORDER BY coalesce(t.public, 0) DESC, coalesce(t.pinned, 0) DESC, r.day DESC, r.id DESC LIMIT 200`, ws)
	if err != nil {
		return nil, err
	}
	type mark struct {
		id                    int64
		pinned, public, owned bool
	}
	var ms []mark
	for rows.Next() {
		var x mark
		rows.Scan(&x.id, &x.pinned, &x.public, &x.owned)
		ms = append(ms, x)
	}
	rows.Close()
	out := []PageTake{}
	for _, x := range ms {
		r, err := s.Recording(ctx, ws, x.id)
		if err != nil || !r.Published() {
			continue
		}
		out = append(out, PageTake{ID: r.ID, Name: r.Name, Subtitle: r.Subtitle, Day: r.Day, Duration: r.Duration, Mime: r.Mime, Pinned: x.pinned, Public: x.public && x.owned, OwnWork: x.owned})
	}
	return out, nil
}

// SearchPageTakes searches published takes for band-page placement.
// A release may also use a band recording that was never put on the page.
func (s *Store) SearchPageTakes(ctx context.Context, ws int64, q string, limit int, song int64, release bool) ([]PageTake, error) {
	eligible := publishedSQL
	if release {
		eligible = `r.visibility='band' AND r.parent_id IS NULL AND r.state!='uploading' AND r.kind NOT IN ('original','backing','karaoke')`
	}
	words := strings.Fields(strings.ToLower(q))
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+`, coalesce(t.pinned, 0), coalesce(t.public, 0), `+takeWorkSQL+recFrom+`
		LEFT JOIN band_page_takes t ON t.recording_id = r.id AND t.workspace_id = r.workspace_id
		WHERE r.workspace_id = ? AND `+eligible+` ORDER BY CASE WHEN ? > 0 AND coalesce(r.song_id,CASE WHEN r.source_rev>0 THEN json_extract(r.chapters_json, '$[0].song') END) = ? THEN 0 ELSE 1 END, r.day DESC, r.id DESC LIMIT 2000`, ws, song, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PageTake{}
	for rows.Next() && len(out) < limit {
		var pinned, public, owned bool
		r, err := scanRecording(rows, &pinned, &public, &owned)
		if err != nil {
			return nil, err
		}
		if release && !r.ReleaseSource() || !release && !r.Published() {
			continue
		}
		hay := strings.ToLower(r.Name + " " + r.SongTitle + " " + r.Subtitle + " " + r.Day + " " + dayWords(r.Day))
		ok := true
		for _, w := range words {
			if !strings.Contains(hay, w) {
				ok = false
				break
			}
		}
		if ok {
			out = append(out, PageTake{ID: r.ID, Name: r.Name, Subtitle: r.Subtitle, Day: r.Day, Duration: r.Duration, Mime: r.Mime, Song: r.Song, Live: r.EventKind == "optreden" || r.Origin == OriginOptreden, Studio: r.Origin == OriginStudio, Master: r.Master, Pinned: pinned, Public: public && owned, OwnWork: owned})
		}
	}
	return out, rows.Err()
}

var nlMonths = [...]string{"januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"}

// dayWords: "2026-12-05" as "5 december 2026", for searching by date.
func dayWords(day string) string {
	t, err := time.Parse("2006-01-02", day)
	if err != nil {
		return ""
	}
	return strconv.Itoa(t.Day()) + " " + nlMonths[t.Month()-1] + " " + strconv.Itoa(t.Year())
}

// PageTake returns one marked take of the band, if it is still published.
func (s *Store) PageTake(ctx context.Context, ws, id int64) (PageTake, Recording, error) {
	var t PageTake
	err := s.DB.QueryRowContext(ctx, `SELECT t.pinned,t.public,`+takeWorkSQL+` FROM band_page_takes t JOIN recordings r ON r.id=t.recording_id WHERE r.id=? AND r.workspace_id=?`, id, ws).Scan(&t.Pinned, &t.Public, &t.OwnWork)
	if errors.Is(err, sql.ErrNoRows) {
		return t, Recording{}, ErrNotFound
	}
	if err != nil {
		return t, Recording{}, err
	}
	r, err := s.Recording(ctx, ws, id)
	if err != nil || !r.Published() {
		return t, r, ErrNotFound
	}
	t.ID, t.Name, t.Day, t.Duration, t.Mime = r.ID, r.Name, r.Day, r.Duration, r.Mime
	t.Public = t.Public && t.OwnWork
	return t, r, nil
}

// TakeMarks: the take's current marks (all false when none).
func (s *Store) TakeMarks(ctx context.Context, ws, id int64) (pinned, public, ownWork bool) {
	s.DB.QueryRowContext(ctx, `SELECT coalesce(t.pinned,0),coalesce(t.public,0),`+takeWorkSQL+` FROM recordings r LEFT JOIN band_page_takes t ON t.recording_id=r.id WHERE r.id=? AND r.workspace_id=?`, id, ws).Scan(&pinned, &public, &ownWork)
	return
}

// MarkTake pins a published take and/or makes it public (public needs
// ownWork). Both off removes the mark: revoked at once (the eigen werk tick
// stays when set: a release reads it, releases.go).
func (s *Store) MarkTake(ctx context.Context, m Member, id int64, pinned, public, ownWork bool) error {
	ws := m.Workspace.ID
	r, err := s.Recording(ctx, ws, id)
	if err != nil || !r.Published() {
		return ErrNotFound
	}
	if public && !ownWork {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if r.Song != 0 {
			if err := legacySongWork(ctx, tx, ws, r.Song, 0, m.ID, ownWork); err != nil {
				return err
			}
		}
		if !pinned && !public && !ownWork {
			_, err := tx.ExecContext(ctx, `DELETE FROM band_page_takes WHERE recording_id = ? AND workspace_id = ?`, id, ws)
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO band_page_takes(recording_id, workspace_id, pinned, public, own_work, marked_by, marked_at) VALUES (?,?,?,?,?,?,?)
		ON CONFLICT(recording_id) DO UPDATE SET pinned = excluded.pinned, public = excluded.public, own_work = excluded.own_work, marked_by = excluded.marked_by, marked_at = excluded.marked_at`,
			id, ws, pinned, public, ownWork, m.ID, nowMS())
		return err
	})
}

// ---------- names on the public page (each member's own opt-in) ----------

// PublicName is a member who chose to be named on the public page.
type PublicName struct {
	Member int64    `json:"member"`
	Name   string   `json:"name"`
	Roles  []string `json:"roles,omitempty"`
	Photo  int64    `json:"photo,omitempty"` // the picture's version when the member shows it and has one (0: initials)
}

// SetPublicName: member m shows (or hides) their own name on the band page,
// and with it, when photo, their band-member picture. Off removes both.
func (s *Store) SetPublicName(ctx context.Context, m Member, on, photo bool) error {
	if !on {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM band_page_names WHERE member_id = ?`, m.ID)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO band_page_names(member_id, workspace_id, at, photo) VALUES (?,?,?,?)
		ON CONFLICT(member_id) DO UPDATE SET photo = excluded.photo`, m.ID, m.Workspace.ID, nowMS(), photo)
	return err
}

// PublicNames lists the band's members who opted in (active lids and invallers only).
func (s *Store) PublicNames(ctx context.Context, ws int64) ([]PublicName, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, CASE WHEN n.photo THEN COALESCE(a.updated_at, 0) ELSE 0 END
		FROM band_page_names n JOIN members m ON m.id = n.member_id LEFT JOIN member_avatars a ON a.member_id = m.id
		WHERE n.workspace_id = ? AND m.workspace_id = n.workspace_id AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') ORDER BY m.id`, ws)
	if err != nil {
		return nil, err
	}
	out := []PublicName{}
	for rows.Next() {
		var p PublicName
		rows.Scan(&p.Member, &p.Name, &p.Photo)
		out = append(out, p)
	}
	rows.Close()
	for i := range out {
		r, err := s.DB.QueryContext(ctx, `SELECT role FROM member_roles WHERE member_id = ? ORDER BY role`, out[i].Member)
		if err != nil {
			continue
		}
		for r.Next() {
			var v string
			r.Scan(&v)
			out[i].Roles = append(out[i].Roles, v)
		}
		r.Close()
	}
	return out, nil
}

// PublicPhoto: the picture of a member of band ws who shows their name and
// photo on the band page (ErrNotFound otherwise).
func (s *Store) PublicPhoto(ctx context.Context, ws, memberID int64) (mime string, b []byte, version int64, err error) {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_page_names n JOIN members m ON m.id = n.member_id
		WHERE n.member_id = ? AND n.workspace_id = ? AND n.photo AND m.workspace_id = n.workspace_id AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller'))`, memberID, ws).Scan(&ok)
	if !ok {
		return "", nil, 0, ErrNotFound
	}
	return s.Avatar(ctx, ws, memberID)
}

// ShowsName: did member m opt in to their name, and to their photo?
func (s *Store) ShowsName(ctx context.Context, m int64) (name, photo bool) {
	s.DB.QueryRowContext(ctx, `SELECT 1, photo FROM band_page_names WHERE member_id = ?`, m).Scan(&name, &photo)
	return
}

// MayPublic: does the band's plan allow a public page? Band 0, a night
// hosted by a person, follows the basis plan (as its stream does).
func (s *Store) MayPublic(ctx context.Context, ws int64) bool {
	ok := true
	if ws == 0 {
		s.DB.QueryRowContext(ctx, `SELECT may_public FROM plans WHERE key = 'basis'`).Scan(&ok)
		return ok
	}
	s.DB.QueryRowContext(ctx, `SELECT coalesce(p.may_public, 1) AND w.draft = 0 FROM workspaces w LEFT JOIN plans p ON p.key = w.plan WHERE w.id = ?`, ws).Scan(&ok)
	return ok // a draft band (M36) shows nothing in public until it is approved
}

// UnshownNames: the band's lids and invallers who do not show their name on
// the band page, for the editor's "staan er (nog) niet op" line (members only).
func (s *Store) UnshownNames(ctx context.Context, ws int64) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.display_name FROM members m
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
		AND NOT EXISTS (SELECT 1 FROM band_page_names n WHERE n.member_id = m.id AND n.workspace_id = m.workspace_id) ORDER BY m.id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var n string
		rows.Scan(&n)
		out = append(out, n)
	}
	return out, rows.Err()
}

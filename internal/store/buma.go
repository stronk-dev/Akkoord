package store

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// The Buma setlist of a played gig (DESIGN §9c). Buma/Stemra wants the
// repertoire of a live performance reported within one week after it; the
// member files it by hand in MijnBumaStemra (no API call, AGENTS rule 5).
// This builds the rows from the played entry: what was played, in order,
// with the credits as agreed, and a reminder for the band's lids until it is
// marked filed (or not needed) or the week is over.

// BumaDays: the repertoire is due this many days after the gig.
const BumaDays = 7

// BumaRow is one song of the setlist.
type BumaRow struct {
	Title       string `json:"title"`
	Composers   string `json:"composers"`
	Lyricists   string `json:"lyricists"`
	Arrangers   string `json:"arrangers"`
	Rightsfree  string `json:"credits_text,omitempty"` // no credits: the song's own Credits: line
	Duration    int    `json:"duration"`               // seconds; 0 = unknown
	Own         string `json:"own"`                    // eigen | cover | "" (a los nummer)
	Original    string `json:"original,omitempty"`     // a cover: the original artist as entered
	Song        int64  `json:"song,omitempty"`
	CreditState string `json:"credit_state"` // akkoord | voorstel | "" (none)
}

// Rightholders is the "Rechthebbenden" cell of Buma's form: the names per
// role ("Muziek: Anna, Bas; Tekst: Anna"), else the song's Credits: line.
func (r BumaRow) Rightholders() string {
	var parts []string
	for _, x := range [][2]string{{"Muziek", r.Composers}, {"Tekst", r.Lyricists}, {"Arrangement", r.Arrangers}} {
		if x[1] != "" {
			parts = append(parts, x[0]+": "+x[1])
		}
	}
	if len(parts) == 0 {
		return r.Rightsfree
	}
	return strings.Join(parts, "; ")
}

// BumaSheet is the setlist of one played entry.
type BumaSheet struct {
	Played   int64     `json:"played"`
	Band     string    `json:"band"`
	Day      string    `json:"day"`
	Kind     string    `json:"kind"`
	Place    string    `json:"place"`
	Venue    string    `json:"venue"` // Place before its last comma
	City     string    `json:"city"`  // and after it
	Deadline string    `json:"deadline"`
	State    string    `json:"state"` // ingediend | niet_nodig | "" (open)
	StateAt  int64     `json:"state_at,omitempty"`
	StateBy  string    `json:"state_by,omitempty"`
	Rows     []BumaRow `json:"rows"`
}

// SplitPlace: "Café de Zon, Utrecht" → venue and city.
func SplitPlace(p string) (venue, city string) {
	p = strings.TrimSpace(p)
	if i := strings.LastIndex(p, ","); i > 0 {
		return strings.TrimSpace(p[:i]), strings.TrimSpace(p[i+1:])
	}
	return p, ""
}

// AddDays: YYYY-MM-DD plus n days.
func AddDays(day string, n int) string {
	t, err := time.Parse("2006-01-02", day)
	if err != nil {
		return ""
	}
	return t.AddDate(0, 0, n).Format("2006-01-02")
}

// BumaDue: is a gig on day due for the reminder on today, and how many days
// are left (0 = the last day)? The reminder runs from the day after the gig
// up to and including the deadline (day + BumaDays).
func BumaDue(day, today string) (bool, int) {
	g, err1 := time.Parse("2006-01-02", day)
	n, err2 := time.Parse("2006-01-02", today)
	if err1 != nil || err2 != nil {
		return false, 0
	}
	d := int(n.Sub(g).Hours() / 24)
	if d < 1 || d > BumaDays {
		return false, 0
	}
	return true, BumaDays - d
}

var reDuration = regexp.MustCompile(`(?i)^\s*(duration|duur|length|lengte|tijd)\s*:\s*(\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?)s?\s*$`)
var reCredits = regexp.MustCompile(`(?i)^\s*(credits|writers?|composer|componist|tekst|muziek|auteur|schrijver)\s*:\s*(.+?)\s*$`)

// songFacts reads the Duur: and Credits: lines of a song text's header (the
// part before the first [Section]), as web/src/song/parse.ts does.
func songFacts(body string) (dur int, credits string) {
	for _, l := range strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n") {
		if reHeader.MatchString(l) {
			break
		}
		if m := reDuration.FindStringSubmatch(l); m != nil && dur == 0 {
			parts := strings.Split(m[2], ":")
			last, _ := strconv.ParseFloat(parts[len(parts)-1], 64)
			if len(parts) > 1 && last >= 60 {
				continue
			}
			t := 0.0
			for _, p := range parts[:len(parts)-1] {
				v, _ := strconv.Atoi(p)
				t = (t + float64(v)) * 60
			}
			dur = int(t + last + 0.5)
		}
		if m := reCredits.FindStringSubmatch(l); m != nil {
			if credits != "" {
				credits += "; "
			}
			credits += m[2]
		}
	}
	return dur, credits
}

// BumaSetlist builds the setlist of played entry id of band m.
func (s *Store) BumaSetlist(ctx context.Context, m Member, id int64) (BumaSheet, error) {
	ws := m.Workspace.ID
	p, err := s.PlayedEntry(ctx, ws, id)
	if err != nil {
		return BumaSheet{}, err
	}
	b := BumaSheet{Played: p.ID, Band: m.Workspace.Name, Day: p.Day, Kind: p.Kind, Place: p.Place, Deadline: AddDays(p.Day, BumaDays), Rows: []BumaRow{}}
	if b.Band == "" {
		s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, ws).Scan(&b.Band)
	}
	b.Venue, b.City = SplitPlace(p.Place)
	err = s.DB.QueryRowContext(ctx, `SELECT x.state, x.at, coalesce(mm.display_name, '') FROM played_buma x LEFT JOIN members mm ON mm.id = x.by_member WHERE x.played_id = ?`, id).
		Scan(&b.State, &b.StateAt, &b.StateBy)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return BumaSheet{}, err
	}
	creds, err := s.bandCredits(ctx, ws, 0)
	if err != nil {
		return BumaSheet{}, err
	}
	for _, it := range p.Items {
		r := BumaRow{Title: it.Title, Song: it.Song}
		if it.Song > 0 {
			var body, artist string
			var own sql.NullInt64
			err := s.DB.QueryRowContext(ctx, `SELECT coalesce(v.body, ''), s.artist, x.own FROM songs s LEFT JOIN revisions v ON v.id = s.head_revision_id
				LEFT JOIN song_rights x ON x.song_id = s.id WHERE s.workspace_id = ? AND s.id = ?`, ws, it.Song).Scan(&body, &artist, &own)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return BumaSheet{}, err
			}
			var o *bool
			if own.Valid {
				v := own.Int64 == 1
				o = &v
			}
			if artist == "" {
				artist = it.Artist
			}
			r.Own = "cover"
			if isOwn(o, artist) {
				r.Own = "eigen"
			} else {
				r.Original = artist
			}
			r.Duration, r.Rightsfree = songFacts(body)
			sc := creds[it.Song]
			set := sc.Current
			if set == nil {
				set = sc.Proposal
			}
			if set != nil {
				r.CreditState = set.State
				n := CreditNames(set)
				r.Composers, r.Lyricists, r.Arrangers = n["componist"], n["tekst"], n["arrangement"]
			}
		}
		if it.Take > 0 { // what was played that night beats the text's Duur:
			var d float64
			if err := s.DB.QueryRowContext(ctx, `SELECT duration FROM recordings WHERE workspace_id = ? AND id = ?`, ws, it.Take).Scan(&d); err == nil && d > 0 {
				r.Duration = int(d + 0.5)
			}
		}
		b.Rows = append(b.Rows, r)
	}
	return b, nil
}

// SetBumaState marks the setlist of a played entry filed, not needed, or
// open again (state "").
func (s *Store) SetBumaState(ctx context.Context, m Member, id int64, state string) error {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM played WHERE workspace_id = ? AND id = ?)`, m.Workspace.ID, id).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	if state == "" {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM played_buma WHERE played_id = ?`, id)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO played_buma(played_id, state, by_member, at) VALUES (?,?,?,?)
		ON CONFLICT(played_id) DO UPDATE SET state = excluded.state, by_member = excluded.by_member, at = excluded.at`, id, state, m.ID, s.clock())
	return err
}

// BumaOpen is a gig whose setlist is due.
type BumaOpen struct {
	Played int64  `json:"played"`
	Day    string `json:"day"`
	Place  string `json:"place"`
	Left   int    `json:"left"` // days left; 0 = today is the last day
}

// today: the server's local date (s.Now in tests).
func (s *Store) today() string {
	t := time.Now()
	if s.Now != nil {
		t = s.Now()
	}
	return t.Format("2006-01-02")
}

// BumaOpenGigs: the gigs of band ws (kind optreden, with songs) whose setlist
// is due and not marked filed or not needed.
func (s *Store) BumaOpenGigs(ctx context.Context, ws int64) ([]BumaOpen, error) {
	today := s.today()
	rows, err := s.DB.QueryContext(ctx, `SELECT p.id, p.day, p.place FROM played p WHERE p.workspace_id = ? AND p.kind = 'optreden' AND p.day >= ? AND p.day < ?
		AND EXISTS (SELECT 1 FROM played_songs i WHERE i.played_id = p.id) AND NOT EXISTS (SELECT 1 FROM played_buma x WHERE x.played_id = p.id)
		ORDER BY p.day, p.id`, ws, AddDays(today, -BumaDays), today)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BumaOpen{}
	for rows.Next() {
		var o BumaOpen
		if err := rows.Scan(&o.Played, &o.Day, &o.Place); err != nil {
			return nil, err
		}
		if due, left := BumaDue(o.Day, today); due {
			o.Left = left
			out = append(out, o)
		}
	}
	return out, rows.Err()
}

// rightsNotices are the notices derived from band state, never stored: a
// Buma setlist that is due (lids) and credits that wait for m. They stay
// until acted upon (filed, not needed, accepted) or the week is over.
func (s *Store) rightsNotices(ctx context.Context, m Member, tier string) []Notice {
	var out []Notice
	if tier == TierLid {
		if gigs, err := s.BumaOpenGigs(ctx, m.Workspace.ID); err == nil {
			for _, g := range gigs {
				at, _ := time.ParseInLocation("2006-01-02", AddDays(g.Day, 1), time.Local)
				left := g.Left
				out = append(out, Notice{ID: -g.Played, Kind: "buma", At: at.UnixMilli(), Played: g.Played, Day: g.Day, RecName: g.Place, Left: &left})
			}
		}
	}
	if Full(tier) {
		if sets, err := s.PendingCredits(ctx, m.Workspace.ID, m.ID); err == nil {
			for _, c := range sets {
				var title string
				s.DB.QueryRowContext(ctx, `SELECT title FROM songs WHERE id = ?`, c.Song).Scan(&title)
				out = append(out, Notice{ID: -1_000_000_000 - c.ID, Kind: "credits", At: c.CreatedAt * 1000, By: c.ProposedBy, Song: c.Song, RecName: title})
			}
		}
	}
	return out
}

// rightsNoticeCount: how many derived notices account acct has (the bell).
func (s *Store) rightsNoticeCount(ctx context.Context, acct int64) int {
	ms, err := s.AccountMembers(ctx, acct)
	if err != nil {
		return 0
	}
	n := 0
	for _, m := range ms {
		n += len(s.rightsNotices(ctx, m, m.Tier))
	}
	return n
}

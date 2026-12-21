package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

// The prikbord (DESIGN §10.9, docs/SOCIAL.md §8.1–8.2, Decisions 3 and 5).
//
//   - Bands post, people are asked. A band post (Gezocht, Support, Ruimte te
//     delen; Te leen and Les may be either) names the band. A person post
//     (Beschikbaar; Te leen and Les "als mezelf") names nobody: it shows only
//     its typed fields and text until a band's Interesse is answered.
//   - Contact: anyone may react to a band post with one short message (at
//     most ReactionCap open at a time); a band reaches a person post with
//     Interesse, and names show only when the person taps Interesse back.
//     Ignoring is silent everywhere; blocks hide posts both ways; a person
//     post is never shown to the person's own bandmates (a band cannot see its own members looking).
//   - Every post expires after PostDays; its owner renews or closes it.
//   - Visibility is recorded: band posts are federable, person posts never.
//   - Saved searches match posts placed after they were saved, nothing else.
//
// The trust levels (who may post, react, show interest or save a search) are
// checked by the server (server/prikbord.go); this file keeps the data rules.

const (
	PostDays        = 30  // a post's life; renewing gives it another PostDays
	ReactionCap     = 8   // open reactions per post; then the post shows "vol"
	ReactionMax     = 500 // runes in a reaction
	PostTextMax     = 600 // runes in a post's text
	SearchesMax     = 5   // saved searches per person
	InterestPerDay  = 10  // Interesse taps per person per day
	ReactionsPerDay = 10  // reactions per person per day
	PostsPerDay     = 5   // new posts per person per day
	BandAgeDays     = 14  // a band must be this old to post
	GezochtOpen     = 3   // open Gezocht posts per band; other kinds: 1 per owner
	pairQuiet       = 30 * 86400
)

// PostKinds in the order of the form and the filters.
var PostKinds = []string{"gezocht", "beschikbaar", "support", "ruimte", "teleen", "les"}

// Commitments: Vast bandlid first (the default), then Invaller, Project, Jammen and Sessie.
var Commitments = []string{"vast", "invaller", "project", "jammen", "sessie"}

// PrikInstruments: the words of the one list of instruments
// (internal/instruments) a post's instruments, the invallerlijst and the
// Muzikantkaart come from (typed, so a search can match; voice types, never
// genders). A word stored before (or a synonym) reads as its list word
// (PrikWord).
var PrikInstruments = instruments.Words()

// PrikWord: the list word for an instrument ("Bassist" → basgitaar); ok=false
// when it is not an instrument of the list.
func PrikWord(s string) (string, bool) {
	in, ok := instruments.Exact(s)
	return in.Word, ok
}

// KnownPrik: *s is an instrument of the list; it becomes its list word.
func KnownPrik(s *string) bool {
	w, ok := PrikWord(*s)
	if ok {
		*s = w
	}
	return ok
}

// prikWords maps stored instruments to their list words (old words and
// synonyms read as today's), keeping an unknown one as it was.
func prikWords(xs []string) []string {
	out := make([]string, 0, len(xs))
	for _, x := range xs {
		if w, ok := PrikWord(x); ok {
			x = w
		}
		if !slices.Contains(out, x) {
			out = append(out, x)
		}
	}
	return out
}

// BandKind: only a band places this kind.
func BandKind(k string) bool { return k == "gezocht" || k == "support" || k == "ruimte" }

// PersonKind: only a person places this kind.
func PersonKind(k string) bool { return k == "beschikbaar" }

// Post is a prikbord post as one viewer sees it.
type Post struct {
	ID          int64    `json:"id"`
	Kind        string   `json:"kind"`
	Band        int64    `json:"band,omitempty"`      // a band post: the band
	BandName    string   `json:"band_name,omitempty"` // and its name
	Person      bool     `json:"person,omitempty"`    // a person post: anonymous
	Commitments []string `json:"commitments"`
	Instruments []string `json:"instruments"`
	Region      string   `json:"region,omitempty"`
	RegionName  string   `json:"region_name,omitempty"` // filled by the server
	Genres      []string `json:"genres"`
	Title       string   `json:"title,omitempty"`
	Text        string   `json:"text,omitempty"`
	Rhythm      string   `json:"rhythm,omitempty"`
	Gigs        int      `json:"gigs,omitempty"`
	Trial       string   `json:"trial,omitempty"`
	Visibility  string   `json:"visibility"`
	Federable   bool     `json:"federable"`
	CreatedAt   int64    `json:"created_at"`
	ExpiresAt   int64    `json:"expires_at"`
	ClosedAt    int64    `json:"closed_at,omitempty"`
	Outcome     string   `json:"outcome,omitempty"`
	// For the viewer.
	Mine       bool  `json:"mine,omitempty"`       // my band's post, or my own person post
	Full       bool  `json:"full,omitempty"`       // ReactionCap open reactions
	Open       int   `json:"open,omitempty"`       // open reactions (the owner only)
	Reacted    bool  `json:"reacted,omitempty"`    // I reacted (it always reads "sent")
	Interested bool  `json:"interested,omitempty"` // my band showed Interesse
	Coffee     int64 `json:"coffee,omitempty"`     // mutual introduction of this person only
	Mutual     bool  `json:"mutual,omitempty"`     // and it is mutual
	Space      int64 `json:"space,omitempty"`      // the space it opened (mutual or accepted)
	Conv       int64 `json:"conv,omitempty"`       // or the 1-on-1 (gesprekken.go), when the viewer is one of its two

	acct, member int64
}

// PostIn is what the owner sends (validated by the server).
type PostIn struct {
	Kind        string
	AsBand      bool
	Commitments []string
	Instruments []string
	Region      string
	Genres      []string
	Title       string
	Text        string
	Rhythm      string
	Gigs        int
	Trial       string
}

// Errors of the prikbord. ErrRate and ErrConflict come from the trust layer.
var (
	ErrPostLimit  = errors.New("too many open posts of this kind")
	ErrFull       = errors.New("post full")
	ErrPostClosed = errors.New("post closed or expired")
)

const postCols = `p.id, p.kind, coalesce(p.workspace_id, 0), coalesce(w.name, ''), p.account_id, coalesce(p.member_id, 0), p.commitments, p.instruments_json, p.region, p.genres_json,
	p.title, p.body, p.rhythm, coalesce(p.gigs, 0), p.trial, p.visibility, p.federable, p.created_at, p.expires_at, coalesce(p.closed_at, 0), coalesce(p.outcome, '')`

func scanPost(row interface{ Scan(...any) error }) (Post, error) {
	var p Post
	var comm, inst, genres string
	if err := row.Scan(&p.ID, &p.Kind, &p.Band, &p.BandName, &p.acct, &p.member, &comm, &inst, &p.Region, &genres,
		&p.Title, &p.Text, &p.Rhythm, &p.Gigs, &p.Trial, &p.Visibility, &p.Federable, &p.CreatedAt, &p.ExpiresAt, &p.ClosedAt, &p.Outcome); err != nil {
		return p, err
	}
	p.Commitments = splitList(comm)
	p.Instruments, p.Genres = []string{}, []string{}
	json.Unmarshal([]byte(inst), &p.Instruments)
	p.Instruments = prikWords(p.Instruments)
	json.Unmarshal([]byte(genres), &p.Genres)
	p.Person = p.Band == 0
	return p, nil
}

func splitList(s string) []string {
	out := []string{}
	for _, x := range strings.Split(s, ",") {
		if x = strings.TrimSpace(x); x != "" {
			out = append(out, x)
		}
	}
	return out
}

// Account and Member: who placed a post (for the server's checks; never sent).
func (p Post) Account() int64 { return p.acct }
func (p Post) Member() int64  { return p.member }

// Live: not closed and not expired.
func (p Post) Live(now int64) bool { return p.ClosedAt == 0 && p.ExpiresAt > now }

// PostTitle: what a post is called in lists and notices ("Gezocht: bas").
func PostTitle(p Post) string {
	label := map[string]string{"gezocht": "Gezocht", "beschikbaar": "Beschikbaar", "support": "Support of co-headliner", "ruimte": "Ruimte te delen", "teleen": "Te leen", "les": "Les"}[p.Kind]
	what := strings.Join(p.Instruments, ", ")
	if p.Title != "" && (what == "" || (p.Kind != "gezocht" && p.Kind != "beschikbaar")) {
		what = p.Title
	}
	if what == "" {
		return label
	}
	return label + ": " + what
}

// ---------- reading ----------

// postByID loads a post without any viewer check.
func (s *Store) postByID(ctx context.Context, id int64) (Post, error) {
	p, err := scanPost(s.DB.QueryRowContext(ctx, `SELECT `+postCols+` FROM prikbord_posts p LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// owns: viewer v is the owner side of p (a member of its band, or the person).
func owns(p Post, v Member) bool {
	if p.Band != 0 {
		return v.Workspace.ID == p.Band
	}
	return v.Account == p.acct
}

// bandBlockedAny: any band of acct and band ws blocked each other.
func (s *Store) bandBlockedAny(ctx context.Context, acct, ws int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN band_blocks b ON (b.workspace_id = m.workspace_id AND b.blocked_ws = ?2) OR (b.workspace_id = ?2 AND b.blocked_ws = m.workspace_id)
		WHERE m.account_id = ?1 AND m.removed_at IS NULL)`, acct, ws).Scan(&ok)
	return ok
}

// memberOf: acct is an active member of band ws.
func (s *Store) memberOf(ctx context.Context, acct, ws int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL)`, acct, ws).Scan(&ok)
	return ok
}

// cardOn: acct's Muzikantkaart is on.
func (s *Store) cardOn(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM musician_cards WHERE account_id = ? AND shown = 1)`, acct).Scan(&ok)
	return ok
}

// CardOn: acct's Muzikantkaart is on (a person post needs it).
func (s *Store) CardOn(ctx context.Context, acct int64) bool { return s.cardOn(ctx, acct) }

// shownTo: may account acct (speaking from band ws; 0 = any of its bands)
// see live post p as someone other than its owner?
func (s *Store) shownTo(ctx context.Context, p Post, acct, ws int64) bool {
	if !p.Live(s.clock()) || s.ModHidden(ctx, "prikbord", p.ID) {
		return false
	}
	if acct == p.acct || s.BlockedBy(ctx, acct, p.acct) || s.BlockedBy(ctx, p.acct, acct) {
		return false
	}
	var reported bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM reports WHERE kind = 'prikbord' AND target_id = ? AND reporter_account = ?)`, p.ID, acct).Scan(&reported)
	if reported {
		return false
	}
	if p.Band != 0 {
		if s.memberOf(ctx, acct, p.Band) {
			return false // the band's own post: its members see it as theirs
		}
		if ws != 0 {
			bl, _ := s.blocked(ctx, ws, p.Band)
			return !bl
		}
		return !s.bandBlockedAny(ctx, acct, p.Band)
	}
	// A person post: only while the card is on, and never to the person's
	// own bandmates (05 §6.13: a band cannot see its own members looking).
	return s.cardOn(ctx, p.acct) && !s.SharesBand(ctx, acct, p.acct)
}

// PostFilter narrows the board. Empty fields match everything.
type PostFilter struct {
	Kind, Commitment, Instrument, Region, Genre string
}

func (f PostFilter) match(p Post) bool {
	if f.Kind != "" && p.Kind != f.Kind {
		return false
	}
	if f.Commitment != "" && !slices.Contains(p.Commitments, f.Commitment) {
		return false
	}
	if f.Instrument != "" && !slices.Contains(p.Instruments, f.Instrument) && !slices.Contains(p.Instruments, prikWords([]string{f.Instrument})[0]) {
		return false
	}
	if f.Region != "" && p.Region != f.Region {
		return false
	}
	if f.Genre != "" && !slices.ContainsFunc(p.Genres, func(g string) bool { return strings.EqualFold(g, f.Genre) }) {
		return false
	}
	return true
}

// Board: the live posts viewer v may see that match f, newest first (no
// ranking), with the viewer's own state on each.
func (s *Store) Board(ctx context.Context, v Member, f PostFilter) ([]Post, error) {
	return s.BoardSection(ctx, v, f, "")
}

// BoardSection scopes discovery before the result cap. Mixed availability
// belongs in both places. My posts, old links and searches keep one id.
func (s *Store) BoardSection(ctx context.Context, v Member, f PostFilter, section string) ([]Post, error) {
	where := ""
	switch section {
	case "support":
		where = " AND p.kind='support'"
	case "wil-spelen":
		where = ` AND p.kind IN ('gezocht','beschikbaar') AND (instr(p.commitments,'jammen') OR instr(p.commitments,'sessie'))`
	case "prikbord":
		where = ` AND p.kind!='support' AND p.commitments NOT IN ('jammen','sessie','jammen,sessie','sessie,jammen')`
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+postCols+` FROM prikbord_posts p LEFT JOIN workspaces w ON w.id = p.workspace_id
        WHERE p.closed_at IS NULL AND p.expires_at > ?`+where+` ORDER BY p.created_at DESC, p.id DESC LIMIT 400`, s.clock())
	if err != nil {
		return nil, err
	}
	var all []Post
	for rows.Next() {
		p, err := scanPost(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, p)
	}
	rows.Close()
	out := []Post{}
	for _, p := range all {
		if !f.match(p) {
			continue
		}
		if owns(p, v) {
			s.ownerView(ctx, &p)
		} else if s.shownTo(ctx, p, v.Account, v.Workspace.ID) {
			s.viewerState(ctx, &p, v)
		} else {
			continue
		}
		out = append(out, p)
	}
	return out, nil
}

// MyPosts: my band's posts and my own person posts, also closed and expired
// ones (the last 180 days), newest first.
func (s *Store) MyPosts(ctx context.Context, v Member) ([]Post, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+postCols+` FROM prikbord_posts p LEFT JOIN workspaces w ON w.id = p.workspace_id
		WHERE (p.workspace_id = ? OR (p.workspace_id IS NULL AND p.account_id = ?)) AND p.created_at > ? ORDER BY p.closed_at IS NOT NULL, p.created_at DESC LIMIT 100`,
		v.Workspace.ID, v.Account, s.clock()-180*86400)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Post{}
	for rows.Next() {
		p, err := scanPost(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	for i := range out {
		s.ownerView(ctx, &out[i])
	}
	return out, rows.Err()
}

func (s *Store) openReactions(ctx context.Context, post int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM prikbord_reactions r WHERE r.post_id = ? AND r.state = 'open'`, post).Scan(&n)
	return n
}

func (s *Store) ownerView(ctx context.Context, p *Post) {
	p.Mine = true
	if p.Band != 0 {
		p.Open = s.openReactions(ctx, p.ID)
		p.Full = p.Open >= ReactionCap
	}
}

func (s *Store) viewerState(ctx context.Context, p *Post, v Member) {
	if p.Band != 0 {
		p.Full = s.openReactions(ctx, p.ID) >= ReactionCap
		var space, conv sql.NullInt64
		var state string
		if s.DB.QueryRowContext(ctx, `SELECT state, space_id, conv_id FROM prikbord_reactions WHERE post_id = ? AND account_id = ? AND state != 'withdrawn'`, p.ID, v.Account).Scan(&state, &space, &conv) == nil {
			p.Reacted = true
			if state == "accepted" {
				p.Space, p.Conv = space.Int64, s.directFor(ctx, conv.Int64, v.Account)
			}
		}
		return
	}
	var state string
	var space, conv sql.NullInt64
	var mine int64
	if s.DB.QueryRowContext(ctx, `SELECT state, space_id, conv_id, CASE WHEN account_id=? THEN id ELSE 0 END FROM prikbord_interest WHERE post_id = ? AND workspace_id = ? AND state != 'withdrawn'`, v.Account, p.ID, v.Workspace.ID).Scan(&state, &space, &conv, &mine) == nil {
		p.Interested = true
		if state == "mutual" {
			if p.Kind == "beschikbaar" && (slices.Contains(p.Commitments, "jammen") || slices.Contains(p.Commitments, "sessie")) {
				p.Coffee = mine
			}
			p.Mutual, p.Space, p.Conv = true, space.Int64, s.directFor(ctx, conv.Int64, v.Account)
		}
	}
}

// PostFor: one post as viewer v may see it (the owner also when closed or
// expired; others only while it is live and shown to them).
func (s *Store) PostFor(ctx context.Context, v Member, id int64) (Post, error) {
	p, err := s.postByID(ctx, id)
	if err != nil {
		return p, err
	}
	if owns(p, v) {
		s.ownerView(ctx, &p)
		return p, nil
	}
	if !s.shownTo(ctx, p, v.Account, v.Workspace.ID) {
		return Post{}, ErrNotFound
	}
	s.viewerState(ctx, &p, v)
	return p, nil
}

// ---------- placing, renewing, closing ----------

// BandAgeOK: band ws is at least BandAgeDays old; else when it will be (unix s).
func (s *Store) BandAgeOK(ctx context.Context, ws int64) (bool, int64) {
	var created int64
	s.DB.QueryRowContext(ctx, `SELECT created_at FROM workspaces WHERE id = ?`, ws).Scan(&created)
	until := created + BandAgeDays*86400
	return until <= s.clock(), until
}

// CanRecruit lets approved bands and bands with an established full member
// find players immediately. Other kinds of band posts keep the age rule.
func (s *Store) CanRecruit(ctx context.Context, ws int64) bool {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(
		SELECT 1 FROM band_requests WHERE workspace_id=? AND state='used'
		UNION ALL SELECT 1 FROM members m JOIN accounts a ON a.id=m.account_id
		WHERE m.workspace_id=? AND m.removed_at IS NULL AND m.tier='lid'
		AND (a.admin_at IS NOT NULL OR a.probation_off IS NOT NULL OR a.created_at<=?)
	)`, ws, ws, s.clock()-ProbationDays*86400).Scan(&ok)
	return err == nil && ok
}

// CreatePost places a post for v (the server checked who may). A band post
// belongs to v's band; a person post to v's account. Limits: PostsPerDay per
// person (ErrRate), open posts per kind per owner (ErrPostLimit).
func (s *Store) CreatePost(ctx context.Context, v Member, in PostIn) (Post, error) {
	now := s.clock()
	id, err := insertPost(ctx, s.DB, v, in, now, now+PostDays*86400)
	if err != nil {
		return Post{}, err
	}
	p, err := s.postByID(ctx, id)
	if err != nil {
		return p, err
	}
	s.matchSearches(ctx, p)
	s.ownerView(ctx, &p)
	return p, nil
}

// insertPost shares the same limits with a support request on the gig sheet.
func insertPost(ctx context.Context, db queryer, v Member, in PostIn, now, expiry int64) (int64, error) {
	var n int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM prikbord_posts WHERE account_id = ? AND created_at > ?`, v.Account, now-86400).Scan(&n); err != nil {
		return 0, err
	}
	if n >= PostsPerDay {
		return 0, ErrRate
	}
	limit := 1
	if in.Kind == "gezocht" {
		limit = GezochtOpen
	}
	if in.AsBand {
		if err := db.QueryRowContext(ctx, `SELECT count(*) FROM prikbord_posts WHERE workspace_id = ? AND kind = ? AND closed_at IS NULL AND expires_at > ?`, v.Workspace.ID, in.Kind, now).Scan(&n); err != nil {
			return 0, err
		}
	} else {
		if err := db.QueryRowContext(ctx, `SELECT count(*) FROM prikbord_posts WHERE workspace_id IS NULL AND account_id = ? AND kind = ? AND closed_at IS NULL AND expires_at > ?`, v.Account, in.Kind, now).Scan(&n); err != nil {
			return 0, err
		}
	}
	if n >= limit {
		return 0, ErrPostLimit
	}
	inst, _ := json.Marshal(in.Instruments)
	genres, _ := json.Marshal(in.Genres)
	var ws any
	federable := 0
	if in.AsBand {
		ws, federable = v.Workspace.ID, 1 // band posts may travel to peers later; person posts never
	}
	res, err := db.ExecContext(ctx, `INSERT INTO prikbord_posts(kind, workspace_id, account_id, member_id, commitments, instruments_json, region, genres_json, title, body, rhythm, gigs, trial,
		visibility, federable, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'server',?,?,?)`,
		in.Kind, ws, v.Account, nullable(v.ID), strings.Join(in.Commitments, ","), string(inst), in.Region, string(genres), in.Title, in.Text, in.Rhythm, nullable(in.Gigs), in.Trial,
		federable, now, expiry)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// ownedPost loads a post v may manage: a band post of v's band (lid; the
// server checks the tier) or v's own person post.
func (s *Store) ownedPost(ctx context.Context, v Member, id int64) (Post, error) {
	p, err := s.postByID(ctx, id)
	if err != nil || !owns(p, v) {
		return Post{}, ErrNotFound
	}
	return p, nil
}

// UpdatePost changes a live post's fields (not its kind, owner or dates).
func (s *Store) UpdatePost(ctx context.Context, v Member, id int64, in PostIn) (Post, error) {
	p, err := s.ownedPost(ctx, v, id)
	if err != nil {
		return p, err
	}
	if p.ClosedAt != 0 {
		return p, ErrPostClosed
	}
	inst, _ := json.Marshal(in.Instruments)
	genres, _ := json.Marshal(in.Genres)
	if _, err := s.DB.ExecContext(ctx, `UPDATE prikbord_posts SET commitments = ?, instruments_json = ?, region = ?, genres_json = ?, title = ?, body = ?, rhythm = ?, gigs = ?, trial = ? WHERE id = ?`,
		strings.Join(in.Commitments, ","), string(inst), in.Region, string(genres), in.Title, in.Text, in.Rhythm, nullable(in.Gigs), in.Trial, id); err != nil {
		return p, err
	}
	p, err = s.postByID(ctx, id)
	s.ownerView(ctx, &p)
	return p, err
}

// RenewPost gives a post that is not closed another PostDays from now. It
// does not count as new: saved searches never see it again.
func (s *Store) RenewPost(ctx context.Context, v Member, id int64) (Post, error) {
	p, err := s.ownedPost(ctx, v, id)
	if err != nil {
		return p, err
	}
	if p.ClosedAt != 0 {
		return p, ErrPostClosed
	}
	now := s.clock()
	if _, err := s.DB.ExecContext(ctx, `UPDATE prikbord_posts SET expires_at = ?, renewed_at = ? WHERE id = ?`, now+PostDays*86400, now, id); err != nil {
		return p, err
	}
	p, err = s.postByID(ctx, id)
	s.ownerView(ctx, &p)
	return p, err
}

// ClosePost: Gevonden or Niet meer nodig. Open interest on it ends quietly.
func (s *Store) ClosePost(ctx context.Context, v Member, id int64, outcome string) error {
	if outcome != "gevonden" && outcome != "niet-nodig" {
		return ErrBadChoice
	}
	p, err := s.ownedPost(ctx, v, id)
	if err != nil {
		return err
	}
	if p.ClosedAt != 0 {
		return ErrPostClosed
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE prikbord_posts SET closed_at = ?, outcome = ? WHERE id = ?`, s.clock(), outcome, id)
	return err
}

// ---------- reactions (to band posts) ----------

// PostReaction is a reaction as the post's band sees it.
type PostReaction struct {
	Band       int64    `json:"band,omitempty"`
	RegionName string   `json:"region_name,omitempty"`
	Genres     []string `json:"genres,omitempty"`
	ID         int64    `json:"id"`
	Member     int64    `json:"member"` // the reactor's hat (for Blokkeren and Melden)
	Who        string   `json:"who"`    // "Naam · Band"
	Text       string   `json:"text"`
	State      string   `json:"state"` // open | accepted
	Space      int64    `json:"space,omitempty"`
	Conv       int64    `json:"conv,omitempty"`   // accepted as a 1-on-1: its id, for the two people in it only
	Direct     bool     `json:"direct,omitempty"` // accepted as a 1-on-1 (whoever looks)
	At         int64    `json:"at"`
	// Knows: "kent 9 van jullie 40" against the band's active songs
	// (repertoire.go): only when the band opted in, past the thresholds.
	Knows *Knows `json:"knows,omitempty"`
}

// ReactToPost: v reacts to band post id with text. deliver false: stored as
// dropped (a block), answered as sent. ErrFull at the cap,
// ErrConflict when v already reacted, ErrRate past ReactionsPerDay.
func (s *Store) ReactToPost(ctx context.Context, v Member, id int64, text string, deliver bool) error {
	p, err := s.PostFor(ctx, v, id)
	if err != nil || p.Band == 0 || p.Mine {
		return ErrNotFound
	}
	if p.Kind == "support" && (v.Tier != TierLid || v.ID == 0 || s.ProbationUntil(ctx, v.Account) != 0) {
		return ErrForbidden
	}
	if p.Reacted {
		return ErrConflict
	}
	if p.Kind == "support" {
		var sent bool
		if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM prikbord_reactions r JOIN members m ON m.id=r.member_id
            WHERE r.post_id=? AND m.workspace_id=? AND r.state!='withdrawn')`, id, v.Workspace.ID).Scan(&sent); err != nil {
			return err
		}
		if sent {
			return ErrConflict
		}
	}
	if p.Full {
		return ErrFull
	}
	now := s.clock()
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM prikbord_reactions WHERE account_id = ? AND created_at > ?`, v.Account, now-86400).Scan(&n)
	if n >= ReactionsPerDay {
		return ErrRate
	}
	state := "open"
	if !deliver {
		state = "dropped"
	}
	result, err := s.DB.ExecContext(ctx, `INSERT INTO prikbord_reactions(post_id, member_id, account_id, body, state, created_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT(post_id, account_id) DO UPDATE SET member_id = excluded.member_id, body = excluded.body, state = excluded.state, created_at = excluded.created_at, decided_at = NULL, space_id = NULL
		WHERE prikbord_reactions.state = 'withdrawn' AND ?`, id, nullable(v.ID), v.Account, text, state, now, s.ProbationUntil(ctx, v.Account) == 0)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrConflict
	}
	if deliver {
		who := PairLabel(v)
		if p.Kind == "support" {
			who = v.Workspace.Name
		}
		for _, a := range s.HostAccounts(ctx, p.Band) {
			if a != v.Account {
				s.prikNotice(ctx, a, "reaction", who, p)
			}
		}
	}
	return nil
}

// Reactions: the reactions to band post id, for a member of its band. Open
// and accepted only (ignored ones are gone; dropped ones never showed), and
// never from a person the viewer blocked.
func (s *Store) Reactions(ctx context.Context, v Member, id int64) ([]PostReaction, error) {
	p, err := s.ownedPost(ctx, v, id)
	if err != nil || p.Band == 0 {
		return nil, ErrNotFound
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, coalesce(r.member_id, 0), coalesce(CASE WHEN m.tier IN ('lid', 'invaller') THEN m.display_name || ' · ' || w.name ELSE m.display_name END, ''), r.body, r.state, coalesce(r.space_id, 0), coalesce(r.conv_id, 0), r.created_at, r.account_id, coalesce(w.id,0),coalesce(w.name,'')
        FROM prikbord_reactions r LEFT JOIN members m ON m.id = r.member_id LEFT JOIN workspaces w ON w.id = m.workspace_id
		WHERE r.post_id = ? AND r.state IN ('open', 'accepted') ORDER BY r.id`, id)
	if err != nil {
		return nil, err
	}
	type row struct {
		PostReaction
		acct int64
	}
	var all []row
	for rows.Next() {
		var x row
		var ws int64
		var band string
		if err := rows.Scan(&x.ID, &x.Member, &x.Who, &x.Text, &x.State, &x.Space, &x.Conv, &x.At, &x.acct, &ws, &band); err != nil {
			rows.Close()
			return nil, err
		}
		if p.Kind == "support" && ws != 0 {
			x.Band, x.Who = ws, band
		}
		all = append(all, x)
	}
	rows.Close()
	out := []PostReaction{}
	var rep *RepAsk
	if len(all) > 0 {
		rep = s.RepertoireActive(ctx, v)
	}
	for _, x := range all {
		if s.BlockedBy(ctx, v.Account, x.acct) {
			continue
		}
		if x.Who == "" { // reacted as the person, in no band: their name alone
			x.Who = s.PersonOf(ctx, x.acct).DisplayName
		}
		if p.Kind != "support" {
			x.Knows = rep.Knows(ctx, x.acct)
		}
		x.Direct = x.Conv != 0
		x.Conv = s.directFor(ctx, x.Conv, v.Account)
		out = append(out, x.PostReaction)
	}
	return out, nil
}

// DecideReaction: a lid of the post's band accepts (openPair with the lid's
// choice: a 1-on-1 between the lid and the reactor, or a space between the
// two bands; the reaction is its first message, recorded as an accepted
// contact request) or ignores it (silent; frees a slot).
func (s *Store) DecideReaction(ctx context.Context, v Member, id int64, action, mode string) (Pair, error) {
	var post, member, acct int64
	var state, body string
	if err := s.DB.QueryRowContext(ctx, `SELECT post_id, coalesce(member_id, 0), account_id, state, body FROM prikbord_reactions WHERE id = ?`, id).Scan(&post, &member, &acct, &state, &body); err != nil {
		return Pair{}, ErrNotFound
	}
	p, err := s.ownedPost(ctx, v, post)
	if err != nil || p.Band == 0 || state == "dropped" || state == "withdrawn" {
		return Pair{}, ErrNotFound
	}
	if state != "open" {
		return Pair{}, ErrConflict
	}
	now := s.clock()
	switch action {
	case "ignore":
		_, err := s.DB.ExecContext(ctx, `UPDATE prikbord_reactions SET state = 'ignored', decided_at = ? WHERE id = ? AND state = 'open'`, now, id)
		return Pair{}, err
	case "accept":
	default:
		return Pair{}, ErrBadChoice
	}
	// member 0: the reactor wrote as the person, without a band (or left
	// that band meanwhile): fine while they have a home (pairSide).
	if p.Kind == "support" {
		from, ok := s.liveMember(ctx, member)
		if !ok || !Full(from.Tier) || from.Account != acct {
			return Pair{}, ErrNotFound
		}
		mode = PairBands
	}
	pr, err := s.openPairPeople(ctx, member, acct, v.ID, v.Account, body, mode)
	if err != nil {
		return Pair{}, err
	}
	s.DB.ExecContext(ctx, `INSERT INTO contact_requests(from_member, from_account, to_member, to_account, body, state, space_id, conv_id, created_at, decided_at) VALUES (?,?,?,?,?,'accepted',?,?,?,?)`,
		nullable(member), acct, v.ID, v.Account, body, nullable(pr.Space), nullable(pr.directConv()), now, now)
	if _, err := s.DB.ExecContext(ctx, `UPDATE prikbord_reactions SET state = 'accepted', decided_at = ?, space_id = ?, conv_id = ? WHERE id = ?`, now, nullable(pr.Space), nullable(pr.directConv()), id); err != nil {
		return Pair{}, err
	}
	s.prikNotice(ctx, acct, "accepted", p.BandName, p)
	return pr, nil
}

// WithdrawReaction: the reactor takes theirs back (it frees a slot).
func (s *Store) WithdrawReaction(ctx context.Context, v Member, post int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE prikbord_reactions SET state = 'withdrawn', decided_at = ? WHERE post_id = ? AND account_id = ? AND state IN ('open', 'ignored', 'dropped')`, s.clock(), post, v.Account)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- Interesse (bands on person posts) ----------

// Interest is a band's Interesse as the person sees it: anonymous until
// mutual (then Band and Who name them).
type Interest struct {
	ID         int64    `json:"id"`
	State      string   `json:"state"` // open | mutual
	Region     string   `json:"region,omitempty"`
	RegionName string   `json:"region_name,omitempty"` // filled by the server
	Genres     []string `json:"genres"`
	About      *Post    `json:"about,omitempty"` // one of that band's posts, without its name
	Band       string   `json:"band,omitempty"`  // mutual only
	Who        string   `json:"who,omitempty"`   // mutual only: "Naam · Band" who tapped
	Space      int64    `json:"space,omitempty"`
	Conv       int64    `json:"conv,omitempty"` // mutual as a 1-on-1 (gesprekken.go)
	At         int64    `json:"at"`
}

// ShowInterest: v's band taps Interesse on person post id, optionally
// pointing at one of its own live posts (about). deliver false: stored as
// dropped, answered as sent. ErrConflict: this band already showed interest
// in this person within pairQuiet (or on this post); ErrRate past
// InterestPerDay.
func (s *Store) ShowInterest(ctx context.Context, v Member, id, about int64, deliver bool) error {
	p, err := s.PostFor(ctx, v, id)
	if err != nil || p.Band != 0 || p.Mine {
		return ErrNotFound
	}
	if p.Interested {
		return ErrConflict
	}
	now := s.clock()
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM prikbord_interest WHERE account_id = ? AND created_at > ?`, v.Account, now-86400).Scan(&n)
	if n >= InterestPerDay {
		return ErrRate
	}
	var recent bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM prikbord_interest WHERE workspace_id = ? AND to_account = ? AND state != 'mutual' AND created_at > ?)`, v.Workspace.ID, p.acct, now-pairQuiet).Scan(&recent)
	if recent {
		return ErrConflict // a 30-day pause per pair after an unanswered interest
	}
	if about != 0 {
		a, err := s.postByID(ctx, about)
		if err != nil || a.Band != v.Workspace.ID || !a.Live(now) {
			return ErrBadChoice
		}
	}
	state := "open"
	if !deliver {
		state = "dropped"
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO prikbord_interest(post_id, workspace_id, member_id, account_id, to_account, about_post, state, created_at) VALUES (?,?,?,?,?,?,?,?)
		ON CONFLICT(post_id, workspace_id) DO UPDATE SET member_id = excluded.member_id, account_id = excluded.account_id, about_post = excluded.about_post, state = excluded.state, created_at = excluded.created_at
		WHERE prikbord_interest.state = 'withdrawn'`, id, v.Workspace.ID, v.ID, v.Account, p.acct, nullable(about), state, now); err != nil {
		return err
	}
	if deliver {
		s.prikNotice(ctx, p.acct, "interest", "", p)
	}
	return nil
}

// WithdrawInterest: v's band takes its open interest back (the person never
// learns it was there or that it went; the pair pause still holds).
func (s *Store) WithdrawInterest(ctx context.Context, v Member, post int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE prikbord_interest SET state = 'withdrawn' WHERE post_id = ? AND workspace_id = ? AND state IN ('open', 'dropped')`, post, v.Workspace.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Interests: the interest in person post id, for its owner. Open ones are
// anonymous; a band or person the owner blocked, or that blocked the owner,
// never shows.
func (s *Store) Interests(ctx context.Context, v Member, id int64) ([]Interest, error) {
	p, err := s.ownedPost(ctx, v, id)
	if err != nil || p.Band != 0 {
		return nil, ErrNotFound
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT i.id, i.state, i.workspace_id, w.name, coalesce(m.display_name || ' · ' || w.name, ''), i.account_id, coalesce(i.about_post, 0), coalesce(i.space_id, 0), coalesce(i.conv_id, 0), i.created_at
		FROM prikbord_interest i JOIN workspaces w ON w.id = i.workspace_id LEFT JOIN members m ON m.id = i.member_id
		WHERE i.post_id = ? AND i.state IN ('open', 'mutual') ORDER BY i.id`, id)
	if err != nil {
		return nil, err
	}
	type row struct {
		Interest
		ws, acct, about int64
	}
	var all []row
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.ID, &x.State, &x.ws, &x.Band, &x.Who, &x.acct, &x.about, &x.Space, &x.Conv, &x.At); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, x)
	}
	rows.Close()
	out := []Interest{}
	for _, x := range all {
		if s.BlockedBy(ctx, v.Account, x.acct) || s.BlockedBy(ctx, x.acct, v.Account) || s.bandBlockedAny(ctx, v.Account, x.ws) {
			continue
		}
		it := x.Interest
		pg, _ := s.BandPageOf(ctx, x.ws)
		it.Region, it.Genres = pg.Region, pg.Genres
		if it.Genres == nil {
			it.Genres = []string{}
		}
		if x.about != 0 {
			if a, err := s.postByID(ctx, x.about); err == nil && a.Live(s.clock()) {
				a.Band, a.BandName = 0, "" // no name until mutual
				it.About = &a
			}
		}
		it.Conv = s.directFor(ctx, it.Conv, v.Account)
		if it.State != "mutual" {
			it.Band, it.Who, it.Space, it.Conv = "", "", 0, 0
		} else if it.About != nil {
			it.About.Band, it.About.BandName = x.ws, x.Band
		}
		out = append(out, it)
	}
	return out, nil
}

// AnswerInterest: the person taps Interesse back on interest id, speaking
// from their member hat (one of their bands). Now it is mutual: openPair with
// the person's choice opens a 1-on-1 with the band member who tapped
// Interesse, or a space between the two bands (the band's first message,
// recorded as an accepted contact request), and both sides see names.
func (s *Store) AnswerInterest(ctx context.Context, v Member, id, hat int64, mode string) (Pair, error) {
	var post, ws, member, acct, to int64
	var state string
	if err := s.DB.QueryRowContext(ctx, `SELECT post_id, workspace_id, coalesce(member_id, 0), account_id, to_account, state FROM prikbord_interest WHERE id = ?`, id).
		Scan(&post, &ws, &member, &acct, &to, &state); err != nil || to != v.Account || (state != "open" && state != "mutual") {
		return Pair{}, ErrNotFound
	}
	p, err := s.ownedPost(ctx, v, post)
	if err != nil || p.Band != 0 {
		return Pair{}, ErrNotFound
	}
	if state == "mutual" {
		return Pair{}, ErrConflict
	}
	if !p.Live(s.clock()) {
		return Pair{}, ErrPostClosed
	}
	if s.BlockedBy(ctx, v.Account, acct) || s.BlockedBy(ctx, acct, v.Account) || member == 0 {
		return Pair{}, ErrNotFound
	}
	if hat == 0 {
		hat = v.ID // 0 in no band: the person themselves (pairSide)
	}
	if hat != 0 {
		var ok bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND account_id = ? AND removed_at IS NULL AND tier != 'wacht')`, hat, v.Account).Scan(&ok)
		if !ok {
			return Pair{}, ErrBadChoice
		}
	}
	body := "Hoi! We hebben elkaar gevonden via het prikbord (" + PostTitle(p) + ")."
	pr, err := s.openPairPeople(ctx, member, acct, hat, v.Account, body, mode)
	if err != nil {
		return Pair{}, err
	}
	now := s.clock()
	s.DB.ExecContext(ctx, `INSERT INTO contact_requests(from_member, from_account, to_member, to_account, body, state, space_id, conv_id, created_at, decided_at) VALUES (?,?,?,?,?,'accepted',?,?,?,?)`,
		member, acct, nullable(hat), v.Account, body, nullable(pr.Space), nullable(pr.directConv()), now, now)
	if _, err := s.DB.ExecContext(ctx, `UPDATE prikbord_interest SET state = 'mutual', mutual_at = ?, space_id = ?, conv_id = ? WHERE id = ?`, now, nullable(pr.Space), nullable(pr.directConv()), id); err != nil {
		return Pair{}, err
	}
	var bandName string
	s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, ws).Scan(&bandName)
	s.prikNotice(ctx, v.Account, "mutual", bandName, p)
	c, _ := s.Card(ctx, v.Account)
	for _, a := range s.HostAccounts(ctx, ws) {
		if a != v.Account {
			s.prikNotice(ctx, a, "mutual", c.Name, p)
		}
	}
	return pr, nil
}

// ---------- saved searches ----------

// Search is a saved search (private to its owner).
type Search struct {
	ID         int64  `json:"id"`
	Kind       string `json:"kind"`
	Commitment string `json:"commitment"`
	Instrument string `json:"instrument"`
	Region     string `json:"region"`
	RegionName string `json:"region_name,omitempty"` // filled by the server
	Genre      string `json:"genre"`
	Paused     bool   `json:"paused"`
	CreatedAt  int64  `json:"created_at"`
}

func (x Search) filter() PostFilter {
	return PostFilter{Kind: x.Kind, Commitment: x.Commitment, Instrument: x.Instrument, Region: x.Region, Genre: x.Genre}
}

// Searches: acct's saved searches.
func (s *Store) Searches(ctx context.Context, acct int64) ([]Search, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, kind, commitment, instrument, region, genre, paused, created_at FROM prikbord_searches WHERE account_id = ? ORDER BY id`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Search{}
	for rows.Next() {
		var x Search
		if err := rows.Scan(&x.ID, &x.Kind, &x.Commitment, &x.Instrument, &x.Region, &x.Genre, &x.Paused, &x.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// SaveSearch adds one (at most SearchesMax: ErrPostLimit; the same filters
// twice: ErrConflict).
func (s *Store) SaveSearch(ctx context.Context, acct int64, x Search) (Search, error) {
	have, err := s.Searches(ctx, acct)
	if err != nil {
		return x, err
	}
	if len(have) >= SearchesMax {
		return x, ErrPostLimit
	}
	for _, h := range have {
		if h.filter() == x.filter() {
			return h, ErrConflict
		}
	}
	x.CreatedAt = s.clock()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO prikbord_searches(account_id, kind, commitment, instrument, region, genre, created_at) VALUES (?,?,?,?,?,?,?)`,
		acct, x.Kind, x.Commitment, x.Instrument, x.Region, x.Genre, x.CreatedAt)
	if err != nil {
		return x, err
	}
	x.ID, _ = res.LastInsertId()
	return x, nil
}

// PauseSearch pauses or resumes one of acct's searches.
func (s *Store) PauseSearch(ctx context.Context, acct, id int64, paused bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE prikbord_searches SET paused = ? WHERE id = ? AND account_id = ?`, paused, id, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteSearch removes one of acct's searches.
func (s *Store) DeleteSearch(ctx context.Context, acct, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM prikbord_searches WHERE id = ? AND account_id = ?`, id, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// matchSearches: a new post meets the saved searches made before it. Each
// person whose unpaused search matches, and who may see the post (lid or
// invaller somewhere, the post shown to them), gets one quiet notice.
func (s *Store) matchSearches(ctx context.Context, p Post) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, account_id, kind, commitment, instrument, region, genre FROM prikbord_searches WHERE paused = 0 AND created_at <= ? AND account_id != ?`, p.CreatedAt, p.acct)
	if err != nil {
		return
	}
	type hit struct {
		acct int64
		f    PostFilter
	}
	var hits []hit
	for rows.Next() {
		var id, acct int64
		var f PostFilter
		if rows.Scan(&id, &acct, &f.Kind, &f.Commitment, &f.Instrument, &f.Region, &f.Genre) == nil && f.match(p) {
			hits = append(hits, hit{acct, f})
		}
	}
	rows.Close()
	done := map[int64]bool{}
	for _, h := range hits {
		if done[h.acct] {
			continue
		}
		done[h.acct] = true
		var player bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))`, h.acct).Scan(&player)
		if !player || !s.shownTo(ctx, p, h.acct, 0) {
			continue
		}
		s.prikNotice(ctx, h.acct, "match", p.BandName, p)
	}
}

// ---------- notices ----------

// prikNotice records a bell notice (scene_notices kind prikbord) for acct
// about post p. label: who (a reaction's "Naam · Band", a band name, a card
// name; "" when it must stay anonymous); day carries the post's title.
func (s *Store) prikNotice(ctx context.Context, acct int64, what, label string, p Post) {
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, post_id, band_name, day, what, created_at) VALUES (?,?,?,?,?,?,?)`,
		acct, "prikbord", p.ID, label, PostTitle(p), what, nowMS()); err == nil {
		s.noticed(acct, 0, 0)
	}
}

// prikMatchesSince: acct's saved-search matches since ms (for the weekly digest).
func (s *Store) prikMatchesSince(ctx context.Context, acct, ms int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM scene_notices WHERE account_id = ? AND kind = 'prikbord' AND what = 'match' AND created_at > ?`, acct, ms).Scan(&n)
	return n
}

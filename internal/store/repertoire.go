package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

// Repertoire answers (DESIGN §10.12, UX §4y, docs/DISCOVERY.md §2 item 4,
// Decision 2, docs/discovery/06 §2.4): a band sees what fraction of a song
// list a candidate knows ("kent 9 van de 14"), never which songs.
//
//   - Opt-in per band (Bandinstellingen, a lid): "Overlap tonen bij
//     invallers, prikbord en jams". Off by default. On, the band's song
//     titles plus artists are compared on this server, normalised (case,
//     accents, punctuation, a leading "The", bracketed suffixes like
//     "(Live)", "feat. …"); never lyrics, chords or sheets. Only a band
//     that opted in sees fractions, and only songs of bands that opted in
//     count as known.
//   - A person's repertoire: the songs of the bands they play in as lid or
//     invaller (opted in, not the asking band, not a band either side
//     blocked), plus their own private list "Nummers die ik ken" (tunebook).
//   - Originals never match outside their band: a song without an artist, or
//     with the band's own name as artist, has no key.
//   - The comparison list: a planner event's setlist, else the band's active
//     songs (not archived, not a suggestie, not a version). It must hold at
//     least RepertoireMinList songs and the overlap must be at least
//     RepertoireMinOverlap; otherwise there is no answer at all (not "0").
//   - Only the number. The denominator is the asking band's own list.
//   - Computed on demand; no result is stored. Under-16s are never compared.
//   - Probing limits: every list (a band's songs, a person's own list) is
//     compared as a snapshot retaken at most once per RepertoireRefresh, so
//     a change counts only from the next day; and a band is answered for at
//     most RepertoireListsPerDay different comparison lists in 24 hours.

const (
	RepertoireMinList     = 8         // songs in the comparison list
	RepertoireMinOverlap  = 3         // known songs before anything shows
	RepertoireRefresh     = 24 * 3600 // seconds between two snapshots of one list
	RepertoireListsPerDay = 5         // different comparison lists a band is answered for per 24 hours
	TunebookMax           = 500       // songs on a person's own list
	TuneFieldMax          = 120       // runes in a title or artist
)

// ---------- normalisation ----------

var fold = map[rune]string{
	'à': "a", 'á': "a", 'â': "a", 'ã': "a", 'ä': "a", 'å': "a", 'ā': "a", 'ă': "a", 'ą': "a",
	'ç': "c", 'ć': "c", 'č': "c", 'ď': "d", 'đ': "d",
	'è': "e", 'é': "e", 'ê': "e", 'ë': "e", 'ē': "e", 'ė': "e", 'ę': "e", 'ě': "e",
	'ì': "i", 'í': "i", 'î': "i", 'ï': "i", 'ī': "i", 'į': "i", 'ı': "i",
	'ñ': "n", 'ń': "n", 'ň': "n", 'ł': "l", 'ľ': "l",
	'ò': "o", 'ó': "o", 'ô': "o", 'õ': "o", 'ö': "o", 'ø': "o", 'ō': "o", 'ő': "o",
	'ŕ': "r", 'ř': "r", 'ś': "s", 'š': "s", 'ş': "s", 'ß': "ss", 'ť': "t", 'ţ': "t",
	'ù': "u", 'ú': "u", 'û': "u", 'ü': "u", 'ū': "u", 'ů': "u", 'ű': "u", 'ų': "u",
	'ý': "y", 'ÿ': "y", 'ź': "z", 'ż': "z", 'ž': "z",
	'æ': "ae", 'œ': "oe", 'þ': "th", 'ð': "d", 'ĳ': "ij",
}

// normPart normalises a title or an artist for matching.
func normPart(s string, artist bool) string {
	s = strings.ToLower(s)
	// Bracketed additions: "(Live)", "[Remastered 2011]".
	var b strings.Builder
	depth := 0
	for _, r := range s {
		switch r {
		case '(', '[', '{':
			depth++
			continue
		case ')', ']', '}':
			if depth > 0 {
				depth--
			}
			continue
		}
		if depth > 0 {
			continue
		}
		switch {
		case r == '\'' || r == '’' || r == '‘' || r == '`' || r == '´' || r == '.':
			// "Don't" = "Dont", "R.E.M." = "REM"
		case r == '&' || r == '+':
			b.WriteString(" and ")
		case fold[r] != "":
			b.WriteString(fold[r])
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		default:
			b.WriteByte(' ')
		}
	}
	words := strings.Fields(b.String())
	if artist {
		for i, w := range words {
			if i > 0 && (w == "feat" || w == "ft" || w == "featuring") {
				words = words[:i]
				break
			}
		}
	}
	if len(words) > 1 && words[0] == "the" {
		words = words[1:]
	}
	return strings.Join(words, " ")
}

// cutSuffix drops a version tail from a title: "Song - Live", "Song -
// Remastered 2009", "Song – Radio Edit".
func cutSuffix(title string) string {
	for _, sep := range []string{" - ", " – ", " — "} {
		i := strings.LastIndex(title, sep)
		if i <= 0 {
			continue
		}
		tail := strings.ToLower(strings.TrimSpace(title[i+len(sep):]))
		if strings.Contains(tail, "remaster") {
			return title[:i]
		}
		for _, w := range []string{"live", "radio edit", "single version", "album version", "mono", "stereo", "acoustic", "akoestisch", "demo"} {
			if strings.HasPrefix(tail, w) {
				return title[:i]
			}
		}
	}
	return title
}

// SongKey: the normalised "title|artist" two songs match on; "" when either
// part is empty (a song without an artist never matches).
func SongKey(title, artist string) string {
	t, a := normPart(cutSuffix(title), false), normPart(artist, true)
	if t == "" || a == "" {
		return ""
	}
	return t + "|" + a
}

// bandSongKey: a band's song's key; "" for an original (no artist, or the
// band's own name as artist): originals never match outside their band.
func bandSongKey(title, artist, band string) string {
	if a := normPart(artist, true); a == "" || a == normPart(band, true) {
		return ""
	}
	return SongKey(title, artist)
}

// ---------- the band setting ----------

// RepertoireOn: band ws opted in.
func (s *Store) RepertoireOn(ctx context.Context, ws int64) bool {
	var on bool
	s.DB.QueryRowContext(ctx, `SELECT repertoire FROM workspaces WHERE id = ?`, ws).Scan(&on)
	return on
}

// SetRepertoire switches band ws's opt-in. Off deletes the snapshot at once
// (but keeps its time: switching back on does not take a fresh one sooner).
func (s *Store) SetRepertoire(ctx context.Context, ws int64, on bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET repertoire = ? WHERE id = ?`, on, ws); err != nil {
			return err
		}
		if !on {
			_, err := tx.ExecContext(ctx, `DELETE FROM repertoire_band WHERE workspace_id = ?`, ws)
			return err
		}
		return nil
	})
}

// RepertoireInfo is what Bandinstellingen shows about the band's own list.
type RepertoireInfo struct {
	On        bool  `json:"on"`
	Songs     int   `json:"songs"`              // active songs in the snapshot
	Originals int   `json:"originals"`          // of which originals (never compared)
	TakenAt   int64 `json:"taken_at,omitempty"` // unix s: the snapshot comparisons use now
	Next      int64 `json:"next,omitempty"`     // unix s: changes count from then
	MinList   int   `json:"min_list"`
	MinShown  int   `json:"min_shown"`
	PerDay    int   `json:"per_day"`
}

func (s *Store) RepertoireInfoOf(ctx context.Context, ws int64) RepertoireInfo {
	in := RepertoireInfo{On: s.RepertoireOn(ctx, ws), MinList: RepertoireMinList, MinShown: RepertoireMinOverlap, PerDay: RepertoireListsPerDay}
	if !in.On {
		return in
	}
	for _, r := range s.bandSnap(ctx, ws) {
		if r.active {
			in.Songs++
			if r.key == "" {
				in.Originals++
			}
		}
	}
	s.DB.QueryRowContext(ctx, `SELECT repertoire_at FROM workspaces WHERE id = ?`, ws).Scan(&in.TakenAt)
	if in.TakenAt > 0 {
		in.Next = in.TakenAt + RepertoireRefresh
	}
	return in
}

// ---------- snapshots ----------

type snapRow struct {
	key    string
	active bool
}

// bandSnap: band ws's songs as comparisons see them (nil when not opted
// in), retaking the snapshot when it is older than RepertoireRefresh.
func (s *Store) bandSnap(ctx context.Context, ws int64) map[int64]snapRow {
	var on bool
	var at int64
	var name string
	if err := s.DB.QueryRowContext(ctx, `SELECT repertoire, repertoire_at, name FROM workspaces WHERE id = ?`, ws).Scan(&on, &at, &name); err != nil || !on {
		return nil
	}
	if now := s.clock(); now-at >= RepertoireRefresh {
		s.tx(ctx, func(tx *sql.Tx) error {
			res, err := tx.ExecContext(ctx, `UPDATE workspaces SET repertoire_at = ? WHERE id = ? AND repertoire_at = ?`, now, ws, at)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil // someone else just took it
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM repertoire_band WHERE workspace_id = ?`, ws); err != nil {
				return err
			}
			rows, err := tx.QueryContext(ctx, `SELECT id, title, artist, archived_at IS NULL FROM songs
				WHERE workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL AND status != 'suggestie'`, ws)
			if err != nil {
				return err
			}
			type song struct {
				id            int64
				title, artist string
				active        bool
			}
			var all []song
			for rows.Next() {
				var x song
				if err := rows.Scan(&x.id, &x.title, &x.artist, &x.active); err != nil {
					rows.Close()
					return err
				}
				all = append(all, x)
			}
			rows.Close()
			for _, x := range all {
				if _, err := tx.ExecContext(ctx, `INSERT INTO repertoire_band(workspace_id, song_id, song_key, active) VALUES (?,?,?,?)`, ws, x.id, bandSongKey(x.title, x.artist, name), x.active); err != nil {
					return err
				}
			}
			return nil
		})
	}
	out := map[int64]snapRow{}
	rows, err := s.DB.QueryContext(ctx, `SELECT song_id, song_key, active FROM repertoire_band WHERE workspace_id = ?`, ws)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var r snapRow
		rows.Scan(&id, &r.key, &r.active)
		out[id] = r
	}
	return out
}

// tuneSnap: the keys of acct's own list as comparisons see them, retaken
// when older than RepertoireRefresh.
func (s *Store) tuneSnap(ctx context.Context, acct int64) map[string]bool {
	now := s.clock()
	var at int64
	err := s.DB.QueryRowContext(ctx, `SELECT taken_at FROM tunebook_snap_at WHERE account_id = ?`, acct).Scan(&at)
	if err != nil || now-at >= RepertoireRefresh {
		s.tx(ctx, func(tx *sql.Tx) error {
			var res sql.Result
			var err2 error
			if err != nil {
				res, err2 = tx.ExecContext(ctx, `INSERT INTO tunebook_snap_at(account_id, taken_at) VALUES (?, ?) ON CONFLICT DO NOTHING`, acct, now)
			} else {
				res, err2 = tx.ExecContext(ctx, `UPDATE tunebook_snap_at SET taken_at = ? WHERE account_id = ? AND taken_at = ?`, now, acct, at)
			}
			if err2 != nil {
				return err2
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM tunebook_snap WHERE account_id = ?`, acct); err != nil {
				return err
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO tunebook_snap(account_id, song_key) SELECT account_id, song_key FROM tunebook WHERE account_id = ?`, acct)
			return err
		})
	}
	out := map[string]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT song_key FROM tunebook_snap WHERE account_id = ?`, acct)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		rows.Scan(&k)
		out[k] = true
	}
	return out
}

// comparisonBands loads each eligible band once per comparison, even if it
// contributes songs to both the musician's list and the jam.
func (s *Store) comparisonBands(ctx context.Context, host int64) func(int64) map[int64]snapRow {
	snapshots := map[int64]map[int64]snapRow{}
	return func(ws int64) map[int64]snapRow {
		if _, ok := snapshots[ws]; !ok {
			blocked, err := s.blocked(ctx, host, ws)
			if err != nil || blocked {
				snapshots[ws] = nil
			} else {
				snapshots[ws] = s.bandSnap(ctx, ws)
			}
		}
		return snapshots[ws]
	}
}

// knownKeys excludes the asking band when answering about a candidate.
// A musician asking about themselves at a jam can count their own band.
func (s *Store) knownKeys(ctx context.Context, acct, exclude int64, snapshot func(int64) map[int64]snapRow) map[string]bool {
	ms, err := s.AccountMembers(ctx, acct)
	if err != nil {
		return nil
	}
	known := s.tuneSnap(ctx, acct)
	for _, m := range ms {
		if !Full(m.Tier) || m.Workspace.ID == exclude {
			continue
		}
		for _, r := range snapshot(m.Workspace.ID) {
			if r.key != "" {
				known[r.key] = true
			}
		}
	}
	return known
}

// ---------- asking ----------

// RepAsk is one comparison list of an asking band, ready to answer about
// candidates (nil: this band gets no answers here).
type RepAsk struct {
	s       *Store
	ws      int64
	ids     []int64
	keys    map[int64]snapRow
	checked bool
	allowed bool
}

// repertoireAsk: band v.Workspace asks about list ids. nil when the band
// did not opt in, is younger than BandAgeDays, v is not a lid or invaller
// (or is under 16), or the list is shorter than RepertoireMinList.
func (s *Store) repertoireAsk(ctx context.Context, v Member, ids []int64) *RepAsk {
	ws := v.Workspace.ID
	if len(ids) < RepertoireMinList || !s.RepertoireOn(ctx, ws) || s.MinorAccount(ctx, v.Account) {
		return nil
	}
	if ok, _ := s.BandAgeOK(ctx, ws); !ok {
		return nil
	}
	tier := v.Tier
	if tier == "" {
		tier, _ = s.MemberTier(ctx, v)
	}
	if !Full(tier) {
		return nil
	}
	return &RepAsk{s: s, ws: ws, ids: ids, keys: s.bandSnap(ctx, ws)}
}

// RepertoireActive: band v's active songs as a comparison list ("kent 9
// van jullie 40": the prikbord and samen spelen).
func (s *Store) RepertoireActive(ctx context.Context, v Member) *RepAsk {
	if !s.RepertoireOn(ctx, v.Workspace.ID) {
		return nil
	}
	var ids []int64
	for id, r := range s.bandSnap(ctx, v.Workspace.ID) {
		if r.active {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return s.repertoireAsk(ctx, v, ids)
}

// RepertoireEvent: the setlist linked to planner event ev of v's band, or,
// without one (or an empty one), the band's active songs.
func (s *Store) RepertoireEvent(ctx context.Context, v Member, ev int64) *RepAsk {
	if !s.RepertoireOn(ctx, v.Workspace.ID) {
		return nil
	}
	var body sql.NullString
	s.DB.QueryRowContext(ctx, `SELECT l.body_json FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.id = ? AND e.workspace_id = ?`, ev, v.Workspace.ID).Scan(&body)
	ids := []int64{}
	for _, id := range setlistSongs(body.String) {
		var ok bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL)`, id, v.Workspace.ID).Scan(&ok)
		if ok && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return s.RepertoireActive(ctx, v)
	}
	slices.Sort(ids)
	return s.repertoireAsk(ctx, v, ids)
}

// listOK: the probing limit on comparison lists, checked (and recorded)
// the first time this ask answers about someone.
func (a *RepAsk) listOK(ctx context.Context) bool {
	if a.checked {
		return a.allowed
	}
	a.checked = true
	parts := make([]string, len(a.ids))
	for i, id := range a.ids {
		parts[i] = strconv.FormatInt(id, 10)
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, ",")))
	h := hex.EncodeToString(sum[:12])
	now := a.s.clock()
	a.s.DB.ExecContext(ctx, `DELETE FROM repertoire_lists WHERE at <= ?`, now-86400)
	var seen bool
	a.s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM repertoire_lists WHERE workspace_id = ? AND hash = ?)`, a.ws, h).Scan(&seen)
	if !seen {
		var n int
		a.s.DB.QueryRowContext(ctx, `SELECT count(*) FROM repertoire_lists WHERE workspace_id = ?`, a.ws).Scan(&n)
		if n >= RepertoireListsPerDay {
			return false
		}
		a.s.DB.ExecContext(ctx, `INSERT INTO repertoire_lists(workspace_id, hash, at) VALUES (?,?,?) ON CONFLICT DO NOTHING`, a.ws, h, now)
	}
	a.allowed = true
	return true
}

// Knows: how many songs of the list acct knows (nil below the thresholds,
// for someone under 16, or past the probing limit).
func (a *RepAsk) Knows(ctx context.Context, acct int64) *Knows {
	if a == nil || acct == 0 || a.s.MinorAccount(ctx, acct) {
		return nil
	}
	known := a.s.knownKeys(ctx, acct, a.ws, a.s.comparisonBands(ctx, a.ws))
	if len(known) < RepertoireMinOverlap {
		return nil
	}
	n := 0
	for _, id := range a.ids {
		if k := a.keys[id].key; k != "" && known[k] {
			n++
		}
	}
	if n < RepertoireMinOverlap || !a.listOK(ctx) {
		return nil
	}
	return &Knows{Known: n, Of: len(a.ids)}
}

// setlistSongs: the song ids of a setlist body, in order.
func setlistSongs(body string) []int64 {
	var b struct {
		Items []struct {
			Song int64 `json:"song"`
		} `json:"items"`
	}
	json.Unmarshal([]byte(body), &b)
	var out []int64
	for _, it := range b.Items {
		if it.Song > 0 {
			out = append(out, it.Song)
		}
	}
	return out
}

// ---------- a person's own list (Nummers die ik ken) ----------

// Tune is one song on a person's own list.
type Tune struct {
	ID     int64  `json:"id"`
	Title  string `json:"title"`
	Artist string `json:"artist"`
	At     int64  `json:"at"`
}

// TuneIn is a song to add.
type TuneIn struct {
	Title  string `json:"title"`
	Artist string `json:"artist"`
}

// Tunebook: acct's own list, newest first.
func (s *Store) Tunebook(ctx context.Context, acct int64) ([]Tune, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, title, artist, created_at FROM tunebook WHERE account_id = ? ORDER BY id DESC`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Tune{}
	for rows.Next() {
		var t Tune
		if err := rows.Scan(&t.ID, &t.Title, &t.Artist, &t.At); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// TunebookState: whether changes wait for the next snapshot, and from when
// they count (unix s; 0 when nothing waits).
func (s *Store) TunebookState(ctx context.Context, acct int64) (pending bool, from int64) {
	var at int64
	if err := s.DB.QueryRowContext(ctx, `SELECT taken_at FROM tunebook_snap_at WHERE account_id = ?`, acct).Scan(&at); err != nil {
		return false, 0 // never compared yet: the first comparison takes the list as it is
	}
	var diff bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM tunebook t WHERE t.account_id = ?1 AND NOT EXISTS(SELECT 1 FROM tunebook_snap x WHERE x.account_id = ?1 AND x.song_key = t.song_key))
		OR EXISTS(SELECT 1 FROM tunebook_snap x WHERE x.account_id = ?1 AND NOT EXISTS(SELECT 1 FROM tunebook t WHERE t.account_id = ?1 AND t.song_key = x.song_key))`, acct).Scan(&diff)
	if !diff {
		return false, 0
	}
	return true, max(at+RepertoireRefresh, s.clock())
}

func cleanTune(s string) string {
	s = strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)), " ")
	if r := []rune(s); len(r) > TuneFieldMax {
		s = strings.TrimSpace(string(r[:TuneFieldMax]))
	}
	return s
}

// AddTunes adds songs to acct's list. Without a title or an artist a song
// is skipped (bad); one already on the list is skipped (dupes). ErrFull
// past TunebookMax (nothing added).
func (s *Store) AddTunes(ctx context.Context, acct int64, in []TuneIn) (added, dupes, bad int, err error) {
	var have int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM tunebook WHERE account_id = ?`, acct).Scan(&have)
	now := s.clock()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		for _, t := range in {
			title, artist := cleanTune(t.Title), cleanTune(t.Artist)
			k := SongKey(title, artist)
			if k == "" {
				bad++
				continue
			}
			if have+added >= TunebookMax {
				return ErrFull
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO tunebook(account_id, title, artist, song_key, created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING`, acct, title, artist, k, now)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				dupes++
			} else {
				added++
			}
		}
		return nil
	})
	if err != nil {
		return 0, 0, 0, err
	}
	return added, dupes, bad, nil
}

// DeleteTune removes one song (id), or all of them (id 0), from acct's list.
func (s *Store) DeleteTune(ctx context.Context, acct, id int64) error {
	if id == 0 {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM tunebook WHERE account_id = ?`, acct)
		return err
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM tunebook WHERE account_id = ? AND id = ?`, acct, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// JamKnows is private to the musician viewing an insider-only pool. Unlike
// the candidate answers, nobody is asking about somebody else's repertoire.
// The host's own playing members may count that band's opted-in songs too.
func (s *Store) JamKnows(ctx context.Context, e SceneEvent, viewer Member, pool []PoolItem) *Knows {
	acct := viewer.Account
	if e.Kind != "jam" || acct == 0 || !Full(viewer.Tier) || len(pool) < RepertoireMinList ||
		s.MinorAccount(ctx, acct) || !s.RepertoireOn(ctx, e.Band) {
		return nil
	}
	if ok, _ := s.BandAgeOK(ctx, e.Band); !ok {
		return nil
	}
	// Pool returns entries in id order. Pending suggestions and vote changes
	// cannot influence the denominator or spend a comparison.
	var songs []PoolItem
	h := sha256.New()
	for _, p := range pool {
		if !p.Added {
			continue
		}
		songs = append(songs, p)
		fmt.Fprintf(h, "%d/%d/%d/%t;", p.ID, p.ws, p.song, p.Original)
	}
	if len(songs) < RepertoireMinList || !s.allowJamPool(ctx, e.ID, acct, h.Sum(nil)) {
		return nil
	}

	// Bare titles and originals count towards pool size only.
	snapshot := s.comparisonBands(ctx, e.Band)
	known := s.knownKeys(ctx, acct, 0, snapshot)
	if len(known) < RepertoireMinOverlap {
		return nil
	}
	matched := 0
	distinct := map[string]bool{}
	for _, p := range songs {
		if p.Original || p.song == 0 {
			continue
		}
		if key := snapshot(p.ws)[p.song].key; key != "" && known[key] {
			matched++
			distinct[key] = true
		}
	}
	if len(distinct) < RepertoireMinOverlap {
		return nil
	}
	return &Knows{Known: matched, Of: len(songs)}
}

// The same question can be reopened. Suppress changed lists until the
// hour expires, including after a restart. No stale score is ever shown.
// The conditional upsert serializes concurrent first reads.
func (s *Store) allowJamPool(ctx context.Context, event, acct int64, hash []byte) bool {
	now := s.clock()
	var current []byte
	var at int64
	err := s.DB.QueryRowContext(ctx, `SELECT fingerprint,at FROM jam_comparisons WHERE event_id=? AND account_id=?`, event, acct).Scan(&current, &at)
	if err == nil && at > now-3600 {
		return slices.Equal(current, hash)
	}
	if err != nil && err != sql.ErrNoRows {
		return false
	}
	err = s.DB.QueryRowContext(ctx, `INSERT INTO jam_comparisons(event_id,account_id,fingerprint,at) VALUES (?,?,?,?)
 ON CONFLICT(event_id,account_id) DO UPDATE SET fingerprint=excluded.fingerprint,at=excluded.at
 WHERE jam_comparisons.at<=excluded.at-3600 RETURNING fingerprint`, event, acct, hash, now).Scan(&current)
	if err == sql.ErrNoRows {
		err = s.DB.QueryRowContext(ctx, `SELECT fingerprint FROM jam_comparisons WHERE event_id=? AND account_id=?`, event, acct).Scan(&current)
	} else if err == nil {
		s.DB.ExecContext(ctx, `DELETE FROM jam_comparisons WHERE at<=?`, now-3600)
	}
	return err == nil && slices.Equal(current, hash)
}

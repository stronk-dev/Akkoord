package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/stronk-dev/akkoord/internal/fed"
)

// Federation, phase 0 (docs/FEDERATION.md): the admin's settings, the band
// move bundle (export and import) and the "Verhuisd naar" record.

// ---------- settings ----------

const (
	keyFedOn          = "fed_on"
	keyFedRegisters   = "fed_register_urls"
	keyFedRegister    = "fed_register_mode"
	keyFedBlocked     = "fed_blocked_servers"
	keyFedPeers       = "fed_extra_peers"
	keyOperatorName   = "operator_name"
	keyOperatorContac = "operator_contact"
)

func lines(v string) []string {
	out := []string{}
	for _, l := range strings.Split(v, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			out = append(out, l)
		}
	}
	return out
}

// FedSettings are the federation settings (off by default).
func (s *Store) FedSettings(ctx context.Context) fed.Settings {
	return fed.Settings{
		On: s.Setting(ctx, keyFedOn) == "1", RegisterMode: s.Setting(ctx, keyFedRegister) == "1",
		RegisterURLs: lines(s.Setting(ctx, keyFedRegisters)), BlockedServers: lines(s.Setting(ctx, keyFedBlocked)),
		ExtraPeers: lines(s.Setting(ctx, keyFedPeers)), OperatorName: s.Setting(ctx, keyOperatorName),
		OperatorContact: s.Setting(ctx, keyOperatorContac),
	}
}

// cleanServers keeps entries that are a host or an http(s) URL, deduplicated.
func cleanServers(in []string) ([]string, error) {
	out, seen := []string{}, map[string]bool{}
	for _, x := range in {
		x = strings.TrimRight(strings.TrimSpace(x), "/")
		if x == "" {
			continue
		}
		h := fed.HostOf(x)
		if h == "" || len(x) > 200 || strings.ContainsAny(x, " \t\"'<>") || (strings.Contains(x, "://") && !strings.HasPrefix(x, "https://") && !strings.HasPrefix(x, "http://")) {
			return nil, fmt.Errorf("server must be a host or an https URL: %q", x)
		}
		if !seen[h] {
			seen[h] = true
			out = append(out, x)
		}
	}
	if len(out) > 200 {
		return nil, fmt.Errorf("at most 200 servers per list must be")
	}
	return out, nil
}

// SetFedSettings stores the settings (an admin action, logged).
func (s *Store) SetFedSettings(ctx context.Context, a Actor, v fed.Settings) error {
	var err error
	lists := map[string][]string{keyFedRegisters: v.RegisterURLs, keyFedBlocked: v.BlockedServers, keyFedPeers: v.ExtraPeers}
	for k, l := range lists {
		if lists[k], err = cleanServers(l); err != nil {
			return err
		}
	}
	name, contact := strings.TrimSpace(v.OperatorName), strings.TrimSpace(v.OperatorContact)
	if len(name) > 100 || len(contact) > 200 {
		return fmt.Errorf("operator name (100) and contact (200) must be short")
	}
	b := func(on bool) string {
		if on {
			return "1"
		}
		return "0"
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		for k, val := range map[string]string{keyFedOn: b(v.On), keyFedRegister: b(v.RegisterMode), keyOperatorName: name, keyOperatorContac: contact,
			keyFedRegisters: strings.Join(lists[keyFedRegisters], "\n"), keyFedBlocked: strings.Join(lists[keyFedBlocked], "\n"), keyFedPeers: strings.Join(lists[keyFedPeers], "\n")} {
			if err := s.setSetting(ctx, tx, k, val); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "federation", "", fmt.Sprintf("on=%s register=%s registers=%d peers=%d blocked=%d", b(v.On), b(v.RegisterMode),
			len(lists[keyFedRegisters]), len(lists[keyFedPeers]), len(lists[keyFedBlocked])))
	})
}

// LogAdmin records an admin action that is not a settings change.
func (s *Store) LogAdmin(ctx context.Context, a Actor, action, target, detail string) error {
	return s.logTx(ctx, nil, a, action, target, detail)
}

// ---------- the move bundle ----------

// BundleSchema is the band.json schema; Import upgrades older ones.
const BundleSchema = 1

// Bundle is a whole band's history for a move (band.json). Ids are the old
// server's, only used to link rows inside the bundle. People travel as
// names only: no accounts, sessions, credentials or recovery codes.
type Bundle struct {
	Schema   int             `json:"schema"`
	Band     BundleBand      `json:"band"`
	Members  []BundleMember  `json:"members"`
	Sheets   []BundleSheet   `json:"sheets"`
	Songs    []BundleSong    `json:"songs"`
	Setlists []BundleSetlist `json:"setlists"`
	Shares   []BundleShare   `json:"shares"`
}

type BundleBand struct {
	Name    string `json:"name"`
	Slug    string `json:"slug"`
	Bio     string `json:"bio"`
	Created int64  `json:"created"`
}

type BundleMember struct {
	Ref        int64  `json:"ref"`
	Name       string `json:"name"`
	Instrument string `json:"instrument"`
	Tier       string `json:"tier"`
	Created    int64  `json:"created"`
	Removed    *int64 `json:"removed,omitempty"`
}

type BundleSheet struct {
	Ref     int64           `json:"ref"`
	Name    string          `json:"name"`
	Body    json.RawMessage `json:"body"`
	Source  json.RawMessage `json:"source"`
	Song    *int64          `json:"song,omitempty"`
	Created int64           `json:"created"`
	Updated int64           `json:"updated"`
}

type BundleRevision struct {
	Ref     int64  `json:"ref"`
	Parent  *int64 `json:"parent,omitempty"`
	Author  *int64 `json:"author,omitempty"`
	Body    string `json:"body"`
	Created int64  `json:"created"`
}

type BundleSong struct {
	Ref        int64            `json:"ref"`
	Title      string           `json:"title"`
	Artist     string           `json:"artist"`
	Key        string           `json:"key"`
	Capo       int              `json:"capo"`
	Status     string           `json:"status"`
	Sheet      *int64           `json:"sheet,omitempty"`
	Head       *int64           `json:"head,omitempty"`
	Created    int64            `json:"created"`
	Updated    int64            `json:"updated"`
	Deleted    *int64           `json:"deleted,omitempty"`
	Archived   *int64           `json:"archived,omitempty"`
	OriginBand string           `json:"origin_band,omitempty"`
	OriginAt   *int64           `json:"origin_at,omitempty"`
	Revisions  []BundleRevision `json:"revisions"`
}

type BundleSetlist struct {
	Ref     int64           `json:"ref"`
	Name    string          `json:"name"`
	Body    json.RawMessage `json:"body"`
	Created int64           `json:"created"`
	Updated int64           `json:"updated"`
}

// BundleShare keeps a share link working after the move: only the token's
// hash travels (the token itself was never stored).
type BundleShare struct {
	Hash    string `json:"hash"`
	Kind    string `json:"kind"`
	Target  int64  `json:"target"`
	Rights  string `json:"rights"`
	Ref     string `json:"ref,omitempty"`
	Created int64  `json:"created"`
	Expires *int64 `json:"expires,omitempty"`
}

func nullInt(v sql.NullInt64) *int64 {
	if !v.Valid {
		return nil
	}
	return &v.Int64
}

// ExportBand collects the band's bundle.
func (s *Store) ExportBand(ctx context.Context, ws int64) (*Bundle, error) {
	b := &Bundle{Schema: BundleSchema, Members: []BundleMember{}, Sheets: []BundleSheet{}, Songs: []BundleSong{}, Setlists: []BundleSetlist{}, Shares: []BundleShare{}}
	if err := s.DB.QueryRowContext(ctx, `SELECT name, coalesce(slug, ''), bio, created_at FROM workspaces WHERE id = ?`, ws).
		Scan(&b.Band.Name, &b.Band.Slug, &b.Band.Bio, &b.Band.Created); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	q := func(query string, scan func(*sql.Rows) error) error {
		rows, err := s.DB.QueryContext(ctx, query, ws)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			if err := scan(rows); err != nil {
				return err
			}
		}
		return rows.Err()
	}
	err := q(`SELECT id, display_name, instrument, tier, created_at, removed_at FROM members WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
		var m BundleMember
		var removed sql.NullInt64
		err := r.Scan(&m.Ref, &m.Name, &m.Instrument, &m.Tier, &m.Created, &removed)
		m.Removed = nullInt(removed)
		b.Members = append(b.Members, m)
		return err
	})
	if err == nil { // band sheets only: personal ones (owner set) stay with their person
		err = q(`SELECT id, name, body_json, source_json, song_id, created_at, updated_at FROM voicing_sheets
 WHERE workspace_id = ? AND owner_id IS NULL AND owner_account IS NULL ORDER BY id`, func(r *sql.Rows) error {
			var sh BundleSheet
			var body, src string
			var song sql.NullInt64
			err := r.Scan(&sh.Ref, &sh.Name, &body, &src, &song, &sh.Created, &sh.Updated)
			sh.Body, sh.Source, sh.Song = json.RawMessage(body), json.RawMessage(src), nullInt(song)
			b.Sheets = append(b.Sheets, sh)
			return err
		})
	}
	songIdx := map[int64]int{}
	if err == nil {
		err = q(`SELECT id, title, artist, key, capo, status, voicing_sheet_id, head_revision_id, created_at, updated_at, deleted_at, archived_at, origin_band, origin_at
 FROM songs WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
			var sg BundleSong
			var sheet, head, del, arch, oat sql.NullInt64
			err := r.Scan(&sg.Ref, &sg.Title, &sg.Artist, &sg.Key, &sg.Capo, &sg.Status, &sheet, &head, &sg.Created, &sg.Updated, &del, &arch, &sg.OriginBand, &oat)
			sg.Sheet, sg.Head, sg.Deleted, sg.Archived, sg.OriginAt = nullInt(sheet), nullInt(head), nullInt(del), nullInt(arch), nullInt(oat)
			sg.Revisions = []BundleRevision{}
			songIdx[sg.Ref] = len(b.Songs)
			b.Songs = append(b.Songs, sg)
			return err
		})
	}
	if err == nil {
		err = q(`SELECT r.song_id, r.id, r.parent_id, r.author_id, r.body, r.created_at FROM revisions r JOIN songs s ON s.id = r.song_id
 WHERE s.workspace_id = ? ORDER BY r.id`, func(r *sql.Rows) error {
			var song int64
			var rv BundleRevision
			var parent, author sql.NullInt64
			err := r.Scan(&song, &rv.Ref, &parent, &author, &rv.Body, &rv.Created)
			rv.Parent, rv.Author = nullInt(parent), nullInt(author)
			if i, ok := songIdx[song]; ok {
				b.Songs[i].Revisions = append(b.Songs[i].Revisions, rv)
			}
			return err
		})
	}
	if err == nil {
		err = q(`SELECT id, name, body_json, created_at, updated_at FROM setlists WHERE workspace_id = ? ORDER BY id`, func(r *sql.Rows) error {
			var sl BundleSetlist
			var body string
			err := r.Scan(&sl.Ref, &sl.Name, &body, &sl.Created, &sl.Updated)
			sl.Body = json.RawMessage(body)
			b.Setlists = append(b.Setlists, sl)
			return err
		})
	}
	if err == nil {
		err = q(`SELECT token_hash, kind, target_id, rights, coalesce(ref, ''), created_at, expires_at FROM share_links WHERE workspace_id = ?`, func(r *sql.Rows) error {
			var sh BundleShare
			var hash []byte
			var exp sql.NullInt64
			err := r.Scan(&hash, &sh.Kind, &sh.Target, &sh.Rights, &sh.Ref, &sh.Created, &exp)
			sh.Hash, sh.Expires = hex.EncodeToString(hash), nullInt(exp)
			b.Shares = append(b.Shares, sh)
			return err
		})
	}
	if err != nil {
		return nil, err
	}
	return b, nil
}

// ImportedBand is what ImportBand made.
type ImportedBand struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Slug  string `json:"slug"`
	Songs int    `json:"songs"`
}

// BandOrigin is where an imported band came from (band_imports).
type BandOrigin struct {
	FromBand   string `json:"from_band"`
	FromOrigin string `json:"from_origin"`
	KeyID      string `json:"key_id"`
	Public     []byte `json:"-"`
	Manifest   string `json:"-"`
}

var ErrBundle = errors.New("the move bundle is not valid")

// ImportBand creates a band from a verified bundle, with its whole song
// history. Imported people become former members (names on revisions); the
// band joins again with a start link and can merge later.
func (s *Store) ImportBand(ctx context.Context, a Actor, b *Bundle, origin BandOrigin) (ImportedBand, error) {
	var out ImportedBand
	if b == nil || b.Schema < 1 || b.Schema > BundleSchema || strings.TrimSpace(b.Band.Name) == "" {
		return out, ErrBundle
	}
	name := strings.TrimSpace(b.Band.Name)
	if len([]rune(name)) > 80 {
		name = string([]rune(name)[:80])
	}
	slug := s.freeSlug(ctx, name)
	if b.Band.Slug != "" && validBundleSlug(b.Band.Slug) {
		var n int
		s.DB.QueryRowContext(ctx, `SELECT count(*) FROM workspaces WHERE slug = ?`, b.Band.Slug).Scan(&n)
		if n == 0 {
			slug = b.Band.Slug
		}
	}
	at := now()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		created := b.Band.Created
		if created <= 0 {
			created = at
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO workspaces(name, slug, bio, created_at, created_by_account) VALUES (?, ?, ?, ?, ?)`,
			name, slug, b.Band.Bio, created, nullable(a.Account))
		if err != nil {
			return err
		}
		ws, _ := res.LastInsertId()
		out = ImportedBand{ID: ws, Name: name, Slug: slug}
		ms := nowMS()
		for _, c := range DefaultChannels {
			if _, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES (?, ?, 'channel', ?, ?, ?)`, c[1], ws, c[0], ms, ms); err != nil {
				return err
			}
		}
		members := map[int64]int64{}
		for _, m := range b.Members {
			tier := m.Tier
			if tier != TierLid && tier != TierInvaller && tier != TierAanhang {
				tier = TierLid
			}
			removed := at
			if m.Removed != nil {
				removed = *m.Removed
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO members(workspace_id, display_name, instrument, tier, created_at, removed_at) VALUES (?, ?, ?, ?, ?, ?)`,
				ws, clip(m.Name, 40), clip(m.Instrument, 40), tier, m.Created, removed)
			if err != nil {
				return err
			}
			members[m.Ref], _ = res.LastInsertId()
		}
		ref := func(m map[int64]int64, v *int64) any {
			if v == nil {
				return nil
			}
			if id, ok := m[*v]; ok {
				return id
			}
			return nil
		}
		sheets := map[int64]int64{}
		for _, sh := range b.Sheets {
			body, src := rawOr(sh.Body, "{}"), rawOr(sh.Source, "{}")
			res, err := tx.ExecContext(ctx, `INSERT INTO voicing_sheets(workspace_id, name, body_json, source_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
				ws, sh.Name, body, src, sh.Created, sh.Updated)
			if err != nil {
				return fmt.Errorf("%w: sheet: %v", ErrBundle, err)
			}
			sheets[sh.Ref], _ = res.LastInsertId()
		}
		songs, revs := map[int64]int64{}, map[int64]int64{}
		for _, sg := range b.Songs {
			status := sg.Status
			switch status {
			case "uitzoeken", "suggestie", "oefenen", "klaar":
			default:
				status = "uitzoeken"
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO songs(workspace_id, title, artist, key, capo, status, voicing_sheet_id, created_at, updated_at, deleted_at, archived_at, origin_band, origin_at)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, ws, sg.Title, sg.Artist, sg.Key, sg.Capo, status, ref(sheets, sg.Sheet), sg.Created, sg.Updated, sg.Deleted, sg.Archived, sg.OriginBand, sg.OriginAt)
			if err != nil {
				return err
			}
			id, _ := res.LastInsertId()
			songs[sg.Ref] = id
			out.Songs++
			for _, rv := range sg.Revisions { // oldest first: a parent is always imported before its child
				res, err := tx.ExecContext(ctx, `INSERT INTO revisions(song_id, parent_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)`,
					id, ref(revs, rv.Parent), ref(members, rv.Author), rv.Body, rv.Created)
				if err != nil {
					return err
				}
				revs[rv.Ref], _ = res.LastInsertId()
			}
			if _, err := tx.ExecContext(ctx, `UPDATE songs SET head_revision_id = ? WHERE id = ?`, ref(revs, sg.Head), id); err != nil {
				return err
			}
		}
		for _, sh := range b.Sheets {
			if sh.Song != nil {
				if _, err := tx.ExecContext(ctx, `UPDATE voicing_sheets SET song_id = ? WHERE id = ?`, ref(songs, sh.Song), sheets[sh.Ref]); err != nil {
					return err
				}
			}
		}
		setlists := map[int64]int64{}
		for _, sl := range b.Setlists {
			res, err := tx.ExecContext(ctx, `INSERT INTO setlists(workspace_id, name, body_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
				ws, sl.Name, remapSetlist(sl.Body, songs), sl.Created, sl.Updated)
			if err != nil {
				return fmt.Errorf("%w: setlist: %v", ErrBundle, err)
			}
			setlists[sl.Ref], _ = res.LastInsertId()
		}
		for _, sh := range b.Shares {
			hash, err := hex.DecodeString(sh.Hash)
			if err != nil || len(hash) != 32 {
				continue
			}
			var target any
			switch sh.Kind {
			case "song":
				target = ref(songs, &sh.Target)
			case "voicing_sheet":
				target = ref(sheets, &sh.Target)
			case "setlist":
				target = ref(setlists, &sh.Target)
			}
			if target == nil { // its target did not come along (a personal sheet): the link lapses
				continue
			}
			var r any
			if sh.Ref != "" {
				r = sh.Ref
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO share_links(token_hash, workspace_id, kind, target_id, rights, created_at, expires_at, ref)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, hash, ws, sh.Kind, target, sh.Rights, sh.Created, sh.Expires, r); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO band_imports(workspace_id, from_band, from_origin, key_id, public, manifest, imported_by, imported_at) VALUES (?,?,?,?,?,?,?,?)`,
			ws, origin.FromBand, origin.FromOrigin, origin.KeyID, origin.Public, origin.Manifest, nullable(a.Account), at); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "band_import", name, origin.FromBand)
	})
	return out, err
}

func validBundleSlug(v string) bool {
	if v == "" || len(v) > 64 {
		return false
	}
	for _, c := range v {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
			return false
		}
	}
	return true
}

func clip(v string, n int) string {
	v = strings.TrimSpace(v)
	if r := []rune(v); len(r) > n {
		return string(r[:n])
	}
	return v
}

func rawOr(r json.RawMessage, def string) string {
	if len(r) == 0 || !json.Valid(r) {
		return def
	}
	return string(r)
}

// remapSetlist points a setlist's items at the imported songs; items of
// songs that did not come along lose their song (keep their note).
func remapSetlist(body json.RawMessage, songs map[int64]int64) string {
	var doc map[string]any
	if err := json.Unmarshal(body, &doc); err != nil {
		return "{}"
	}
	if items, ok := doc["items"].([]any); ok {
		for _, it := range items {
			m, ok := it.(map[string]any)
			if !ok {
				continue
			}
			if f, ok := m["song"].(float64); ok {
				if id, ok := songs[int64(f)]; ok {
					m["song"] = id
				} else {
					delete(m, "song")
				}
			}
		}
	}
	b, _ := json.Marshal(doc)
	return string(b)
}

// BandImport is where an imported band came from (nil: not imported).
func (s *Store) BandImport(ctx context.Context, ws int64) *BandOrigin {
	var o BandOrigin
	if err := s.DB.QueryRowContext(ctx, `SELECT from_band, from_origin, key_id FROM band_imports WHERE workspace_id = ?`, ws).Scan(&o.FromBand, &o.FromOrigin, &o.KeyID); err != nil {
		return nil
	}
	return &o
}

// ---------- "Verhuisd naar" ----------

// BandMove is the signed record that a band moved away.
type BandMove struct {
	Workspace int64  `json:"-"`
	Slug      string `json:"slug"`
	To        string `json:"to"`
	Record    string `json:"record"`
	Sig       string `json:"sig"`
	KeyID     string `json:"key_id"`
	By        int64  `json:"-"`
	At        int64  `json:"at"`
	Until     int64  `json:"until"`
}

func (s *Store) SetBandMove(ctx context.Context, m BandMove) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO band_moves(workspace_id, slug, to_url, record, sig, key_id, moved_by, moved_at, until) VALUES (?,?,?,?,?,?,?,?,?)
 ON CONFLICT(workspace_id) DO UPDATE SET slug = excluded.slug, to_url = excluded.to_url, record = excluded.record, sig = excluded.sig,
 key_id = excluded.key_id, moved_by = excluded.moved_by, moved_at = excluded.moved_at, until = excluded.until`,
		m.Workspace, m.Slug, m.To, m.Record, m.Sig, m.KeyID, nullable(m.By), m.At, m.Until)
	return err
}

func (s *Store) DeleteBandMove(ctx context.Context, ws int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM band_moves WHERE workspace_id = ?`, ws)
	return err
}

const moveCols = `workspace_id, slug, to_url, record, sig, key_id, coalesce(moved_by, 0), moved_at, until`

func scanMove(sc interface{ Scan(...any) error }) (*BandMove, error) {
	var m BandMove
	if err := sc.Scan(&m.Workspace, &m.Slug, &m.To, &m.Record, &m.Sig, &m.KeyID, &m.By, &m.At, &m.Until); err != nil {
		return nil, err
	}
	return &m, nil
}

// BandMoveOf is the band's move record (nil: not moved).
func (s *Store) BandMoveOf(ctx context.Context, ws int64) *BandMove {
	m, err := scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM band_moves WHERE workspace_id = ?`, ws))
	if err != nil {
		return nil
	}
	return m
}

// BandMoves are all move records (the redirect table).
func (s *Store) BandMoves(ctx context.Context) ([]BandMove, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+moveCols+` FROM band_moves`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []BandMove
	for rows.Next() {
		m, err := scanMove(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *m)
	}
	return out, rows.Err()
}

// ShareBand is the band a share token belongs to (0: none).
func (s *Store) ShareBand(ctx context.Context, token string) int64 {
	var ws int64
	s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM share_links WHERE token_hash = ?`, HashToken(token)).Scan(&ws)
	return ws
}

// Clock is the store's clock in unix seconds (tests move it).
func (s *Store) Clock() int64 { return s.clock() }

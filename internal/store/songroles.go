package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

// A zero version on a set item follows the Bandversie. Song-wide decisions
// live at the root and apply to arrangements that haven't overridden them.
type SongRoleTarget struct {
	Song    int64 `json:"song"`
	Version int64 `json:"version,omitempty"`
	Set     int64 `json:"set,omitempty"`
	Event   int64 `json:"event,omitempty"`
}
type SongPlayer struct {
	FormerName string `json:"former_name,omitempty"` // read-only, on historical snapshots only
	ID         int64  `json:"id"`
	Offer      bool   `json:"offer,omitempty"`
}
type SongPart struct {
	OwnPart    *bool        `json:"own_part,omitempty"`
	Key        string       `json:"key"`
	Label      string       `json:"label"`
	Instrument string       `json:"instrument"`
	Cue        string       `json:"cue,omitempty"`
	State      string       `json:"state"`
	Players    []SongPlayer `json:"players"`
	Source     string       `json:"source,omitempty"`
	Review     bool         `json:"review,omitempty"`
	// Follow (stored only): this scope keeps just its offers; the players
	// are the inherited part's, so an offer never freezes the others (J12).
	Follow bool `json:"follow,omitempty"`
}
type RoleMember struct {
	ID     int64    `json:"id"`
	Name   string   `json:"name"`
	Tier   string   `json:"tier"`
	Roles  []string `json:"roles"`
	Answer string   `json:"answer,omitempty"`
}
type RoleChange struct {
	AuthorName string    `json:"author_name,omitempty"`
	Author     int64     `json:"author"`
	At         int64     `json:"at"`
	Key        string    `json:"key"`
	Before     *SongPart `json:"before,omitempty"`
	After      *SongPart `json:"after,omitempty"`
}
type SongRoles struct {
	DecisionID int64 `json:"decision_id,omitempty"`
	SongRoleTarget
	// Scoped summaries let callers match the exact set revision and show
	// the resolved arrangement without fetching each song separately.
	SetRev         int64        `json:"set_rev,omitempty"`
	VersionName    string       `json:"version_name,omitempty"`
	VersionMissing bool         `json:"version_missing,omitempty"`
	Title          string       `json:"title"`
	Scope          string       `json:"scope"`
	Base           string       `json:"base"`
	Parts          []SongPart   `json:"parts"`
	Members        []RoleMember `json:"members,omitempty"`
	History        []RoleChange `json:"history,omitempty"`
}
type RoleEdit struct {
	Base string    `json:"base"`
	Key  string    `json:"key"`
	Part *SongPart `json:"part"` // nil removes just this override
}
type roleSnapshot struct {
	id, author, at int64
	key            string
	parts          []SongPart
}
type rolePlan struct {
	members          []RoleMember
	tier             map[int64]string
	defaults         []SongPart
	songs            map[int64]roleSong
	targets          []SongRoleTarget
	snapshots        map[SongRoleTarget]roleSnapshot
	day, slot        string
	eventRev, setRev int64
	// sub: for an evening, per role who plays it instead of whom (the
	// date's line-up, K47 step 3): inherited song decisions follow the date
	// on that role only (J12: Ivo takes Sam's bass, not Sam's shaker).
	sub map[string]map[int64]int64
}
type roleSong struct {
	title, versionName string
	band, root         int64
}

func (t SongRoleTarget) scope() string {
	switch {
	case t.Event != 0:
		return "event"
	case t.Set != 0:
		return "set"
	case t.Version != 0:
		return "version"
	}
	return "song"
}

func (p *rolePlan) loadMembers(ctx context.Context, tx *sql.Tx, ws int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT m.id,m.display_name,m.tier,coalesce(r.role,''),coalesce(r.usual,0),
 (SELECT b.own_part FROM band_lineup b WHERE b.workspace_id=m.workspace_id AND b.member_id=m.id AND b.role=r.role ORDER BY b.pos LIMIT 1)
 FROM members m LEFT JOIN member_roles r ON r.member_id=m.id
 WHERE m.workspace_id=? AND m.removed_at IS NULL AND m.tier IN ('lid','invaller') ORDER BY m.id,r.role`, ws)
	if err != nil {
		return err
	}
	defer rows.Close()
	p.tier = map[int64]string{}
	index := map[string]int{}
	for rows.Next() {
		var a RoleMember
		var role string
		var usual bool
		var kind sql.NullBool
		if err := rows.Scan(&a.ID, &a.Name, &a.Tier, &role, &usual, &kind); err != nil {
			return err
		}
		if p.tier[a.ID] == "" {
			p.members = append(p.members, a)
			p.tier[a.ID] = a.Tier
		}
		if role == "" {
			continue
		}
		person := &p.members[len(p.members)-1]
		person.Roles = append(person.Roles, role)
		// A dep's usual role is what they can play, never a part before an
		// agreement (J12): only a lid's usual roles make the standing parts,
		// as in the automatic line-up (autoLineup).
		if !usual || a.Tier != TierLid {
			continue
		}
		var voice *bool
		key := "role:" + role
		if instruments.FamilyOf(role) == "vocals" {
			own := DefaultVoicePart(role)
			if kind.Valid {
				own = kind.Bool
			}
			voice = &own
			// Keep distinct vocal parts even when two singers use the same word.
			if other, ok := index[key]; ok && *p.defaults[other].OwnPart != own {
				key = "voice:" + role
			}
		}
		i, ok := index[key]
		if !ok {
			i = len(p.defaults)
			index[key] = i
			p.defaults = append(p.defaults, SongPart{Key: key, OwnPart: voice, Label: role, Instrument: role, State: "assigned", Source: "lineup"})
		}
		p.defaults[i].Players = append(p.defaults[i].Players, SongPlayer{ID: a.ID})
	}
	if err = rows.Err(); err != nil {
		return err
	}
	slices.SortFunc(p.defaults, func(a, b SongPart) int { return strings.Compare(a.Label, b.Label) })
	return nil
}

// Load one snapshot of all required scopes. A set contains at most 200 items.
// The agenda may add songs to that set, but never changes the set's roster.
func (p *rolePlan) load(ctx context.Context, tx *sql.Tx, m Member, q SongRoleTarget) error {
	if err := p.loadMembers(ctx, tx, m.Workspace.ID); err != nil {
		return err
	}
	if !Full(p.tier[m.ID]) {
		return ErrForbidden
	}
	return p.loadTargets(ctx, tx, m.Workspace.ID, q)
}

// loadTargets resolves the same line-up for the band editor and the
// internal equipment calculation. Only load authorizes a member view.
func (p *rolePlan) loadTargets(ctx context.Context, tx *sql.Tx, ws int64, q SongRoleTarget) error {
	set := q.Set
	var agenda string
	if q.Event != 0 {
		err := tx.QueryRowContext(ctx, `SELECT e.day,e.part,e.rev,coalesce(e.setlist_id,0),coalesce(a.body_json,'')
 FROM events e LEFT JOIN agendas a ON a.event_id=e.id AND (e.kind='repetitie' OR e.setlist_id IS NULL)
 WHERE e.id=? AND e.workspace_id=? AND e.state!='geschrapt'`, q.Event, ws).Scan(&p.day, &p.slot, &p.eventRev, &set, &agenda)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if q.Set != 0 && set != q.Set {
			return ErrNotFound
		}
		if err := p.followDate(ctx, tx, ws, q.Event); err != nil {
			return err
		}
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,title,coalesce(band_row,0),coalesce(version_of,0),version_name FROM songs WHERE workspace_id=?1 AND deleted_at IS NULL AND (?2=0 OR id=?2 OR version_of=?2) ORDER BY id`, ws, q.Song)
	if err != nil {
		return err
	}
	defer rows.Close()
	p.songs = map[int64]roleSong{}
	for rows.Next() {
		var id int64
		var s roleSong
		if err = rows.Scan(&id, &s.title, &s.band, &s.root, &s.versionName); err != nil {
			return err
		}
		p.songs[id] = s
		if s.root == 0 && set == 0 && q.Event == 0 {
			p.targets = append(p.targets, SongRoleTarget{Song: id, Version: q.Version})
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if q.Version != 0 && p.songs[q.Version].root != q.Song {
		return ErrNotFound
	}
	seen := map[SongRoleTarget]bool{}
	inSet := map[int64]bool{}
	appendBody := func(body string, id int64) error {
		var contents struct {
			Items []struct{ Song, Version int64 }
		}
		if err := json.Unmarshal([]byte(body), &contents); err != nil {
			return err
		}
		for _, it := range contents.Items {
			s, ok := p.songs[it.Song]
			if !ok || s.root != 0 || id == 0 && inSet[it.Song] {
				continue
			}
			t := SongRoleTarget{Song: it.Song, Version: it.Version, Set: id, Event: q.Event}
			if !seen[t] {
				p.targets = append(p.targets, t)
				seen[t] = true
			}
			if id != 0 {
				inSet[it.Song] = true
			}
		}
		return nil
	}
	if set != 0 {
		var body string
		err := tx.QueryRowContext(ctx, "SELECT body_json,rev FROM setlists WHERE id=? AND workspace_id=?", set, ws).Scan(&body, &p.setRev)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if err = appendBody(body, set); err != nil {
			return err
		}
	}
	if agenda != "" {
		if err = appendBody(agenda, 0); err != nil {
			return err
		}
	}
	if q.Song != 0 && !slices.Contains(p.targets, q) {
		return ErrNotFound
	}
	p.snapshots = map[SongRoleTarget]roleSnapshot{}
	rows, err = tx.QueryContext(ctx, `SELECT id,song_id,coalesce(version_id,0),coalesce(setlist_id,0),coalesce(event_id,0),body,part_key,coalesce(author_id,0),created_at FROM song_role_revisions
 WHERE id IN (SELECT max(id) FROM song_role_revisions WHERE workspace_id=?1 AND retired=0 AND (?2=0 OR song_id=?2)
 AND (setlist_id IS NULL OR setlist_id=?3) AND (event_id IS NULL OR event_id=?4) GROUP BY song_id,version_id,setlist_id,event_id)`, ws, q.Song, set, q.Event)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var t SongRoleTarget
		var v roleSnapshot
		var body string
		if err := rows.Scan(&v.id, &t.Song, &t.Version, &t.Set, &t.Event, &body, &v.key, &v.author, &v.at); err != nil {
			return err
		}
		if err := json.Unmarshal([]byte(body), &v.parts); err != nil {
			return err
		}
		p.snapshots[t] = v
	}
	return rows.Err()
}

func indexPart(parts []SongPart, key string) int {
	if i := slices.IndexFunc(parts, func(v SongPart) bool { return v.Key == key }); i >= 0 {
		return i
	}
	return slices.IndexFunc(parts, func(v SongPart) bool { return sameRoleKey(v.Key, key) })
}

// sameRoleKey: two keys of a line-up part ("role:<name>") name the same role
// (NormRole: case and synonyms), so a decision saved under role:Bas still
// attaches to the part once the line-up says bas (J49).
func sameRoleKey(a, b string) bool {
	ra, okA := strings.CutPrefix(a, "role:")
	rb, okB := strings.CutPrefix(b, "role:")
	return okA && okB && ra != "" && NormRole(ra) == NormRole(rb)
}
func (p *rolePlan) current(v SongPart) SongPart {
	players := make([]SongPlayer, 0, len(v.Players))
	for _, a := range v.Players {
		if p.tier[a.ID] != "" {
			players = append(players, a)
		} else {
			v.Review = true
		}
	}
	v.Players = players
	if v.State == "assigned" && len(players) == 0 {
		v.State = "open"
	}
	return v
}
func (p *rolePlan) resolve(t SongRoleTarget) SongRoles {
	song := p.songs[t.Song]
	r := SongRoles{SongRoleTarget: t, Title: song.title, Scope: t.scope(), Parts: append([]SongPart{}, p.defaults...), Members: p.members}
	ver := t.Version
	if ver == 0 && (t.Set != 0 || t.Event != 0) {
		ver = song.band
	}
	if t.Set != 0 {
		r.SetRev = p.setRev
		if ver != 0 {
			version := p.songs[ver]
			if version.root == t.Song {
				r.VersionName = version.versionName
			} else {
				r.VersionMissing = true
			}
		}
	}
	chain := []SongRoleTarget{{Song: t.Song}}
	if ver != 0 {
		chain = append(chain, SongRoleTarget{Song: t.Song, Version: ver})
	}
	if t.Set != 0 {
		chain = append(chain, SongRoleTarget{Song: t.Song, Version: t.Version, Set: t.Set})
	}
	if t.Event != 0 {
		chain = append(chain, t)
	}
	// Include inherited decisions, the resolved version, eligible players and roles.
	// Advancing the rehearsal cursor never invalidates an unrelated edit.
	hash := sha256.New()
	fmt.Fprintln(hash, t, song.band, p.eventRev, p.setRev)
	_ = json.NewEncoder(hash).Encode(p.members)
	_ = json.NewEncoder(hash).Encode(p.defaults)
	fmt.Fprintln(hash, p.sub)
	for _, scope := range chain {
		snap := p.snapshots[scope]
		fmt.Fprintln(hash, snap.id)
		for _, part := range snap.parts {
			if t.Event != 0 && scope.Event == 0 {
				part = p.followSub(part)
			}
			part = p.current(part)
			part.Source = scope.scope()
			i := indexPart(r.Parts, part.Key)
			if part.Follow {
				part = withOffers(r.Parts, i, part)
			}
			if i >= 0 {
				r.Parts[i] = part
			} else {
				r.Parts = append(r.Parts, part)
			}
		}
	}
	r.Base = hex.EncodeToString(hash.Sum(nil))
	return r
}

// withOffers: a part that keeps only offers, on top of the inherited part
// parts[i] (whatever the layers below say now: the date's swap, a later
// song decision). An offer from who already plays it drops.
func withOffers(parts []SongPart, i int, own SongPart) SongPart {
	offers := own.Players
	if i >= 0 {
		key, source := own.Key, own.Source
		own = parts[i]
		own.Key, own.Source = key, source
	} else {
		own.Players = nil
	}
	players := slices.Clone(own.Players)
	for _, a := range offers {
		if !slices.ContainsFunc(players, func(x SongPlayer) bool { return x.ID == a.ID }) {
			players = append(players, a)
		}
	}
	own.Players, own.Follow = players, false
	if own.Players == nil {
		own.Players = []SongPlayer{}
	}
	if len(players) > 0 && own.State != "skip" {
		own.State = "assigned"
	} else if len(players) == 0 && own.State == "assigned" {
		own.State = "open"
	}
	return own
}

func (p *rolePlan) history(ctx context.Context, tx *sql.Tx, ws int64, r *SongRoles) error {
	rows, err := tx.QueryContext(ctx, `SELECT part_key,coalesce(author_id,0),created_at,body FROM song_role_revisions WHERE retired=0 AND song_id=?1 AND version_id IS nullif(?2,0) AND setlist_id IS nullif(?3,0) AND event_id IS nullif(?4,0) ORDER BY id DESC LIMIT 21`, r.Song, r.Version, r.Set, r.Event)
	if err != nil {
		return err
	}
	defer rows.Close()
	var snaps []roleSnapshot
	for rows.Next() {
		var v roleSnapshot
		var body string
		if err := rows.Scan(&v.key, &v.author, &v.at, &body); err != nil {
			return err
		}
		if err := json.Unmarshal([]byte(body), &v.parts); err != nil {
			return err
		}
		snaps = append(snaps, v)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// History uses the farewell choice, including the anonymous label.
	// Keep former members out of the roster and never expose their IDs.
	if len(snaps) == 0 {
		return nil
	}
	former, err := tx.QueryContext(ctx, `SELECT id,display_name FROM members WHERE workspace_id=? AND tier='oud-lid'`, ws)
	if err != nil {
		return err
	}
	defer former.Close()
	labels := map[int64]string{}
	for former.Next() {
		var id int64
		var name string
		if err := former.Scan(&id, &name); err != nil {
			return err
		}
		labels[id] = name
	}
	if err := former.Err(); err != nil {
		return err
	}
	at := func(s roleSnapshot, key string) *SongPart {
		if i := indexPart(s.parts, key); i >= 0 {
			v := s.parts[i]
			v.Players = make([]SongPlayer, 0, len(s.parts[i].Players))
			for _, a := range s.parts[i].Players {
				if p.tier[a.ID] != "" {
					v.Players = append(v.Players, a)
				} else if name := labels[a.ID]; name != "" {
					v.Players = append(v.Players, SongPlayer{Offer: a.Offer, FormerName: name})
				}
			}
			if v.State == "assigned" && len(v.Players) == 0 {
				v.State = "open"
			}
			return &v
		}
		return nil
	}
	for i, s := range snaps[:min(20, len(snaps))] {
		c := RoleChange{Key: s.key, At: s.at, After: at(s, s.key)}
		if p.tier[s.author] != "" {
			c.Author = s.author
		} else {
			c.AuthorName = labels[s.author]
		}
		if i+1 < len(snaps) {
			c.Before = at(snaps[i+1], s.key)
		}
		r.History = append(r.History, c)
	}
	return nil
}

// prepare validates and normalizes the entire candidate without writing.
// A proposal uses exactly the same rules as an immediate change.
func (p *rolePlan) prepare(m Member, r SongRoles, edit RoleEdit, dst *roleSnapshot) error {
	if edit.Base != r.Base {
		return ErrStale
	}
	t := r.SongRoleTarget
	parts := slices.Clone(p.snapshots[t].parts)
	key := edit.Key
	i := indexPart(parts, key)
	effective := indexPart(r.Parts, key)
	if key != "" && effective < 0 {
		return ErrBadChoice
	}
	guest := p.tier[m.ID] == TierInvaller
	if guest && (t.Set == 0 && t.Event == 0 || edit.Part == nil || effective < 0) {
		return ErrForbidden
	}
	if edit.Part == nil {
		if i < 0 {
			return ErrBadChoice
		}
		parts = slices.Delete(parts, i, i+1)
	} else {
		v := *edit.Part
		if key == "" {
			key = "part:" + rand.Text()
		}
		v.Key = key
		v.Source = ""
		v.Review = false
		v.Follow = false
		valid := func(s string, n int) bool {
			return utf8.RuneCountInString(s) <= n && strings.IndexFunc(s, unicode.IsControl) < 0
		}
		v.Label = strings.TrimSpace(v.Label)
		v.Instrument = strings.ToLower(strings.TrimSpace(v.Instrument))
		v.Cue = strings.TrimSpace(v.Cue)
		if v.Instrument == "" {
			v.Instrument = strings.ToLower(v.Label)
		}
		if instruments.FamilyOf(v.Instrument) != "vocals" {
			v.OwnPart = nil
		} else if v.OwnPart == nil && effective >= 0 && r.Parts[effective].Instrument == v.Instrument {
			v.OwnPart = r.Parts[effective].OwnPart
		}
		if v.Label == "" || !valid(v.Label, 60) || !valid(v.Cue, 120) || !valid(v.Instrument, 60) {
			return ErrBadChoice
		}
		if v.State != "assigned" && v.State != "skip" && v.State != "open" || (v.State == "assigned") != (len(v.Players) > 0) {
			return ErrBadChoice
		}
		seen := map[int64]bool{}
		for _, a := range v.Players {
			if a.FormerName != "" || seen[a.ID] || p.tier[a.ID] == "" {
				return ErrBadChoice
			}
			seen[a.ID] = true
		}
		if v.Players == nil {
			v.Players = []SongPlayer{}
		}
		if guest {
			old := r.Parts[effective]
			others := func(players []SongPlayer) []SongPlayer {
				return slices.DeleteFunc(slices.Clone(players), func(a SongPlayer) bool { return a.ID == m.ID })
			}
			if old.State == "skip" || (old.OwnPart == nil) != (v.OwnPart == nil) || (old.OwnPart != nil && *old.OwnPart != *v.OwnPart) || v.Label != old.Label || v.Cue != old.Cue || v.Instrument != old.Instrument || !seen[m.ID] || !slices.Equal(others(old.Players), others(v.Players)) {
				return ErrForbidden
			}
		}
		// An offer (or its withdrawal) on an inherited part is no decision
		// about the other players: keep only the offers (J12).
		if effective >= 0 && (i < 0 || parts[i].Follow) {
			if offers, ok := offersOnly(r.Parts[effective], v); ok {
				if len(offers) == 0 {
					if i >= 0 {
						parts = slices.Delete(parts, i, i+1)
					}
					dst.parts, dst.key = parts, key
					return nil
				}
				v.Players, v.State, v.Follow = offers, "assigned", true
			}
		}
		if i >= 0 {
			parts[i] = v
		} else {
			if len(parts) >= 64 {
				return ErrBadChoice
			}
			parts = append(parts, v)
		}
	}
	dst.parts, dst.key = parts, key
	return nil
}

// offersOnly: the edit v differs from the part old only in its offers.
func offersOnly(old, v SongPart) ([]SongPlayer, bool) {
	sameVoice := (old.OwnPart == nil) == (v.OwnPart == nil) && (old.OwnPart == nil || *old.OwnPart == *v.OwnPart)
	if old.State == "skip" || v.State == "skip" || !sameVoice || old.Label != v.Label || old.Cue != v.Cue || old.Instrument != v.Instrument {
		return nil, false
	}
	firm := func(players []SongPlayer) []int64 {
		var ids []int64
		for _, a := range players {
			if !a.Offer {
				ids = append(ids, a.ID)
			}
		}
		slices.Sort(ids)
		return ids
	}
	hasOffer := func(players []SongPlayer) bool { return slices.ContainsFunc(players, func(a SongPlayer) bool { return a.Offer }) }
	// Saving the same players without any offer is a decision ("from now
	// on Kees"), not an offer: it pins the inherited part.
	if !slices.Equal(firm(old.Players), firm(v.Players)) || !hasOffer(old.Players) && !hasOffer(v.Players) {
		return nil, false
	}
	offers := []SongPlayer{}
	for _, a := range v.Players {
		if a.Offer {
			offers = append(offers, a)
		}
	}
	return offers, true
}

func (p *rolePlan) change(ctx context.Context, tx *sql.Tx, m Member, r SongRoles, edit RoleEdit) error {
	var planned roleSnapshot
	if err := p.prepare(m, r, edit, &planned); err != nil {
		return err
	}
	t, parts, key := r.SongRoleTarget, planned.parts, planned.key
	b, err := json.Marshal(parts)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO song_role_revisions(workspace_id,song_id,version_id,setlist_id,event_id,author_id,base,part_key,body)
 VALUES(?,?,nullif(?,0),nullif(?,0),nullif(?,0),?,?,?,?)`, m.Workspace.ID, t.Song, t.Version, t.Set, t.Event, m.ID, r.Base, key, string(b))
	return err
}

func (s *Store) SongRoles(ctx context.Context, m Member, t SongRoleTarget) (SongRoles, error) {
	return s.editRoles(ctx, m, t, nil)
}
func (s *Store) EditSongRoles(ctx context.Context, m Member, t SongRoleTarget, q RoleEdit) (SongRoles, error) {
	return s.editRoles(ctx, m, t, &q)
}
func (s *Store) editRoles(ctx context.Context, m Member, t SongRoleTarget, q *RoleEdit) (SongRoles, error) {
	var r SongRoles
	if t.Song < 1 {
		return r, ErrNotFound
	}
	var p rolePlan
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if q != nil {
			// Serialize the read/compare/append step across simultaneous takeovers.
			if _, e := tx.ExecContext(ctx, "UPDATE song_role_revisions SET retired=retired WHERE 0"); e != nil {
				return e
			}
		}
		if err := p.load(ctx, tx, m, t); err != nil {
			return err
		}
		r = p.resolve(t)
		if q != nil {
			if err := p.change(ctx, tx, m, r, *q); err != nil {
				return err
			}
			p = rolePlan{}
			if err := p.load(ctx, tx, m, t); err != nil {
				return err
			}
			r = p.resolve(t)
		}
		if p.tier[m.ID] == TierLid {
			err := tx.QueryRowContext(ctx, `SELECT id FROM conversations WHERE workspace_id=? AND song_id=? AND version_id IS nullif(?,0) AND setlist_id IS nullif(?,0) AND event_id IS nullif(?,0) AND decision_kind IS NULL AND decision_state='pending' ORDER BY id DESC LIMIT 1`, m.Workspace.ID, t.Song, t.Version, t.Set, t.Event).Scan(&r.DecisionID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		return p.history(ctx, tx, m.Workspace.ID, &r)
	})
	if err == nil || errors.Is(err, ErrStale) {
		if e := s.roleAnswers(ctx, m, &p); e != nil {
			return r, e
		}
	}
	return r, err
}

func (s *Store) ListSongRoles(ctx context.Context, m Member, t SongRoleTarget) ([]SongRoles, error) {
	var p rolePlan
	if err := s.snapshot(ctx, func(tx *sql.Tx) error { return p.load(ctx, tx, m, t) }); err != nil {
		return nil, err
	}
	out := []SongRoles{}
	for _, item := range p.targets {
		if t.Set == 0 && t.Event == 0 {
			item.Version = p.songs[item.Song].band
		}
		r := p.resolve(item)
		if t.Set == 0 && t.Event == 0 {
			r.Members = nil
		}
		out = append(out, r)
	}
	if err := s.roleAnswers(ctx, m, &p); err != nil {
		return nil, err
	}
	return out, nil
}

// Reuse Planner's cross-band conflict rules. No other band's event or name
// enters the role response. A stale yes has the same weight as a maybe.
func (s *Store) roleAnswers(ctx context.Context, m Member, p *rolePlan) error {
	if p.day == "" {
		return nil
	}
	plan, err := s.Planner(ctx, m, p.day, p.day, false)
	if err != nil {
		return err
	}
	for _, a := range plan.Availability {
		if a.Part != p.slot {
			continue
		}
		for i, v := range p.members {
			if v.ID != a.Member {
				continue
			}
			answer := a.Answer
			if answer == "kan" && p.day >= time.Now().Format("2006-01-02") && a.Confirmed < time.Now().Add(-StaleAfter).Unix() {
				answer = "misschien"
			}
			p.members[i].Answer = answer
		}
	}
	return nil
}

// followDate: an evening's Bezetting follows its line-up (K47 step 3). The
// parts without a decision are the date's parts with its players; a song
// decision made for the band, a version or a set names the date's player
// where the line-up put someone else on that part (Vera for Bram on bass:
// she plays bass in every song). A decision for that evening stays as made.
func (p *rolePlan) followDate(ctx context.Context, tx *sql.Tx, ws, ev int64) error {
	date, own, err := dateLineup(ctx, tx, ws, ev)
	if err != nil {
		return err
	}
	band, set, err := bandLineup(ctx, tx, ws)
	if err != nil || !own && !set {
		return err // the automatic line-up: the parts stay everyone's usual roles
	}
	p.sub = map[string]map[int64]int64{}
	used := map[int]bool{}
	for _, d := range date {
		for j, b := range band {
			if used[j] || NormRole(b.Role) != NormRole(d.Role) {
				continue
			}
			used[j] = true
			if b.Member != 0 && d.Member != 0 && b.Member != d.Member {
				role := NormRole(d.Role)
				if p.sub[role] == nil {
					p.sub[role] = map[int64]int64{}
				}
				p.sub[role][b.Member] = d.Member
			}
			break
		}
	}
	index := map[string]int{}
	parts := []SongPart{}
	for _, sl := range date {
		if sl.Role == "" {
			continue
		}
		i, ok := index[NormRole(sl.Role)]
		if !ok {
			i = len(parts)
			index[NormRole(sl.Role)] = i
			parts = append(parts, SongPart{Key: "role:" + sl.Role, Label: sl.Role, Instrument: sl.Role, State: "assigned", Source: "lineup", Players: []SongPlayer{}}) // an open part has no players, never null
		}
		if sl.Member != 0 {
			parts[i].Players = append(parts[i].Players, SongPlayer{ID: sl.Member})
		}
	}
	if len(parts) > 0 {
		p.defaults = parts
	}
	return nil
}

// followSub: an inherited part with the date's players on that part's role
// (its line-up key, instrument or name); a part of another role keeps its
// players.
func (p *rolePlan) followSub(v SongPart) SongPart {
	if len(p.sub) == 0 {
		return v
	}
	var sub map[int64]int64
	names := []string{v.Instrument, v.Label}
	for _, prefix := range []string{"role:", "voice:"} {
		if r, ok := strings.CutPrefix(v.Key, prefix); ok {
			names = append([]string{r}, names...)
		}
	}
	for _, n := range names {
		if sub = p.sub[NormRole(n)]; sub != nil {
			break
		}
	}
	if sub == nil {
		return v
	}
	players := make([]SongPlayer, 0, len(v.Players))
	for _, a := range v.Players {
		if to, ok := sub[a.ID]; ok {
			a.ID = to
		}
		if !slices.ContainsFunc(players, func(x SongPlayer) bool { return x.ID == a.ID }) {
			players = append(players, a)
		}
	}
	v.Players = players
	return v
}

// SongPartsOf: what one member plays in one song: the parts' labels as the
// band named them ("bas", "shaker") and every word a lane may match
// (labels and instruments).
type SongPartsOf struct {
	Labels []string
	Words  []string
}

// EventSongParts: per song of an evening, what one member plays in it: the
// song's Bezetting for that date (the date's line-up, a song or set decision
// with W71's per-role swap, a decision for that evening), offers left out.
// The key is the set item's song and version, as the set names them. plays
// is false when the member plays in no song that evening (or the evening has
// no songs), so a caller keeps the line-up's roles (the personal brief, W86).
func (s *Store) EventSongParts(ctx context.Context, ws, event, member int64) (parts map[[2]int64]SongPartsOf, plays bool, err error) {
	var p rolePlan
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		if err := p.loadMembers(ctx, tx, ws); err != nil {
			return err
		}
		return p.loadTargets(ctx, tx, ws, SongRoleTarget{Event: event})
	})
	if errors.Is(err, ErrNotFound) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	parts = map[[2]int64]SongPartsOf{}
	add := func(list []string, n string) []string {
		if n = strings.TrimSpace(n); n == "" || slices.ContainsFunc(list, func(r string) bool { return strings.EqualFold(r, n) }) {
			return list
		}
		return append(list, n)
	}
	for _, t := range p.targets {
		key := [2]int64{t.Song, t.Version}
		if _, seen := parts[key]; seen {
			continue
		}
		var x SongPartsOf
		for _, part := range p.resolve(t).Parts {
			if part.State != "assigned" || !slices.ContainsFunc(part.Players, func(y SongPlayer) bool { return y.ID == member && !y.Offer }) {
				continue
			}
			label := part.Label
			if strings.TrimSpace(label) == "" {
				label = part.Instrument
			}
			x.Labels = add(x.Labels, label)
			x.Words = add(add(x.Words, part.Label), part.Instrument)
		}
		parts[key] = x
		plays = plays || len(x.Labels) > 0
	}
	return parts, plays, nil
}

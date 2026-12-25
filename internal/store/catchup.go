package store

import (
	"cmp"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
)

// Catchup is private to one membership. Only explicit acknowledgement moves
// the cursor, never a visit, a notification read or an opened destination.
//
// Sinds je laatste keer (W31, A1 3D): one union per member. Items are the
// news (band changes, new takes and references, topics on my songs, songs
// changed since I last played them, open remarks for my part), read with
// Gezien; Waiting are the dates that wait for my answer, which leave when
// answered, never by Gezien.
type Catchup struct {
	Since   int64        `json:"since,omitempty"`
	Items   []BandChange `json:"items"`
	Waiting []AgendaAsk  `json:"waiting"`
	Receipt string       `json:"receipt,omitempty"`
}

type BandChange struct {
	SongRoleTarget
	Kind      string  `json:"kind"`
	Title     string  `json:"title"`
	SongTitle string  `json:"song_title,omitempty"`
	Take      bool    `json:"take,omitempty"`
	At        int64   `json:"at"`
	Thread    int64   `json:"thread,omitempty"`
	Recording int64   `json:"recording,omitempty"`
	Start     float64 `json:"start,omitempty"`
	Day       string  `json:"day,omitempty"`
	Label     string  `json:"label,omitempty"`
	Mine      bool    `json:"mine,omitempty"`
	// song: the revision I last played (base) and the head, to mark the
	// changed lines; by: who changed it last (not me); via: how I last
	// played it (oefenen, or the kind of the date I came to), on Day.
	// remark: Title is its first words, Label the part, Message its id,
	// Thread its conversation, Recording and Start a take's place.
	Base    int64  `json:"base,omitempty"`
	Head    int64  `json:"head,omitempty"`
	By      string `json:"by,omitempty"`
	Via     string `json:"via,omitempty"`
	Message int64  `json:"message,omitempty"`
	// setsplit: how many gigs got their own copy of a set they shared (M18).
	Count int `json:"count,omitempty"`
	// notes (M40): how many band lines the kladblok of a missed evening got.
	N   int `json:"n,omitempty"`
	seq int64
}

// A receipt binds only visible items to this membership. Validate in the
// same transaction as the write. A changed list requires another look.
// No private activity can be inferred from gaps in sequence numbers.
func (s *Store) Catchup(ctx context.Context, m Member, receipt string) (out Catchup, err error) {
	out.Items, out.Waiting = []BandChange{}, []AgendaAsk{}
	// Before the transaction: reading the remark layer may store anchors.
	remarks, err := s.catchupRemarks(ctx, m)
	if err != nil {
		return out, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		// Reserve the writer before reading, so a concurrent release
		// cannot turn a stale acknowledgement into a busy snapshot.
		if receipt != "" {
			if _, err := tx.ExecContext(ctx, "UPDATE members SET catchup_seen=catchup_seen WHERE id=? AND workspace_id=? AND account_id=?", m.ID, m.Workspace.ID, m.Account); err != nil {
				return err
			}
		}
		var seen, head int64
		err := tx.QueryRowContext(ctx, `SELECT m.tier,m.catchup_seen,coalesce(m.catchup_at,0),w.catchup_seq FROM members m
 JOIN workspaces w ON w.id=m.workspace_id WHERE m.id=? AND m.workspace_id=? AND m.account_id=? AND m.removed_at IS NULL`,
			m.ID, m.Workspace.ID, m.Account).Scan(&m.Tier, &seen, &out.Since, &head)
		if errors.Is(err, sql.ErrNoRows) || err == nil && !Full(m.Tier) {
			return ErrForbidden
		}
		if err != nil {
			return err
		}
		if head > seen {
			if err := out.changes(ctx, tx, m, seen); err != nil {
				return err
			}
		}
		slices.SortStableFunc(out.Items, func(a, b BandChange) int { return cmp.Compare(b.seq, a.seq) })
		// Songs and remarks have no sequence number: newest first, after the rest.
		var since []BandChange
		if err := out.songChanges(ctx, tx, m, s.nowTime().Format("2006-01-02")); err != nil {
			return err
		}
		// Date changes and a missed evening's band notes (M40), pull only.
		if err := out.planning(ctx, tx, m, s.nowTime()); err != nil {
			return err
		}
		said := map[int64]bool{}
		for _, it := range remarks {
			if it.At > out.Since {
				since = append(since, it)
				if it.Thread > 0 {
					said[it.Thread] = true
				}
			}
		}
		// A new topic that a listed remark opened is that remark: one row, under the remarks.
		out.Items = slices.DeleteFunc(out.Items, func(it BandChange) bool { return it.Kind == "topic" && said[it.Thread] })
		out.Items = append(out.Items, since...)
		if len(out.Items) > 0 {
			digest := sha256.New()
			fmt.Fprintln(digest, m.Workspace.ID, m.ID)
			for _, it := range out.Items {
				fmt.Fprintln(digest, it.seq)
			}
			if err := json.NewEncoder(digest).Encode(out.Items); err != nil {
				return err
			}
			out.Receipt = hex.EncodeToString(digest.Sum(nil))
		}
		if receipt == "" {
			return nil
		}
		if receipt != out.Receipt {
			return ErrConflict
		}
		_, err = tx.ExecContext(ctx, "UPDATE members SET catchup_seen=?,catchup_at=? WHERE id=?", head, s.nowTime().UnixMilli(), m.ID)
		return err
	})
	if err == nil && receipt == "" {
		out.Waiting, err = s.catchupWaiting(ctx, m)
	}
	return
}

func (c *Catchup) changes(ctx context.Context, tx *sql.Tx, m Member, seen int64) error {
	ws := m.Workspace.ID
	rows, err := tx.QueryContext(ctx, `SELECT id,scope,kind,title,closed_at,catchup_seq FROM conversations
 WHERE workspace_id=? AND kind IN ('add','drop') AND scope IN ('internal','band')
 AND outcome='applied' AND recording_id IS NULL AND catchup_seq>? AND coalesce(closed_by, created_by, 0)<>?`, ws, seen, m.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var it BandChange
		var scope string
		if err := rows.Scan(&it.Thread, &scope, &it.Kind, &it.Title, &it.At, &it.seq); err != nil {
			return err
		}
		if TierSees(scope, m.Tier) {
			c.Items = append(c.Items, it)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// Latest change per part and scope. Discard retired substitutions, deleted
	// songs and cancelled nights. A reset is still a change to the agreement.
	rows, err = tx.QueryContext(ctx, `SELECT v.catchup_seq,v.created_at*1000,v.song_id,s.title,coalesce(v.version_id,0),
 coalesce(v.setlist_id,0),coalesce(v.event_id,0),coalesce(e.day,''),v.part_key,v.body,coalesce(v.author_id,0)
 FROM song_role_revisions v JOIN songs s ON s.id=v.song_id AND s.workspace_id=v.workspace_id AND s.deleted_at IS NULL
 LEFT JOIN events e ON e.id=v.event_id AND e.workspace_id=v.workspace_id
 WHERE v.workspace_id=? AND v.catchup_seq>? AND v.retired=0 AND (v.event_id IS NULL OR e.state!='geschrapt')
 AND (v.version_id IS NULL OR EXISTS (SELECT 1 FROM songs z WHERE z.id=v.version_id AND z.version_of=s.id AND z.deleted_at IS NULL))
 ORDER BY v.id DESC`, ws, seen)
	if err != nil {
		return err
	}
	defer rows.Close()
	type key struct {
		SongRoleTarget
		part string
	}
	done := map[key]bool{}
	for rows.Next() {
		it := BandChange{Kind: "role"}
		var part, body string
		var author int64
		if err := rows.Scan(&it.seq, &it.At, &it.Song, &it.Title, &it.Version, &it.Set, &it.Event, &it.Day, &part, &body, &author); err != nil {
			return err
		}
		k := key{it.SongRoleTarget, part}
		if done[k] {
			continue
		}
		done[k] = true
		// Filter after coalescing so my correction also hides older
		// agreements that no longer describe the part.
		if author == m.ID {
			continue
		}
		var parts []SongPart
		if err := json.Unmarshal([]byte(body), &parts); err != nil {
			return err
		}
		if i := indexPart(parts, part); i >= 0 {
			it.Label = parts[i].Label
			it.Mine = assignedTo(parts[i], m.ID)
		}
		c.Items = append(c.Items, it)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// One quiet line for the sets the one-set-per-gig migration copied.
	split := BandChange{Kind: "setsplit"}
	if err := tx.QueryRowContext(ctx, `SELECT count(*),coalesce(max(catchup_seq),0),coalesce(max(at),0)*1000 FROM set_splits WHERE workspace_id=? AND catchup_seq>?`, ws, seen).
		Scan(&split.Count, &split.seq, &split.At); err != nil {
		return err
	}
	if split.Count > 0 {
		c.Items = append(c.Items, split)
	}
	roles := &catchupRoles{}
	if err := c.topics(ctx, tx, m, seen, roles); err != nil {
		return err
	}
	return c.audio(ctx, tx, m, seen, roles)
}

func assignedTo(part SongPart, id int64) bool {
	return part.State == "assigned" && slices.ContainsFunc(part.Players, func(p SongPlayer) bool { return p.ID == id && !p.Offer })
}

// Resolve the actual part, including fixed instruments and exceptions in a
// particular arrangement, set or rehearsal. Reuse the plan across rows in
// the same scope. An offer is not an assignment.
type catchupRoles struct {
	set, event int64
	plan       *rolePlan
}

func (r *catchupRoles) part(ctx context.Context, tx *sql.Tx, m Member, it *BandChange) error {
	if it.Song == 0 {
		return nil
	}
	plan := r.plan
	if plan == nil || r.event != it.Event || r.set != it.Set {
		plan = &rolePlan{}
		query := SongRoleTarget{Event: it.Event}
		if it.Event == 0 {
			query.Set = it.Set
		}
		if err := plan.load(ctx, tx, m, query); errors.Is(err, ErrNotFound) {
			plan = &rolePlan{}
			if err := plan.load(ctx, tx, m, SongRoleTarget{}); err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		r.plan, r.event, r.set = plan, it.Event, it.Set
	}
	target := SongRoleTarget{Song: it.Song, Version: it.Version}
	// A set entry with no pinned version follows the band.
	if target.Version == 0 {
		target.Version = plan.songs[it.Song].band
	}
	if it.Event != 0 || it.Set != 0 {
		for _, t := range plan.targets {
			if t.Song != it.Song || t.Set == 0 && t.Event == 0 {
				continue
			}
			if t.Version == target.Version || t.Version == 0 && target.Version == plan.songs[it.Song].band {
				target = t
				break
			}
		}
	}
	for _, part := range plan.resolve(target).Parts {
		if assignedTo(part, m.ID) {
			it.Label, it.Mine = part.Label, true
			break
		}
	}
	return nil
}

// Membership, visibility, mutes and the current lineup are checked at read
// time. Neither replies nor the message body belong in the band overview.
func (c *Catchup) topics(ctx context.Context, tx *sql.Tx, m Member, seen int64, roles *catchupRoles) error {
	rows, err := tx.QueryContext(ctx, `SELECT c.id,c.scope,c.title,c.created_at,c.catchup_seq,s.id,s.title,
 coalesce((SELECT v.id FROM songs v WHERE v.id=c.version_id AND v.version_of=s.id AND v.deleted_at IS NULL),0),coalesce(c.setlist_id,0),coalesce(c.event_id,0)
 FROM conversations c JOIN songs s ON s.id=c.song_id AND s.workspace_id=c.workspace_id AND s.deleted_at IS NULL
 WHERE c.workspace_id=?1 AND c.catchup_seq>?2 AND c.created_by<>?3 AND c.kind='topic'
 AND c.scope IN ('internal','band') AND c.recording_id IS NULL AND c.archived_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM conversation_reads WHERE conversation_id=c.id AND member_id=?3 AND muted=1)
 AND NOT EXISTS (SELECT 1 FROM members WHERE id=?3 AND talk_muted=1)
 ORDER BY c.event_id,c.setlist_id,c.id`, m.Workspace.ID, seen, m.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		it := BandChange{Kind: "topic"}
		var scope string
		if err := rows.Scan(&it.Thread, &scope, &it.Title, &it.At, &it.seq, &it.Song, &it.SongTitle, &it.Version, &it.Set, &it.Event); err != nil {
			return err
		}
		if !TierSees(scope, m.Tier) {
			continue
		}
		if err := roles.part(ctx, tx, m, &it); err != nil {
			return err
		}
		if it.Mine {
			c.Items = append(c.Items, it)
		}
	}
	return rows.Err()
}

// One publication is one listening destination, even with no song or
// several assigned parts. A whole session can also have distinct new
// references for different songs. Never follow source_id back to a private
// round, even for its helpers.
func (c *Catchup) audio(ctx context.Context, tx *sql.Tx, m Member, seen int64, roles *catchupRoles) error {
	rows, err := tx.QueryContext(ctx, `SELECT r.id,r.day,coalesce(r.event_id,0),coalesce(r.setlist_id,0),
 coalesce(j.value->>'version',r.version_id,0),coalesce(s.id,0),
 CASE WHEN r.source_rev>0 THEN coalesce(nullif(r.name,''),s.title,'') ELSE coalesce(s.title,r.name,'') END,
 coalesce(j.value->>'start',0),r.source_rev>0,
 CASE WHEN r.uploaded_by IS NOT ?3 THEN r.catchup_seq ELSE 0 END,
 CASE WHEN r.uploaded_by IS NOT ?3 THEN coalesce(r.shared_at,0)*1000 ELSE 0 END,
 CASE WHEN x.set_by IS NOT ?3 THEN coalesce(x.catchup_seq,0) ELSE 0 END,coalesce(x.set_at,0)
 FROM recordings r LEFT JOIN json_each(r.chapters_json) j
 LEFT JOIN songs s ON s.id=coalesce(j.value->>'song',r.song_id) AND s.workspace_id=r.workspace_id AND s.deleted_at IS NULL
 LEFT JOIN song_refs x ON x.workspace_id=r.workspace_id AND x.song_id=s.id AND x.recording_id=r.id AND (x.chapter=j.value->>'id' AND x.chapter!='' OR x.chapter='' AND j.key=(
 SELECT min(h.key) FROM json_each(r.chapters_json) h WHERE h.value->>'song'=s.id))
 WHERE r.workspace_id=?1 AND r.visibility='band' AND r.parent_id IS NULL AND r.state!='uploading'
 AND (r.catchup_seq>?2 OR r.id IN (SELECT recording_id FROM song_refs WHERE workspace_id=?1 AND catchup_seq>?2))
 AND ((r.catchup_seq>?2 AND r.uploaded_by IS NOT ?3) OR (x.catchup_seq>?2 AND x.set_by IS NOT ?3)) AND `+visibleSQL("?3")+` ORDER BY r.event_id,r.setlist_id,r.id,j.key`, m.Workspace.ID, seen, m.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var last int64
	for rows.Next() {
		it := BandChange{Kind: "recording"}
		var ref, at int64
		if err := rows.Scan(&it.Recording, &it.Day, &it.Event, &it.Set, &it.Version, &it.Song, &it.Title, &it.Start, &it.Take, &it.seq, &it.At, &ref, &at); err != nil {
			return err
		}
		if err := roles.part(ctx, tx, m, &it); err != nil {
			return err
		}
		if ref > seen && it.Mine {
			it.Kind = "reference"
			it.seq = max(ref, it.seq)
			it.At = max(at, it.At)
		} else if it.seq <= seen {
			continue // reference-only updates concern assigned players
		}
		if last != it.Recording {
			c.Items = append(c.Items, it)
			last = it.Recording
			continue
		}
		prev := &c.Items[len(c.Items)-1]
		switch {
		case !it.Take && it.Kind == "reference" && prev.Kind == "reference" && it.Song != prev.Song:
			c.Items = append(c.Items, it)
		case it.Kind == "reference" && (prev.Kind != "reference" || it.seq > prev.seq):
			*prev = it
		case prev.Kind != "reference" && !prev.Mine && it.Mine:
			*prev = it
		}
	}
	return rows.Err()
}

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
type Catchup struct {
	Since   int64        `json:"since,omitempty"`
	Items   []BandChange `json:"items"`
	Receipt string       `json:"receipt,omitempty"`
}

type BandChange struct {
	SongRoleTarget
	Kind      string  `json:"kind"`
	Title     string  `json:"title"`
	At        int64   `json:"at"`
	Thread    int64   `json:"thread,omitempty"`
	Recording int64   `json:"recording,omitempty"`
	Start     float64 `json:"start,omitempty"`
	Day       string  `json:"day,omitempty"`
	Label     string  `json:"label,omitempty"`
	Mine      bool    `json:"mine,omitempty"`
	seq       int64
}

// A receipt binds only visible items to this membership. Validate in the
// same transaction as the write. A changed list requires another look.
// No private activity can be inferred from gaps in sequence numbers.
func (s *Store) Catchup(ctx context.Context, m Member, receipt string) (out Catchup, err error) {
	out.Items = []BandChange{}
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
		if len(out.Items) > 0 {
			slices.SortStableFunc(out.Items, func(a, b BandChange) int { return cmp.Compare(b.seq, a.seq) })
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
	return c.audio(ctx, tx, m, seen)
}

func assignedTo(part SongPart, id int64) bool {
	return part.State == "assigned" && slices.ContainsFunc(part.Players, func(p SongPlayer) bool { return p.ID == id && !p.Offer })
}

// A published take is its own recording. Never follow source_id back to
// the original or include private rounds, even for an uploader or helper.
// A new reference takes precedence over a new take of the same chapter.
func (c *Catchup) audio(ctx context.Context, tx *sql.Tx, m Member, seen int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT r.id,r.day,coalesce(r.event_id,0),coalesce(r.setlist_id,0),
 coalesce(j.value->>'version',r.version_id,0),s.id,s.title,coalesce(j.value->>'start',0),
 CASE WHEN r.uploaded_by IS NOT ?3 THEN r.catchup_seq ELSE 0 END,
 CASE WHEN r.uploaded_by IS NOT ?3 THEN coalesce(r.shared_at,0)*1000 ELSE 0 END,
 CASE WHEN x.set_by IS NOT ?3 THEN coalesce(x.catchup_seq,0) ELSE 0 END,coalesce(x.set_at,0)
 FROM recordings r JOIN json_each(r.chapters_json) j
 JOIN songs s ON s.id=j.value->>'song' AND s.workspace_id=r.workspace_id AND s.deleted_at IS NULL
 LEFT JOIN song_refs x ON x.workspace_id=r.workspace_id AND x.song_id=s.id AND x.recording_id=r.id AND (x.chapter=j.value->>'id' AND x.chapter!='' OR x.chapter='' AND j.key=(
 SELECT min(h.key) FROM json_each(r.chapters_json) h WHERE h.value->>'song'=s.id))
 WHERE r.workspace_id=?1 AND r.visibility='band' AND r.parent_id IS NULL AND r.state!='uploading'
 AND (r.catchup_seq>?2 OR r.id IN (SELECT recording_id FROM song_refs WHERE workspace_id=?1 AND catchup_seq>?2))
 AND ((r.catchup_seq>?2 AND r.uploaded_by IS NOT ?3) OR (x.catchup_seq>?2 AND x.set_by IS NOT ?3)) AND `+visibleSQL("?3")+` ORDER BY r.event_id,r.setlist_id,r.id,j.key`, m.Workspace.ID, seen, m.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	type scope struct{ event, set int64 }
	var current scope
	var plan *rolePlan
	for rows.Next() {
		it := BandChange{Kind: "recording"}
		var ref, at int64
		if err := rows.Scan(&it.Recording, &it.Day, &it.Event, &it.Set, &it.Version, &it.Song, &it.Title, &it.Start, &it.seq, &it.At, &ref, &at); err != nil {
			return err
		}
		if ref > seen {
			it.Kind = "reference"
			it.seq = max(ref, it.seq)
			it.At = max(at, it.At)
		}
		// Resolve the actual arrangement played, including set/event exceptions.
		sc := scope{it.Event, it.Set}
		if plan == nil || sc != current {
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
			current = sc
		}
		target := SongRoleTarget{Song: it.Song, Version: it.Version}
		// A set entry with no pinned version follows the band.
		if target.Version == 0 {
			target.Version = plan.songs[it.Song].band
		}
		for _, t := range plan.targets {
			if t.Song != it.Song || t.Set == 0 && t.Event == 0 {
				continue
			}
			if t.Version == target.Version || t.Version == 0 && target.Version == plan.songs[it.Song].band {
				target = t
				break
			}
		}
		for _, part := range plan.resolve(target).Parts {
			if assignedTo(part, m.ID) {
				it.Label = part.Label
				c.Items = append(c.Items, it)
				break
			}
		}
	}
	return rows.Err()
}

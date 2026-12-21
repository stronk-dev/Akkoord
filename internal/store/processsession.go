package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
)

// SessionPlan belongs to the uploader alone. Every retained recording is
// independent, including takes withdrawn from the band since publication.
type SessionPlan struct {
	Source      int64          `json:"source"`
	Name        string         `json:"name"`
	Rev         int64          `json:"rev"`
	Batch       int64          `json:"batch"`
	Bytes       int64          `json:"bytes"`
	Comments    int            `json:"comments"`
	Chapters    int            `json:"chapters"`
	Unpublished int            `json:"unpublished"`
	Shorts      int            `json:"shorts"`
	Shared      bool           `json:"shared"`
	Takes       []RetainedTake `json:"takes"`
	Blocked     string         `json:"blocked,omitempty"`
	Token       string         `json:"token,omitempty"`
	Cleanup     []int64        `json:"-"`
}

type RetainedTake struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Rev       int64  `json:"rev"`
	Faved     bool   `json:"faved"`
	Reference bool   `json:"reference"`
	Private   bool   `json:"private"`
	Ext       string `json:"-"`
	Size      int64  `json:"-"`
}

func (s *Store) PreviewSession(ctx context.Context, m Member, id int64) (p SessionPlan, err error) {
	err = s.snapshot(ctx, func(tx *sql.Tx) error { return sessionPlan(ctx, tx, m, id, &p) })
	return
}

func sessionPlan(ctx context.Context, tx *sql.Tx, m Member, id int64, p *SessionPlan) error {
	ws := m.Workspace.ID
	err := tx.QueryRowContext(ctx, `SELECT r.id,r.name,r.rev,r.size,json_array_length(r.chapters_json),
 (SELECT count(*) FROM json_each(r.chapters_json) j WHERE NOT EXISTS(
 SELECT 1 FROM recordings t WHERE t.source_id=r.id AND t.source_chapter=json_extract(j.value,'$.id')
 AND t.source_rev>0 AND t.visibility='band' AND t.state!='uploading')),
 r.visibility='band',coalesce(b.id,0)
 FROM recordings r JOIN members m ON m.id=r.uploaded_by AND m.workspace_id=r.workspace_id
 LEFT JOIN publish_batches b ON b.source_id=r.id AND b.workspace_id=r.workspace_id AND b.processed_at IS NULL
 WHERE r.workspace_id=? AND r.id=? AND r.uploaded_by=? AND m.account_id=? AND r.owner_account=m.account_id AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')
 AND r.parent_id IS NULL AND r.source_rev=0 AND r.kind='session' AND r.sample IS NULL AND r.state!='uploading'`,
		ws, id, m.ID, m.Account).Scan(&p.Source, &p.Name, &p.Rev, &p.Bytes, &p.Chapters, &p.Unpublished, &p.Shared, &p.Batch)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if p.Batch == 0 {
		p.Blocked = "unpublished"
		return nil
	}
	p.Cleanup = []int64{id}
	// An active browser render is an uploading child, not a row in jobs.
	// An unclaimed automatic parts job can wait forever on a server with
	// no parts worker. Its FK follows the source. Explicit requests and
	// every live lease must finish before the source can go.
	// Do not unlink a file in use by a job, a member's saved favourite,
	// an alignment, a lesson, or an external publication.
	var busy, used bool
	var partBytes int64
	err = tx.QueryRowContext(ctx, `WITH doomed AS (SELECT id FROM recordings WHERE id=?1 OR parent_id=?1)
 SELECT EXISTS(SELECT 1 FROM jobs WHERE recording_id IN doomed AND
 (state='leased' OR (state='queued' AND (kind!='parts' OR EXISTS(
 SELECT 1 FROM part_requests WHERE recording_id=jobs.recording_id)))))
 OR EXISTS(SELECT 1 FROM recordings WHERE (source_id=?1 OR parent_id=?1) AND state='uploading'),
 EXISTS(SELECT 1 FROM recordings WHERE id IN doomed AND (master OR kept))
 OR EXISTS(SELECT 1 FROM recordings WHERE (source_id=?1 OR parent_id=?1) AND workspace_id IS NOT ?2)
 OR EXISTS(SELECT 1 FROM recording_takes WHERE recording_id IN doomed)
 OR EXISTS(SELECT 1 FROM song_refs WHERE recording_id IN doomed)
 OR EXISTS(SELECT 1 FROM song_alignment_revisions WHERE recording_id IN doomed)
 OR EXISTS(SELECT 1 FROM musician_cards WHERE sample_own IN doomed)
 OR EXISTS(SELECT 1 FROM releases WHERE recording_id IN doomed AND state='live')
 OR EXISTS(SELECT 1 FROM lesson_brief_takes WHERE recording_id IN doomed)
 OR EXISTS(SELECT 1 FROM event_takes WHERE recording_id IN doomed)
 OR EXISTS(SELECT 1 FROM hub_takes WHERE recording_id IN doomed)
 OR EXISTS(SELECT 1 FROM band_page_takes WHERE recording_id IN doomed),
 (SELECT count(*) FROM messages g JOIN conversations c ON c.id=g.conversation_id WHERE c.recording_id IN doomed AND g.deleted=0),
 (SELECT coalesce(sum(bytes),0) FROM recording_parts WHERE recording_id IN doomed)`, id, ws).Scan(&busy, &used, &p.Comments, &partBytes)
	if err != nil {
		return err
	}
	p.Bytes += partBytes
	if busy {
		p.Blocked = "busy"
		return nil
	}
	if used {
		p.Blocked = "in_use"
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT `+recCols+recFrom+`
 WHERE r.source_id=?1 OR r.parent_id=?1
 ORDER BY coalesce((SELECT CAST(j.key AS INTEGER) FROM recordings sr,json_each(sr.chapters_json) j
 WHERE sr.id=?1 AND json_extract(j.value,'$.id')=r.source_chapter),1e9),r.id`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	published := false
	h := sha256.New()
	for rows.Next() {
		r, err := scanRecording(rows)
		if err != nil {
			return err
		}
		if r.Parent == id {
			p.Shorts++
			p.Bytes += r.Size
			p.Cleanup = append(p.Cleanup, r.ID)
			continue
		}
		if r.Uploader != m.ID || r.Batch != p.Batch || r.Parent != 0 || !r.Take || r.Size <= 0 || r.Received != r.Size {
			p.Blocked = "incomplete"
			return nil
		}
		published = published || r.Published()
		p.Takes = append(p.Takes, RetainedTake{ID: r.ID, Name: r.Name, Rev: r.Rev, Faved: r.Faved, Reference: r.Reference, Private: !r.Published(), Ext: r.Ext, Size: r.Size})
		fmt.Fprintf(h, "%d/%s/%d;", r.ID, r.LocalToken, r.Size)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if !published {
		p.Blocked = "unpublished"
		return nil
	}
	// Bind confirmation to this exact preview and generation of every take.
	if err = json.NewEncoder(h).Encode(p); err != nil {
		return err
	}
	fmt.Fprint(h, p.Cleanup)
	p.Token = fmt.Sprintf("%x", h.Sum(nil))
	return nil
}

// ProcessSession validates again under the writer lock. FK SET NULL detaches
// each take without changing its id, file, ratings or audience. The durable
// recording_cleanup trigger owns the unlink only after this transaction.
func (s *Store) ProcessSession(ctx context.Context, m Member, id int64, token string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var p SessionPlan
		if err := sessionPlan(ctx, tx, m, id, &p); err != nil {
			return err
		}
		if token == "" || p.Token != token || p.Blocked != "" {
			return ErrStale
		}
		for i, t := range p.Takes {
			if _, err := tx.ExecContext(ctx, "UPDATE recordings SET batch_position=? WHERE id=? AND source_id=?", i, t.ID, id); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, "UPDATE publish_batches SET processed_at=? WHERE id=? AND source_id=?", nowMS(), p.Batch, id); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM recordings WHERE workspace_id=? AND id=? AND uploaded_by=?", m.Workspace.ID, id, m.ID)
		return err
	})
}

// Ordinary Delete must not bypass the processed-session confirmation. Check
// atomically, including a browser upload that started after opening the page.
func (s *Store) DeleteUnpublishedRecording(ctx context.Context, ws, id int64) error {
	result, err := s.DB.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id=?1 AND id=?2 AND NOT EXISTS
 (SELECT 1 FROM recordings t WHERE t.source_id=?2 AND (t.visibility='band' OR t.state='uploading'))
 AND NOT EXISTS(SELECT 1 FROM jobs WHERE recording_id=?2 AND kind='publish' AND state IN ('queued','leased'))`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return ErrConflict
	}
	return nil
}

func (s *Store) HasPublishedTakes(ctx context.Context, ws, id int64) bool {
	var yes bool
	_ = s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings WHERE workspace_id=? AND source_id=? AND source_rev>0 AND visibility='band' AND state!='uploading' AND parent_id IS NULL)`, ws, id).Scan(&yes)
	return yes
}
func (s *Store) BatchProcessed(ctx context.Context, m Member, id int64) bool {
	var yes bool
	_ = s.DB.QueryRowContext(ctx, `SELECT processed_at IS NOT NULL FROM publish_batches WHERE workspace_id=? AND uploader_id=? AND id=?`, m.Workspace.ID, m.ID, id).Scan(&yes)
	return yes
}

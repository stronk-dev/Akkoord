package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
)

// WorkEdit is one member's offline intent. Compare only the field that
// changed. Completing a task elsewhere must not discard a new note.
type WorkEdit struct {
	Token      string     `json:"token"`
	Action     string     `json:"action"`
	ID         int64      `json:"id"`
	Src        WorkSource `json:"source"`
	Note       string     `json:"note"`
	Done       bool       `json:"done"`
	IDs        []int64    `json:"ids"`
	BeforeNote string     `json:"before_note"`
	BeforeDone bool       `json:"before_done"`
	BeforeIDs  []int64    `json:"before_ids"`
}

// SyncWork dispatches a validated edit. The write and its receipt are one
// transaction. Replays always read the current item, never a cached note.
func (s *Store) SyncWork(ctx context.Context, m Member, e WorkEdit) (*WorkItem, error) {
	var out *WorkItem
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var id int64
		err := tx.QueryRowContext(ctx, `SELECT item_id FROM work_receipts WHERE member_id=? AND token=?`, m.ID, e.Token).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			id, err = applyWork(ctx, tx, m, e)
			if err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO work_receipts(member_id,token,item_id) VALUES(?,?,?)`, m.ID, e.Token, id)
		}
		if err != nil || id == 0 {
			return err
		}
		item, err := scanWork(tx.QueryRowContext(ctx, `SELECT `+workCols+workFrom+` WHERE w.id=? AND w.member_id=?`, id, m.ID))
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err == nil {
			out = &item
		}
		return err
	})
	return out, err
}

func applyWork(ctx context.Context, tx *sql.Tx, m Member, e WorkEdit) (int64, error) {
	switch e.Action {
	case "add":
		var id int64
		var created bool
		err := addWork(ctx, tx, m, e.Src, e.Note, true, &id, &created)
		return id, err
	case "order":
		rows, err := tx.QueryContext(ctx, `SELECT w.id FROM work_items w LEFT JOIN songs s ON s.id=w.song_id
     WHERE w.member_id=? AND w.done_at IS NULL AND w.learn_list IS NULL AND s.deleted_at IS NULL ORDER BY w.pos,w.id`, m.ID)
		if err != nil {
			return 0, err
		}
		defer rows.Close()
		var ids []int64
		for rows.Next() {
			var id int64
			if err = rows.Scan(&id); err != nil {
				return 0, err
			}
			ids = append(ids, id)
		}
		if err = rows.Err(); err != nil {
			return 0, err
		}
		if slices.Equal(ids, e.IDs) {
			return 0, nil
		}
		if !slices.Equal(ids, e.BeforeIDs) {
			return 0, ErrConflict
		}
		wanted := slices.Clone(e.IDs)
		slices.Sort(wanted)
		slices.Sort(ids)
		if !slices.Equal(wanted, ids) {
			return 0, ErrConflict
		}
		for i, id := range e.IDs {
			if _, err = tx.ExecContext(ctx, `UPDATE work_items SET pos=? WHERE id=? AND member_id=?`, i+1, id, m.ID); err != nil {
				return 0, err
			}
		}
		return 0, nil
	}
	var done, learn bool
	var note string
	err := tx.QueryRowContext(ctx, `SELECT done_at IS NOT NULL,note,learn_list IS NOT NULL FROM work_items WHERE member_id=? AND id=?`, m.ID, e.ID).Scan(&done, &note, &learn)
	if errors.Is(err, sql.ErrNoRows) {
		if e.Action == "remove" {
			return 0, nil
		}
		return 0, ErrConflict
	}
	if err != nil {
		return 0, err
	}
	switch e.Action {
	case "note":
		if note != e.BeforeNote && note != e.Note {
			return 0, ErrConflict
		}
		_, err = tx.ExecContext(ctx, `UPDATE work_items SET note=? WHERE id=? AND member_id=?`, e.Note, e.ID, m.ID)
	case "remove":
		if learn || note != e.BeforeNote || done != e.BeforeDone { // the band's Leerlijst items are ticked, not removed
			return 0, ErrConflict
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM work_items WHERE id=? AND member_id=?`, e.ID, m.ID)
		return 0, err
	case "tick":
		if done == e.Done {
			return e.ID, nil
		}
		if done != e.BeforeDone {
			return 0, ErrConflict
		}
		if e.Done {
			_, err = tx.ExecContext(ctx, `UPDATE work_items SET done_at=? WHERE id=? AND member_id=?`, now(), e.ID, m.ID)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE work_items SET done_at=NULL,pos=CASE WHEN learn_list IS NULL THEN (SELECT coalesce(max(pos),0)+1 FROM work_items WHERE member_id=? AND done_at IS NULL) ELSE pos END WHERE id=? AND member_id=?`, m.ID, e.ID, m.ID)
		}
	default:
		return 0, ErrConflict
	}
	return e.ID, err
}

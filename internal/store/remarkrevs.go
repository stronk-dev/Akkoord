package store

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/stronk-dev/akkoord/internal/remark"
)

// When a save replaces the song's head revision (commitRevision's coalesce
// window), the anchors that name the head would point at a revision that is
// gone. They are moved to the replacement in the same transaction, or, when
// one of them cannot be moved for certain, the save keeps the head and adds
// a revision instead.

// anchorMove is one stored anchor to rewrite on the replacing revision.
type anchorMove struct {
	table, col string
	id         int64
	anchor     remark.Anchor
}

// planAnchorMoves lists the anchors on revision old and where they go in
// body; ok is false when one has no certain place there.
func planAnchorMoves(ctx context.Context, tx *sql.Tx, old int64, body string) ([]anchorMove, bool, error) {
	var oldBody string
	if err := tx.QueryRowContext(ctx, `SELECT body FROM revisions WHERE id = ?`, old).Scan(&oldBody); err != nil {
		return nil, false, err
	}
	var moves []anchorMove
	for _, col := range []string{"anchor_json", "second_json"} {
		rows, err := tx.QueryContext(ctx, `SELECT id, `+col+` FROM messages WHERE `+col+` != '' AND json_extract(`+col+`, '$.rev') = ?`, old)
		if err != nil {
			return nil, false, err
		}
		for rows.Next() {
			var id int64
			var raw string
			if err := rows.Scan(&id, &raw); err != nil {
				rows.Close()
				return nil, false, err
			}
			var a remark.Anchor
			if json.Unmarshal([]byte(raw), &a) != nil {
				continue
			}
			n := remark.Reanchor(oldBody, body, a)
			if n == nil {
				rows.Close()
				return nil, false, nil
			}
			moves = append(moves, anchorMove{"messages", col, id, *n})
		}
		rows.Close()
	}
	rows, err := tx.QueryContext(ctx, `SELECT id, section_row FROM conversations WHERE section_rev = ? AND section_row IS NOT NULL`, old)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var row int
		if err := rows.Scan(&id, &row); err != nil {
			return nil, false, err
		}
		n := remark.Reanchor(oldBody, body, remark.Anchor{Kind: remark.KindSection, Rev: old, Row: row, HasRow: true})
		if n == nil {
			return nil, false, nil
		}
		moves = append(moves, anchorMove{"conversations", "section", id, *n})
	}
	return moves, true, rows.Err()
}

// applyAnchorMoves writes the planned anchors on revision rev.
func applyAnchorMoves(ctx context.Context, tx *sql.Tx, moves []anchorMove, rev int64) error {
	for _, mv := range moves {
		mv.anchor.Rev = rev
		var err error
		if mv.table == "conversations" {
			_, err = tx.ExecContext(ctx, `UPDATE conversations SET section_rev = ?, section_row = ? WHERE id = ?`, rev, mv.anchor.Row, mv.id)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE messages SET `+mv.col+` = ? WHERE id = ?`, anchorJSON(mv.anchor), mv.id)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

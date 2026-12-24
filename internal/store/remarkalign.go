package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/remark"
	"github.com/stronk-dev/akkoord/internal/scat"
)

// Mapping through alignment (G25 B8, DESIGN §4f): a remark said at a time on
// a take or on the song's original ("deze 2e stem hier", 0:48–1:04) is drawn
// on the sheet at the lines sung then, when the band has aligned that source
// with the sheet (Meespelen's alignment, song_alignment_revisions). Only the
// band's shared alignment counts, never someone's private draft or an
// automatic proposal nobody confirmed, and only while it still fits the
// audio (its signature); a sheet edited since is followed by moving each
// line's row like any text anchor, and a line whose place is not certain is
// left out. Without an alignment a take remark keeps no place on the sheet
// (Zonder plek op het blad) and an original's remark its section by the `@`
// times. Nothing is sent anywhere: the timings were stored by the band (or
// by the alignment job, which only ever gets audio and returns numbers).

// remarkClock is one aligned source as the remark layer uses it: its sung
// lines on the head text in the source's own clock, and how a recording's
// time becomes that clock (a session chapter starts later and skips cuts).
type remarkClock struct {
	lines []remark.LineTime
	start float64
	end   float64
	cuts  []PracticeSkip
	rec   int64
}

// toClock: a time on the recording as a time on this source's clock, or false outside it.
func (c remarkClock) toClock(t float64) (float64, bool) {
	if c.end > c.start && (t < c.start || t > c.end) {
		return 0, false
	}
	out := t - c.start
	for _, g := range c.cuts {
		if t >= g.End {
			out -= g.End - g.Start
		} else if t > g.Start {
			out -= t - g.Start
		}
	}
	return out, true
}

// remarkClocks reads the song's aligned sources once per layer: shared,
// fitting alignments, their line times moved onto the head text.
func (s *Store) remarkClocks(ctx context.Context, m Member, song int64, texts *revText, head string, headRev int64) map[string][]remarkClock {
	type stored struct {
		src    Alignment
		rev    int64
		blocks []AlignmentBlock
	}
	var got []stored
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		if _, _, err := alignmentMember(ctx, tx, m); err != nil {
			return err
		}
		d, err := alignmentSong(ctx, tx, m.Workspace.ID, song, 0)
		if err != nil {
			return err
		}
		list, _, err := d.list(ctx, tx, m.ID, false)
		if err != nil {
			return err
		}
		current := map[string]Alignment{}
		for _, a := range list.Items {
			current[a.Source] = a
		}
		rows, err := tx.QueryContext(ctx, `SELECT a.source,a.song_rev,a.signature,a.blocks_json FROM song_alignment_revisions a
 WHERE a.id IN (SELECT max(id) FROM song_alignment_revisions WHERE workspace_id=? AND song_id=? AND coalesce(version_id,0)=?
 AND private_member_id IS NULL GROUP BY source)`, d.ws, d.song, d.version)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var source, signature, blocks string
			var rev int64
			if err := rows.Scan(&source, &rev, &signature, &blocks); err != nil {
				return err
			}
			a, ok := current[source]
			if !ok || a.Private || a.Signature != signature {
				continue // a source the viewer may not hear, or audio that changed since
			}
			var b []AlignmentBlock
			if json.Unmarshal([]byte(blocks), &b) != nil || len(b) == 0 {
				continue
			}
			got = append(got, stored{src: a, rev: rev, blocks: b})
		}
		return rows.Err()
	})
	out := map[string][]remarkClock{}
	if err != nil {
		return out
	}
	for _, g := range got {
		body, ok := texts.get(g.rev)
		if !ok {
			continue
		}
		lines := alignedLines(body, g.blocks)
		var moved []remark.LineTime
		for _, l := range lines {
			if g.rev == headRev {
				moved = append(moved, l)
				continue
			}
			// The row on the head text: the whole line as a text anchor, moved for certain or left out.
			n := texts.moved(remark.Anchor{Kind: remark.KindText, Rev: g.rev, Row: l.Row, Col: 0, Row2: l.Row, Col2: len([]rune(lineAt(body, l.Row)))}, head, headRev)
			if n == nil || n.Row != n.Row2 {
				continue
			}
			moved = append(moved, remark.LineTime{Row: n.Row, At: l.At, End: l.End})
		}
		if len(moved) == 0 {
			continue
		}
		c := remarkClock{lines: moved, start: g.src.Start, end: g.src.End, cuts: g.src.Skips, rec: g.src.Recording}
		key := g.src.Source
		if c.rec != 0 {
			key = "rec:" + strconv.FormatInt(c.rec, 10)
		}
		out[key] = append(out[key], c)
	}
	return out
}

func lineAt(body string, row int) string {
	lines := strings.Split(strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(body), "\n")
	if row < 0 || row >= len(lines) {
		return ""
	}
	return lines[row]
}

// alignedLines: each timed sung line of an alignment as its row in body and
// [at, end) on the source's clock. A line without an end runs to the next
// timed line or block, or a few seconds when it is the last.
func alignedLines(body string, blocks []AlignmentBlock) []remark.LineTime {
	rows := scat.AlignmentRows(body)
	type t struct {
		row      int
		at, end  float64
		hasEnd   bool
		blockEnd float64
	}
	var ts []t
	for i, b := range blocks {
		if b.Seq < 0 || b.Seq >= len(rows) {
			continue
		}
		next := -1.0
		if i+1 < len(blocks) {
			next = blocks[i+1].Start
		}
		for j, at := range b.Lines {
			if at < 0 || j >= len(rows[b.Seq]) {
				continue
			}
			x := t{row: rows[b.Seq][j], at: at, blockEnd: next}
			if j < len(b.Ends) && b.Ends[j] > at {
				x.end, x.hasEnd = b.Ends[j], true
			}
			ts = append(ts, x)
		}
	}
	out := make([]remark.LineTime, 0, len(ts))
	for i, x := range ts {
		end := x.end
		if !x.hasEnd {
			end = x.at + 8
			if i+1 < len(ts) && ts[i+1].at > x.at {
				end = ts[i+1].at
			}
			if x.blockEnd > x.at && x.blockEnd < end {
				end = x.blockEnd
			}
		}
		out = append(out, remark.LineTime{Row: x.row, At: x.at, End: end})
	}
	return out
}

// mappedPlace: a take or original's remark on the sheet through its source's
// alignment (dotted, at the lines sung then), or nil when it has none there.
func mappedPlace(a remark.Anchor, head string, clocks map[string][]remarkClock) *remark.Place {
	if a.At == nil {
		return nil
	}
	var cs []remarkClock
	switch a.Kind {
	case remark.KindTake:
		cs = clocks["rec:"+strconv.FormatInt(a.Rec, 10)]
	case remark.KindRef:
		kind, id, _ := strings.Cut(a.Link, ":")
		switch kind {
		case "yt":
			cs = clocks["youtube:"+id]
		case "sp":
			cs = clocks["spotify:"+id]
		}
	}
	for _, c := range cs {
		at, ok := c.toClock(*a.At)
		if !ok {
			continue
		}
		x := remark.Anchor{Kind: a.Kind, Rec: a.Rec, Link: a.Link, At: &at}
		if a.End != nil {
			if e, ok := c.toClock(*a.End); ok {
				x.End = &e
			}
		}
		if p := remark.PlaceOf(x, head, c.lines); p != nil {
			return p
		}
	}
	return nil
}

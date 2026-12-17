package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"sort"

	"github.com/stronk-dev/akkoord/internal/scat"
)

type performanceProposal struct {
	Blocks []AlignmentBlock `json:"blocks"`
	Vocal  bool             `json:"vocal"`
}

// Read all current suggestions in the same snapshot as the member's
// permissions. Only look up concrete sources that need a proposal.
func (d alignmentSheet) attachProposals(ctx context.Context, tx *sql.Tx, items []Alignment) error {
	eligible := make(map[string]*Alignment)
	var ids []int64
	for i := range items {
		a := &items[i]
		if a.Recording != 0 && (a.Stale || len(a.Blocks) == 0) {
			eligible[a.Source] = a
			ids = append(ids, a.Recording)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	keys, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT recording_id,source,signature,vocal,blocks_json FROM song_alignment_proposals
 WHERE workspace_id=? AND recording_id IN (SELECT value FROM json_each(?)) AND song_id=? AND song_rev=?`,
		d.ws, string(keys), d.song, d.rev)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var recording int64
		var source, signature, raw string
		var p performanceProposal
		if err := rows.Scan(&recording, &source, &signature, &p.Vocal, &raw); err != nil {
			return err
		}
		a := eligible[source]
		if a != nil && a.Recording == recording && a.Signature == signature && json.Unmarshal([]byte(raw), &p.Blocks) == nil {
			a.Proposal = p
		}
	}
	return rows.Err()
}

// Estimate a path through onset candidates. An ordered row for each sung
// line uses the lyric syllable count as a duration prior. Instrumental
// sections still consume time. Peaks support rhythm, not word recognition.
func suggestPerformance(weights [][]int, amps []float64, step, duration float64, vocal bool) []AlignmentBlock {
	if len(weights) == 0 || len(weights) > 2048 || step <= 0 || duration <= 0 || len(amps) < 4 {
		return nil
	}
	var peak float64
	for _, v := range amps {
		if !math.IsNaN(v) {
			peak = max(peak, v)
		}
	}
	if peak < .003 || math.IsInf(peak, 0) {
		return nil
	}
	sorted := append([]float64(nil), amps...)
	sort.Float64s(sorted)
	floor := sorted[len(sorted)/10]
	threshold := min(.55*peak, floor+.12*(peak-floor))
	if vocal {
		threshold = min(.45*peak, floor+.075*(peak-floor))
	}
	first, last := 0, len(amps)-1
	for first < last && amps[first] < threshold {
		first++
	}
	for last > first && amps[last] < threshold {
		last--
	}
	if last-first < 3 {
		return nil
	}
	// Integrate an activity clock. Long quiet gaps consume very little vocal
	// time. A nonzero background slope keeps instrumental passages addressable.
	cumulative := make([]float64, len(amps)+1)
	for i := first; i <= last; i++ {
		amount := 1.
		if amps[i] < threshold {
			amount = .36
			if vocal {
				amount = .055
			}
		}
		cumulative[i+1] = cumulative[i] + amount
	}
	type point struct {
		section int
		line    int
		weight  float64
	}
	var path []point
	total := 0.
	for k, section := range weights {
		if len(section) == 0 {
			path = append(path, point{k, -1, total})
			total += 2
			continue
		}
		for j, syllables := range section {
			if len(path) >= 16384 {
				return nil
			}
			path = append(path, point{k, j, total})
			total += math.Sqrt(float64(max(2, min(syllables, 25)))) / 3
		}
	}
	if len(path) > last-first+1 {
		return nil
	}
	// Each point owns the interval bounded by the halfway marks to its
	// neighbours. Snap to sustained rises there, never crossing another cue.
	targets := make([]int, len(path))
	for i, p := range path {
		target := p.weight / total * cumulative[last+1]
		at := first + sort.Search(last-first+1, func(k int) bool { return cumulative[first+k+1] > target })
		if i > 0 {
			at = max(at, targets[i-1]+1)
		}
		targets[i] = min(at, last-(len(path)-1-i))
	}
	// A cumulative target can fall in the middle of a long vocal rest.
	// Move it to the next voiced frame before partitioning the search
	// windows, without consuming the next line's entrance.
	if vocal {
		for i, at := range targets {
			if path[i].line < 0 || amps[at] >= threshold {
				continue
			}
			limit := last + 1
			if i+1 < len(targets) {
				limit = targets[i+1]
			}
			for at < limit && amps[at] < threshold {
				at++
			}
			if at < limit {
				targets[i] = at
			}
		}
	}
	var blocks []AlignmentBlock
	previous := -1
	for i, p := range path {
		ideal := targets[i]
		best := ideal
		if i > 0 {
			lo := (targets[i-1]+ideal)/2 + 1
			hi := last
			if i+1 < len(path) {
				hi = (ideal + targets[i+1]) / 2
			}
			score := -1e9
			for k := lo; k <= hi; k++ {
				attack := (amps[k] + amps[min(k+1, last)] - amps[k-1] - amps[max(0, k-2)]) / (2 * peak)
				closeness := math.Abs(float64(k-ideal)) / float64(max(1, hi-lo))
				value := attack - .44*closeness
				if value > score {
					score = value
					best = k
				}
			}
		}
		t := math.Round(float64(best)*step*1000) / 1000
		if t >= duration {
			return nil
		}
		if previous >= 0 && vocal && p.line >= 0 {
			// If the preceding voice ended well before this entrance, leave
			// a rest rather than illuminating a lyric through the entire solo.
			k := best - 1
			for k > previous && amps[k] < threshold {
				k--
			}
			if float64(best-k)*step > 1.5 {
				b := &blocks[len(blocks)-1]
				if len(b.Lines) > 0 {
					for len(b.Ends) < len(b.Lines) {
						b.Ends = append(b.Ends, -1)
					}
					b.Ends[len(b.Ends)-1] = math.Round(float64(k+1)*step*1000) / 1000
				}
			}
		}
		if p.line <= 0 {
			blocks = append(blocks, AlignmentBlock{Seq: p.section, Start: t})
		}
		if p.line >= 0 {
			b := &blocks[len(blocks)-1]
			b.Lines = append(b.Lines, t)
		}
		previous = best
	}
	return blocks
}

func (s *Store) SavePerformanceProposal(ctx context.Context, ws int64, a Alignment, amps []float64, step float64, vocal bool) error {
	var body string
	err := s.DB.QueryRowContext(ctx, `SELECT r.body FROM revisions r JOIN songs s ON s.id=r.song_id AND s.head_revision_id=r.id
 WHERE s.workspace_id=? AND s.id=? AND r.id=?`, ws, maxVersion(a), a.SongRev).Scan(&body)
	if err == sql.ErrNoRows {
		return ErrStale
	}
	if err != nil {
		return err
	}
	blocks := suggestPerformance(scat.AlignmentWeights(body), amps, step, a.Duration, vocal)
	if len(blocks) == 0 || !validAlignment(blocks, AlignmentSections(body), a.Duration) {
		return nil
	}
	raw, err := json.Marshal(blocks)
	if err != nil {
		return err
	}
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		f, err := features(ctx, tx, ws)
		if err != nil {
			return err
		}
		if !f.Alignment {
			return ErrStale
		}
		d, err := alignmentSong(ctx, tx, ws, a.Song, a.Version)
		if err != nil {
			return err
		}
		if d.rev != a.SongRev {
			return ErrStale
		}
		recs, err := d.recordings(ctx, tx, 0, a.Recording)
		if err != nil {
			return err
		}
		for _, current := range d.audioSources(recs, false) {
			if current.Source != a.Source || current.Signature != a.Signature {
				continue
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO song_alignment_proposals
      (workspace_id, recording_id, song_id,source,song_rev,signature,vocal,blocks_json) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(workspace_id,recording_id,song_id,source) DO UPDATE SET
      song_rev=excluded.song_rev,signature=excluded.signature,vocal=excluded.vocal,blocks_json=excluded.blocks_json
      WHERE excluded.vocal>=vocal OR excluded.signature!=signature OR excluded.song_rev!=song_rev`,
				ws, a.Recording, a.Song, a.Source, a.SongRev, a.Signature, vocal, string(raw))
			return err
		}
		return ErrStale
	})
}

func maxVersion(a Alignment) int64 {
	if a.Version != 0 {
		return a.Version
	}
	return a.Song
}

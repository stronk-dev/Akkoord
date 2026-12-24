package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

// PracticeTake is a single playable chapter on the audio this member may
// actually request. In particular a published take never names its source.
type PracticeTake struct {
	Recording  int64          `json:"recording"`
	Chapter    string         `json:"chapter"`
	Kind       string         `json:"kind"`
	Start      float64        `json:"start"`
	End        float64        `json:"end"`
	Skips      []PracticeSkip `json:"skips"`
	Day        string         `json:"day"`
	Name       string         `json:"name"`
	Title      string         `json:"title"`
	Private    bool           `json:"private,omitempty"`
	Helping    bool           `json:"helping,omitempty"`
	Reference  bool           `json:"reference,omitempty"`
	Good       bool           `json:"good,omitempty"`
	AudioRev   int64          `json:"audio_rev"`
	PartsModel string         `json:"-"`
	PartsReady bool           `json:"parts_ready,omitempty"`
	// Comments: the remarks the viewer may read on this take (VisibleCommentMarks).
	Comments int `json:"comments,omitempty"`
}
type PracticeSkip struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

// PracticeTakes projects the song's chapters, reference and caller's latest
// Goed votes in one read snapshot. The projection omits unrelated chapters,
// private parent identifiers, vote keys, notes and other members' ratings.
func (s *Store) PracticeTakes(ctx context.Context, m Member, song int64) ([]PracticeTake, error) {
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := judgeAccess(ctx, tx, m); err != nil {
		return nil, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT a.take_key FROM take_ratings a WHERE
		a.workspace_id=?1 AND a.member_id=?2 AND a.rating=1 AND NOT EXISTS
		(SELECT 1 FROM take_ratings b WHERE b.workspace_id=a.workspace_id AND b.take_key=a.take_key
		 AND b.member_id=a.member_id AND b.rev>a.rev)`, m.Workspace.ID, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	good := map[string]bool{}
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		good[key] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = tx.QueryContext(ctx, `SELECT r.id, json_extract(j.value,'$.id'), json_extract(j.value,'$.start'),
		json_extract(j.value,'$.end'),CASE WHEN r.source_rev>0 THEN 'take' ELSE r.kind END,r.skips_json,r.day,r.name,coalesce(json_extract(j.value,'$.title'),''),
		r.visibility='private',coalesce(r.uploaded_by,0) != ?2,
		EXISTS (SELECT 1 FROM song_refs x WHERE r.visibility='band' AND x.workspace_id=r.workspace_id
		 AND x.recording_id=r.id AND x.song_id=?3 AND (x.chapter='' OR x.chapter=json_extract(j.value,'$.id'))),
		r.judge_origin,`+judgeChapter+`,r.audio_rev`+partsModelSQL+`
		FROM recordings r CROSS JOIN json_each(r.chapters_json) j
		WHERE r.workspace_id=?1 AND r.parent_id IS NULL AND r.state!='uploading' AND r.kind IN ('session','home')
		AND NOT `+shelvedSQL+` AND `+visibleSQL("?2")+` AND json_extract(j.value,'$.song')=?3 AND json_extract(j.value,'$.id')!=''
		ORDER BY r.day DESC, r.id DESC, j.key DESC`, m.Workspace.ID, m.ID, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PracticeTake{}
	for rows.Next() {
		var t PracticeTake
		var origin, chapter, raw string
		if err := rows.Scan(&t.Recording, &t.Chapter, &t.Start, &t.End, &t.Kind, &raw, &t.Day, &t.Name, &t.Title, &t.Private, &t.Helping,
			&t.Reference, &origin, &chapter, &t.AudioRev, &t.PartsModel); err != nil {
			return nil, err
		}
		t.Helping = t.Private && t.Helping
		t.Good = !t.Private && good[judgeKey(origin, chapter)]
		var skips []PracticeSkip
		if err := json.Unmarshal([]byte(raw), &skips); err != nil {
			return nil, err
		}
		t.Skips = []PracticeSkip{}
		length := t.End - t.Start
		for _, gap := range skips {
			gap.Start = max(t.Start, gap.Start)
			gap.End = min(t.End, gap.End)
			if gap.Start < gap.End {
				t.Skips = append(t.Skips, gap)
				length -= gap.End - gap.Start
			}
		}
		if length > 1e-6 {
			out = append(out, t)
		}
	}
	return out, rows.Err()
}

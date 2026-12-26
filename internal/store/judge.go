package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"strings"
	"unicode/utf8"
)

type JudgeAlias struct {
	Recording int64  `json:"recording"`
	Chapter   string `json:"chapter"`
}

type JudgeVote struct {
	Member  int64  `json:"member"`
	Name    string `json:"name"`
	Rating  int    `json:"rating"` // 0 unrated, 1 Goed, 2 Matig, 3 Weg ermee
	Note    string `json:"note"`
	Propose bool   `json:"propose"`
	Rev     int64  `json:"rev"`
}

type JudgeTake struct {
	JudgeAlias
	Key        string       `json:"key"`
	Song       int64        `json:"song"`
	Title      string       `json:"title"`
	Day        string       `json:"day"`
	Night      string       `json:"night"`
	Start      float64      `json:"start"`
	End        float64      `json:"end"`
	UploadedBy string       `json:"uploaded_by"`
	Reference  bool         `json:"reference"`
	Good       int          `json:"good"`
	OK         int          `json:"ok"`
	Bad        int          `json:"bad"`
	Proposals  int          `json:"proposals"`
	Suggest    bool         `json:"suggest"`
	Favourites int          `json:"favourites"`
	Votes      []JudgeVote  `json:"votes"`
	Aliases    []JudgeAlias `json:"aliases"`
}

type Judge struct {
	Takes    []JudgeTake       `json:"takes"`
	Progress map[string]string `json:"progress"`
}

// Only chapters visible to the entire band can enter the queue, even
// for the uploader and helpers. Skip deleted songs and non-performance
// tracks (original, backing, etc.). No source join: a standalone excerpt
// must work after deletion of its original.
// CROSS JOIN keeps json_each before the song lookup. SQLite otherwise
// expands every recording once per song in this workspace.
const judgeFrom = ` FROM recordings r CROSS JOIN json_each(r.chapters_json) j
	CROSS JOIN songs s ON s.id = json_extract(j.value,'$.song') AND s.workspace_id = r.workspace_id AND s.deleted_at IS NULL
	WHERE r.workspace_id = ?1 AND r.visibility = 'band' AND r.state != 'uploading'
	  AND r.parent_id IS NULL AND r.kind IN ('session','home') AND json_extract(j.value,'$.id') != ''`

// chapterSpanSQL is a chapter's start and end; a chapter stored without them
// (older or hand-made rows) starts at 0 and runs to the end of its recording.
const chapterSpanSQL = `coalesce(json_extract(j.value,'$.start'),0), coalesce(json_extract(j.value,'$.end'),r.duration)`

const judgeChapter = `CASE WHEN r.source_rev > 0 THEN r.source_chapter ELSE json_extract(j.value,'$.id') END`

// A per-recording random salt shared with its excerpts prevents guessing
// private source ids or chapter ids, or correlating siblings by their key.
func judgeKey(origin, chapter string) string {
	sum := sha256.Sum256([]byte(origin + chapter))
	return hex.EncodeToString(sum[:])
}

func judgeAccess(ctx context.Context, tx *sql.Tx, m Member) error {
	var allowed bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM members WHERE workspace_id=? AND id=?
		AND removed_at IS NULL AND tier IN ('lid','invaller'))`, m.Workspace.ID, m.ID).Scan(&allowed); err != nil {
		return err
	}
	if !allowed {
		return ErrForbidden
	}
	return nil
}

// Judge takes a single snapshot so progress, ratings and reference choices
// cannot outlive a change of audience between queries.
func (s *Store) Judge(ctx context.Context, m Member) (Judge, error) {
	out := Judge{Takes: []JudgeTake{}, Progress: map[string]string{}}
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	if err := judgeAccess(ctx, tx, m); err != nil {
		return out, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT r.id, json_extract(j.value,'$.id'), r.judge_origin, `+judgeChapter+`,
		r.source_rev > 0, s.id, s.title, r.day, CASE WHEN r.kind = 'session' THEN `+NightSQL+` ELSE '' END,
		`+chapterSpanSQL+`,
		coalesce((SELECT display_name FROM members WHERE id=r.uploaded_by),''),
		EXISTS (SELECT 1 FROM song_refs x WHERE x.workspace_id=r.workspace_id AND x.song_id=s.id
		  AND x.recording_id=r.id AND x.chapter=json_extract(j.value,'$.id')),
		(SELECT count(*) FROM recording_takes f JOIN members a ON a.id=f.member_id
		  WHERE f.workspace_id=r.workspace_id AND f.song_id=s.id AND f.recording_id=r.id
		  AND f.chapter=json_extract(j.value,'$.id') AND a.removed_at IS NULL AND a.tier IN ('lid','invaller'))
		`+judgeFrom+` ORDER BY r.day DESC, r.id, j.key`, m.Workspace.ID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	index := map[string]int{}
	for rows.Next() {
		var t JudgeTake
		var origin, chapter string
		var excerpt bool
		if err := rows.Scan(&t.Recording, &t.Chapter, &origin, &chapter, &excerpt, &t.Song, &t.Title, &t.Day, &t.Night,
			&t.Start, &t.End, &t.UploadedBy, &t.Reference, &t.Favourites); err != nil {
			return out, err
		}
		t.Key = judgeKey(origin, chapter)
		if i, ok := index[t.Key]; ok {
			// Prefer the rendered audio, keeping the band-visible alternative
			// for chapter rows. Each member can star only one take per song.
			old := &out.Takes[i]
			if excerpt {
				*old, t = t, *old
			}
			old.Aliases = append(old.Aliases, t.JudgeAlias)
			if old.Song == t.Song {
				old.Reference = old.Reference || t.Reference
				old.Favourites += t.Favourites
			}
			continue
		}
		index[t.Key] = len(out.Takes)
		out.Takes = append(out.Takes, t)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	for i := range out.Takes {
		if out.Takes[i].Aliases == nil {
			out.Takes[i].Aliases = []JudgeAlias{}
		}
		out.Takes[i].Votes = []JudgeVote{}
	}
	rows, err = tx.QueryContext(ctx, `SELECT a.take_key, a.member_id, m.display_name, a.rating, a.note, a.propose, a.rev
		FROM take_ratings a JOIN members m ON m.id=a.member_id AND m.workspace_id=a.workspace_id
		WHERE a.workspace_id=? AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')
		AND NOT EXISTS (SELECT 1 FROM take_ratings b WHERE b.workspace_id=a.workspace_id AND b.take_key=a.take_key
		 AND b.member_id=a.member_id AND b.rev>a.rev) ORDER BY a.member_id`, m.Workspace.ID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var v JudgeVote
		if err := rows.Scan(&key, &v.Member, &v.Name, &v.Rating, &v.Note, &v.Propose, &v.Rev); err != nil {
			return out, err
		}
		i, ok := index[key]
		if !ok {
			continue
		}
		t := &out.Takes[i]
		t.Votes = append(t.Votes, v)
		switch v.Rating {
		case 1:
			t.Good++
		case 2:
			t.OK++
		case 3:
			t.Bad++
		}
		if v.Propose {
			t.Proposals++
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	refs := map[int64]int{}
	for _, t := range out.Takes {
		if t.Reference {
			refs[t.Song] = t.Good
		}
	}
	for i := range out.Takes {
		t := &out.Takes[i]
		good, has := refs[t.Song]
		t.Suggest = !t.Reference && (t.Proposals >= 2 || has && t.Good > good)
	}
	rows, err = tx.QueryContext(ctx, `SELECT night, take_key FROM judge_progress WHERE member_id=?`, m.ID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var night, key string
		if err := rows.Scan(&night, &key); err != nil {
			return out, err
		}
		if i, ok := index[key]; ok && out.Takes[i].Night == night {
			out.Progress[night] = key
		}
	}
	return out, rows.Err()
}

// Validate writes against current visibility, never against a cached key.
func judgeOrigin(ctx context.Context, tx *sql.Tx, m Member, key, night string) (string, error) {
	if err := judgeAccess(ctx, tx, m); err != nil {
		return "", err
	}
	rows, err := tx.QueryContext(ctx, `SELECT r.judge_origin, `+judgeChapter+judgeFrom+
		` AND (?2='' OR (r.kind='session' AND (`+NightSQL+`)=?2))`, m.Workspace.ID, night)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	for rows.Next() {
		var origin, chapter string
		if err := rows.Scan(&origin, &chapter); err != nil {
			return "", err
		}
		if judgeKey(origin, chapter) == key {
			return origin, nil
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return "", ErrNotFound
}

// RateTake appends a snapshot at exactly the caller's base revision.
func (s *Store) RateTake(ctx context.Context, m Member, key string, v JudgeVote) error {
	v.Note = strings.TrimSpace(v.Note)
	if v.Rating < 0 || v.Rating > 3 || v.Rev < 0 || utf8.RuneCountInString(v.Note) > 280 {
		return ErrBadChoice
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	origin, err := judgeOrigin(ctx, tx, m, key, "")
	if err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO take_ratings(workspace_id,origin,take_key,member_id,rev,rating,note,propose,created_at)
		SELECT ?1,?2,?3,?4,?5+1,?6,?7,?8,?9 WHERE ?5 = coalesce((SELECT max(rev) FROM take_ratings
		  WHERE workspace_id=?1 AND take_key=?3 AND member_id=?4),0)`,
		m.Workspace.ID, origin, key, m.ID, v.Rev, v.Rating, v.Note, v.Propose, nowMS())
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrConflict
	}
	return tx.Commit()
}

// SetJudgeProgress saves a private cursor and marks that night's invitation read.
func (s *Store) SetJudgeProgress(ctx context.Context, m Member, night, key string) (bool, error) {
	if night == "" {
		return false, ErrBadChoice
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if _, err := judgeOrigin(ctx, tx, m, key, night); err != nil {
		return false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO judge_progress(member_id,night,take_key) VALUES (?,?,?)
		ON CONFLICT(member_id,night) DO UPDATE SET take_key=excluded.take_key`, m.ID, night, key); err != nil {
		return false, err
	}
	if err := syncNights(ctx, tx, m.Workspace.ID, m.ID, "judge_progress"); err != nil {
		return false, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE notices SET read_at=? WHERE member_id=? AND kind='judge' AND what=? AND read_at IS NULL`,
		nowMS(), m.ID, night)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, tx.Commit()
}

// Invite once, at the same commit that makes linked chapters reviewable.
// A batch may arrive one recording at a time. Never use cached counts or
// point a notice at a source recording that could later become private.
func inviteJudge(ctx context.Context, tx *sql.Tx, ws, id int64) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,day,what,created_at)
		SELECT m.id,'judge',n.day,n.night,?3 FROM members m CROSS JOIN
		 (SELECT r.day, `+NightSQL+` AS night`+judgeFrom+` AND r.id=?2 AND r.kind='session' LIMIT 1) n
		 WHERE m.workspace_id=?1 AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')
		 ON CONFLICT(member_id,what) WHERE kind='judge' DO NOTHING`, ws, id, nowMS())
	return err
}

func (s *Store) judgeCounts(ctx context.Context, ws int64) (map[string]int, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT night,count(*) FROM (
		SELECT coalesce(max(CASE WHEN r.source_rev>0 THEN `+NightSQL+` END), max(`+NightSQL+`)) AS night`+
		judgeFrom+` AND r.kind='session' GROUP BY r.judge_origin, `+judgeChapter+`) GROUP BY night`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := map[string]int{}
	for rows.Next() {
		var night string
		var n int
		if err := rows.Scan(&night, &n); err != nil {
			return nil, err
		}
		counts[night] = n
	}
	return counts, rows.Err()
}

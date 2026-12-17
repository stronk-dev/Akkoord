package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// AlignmentBlock indexes the arranged sheet. Repeats have separate blocks.
// A negative sequence marks a gap and -1 in lines or ends means unset.
type AlignmentBlock struct {
	Seq   int       `json:"seq"`
	Start float64   `json:"start"`
	Lines []float64 `json:"lines,omitempty"`
	Ends  []float64 `json:"ends,omitempty"`
}

type AlignmentEdit struct {
	Source    string           `json:"source"`
	Rev       int64            `json:"rev"`
	SongRev   int64            `json:"song_rev"`
	Signature string           `json:"signature"`
	Blocks    []AlignmentBlock `json:"blocks"`
}

type Alignment struct {
	Source    string           `json:"source"`
	Rev       int64            `json:"rev"`
	SongRev   int64            `json:"song_rev"`
	Signature string           `json:"signature"`
	Blocks    []AlignmentBlock `json:"blocks"`
	Author    string           `json:"author"`
	Stale     bool             `json:"stale,omitempty"`
	Writable  bool             `json:"writable"`
	Private   bool             `json:"private,omitempty"`
	Original  bool             `json:"original,omitempty"`
	Proposal  any              `json:"proposal,omitempty"`
	// Internal inputs for server-owned proposals. In particular no parent id
	// or sheet contents are ever sent with a timing.
	Song, Version, Recording int64          `json:"-"`
	Chapter                  string         `json:"-"`
	Duration                 float64        `json:"-"`
	AudioIdentity            string         `json:"-"`
	Start, End               float64        `json:"-"`
	Skips                    []PracticeSkip `json:"-"`
	head                     int64
}

type AlignmentList struct {
	Automatic bool        `json:"automatic"`
	Reason    string      `json:"reason,omitempty"`
	Items     []Alignment `json:"items"`
	Writable  bool        `json:"writable"`
}

// AlignmentSections returns sung line counts in arranged order, never text.
func AlignmentSections(body string) []int {
	counts, _ := scat.AlignmentShape(body)
	return counts
}

func validAlignment(blocks []AlignmentBlock, counts []int, duration float64) bool {
	if blocks == nil || len(blocks) > 2048 {
		return false
	}
	// Provider players do not report a trusted length to the backend.
	if duration <= 0 {
		duration = 24 * 60 * 60
	}
	last := -1.0
	total := 0
	for i, b := range blocks {
		if !(b.Start > last && b.Start >= 0 && b.Start < duration) || b.Seq < -1 || b.Seq >= len(counts) {
			return false
		}
		last = b.Start
		if len(b.Ends) > len(b.Lines) || b.Seq == -1 && len(b.Lines) > 0 || b.Seq >= 0 && len(b.Lines) > counts[b.Seq] {
			return false
		}
		total += len(b.Lines)
		if total > 16384 {
			return false
		}
		limit := duration
		if i+1 < len(blocks) {
			limit = blocks[i+1].Start
		}
		for j := len(b.Lines) - 1; j >= 0; j-- {
			start, end := b.Lines[j], -1.0
			if j < len(b.Ends) {
				end = b.Ends[j]
			}
			if start == -1 && end == -1 {
				continue
			}
			if !(start >= b.Start && start < limit) || end != -1 && !(end > start && end <= limit+1e-6) {
				return false
			}
			limit = start
		}
	}
	return true
}

var (
	ytAlignmentID      = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
	spotifyAlignmentID = regexp.MustCompile(`^[A-Za-z0-9]{10,40}$`)
)

// Mirror song/media.ts. A pasted URL must be a saved header link. This
// is only a comparison of ids; no external request is made.
func alignmentMedia(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" && u.Scheme != "http" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if strings.HasPrefix(host, "www.") {
		host = host[4:]
	} else if strings.HasPrefix(host, "m.") {
		host = host[2:]
	}
	path := strings.FieldsFunc(u.EscapedPath(), func(r rune) bool { return r == '/' })
	switch host {
	case "youtu.be", "youtube.com", "music.youtube.com", "youtube-nocookie.com":
		id := u.Query().Get("v")
		if host == "youtu.be" {
			if len(path) == 0 {
				return ""
			}
			id = path[0]
		} else if !u.Query().Has("v") && len(path) >= 2 {
			switch path[0] {
			case "shorts", "embed", "live", "v":
				id = path[1]
			}
		}
		if ytAlignmentID.MatchString(id) {
			return "youtube:" + id
		}
	case "open.spotify.com":
		var p []string
		for _, v := range path {
			if v != "embed" && !strings.HasPrefix(v, "intl-") {
				p = append(p, v)
			}
		}
		if len(p) >= 2 && spotifyAlignmentID.MatchString(p[1]) {
			switch p[0] {
			case "track", "episode", "album", "playlist":
				return "spotify:" + p[1]
			}
		}
	}
	return ""
}

type alignmentSheet struct {
	ws, song, version, band, rev int64
	body                         string
}

func alignmentSong(ctx context.Context, tx *sql.Tx, ws, song, version int64) (alignmentSheet, error) {
	d := alignmentSheet{ws: ws, song: song, version: version}
	var root int64
	err := tx.QueryRowContext(ctx, `SELECT coalesce(version_of,0) FROM songs WHERE id=? AND workspace_id=? AND deleted_at IS NULL`, song, ws).Scan(&root)
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	if err != nil {
		return d, err
	}
	if root != 0 {
		if version != 0 && version != song {
			return d, ErrNotFound
		}
		d.song, d.version = root, song
	}
	d.band, _, err = songRoot(ctx, tx, ws, d.song)
	if err != nil {
		return d, err
	}
	if d.version == 0 {
		d.version = d.band
	}
	row, parent := d.song, int64(0)
	if d.version != 0 {
		row, parent = d.version, d.song
	}
	err = tx.QueryRowContext(ctx, `SELECT r.id,r.body FROM songs s JOIN revisions r ON r.id=s.head_revision_id AND r.song_id=s.id
 WHERE s.id=? AND s.workspace_id=? AND coalesce(s.version_of,0)=? AND s.deleted_at IS NULL`, row, ws, parent).Scan(&d.rev, &d.body)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return d, err
}

func (d alignmentSheet) source(key string, writable bool) Alignment {
	return Alignment{Source: key, Song: d.song, Version: d.version, SongRev: d.rev, Blocks: []AlignmentBlock{}, Writable: writable}
}

type alignmentChapter struct {
	ID            string
	Song, Version int64
	Start, End    float64
}

// Internal clock identity. Only the playable part of a chapter matters.
// Do not use the recording's general edit revision: notes, markers, tags
// and favourite votes do not move the clock.
type alignmentAudio struct {
	id, version, rev, song int64
	kind, epoch, group     string
	private, edit          bool
	duration               float64
	chapters               []alignmentChapter
	cuts                   []PracticeSkip
}

func (d alignmentSheet) recordings(ctx context.Context, tx *sql.Tx, viewer, only int64) ([]alignmentAudio, error) {
	// The only memberless caller is AlignmentForJob, restricted to one
	// operator-owned recording. Never follow a source_id to its media.
	access := visibleSQL("?2")
	if viewer == 0 {
		if only <= 0 {
			return nil, ErrForbidden
		}
		access = "r.id=?4"
	}
	rows, err := tx.QueryContext(ctx, `SELECT r.id,r.kind,coalesce(r.song_id,0),coalesce(r.version_id,0),r.duration,r.audio_rev,r.alignment_epoch,
 coalesce(r.stem_group,''),r.chapters_json,r.skips_json,r.visibility='private',
 (r.source_rev=0 OR coalesce(r.uploaded_by,0)=?2 OR EXISTS(SELECT 1 FROM recording_helpers h WHERE h.recording_id=r.source_id AND h.member_id=?2))
 FROM recordings r WHERE r.workspace_id=?1 AND r.state!='uploading' AND r.parent_id IS NULL AND (?4=0 OR r.id=?4)
 AND `+access+` AND NOT `+shelvedSQL+`
 AND (?3=0 OR r.song_id=?3 OR (r.kind IN ('session','home') AND EXISTS(SELECT 1 FROM json_each(r.chapters_json) j WHERE j.value->>'song'=?3)))
 ORDER BY r.created_at DESC,r.id DESC`, d.ws, viewer, d.song, only)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []alignmentAudio
	for rows.Next() {
		var rec alignmentAudio
		var chapters, cuts string
		if err := rows.Scan(&rec.id, &rec.kind, &rec.song, &rec.version, &rec.duration, &rec.rev, &rec.epoch, &rec.group, &chapters, &cuts, &rec.private, &rec.edit); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(chapters), &rec.chapters); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(cuts), &rec.cuts); err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

func alignmentDigest(values ...any) string {
	h := sha256.New()
	for _, v := range values {
		_ = json.NewEncoder(h).Encode(v)
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (d alignmentSheet) matches(version int64) bool {
	if version == 0 {
		version = d.band
	}
	return d.version == version
}

func (d alignmentSheet) audioSources(records []alignmentAudio, writable bool) []Alignment {
	var out []Alignment
	for _, rec := range records {
		if rec.song == d.song && rec.kind != KindSession && d.matches(rec.version) {
			a := d.source("t"+strconv.FormatInt(rec.id, 10), writable && rec.edit)
			a.Recording, a.Private, a.Duration, a.Original = rec.id, rec.private, rec.duration, rec.kind == KindOriginal
			a.End = rec.duration
			a.AudioIdentity = alignmentDigest(rec.id, rec.epoch, rec.rev)
			a.Signature = alignmentDigest(a.Source, rec.kind, rec.rev, rec.epoch, rec.duration, rec.group)
			out = append(out, a)
		}
		if rec.kind != KindSession && rec.kind != KindHome {
			continue
		}
		for _, c := range rec.chapters {
			if c.Song != d.song || c.ID == "" || !d.matches(c.Version) {
				continue
			}
			a := d.source(fmt.Sprintf("take:%d:%s", rec.id, c.ID), writable && rec.edit)
			a.Recording, a.Chapter, a.Private = rec.id, c.ID, rec.private
			a.Duration = c.End - c.Start
			var cuts []PracticeSkip
			for _, gap := range rec.cuts {
				gap.Start = max(gap.Start, c.Start)
				gap.End = min(gap.End, c.End)
				if gap.Start >= gap.End {
					continue
				}
				a.Duration -= gap.End - gap.Start
				cuts = append(cuts, gap)
			}
			if a.Duration <= 1e-6 {
				continue
			}
			a.Start, a.End, a.Skips = c.Start, c.End, cuts
			a.AudioIdentity = alignmentDigest(rec.id, rec.epoch, rec.rev)
			a.Signature = alignmentDigest(a.Source, rec.kind, rec.rev, rec.epoch, c.Start, c.End, cuts)
			out = append(out, a)
		}
	}
	return out
}

// AlignmentForJob is for the local proposal worker. It resolves the exact
// performance and sheet clock without reading anyone's alignment drafts.
// A blank chapter denotes a loose track, never a full rehearsal session.
func (s *Store) AlignmentForJob(ctx context.Context, ws, song, recording int64, chapter string) (Alignment, error) {
	var item Alignment
	if ws <= 0 || song <= 0 || recording <= 0 {
		return item, ErrNotFound
	}
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		d := alignmentSheet{ws: ws, song: song}
		records, err := d.recordings(ctx, tx, 0, recording)
		if err != nil {
			return err
		}
		if len(records) != 1 {
			return ErrNotFound
		}
		ver := records[0].version
		if chapter != "" {
			for _, c := range records[0].chapters {
				if c.ID == chapter && c.Song == song {
					ver = c.Version
					break
				}
			}
		}
		d, err = alignmentSong(ctx, tx, ws, song, ver)
		if err != nil {
			return err
		}
		for _, a := range d.audioSources(records, false) {
			if a.Chapter == chapter {
				item = a
				return nil
			}
		}
		return ErrNotFound
	})
	return item, err
}

func alignmentMember(ctx context.Context, tx *sql.Tx, m Member) (name string, writable bool, err error) {
	err = tx.QueryRowContext(ctx, `SELECT m.display_name,w.status!='readonly' FROM members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.workspace_id=? AND m.id=? AND m.account_id=? AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')`, m.Workspace.ID, m.ID, m.Account).Scan(&name, &writable)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrForbidden
	}
	return
}

// Start with today's eligible sources. A revision row can never give its
// reader access to a recording, version, private parent or former link.
func (d alignmentSheet) list(ctx context.Context, tx *sql.Tx, viewer int64, writable bool) (AlignmentList, []int, error) {
	list := AlignmentList{Items: []Alignment{}, Writable: writable}
	counts, links := scat.AlignmentShape(d.body)
	bySource := map[string]int{}
	for _, link := range links {
		key := alignmentMedia(link)
		if _, ok := bySource[key]; ok || key == "" {
			continue
		}
		a := d.source(key, writable)
		a.Signature = alignmentDigest(key)
		bySource[key] = len(list.Items)
		list.Items = append(list.Items, a)
	}
	records, err := d.recordings(ctx, tx, viewer, 0)
	if err != nil {
		return list, nil, err
	}
	for _, a := range d.audioSources(records, writable) {
		bySource[a.Source] = len(list.Items)
		list.Items = append(list.Items, a)
	}
	rows, err := tx.QueryContext(ctx, `SELECT a.source,a.id,a.rev,a.song_rev,a.signature,a.blocks_json,coalesce(m.display_name,''),a.private_member_id IS NOT NULL
 FROM song_alignment_revisions a LEFT JOIN members m ON m.id=a.author_id AND m.workspace_id=a.workspace_id
 WHERE a.id IN (SELECT max(id) FROM song_alignment_revisions WHERE workspace_id=? AND song_id=? AND coalesce(version_id,0)=?
 AND coalesce(private_member_id,0) IN (0,?) GROUP BY source,private_member_id)`, d.ws, d.song, d.version, viewer)
	if err != nil {
		return list, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var source, signature, blocks, author string
		var head, rev, sheetRev int64
		var private bool
		if err := rows.Scan(&source, &head, &rev, &sheetRev, &signature, &blocks, &author, &private); err != nil {
			return list, nil, err
		}
		i, ok := bySource[source]
		if !ok || list.Items[i].Private != private {
			continue
		}
		a := &list.Items[i]
		a.head, a.Rev, a.Author = head, rev, author
		if err := json.Unmarshal([]byte(blocks), &a.Blocks); err != nil {
			return list, nil, err
		}
		a.Stale = len(a.Blocks) > 0 && (a.SongRev != sheetRev || a.Signature != signature)
	}
	return list, counts, rows.Err()
}

func (s *Store) Alignments(ctx context.Context, m Member, song, version int64) (list AlignmentList, err error) {
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		_, writable, err := alignmentMember(ctx, tx, m)
		if err != nil {
			return err
		}
		d, err := alignmentSong(ctx, tx, m.Workspace.ID, song, version)
		if err != nil {
			return err
		}
		list, _, err = d.list(ctx, tx, m.ID, writable)
		if err != nil {
			return err
		}
		f, err := features(ctx, tx, m.Workspace.ID)
		if err != nil {
			return err
		}
		if !f.Alignment {
			list.Reason = "plan"
			return nil
		}
		list.Automatic = true
		return d.attachProposals(ctx, tx, list.Items)
	})
	return list, err
}

func (s *Store) SaveAlignment(ctx context.Context, m Member, song, version int64, edit AlignmentEdit) (out Alignment, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		// Reserve SQLite's writer before reading the three base tokens. A
		// concurrent save or withdrawal then sees the new head, not SQLITE_BUSY.
		if _, err := tx.ExecContext(ctx, "UPDATE song_alignment_revisions SET rev=rev WHERE 0"); err != nil {
			return err
		}
		name, writable, err := alignmentMember(ctx, tx, m)
		if err != nil {
			return err
		}
		if !writable {
			return ErrForbidden
		}
		d, err := alignmentSong(ctx, tx, m.Workspace.ID, song, version)
		if err != nil {
			return err
		}
		list, counts, err := d.list(ctx, tx, m.ID, writable)
		if err != nil {
			return err
		}
		for _, a := range list.Items {
			if a.Source != edit.Source {
				continue
			}
			if !a.Writable {
				return ErrForbidden
			}
			out = a
			if edit.Rev != a.Rev || edit.SongRev != a.SongRev || edit.Signature != a.Signature {
				return ErrStale
			}
			if !validAlignment(edit.Blocks, counts, a.Duration) {
				return ErrBadChoice
			}
			raw, err := json.Marshal(edit.Blocks)
			if err != nil {
				return ErrBadChoice
			}
			private := int64(0)
			if a.Private {
				private = m.ID
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO song_alignment_revisions(workspace_id,song_id,version_id,recording_id,source,private_member_id,
 rev,base_id,song_rev,signature,blocks_json,author_id) VALUES(?,?,nullif(?,0),nullif(?,0),?,nullif(?,0),?,nullif(?,0),?,?,?,?)`,
				d.ws, d.song, d.version, a.Recording, a.Source, private, a.Rev+1, a.head, a.SongRev, a.Signature, string(raw), m.ID)
			if err != nil {
				return err
			}
			out.Rev++
			out.Stale = false
			out.Author = name
			out.Blocks = edit.Blocks
			return nil
		}
		return ErrNotFound
	})
	return
}

// AlignmentHistory uses the same visibility gates as editing. A historical
// snapshot carries its own clock tokens, not the current edit base.
func (s *Store) AlignmentHistory(ctx context.Context, m Member, song, version int64, source string, before int64) ([]Alignment, error) {
	var out []Alignment
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		_, writable, err := alignmentMember(ctx, tx, m)
		if err != nil {
			return err
		}
		d, err := alignmentSong(ctx, tx, m.Workspace.ID, song, version)
		if err != nil {
			return err
		}
		list, _, err := d.list(ctx, tx, m.ID, writable)
		if err != nil {
			return err
		}
		for _, a := range list.Items {
			if a.Source != source {
				continue
			}
			var private int64
			if a.Private {
				private = m.ID
			}
			rows, err := tx.QueryContext(ctx, `SELECT h.rev,h.song_rev,h.signature,h.blocks_json,coalesce(m.display_name,'') FROM song_alignment_revisions h
 LEFT JOIN members m ON m.id=h.author_id AND m.workspace_id=h.workspace_id
 WHERE h.workspace_id=? AND h.song_id=? AND coalesce(h.version_id,0)=? AND coalesce(h.private_member_id,0)=?
 AND h.source=? AND (?=0 OR h.rev<?) ORDER BY h.rev DESC LIMIT 25`, d.ws, d.song, d.version, private, source, before, before)
			if err != nil {
				return err
			}
			defer rows.Close()
			out = []Alignment{}
			for rows.Next() {
				var raw string
				h := Alignment{Source: a.Source, Private: a.Private}
				if err := rows.Scan(&h.Rev, &h.SongRev, &h.Signature, &raw, &h.Author); err != nil {
					return err
				}
				if err := json.Unmarshal([]byte(raw), &h.Blocks); err != nil {
					return err
				}
				h.Stale = a.Signature != h.Signature || a.SongRev != h.SongRev
				out = append(out, h)
			}
			return rows.Err()
		}
		return ErrNotFound
	})
	return out, err
}

package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Photos and videos of a night (docs/SESSION_PHOTOS.md, migration 0028).
//
// The store only reads and writes rows. Who may see a row is decided in one
// place, server.mayViewMedia, which every list, file, mark, card and live
// event goes through; the queries here never decide visibility on their own
// (they may only narrow: a band, a night, a time window).

// Night is the unit photos belong to: a day, optionally its part and a
// planner event (the same key the Opnames library groups sessions on).
type Night struct {
	Day   string `json:"day"`
	Part  string `json:"part,omitempty"`
	Event int64  `json:"event,omitempty"`
}

// Key is the night in a URL: the Opnames library's session key (NightKey,
// "n2026-12-12_avond_5"; event 0 without one), so a session and its album
// are one thing.
func (n Night) Key() string { return NightKey(n.Day, n.Part, n.Event) }

var nightRE = regexp.MustCompile(`^n(\d{4}-\d{2}-\d{2})_(middag|avond|)_(\d{1,15})$`)

// ParseNight reads a Key (false: not one).
func ParseNight(key string) (Night, bool) {
	m := nightRE.FindStringSubmatch(key)
	if m == nil {
		return Night{}, false
	}
	n := Night{Day: m[1], Part: m[2]}
	n.Event, _ = strconv.ParseInt(m[3], 10, 64)
	return n, true
}

// Media is one photo or video.
type Media struct {
	HasReplay        bool    `json:"-"`
	SourceEncoder    bool    `json:"-"`
	SourceStream     int64   `json:"-"`
	SourceMoment     int64   `json:"-"`
	SourcePart       int     `json:"-"`
	SessionRecording int64   `json:"-"`
	ID               int64   `json:"id"`
	Workspace        int64   `json:"-"`
	Song             int64   `json:"song,omitempty"`
	CardVideo        bool    `json:"card_video,omitempty"`
	FWExpiry         int64   `json:"-"`
	Shown            bool    `json:"shown,omitempty"`
	Night            Night   `json:"night"`
	Uploader         int64   `json:"uploader"`
	UploadedBy       string  `json:"uploaded_by"`
	Kind             string  `json:"kind"`  // photo | video | voice | file ('' until the first chunk named it; voice and file: attachments only)
	State            string  `json:"state"` // uploading | processing | ready | failed
	SharedAt         int64   `json:"shared_at,omitempty"`
	Name             string  `json:"name"`
	Ext              string  `json:"ext"`
	Mime             string  `json:"type"`
	Size             int64   `json:"size"`
	Received         int64   `json:"received"`
	SHA              string  `json:"-"`
	ClientKey        string  `json:"-"`
	TakenAt          int64   `json:"taken_at"`
	TakenSrc         string  `json:"taken_src"`
	Width            int     `json:"width,omitempty"`
	Height           int     `json:"height,omitempty"`
	Duration         float64 `json:"duration,omitempty"`
	Thumb            bool    `json:"thumb,omitempty"`
	Display          bool    `json:"display,omitempty"`
	Poster           bool    `json:"poster,omitempty"`
	Stream           string  `json:"stream,omitempty"`
	LowCopy          bool    `json:"low_copy,omitempty"`
	Bytes            int64   `json:"-"`
	Warn             string  `json:"warn,omitempty"`
	Error            string  `json:"error,omitempty"`
	CreatedAt        int64   `json:"created_at"`
	// Conv and Message: an attachment of a conversation (attachments.go);
	// Message is 0 until it is sent. Readers follow the conversation.
	Conv    int64 `json:"conv,omitempty"`
	Message int64 `json:"message,omitempty"`
}

const mediaCols = `m.id, coalesce(m.workspace_id, 0), m.day, m.part, m.event_id, coalesce(m.uploader_id, 0), coalesce(u.display_name, ''),
	m.kind, m.state, coalesce(m.shared_at, 0), m.name, m.ext, m.mime, m.size, m.received, m.sha256, m.client_key,
	m.taken_at, m.taken_src, m.width, m.height, m.duration, m.thumb, m.display, m.poster, m.stream, m.low_copy, m.bytes, m.warn, m.error, m.created_at,
 coalesce(m.song_id,0),m.card_video,CASE WHEN m.card_video THEN EXISTS(SELECT 1 FROM card_recordings c WHERE c.media_id=m.id AND shown_on IS NOT NULL) ELSE 0 END
	,coalesce((SELECT f.expires_at FROM fw_objects f WHERE f.media_id=m.id AND f.only_copy AND f.video_role='original' AND f.state='ready'),0)
 ,coalesce(m.source_stream,0),coalesce(m.source_moment,0),m.source_part,coalesce(m.session_recording,0),coalesce((SELECT encoder FROM live_streams WHERE id=m.source_stream),0),
 EXISTS(SELECT 1 FROM live_streams l WHERE l.id=m.source_stream AND m.source_moment IS NULL AND l.state='ended' AND l.audience='public' AND l.rights AND (l.replay='always' OR l.replay='30d' AND l.replay_until>unixepoch())),
 coalesce(m.conversation_id,0),coalesce(m.message_id,0)
 FROM media m LEFT JOIN members u ON u.id = m.uploader_id`

func scanMedia(sc interface{ Scan(...any) error }) (Media, error) {
	var m Media
	err := sc.Scan(&m.ID, &m.Workspace, &m.Night.Day, &m.Night.Part, &m.Night.Event, &m.Uploader, &m.UploadedBy,
		&m.Kind, &m.State, &m.SharedAt, &m.Name, &m.Ext, &m.Mime, &m.Size, &m.Received, &m.SHA, &m.ClientKey,
		&m.TakenAt, &m.TakenSrc, &m.Width, &m.Height, &m.Duration, &m.Thumb, &m.Display, &m.Poster, &m.Stream, &m.LowCopy, &m.Bytes, &m.Warn, &m.Error, &m.CreatedAt, &m.Song, &m.CardVideo, &m.Shown, &m.FWExpiry, &m.SourceStream, &m.SourceMoment, &m.SourcePart, &m.SessionRecording, &m.SourceEncoder, &m.HasReplay, &m.Conv, &m.Message)
	return m, err
}

func (s *Store) mediaWhere(ctx context.Context, where string, args ...any) ([]Media, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+mediaCols+` WHERE `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Media{}
	for rows.Next() {
		m, err := scanMedia(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// ValidEvent: event is 0 or a planner event of band ws.
func (s *Store) ValidEvent(ctx context.Context, ws, event int64) bool {
	if event == 0 {
		return true
	}
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE id = ? AND workspace_id = ?)`, event, ws).Scan(&ok)
	return ok
}

// CreateMedia inserts an upload in progress.
func (s *Store) CreateMedia(ctx context.Context, m Media) (Media, error) {
	at := nowMS()
	err := s.DB.QueryRowContext(ctx, `INSERT INTO media(workspace_id, day, part, event_id, uploader_id, kind, name, ext, mime, size,
		sha256, client_key, taken_at, taken_src, created_at, updated_at,song_id,conversation_id,duration) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
		m.Workspace, m.Night.Day, m.Night.Part, m.Night.Event, m.Uploader, m.Kind, m.Name, m.Ext, m.Mime, m.Size,
		m.SHA, m.ClientKey, m.TakenAt, m.TakenSrc, at, at, nullable(m.Song), nullable(m.Conv), m.Duration).Scan(&m.ID)
	if err != nil {
		return m, err
	}
	if err := syncNights(ctx, s.DB, m.Workspace, m.Uploader, nightMedia.name); err != nil {
		return m, err
	}
	return s.MediaByID(ctx, m.Workspace, m.ID)
}

// MediaByID is one row of band ws (ErrNotFound).
func (s *Store) MediaByID(ctx context.Context, ws, id int64) (Media, error) {
	m, err := scanMedia(s.DB.QueryRowContext(ctx, `SELECT `+mediaCols+` WHERE m.workspace_id = ? AND m.id = ?`, ws, id))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// MediaByIDAny is one row whatever its band (the separate media host, whose
// signed URL names the band).
func (s *Store) MediaByIDAny(ctx context.Context, id int64) (Media, error) {
	m, err := scanMedia(s.DB.QueryRowContext(ctx, `SELECT `+mediaCols+` WHERE m.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// MediaByClientKey is the uploader's row for a device key (ErrNotFound).
func (s *Store) MediaByClientKey(ctx context.Context, ws, uploader int64, key string) (Media, error) {
	m, err := scanMedia(s.DB.QueryRowContext(ctx, `SELECT `+mediaCols+` WHERE m.workspace_id = ? AND m.uploader_id = ? AND m.client_key = ?`, ws, uploader, key))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// MediaBySHA lists the band's complete rows with these bytes (the caller
// keeps those the uploader may see).
func (s *Store) MediaBySHA(ctx context.Context, ws int64, sha string) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id = ? AND m.sha256 = ? AND m.state != 'uploading' AND m.conversation_id IS NULL ORDER BY m.id`, ws, sha)
}

// NightMedia lists every row of one night, oldest capture first.
func (s *Store) NightMedia(ctx context.Context, ws int64, n Night) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id = ?1 AND `+mediaAtNight("m", "?2", "?3", "?4")+` ORDER BY m.taken_at, m.id`, ws, n.Day, n.Part, n.Event)
}

// BandMedia lists every complete row of the band (the nights overview).
func (s *Store) BandMedia(ctx context.Context, ws int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id = ? AND m.day!='' AND m.state != 'uploading' ORDER BY m.day DESC, m.taken_at, m.id`, ws)
}

// MediaTakenBetween lists the band's rows captured in [from, to] (unix ms).
func (s *Store) MediaTakenBetween(ctx context.Context, ws, from, to int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id = ? AND m.day!='' AND m.taken_at BETWEEN ? AND ? AND m.state != 'uploading' ORDER BY m.taken_at, m.id`, ws, from, to)
}

// MediaIDs lists rows of band ws by id.
func (s *Store) MediaIDs(ctx context.Context, ws int64, ids []int64) ([]Media, error) {
	if len(ids) == 0 {
		return []Media{}, nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := []any{ws}
	for _, id := range ids {
		args = append(args, id)
	}
	return s.mediaWhere(ctx, `m.workspace_id = ? AND m.id IN (`+ph+`) ORDER BY m.id`, args...)
}

// SetMediaReceived records the contiguous bytes on disk.
func (s *Store) SetMediaReceived(ctx context.Context, id, n int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE media SET received = ?, updated_at = ? WHERE id = ?`, n, nowMS(), id)
	return err
}

// SetMediaType records what the first chunk turned out to be.
func (s *Store) SetMediaType(ctx context.Context, id int64, kind, ext, mime string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE media SET kind = ?, ext = ?, mime = ?, updated_at = ? WHERE id = ?`, kind, ext, mime, nowMS(), id)
	return err
}

// SaveMedia writes what processing found and made (not the night, uploader or sharing).
func (s *Store) SaveMedia(ctx context.Context, m Media) error {
	return saveMedia(ctx, s.DB, m)
}

func (s *Store) SaveProcessedMedia(ctx context.Context, m Media, install func(*Media) error) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		if err := install(&m); err != nil {
			return err
		}
		return saveMedia(ctx, tx, m)
	})
}

func saveMedia(ctx context.Context, q queryer, m Media) error {
	res, err := q.ExecContext(ctx, `UPDATE media SET kind = ?, state = ?, ext = ?, mime = ?, size = ?, received = ?, sha256 = ?,
		taken_at = ?, taken_src = ?, width = ?, height = ?, duration = ?, thumb = ?, display = ?, poster = ?, stream = ?, low_copy = ?, bytes = ?,
		warn = ?, error = ?, updated_at = ? WHERE id = ?`,
		m.Kind, m.State, m.Ext, m.Mime, m.Size, m.Received, m.SHA, m.TakenAt, m.TakenSrc, m.Width, m.Height, m.Duration,
		m.Thumb, m.Display, m.Poster, m.Stream, m.LowCopy, m.Bytes, m.Warn, m.Error, nowMS(), m.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ShareMedia moves uploader's ready tray items with these ids to the band;
// it returns the ids that changed.
func (s *Store) ShareMedia(ctx context.Context, ws, uploader int64, ids []int64) ([]int64, error) {
	out := []int64{}
	at := nowMS()
	for _, id := range ids {
		res, err := s.DB.ExecContext(ctx, `UPDATE media SET shared_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND uploader_id = ?
			AND shared_at IS NULL AND state = 'ready' AND warn = '' AND conversation_id IS NULL`, at, at, id, ws, uploader)
		if err != nil {
			return out, err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			out = append(out, id)
		}
	}
	return out, nil
}

// DeleteMedia removes a row.
func (s *Store) DeleteMedia(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM media WHERE workspace_id = ? AND id = ?`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// BandMediaBytes is what the band's media take on disk (quota).
func (s *Store) BandMediaBytes(ctx context.Context, ws int64) (int64, error) {
	var n int64
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(max(bytes, size)), 0) FROM media WHERE workspace_id = ?`, ws).Scan(&n)
	return n, err
}

// AbandonedMedia lists uploads untouched since before (unix ms).
func (s *Store) AbandonedMedia(ctx context.Context, before int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.state = 'uploading' AND m.updated_at < ?`, before)
}

// MediaToDerive lists videos that still miss work a server with ffmpeg does
// (processing, a poster, a playback copy), and photos without a thumb.
func (s *Store) MediaToDerive(ctx context.Context) ([]Media, error) {
	return s.mediaWhere(ctx, `(m.workspace_id IS NOT NULL OR m.card_video) AND ((m.state = 'processing') OR (m.state = 'ready' AND m.kind = 'video' AND `+videoCache+` AND (m.stream = '' OR m.poster = 0 OR (m.low_copy=0 AND `+videoSmall+`)) AND m.error = ''))`)
}

// NightInfo is a night's settings.
type NightInfo struct {
	Aanhang   bool   `json:"aanhang"`
	AanhangBy string `json:"aanhang_by,omitempty"`
	Cover     int64  `json:"cover,omitempty"`
	CoverBy   string `json:"cover_by,omitempty"`
}

// NightSettings reads a night's settings (zero when none were set).
func (s *Store) NightSettings(ctx context.Context, ws int64, n Night) (NightInfo, error) {
	var ni NightInfo
	err := s.DB.QueryRowContext(ctx, `SELECT g.aanhang, coalesce(a.display_name, ''), coalesce(g.cover_id, 0), coalesce(c.display_name, '')
		FROM media_nights g LEFT JOIN members a ON a.id = g.aanhang_by LEFT JOIN members c ON c.id = g.cover_by
		WHERE g.workspace_id = ? AND g.day = ? AND g.part = ? AND g.event_id = ?`, ws, n.Day, n.Part, n.Event).Scan(&ni.Aanhang, &ni.AanhangBy, &ni.Cover, &ni.CoverBy)
	if errors.Is(err, sql.ErrNoRows) {
		return ni, nil
	}
	return ni, err
}

// AllNightSettings reads every night of the band that has settings, by key.
func (s *Store) AllNightSettings(ctx context.Context, ws int64) (map[string]NightInfo, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT day, part, event_id, aanhang, coalesce(cover_id, 0) FROM media_nights WHERE workspace_id = ?`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]NightInfo{}
	for rows.Next() {
		var n Night
		var ni NightInfo
		if err := rows.Scan(&n.Day, &n.Part, &n.Event, &ni.Aanhang, &ni.Cover); err != nil {
			return nil, err
		}
		out[n.Key()] = ni
	}
	return out, rows.Err()
}

// SetNightAanhang switches "Ook voor aanhang" for a whole night.
func (s *Store) SetNightAanhang(ctx context.Context, ws int64, n Night, on bool, by int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO media_nights(workspace_id, day, part, event_id, aanhang, aanhang_by, aanhang_at) VALUES (?,?,?,?,?,?,?)
		ON CONFLICT DO UPDATE SET aanhang = excluded.aanhang, aanhang_by = excluded.aanhang_by, aanhang_at = excluded.aanhang_at`,
		ws, n.Day, n.Part, n.Event, on, by, nowMS())
	if err != nil {
		return err
	}
	return syncNights(ctx, s.DB, ws, by, nightAlbums.name)
}

// SetNightCover picks the night's cover (0: back to the default).
func (s *Store) SetNightCover(ctx context.Context, ws int64, n Night, cover, by int64) error {
	var c any
	if cover != 0 {
		c = cover
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO media_nights(workspace_id, day, part, event_id, cover_id, cover_by, cover_at) VALUES (?,?,?,?,?,?,?)
		ON CONFLICT DO UPDATE SET cover_id = excluded.cover_id, cover_by = excluded.cover_by, cover_at = excluded.cover_at`,
		ws, n.Day, n.Part, n.Event, c, by, nowMS())
	if err != nil {
		return err
	}
	return syncNights(ctx, s.DB, ws, by, nightAlbums.name)
}

// Clock is a recording's wall-clock start as stored.
type Clock struct {
	Start  int64  `json:"start"` // unix ms, as the device said
	Src    string `json:"src"`   // start | file_end | created
	Offset int64  `json:"offset"`
}

// RecClock reads a recording's clock (false: none stored).
func (s *Store) RecClock(ctx context.Context, rec int64) (Clock, bool) {
	var c Clock
	err := s.DB.QueryRowContext(ctx, `SELECT start_ms, src, offset_ms FROM recording_clocks WHERE recording_id = ?`, rec).Scan(&c.Start, &c.Src, &c.Offset)
	return c, err == nil
}

// SetRecClock stores a recording's start (from its device) and keeps the nudge.
func (s *Store) SetRecClock(ctx context.Context, rec, start int64, src string, by int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO recording_clocks(recording_id, start_ms, src, set_by, updated_at) VALUES (?,?,?,?,?)
		ON CONFLICT DO UPDATE SET start_ms = excluded.start_ms, src = excluded.src, set_by = excluded.set_by, updated_at = excluded.updated_at`,
		rec, start, src, by, nowMS())
	return err
}

// SetRecClockOffset stores the nudge; a recording without a stored start
// gets its creation time as one first (start, src: what the caller derived).
func (s *Store) SetRecClockOffset(ctx context.Context, rec, start int64, src string, offset, by int64) error {
	if src != "start" && src != "file_end" && src != "created" {
		return fmt.Errorf("clock source %q", src)
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO recording_clocks(recording_id, start_ms, src, offset_ms, set_by, updated_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT DO UPDATE SET offset_ms = excluded.offset_ms, set_by = excluded.set_by, updated_at = excluded.updated_at`,
		rec, start, src, offset, by, nowMS())
	return err
}

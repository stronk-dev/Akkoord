package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"
)

// Recording is a session recording's metadata. The audio itself is a file
// owned by the server package; Ext is empty until the first chunk was sniffed.
type Recording struct {
	InputChannels  int   `json:"-"`
	ContinuationOf int64 `json:"-"`

	PartsModel string          `json:"-"` // internal readiness hint for tracks and published takes
	ID         int64           `json:"id"`
	Name       string          `json:"name"`
	Day        string          `json:"day"`
	Part       string          `json:"part"`
	Event      int64           `json:"event,omitempty"`
	// Night is the home night of a session recording (S96): the evening
	// whose page shows it, also when it was a losse opname added there.
	Night int64 `json:"night,omitempty"`
	EventKind  string          `json:"event_kind,omitempty"`
	Setlist    int64           `json:"setlist,omitempty"` // own link, else the event's setlist
	OwnSetlist int64           `json:"own_setlist,omitempty"`
	SetName    string          `json:"setlist_name,omitempty"`
	Uploader   int64           `json:"uploader"`
	UploadedBy string          `json:"uploaded_by"`
	Ext        string          `json:"ext"`
	Mime       string          `json:"type"`
	Size       int64           `json:"size"`
	Received   int64           `json:"received"`
	State      string          `json:"state"`
	Duration   float64         `json:"duration"`
	Chapters   json.RawMessage `json:"chapters"`
	Skips      json.RawMessage `json:"skips"`
	Peaks      json.RawMessage `json:"peaks,omitempty"`
	Rev        int64           `json:"rev"`
	Parent     int64           `json:"parent,omitempty"` // set on a condensed version
	Cuts       json.RawMessage `json:"cuts,omitempty"`   // condensed version: what was cut from the parent
	Short      *Recording      `json:"short,omitempty"`  // the parent's newest complete condensed version
	CreatedAt  int64           `json:"created_at"`
	UpdatedAt  int64           `json:"updated_at"`
	// Opnames 2: private until shared (migration 0017).
	Visibility string  `json:"visibility"`          // private (the uploader's own round) | band
	SharedAt   int64   `json:"shared_at,omitempty"` // when it was shared with the band
	Helpers    []int64 `json:"helpers"`             // members invited into a private round ("meekijken")
	Unread     bool    `json:"unread,omitempty"`    // shared with the viewer and not opened yet (lists only)
	// Server derivations (ffmpeg, optional).
	Probed   bool            `json:"probed,omitempty"` // the duration was measured by the server
	Meta     json.RawMessage `json:"meta,omitempty"`   // ffprobe: format, codec, rate, channels, bitrate
	RLow     bool            `json:"rlow,omitempty"`
	Proxy    string          `json:"proxy,omitempty"`     // extension of the listening proxy, "" = none
	PeakRate int             `json:"peak_rate,omitempty"` // sample rate of the multi-resolution peaks, 0 = none
	// Levels (migration 0019), part of the edit document.
	Gain    float64  `json:"gain"`               // whole-recording volume, dB
	Norm    bool     `json:"norm"`               // normalised
	PeakRef *float64 `json:"peak_ref,omitempty"` // dBFS of 127 in the overview peaks

	// Published takes and keepers (migration 0021).
	Take          bool   `json:"take,omitempty"` // a published chapter of another recording
	Source        int64  `json:"-"`              // that recording: never sent (it may be a private round)
	SourceChapter string `json:"-"`              // and its chapter
	LocalToken    string `json:"-"`
	SourceRev     int64  `json:"-"`                  // its revision when last published; > 0 marks a take
	SourceSpec    string `json:"-"`                  // what it was cut from (see server.takePlan)
	Kept          bool   `json:"kept,omitempty"`     // "Bewaard"
	Archived      bool   `json:"archived,omitempty"` // lists: its night (session) was archived by hand
	// Takes for the band (migration 0023).
	Batch     int64 `json:"batch,omitempty"`     // the publish batch ("sessie") of a take
	Faved     bool  `json:"faved,omitempty"`     // someone's favourite take
	Reference bool  `json:"reference,omitempty"` // the band's reference take of its song
	// Tiers (migration 0025): a published take the uploader or a lid marked
	// "Voor aanhang". The only recordings an aanhang member ever sees.
	ForAanhang bool `json:"aanhang,omitempty"`
	// A take's name, derived on read (takename.go): Name is its song's current
	// title when linked, else its chapter's title; Subtitle the chapter's own
	// title next to the song ("warmup"). Never stored.
	Song      int64  `json:"song,omitempty"`
	SongTitle string `json:"song_title,omitempty"`
	Subtitle  string `json:"subtitle,omitempty"`

	// Loose recordings and song tracks (migration 0040, docs/TRACKS.md): what
	// it is (Kinds), the song it belongs to (Song above, from song_id; a
	// session links songs through its chapters), the stem group and part, and
	// the "eigen werk" tick (only own work may ever leave the band).
	Kind      string `json:"kind"`
	SongID    int64  `json:"-"` // the stored song_id (Song is it while the song exists)
	StemGroup string `json:"stem_group"`
	StemLabel string `json:"stem_label"`
	OwnWork   bool   `json:"own_work"`
	// The song version a loose recording belongs to (migration 0049; 0:
	// untagged) and its name while the version exists.
	Version     int64  `json:"version,omitempty"`
	VersionName string `json:"version_name,omitempty"`
	// A sample recording ("Voorbeeld", migration 0045, samples.go).
	Sample bool `json:"sample,omitempty"`
	// Where it comes from (migration 0131, Origins) and whether the band
	// chose it as the master for a release.
	Origin        string `json:"origin"`
	Master        bool   `json:"master,omitempty"`
	ReleaseMaster bool   `json:"release_master,omitempty"` // a release upload, restricted to lids independently of the master label
	// Pupil: a pupil's take through a lesbrief (S98, migration 0268): its
	// uploader (the link's maker) alone sees it, nobody is ever added, and
	// it never becomes the band's (server/lessoninbox.go).
	Pupil bool `json:"pupil,omitempty"`
}

// The kinds of recording (migration 0040). session: a night's recording or a
// take published from one; the rest are loose recordings, not of a night.
const (
	KindSession  = "session"
	KindHome     = "home"     // a take of ours, made at home
	KindOriginal = "original" // the source track
	KindBacking  = "backing"  // instrumental
	KindKaraoke  = "karaoke"
	KindStem     = "stem" // one part
)

// Kinds are the valid kinds.
var Kinds = []string{KindSession, KindHome, KindOriginal, KindBacking, KindKaraoke, KindStem}

// ValidKind reports whether k is a kind.
func ValidKind(k string) bool { return slices.Contains(Kinds, k) }

// Origins (migration 0131): where a recording comes from. The evening
// origins belong to a session (and its takes); studio, idee, thuis and les to
// a loose take of ours (home or stem); referentie to the original. Play-along
// tracks (backing, karaoke) have none ("").
const (
	OriginRepetitie  = "repetitie"
	OriginOptreden   = "optreden"
	OriginJam        = "jam"
	OriginSoundcheck = "soundcheck"
	OriginStudio     = "studio"
	OriginIdee       = "idee"
	OriginThuis      = "thuis"
	OriginLes        = "les" // personal: never shared with the band
	OriginReferentie = "referentie"
)

// Origins are the valid non-empty origins.
var Origins = []string{OriginRepetitie, OriginOptreden, OriginJam, OriginSoundcheck, OriginStudio, OriginIdee, OriginThuis, OriginLes, OriginReferentie}

// EveningOrigins are the origins of a session (an evening).
var EveningOrigins = []string{OriginRepetitie, OriginOptreden, OriginJam, OriginSoundcheck}

// ValidOrigin reports whether o is an origin.
func ValidOrigin(o string) bool { return slices.Contains(Origins, o) }

// OriginFits reports whether origin o may go with kind ("" only for play-along tracks).
func OriginFits(kind, o string) bool {
	switch kind {
	case KindSession, "":
		return slices.Contains(EveningOrigins, o)
	case KindHome:
		return o == OriginStudio || o == OriginIdee || o == OriginThuis || o == OriginLes
	case KindStem:
		return o == OriginStudio || o == OriginIdee || o == OriginThuis || o == OriginLes
	case KindOriginal:
		return o == OriginReferentie
	case KindBacking, KindKaraoke:
		return o == ""
	}
	return false
}

// DefaultOrigin is the origin of a recording that names none: a session
// follows its event (an optreden, else a repetitie), a home take is thuis
// with a song and an idee without, a stem is studio, the original the
// referentie; play-along tracks have none.
func DefaultOrigin(kind string, hasSong bool, eventKind string) string {
	switch kind {
	case KindSession, "":
		if eventKind == OriginOptreden {
			return OriginOptreden
		}
		return OriginRepetitie
	case KindHome:
		if hasSong {
			return OriginThuis
		}
		return OriginIdee
	case KindStem:
		return OriginStudio
	case KindOriginal:
		return OriginReferentie
	}
	return ""
}

// SetOrigin changes where a recording comes from; the takes published from
// it follow (they share its evening).
func (s *Store) SetOrigin(ctx context.Context, ws, id int64, origin string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET origin = ?, updated_at = ? WHERE workspace_id = ? AND (id = ? OR source_id = ?)`, origin, now(), ws, id, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// SetMaster marks (or unmarks) a recording as the band's master for a release.
func (s *Store) SetMaster(ctx context.Context, ws, id int64, on bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET master = ?, updated_at = ? WHERE workspace_id = ? AND id = ?`, on, now(), ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Loose: not a night's recording (a home take or a song track).
func (r Recording) Loose() bool { return r.Kind != "" && r.Kind != KindSession }

// OtherArtists: a track of someone else's song (Origineel, Instrumentaal,
// Karaoke): it stays inside the band, like lyrics.
func (r Recording) OtherArtists() bool {
	return r.Kind == KindOriginal || r.Kind == KindBacking || r.Kind == KindKaraoke
}

// ReleaseSource is independent of every take and band-page sharing flag.
func (r Recording) ReleaseSource() bool {
	return r.Visibility == "band" && r.Parent == 0 && r.State != "uploading" && !r.OtherArtists()
}

// VisibleTo reports whether member m may see this recording, ignoring its
// parent (a condensed version follows its parent: see Store.CanSee).
func (r Recording) VisibleTo(m int64) bool {
	if r.Pupil {
		return r.Uploader == m
	}
	if r.State == "uploading" && r.Uploader != m {
		return false
	}
	if r.Visibility != "private" || r.Uploader == m {
		return true
	}
	return slices.Contains(r.Helpers, m)
}

// visibleSQL is the SQL form of VisibleTo (without the uploading rule) plus
// the tier rule of CanSee, for recordings alias r and the viewer's member id
// as parameter v (e.g. "?2"): a viewer who is not lid or invaller sees only
// published takes the band marked for aanhang.
//
// A pupil's take (S98) is in no list built on it: its uploader finds it in
// the lesbrief's Ingeleverd list only (pupilFreeSQL).
func visibleSQL(v string) string {
	return `(` + pupilFreeSQL + ` AND ((r.visibility = 'band' OR r.uploaded_by = ` + v + ` OR EXISTS (SELECT 1 FROM recording_helpers h WHERE h.recording_id = r.id AND h.member_id = ` + v + `))
	AND (r.release_master=0 OR EXISTS (SELECT 1 FROM members tv WHERE tv.id = ` + v + ` AND tv.tier='lid'))
 AND (EXISTS (SELECT 1 FROM members tv WHERE tv.id = ` + v + ` AND tv.tier IN ('lid', 'invaller'))
		OR (EXISTS (SELECT 1 FROM members tv WHERE tv.id = ` + v + ` AND tv.tier = 'aanhang') AND ` + aanhangSQL + `))))`
}

// pupilFreeSQL: recording r is not a pupil's take (S98).
const pupilFreeSQL = `NOT EXISTS (SELECT 1 FROM lesson_pupil_takes pt WHERE pt.recording_id = r.id)`

// aanhangSQL: recording r is a published take of the band marked for aanhang.
const aanhangSQL = `(r.for_aanhang = 1 AND r.visibility = 'band' AND r.source_rev > 0 AND r.parent_id IS NULL AND r.state != 'uploading')`

// ForAanhangOK: r is a published take of the band marked for aanhang (the Go form of aanhangSQL).
func (r Recording) ForAanhangOK() bool {
	return r.ForAanhang && r.Visibility == "band" && r.SourceRev > 0 && r.Parent == 0 && r.State != "uploading"
}

// CanSee reports whether member m may see rec; a condensed version is
// visible exactly when its parent is.
func (s *Store) CanSee(ctx context.Context, ws int64, rec Recording, m int64) (bool, error) {
	if rec.State == "uploading" && rec.Uploader != m {
		return false, nil
	}
	if rec.Pupil { // the link's maker alone, whatever their tier (S98)
		return rec.Uploader == m, nil
	}
	tier, err := s.TierOf(ctx, m)
	if rec.ReleaseMaster && tier != TierLid {
		return false, err
	}
	if err != nil || !Full(tier) {
		if tier == TierOudLid { // the afscheidsmap: their own recordings, while the band leaves it open (lineup.go)
			return err == nil && rec.Uploader == m && rec.Parent == 0 && s.AfscheidOpen(ctx, m), err
		}
		return err == nil && tier == TierAanhang && rec.ForAanhangOK(), err // aanhang: only takes marked for them, never a condensed child
	}
	if rec.Parent != 0 {
		p, err := s.Recording(ctx, ws, rec.Parent)
		if errors.Is(err, ErrNotFound) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		rec = p
	}
	return (!rec.ReleaseMaster || tier == TierLid) && rec.VisibleTo(m), nil
}

const recCols = `r.id, r.name, ` + recDaySQL + `, ` + recPartSQL + `, coalesce(r.event_id, 0), coalesce(e.kind, ''),
	coalesce(r.setlist_id, e.setlist_id, 0), coalesce(r.setlist_id, 0), coalesce(l.name, ''),
	coalesce(r.uploaded_by, 0), coalesce(m.display_name, ''), r.ext, r.mime, r.size, r.received, r.state,
	r.duration, r.chapters_json, r.skips_json, r.rev, coalesce(r.parent_id, 0), r.cuts_json, r.created_at, r.updated_at,
	r.visibility, coalesce(r.shared_at, 0), coalesce((SELECT group_concat(h.member_id) FROM recording_helpers h WHERE h.recording_id = r.id), ''),
	r.probed, r.meta_json, r.proxy_ext, r.rlow, r.peak_rate, r.gain, r.norm, r.peak_ref, coalesce(r.source_id, 0), r.source_chapter, r.local_token, r.source_rev, r.source_spec, r.kept,
	coalesce(r.batch_id, 0), EXISTS (SELECT 1 FROM recording_takes f WHERE f.recording_id = r.id), EXISTS (SELECT 1 FROM song_refs x WHERE x.recording_id = r.id),
	CASE WHEN r.source_rev > 0 THEN coalesce((SELECT s.title FROM songs s WHERE s.workspace_id = r.workspace_id AND s.deleted_at IS NULL
		AND s.id = json_extract(r.chapters_json, '$[0].song')), '') ELSE '' END, r.for_aanhang,
	r.kind, coalesce(r.song_id, 0), coalesce(r.stem_group, ''), r.stem_label, r.own_work,
	CASE WHEN r.song_id IS NOT NULL THEN coalesce((SELECT s.title FROM songs s WHERE s.workspace_id = r.workspace_id AND s.deleted_at IS NULL AND s.id = r.song_id), '') ELSE '' END,
	r.input_channels, CASE WHEN EXISTS (SELECT 1 FROM recordings prior
		WHERE prior.id=r.continuation_of AND prior.workspace_id=r.workspace_id AND prior.uploaded_by=r.uploaded_by)
		THEN r.continuation_of ELSE 0 END,
	r.sample IS NOT NULL, coalesce(r.version_id, 0), coalesce((SELECT v.version_name FROM songs v WHERE v.id = r.version_id AND v.deleted_at IS NULL), ''),
	r.origin, r.master,r.release_master, coalesce(` + recHomeSQL + `, 0), EXISTS (SELECT 1 FROM lesson_pupil_takes pt WHERE pt.recording_id = r.id)`

const recFrom = ` FROM recordings r
	LEFT JOIN events e ON e.id = r.event_id AND e.workspace_id = r.workspace_id
	LEFT JOIN setlists l ON l.id = coalesce(r.setlist_id, e.setlist_id) AND l.workspace_id = r.workspace_id
	LEFT JOIN members m ON m.id = r.uploaded_by`

func scanRecording(row interface{ Scan(...any) error }, extra ...any) (Recording, error) {
	var r Recording
	var ch, sk, cuts, helpers, meta, looseTitle string
	var peakRef sql.NullFloat64
	err := row.Scan(append([]any{&r.ID, &r.Name, &r.Day, &r.Part, &r.Event, &r.EventKind, &r.Setlist, &r.OwnSetlist, &r.SetName,
		&r.Uploader, &r.UploadedBy, &r.Ext, &r.Mime, &r.Size, &r.Received, &r.State,
		&r.Duration, &ch, &sk, &r.Rev, &r.Parent, &cuts, &r.CreatedAt, &r.UpdatedAt,
		&r.Visibility, &r.SharedAt, &helpers, &r.Probed, &meta, &r.Proxy, &r.RLow, &r.PeakRate, &r.Gain, &r.Norm, &peakRef, &r.Source, &r.SourceChapter, &r.LocalToken, &r.SourceRev, &r.SourceSpec, &r.Kept,
		&r.Batch, &r.Faved, &r.Reference, &r.SongTitle, &r.ForAanhang,
		&r.Kind, &r.SongID, &r.StemGroup, &r.StemLabel, &r.OwnWork, &looseTitle, &r.InputChannels, &r.ContinuationOf, &r.Sample, &r.Version, &r.VersionName, &r.Origin, &r.Master, &r.ReleaseMaster, &r.Night, &r.Pupil}, extra...)...)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	r.Chapters, r.Skips = json.RawMessage(ch), json.RawMessage(sk)
	if peakRef.Valid {
		r.PeakRef = &peakRef.Float64
	}
	r.Helpers = []int64{}
	for _, h := range strings.Split(helpers, ",") {
		if id, err := strconv.ParseInt(h, 10, 64); err == nil {
			r.Helpers = append(r.Helpers, id)
		}
	}
	slices.Sort(r.Helpers)
	if meta != "" && meta != "{}" {
		r.Meta = json.RawMessage(meta)
	}
	if r.Parent != 0 {
		r.Cuts = json.RawMessage(cuts)
	}
	r.Take = r.SourceRev > 0
	if r.Take {
		st := r.SongTitle
		r.SongTitle = ""
		nameTake(&r, st)
	}
	if r.Loose() && r.SongID != 0 && looseTitle != "" {
		r.Song, r.SongTitle = r.SongID, looseTitle // a loose recording's song (a session's are its chapters')
	}
	return r, err
}

// unreadSQL: shared with viewer ?2 (with the band since migration 0017, or
// as a helper), by someone else, and not opened by the viewer yet.
const unreadSQL = `(r.uploaded_by IS NOT ?2 AND r.state != 'uploading'
	AND (r.shared_at IS NOT NULL OR EXISTS (SELECT 1 FROM recording_helpers h WHERE h.recording_id = r.id AND h.member_id = ?2))
	AND NOT EXISTS (SELECT 1 FROM recording_seen s WHERE s.recording_id = r.id AND s.member_id = ?2))`

// Recordings lists the recordings of a band that viewer may see, newest day
// first, without peaks. Unfinished uploads are only listed for their
// uploader, private rounds for the uploader and their helpers.
func (s *Store) Recordings(ctx context.Context, ws, viewer int64) ([]Recording, error) {
	return s.recordings(ctx, ws, viewer, 0)
}

// BatchRecordings lists the takes of one sessie that viewer may see, in the
// order of the night (the Opnames sessie page plays them as a queue).
func (s *Store) BatchRecordings(ctx context.Context, ws, viewer, batch int64) ([]Recording, error) {
	return s.recordings(ctx, ws, viewer, batch)
}

func (s *Store) recordings(ctx context.Context, ws, viewer, batch int64) ([]Recording, error) {
	where, order := ``, `r.day DESC, r.part = 'avond' DESC, r.id DESC`
	if batch != 0 {
		where = ` AND r.batch_id = ?3`
		order = `coalesce((SELECT CAST(j.key AS INTEGER) FROM recordings sr, json_each(sr.chapters_json) j WHERE sr.id = r.source_id AND json_extract(j.value, '$.id') = r.source_chapter), 1e9), r.id`
	}
	if batch == 0 {
		// An archived night's takes leave the band's lists, unless someone kept, favoured or referenced them.
		where = ` AND NOT ` + shelvedSQL
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+`, `+unreadSQL+`, `+nightArchSQL+recFrom+`
		WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND (r.state != 'uploading' OR r.uploaded_by = ?2) AND `+visibleSQL("?2")+where+`
		ORDER BY `+order, ws, viewer, batch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Recording{}
	for rows.Next() {
		var unread, arch bool
		r, err := scanRecording(rows, &unread, &arch)
		if err != nil {
			return nil, err
		}
		r.Unread, r.Archived = unread, arch
		out = append(out, r)
	}
	return out, rows.Err()
}

// UnreadRecordings counts what is new to viewer: a publish batch counts once
// however many of its takes are unread, any other recording on its own.
func (s *Store) UnreadRecordings(ctx context.Context, ws, viewer int64) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT count(DISTINCT coalesce('b' || r.batch_id, 'r' || r.id)) FROM recordings r WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND `+
		visibleSQL("?2")+` AND `+unreadSQL, ws, viewer).Scan(&n)
	return n, err
}

// UnreadRecording: one recording the viewer has not opened yet.
type UnreadRecording struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Day   string `json:"day"`
	Event int64  `json:"event,omitempty"` // the appointment of its evening, if any (the tile opens its page)
	Part  string `json:"part,omitempty"`
}

// LatestUnreadRecordings: the newest recordings the viewer may hear and has
// not opened yet, most recently shared first (the start page's Nieuw om te
// horen tile opens the first).
func (s *Store) LatestUnreadRecordings(ctx context.Context, ws, viewer int64, limit int) ([]UnreadRecording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, coalesce(r.name, ''), coalesce(r.day, ''), coalesce(r.event_id, 0), coalesce(r.part, '') FROM recordings r WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND `+
		visibleSQL("?2")+` AND `+unreadSQL+` ORDER BY coalesce(r.shared_at, r.created_at) DESC, r.id DESC LIMIT ?3`, ws, viewer, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []UnreadRecording{}
	for rows.Next() {
		var u UnreadRecording
		if err := rows.Scan(&u.ID, &u.Name, &u.Day, &u.Event, &u.Part); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// MarkRecordingSeen records that the member opened the recording.
func (s *Store) MarkRecordingSeen(ctx context.Context, m Member, id int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO recording_seen(member_id, recording_id, seen_at) VALUES (?,?,?)
		ON CONFLICT(member_id, recording_id) DO UPDATE SET seen_at = excluded.seen_at`, m.ID, id, now())
	return err
}

// ShareRecording makes a private round visible to the band (and marks it
// unread for everyone again), or takes it back to the uploader's own round.
func (s *Store) ShareRecording(ctx context.Context, ws, id int64, band bool) error {
	return s.ChangeAudience(ctx, ws, id, band, 0)
}

// ChangeAudience commits a reviewed full-source publication in the same
// transaction as its visibility and unread markers. Zero is the legacy
// visibility-only operation, also used to re-share already rendered takes.
func (s *Store) ChangeAudience(ctx context.Context, ws, id int64, band bool, rev int64) error {
	if !band {
		// Sharing changes access only. Storage jobs keep their existing leases.
		_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET visibility = 'private', shared_at = NULL, updated_at = ? WHERE workspace_id = ? AND id = ?`, now(), ws, id)
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `UPDATE recordings SET visibility = 'band', shared_at = ?1, updated_at = ?1,
		state = CASE WHEN ?4 > 0 THEN 'published' ELSE state END,
		rev = rev + CASE WHEN ?4 > 0 THEN 1 ELSE 0 END
		WHERE workspace_id = ?2 AND id = ?3 AND state != 'uploading' AND (?4 = 0 OR rev = ?4)`, now(), ws, id, rev)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ErrConflict
	}
	if err := snapshotEdit(ctx, tx, ws, id, 0, true); err != nil {
		return err
	}
	if err := inviteJudge(ctx, tx, ws, id); err != nil {
		return err
	}
	if err := noticeTakes(ctx, tx, ws, id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM recording_seen WHERE recording_id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

// SetHelpers replaces the members invited into a recording's round. Members
// must be current members of the band; the uploader is left out.
func (s *Store) SetHelpers(ctx context.Context, ws, id, uploader int64, members []int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM recording_helpers WHERE recording_id = ?`, id); err != nil {
		return err
	}
	for _, m := range members {
		if m == uploader {
			continue
		}
		res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO recording_helpers(recording_id, member_id, added_at)
			SELECT ?, id, ? FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, id, now(), m, ws)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
	}
	return tx.Commit()
}

// Recording loads one recording with its peaks and, for a parent, its newest
// complete condensed version.
func (s *Store) Recording(ctx context.Context, ws, id int64) (Recording, error) {
	var peaks string
	r, err := scanRecording(s.DB.QueryRowContext(ctx, `SELECT `+recCols+`, r.peaks_json`+recFrom+`
		WHERE r.workspace_id = ? AND r.id = ?`, ws, id), &peaks)
	if err != nil {
		return r, err
	}
	r.Peaks = json.RawMessage(peaks)
	if r.Parent == 0 {
		sh, err := scanRecording(s.DB.QueryRowContext(ctx, `SELECT `+recCols+recFrom+`
			WHERE r.workspace_id = ? AND r.parent_id = ? AND r.state != 'uploading' ORDER BY r.id DESC LIMIT 1`, ws, id))
		if err == nil {
			sh.Chapters, sh.Skips = nil, nil
			r.Short = &sh
		} else if !errors.Is(err, ErrNotFound) {
			return r, err
		}
	}
	return r, nil
}

// Shorts lists the condensed versions of a recording (complete or not).
func (s *Store) Shorts(ctx context.Context, ws, parent int64) ([]Recording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+recFrom+` WHERE r.workspace_id = ? AND r.parent_id = ?`, ws, parent)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Recording
	for rows.Next() {
		r, err := scanRecording(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// SetRecordingSize shrinks the declared size of an upload in progress to what
// was received (a recording made in the browser does not know its size up front).
func (s *Store) SetRecordingSize(ctx context.Context, id, size int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET size = ? WHERE id = ? AND state = 'uploading' AND received = ?`, size, id, size)
	return err
}

// checkLinks: a linked event and setlist must belong to the same band.
func (s *Store) checkLinks(ctx context.Context, ws int64, r Recording) error {
	if r.Event != 0 {
		if _, err := s.Event(ctx, ws, r.Event); err != nil {
			return err
		}
	}
	return s.checkSetlist(ctx, ws, r.OwnSetlist)
}

// CreateRecording starts an upload of size bytes.
func (s *Store) CreateRecording(ctx context.Context, m Member, r Recording, request *CaptureRequest) (Recording, error) {
	if err := s.checkLinks(ctx, m.Workspace.ID, r); err != nil {
		return Recording{}, err
	}
	cuts := "[]"
	if r.Cuts != nil {
		cuts = string(r.Cuts)
	}
	// A new recording is the uploader's own round until they share it.
	// (A condensed version follows its parent; its own column is unused.)
	// A take uploaded from the browser carries its source chapter (checked by
	// the caller), the chapter the server planned and the browser's peaks.
	chapters, peaks := "[]", "[]"
	if r.Chapters != nil {
		chapters = string(r.Chapters)
	}
	if r.Peaks != nil {
		peaks = string(r.Peaks)
	}
	if r.Kind == "" {
		r.Kind = KindSession
	}
	if r.Origin == "" {
		ek := ""
		if r.Event != 0 {
			s.DB.QueryRowContext(ctx, `SELECT kind FROM events WHERE id = ? AND workspace_id = ?`, r.Event, m.Workspace.ID).Scan(&ek)
		}
		r.Origin = DefaultOrigin(r.Kind, r.SongID != 0, ek)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Recording{}, err
	}
	defer tx.Rollback()
	if err := inheritCapture(ctx, tx, m, &r, request); err != nil {
		return Recording{}, err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO recordings(id,workspace_id, name, day, part, event_id, setlist_id, uploaded_by, size, parent_id, cuts_json, duration, visibility,
		chapters_json, peaks_json, source_id, source_chapter, source_rev, source_spec, gain, norm, kind, song_id, stem_group, stem_label, own_work, created_at, updated_at, version_id, input_channels, continuation_of, origin,release_master)
		VALUES ((SELECT last_id+1 FROM recording_id_clock),?,?,?,?,?,?,?,?,?,?,?,'private',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, r.Name, r.Day, nullable(r.Part), nullable(r.Event), nullable(r.OwnSetlist), m.ID, r.Size,
		nullable(r.Parent), cuts, r.Duration, chapters, peaks, nullable(r.Source), r.SourceChapter, r.SourceRev, r.SourceSpec,
		r.Gain, r.Norm || r.SourceRev == 0, // uploads start normalised; a take has its source's levels
		r.Kind, nullable(r.SongID), nullable(r.StemGroup), r.StemLabel, r.OwnWork, now(), now(), nullable(r.Version), r.InputChannels, nullable(r.ContinuationOf), r.Origin, r.ReleaseMaster)
	if err != nil {
		return Recording{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Recording{}, err
	}
	if request != nil {
		if request.Broadcast != 0 {
			if err = bindStreamCapture(ctx, tx, m, r, id, request.Broadcast); err != nil {
				return Recording{}, err
			}
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO capture_requests(member_id,token_hash,request_hash,recording_id) VALUES(?,?,?,?)`, m.ID, request.Token[:], request.Fingerprint[:], id); err != nil {
			return Recording{}, err
		}
	}
	if err := syncNights(ctx, tx, m.Workspace.ID, m.ID, nightRecordings.name); err != nil {
		return Recording{}, err
	}
	rec, err := scanRecording(tx.QueryRowContext(ctx, `SELECT `+recCols+recFrom+` WHERE r.id=?`, id))
	rec.Peaks = json.RawMessage(peaks)
	if err != nil {
		return Recording{}, err
	}
	return rec, tx.Commit()
}

// SetRecordingType records what the first chunk turned out to be.
func (s *Store) SetRecordingType(ctx context.Context, id int64, ext, mime string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET ext = ?, mime = ? WHERE id = ?`, ext, mime, id)
	return err
}

// SetReceived records how many contiguous bytes are on disk.
func (s *Store) SetReceived(ctx context.Context, id, n int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET received = ?, updated_at = ? WHERE id = ?`, n, now(), id)
	return err
}

// CompleteRecording turns a finished upload into a draft.
func (s *Store) CompleteRecording(ctx context.Context, ws, id int64, duration float64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET state = 'draft', rev = rev + 1, updated_at = ?,
		duration=CASE WHEN ?>0 THEN ? ELSE duration END
		WHERE workspace_id = ? AND id = ? AND state = 'uploading' AND received = size`, now(), duration, duration, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}

// Levels in an edit; nil fields keep what is stored (older clients send none).
type Levels struct {
	Gain    *float64
	Norm    *bool
	PeakRef *float64
}

// UpdateRecording saves metadata, chapters, skips and levels (and peaks when
// not nil) only on the current rev; otherwise ErrStale with the current
// recording.
func (s *Store) UpdateRecording(ctx context.Context, ws, author, baseRev int64, r Recording, lv Levels) (Recording, error) {
	if err := s.checkLinks(ctx, ws, r); err != nil {
		return Recording{}, err
	}
	peaks := sql.NullString{String: string(r.Peaks), Valid: r.Peaks != nil}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Recording{}, err
	}
	defer tx.Rollback()
	// Recheck visibility under the write lock. In particular a withdrawn
	// recording must never be returned as the head of a stale review.
	if err := snapshotEdit(ctx, tx, ws, r.ID, 0, true); err != nil {
		return Recording{}, err
	}
	var visible bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings r WHERE workspace_id=?1 AND r.id=?2 AND EXISTS (SELECT 1 FROM members WHERE id=?3 AND workspace_id=?1 AND removed_at IS NULL) AND `+visibleSQL("?3")+`)`, ws, r.ID, author).Scan(&visible); err != nil {
		return Recording{}, err
	}
	if !visible {
		return Recording{}, ErrNotFound
	}
	res, err := tx.ExecContext(ctx, `UPDATE recordings SET name = ?, day = ?, part = ?, event_id = ?, setlist_id = ?,
		state = ?, duration = CASE WHEN probed = 1 THEN duration ELSE ? END, chapters_json = ?, skips_json = ?, peaks_json = coalesce(?, peaks_json),
		gain = coalesce(?, gain), norm = coalesce(?, norm), peak_ref = coalesce(?, peak_ref), rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ? AND state != 'uploading' AND parent_id IS NULL`,
		r.Name, r.Day, nullable(r.Part), nullable(r.Event), nullable(r.OwnSetlist), r.State, r.Duration,
		string(r.Chapters), string(r.Skips), peaks, lv.Gain, lv.Norm, lv.PeakRef, now(), ws, r.ID, baseRev)
	if err != nil {
		return Recording{}, err
	}
	if n, err := res.RowsAffected(); err != nil {
		return Recording{}, err
	} else if n == 0 {
		if err := tx.Rollback(); err != nil {
			return Recording{}, err
		}
		cur, err := s.Recording(ctx, ws, r.ID)
		if err != nil {
			return Recording{}, err
		}
		return cur, ErrStale
	}
	if err := snapshotEdit(ctx, tx, ws, r.ID, author, false); err != nil {
		return Recording{}, err
	}
	// Moved to another night: it gets that night.
	if err := unpinNight(ctx, tx, nightRecordings, r.ID); err != nil {
		return Recording{}, err
	}
	if err := syncNights(ctx, tx, ws, author, nightRecordings.name); err != nil {
		return Recording{}, err
	}
	if err := tx.Commit(); err != nil {
		return Recording{}, err
	}
	return s.Recording(ctx, ws, r.ID)
}

// DeleteRecording removes the row and returns it, so the caller can remove the file.
func (s *Store) DeleteRecording(ctx context.Context, ws, id int64) (Recording, error) {
	r, err := s.Recording(ctx, ws, id)
	if err != nil {
		return r, err
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id = ? AND id = ?`, ws, id)
	return r, err
}

// Abandoned is an unfinished upload nobody touched for a long time.
type Abandoned struct{ ID, Workspace int64 }

// AbandonedUploads lists unfinished uploads not touched since before (unix s).
func (s *Store) AbandonedUploads(ctx context.Context, before int64) ([]Abandoned, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, workspace_id FROM recordings WHERE state = 'uploading' AND updated_at < ? ORDER BY updated_at LIMIT 64`, before)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Abandoned
	for rows.Next() {
		var a Abandoned
		if err := rows.Scan(&a.ID, &a.Workspace); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// DeleteAbandonedUpload rechecks the cutoff after acquiring the writer lock.
// An upload can resume or complete between the scan and the recording lock.
func (s *Store) DeleteAbandonedUpload(ctx context.Context, a Abandoned, before int64) (bool, error) {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id=? AND id=? AND state='uploading' AND updated_at<?`, a.Workspace, a.ID, before)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// SongIDs returns the ids of a band's songs (to validate chapter links).
func (s *Store) SongIDs(ctx context.Context, ws int64) (map[int64]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM songs WHERE workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

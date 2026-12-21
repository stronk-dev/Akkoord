package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// Releases (DESIGN §7.0.5, migration 0102): a band publishes one of its
// published takes with a title, a cover, a note and a day, for an audience.
// Who may see one is decided here, in ReleaseVisible, next to SceneVisible.

// Release audiences.
const (
	AudAanhang = "aanhang" // the band and its aanhang
	AudScene   = "scene"   // everyone signed in
	AudPublic  = "public"  // also without an account (own work only; the public page comes later)
)

// Server settings of releases.
const (
	keyReleaseCovers = "release_covers" // "off": a cover reaches at most the band's own aanhang
)

// Release is one release as stored.
type Release struct {
	Premiere      bool            `json:"-"`
	PremiereUntil int64           `json:"-"`
	PremiereHost  int64           `json:"-"`
	ReleaseAt     int64           `json:"release_at,omitempty"`
	ScheduledPost string          `json:"-"`
	Credits       []ReleaseCredit `json:"-"`
	Links         []ReleaseLink   `json:"-"`
	Kind          string          `json:"kind"`
	Account       int64           `json:"-"`
	MediaID       int64           `json:"-"`
	CardRecording int64           `json:"-"`
	ID            int64           `json:"id"`
	Band          int64           `json:"band"`
	Recording     int64           `json:"recording"`
	Title         string          `json:"title"`
	Note          string          `json:"note"`
	Day           string          `json:"day"`
	Cover         string          `json:"cover"`
	Audience      string          `json:"audience"`
	Download      bool            `json:"download"`
	OwnWork       bool            `json:"own_work"`
	Replies       string          `json:"replies"`
	TakeRev       int64           `json:"-"`
	State         string          `json:"state"`
	ModHidden     bool            `json:"-"`
	CreatedBy     int64           `json:"-"`
	CreatedAt     int64           `json:"created_at"`
	UpdatedAt     int64           `json:"updated_at"`
	WithdrawnAt   int64           `json:"withdrawn_at,omitempty"`
	CoverV        int64           `json:"-"` // the cover image's version (0: none)
}

// ValidAudience: the audiences a band release may have.
func ValidAudience(a string) bool { return a == AudAanhang || a == AudScene || a == AudPublic }

// ValidReplies: the reply modes stored for a band's posts.
func ValidReplies(r string) bool { return r == "on" || r == "aanhang" || r == "off" }

// EffectiveAudience: who a release reaches now. Public and download need
// the take's eigen werk tick, read again on every request: without it a
// public release is a scene release. With the operator switch "Covers
// uitbrengen binnen de server" off, a cover reaches at most the band's own
// aanhang.
func EffectiveAudience(aud string, ownWork, coversOn bool) string {
	if ownWork {
		return aud
	}
	if !coversOn {
		return AudAanhang
	}
	if aud == AudPublic {
		return AudScene
	}
	return aud
}

// ReleaseVisible: may someone see a live release of a band in the app?
// tier is their tier in the owning band ("" = not in it); blocked: the band
// blocked one of their bands, or a lid of the band blocked them; aud the
// effective audience. A public release is "as signed out" for the blocked
// and someone waiting: not in the app.
//
//	lid, invaller: everything
//	aanhang of the band: aanhang, scene, public
//	anyone else signed in (any tier but wacht): scene, public
//	blocked, wacht: nothing
func ReleaseVisible(tier string, blocked bool, aud string) bool {
	if Full(tier) {
		return true
	}
	if blocked || tier == TierWacht {
		return false
	}
	if tier == TierAanhang {
		return true
	}
	return aud == AudScene || aud == AudPublic
}

const releaseCols = `x.id, coalesce(x.workspace_id, 0), coalesce(x.recording_id, 0), x.title, x.note, x.day, x.cover, x.audience,
	x.download, x.own_work, x.replies, x.take_rev, x.state, x.mod_hidden OR EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind = 'release' AND h.target_id = x.id),
	coalesce(x.created_by, 0), x.created_at, x.updated_at, coalesce(x.withdrawn_at, 0), coalesce((SELECT c.updated_at FROM release_covers c WHERE c.release_id = x.id), 0), coalesce(x.account_id,0), coalesce(x.card_recording_id,0),x.kind,coalesce(x.release_at,0),x.scheduled_post,x.premiere,x.premiere_until,coalesce(x.premiere_host, CASE WHEN x.premiere THEN x.account_id END,0),coalesce(x.media_id,0)`

func scanRelease(row interface{ Scan(...any) error }, extra ...any) (Release, error) {
	var x Release
	dest := []any{&x.ID, &x.Band, &x.Recording, &x.Title, &x.Note, &x.Day, &x.Cover, &x.Audience, &x.Download, &x.OwnWork, &x.Replies,
		&x.TakeRev, &x.State, &x.ModHidden, &x.CreatedBy, &x.CreatedAt, &x.UpdatedAt, &x.WithdrawnAt, &x.CoverV, &x.Account, &x.CardRecording, &x.Kind, &x.ReleaseAt, &x.ScheduledPost, &x.Premiere, &x.PremiereUntil, &x.PremiereHost, &x.MediaID}
	err := row.Scan(append(dest, extra...)...)
	if errors.Is(err, sql.ErrNoRows) {
		return x, ErrNotFound
	}
	return x, err
}

// ReleaseByID returns one release (any state).
func (s *Store) ReleaseByID(ctx context.Context, id int64) (Release, error) {
	return scanRelease(s.DB.QueryRowContext(ctx, `SELECT `+releaseCols+` FROM releases x WHERE x.id = ?`, id))
}

// BandReleases lists a band's releases, newest day first. live: only live
// ones that no moderator hid.
func (s *Store) BandReleases(ctx context.Context, ws int64, live bool) ([]Release, error) {
	cond := ``
	if live {
		cond = ` AND x.release_at IS NULL AND x.state = 'live' AND x.mod_hidden = 0 AND NOT EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind = 'release' AND h.target_id = x.id)`
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+releaseCols+` FROM releases x WHERE x.workspace_id = ?`+cond+` ORDER BY x.day DESC, x.id DESC LIMIT 500`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Release{}
	for rows.Next() {
		x, err := scanRelease(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// LiveRelease: the live release of a take (0: none).
func (s *Store) LiveRelease(ctx context.Context, rec int64, includePending bool) int64 {
	id, _ := s.TakeRelease(ctx, rec, includePending)
	return id
}

// TakeRelease returns the id and, for members managing the release, its scheduled time.
func (s *Store) TakeRelease(ctx context.Context, rec int64, includePending bool) (id, at int64) {
	s.DB.QueryRowContext(ctx, `SELECT id, coalesce(release_at, 0) FROM releases WHERE recording_id = ? AND state = 'live' AND (release_at IS NULL OR ?)`, rec, includePending).Scan(&id, &at)
	return id, at
}

// CreateRelease stores a new live release of a band's take. ErrConflict:
// the take already has a live release. There is no maximum: the plan's
// storage limit bounds what a band can release.
func (s *Store) CreateRelease(ctx context.Context, m Member, x Release) (Release, error) {
	var notify []int64
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var exists bool
		if x.MediaID != 0 {
			if x.Recording != 0 || x.CardRecording != 0 || m.Tier != TierLid {
				return ErrBadChoice
			}
			if err := checkReleaseVideo(ctx, tx, x.MediaID, m.Workspace.ID, m.Account, m.ID); err != nil {
				return err
			}
		}
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM releases WHERE (recording_id = ? OR media_id=?) AND state = 'live')`, nullable(x.Recording), nullable(x.MediaID)).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return ErrConflict
		}
		now := nowMS()
		if err := tx.QueryRowContext(ctx, `INSERT INTO releases(workspace_id, recording_id, media_id,title, note, day, cover, audience, download, own_work, replies, take_rev, created_by, created_at, updated_at,kind,release_at,scheduled_post,premiere,premiere_host)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
			m.Workspace.ID, nullable(x.Recording), nullable(x.MediaID), x.Title, x.Note, x.Day, x.Cover, x.Audience, x.Download, x.OwnWork, x.Replies, x.TakeRev, m.ID, now, now, x.Kind, nullable(x.ReleaseAt), x.ScheduledPost, x.Premiere, nullable(x.PremiereHost)).Scan(&id); err != nil {
			return err
		}
		return writeReleaseInfo(ctx, tx, id, x, &notify)
	})
	if err != nil {
		return Release{}, err
	}
	for _, acct := range notify {
		s.noticed(acct, 0, 0)
	}
	return s.ReleaseByID(ctx, id)
}

// UpdateRelease saves the editable fields of a live release.
func (s *Store) UpdateRelease(ctx context.Context, x Release) error {
	var notify []int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE releases SET title = ?, note = ?, day = ?, cover = ?, audience = ?, download = ?, own_work = ?, replies = ?, kind=?, updated_at = ?, release_at=?, premiere=?, premiere_host=?
		WHERE id = ? AND state = 'live' AND (release_at IS NULL) = (? IS NULL)`, x.Title, x.Note, x.Day, x.Cover, x.Audience, x.Download, x.OwnWork, x.Replies, x.Kind, nowMS(), nullable(x.ReleaseAt), x.Premiere, nullable(x.PremiereHost), x.ID, nullable(x.ReleaseAt))
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrConflict
		}
		return writeReleaseInfo(ctx, tx, x.ID, x, &notify)
	})
	if err == nil {
		for _, acct := range notify {
			s.noticed(acct, 0, 0)
		}
	}
	return err
}

// WithdrawRelease: Intrekken. The page is gone at once; the row stays for
// the band's list and export.
func (s *Store) WithdrawRelease(ctx context.Context, id int64) error {
	now := nowMS()
	_, err := s.DB.ExecContext(ctx, `UPDATE releases SET state = 'withdrawn', release_at=NULL,scheduled_post='',withdrawn_at = ?, updated_at = ?, download = 0 WHERE id = ? AND state = 'live'`, now, now, id)
	return err
}

// SetReleaseCover stores the (already re-encoded) cover image and switches
// the release to it. Returns the image's version.
func (s *Store) SetReleaseCover(ctx context.Context, id int64, mime string, b []byte) (int64, error) {
	var v int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `INSERT INTO release_covers(release_id, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT(release_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = max(excluded.updated_at, updated_at + 1)
			RETURNING updated_at`, id, mime, b, nowMS()).Scan(&v); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE releases SET cover = 'image', updated_at = ? WHERE id = ?`, nowMS(), id)
		return err
	})
	return v, err
}

// ReleaseCover returns the release's own cover image.
func (s *Store) ReleaseCover(ctx context.Context, id int64) (mime string, b []byte, v int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT mime, bytes, updated_at FROM release_covers WHERE release_id = ?`, id).Scan(&mime, &b, &v)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// TakeOwnWork: the take's eigen werk tick now. A track of someone else's
// song (Origineel, Instrumentaal, Karaoke) is never own work.
func (s *Store) TakeOwnWork(ctx context.Context, ws int64, rec Recording) bool {
	if rec.OtherArtists() {
		return false
	}
	if rec.OwnWork {
		return true
	}
	_, _, own := s.TakeMarks(ctx, ws, rec.ID)
	return own
}

// SetTakeOwnWork sets a published take's eigen werk tick (band_page_takes),
// keeping its band page marks; unticking also takes it off the public page.
func (s *Store) SetTakeOwnWork(ctx context.Context, m Member, id int64, own bool) error {
	pinned, public, _ := s.TakeMarks(ctx, m.Workspace.ID, id)
	return s.MarkTake(ctx, m, id, pinned, public && own, own)
}

// takeOwnSQL: the live release x's take is ticked eigen werk now (the SQL
// form of TakeOwnWork).
const takeOwnSQL = `((x.media_id IS NOT NULL AND x.own_work=1) OR EXISTS (SELECT 1 FROM recordings r WHERE r.id = x.recording_id AND r.kind NOT IN ('original', 'backing', 'karaoke')
	AND (r.own_work = 1 OR EXISTS (SELECT 1 FROM band_page_takes t WHERE t.recording_id = r.id AND t.own_work = 1))))`

// ReleaseCoversOn: may a cover reach beyond the band's aanhang (on by default)?
func (s *Store) ReleaseCoversOn(ctx context.Context) bool {
	return s.Setting(ctx, keyReleaseCovers) != "off"
}

// SetReleaseCovers switches "Covers uitbrengen binnen de server" (audit log
// "release_covers"). Off turns every live cover release beyond the aanhang
// into an aanhang release and tells every lid of its band in the bell; it
// returns the bands whose releases changed.
func (s *Store) SetReleaseCovers(ctx context.Context, a Actor, on bool) ([]int64, error) {
	v := map[bool]string{true: "on", false: "off"}[on]
	var bands, told []int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		bands, told = nil, nil
		if err := s.setSetting(ctx, tx, keyReleaseCovers, v); err != nil {
			return err
		}
		if !on {
			rows, err := tx.QueryContext(ctx, `UPDATE releases AS x SET audience = 'aanhang', download = 0, updated_at = ?
				WHERE x.state = 'live' AND x.workspace_id IS NOT NULL AND x.audience IN ('scene', 'public') AND NOT `+takeOwnSQL+`
				RETURNING id, workspace_id`, nowMS())
			if err != nil {
				return err
			}
			seen := map[int64]bool{}
			var moved [][2]int64
			for rows.Next() {
				var id, ws int64
				if rows.Scan(&id, &ws) != nil {
					continue
				}
				moved = append(moved, [2]int64{id, ws})
				if !seen[ws] {
					seen[ws] = true
					bands = append(bands, ws)
				}
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return err
			}
			// Every lid of the band hears it in the bell (kind "release",
			// what "aanhang:<release>").
			for _, x := range moved {
				rows, err := tx.QueryContext(ctx, `INSERT INTO notices(member_id, kind, what, created_at)
					SELECT id, 'release', ?, ? FROM members WHERE workspace_id = ? AND tier = 'lid' AND removed_at IS NULL
					RETURNING member_id`, "aanhang:"+strconv.FormatInt(x[0], 10), nowMS(), x[1])
				if err != nil {
					return err
				}
				for rows.Next() {
					var id int64
					if rows.Scan(&id) == nil {
						told = append(told, id)
					}
				}
				rows.Close()
				if err := rows.Err(); err != nil {
					return err
				}
			}
		}
		return s.logTx(ctx, tx, a, "release_covers", v, "")
	})
	if err == nil {
		for _, id := range told {
			s.noticed(0, id, 0) // the bell and Web Push
		}
	}
	return bands, err
}

// currentReleaseNotice fills in a release notice for lid m: Subject the
// title, What "aanhang", Page the release page (Band is the band, which the
// list blanks for the open band as for every notice). A release
// withdrawn since, or one that went back to everyone, says nothing.
func (s *Store) currentReleaseNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	why, ref, _ := strings.Cut(n.What, ":")
	id, err := strconv.ParseInt(ref, 10, 64)
	if err != nil || why != "aanhang" || tier != TierLid {
		return false
	}
	var aud string
	if s.DB.QueryRowContext(ctx, `SELECT r.title, r.audience, w.name FROM releases r JOIN workspaces w ON w.id = r.workspace_id
		WHERE r.id = ? AND r.workspace_id = ? AND r.state = 'live'`, id, m.Workspace.ID).Scan(&n.Subject, &aud, &n.Band) != nil || aud != AudAanhang {
		return false
	}
	n.What = why
	n.Page = "/scene/bands/" + strconv.FormatInt(m.Workspace.ID, 10) + "/r/" + ref
	return true
}

// ReleaseBlocked: is account acct kept away from band ws's releases? The
// band blocked one of acct's bands (or the other way round), or a lid of
// the band blocked acct.
func (s *Store) ReleaseBlocked(ctx context.Context, ws, acct int64) bool {
	var blocked bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM members m JOIN band_blocks b
			ON (b.workspace_id = ?1 AND b.blocked_ws = m.workspace_id) OR (b.blocked_ws = ?1 AND b.workspace_id = m.workspace_id)
			WHERE m.account_id = ?2 AND m.removed_at IS NULL)
		OR EXISTS (SELECT 1 FROM members l JOIN person_blocks p ON p.account_id = l.account_id
			WHERE l.workspace_id = ?1 AND l.tier = 'lid' AND l.removed_at IS NULL AND p.blocked_account = ?2)`, ws, acct).Scan(&blocked)
	return blocked
}

// ReleaseExport: the band's releases for its export (uitgaven.json): no
// cover bytes, no names.
func (s *Store) ReleaseExport(ctx context.Context, ws int64) ([]map[string]any, error) {
	xs, err := s.BandReleases(ctx, ws, false)
	if err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for _, x := range xs {
		row := map[string]any{"id": x.ID, "recording": x.Recording, "media_id": x.MediaID, "title": x.Title, "note": x.Note, "day": x.Day, "cover": x.Cover,
			"audience": x.Audience, "download": x.Download, "own_work": x.OwnWork, "replies": x.Replies, "state": x.State,
			"created_at": x.CreatedAt, "updated_at": x.UpdatedAt}
		if x.WithdrawnAt > 0 {
			row["withdrawn_at"] = x.WithdrawnAt
		}
		if x.CoverV > 0 {
			row["cover_file"] = "uitgaven/" + strconv.FormatInt(x.ID, 10) + ".jpg"
		}
		out = append(out, row)
	}
	return out, nil
}

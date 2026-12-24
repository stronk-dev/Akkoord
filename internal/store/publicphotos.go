package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"time"
)

// Photos of the night on the public band page (DESIGN §6.6 "Photos of the
// night", docs/SESSION_PHOTOS.md §3; migration 0218). A lid puts up to
// PublicPhotosMax shared, clean photos of a night on the page after one tick;
// every lid, invaller and the uploader takes one down at once (a lock only
// they lift); a person without an account can only ask: a consent link before
// publishing, or "Sta jij hierop?" afterwards, which notifies the band. Nothing
// goes offline by itself and nothing expires.

const (
	PublicPhotosMax     = 12
	PublicCaptionMax    = 140
	PhotoAskLife        = 14 * 24 * time.Hour
	PhotoAskLabelMax    = 60
	PhotoRequestQuiet   = 30 * 24 * time.Hour // one notice per photo in this time
	PhotoRequestKeep    = 90 * 24 * time.Hour
	PhotoRequestsPerDay = 20 // per band
	PhotoRequestMessage = 500
	PhotoRequestContact = 120
)

var (
	ErrPhotoLimit     = errors.New("at most 12 photos per night")
	ErrPhotoNotPublic = errors.New("photo cannot be public")
	ErrPhotoLocked    = errors.New("taken down by someone else")
	ErrRequestsFull   = errors.New("too many requests today")
)

// eligibleSQL: a media row m that may be public at all (shared, ready, a
// photo with its re-encoded copies, no location warning).
const eligibleSQL = `m.kind='photo' AND m.state='ready' AND m.warn='' AND m.shared_at IS NOT NULL AND m.display=1 AND m.thumb=1`

func (s *Store) nowMilli() int64 {
	if s.Now != nil {
		return s.Now().UnixMilli()
	}
	return time.Now().UnixMilli()
}

// PubPhoto is one photo of a night as the band sees it in the album.
type PubPhoto struct {
	Media     int64  `json:"id"`
	Pos       int    `json:"pos"`
	Basis     string `json:"basis"`
	State     string `json:"state"` // on | wait | off | none (wait shows as none once every link for it expired)
	By        string `json:"by,omitempty"`
	At        int64  `json:"at"`
	OffBy     string `json:"off_by,omitempty"`
	OffByID   int64  `json:"off_by_id,omitempty"`
	OffAt     int64  `json:"off_at,omitempty"`
	AskLabel  string `json:"ask_label,omitempty"`  // the newest consent link for it: "Voor wie?"
	AskAnswer string `json:"ask_answer,omitempty"` // '' | yes | no | expired
	Request   int64  `json:"request,omitempty"`    // an open "Verzoek om weghalen"
	ReqMsg    string `json:"request_message,omitempty"`
	ReqWho    string `json:"request_contact,omitempty"`
	ReqCount  int    `json:"request_count,omitempty"` // requests in the last 30 days
	Uploader  int64  `json:"-"`
}

// PubNight is a night's public page as the band sees it.
type PubNight struct {
	Night   string     `json:"night"`
	Key     string     `json:"key,omitempty"`
	Caption string     `json:"caption"`
	Rev     int64      `json:"rev"`
	Since   int64      `json:"since,omitempty"`
	Photos  []PubPhoto `json:"photos"`
}

// PublicNightOf reads a night's public photos for the band (every state).
func (s *Store) PublicNightOf(ctx context.Context, ws int64, night string) (PubNight, error) {
	n := PubNight{Night: night, Photos: []PubPhoto{}}
	err := s.DB.QueryRowContext(ctx, `SELECT key, caption, rev, since FROM public_nights WHERE workspace_id=? AND night=?`, ws, night).Scan(&n.Key, &n.Caption, &n.Rev, &n.Since)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return n, err
	}
	now := s.nowMilli()
	rows, err := s.DB.QueryContext(ctx, `SELECT p.media_id, p.pos, p.basis, p.state, coalesce(b.display_name,''), p.at, coalesce(o.display_name,''), coalesce(p.off_by_member,0), coalesce(p.off_at,0), coalesce(m.uploader_id,0),
		coalesce((SELECT a.label||char(31)||a.answer||char(31)||a.expires_at FROM photo_ask_items i JOIN photo_asks a ON a.id=i.ask_id WHERE i.media_id=p.media_id ORDER BY a.id DESC LIMIT 1),''),
		coalesce((SELECT r.id||char(31)||r.message||char(31)||r.contact FROM photo_requests r WHERE r.media_id=p.media_id AND r.decided='' ORDER BY r.id LIMIT 1),''),
		(SELECT count(*) FROM photo_requests r WHERE r.media_id=p.media_id AND r.at>?)
		FROM media_public p JOIN media m ON m.id=p.media_id LEFT JOIN members b ON b.id=p.by_member LEFT JOIN members o ON o.id=p.off_by_member
		WHERE p.workspace_id=? AND p.night=? ORDER BY p.pos`, now-PhotoRequestQuiet.Milliseconds(), ws, night)
	if err != nil {
		return n, err
	}
	defer rows.Close()
	for rows.Next() {
		var p PubPhoto
		var ask, req string
		if err := rows.Scan(&p.Media, &p.Pos, &p.Basis, &p.State, &p.By, &p.At, &p.OffBy, &p.OffByID, &p.OffAt, &p.Uploader, &ask, &req, &p.ReqCount); err != nil {
			return n, err
		}
		if f := strings.Split(ask, "\x1f"); len(f) == 3 {
			p.AskLabel, p.AskAnswer = f[0], f[1]
			if exp, _ := strconv.ParseInt(f[2], 10, 64); p.AskAnswer == "" && exp < now {
				p.AskAnswer = "expired"
			}
		}
		if p.State == "wait" && p.AskAnswer == "expired" {
			p.State = "none" // no answer: never shown as yes, never public
		}
		if f := strings.SplitN(req, "\x1f", 3); len(f) == 3 {
			p.Request, _ = strconv.ParseInt(f[0], 10, 64)
			p.ReqMsg, p.ReqWho = f[1], f[2]
		}
		n.Photos = append(n.Photos, p)
	}
	return n, rows.Err()
}

// PubChoice is one photo picked in the picker.
type PubChoice struct {
	ID    int64  `json:"id"`
	Basis string `json:"basis"`
}

// PublishResult: what SetPublicNight changed.
type PublishResult struct {
	NewOn int     // photos that went public now
	Wait  []int64 // photos that wait for a consent link
	Key   string
}

func newPhotoKey() string {
	const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 10)
	rand.Read(b)
	for i := range b {
		b[i] = abc[int(b[i])%len(abc)]
	}
	return string(b)
}

// SetPublicNight stores the picker's choice for a night: the chosen photos
// (with their basis) and the caption. A photo left out goes off the page; a
// photo someone took down (state off) stays down and cannot be chosen by
// anyone but whoever took it down. rev guards a stale picker (ErrStale).
func (s *Store) SetPublicNight(ctx context.Context, m Member, night string, items []PubChoice, caption string, rev int64) (PublishResult, error) {
	ws := m.Workspace.ID
	var res PublishResult
	if len(items) > PublicPhotosMax {
		return res, ErrPhotoLimit
	}
	at, ok := ParseNight(night)
	if !ok {
		return res, ErrBadChoice
	}
	now := s.nowMilli()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var cur int64
		var key string
		err := tx.QueryRowContext(ctx, `SELECT rev, key FROM public_nights WHERE workspace_id=? AND night=?`, ws, night).Scan(&cur, &key)
		if errors.Is(err, sql.ErrNoRows) {
			cur, key = 0, ""
		} else if err != nil {
			return err
		}
		if cur != rev {
			return ErrStale
		}
		type row struct {
			pos          int
			basis, state string
			offBy        int64
		}
		have := map[int64]row{}
		maxPos := 0
		rows, err := tx.QueryContext(ctx, `SELECT media_id, pos, basis, state, coalesce(off_by_member,0) FROM media_public WHERE workspace_id=? AND night=?`, ws, night)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id int64
			var r row
			if err := rows.Scan(&id, &r.pos, &r.basis, &r.state, &r.offBy); err != nil {
				rows.Close()
				return err
			}
			have[id] = r
			maxPos = max(maxPos, r.pos)
		}
		rows.Close()
		chosen := map[int64]bool{}
		for _, c := range items {
			if c.Basis != "band" && c.Basis != "known" && c.Basis != "link" {
				return ErrBadChoice
			}
			if chosen[c.ID] {
				continue
			}
			chosen[c.ID] = true
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM media m WHERE m.id=?1 AND m.workspace_id=?2 AND `+mediaAtNight("m", "?3", "?4", "?5")+` AND `+eligibleSQL+`)`,
				c.ID, ws, at.Day, at.Part, at.Event).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrPhotoNotPublic
			}
			state := "on"
			if c.Basis == "link" {
				state = "wait"
			}
			r, exists := have[c.ID]
			switch {
			case !exists:
				maxPos++
				if _, err := tx.ExecContext(ctx, `INSERT INTO media_public(media_id, workspace_id, night, night_id, pos, basis, state, by_member, at)
					VALUES (?1,?2,?3,(SELECT night_id FROM media WHERE id=?1),?4,?5,?6,?7,?8)`,
					c.ID, ws, night, maxPos, c.Basis, state, m.ID, now); err != nil {
					return err
				}
			case r.state == "off":
				if r.offBy != m.ID {
					return ErrPhotoLocked
				}
				if _, err := tx.ExecContext(ctx, `UPDATE media_public SET basis=?, state=?, by_member=?, at=?, off_by_member=NULL, off_at=NULL WHERE media_id=?`, c.Basis, state, m.ID, now, c.ID); err != nil {
					return err
				}
			case r.basis == c.Basis && r.state != "none":
				continue // unchanged
			default:
				if r.basis == "link" && c.Basis == "link" && r.state == "none" {
					state = "wait" // asked again
				}
				if _, err := tx.ExecContext(ctx, `UPDATE media_public SET basis=?, state=?, by_member=?, at=? WHERE media_id=?`, c.Basis, state, m.ID, now, c.ID); err != nil {
					return err
				}
				if r.state == "on" && state == "on" {
					continue
				}
			}
			if state == "on" {
				res.NewOn++
			} else {
				res.Wait = append(res.Wait, c.ID)
			}
		}
		for id, r := range have {
			if !chosen[id] && r.state != "off" { // left out: off the page, no lock
				if _, err := tx.ExecContext(ctx, `DELETE FROM media_public WHERE media_id=?`, id); err != nil {
					return err
				}
			}
		}
		if key == "" {
			key = newPhotoKey()
			if _, err := tx.ExecContext(ctx, `INSERT INTO public_nights(workspace_id, night, key, caption, rev, since) VALUES (?,?,?,?,1,?)`, ws, night, key, caption, now); err != nil {
				return err
			}
		} else if _, err := tx.ExecContext(ctx, `UPDATE public_nights SET caption=?, rev=rev+1 WHERE workspace_id=? AND night=?`, caption, ws, night); err != nil {
			return err
		}
		res.Key = key
		return syncNights(ctx, tx, ws, m.ID, "public_nights", "media_public")
	})
	return res, err
}

// PubTarget is one public photo row with what the server needs to decide.
type PubTarget struct {
	Media, Workspace, Uploader, OffBy, By int64
	Night, State                          string
}

// PublicPhotoRow reads one photo's public row of band ws (ErrNotFound: none).
func (s *Store) PublicPhotoRow(ctx context.Context, ws, media int64) (PubTarget, error) {
	var t PubTarget
	err := s.DB.QueryRowContext(ctx, `SELECT p.media_id, p.workspace_id, coalesce(m.uploader_id,0), coalesce(p.off_by_member,0), coalesce(p.by_member,0), p.night, p.state
		FROM media_public p JOIN media m ON m.id=p.media_id WHERE p.workspace_id=? AND p.media_id=?`, ws, media).
		Scan(&t.Media, &t.Workspace, &t.Uploader, &t.OffBy, &t.By, &t.Night, &t.State)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return t, err
}

// TakeDownPhoto: off the page at once, locked by member (only they put it
// back). Open requests for it are decided "weg".
func (s *Store) TakeDownPhoto(ctx context.Context, ws, media, member int64) error {
	now := s.nowMilli()
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE media_public SET state='off', off_by_member=?, off_at=? WHERE workspace_id=? AND media_id=? AND state!='off'`, member, now, ws, media)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		_, err = tx.ExecContext(ctx, `UPDATE photo_requests SET decided='weg', decided_by=?, decided_at=? WHERE media_id=? AND decided=''`, member, now, media)
		return err
	})
}

// PutBackPhoto lifts the lock: only whoever took it down.
func (s *Store) PutBackPhoto(ctx context.Context, ws, media, member int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE media_public SET state='on', off_by_member=NULL, off_at=NULL, at=? WHERE workspace_id=? AND media_id=? AND state='off' AND off_by_member=?`,
		s.nowMilli(), ws, media, member)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrForbidden
	}
	return nil
}

// TakeDownNight: every photo of the night off the page (locked by member).
func (s *Store) TakeDownNight(ctx context.Context, ws int64, night string, member int64) (int, error) {
	now := s.nowMilli()
	res, err := s.DB.ExecContext(ctx, `UPDATE media_public SET state='off', off_by_member=?, off_at=? WHERE workspace_id=? AND night=? AND state IN ('on','wait')`, member, now, ws, night)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// ---------- consent links ----------

// PhotoAsk is a consent link.
type PhotoAsk struct {
	ID, Workspace, By      int64
	Night, Label, Answer   string
	Created, Expires, When int64
	Media                  []int64
}

func photoCodeHash(code string) string {
	h := sha256.Sum256([]byte(code))
	return hex.EncodeToString(h[:])
}

// CreatePhotoAsk makes a consent link for photos of a night that wait for a
// yes (basis link); the code is returned once and only its hash is kept.
func (s *Store) CreatePhotoAsk(ctx context.Context, m Member, night, label string, media []int64) (string, error) {
	ws := m.Workspace.ID
	b := make([]byte, 15)
	rand.Read(b)
	code := base64.RawURLEncoding.EncodeToString(b)
	now := s.nowMilli()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if len(media) == 0 {
			return ErrBadChoice
		}
		for _, id := range media {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM media_public WHERE workspace_id=? AND night=? AND media_id=? AND basis='link' AND state IN ('wait','none'))`, ws, night, id).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrBadChoice
			}
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO photo_asks(workspace_id, night, code_hash, label, by_member, created_at, expires_at) VALUES (?,?,?,?,?,?,?)`,
			ws, night, photoCodeHash(code), label, m.ID, now, now+PhotoAskLife.Milliseconds())
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()
		for _, mid := range media {
			if _, err := tx.ExecContext(ctx, `INSERT INTO photo_ask_items(ask_id, media_id) VALUES (?,?)`, id, mid); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE media_public SET state='wait' WHERE media_id=? AND state='none'`, mid); err != nil {
				return err
			}
		}
		return syncNights(ctx, tx, ws, m.ID, "photo_asks")
	})
	return code, err
}

// PhotoAskByCode finds a consent link (ErrNotFound for an unknown code).
func (s *Store) PhotoAskByCode(ctx context.Context, code string) (PhotoAsk, error) {
	var a PhotoAsk
	var when sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT id, workspace_id, coalesce(by_member,0), night, label, answer, created_at, expires_at, answered_at FROM photo_asks WHERE code_hash=?`, photoCodeHash(code)).
		Scan(&a.ID, &a.Workspace, &a.By, &a.Night, &a.Label, &a.Answer, &a.Created, &a.Expires, &when)
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	if err != nil {
		return a, err
	}
	a.When = when.Int64
	rows, err := s.DB.QueryContext(ctx, `SELECT media_id FROM photo_ask_items WHERE ask_id=? ORDER BY media_id`, a.ID)
	if err != nil {
		return a, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		a.Media = append(a.Media, id)
	}
	return a, rows.Err()
}

// AskExpired: the link can no longer answer.
func (s *Store) AskExpired(a PhotoAsk) bool { return a.Expires < s.nowMilli() }

// AnswerPhotoAsk records the answer of a consent link that has not expired:
// yes puts its waiting photos on the page; no leaves them with the band.
// A no may still become a yes while the link lives (the mock's "Toch wel");
// a yes is final: changing one's mind afterwards is a request (AddPhotoRequest).
func (s *Store) AnswerPhotoAsk(ctx context.Context, a PhotoAsk, yes bool) error {
	if s.AskExpired(a) {
		return ErrStale
	}
	if a.Answer == "yes" || a.Answer == "no" && !yes {
		return ErrStale
	}
	answer, state := "no", "none"
	if yes {
		answer, state = "yes", "on"
	}
	now := s.nowMilli()
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE photo_asks SET answer=?, answered_at=? WHERE id=?`, answer, now, a.ID); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE media_public SET state=? WHERE basis='link' AND state IN ('wait','none') AND media_id IN (SELECT media_id FROM photo_ask_items WHERE ask_id=?)`, state, a.ID)
		return err
	})
}

// ---------- requests from outside the band ----------

// AddPhotoRequest stores "Sta jij hierop?" for a public photo. It never
// changes what is public. notify: this request should make a notice (no
// notice for the same photo in the last 30 days, and no "Laten staan" then).
func (s *Store) AddPhotoRequest(ctx context.Context, ws, media int64, via, message, contact string) (id int64, notify bool, err error) {
	now := s.nowMilli()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		tx.ExecContext(ctx, `DELETE FROM photo_requests WHERE at<?`, now-PhotoRequestKeep.Milliseconds())
		var today int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM photo_requests WHERE workspace_id=? AND at>?`, ws, now-86400000).Scan(&today); err != nil {
			return err
		}
		if today >= PhotoRequestsPerDay {
			return ErrRequestsFull
		}
		since := now - PhotoRequestQuiet.Milliseconds()
		var told, kept bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM photo_requests WHERE media_id=? AND told=1 AND at>?), EXISTS(SELECT 1 FROM photo_requests WHERE media_id=? AND decided='staan' AND decided_at>?)`,
			media, since, media, since).Scan(&told, &kept); err != nil {
			return err
		}
		notify = !told && !kept
		decided := ""
		if kept {
			decided = "staan" // the band just chose to leave it up: counted, no new marker
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO photo_requests(workspace_id, media_id, via, message, contact, at, told, decided) VALUES (?,?,?,?,?,?,?,?)`,
			ws, media, via, message, contact, now, notify, decided)
		if err != nil {
			return err
		}
		id, _ = res.LastInsertId()
		return nil
	})
	return id, notify, err
}

// DecidePhotoRequest: a lid's choice on a request (weg: take it down with
// the lid's lock; staan: leave it up). Every open request for the photo is
// decided with it. Returns the photo.
func (s *Store) DecidePhotoRequest(ctx context.Context, ws, id, member int64, weg bool) (int64, error) {
	var media int64
	if err := s.DB.QueryRowContext(ctx, `SELECT media_id FROM photo_requests WHERE id=? AND workspace_id=?`, id, ws).Scan(&media); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, ErrNotFound
		}
		return 0, err
	}
	if weg {
		err := s.TakeDownPhoto(ctx, ws, media, member)
		if errors.Is(err, ErrNotFound) { // already down: the requests are decided all the same
			err = nil
		}
		if err != nil {
			return media, err
		}
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE photo_requests SET decided=?, decided_by=?, decided_at=? WHERE media_id=? AND decided=''`,
		map[bool]string{true: "weg", false: "staan"}[weg], member, s.nowMilli(), media)
	return media, err
}

// ---------- the public side ----------

// PubPage is a night on the public page.
type PubPage struct {
	Night, Key, Caption string
	Since               int64
	Photos              []PubPagePhoto
}

// PubPagePhoto is a public photo: its place and who uploaded it (for the
// photographer's name, shown only when they show their name on the page).
type PubPagePhoto struct {
	Pos           int
	Media         int64
	Uploader      int64
	Width, Height int
}

// PublicNights lists the band's nights with public photos, newest night
// first, each with its public photos in page order.
func (s *Store) PublicNights(ctx context.Context, ws int64) ([]PubPage, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT n.night, n.key, n.caption, n.since, p.pos, p.media_id, coalesce(m.uploader_id,0), m.width, m.height
		FROM public_nights n JOIN media_public p ON p.workspace_id=n.workspace_id
		  AND CASE WHEN p.night_id IS NOT NULL AND n.night_id IS NOT NULL THEN p.night_id=n.night_id ELSE p.night=n.night END
		JOIN media m ON m.id=p.media_id
		WHERE n.workspace_id=? AND p.state='on' AND `+eligibleSQL+` ORDER BY substr(n.night,2,10) DESC, n.night DESC, p.pos`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PubPage
	for rows.Next() {
		var pg PubPage
		var ph PubPagePhoto
		if err := rows.Scan(&pg.Night, &pg.Key, &pg.Caption, &pg.Since, &ph.Pos, &ph.Media, &ph.Uploader, &ph.Width, &ph.Height); err != nil {
			return nil, err
		}
		if len(out) == 0 || out[len(out)-1].Night != pg.Night {
			out = append(out, pg)
		}
		out[len(out)-1].Photos = append(out[len(out)-1].Photos, ph)
	}
	return out, rows.Err()
}

// PublicNightByKey: one night's public page by its key.
func (s *Store) PublicNightByKey(ctx context.Context, ws int64, key string) (PubPage, error) {
	all, err := s.PublicNights(ctx, ws)
	if err != nil {
		return PubPage{}, err
	}
	for _, p := range all {
		if p.Key == key {
			return p, nil
		}
	}
	return PubPage{}, ErrNotFound
}

// PhotoAskMedia: the photos of a consent link that are still the band's and
// still clean (what the link may show), in order.
func (s *Store) PhotoAskMedia(ctx context.Context, a PhotoAsk) ([]Media, error) {
	var out []Media
	for _, id := range a.Media {
		m, err := s.MediaByID(ctx, a.Workspace, id)
		if err != nil || m.Kind != "photo" || m.State != "ready" || m.Warn != "" || m.SharedAt == 0 || !m.Display {
			continue
		}
		var ok bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM media_public WHERE media_id=?)`, id).Scan(&ok)
		if ok {
			out = append(out, m)
		}
	}
	return out, nil
}

// ---------- notices (bell only) ----------

// NotifyPhotos tells the band's lids and invallers (except member) about a
// night's photos: what is "pub:N" (N photos went on the page) or
// "req:ID" (a request from outside to take one down).
func (s *Store) NotifyPhotos(ctx context.Context, ws, except int64, night, what string, by int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier IN ('lid','invaller') AND id!=?`, ws, except)
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	var out []int64
	for _, id := range ids {
		if s.NotifyPhotoMember(ctx, id, night, what, by) {
			out = append(out, id)
		}
	}
	return out
}

// NotifyPhotoMember: one member's notice ("weg:MEDIA" to whoever put it up,
// "ja:ASK" or "nee:ASK" to whoever asked).
func (s *Store) NotifyPhotoMember(ctx context.Context, member int64, night, what string, by int64) bool {
	if member == 0 {
		return false
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, day, what, created_at) VALUES (?, 'fotos', ?, ?, ?, ?)`,
		member, nullable(by), night, what, nowMS()); err != nil {
		return false
	}
	s.noticed(0, member, 0)
	return true
}

// photoNotice fills a 'fotos' notice for the bell (false: drop it).
func (s *Store) photoNotice(ctx context.Context, m Member, n *Notice) bool {
	kind, ref, _ := strings.Cut(n.What, ":")
	id, _ := strconv.ParseInt(ref, 10, 64)
	n.Night = n.Day
	if k, ok := ParseNight(n.Day); ok {
		n.Day = k.Day
	}
	switch kind {
	case "pub":
		n.Count = int(id)
	case "ja", "nee":
		var label string
		if err := s.DB.QueryRowContext(ctx, `SELECT label FROM photo_asks WHERE id=? AND workspace_id=?`, id, m.Workspace.ID).Scan(&label); err != nil {
			return false
		}
		n.Subject = label
	case "req":
		var msg string
		var decided string
		if err := s.DB.QueryRowContext(ctx, `SELECT message, decided FROM photo_requests WHERE id=? AND workspace_id=?`, id, m.Workspace.ID).Scan(&msg, &decided); err != nil {
			return false // gone after 90 days
		}
		n.Request, n.Excerpt, n.State = id, msg, decided
	case "weg":
		n.Count = 1
	default:
		return false
	}
	n.What = kind
	return true
}

// PublicGigPlace: the place of a confirmed gig the band marked public on its
// page (band_page_gigs), "" for any other event: the planner's place stays
// private otherwise.
func (s *Store) PublicGigPlace(ctx context.Context, ws, event int64) string {
	var place string
	s.DB.QueryRowContext(ctx, `SELECT e.place FROM events e JOIN band_page_gigs g ON g.event_id=e.id AND g.workspace_id=e.workspace_id AND g.public=1
		WHERE e.id=? AND e.workspace_id=? AND e.kind='optreden' AND e.state='bevestigd' AND json_type(e.details,'$.announcement') IS NULL`, event, ws).Scan(&place)
	return place
}

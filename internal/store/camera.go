package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// Camera links (migration 0203, DESIGN §13 Camera link): one night's camera
// handed to a named helper without an account. The server checks every
// use against the maker's own right to go live (server/camera.go); this
// file only keeps the link, its one device and its end.

// Camera is one camera link as the band and the helper's page read it.
type Camera struct {
	ID, Event, Maker int64
	BriefRef         string // the personal brief it rides on ("" at a scene evening)
	Person           string
	Rights, Notice   bool // ticked by the maker when making the link
	Contact          bool // the gig's contact person on the helper's page
	Paired           bool // a device tapped Camera aan
	DeviceLabel      string
	Revoked          int64 // unix seconds; 0 while the link works
	Acted, ActedBy   string
	Created          int64
}

// ErrCameraDevice: the link already runs on another device.
var ErrCameraDevice = errors.New("camera on another device")

const cameraCols = `c.id, c.event_id, c.maker, c.brief_ref, c.person, c.rights, c.notice, c.contact, c.device_hash IS NOT NULL, c.device_label,
	c.revoked_at, c.acted, c.acted_by, c.created_at`

func scanCamera(sc interface{ Scan(...any) error }) (Camera, error) {
	var c Camera
	err := sc.Scan(&c.ID, &c.Event, &c.Maker, &c.BriefRef, &c.Person, &c.Rights, &c.Notice, &c.Contact, &c.Paired, &c.DeviceLabel,
		&c.Revoked, &c.Acted, &c.ActedBy, &c.Created)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return c, err
}

// NewCamera keeps a camera link for event, made by the maker's account. The
// token is the helper's link (for a gig the personal brief's own token).
func (s *Store) NewCamera(ctx context.Context, event, maker int64, token, briefRef, person string, rights, notice, contact bool) (Camera, error) {
	person = strings.TrimSpace(person)
	if person == "" {
		return Camera{}, ErrNameRequired
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO live_cameras(token_hash, event_id, maker, brief_ref, person, rights, notice, contact) VALUES (?,?,?,?,?,?,?,?)`,
		HashToken(token), event, maker, briefRef, person, rights, notice, contact)
	if err != nil {
		return Camera{}, err
	}
	id, _ := res.LastInsertId()
	return s.Camera(ctx, id)
}

// Camera reads one camera link by id, revoked or not.
func (s *Store) Camera(ctx context.Context, id int64) (Camera, error) {
	return scanCamera(s.DB.QueryRowContext(ctx, `SELECT `+cameraCols+` FROM live_cameras c WHERE c.id = ?`, id))
}

// CameraByToken reads the camera link of a token, revoked or not.
func (s *Store) CameraByToken(ctx context.Context, token string) (Camera, error) {
	return scanCamera(s.DB.QueryRowContext(ctx, `SELECT `+cameraCols+` FROM live_cameras c WHERE c.token_hash = ?`, HashToken(token)))
}

// EventCameras lists an event's camera links, oldest first.
func (s *Store) EventCameras(ctx context.Context, event int64) ([]Camera, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+cameraCols+` FROM live_cameras c WHERE c.event_id = ? ORDER BY c.id`, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Camera{}
	for rows.Next() {
		c, err := scanCamera(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// CameraDevice reports whether device (the cookie's hash) is the link's
// paired device.
func (s *Store) CameraDevice(ctx context.Context, id int64, device []byte) bool {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT device_hash = ? FROM live_cameras WHERE id = ? AND revoked_at = 0 AND device_hash IS NOT NULL`, device, id).Scan(&ok)
	return err == nil && ok
}

// PairCamera binds a working link to its first device. Pairing the same
// device again is fine; another device gets ErrCameraDevice.
func (s *Store) PairCamera(ctx context.Context, id int64, device []byte, label string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE live_cameras SET device_hash = ?, device_label = ? WHERE id = ? AND revoked_at = 0 AND device_hash IS NULL`, device, label, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 1 || s.CameraDevice(ctx, id, device) {
		return nil
	}
	return ErrCameraDevice
}

// ReleaseCamera forgets the link's device (Andere telefoon toestaan), so
// the next device that taps Camera aan gets it. by: who did it, by name.
func (s *Store) ReleaseCamera(ctx context.Context, id int64, by string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE live_cameras SET device_hash = NULL, device_label = '', acted = 'vrijgegeven', acted_by = ? WHERE id = ? AND revoked_at = 0`, by, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// RevokeCamera withdraws a link for good. The row stays until the sweep, so
// the night's line can say who withdrew it and the helper's page says the
// link was withdrawn (never by whom).
func (s *Store) RevokeCamera(ctx context.Context, id int64, by string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE live_cameras SET revoked_at = unixepoch(), device_hash = NULL, acted = 'ingetrokken', acted_by = ? WHERE id = ? AND revoked_at = 0`, by, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// CamerasOfBrief: the working camera links that ride on a brief link.
func (s *Store) CamerasOfBrief(ctx context.Context, event int64, ref string) ([]int64, error) {
	return s.cameraIDs(ctx, `SELECT id FROM live_cameras WHERE event_id = ? AND brief_ref = ? AND brief_ref != '' AND revoked_at = 0`, event, ref)
}

// CamerasFor: the working camera links of an event for one person, by name.
func (s *Store) CamerasFor(ctx context.Context, event int64, person string) ([]int64, error) {
	return s.cameraIDs(ctx, `SELECT id FROM live_cameras WHERE event_id = ? AND lower(person) = lower(?) AND revoked_at = 0`, event, strings.TrimSpace(person))
}

func (s *Store) cameraIDs(ctx context.Context, q string, args ...any) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// CameraStream: the last stream started from a camera link.
func (s *Store) CameraStream(ctx context.Context, camera int64) (LiveStream, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM live_streams WHERE camera_id = ? ORDER BY id DESC LIMIT 1`, camera).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return LiveStream{}, ErrNotFound
	}
	if err != nil {
		return LiveStream{}, err
	}
	return s.LiveStream(ctx, id)
}

// SweepCameras deletes camera links once they stopped working (after the
// day following their event, or the event was cancelled), with the
// helper's name and device.
func (s *Store) SweepCameras(ctx context.Context, today string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM live_cameras WHERE event_id IN (
		SELECT id FROM events WHERE date(day, '+1 day') < ? OR state = 'geschrapt')`, today)
	return err
}

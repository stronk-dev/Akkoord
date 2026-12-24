package store

import (
	"context"
	"database/sql"
	"errors"
)

// PressKit is a band's press-kit picks (E98, DESIGN §6.6): the link
// /p/{slug}/perskit for venues and press. Off by default, every part
// unticked by default; the parts are read from the band's data at each
// request, only the picks and the typed contact line are kept here.
type PressKit struct {
	On      bool   `json:"on"`
	Bio     bool   `json:"bio"`
	Photos  bool   `json:"photos"`
	Tracks  bool   `json:"tracks"`
	Live    bool   `json:"live"`
	Plot    bool   `json:"plot"`
	Contact bool   `json:"contact"`
	Text    string `json:"contact_text"`
	// TextAt: when the contact line last changed (unix ms), 0 when never typed.
	TextAt int64 `json:"contact_at,omitempty"`
	// The clip (W75): one short clip from a public release ("release") or a
	// take marked Openbaar ("take"), from ClipStart seconds; "" is none.
	ClipKind  string `json:"clip_kind"`
	ClipID    int64  `json:"clip_id,omitempty"`
	ClipStart int    `json:"clip_start"`
}

// PressKitOf returns the band's picks; the zero value (all off) when none saved.
func (s *Store) PressKitOf(ctx context.Context, ws int64) (PressKit, error) {
	var k PressKit
	var at sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT kit_on, show_bio, show_photos, show_tracks, show_live, show_plot, show_contact, contact_text, contact_at, clip_kind, clip_id, clip_start
		FROM band_presskits WHERE workspace_id = ?`, ws).Scan(&k.On, &k.Bio, &k.Photos, &k.Tracks, &k.Live, &k.Plot, &k.Contact, &k.Text, &at, &k.ClipKind, &k.ClipID, &k.ClipStart)
	if errors.Is(err, sql.ErrNoRows) {
		return PressKit{}, nil
	}
	k.TextAt = at.Int64
	return k, err
}

// SavePressKit stores the picks (validated by the caller). The contact
// line's date moves only when its text changes.
func (s *Store) SavePressKit(ctx context.Context, m Member, k PressKit) (PressKit, error) {
	ws, now := m.Workspace.ID, nowMS()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO band_presskits(workspace_id, kit_on, show_bio, show_photos, show_tracks, show_live, show_plot, show_contact, contact_text, contact_at, updated_by, updated_at, clip_kind, clip_id, clip_start)
		VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, CASE WHEN ?9 = '' THEN NULL ELSE ?11 END, ?10, ?11, ?12, ?13, ?14)
		ON CONFLICT(workspace_id) DO UPDATE SET kit_on = excluded.kit_on, show_bio = excluded.show_bio, show_photos = excluded.show_photos,
			show_tracks = excluded.show_tracks, show_live = excluded.show_live, show_plot = excluded.show_plot, show_contact = excluded.show_contact,
			contact_at = CASE WHEN excluded.contact_text = band_presskits.contact_text THEN band_presskits.contact_at WHEN excluded.contact_text = '' THEN NULL ELSE excluded.updated_at END,
			contact_text = excluded.contact_text, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
			clip_kind = excluded.clip_kind, clip_id = excluded.clip_id, clip_start = excluded.clip_start`,
		ws, k.On, k.Bio, k.Photos, k.Tracks, k.Live, k.Plot, k.Contact, k.Text, m.ID, now, k.ClipKind, k.ClipID, k.ClipStart)
	if err != nil {
		return k, err
	}
	return s.PressKitOf(ctx, ws)
}

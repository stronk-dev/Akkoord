package store

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strings"
)

// reLink: a "Link:" line of a song's text.
var reLink = regexp.MustCompile(`(?i)^\s*link\s*:\s*(https?://\S+)`)

// listenLink: the first link to listen to in a song's header, else "".
func listenLink(body string) string {
	for _, l := range strings.Split(body, "\n") {
		if reHeader.MatchString(l) {
			break
		}
		if m := reLink.FindStringSubmatch(l); m != nil && len(m[1]) <= 500 {
			return m[1]
		}
	}
	return ""
}

// Kiezen (step 1 of the song loop, UX §1): one route. A proposal is a song
// with status suggestie; its votes and discussion are the song's open
// add-conversation. The status is the decision: leaving suggestie for a step
// of the loop carries the proposal out, nietmeer closes it. "Niet meer" is a
// status in Liedjes (migration 0133), so the archive no longer lives in
// Overleg.

// ChangeSongStatus sets a song's status as member m does on the status chip
// or a row. Leaving suggestie closes the song's open add-proposal (applied,
// or closed when it goes to nietmeer); nietmeer also carries out an open
// proposal to drop it. Entering suggestie gives the song its proposal when a
// lid does it (only lids vote). It returns that new proposal's id, else 0.
func (s *Store) ChangeSongStatus(ctx context.Context, m Member, id int64, status string) (int64, error) {
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	prev, err := setStatus(ctx, tx, ws, id, status)
	if err != nil {
		return 0, err
	}
	if prev != status {
		if err := settleProposals(ctx, tx, m, id, status); err != nil {
			return 0, err
		}
	}
	// A status in the loop picked on the chip overrides the derived one
	// (songstatus.go) and shows as manual.
	if derivable(status) {
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET status_manual = ?, status_manual_by = ? WHERE id = ?`, nowMS(), m.ID, id); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	if status != "suggestie" || prev == "suggestie" || m.Tier != TierLid {
		return 0, nil
	}
	c, created, err := s.EnsureProposal(ctx, m, id)
	if err != nil || !created {
		return 0, err
	}
	return c.ID, nil
}

// settleProposals closes the proposals a status change decided.
func settleProposals(ctx context.Context, tx *sql.Tx, m Member, song int64, status string) error {
	at := nowMS()
	if status != "suggestie" {
		outcome := "applied"
		if status == StatusNietMeer {
			outcome = "closed"
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET closed_at = ?, closed_by = ?, outcome = ?
			WHERE kind = 'add' AND song_id = ? AND workspace_id = ? AND closed_at IS NULL`, at, m.ID, outcome, song, m.Workspace.ID); err != nil {
			return err
		}
	}
	if status == StatusNietMeer {
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET closed_at = ?, closed_by = ?, outcome = 'applied'
			WHERE kind = 'drop' AND song_id = ? AND workspace_id = ? AND closed_at IS NULL`, at, m.ID, song, m.Workspace.ID); err != nil {
			return err
		}
	}
	return nil
}

// OpenProposal is the song's open add-proposal (0 when there is none).
func (s *Store) OpenProposal(ctx context.Context, ws, song int64) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE kind = 'add' AND song_id = ? AND workspace_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1`, song, ws).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return id, err
}

// EnsureProposal gives a song on suggestie its conversation: the open
// add-proposal if there is one, else a new one by m (a lid). A song that is
// on another status is not proposed here (ErrConflict): a lid proposes it
// again from Niet meer through CreateConv, which also moves it to suggestie.
func (s *Store) EnsureProposal(ctx context.Context, m Member, song int64) (Conv, bool, error) {
	if m.Tier != TierLid {
		return Conv{}, false, ErrForbidden
	}
	ws := m.Workspace.ID
	if id, err := s.OpenProposal(ctx, ws, song); err != nil || id != 0 {
		if err != nil {
			return Conv{}, false, err
		}
		c, err := s.Conv(ctx, m, id)
		return c, false, err
	}
	var title, artist, status, body string
	err := s.DB.QueryRowContext(ctx, `SELECT s.title, s.artist, s.status, coalesce(r.body, '') FROM songs s LEFT JOIN revisions r ON r.id = s.head_revision_id
		WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL`, ws, song).Scan(&title, &artist, &status, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return Conv{}, false, ErrNotFound
	}
	if err != nil {
		return Conv{}, false, err
	}
	if status != "suggestie" {
		return Conv{}, false, ErrConflict
	}
	if title == "" {
		title = "Naamloos"
	}
	c, err := s.CreateConv(ctx, m, Conv{Kind: KindAdd, Title: title, Artist: artist, Link: listenLink(body), Song: song}, "", nil)
	return c, err == nil, err
}

// proposeSongTx is the song side of a new add-proposal, inside its
// transaction: without a song, a new song on suggestie from the title,
// artist and link; with one, that song moves to suggestie (from Niet meer:
// "speelden we dat vroeger niet?"). A song that already has an open
// proposal is ErrConflict.
func proposeSongTx(ctx context.Context, tx *sql.Tx, m Member, c *Conv) error {
	ws := m.Workspace.ID
	if c.Song == 0 {
		id, err := createSong(ctx, tx, ws, m.ID, NewSongBody(c.Title, c.Artist, c.Link))
		if err != nil {
			return err
		}
		c.Song = id
		_, err = tx.ExecContext(ctx, `UPDATE songs SET status = 'suggestie' WHERE id = ?`, id)
		return err
	}
	var open bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE kind = 'add' AND song_id = ? AND closed_at IS NULL)`, c.Song).Scan(&open); err != nil {
		return err
	}
	if open {
		return ErrConflict
	}
	_, err := setStatus(ctx, tx, ws, c.Song, "suggestie")
	return err
}

// RestoreSong brings a song back from Niet meer to the status it had
// (Klaar when that is unknown).
func (s *Store) RestoreSong(ctx context.Context, m Member, id int64) error {
	var before sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT status_before FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND status = 'nietmeer'`, m.Workspace.ID, id).Scan(&before)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // not on Niet meer: nothing to bring back
	}
	if err != nil {
		return err
	}
	to := before.String
	if to == "" || to == StatusNietMeer {
		to = "klaar"
	}
	_, err = s.ChangeSongStatus(ctx, m, id, to)
	return err
}

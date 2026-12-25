package server

// The recovery sheet (DESIGN §9, "The recovery sheet"; E20). The key files
// outside the database (backup.key, provider.key, the recordings storage
// settings and keys, the media link key) are merged into one bundle and
// offered to an admin as a printable sheet and a file. The admin confirms by
// typing back the sheet's check code; only then does the backup count as on
// in Basis, and from then on the server never serves that key's sheet
// again. The machine CA lives in the database and travels in every backup.
//
//	GET  /api/admin/backups/recovery           the bundle (fresh session; 410 once confirmed)
//	POST /api/admin/backups/recovery {check}   confirm with the check code
//
// Nothing here is logged beyond the key's fingerprint.

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recovery"
	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) recoveryRoutes(h map[string]http.HandlerFunc) {
	h["GET /api/admin/backups/recovery"] = s.adminRecoveryGet
	h["POST /api/admin/backups/recovery"] = s.adminRecoveryConfirm
}

// recoveryStatus is the sheet's state on the Back-up card.
type recoveryStatus struct {
	KeyID       string `json:"key_id,omitempty"`
	ServedAt    int64  `json:"served_at,omitempty"`
	ConfirmedAt int64  `json:"confirmed_at,omitempty"`
	By          string `json:"by,omitempty"`
	// Changed: a sheet of an earlier backup.key was confirmed, not this one.
	Changed bool `json:"changed,omitempty"`
	// Files: what the bundle holds (names only).
	Files []string `json:"files"`
}

// recoverySources: every key file outside the database, backup.key first.
func (s *server) recoverySources() []recovery.Source {
	data, _ := s.backupPaths()
	out := []recovery.Source{{Name: recovery.KeyName, Path: filepath.Join(data, dbbackup.KeyFile)}}
	for _, f := range s.backupFiles() {
		out = append(out, recovery.Source{Name: f.Name, Path: f.Path})
	}
	return out
}

// recoveryState: the sheet of the current backup.key ("" key: none yet).
func (s *server) recoveryState(ctx context.Context) recoveryStatus {
	out := recoveryStatus{Files: []string{}}
	k, err := s.backupKey(false)
	if err != nil {
		out.Changed = s.st.RecoveryOtherConfirmed(ctx, "")
		return out
	}
	r := s.st.RecoveryState(ctx, k.ID())
	out.KeyID, out.ServedAt, out.ConfirmedAt, out.By = r.KeyID, r.ServedAt, r.ConfirmedAt, r.By
	if r.ConfirmedAt == 0 {
		out.Changed = s.st.RecoveryOtherConfirmed(ctx, k.ID())
	}
	if b, err := recovery.Collect(s.recoverySources(), 0); err == nil {
		out.Files = b.Names()
	}
	return out
}

// recoveryConfirmed: the current backup.key's sheet was confirmed.
func (s *server) recoveryConfirmed(ctx context.Context) bool {
	k, err := s.backupKey(false)
	return err == nil && s.st.RecoveryState(ctx, k.ID()).ConfirmedAt > 0
}

func (s *server) adminRecoveryGet(w http.ResponseWriter, r *http.Request) {
	if !s.fresh(w, r) {
		return
	}
	ctx := r.Context()
	k, err := s.backupKey(true)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no data folder", "reason": "no_file"})
		return
	}
	if err := s.st.RecoveryServe(ctx, s.actor(r), k.ID()); errors.Is(err, store.ErrRecoveryConfirmed) {
		writeJSON(w, http.StatusGone, map[string]any{"error": "the recovery sheet was confirmed and is not shown again", "reason": "confirmed"})
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	b, err := recovery.Collect(s.recoverySources(), s.now().Unix())
	if err != nil {
		serverErr(w, errors.New("recovery bundle unavailable"))
		return
	}
	s.adminViewChanged()
	out := map[string]any{
		"key_id": b.KeyID, "created": b.Created, "files": b.Names(),
		"code": recovery.Code(k), "check": recovery.Check(k), "armor": b.Armor(),
	}
	// The sheet names the server's own address, where /herstel opens on
	// the new computer (OPR-1); without -public-url the browser's own.
	if s.rp != nil {
		out["public_url"] = s.rp.Origin
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) adminRecoveryConfirm(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Check string `json:"check"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	k, err := s.backupKey(false)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no backup.key yet", "reason": "not_served"})
		return
	}
	st := s.st.RecoveryState(ctx, k.ID())
	switch {
	case st.ConfirmedAt > 0:
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already confirmed", "reason": "confirmed", "status": s.backupState(ctx)})
		return
	case st.ServedAt == 0:
		writeJSON(w, http.StatusConflict, map[string]any{"error": "open the sheet first", "reason": "not_served"})
		return
	case !recovery.CheckMatches(k, in.Check):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "that is not the sheet's check code", "reason": "wrong_check"})
		return
	}
	if err := s.st.RecoveryConfirm(ctx, s.actor(r), k.ID()); err != nil && !errors.Is(err, store.ErrRecoveryConfirmed) {
		serverErr(w, err)
		return
	}
	s.adminViewChanged()
	writeJSON(w, http.StatusOK, map[string]any{"status": s.backupState(ctx)})
}

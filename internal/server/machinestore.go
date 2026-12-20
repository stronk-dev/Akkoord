package server

// Opnames on a machine's card (Beheer → Machines, UX §4ac): one choice per
// machine with a store, in the card of the machine that does the work.
//
//	PUT /api/admin/machines/{id}/recordings {mode, rev, session} → {rev, mode}
//
// mode is the server-wide choice for originals of recordings, Partijen and
// photos and videos without location data:
//
//	none  Niet hier    originals on this server only (policy local); the
//	                   duty goes once nothing is left on the machine
//	copy  Kopie hier   originals here, a verified copy on the machine (local+s3)
//	only  Alleen hier  originals only on the machine (s3); a cache here
//
// Bands may differ (Per band anders…, PUT /api/admin/storage {band}). The
// remote-only switch follows the choice: on for "only", off again once no
// policy keeps originals only on the machine.

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// recordingsMode: the server-wide choice as a machine row shows it, how
// many bands chose differently, and how many objects are still on the
// target (a return to "Niet hier" is done when that reaches 0).
func (s *server) recordingsMode(ctx context.Context) (mode string, bands, left, cleanup int64) {
	policy := s.st.ServerPolicy(ctx)
	switch {
	case policy == "s3" && !s.st.MirrorOnly():
		mode = "only"
	case policy == "local":
		mode = "none"
	default:
		mode = "copy"
	}
	s.st.DB.QueryRowContext(ctx, `SELECT count(*) FROM recording_policies WHERE policy!=?`, policy).Scan(&bands)
	if s.target != "" {
		left = s.st.RemoteObjects(ctx, s.target)
		cleanup = s.st.RemoteCleanup(ctx, s.target)
	}
	if mode == "none" && left > 0 {
		mode = "returning"
	}
	return
}

func (s *server) adminMachineRecordings(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Mode    string `json:"mode"`
		Rev     int64  `json:"rev"`
		Session string `json:"session"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	m, err := s.st.MachineByID(ctx, r.PathValue("id"))
	if err != nil {
		adminErr(w, err)
		return
	}
	policy := map[string]string{"none": "local", "copy": "local+s3", "only": "s3"}[in.Mode]
	if policy == "" || m.Transport == "builtin" {
		writeErr(w, http.StatusBadRequest, "invalid mode")
		return
	}
	v := s.vault
	if v == nil || v.storage == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "recordings on a machine are not set up on this server", "reason": "storage"})
		return
	}
	if in.Session == "" || in.Session != v.session {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "storage session changed", "reason": "session"})
		return
	}
	if in.Rev == 0 {
		in.Rev = -1
	}
	holder := s.classHolder("recordings")
	rev := m.Rev
	if in.Mode != "none" {
		if holder != "" && holder != m.ID {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "another machine holds recordings", "reason": "held"})
			return
		}
		if holder == "" {
			if !OffersDuty(m.Offers, "class:recordings") {
				writeJSON(w, http.StatusConflict, map[string]any{"error": "this machine does not offer that", "reason": "offer"})
				return
			}
			rev, err = s.st.SetDuty(ctx, s.actor(r), m.ID, "class:recordings", true, in.Rev, nil)
			if errors.Is(err, store.ErrDutyHeld) {
				writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "held"})
				return
			}
			if err != nil {
				adminErr(w, err)
				return
			}
			s.placementChanged()
		}
	} else if holder != m.ID {
		writeJSON(w, http.StatusOK, map[string]any{"rev": rev, "mode": "none"})
		return
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if in.Mode == "only" && !v.cfg.AllowRemoteOnly {
		if err := s.setRemoteOnly(r, true); err != nil {
			serverErr(w, err)
			return
		}
	}
	if err := s.st.SetPlacement(ctx, s.actor(r), 0, policy); err != nil {
		serverErr(w, err)
		return
	}
	// Remote-only follows the choice: off once nothing uses it.
	if in.Mode != "only" && v.cfg.AllowRemoteOnly {
		if inUse, err := s.st.RemoteOnlyInUse(ctx); err == nil && !inUse {
			if err := s.setRemoteOnly(r, false); err != nil {
				slog.Error("switching remote-only off", "err", err)
			}
		}
	}
	if s.jobs != nil {
		s.jobs.place(0)
		s.jobs.placeMedia(0)
	}
	if in.Mode == "none" {
		s.st.SetReturning(ctx, m.ID)
		rev = s.finishReturn(ctx, s.actor(r), m.ID, rev)
	} else {
		s.st.SetReturning(ctx, "")
	}
	if s.transfers != nil {
		s.transfers.signal()
	}
	s.adminChanged()
	mode, _, _, _ := s.recordingsMode(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"rev": rev, "mode": mode})
}

// finishReturn drops the recordings duty of a machine once every policy is
// local and nothing of this app is left on it ("Niet hier" done). Until
// then the duty stays, so originals can come back from the machine.
func (s *server) finishReturn(ctx context.Context, a store.Actor, id string, rev int64) int64 {
	if s.classHolder("recordings") != id || s.st.RecordingsRemote(ctx) || s.target != "" && s.st.RemoteObjects(ctx, s.target)+s.st.RemoteCleanup(ctx, s.target) > 0 {
		return rev
	}
	next, err := s.st.SetDuty(ctx, a, id, "class:recordings", false, -1, store.RecordingsInUse(ctx))
	if err != nil {
		return rev
	}
	s.st.SetReturning(ctx, "")
	s.placementChanged()
	if ds := s.duties()[id]; !holdsData(ds) && s.machines != nil {
		s.machines.dropHub(id)
	}
	return next
}

// returnSweep finishes a pending "Niet hier" (jobrunner, once a minute).
func (s *server) returnSweep(ctx context.Context) {
	if id := s.st.Returning(ctx); id != "" {
		if s.classHolder("recordings") != id {
			s.st.SetReturning(ctx, "")
			return
		}
		s.finishReturn(ctx, system, id, 0)
	}
}

// setRemoteOnly writes the switch; the caller holds vault.mu.
func (s *server) setRemoteOnly(r *http.Request, on bool) error {
	v := s.vault
	cfg := v.cfg
	cfg.AllowRemoteOnly = on
	if err := vaultlink.WriteConfig(v.dir, cfg); err != nil {
		return err
	}
	v.cfg.AllowRemoteOnly = on
	s.st.SetMirrorOnly(!on)
	if err := s.st.LogRemoteOnly(r.Context(), s.actor(r), on); err != nil {
		slog.Error("logging remote-only switch", "err", err)
	}
	return nil
}

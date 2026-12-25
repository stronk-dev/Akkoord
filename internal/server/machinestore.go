package server

// Opnames on a machine's card (Beheer → Machines, UX §4ac): one choice per
// machine with a store, in the card of the machine that does the work.
//
// PUT .../recordings with preview=true returns an estimate without changing
// a duty or a policy. Confirm with its single-use plan and current revision.
//
// mode is the server-wide choice for originals of recordings, Partijen and
// photos and videos without location data:
//
//	none  Niet hier    originals on this server only (policy local); the
//	                   duty goes once nothing is left on the machine
//	copy  Kopie hier   originals here, a verified copy on the machine (local+s3)
//	only  Alleen hier  originals only on the machine (s3); a cache here
//
// Bands may differ (Per band anders…, same request with band). The
// remote-only switch follows the choice: on for "only", off again once no
// policy keeps originals only on the machine.

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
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
	if mode == "none" && left > 0 && !s.st.RecordingsRemoteOn(ctx, s.bothStores()) {
		mode = "returning"
	}
	return
}

type recordingApproval struct {
	hub                                       *vaultlink.Hub
	epoch                                     uint64
	token, machine, fingerprint, holder, mode string
	rev, band                                 int64
	expires                                   time.Time
	stamp                                     [32]byte
}

type recordingEstimate struct {
	store.PlacementPlan
	Space      recordingSpace `json:"space"`
	RemoteFree int64          `json:"remote_free"`
	MediaFree  uint64         `json:"media_free"`
	Cache      int64          `json:"cache"`
	Limit      int64          `json:"limit"`
	Blocked    string         `json:"blocked,omitempty"`
	Plan       string         `json:"plan,omitempty"`
}

// Only read database receipts and the latest capacity reports. Never open
// a private file, create a store on the machine, or start a transfer here.
func (s *server) recordingEstimate(ctx context.Context, m store.Machine, holder string, band int64, policy string) (out recordingEstimate, err error) {
	out.PlacementPlan, err = s.st.PreviewPlacement(ctx, s.target, band, policy, s.s3target)
	if err != nil {
		return
	}
	out.Space, err = s.recordingSpace(ctx)
	if err != nil {
		return
	}
	w := s.vaultReport()
	out.Cache, out.Limit = w.Cache, w.Limit
	var offer machine.Offers
	if err = json.Unmarshal(m.Offers, &offer); err != nil {
		return
	}
	var disk int64
	for _, p := range offer.Pools {
		if p.OK && slices.Contains(p.Classes, "recordings") {
			disk = int64(p.Free)
			break
		}
	}
	out.RemoteFree = disk
	if holder == m.ID {
		out.RemoteFree = min(disk, w.Free)
	}
	var mediaOK bool
	if out.MediaPeak > 0 && s.media != nil {
		out.MediaFree, mediaOK = s.media.Free()
	}
	s.previewRecordingSpace(&out.Space)
	status := s.machineStatus(m, false)
	switch {
	case holder != "" && holder != m.ID:
		out.Blocked = "held"
	case m.Paused != 0:
		out.Blocked = "paused"
	case m.State != "active" || status == "unreachable" || status == "expired":
		out.Blocked = "offline"
	case !OffersDuty(m.Offers, "class:recordings"):
		out.Blocked = "offer"
	case out.Unsafe:
		out.Blocked = "receipt"
	case holder == "" && out.To == "s3":
		out.Blocked = "mirror"
	case holder != "" && (!w.Connected || !w.Healthy):
		out.Blocked = "offline"
	case holder != "" && (!w.Ready || w.Missing != 0 || w.Unknown != 0):
		out.Blocked = "inventory"
	default:
		out.Blocked = out.capacityBlock(mediaOK)
	}
	return
}

// The first upload creates the recordings directory. A photo can come back
// before that happens. Check the volume where the directory would be created
// without writing anything during preview. Never substitute a different disk
// for an existing path, a broken symlink or an inaccessible directory.
func (s *server) previewRecordingSpace(space *recordingSpace) {
	if space.Known || s.recDir == "" {
		return
	}
	dir := filepath.Clean(s.recDir)
	if _, err := os.Lstat(dir); !os.IsNotExist(err) {
		return
	}
	space.Free, space.Known = s.recFree(filepath.Dir(dir))
	space.Paused = !space.canDerive(0)
}

// Allow for both folders sharing a volume. Staging consumes the incoming
// bytes once and projected retirement never counts as free space.
func (p recordingEstimate) capacityBlock(mediaOK bool) string {
	need := p.LocalPeak + p.MediaPeak
	switch {
	case p.RemotePeak > 0 && p.RemoteFree < p.RemotePeak:
		return "remote_space"
	case need > 0 && (!p.Space.Known || !p.Space.canDerive(need)):
		return "local_space"
	case p.MediaPeak > 0 && (!mediaOK || p.MediaFree < uint64(p.MediaPeak)+diskReserve):
		return "media_space"
	}
	return ""
}

func (s *server) adminMachineRecordings(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Mode    string `json:"mode"`
		Rev     int64  `json:"rev"`
		Session string `json:"session"`
		Band    int64  `json:"band"`
		Preview bool   `json:"preview"`
		Plan    string `json:"plan"`
		Backup  bool   `json:"backup"`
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
	if (policy == "" && !(in.Band > 0 && in.Mode == "inherit")) || in.Band < 0 || m.Transport == "builtin" {
		writeErr(w, http.StatusBadRequest, "invalid mode")
		return
	}
	v := s.vault
	if v == nil || v.storage == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "recordings on a machine are not set up on this server", "reason": "storage"})
		return
	}
	// Vervangen door is open: the choice waits until it is done or stopped.
	if s.moveTarget() != "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a replacement is open", "reason": "replacing"})
		return
	}
	if in.Session == "" || in.Session != v.session {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "storage session changed", "reason": "session"})
		return
	}
	v.planMu.Lock()
	defer v.planMu.Unlock()
	holder, hub := s.objectsHub()
	var epoch uint64
	if hub != nil {
		epoch = hub.Epoch()
	}
	if m.Rev != in.Rev {
		writeErr(w, 409, "machine changed")
		return
	}
	estimate, err := s.recordingEstimate(ctx, m, holder, in.Band, policy)
	if err != nil {
		adminErr(w, err)
		return
	}
	actor := s.actor(r)
	if in.Preview {
		if estimate.Blocked == "" {
			if v.previews == nil {
				v.previews = make(map[int64]recordingApproval)
			}
			estimate.Plan = rand.Text()
			v.previews[actor.Account] = recordingApproval{hub: hub, epoch: epoch, token: estimate.Plan, machine: m.ID, fingerprint: m.Fingerprint,
				holder: holder, mode: in.Mode, rev: m.Rev, band: in.Band, stamp: estimate.Stamp, expires: s.now().Add(5 * time.Minute)}
		}
		writeJSON(w, 200, estimate)
		return
	}
	plan, ok := v.previews[actor.Account]
	if !ok || plan.hub != hub || plan.epoch != epoch || plan.token != in.Plan || plan.machine != m.ID || plan.fingerprint != m.Fingerprint || plan.rev != m.Rev ||
		plan.mode != in.Mode || plan.band != in.Band || plan.holder != holder || plan.stamp != estimate.Stamp ||
		!s.now().Before(plan.expires) || estimate.Blocked != "" || estimate.To == "s3" && !in.Backup {
		writeErr(w, 409, "review the storage change again")
		return
	}
	delete(v.previews, actor.Account)
	rev := m.Rev
	if estimate.To != "local" {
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
	} else if holder != m.ID && in.Band == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"rev": rev, "mode": "none"})
		return
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	enable := estimate.To == "s3" && !v.cfg.AllowRemoteOnly
	if enable {
		if err := s.setRemoteOnly(r, true); err != nil {
			serverErr(w, err)
			return
		}
	}
	if holder == m.ID || estimate.To != "local" {
		m.Rev = rev
		estimate.Machine = &m
	}
	if err := s.st.SetPlannedPlacement(ctx, actor, in.Band, policy, &estimate.PlacementPlan); err != nil {
		if enable {
			if err := s.setRemoteOnly(r, false); err != nil {
				slog.Error("restoring remote-only setting", "err", err)
			}
		}
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, 409, "storage changed")
			return
		}
		serverErr(w, err)
		return
	}
	// Remote-only follows the choice: off once nothing uses it.
	if estimate.To != "s3" && v.cfg.AllowRemoteOnly {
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
	if s.st.ServerPolicy(ctx) == "local" && holder == m.ID && !s.st.RecordingsRemoteOn(ctx, s.bothStores()) {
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
	if s.classHolder("recordings") != id || s.st.RecordingsRemoteOn(ctx, s.bothStores()) || s.target != "" && s.st.RemoteObjects(ctx, s.target)+s.st.RemoteCleanup(ctx, s.target) > 0 {
		return rev
	}
	next, err := s.st.SetDuty(ctx, a, id, "class:recordings", false, -1, store.RecordingsInUseOn(ctx, s.bothStores()))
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
	v.remoteOnly.Store(on)
	s.mirrorOnlyWith(on)
	if err := s.st.LogRemoteOnly(r.Context(), s.actor(r), on); err != nil {
		slog.Error("logging remote-only switch", "err", err)
	}
	return nil
}

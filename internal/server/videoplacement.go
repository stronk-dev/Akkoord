package server

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

type videoReport struct {
	LocalHome, WorkerHome bool `json:"-"`
	store.VideoReport
	FWReady bool   `json:"fw_ready"`
	FWDays  int    `json:"fw_days"`
	Target  string `json:"target"`
	// Targets: every store a video may go to; both "worker" and "s3" when
	// the recordings machine and the S3 backend are open (stores.go).
	Targets    []string `json:"targets,omitempty"`
	Machine    string   `json:"machine,omitempty"`
	Encoder    bool     `json:"encoder"`
	Recordings string   `json:"recordings"`
}

// Recordings and videos share one backend. Do not silently substitute the
// machine for S3, or offer it before it has the recordings duty.
func (s *server) videoReport(ctx context.Context, bands bool) (videoReport, error) {
	r, err := s.st.VideoReport(ctx, s.target, s.s3target)
	out := videoReport{VideoReport: r, Encoder: s.derives("mstream"), Recordings: s.st.ServerPolicy(ctx)}
	if c, e := s.st.Frameworks(ctx); e == nil {
		out.FWReady, out.FWDays = c.Ready() && s.mediaLocal() != nil, c.VideoDays
	}
	if s.remote != nil && s.mediaLocal() != nil {
		if s.vault == nil {
			out.Target = "s3"
		} else if id := s.classHolder("recordings"); id != "" {
			out.Target = "worker"
			out.Machine = s.machineNames(ctx)[id]
		}
		if s.bothStores() {
			out.Targets = []string{"s3"}
			if out.Target == "worker" {
				out.Targets = []string{"worker", "s3"}
			}
		}
	}
	mark := func(policy, rec string) {
		if policy == "follow" {
			policy = rec
		}
		out.LocalHome = out.LocalHome || strings.Contains(policy, "local")
		out.WorkerHome = out.WorkerHome || out.Target == "worker" && policy != "local" && !strings.HasPrefix(policy, store.FWTarget)
	}
	mark(r.Default.Policy, out.Recordings)
	for _, b := range r.Bands {
		mark(b.Policy, b.Recordings)
	}
	if !bands {
		out.Bands = nil
	}
	return out, err
}

// Video settings are admin-only. Review the same receipts again at commit,
// on the same backend and machine session, before queueing transfers.
func (s *server) adminVideoPlacement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if r.Method == "GET" {
		out, err := s.videoReport(ctx, true)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, 200, out)
		return
	}
	var in struct {
		store.VideoPolicy
		Band    int64  `json:"band"`
		Rev     int64  `json:"rev"`
		Preview bool   `json:"preview"`
		Plan    string `json:"plan"`
		Backup  bool   `json:"backup"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !in.Valid() && !(in.Band > 0 && in.Policy == "") || in.Band < 0 {
		writeErr(w, 400, "invalid video policy")
		return
	}
	v := s.vault
	if v != nil {
		v.planMu.Lock()
		defer v.planMu.Unlock()
	}
	p, err := s.st.PreviewVideo(ctx, s.target, in.Band, in.Rev, in.VideoPolicy, s.s3target)
	if err != nil {
		adminErr(w, err)
		return
	}
	block := func(reason string) { writeJSON(w, 409, map[string]string{"reason": reason}) }
	if p.Unsafe {
		block("receipt")
		return
	}
	session := ""
	fwDest := strings.HasPrefix(p.To, store.FWTarget)
	c, e := s.st.Frameworks(ctx)
	if e != nil {
		serverErr(w, e)
		return
	}
	if (fwDest || in.Delivery && in.Policy != "") && (!c.Ready() || s.mediaLocal() == nil) {
		block("frameworks")
		return
	}

	toS3 := strings.HasPrefix(p.To, "s3")
	if toS3 && (s.s3Target() == "" || s.mediaLocal() == nil) {
		block("storage")
		return
	}
	// Beside S3 (stores.go), a video bound for S3 does not wait for the
	// machine here; a copy it leaves there moves on its next check.
	if strings.HasPrefix(p.To, "worker") || v != nil && !(toS3 && s.bothStores()) && (!fwDest && p.ToRemote > 0 || p.RetireRemote > 0 && !p.FromFrameworks) {
		report := s.vaultReport()
		if report == nil || report.Machine == "" || s.mediaLocal() == nil {
			block("storage")
			return
		}
		if !report.Connected || !report.Healthy || s.paused(report.Machine) {
			block("offline")
			return
		}
		if !report.Ready || report.Missing != 0 || report.Unknown != 0 {
			block("inventory")
			return
		}
		if p.RemotePeak > report.Free {
			block("remote_space")
			return
		}
		id, hub := s.objectsHub()
		if hub == nil || id != report.Machine {
			block("offline")
			return
		}
		session = fmt.Sprintf("%s:%s:%d", report.Session, id, hub.Epoch())
	}
	if p.MediaPeak > 0 {
		if s.media == nil {
			block("media_space")
			return
		}
		if free, ok := s.media.Free(); !ok || free < uint64(p.MediaPeak)+diskReserve {
			block("media_space")
			return
		}
	}
	session += fmt.Sprintf(":fw:%d:%d", c.Rev, c.VideoDays)
	actor := s.actor(r)
	token := fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%x:%d:%s:%q", p.Stamp, actor.Account, session, in.Policy))))
	only := p.To == store.FWTarget || p.To == "worker" || p.To == "s3" || p.RetireLocal > 0
	if in.Preview {
		writeJSON(w, 200, map[string]any{"plan": token, "move": p, "backup": only, "sole_fw": p.To == store.FWTarget, "fw_days": c.VideoDays})
		return
	}
	if token != in.Plan || only && !in.Backup {
		block("stale")
		return
	}
	enable := false
	if v != nil {
		v.mu.Lock()
		defer v.mu.Unlock()
		enable = p.To == "worker" && !v.cfg.AllowRemoteOnly
		if enable {
			if err := s.setRemoteOnly(r, true); err != nil {
				serverErr(w, err)
				return
			}
		}
	}
	if err := s.st.SetVideoPolicy(ctx, actor, in.Band, in.Rev, in.VideoPolicy, p); err != nil {
		if enable {
			if e := s.setRemoteOnly(r, false); e != nil {
				slog.Error("restoring mirror setting", "err", e)
			}
		}
		if errors.Is(err, store.ErrStale) {
			block("stale")
		} else {
			adminErr(w, err)
		}
		return
	}
	if v != nil && v.cfg.AllowRemoteOnly {
		if used, e := s.st.RemoteOnlyInUse(ctx); e == nil && !used {
			if e := s.setRemoteOnly(r, false); e != nil {
				slog.Error("clearing remote-only setting", "err", e)
			}
		}
	}
	if v != nil {
		if s.st.RecordingsRemoteOn(ctx, s.bothStores()) {
			s.st.SetReturning(ctx, "")
		} else if p.RetireRemote > 0 {
			// Keep the lane open until the restore and its verification
			// finish, including when recordings had already come home.
			s.st.SetReturning(ctx, s.classHolder("recordings"))
		}
	}
	if s.jobs != nil {
		s.jobs.placeMedia(0)
		s.jobs.signal()
		go func() { s.expireVideoCopies(s.jobs.ctx); s.deriveMedia() }()
	}
	s.adminChanged()
	writeJSON(w, 200, map[string]int64{"rev": in.Rev + 1})
}

func (s *server) expireVideoCopies(ctx context.Context) {
	if s.mediaLocal() == nil {
		return
	}
	err := s.st.ExpireVideoCopies(ctx, func(it store.Media, all bool) (int64, error) {
		names := []string{mLow(it.ID)}
		if all {
			names = append(names, mStream(it.ID), mPoster(it.ID))
		}
		var freed int64
		for _, name := range names {
			n := s.media.Size(name)
			if err := os.Remove(s.media.Path(name)); err == nil {
				freed += n
			} else if !errors.Is(err, os.ErrNotExist) {
				return 0, err
			}
		}
		return freed, nil
	})
	if err != nil && ctx.Err() == nil {
		slog.Error("expiring video copies", "err", err)
	}
}

package server

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

func adminPageList[T any](s *server, w http.ResponseWriter, r *http.Request, load func(context.Context, store.AdminQuery) (store.AdminPage[T], error)) {
	values := r.URL.Query()
	q := store.AdminQuery{Page: 1, Q: cleanName(values.Get("q"), 100), BandName: cleanName(values.Get("bandName"), 100), AccountName: cleanName(values.Get("accountName"), 100), Category: values.Get("category"), Sort: values.Get("sort"), Plan: values.Get("plan"), MediaQuota: s.mediaQuota}
	for _, f := range []struct {
		name string
		dst  *int64
	}{{"band", &q.Band}, {"account", &q.Account}} {
		if raw := values.Get(f.name); raw != "" {
			id, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || id < 1 {
				writeErr(w, 400, "bad filter")
				return
			}
			*f.dst = id
		}
	}
	if raw := values.Get("page"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			writeErr(w, 400, "bad page")
			return
		}
		q.Page = n
	}
	out, err := load(r.Context(), q)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, 400, "bad category or sort")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *server) adminModeration(w http.ResponseWriter, r *http.Request) {
	adminPageList(s, w, r, s.st.AdminModeration)
}

func (s *server) adminBandDetail(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	b, err := s.st.AdminBandByID(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	members, err := s.st.AdminMembers(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	policy, err := s.st.BandPartsPolicy(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	// Partijen jobs can land on any available machine with the duty.
	workers := []string{}
	if s.parts != nil {
		if s.fakeParts || s.stems == nil {
			workers = append(workers, "app")
		} else {
			duties := s.duties()
			s.stems.mu.Lock()
			for id, worker := range s.stems.workers {
				if slices.Contains(duties[id], "job:parts") && worker.available() != nil {
					workers = append(workers, id)
				}
			}
			s.stems.mu.Unlock()
			slices.Sort(workers)
		}
	}
	names := s.machineNames(r.Context())
	processors := make([]map[string]string, 0, len(workers))
	for _, id := range workers {
		processors = append(processors, map[string]string{"id": id, "name": names[id]})
	}
	writeJSON(w, 200, map[string]any{"band": b, "members": members, "no_lid": s.st.NoLid(r.Context(), id), "parts_policy": policy, "parts_processors": processors, "max_recording_mb": s.recMax >> 20, "max_media_mb": s.mediaMax >> 20, "media_quota_mb": s.mediaQuota >> 20})
}

// attention is Overzicht's "Vraagt de server iets van mij?" beyond the
// queues: failed jobs, machines with a duty that are out of contact, full
// disks and the backup (backupTruth: none set up, or stale). The operator's
// notices (opsnotices.go) read the same conditions.
func (s *server) attention(ctx context.Context, failed int) map[string]any {
	bt := s.backupTruth(ctx)
	b := bt.need()
	out := map[string]any{"failed_jobs": failed, "offline_machines": s.offlineMachines(ctx), "disks": s.fullDisks(ctx),
		"stale_backup": b == "stale", "no_backup": b == "none", "no_sheet": b == "sheet", "new_version": s.newVersion(ctx)}
	// A failed or never-run Hersteltest and originals missing from the last
	// run (OPR-2), and the modules that fail in the background (OPR-5): the
	// same conditions as the operator's notices, listed at once.
	for _, c := range backupChecks(bt) {
		switch c.What {
		case "backup_check":
			out["backup_check"] = c.Label
		case "backup_away":
			out["backup_away"] = true
		case "backup_one_disk":
			out["backup_one_disk"] = true
		}
	}
	modules := []attentionModule{}
	for _, c := range s.moduleConditions(ctx) {
		modules = append(modules, attentionModule{What: c.What, Label: c.Label})
	}
	out["modules"] = modules
	return out
}

// attentionModule is one module failing in the background (moduleConditions):
// what fails and, for a machine store or a catalogue dataset, which one.
type attentionModule struct {
	What  string `json:"what"`
	Label string `json:"label,omitempty"`
}

// offlineMachine is a linked machine with a duty that is out of contact.
type offlineMachine struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Since int64  `json:"since,omitempty"` // last contact (unix s); 0: connected but unhealthy
}

// offlineMachines: every linked machine with at least one duty that is
// unreachable or whose certificate expired, plus the storage machine when it
// is connected but reports itself unhealthy. A paused machine is not
// offline; a machine without duties does nothing anyone misses.
func (s *server) offlineMachines(ctx context.Context) []offlineMachine {
	out := []offlineMachine{}
	ms, err := s.st.Machines(ctx)
	if err != nil {
		return out
	}
	open := map[string]bool{}
	if s.machines != nil {
		open = s.machines.connected()
	}
	duties := s.duties()
	seen := map[string]bool{}
	for _, m := range ms {
		if m.Transport == "builtin" || m.State == "revoked" || len(duties[m.ID]) == 0 {
			continue
		}
		if st := s.machineStatus(m, open[m.ID]); st == "unreachable" || st == "expired" {
			out = append(out, offlineMachine{ID: m.ID, Name: m.Name, Since: m.Seen})
			seen[m.ID] = true
		}
	}
	if v := s.vaultReport(); v != nil && v.Enabled && v.Machine != "" && v.Connected && !v.Healthy && !seen[v.Machine] {
		out = append(out, offlineMachine{ID: v.Machine, Name: v.Name})
	}
	return out
}

// fullDisks: the configured stores whose disk is more than 80% full
// (db, recordings, media), each disk once.
func (s *server) fullDisks(ctx context.Context) []string {
	disks := []string{}
	// Only stat configured filesystems. The overview must never walk a
	// directory tree or count an absent integration as an outage.
	seen := map[uint64]bool{}
	inspect := func(label, dir string) {
		if dev, ok := diskDevice(dir); ok {
			if seen[dev] {
				return
			}
			seen[dev] = true
		}
		if total := diskTotal(dir); total > 0 {
			if free, ok := diskFree(dir); ok && free < uint64(total)/5 {
				disks = append(disks, label)
			}
		}
	}
	if path := s.st.DBFile(ctx); path != "" {
		inspect("db", filepath.Dir(path))
	}
	inspect("recordings", s.recDir)
	if lm, ok := s.media.(localMedia); ok {
		inspect("media", lm.dir)
	}
	return disks
}

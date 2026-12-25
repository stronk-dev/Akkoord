package server

// Duties and lanes of the machine link (DESIGN §9, TOPOLOGY §11). One
// placement model: a row per job kind and per data class (store/jobplacement)
// and the machines that have each duty. A machine acts only on the duties
// the app sends it on the control lane, and the app answers its jobs and
// objects lanes only for those duties.
//
//	PUT  /api/admin/machines/{id}/duties {subject, on, rev}  → {rev}
//	GET  /api/admin/machines/{id}/retire                     → {blockers}
//	POST /api/admin/machines/{id}/retire {rev}               duties off, access revoked
//	POST /api/admin/machines/{id}/pause {paused, rev}        → {rev}; duties stay
//
// On the machine listener (after the client certificate):
//
//	/m/v1/jobs/…      claim, source, outputs (stems.go, workjobs.go)
//	/m/v1/objects/…   objects and catalogue lanes (vaultlink.Hub)

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// placementCache keeps duties and job modes for a few seconds: the claim
// path asks for them on every pass.
type placementCache struct {
	mu     sync.Mutex
	at     time.Time
	duties map[string][]string
	modes  map[string]string
	paused map[string]bool
}

const placementTTL = 2 * time.Second

func (s *server) placementLoad() (map[string][]string, map[string]string, map[string]bool) {
	c := &s.placement
	// A duty changed elsewhere (the CLI): tell the backup loop once the
	// cache is unlocked.
	changed := false
	defer func() {
		if changed {
			s.backupDutiesChanged()
		}
	}()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.duties != nil && time.Since(c.at) < placementTTL {
		return c.duties, c.modes, c.paused
	}
	ctx := context.Background()
	d, err := s.st.Duties(ctx)
	if err != nil {
		if c.duties != nil {
			return c.duties, c.modes, c.paused
		}
		return map[string][]string{}, map[string]string{}, map[string]bool{}
	}
	modes := map[string]string{}
	if ps, err := s.st.JobPlacements(ctx); err == nil {
		for _, p := range ps {
			modes[p.Kind] = p.Mode
		}
	}
	paused, err := s.st.PausedMachines(ctx)
	if err != nil {
		paused = c.paused
	}
	if paused == nil {
		paused = map[string]bool{}
	}
	changed = c.duties != nil && !maps.EqualFunc(c.duties, d, slices.Equal)
	c.duties, c.modes, c.paused, c.at = d, modes, paused, time.Now()
	return d, modes, paused
}

// duties maps each active machine id to its duties. A paused machine keeps
// its duties here; the claim, objects and catalogue paths check paused.
func (s *server) duties() map[string][]string { d, _, _ := s.placementLoad(); return d }

// jobMode is a kind's placement mode ("" for a kind without a row).
func (s *server) jobMode(kind string) string { _, m, _ := s.placementLoad(); return m[kind] }

// paused: an admin paused this machine. It gets no new work: no claims, no
// new recording copies, no catalogue searches or builds. Running jobs
// finish and existing objects stay readable while the link is up.
func (s *server) paused(id string) bool { _, _, p := s.placementLoad(); return id != "" && p[id] }

// classHolder is the machine holding a data class, "" for this server.
func (s *server) classHolder(class string) string {
	for id, ds := range s.duties() {
		if slices.Contains(ds, "class:"+class) {
			return id
		}
	}
	return ""
}

// placementChanged drops the cache after a change.
func (s *server) placementChanged() {
	s.placement.mu.Lock()
	s.placement.duties = nil
	s.placement.mu.Unlock()
	s.backupDutiesChanged()
	// The machine that holds recordings decides whether S3 beside it
	// may keep originals only there (stores.go).
	if s.s3store != nil {
		s.refreshMirrorOnly()
	}
}

// machineNames maps machine ids (and runner ids) to names for the console.
func (s *server) machineNames(ctx context.Context) map[string]string {
	out := map[string]string{}
	ms, err := s.st.Machines(ctx)
	if err != nil {
		return out
	}
	for _, m := range ms {
		out[m.ID] = m.Name
	}
	return out
}

// ---------- objects and catalogue lanes ----------

// hub is the objects lane of a machine that holds a data class (nil when it
// has not connected).
func (l *machineLink) hub(id string) *vaultlink.Hub {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.hubs[id]
}

// dropHub closes a machine's objects lane: pending calls end as
// unavailable and its next request is refused unless it still has a duty.
func (l *machineLink) dropHub(id string) {
	if l == nil {
		return
	}
	l.mu.Lock()
	h := l.hubs[id]
	delete(l.hubs, id)
	l.mu.Unlock()
	if h != nil {
		h.Close()
	}
}

// holdsData: the duties include a data class served over the objects lane.
func holdsData(ds []string) bool {
	return slices.Contains(ds, "class:recordings") || slices.Contains(ds, "class:catalogue") || slices.Contains(ds, "class:backups")
}

// objects serves the objects and catalogue lanes of machine m, which must
// hold recordings, backups or the catalogue.
func (l *machineLink) objects(w http.ResponseWriter, r *http.Request, m store.Machine) {
	ds := l.s.duties()[m.ID]
	holds := slices.Contains(ds, "class:recordings")
	if !holdsData(ds) && l.s.moveTarget() != m.ID {
		l.dropHub(m.ID)
		writeErr(w, http.StatusForbidden, "no storage duty")
		return
	}
	l.mu.Lock()
	h := l.hubs[m.ID]
	fresh := h == nil
	if fresh {
		h = vaultlink.NewHub(m.ID)
		l.hubs[m.ID] = h
	}
	l.mu.Unlock()
	if fresh && holds {
		l.s.reconcile(m.ID, h)
	}
	http.StripPrefix("/m/v1/objects", h).ServeHTTP(w, r)
}

// catalogueHub is the hub of the machine holding the catalogue.
func (s *server) catalogueHub() *vaultlink.Hub {
	id := s.classHolder("catalogue")
	if id == "" {
		return nil
	}
	return s.machines.hub(id)
}

// jobs serves the jobs lane of machine m.
func (l *machineLink) jobs(w http.ResponseWriter, r *http.Request, m store.Machine) {
	http.StripPrefix("/m/v1/jobs", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { l.s.jobsLane(w, r, m) })).ServeHTTP(w, r)
}

// laneMethod: the jobs lane also downloads (GET) and uploads (PUT); every
// other route is POST.
func laneMethod(r *http.Request) bool {
	switch r.Method {
	case http.MethodPost:
		return true
	case http.MethodGet:
		return r.URL.Path == "/m/v1/jobs/source" || r.URL.Path == "/m/v1/jobs/ready"
	case http.MethodPut:
		return strings.HasPrefix(r.URL.Path, "/m/v1/jobs/output/")
	}
	return false
}

// release ends what a machine was doing: its leases go back to the queue
// and its objects lane closes (revocation, retirement).
func (s *server) release(id string) {
	if s.machines != nil {
		s.machines.dropHub(id)
	}
	s.stems.forget(s, id, false)
	s.placementChanged()
	// A catalogue served there is off until the admin chooses again.
	if ctx := context.Background(); s.classHolder("catalogue") == "" && s.catalogueOnMachine(ctx) {
		s.catalogueRevoked(ctx)
	}
}

// controlDuties is what the control reply carries: the duties, the vault
// id when the machine holds recordings and the backup id when it holds
// database backups.
func (s *server) controlDuties(id string) ([]string, string, string) {
	ds := slices.Clone(s.duties()[id])
	if ds == nil {
		ds = []string{}
	}
	// The machine an open move copies to opens the folders of the data
	// classes it takes over; it holds nothing for the app until each
	// switch.
	for _, c := range s.moveClasses(id) {
		if id != "" && !slices.Contains(ds, c) {
			ds = append(ds, c)
		}
	}
	vault := ""
	if slices.Contains(ds, "class:recordings") && s.vault != nil && s.vault.storage != nil {
		vault = s.vault.cfg.ID
	}
	backups := ""
	if slices.Contains(ds, "class:backups") {
		backups = s.backupPoolID()
	}
	return ds, vault, backups
}

// ---------- Beheer ----------

// OffersDuty: whether a machine's last report offers this duty.
func OffersDuty(raw json.RawMessage, subject string) bool {
	var o machine.Offers
	if json.Unmarshal(raw, &o) != nil {
		return false
	}
	if k, ok := strings.CutPrefix(subject, "job:"); ok {
		return slices.Contains(o.Processing.Kinds, k)
	}
	class, _ := strings.CutPrefix(subject, "class:")
	for _, p := range o.Pools {
		if p.OK && slices.Contains(p.Classes, class) {
			return true
		}
	}
	return false
}

// catalogueOnMachine: the catalogue is served, or being built, on a machine.
func (s *server) catalogueOnMachine(ctx context.Context) bool {
	l := s.catalogueWhere(ctx)
	return l.Where == "worker" || l.Pending == "worker"
}

func (s *server) adminMachineDuty(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Subject string `json:"subject"`
		On      bool   `json:"on"`
		Rev     int64  `json:"rev"`
		Confirm bool   `json:"confirm"`
		Preview bool   `json:"preview"`
		Plan    string `json:"plan"`
		Where   string `json:"where"`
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
	if in.Rev == 0 {
		in.Rev = -1
	}
	kind, isJob := strings.CutPrefix(in.Subject, "job:")
	if m.Transport == "builtin" {
		// Deze server: data stays put until it is moved (Verplaatsen), and
		// the fixed kinds always run here.
		if _, fixed := fixedKinds[kind]; !isJob || fixed {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "this always stays on this server", "reason": "fixed"})
			return
		}
		if in.On && !s.appCan(kind) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "this server cannot do that", "reason": "offer"})
			return
		}
		// Unticking this server leaves the kind to machines only: when none
		// can take it now, the jobs wait, so ask first.
		if !in.On && !in.Confirm && !slices.Contains(s.remoteKinds(), kind) && slices.Contains(s.duties()[m.ID], in.Subject) {
			others := 0
			for id, ds := range s.duties() {
				if id != m.ID && slices.Contains(ds, in.Subject) {
					others++
				}
			}
			if others > 0 {
				writeJSON(w, http.StatusConflict, map[string]any{"error": "no machine can take this kind now", "reason": "confirm"})
				return
			}
		}
	} else if in.On && !OffersDuty(m.Offers, in.Subject) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "this machine does not offer that", "reason": "offer"})
		return
	}
	if in.Subject == "class:recordings" && s.moveTarget() != "" || s.moveInvolves(m.ID) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a replacement is open", "reason": "replacing"})
		return
	}
	if in.On && in.Subject == "class:recordings" && (s.vault == nil || s.vault.storage == nil) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "recordings on a machine are not set up on this server", "reason": "storage"})
		return
	}
	if in.Subject == "class:catalogue" && (in.Preview || in.Plan != "" || in.Where != "") {
		s.machineCatalogueMove(w, r, m, in.Rev, in.On, in.Where, in.Preview, in.Plan)
		return
	}
	var inUse func(*sql.Tx) (bool, error)
	switch in.Subject {
	case "class:recordings":
		inUse = store.RecordingsInUseOn(ctx, s.bothStores())
	case "class:catalogue":
		inUse = func(*sql.Tx) (bool, error) { return s.catalogueOnMachine(ctx), nil }
	}
	rev, err := s.st.SetDuty(ctx, s.actor(r), m.ID, in.Subject, in.On, in.Rev, inUse)
	switch {
	case errors.Is(err, store.ErrDuty):
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, store.ErrDutyHeld):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "held"})
		return
	case errors.Is(err, store.ErrDutyInUse):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "in_use"})
		return
	case errors.Is(err, store.ErrDutyLast):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "last"})
		return
	case err != nil:
		adminErr(w, err)
		return
	}
	s.placementChanged()
	if !in.On && strings.HasPrefix(in.Subject, "class:") {
		if ds := s.duties()[m.ID]; !holdsData(ds) {
			s.machines.dropHub(m.ID)
		}
	}
	slog.Info("machine duty", "machine", m.Name, "id", m.ID, "duty", in.Subject, "on", in.On)
	s.jobs.signal()
	if s.parts != nil {
		s.parts.signal()
	}
	if s.transfers != nil {
		s.transfers.signal()
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"rev": rev})
}

// adminPauseMachine pauses or resumes a machine. Its duties stay ticked;
// resuming needs nothing else.
func (s *server) adminPauseMachine(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Paused bool  `json:"paused"`
		Rev    int64 `json:"rev"`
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
	if in.Rev == 0 {
		in.Rev = -1
	}
	rev, err := s.st.PauseMachine(ctx, s.actor(r), m.ID, in.Paused, in.Rev)
	if err != nil {
		adminErr(w, err)
		return
	}
	s.machinePauseChanged()
	slog.Info("machine pause", "machine", m.Name, "id", m.ID, "paused", in.Paused)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"rev": rev})
}

// machinePauseChanged wakes every lane after a pause or resume: this
// server may take over, or the machine's waiting work and copies go on.
func (s *server) machinePauseChanged() {
	s.placementChanged()
	s.jobs.signal()
	if s.parts != nil {
		s.parts.signal()
	}
	if s.transfers != nil {
		s.transfers.signal()
	}
	s.wakeCatalogueSync()
}

// retireBlockers: what has to move before a machine can go. Recordings
// that rely on its copies and a catalogue served there stay until moved back
// (Wat staat waar); jobs simply return to the queue.
func (s *server) retireBlockers(ctx context.Context, id string) []string {
	out := []string{}
	ds := s.duties()[id]
	if slices.Contains(ds, "class:recordings") {
		if s.st.RecordingsRemoteOn(ctx, s.bothStores()) || s.st.Returning(ctx) == id || s.target != "" && s.st.RemoteObjects(ctx, s.target)+s.st.RemoteCleanup(ctx, s.target) > 0 {
			out = append(out, "recordings")
		}
	}
	if slices.Contains(ds, "class:catalogue") && s.catalogueOnMachine(ctx) {
		out = append(out, "catalogue")
	}
	return out
}

func (s *server) adminRetireMachine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	m, err := s.st.MachineByID(ctx, r.PathValue("id"))
	if err != nil {
		adminErr(w, err)
		return
	}
	blockers := s.retireBlockers(ctx, m.ID)
	if r.Method == http.MethodGet {
		ds := s.duties()[m.ID]
		if ds == nil {
			ds = []string{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"blockers": blockers, "duties": ds})
		return
	}
	var in struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if len(blockers) > 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "move its data back first", "blockers": blockers})
		return
	}
	if in.Rev == 0 {
		in.Rev = -1
	}
	if _, err := s.st.RetireMachine(ctx, s.actor(r), m.ID, in.Rev); err != nil {
		adminErr(w, err)
		return
	}
	if s.machines != nil {
		s.machines.kick(m.ID)
	}
	s.release(m.ID)
	slog.Info("machine retired", "machine", m.Name, "id", m.ID)
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

// partsMachines counts the active machines with the Partijen duty.
func (s *server) partsMachines() int {
	n := 0
	for _, ds := range s.duties() {
		if slices.Contains(ds, "job:parts") {
			n++
		}
	}
	return n
}

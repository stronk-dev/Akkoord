package server

// Vervangen door (DESIGN §9, Machines; M05 §3.6, 3.7): a machine hands
// every duty to another machine, without this server needing room for
// what it keeps, so the old one can be retired with nothing to bring back.
// The move goes in steps, each data class switching in one step once its
// part is on the new machine:
//
//  1. Recordings. Each object streams from the old machine to the new one
//     through this server in blocks, the new machine commits it only when
//     its bytes match the old machine's checksum, and this server reads it
//     back through its codec and compares the original's checksum from the
//     database. An object that does not match on the old machine is taken
//     from this server's own copy when there is one; otherwise the move
//     waits for the admin (Opnieuw proberen or Stoppen) and nothing
//     changes for the band. New copies wait for a moment while the holder
//     switches.
//  2. Backups. The sealed snapshots (and sealed file copies) go as they are,
//     never unsealed: backup.key stays on this host. Each is read back on
//     the new machine and compared with the checksum this server recorded
//     when it shipped it. No backup runs while the class switches.
//  3. Catalogue. The new machine downloads and builds the catalogue
//     datasets from the fixed hosts while the old one keeps answering, and
//     takes over once it answers the canary queries; the old one drops its
//     datasets. Nothing is copied between the machines.
//  4. Processing kinds the new machine offers go with it; a kind it does
//     not offer goes back to this server (Partijen wait).
//
//	PUT    /api/admin/machines/{id}/replace {to, rev, preview: true} → replaceEstimate with plan
//	PUT    /api/admin/machines/{id}/replace {to, rev, plan}          → {move}
//	POST   /api/admin/machines/{id}/replace/retry                   → 204 (failed objects again)
//	DELETE /api/admin/machines/{id}/replace                         → 204 (Stoppen)
//	POST   /api/admin/machines/{id}/replace/cleanup                 → 204 (Kopieën opruimen on machine id)
//
// `akkoord admin machine replace` does the same from the shell: the
// running server picks a move up within seconds. The move list survives a
// restart: an interrupted copy resumes where the new machine's partial
// object ends, and objects the new machine already has are checked, not
// sent again. Copies a stopped move left stay for a later move until the
// admin chooses Kopieën opruimen.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultcodec"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// replaceService is the open move as the lanes see it, and the admins'
// short-lived approvals.
type replaceService struct {
	open  atomic.Pointer[openMove]
	note  atomic.Pointer[string] // the catalogue build the move waits for
	wake  chan struct{}
	mu    sync.Mutex
	plans map[int64]replaceApproval
	// inventoried: the new machine's hubs whose inventory Kopieën
	// opruimen waits for, as every deletion does
	inventoried map[*vaultlink.Hub]bool
}

// openMove: the machines of the open move and the data classes the new
// machine opens for it (it holds nothing for the app until each switch).
type openMove struct {
	from, to string
	classes  []string
}

type replaceCatalogue struct {
	Datasets []string `json:"datasets"`
	Need     uint64   `json:"need"`
	Free     uint64   `json:"free"`
	Rebuild  bool     `json:"rebuild"` // built anew on the new machine
}

type replaceEstimate struct {
	store.MoveEstimate
	FromName   string            `json:"from_name"`
	ToName     string            `json:"to_name"`
	Free       int64             `json:"free"`        // on the new machine, for recordings
	BackupFree int64             `json:"backup_free"` // on the new machine, for backups
	Duties     []string          `json:"duties"`      // every duty of the old machine
	Take       []string          `json:"take"`        // processing kinds the new machine takes
	Back       []string          `json:"back"`        // kinds that go back to this server
	Catalogue  *replaceCatalogue `json:"catalogue,omitempty"`
	Blocked    string            `json:"blocked,omitempty"`
	Class      string            `json:"class,omitempty"` // the data class Blocked is about
	Plan       string            `json:"plan,omitempty"`
}

type replaceApproval struct {
	token, from, to string
	fromRev, toRev  int64
	estimate        store.MoveEstimate
	expires         time.Time
}

// replaceView is the open or latest move as Beheer shows it.
type replaceView struct {
	store.Move
	store.MoveProgress
	FromName string `json:"from_name"`
	ToName   string `json:"to_name"`
	// recordings | backups | catalogue | duties: the step a copying move is at
	Phase   string `json:"phase,omitempty"`
	Note    string `json:"note,omitempty"`    // what the catalogue build waits for
	Waiting string `json:"waiting,omitempty"` // from | to: that machine is not reachable now
	// Left: what stopped moves left on the new machine (Kopieën opruimen)
	Left *store.MoveLeft `json:"left,omitempty"`
}

var dataClasses = []string{"class:recordings", "class:backups", "class:catalogue"}

// moveTarget is the machine an open move copies to ("" without one).
func (s *server) moveTarget() string {
	if s.moves == nil {
		return ""
	}
	if o := s.moves.open.Load(); o != nil {
		return o.to
	}
	return ""
}

// moveInvolves: machine id is either side of the open move.
func (s *server) moveInvolves(id string) bool {
	if s.moves == nil {
		return false
	}
	o := s.moves.open.Load()
	return o != nil && (o.from == id || o.to == id)
}

// moveClasses: the data classes the new machine of the open move opens.
func (s *server) moveClasses(id string) []string {
	if s.moves == nil {
		return nil
	}
	if o := s.moves.open.Load(); o != nil && o.to == id {
		return o.classes
	}
	return nil
}

// loadMove reflects the open move (or none) for the lanes.
func (s *server) loadMove(m store.Move, err error) {
	if s.moves == nil {
		return
	}
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			if s.moves.open.Swap(nil) != nil {
				s.placementChanged()
			}
			s.moves.note.Store(nil)
		}
		return
	}
	var classes []string
	if m.State == "cleaning" {
		// Kopieën opruimen: the folders the left copies are in.
		if left, err := s.st.LeftOn(context.Background(), m.To); err == nil {
			if left.Objects > 0 {
				classes = append(classes, "class:recordings", "class:backups")
			}
			if left.Catalogue {
				classes = append(classes, "class:catalogue")
			}
		}
	} else {
		for _, d := range s.duties()[m.From] {
			if slices.Contains(dataClasses, d) {
				classes = append(classes, d)
			}
		}
	}
	if s.vault == nil || s.vault.storage == nil {
		classes = slices.DeleteFunc(classes, func(c string) bool { return c == "class:recordings" })
	}
	prev := s.moves.open.Swap(&openMove{from: m.From, to: m.To, classes: classes})
	if prev == nil || !slices.Equal(prev.classes, classes) || prev.to != m.To {
		// The new machine learns its folders on its next control call.
		s.placementChanged()
	}
}

// moveChanged reloads the open move after a change and wakes the copier.
func (s *server) moveChanged(ctx context.Context) {
	if s.moves == nil {
		return
	}
	s.loadMove(s.st.OpenMove(ctx))
	select {
	case s.moves.wake <- struct{}{}:
	default:
	}
	s.adminChanged()
}

// replaceLive is what only the running server knows: whether the machines
// are reachable now and whether recordings on a machine are set up.
type replaceLive struct {
	storage     bool
	fromOnline  func(store.Machine, []string) bool
	toOnline    func(store.Machine) bool
	returning   string
	catalogue   store.CatalogueLocation
	catalogueOK bool
	config      catalogue.Config
}

// planReplace is the preview of moving every duty of from to to. The
// server and the CLI share it; live says what is reachable.
func planReplace(ctx context.Context, st *store.Store, target string, from, to store.Machine, open bool, live replaceLive) (out replaceEstimate, err error) {
	out.FromName, out.ToName = from.Name, to.Name
	out.Duties, out.Take, out.Back = []string{}, []string{}, []string{}
	duties, err := st.Duties(ctx)
	if err != nil {
		return
	}
	ds := slices.Clone(duties[from.ID])
	slices.Sort(ds)
	out.Duties = append(out.Duties, ds...)
	out.MoveEstimate, err = st.EstimateMove(ctx, from.ID, target)
	if err != nil {
		return
	}
	var offer machine.Offers
	if json.Unmarshal(to.Offers, &offer) != nil {
		offer = machine.Offers{}
	}
	// Room per folder on the new machine: backups share the recordings
	// folder's disk when both are there.
	need := map[int]int64{}
	poolOf := func(class string) int {
		for i, p := range offer.Pools {
			if p.OK && slices.Contains(p.Classes, class) {
				return i
			}
		}
		return -1
	}
	has := func(d string) bool { return slices.Contains(ds, d) }
	for _, d := range ds {
		if k, ok := strings.CutPrefix(d, "job:"); ok {
			if slices.Contains(offer.Processing.Kinds, k) {
				out.Take = append(out.Take, d)
			} else {
				out.Back = append(out.Back, d)
			}
		}
	}
	if i := poolOf("recordings"); i >= 0 {
		out.Free = int64(offer.Pools[i].Free)
		if has("class:recordings") {
			need[i] += out.Stored
		}
	}
	if i := poolOf("backups"); i >= 0 {
		out.BackupFree = int64(offer.Pools[i].Free)
		if has("class:backups") {
			need[i] += out.BackupBytes
		}
	}
	if has("class:catalogue") {
		c := &replaceCatalogue{Datasets: []string{}}
		l := live.catalogue
		c.Rebuild = l.Where == "worker"
		for _, id := range []string{"musicbrainz", "chordonomicon", "choco"} {
			if live.config.Enabled(id) {
				c.Datasets = append(c.Datasets, id)
				c.Need += catalogue.Required(id, live.config.Scope, 0)
			}
		}
		if i := poolOf("catalogue"); i >= 0 {
			c.Free = offer.Pools[i].Free
		}
		out.Catalogue = c
	}
	block := func(reason, class string) {
		if out.Blocked == "" {
			out.Blocked, out.Class = reason, class
		}
	}
	switch {
	case from.ID == to.ID || to.Transport == "builtin" || from.Transport == "builtin":
		block("same", "")
	case len(ds) == 0:
		block("nothing", "")
	case open:
		block("open", "")
	case live.fromOnline != nil && !live.fromOnline(from, ds):
		block("from_offline", "")
	case to.State != "active" || live.toOnline != nil && !live.toOnline(to):
		block("to_offline", "")
	case to.Paused != 0:
		block("to_paused", "")
	}
	if has("class:recordings") {
		switch {
		case !live.storage:
			block("storage", "")
		case live.returning != "":
			block("returning", "")
		case !OffersDuty(to.Offers, "class:recordings"):
			block("to_offer", "recordings")
		}
	}
	if has("class:backups") && !OffersDuty(to.Offers, "class:backups") {
		block("to_offer", "backups")
	}
	if has("class:catalogue") {
		switch {
		case !live.catalogueOK || live.catalogue.Pending != "":
			block("catalogue_moving", "catalogue")
		case !OffersDuty(to.Offers, "class:catalogue"):
			block("to_offer", "catalogue")
		}
	}
	for i, n := range need {
		if int64(offer.Pools[i].Free) < n {
			class := "recordings"
			if !slices.Contains(offer.Pools[i].Classes, "recordings") || !has("class:recordings") {
				class = "backups"
			}
			block("to_space", class)
		}
	}
	return
}

func (s *server) replaceEstimate(ctx context.Context, from, to store.Machine) (replaceEstimate, error) {
	l, lerr := s.st.CatalogueLocation(ctx)
	c, _ := s.st.Catalogue(ctx)
	live := replaceLive{
		storage:     s.vault != nil && s.vault.storage != nil,
		returning:   s.st.Returning(ctx),
		catalogue:   l,
		catalogueOK: lerr == nil,
		config:      c,
		fromOnline: func(m store.Machine, ds []string) bool {
			if slices.Contains(ds, "class:recordings") {
				_, h := s.objectsHub()
				return h != nil && h.Status().Healthy
			}
			if holdsData(ds) {
				return s.machines.hub(m.ID) != nil
			}
			st := s.machineStatus(m, false)
			return st != "unreachable" && st != "expired"
		},
		toOnline: func(m store.Machine) bool {
			st := s.machineStatus(m, false)
			return st != "unreachable" && st != "expired"
		},
	}
	return planReplace(ctx, s.st, s.target, from, to, s.moveTarget() != "", live)
}

func (s *server) adminReplaceMachine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	from, err := s.st.MachineByID(ctx, r.PathValue("id"))
	if err != nil {
		adminErr(w, err)
		return
	}
	if s.moves == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "machines are off on this server", "reason": "machines"})
		return
	}
	switch {
	case r.Method == http.MethodDelete:
		s.replaceStop(w, r, from)
		return
	case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/cleanup"):
		s.replaceCleanup(w, r, from)
		return
	case r.Method == http.MethodPost:
		s.replaceRetry(w, r, from)
		return
	}
	var in struct {
		To      string `json:"to"`
		Rev     int64  `json:"rev"`
		Preview bool   `json:"preview"`
		Plan    string `json:"plan"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	to, err := s.st.MachineByID(ctx, in.To)
	if err != nil {
		adminErr(w, err)
		return
	}
	if in.Rev != 0 && in.Rev != from.Rev {
		writeErr(w, http.StatusConflict, "machine changed")
		return
	}
	mv := s.moves
	mv.mu.Lock()
	defer mv.mu.Unlock()
	est, err := s.replaceEstimate(ctx, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	actor := s.actor(r)
	if in.Preview {
		if est.Blocked == "" {
			est.Plan = rand.Text()
			if mv.plans == nil {
				mv.plans = map[int64]replaceApproval{}
			}
			mv.plans[actor.Account] = replaceApproval{token: est.Plan, from: from.ID, to: to.ID, fromRev: from.Rev, toRev: to.Rev,
				estimate: est.MoveEstimate, expires: s.now().Add(5 * time.Minute)}
		}
		writeJSON(w, http.StatusOK, est)
		return
	}
	plan, ok := mv.plans[actor.Account]
	if !ok || plan.token != in.Plan || plan.from != from.ID || plan.to != to.ID || plan.fromRev != from.Rev || plan.toRev != to.Rev ||
		!s.now().Before(plan.expires) || est.Blocked != "" || est.MoveEstimate != plan.estimate {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "review the replacement again", "reason": cmpOr(est.Blocked, "stale"), "class": est.Class})
		return
	}
	delete(mv.plans, actor.Account)
	m, err := s.st.StartMove(ctx, actor, from.ID, to.ID, s.target)
	switch {
	case errors.Is(err, store.ErrMoveOpen):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "open"})
		return
	case errors.Is(err, store.ErrMoveHolder):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "nothing"})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	slog.Info("machine replace", "from", from.Name, "to", to.Name, "objects", est.Objects, "backups", est.Backups, "duties", len(est.Duties))
	s.moveChanged(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"move": m})
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// replaceStop ends an open move (Stoppen). The old machine keeps
// everything; what the new machine already has stays there for a later
// move and is never served, until Kopieën opruimen.
func (s *server) replaceStop(w http.ResponseWriter, r *http.Request, from store.Machine) {
	m, err := s.st.OpenMove(r.Context())
	if err != nil || m.From != from.ID || m.State == "cleaning" {
		writeErr(w, http.StatusNotFound, "no replacement")
		return
	}
	if err := s.stopMove(r.Context(), s.actor(r), m); err != nil {
		adminErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// stopMove stops m while no holder switch runs.
func (s *server) stopMove(ctx context.Context, a store.Actor, m store.Move) error {
	if s.vault != nil {
		s.vault.moveMu.Lock()
		defer s.vault.moveMu.Unlock()
	}
	if err := s.st.SetMoveState(ctx, a, m.ID, "stopped", ""); err != nil {
		return err
	}
	s.moveChanged(ctx)
	return nil
}

// replaceRetry puts the objects that did not check out back on the list.
func (s *server) replaceRetry(w http.ResponseWriter, r *http.Request, from store.Machine) {
	m, err := s.st.OpenMove(r.Context())
	if err != nil || m.From != from.ID || m.State != "failed" {
		writeErr(w, http.StatusNotFound, "nothing to retry")
		return
	}
	if err := s.st.SetMoveState(r.Context(), s.actor(r), m.ID, "copying", ""); err != nil {
		adminErr(w, err)
		return
	}
	s.moveChanged(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

// replaceCleanup (Kopieën opruimen) deletes from machine to what stopped
// moves left there.
func (s *server) replaceCleanup(w http.ResponseWriter, r *http.Request, to store.Machine) {
	ctx := r.Context()
	m, err := s.st.LatestMove(ctx)
	if err != nil || m.To != to.ID || m.State != "stopped" {
		writeErr(w, http.StatusNotFound, "nothing to clean up")
		return
	}
	if left, err := s.st.LeftOn(ctx, to.ID); err != nil || left.Objects == 0 && !left.Catalogue {
		writeErr(w, http.StatusNotFound, "nothing to clean up")
		return
	}
	switch err := s.st.StartCleanup(ctx, s.actor(r), m.ID); {
	case errors.Is(err, store.ErrMoveOpen):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "open"})
		return
	case err != nil:
		adminErr(w, err)
		return
	}
	s.moveChanged(ctx)
	w.WriteHeader(http.StatusNoContent)
}

// movePhase is the step a copying move is at: the first data class the
// old machine still holds, then its processing kinds.
func (s *server) movePhase(m store.Move) string {
	return phaseOf(s.duties()[m.From])
}

func phaseOf(ds []string) string {
	for _, c := range dataClasses {
		if slices.Contains(ds, c) {
			return strings.TrimPrefix(c, "class:")
		}
	}
	return "duties"
}

// replaceStatus is the open move, the latest one while its old machine is
// still linked, or a stopped one that left copies, for Beheer → Machines.
func (s *server) replaceStatus(ctx context.Context) *replaceView {
	if s.moves == nil {
		return nil
	}
	m, err := s.st.LatestMove(ctx)
	if err != nil {
		return nil
	}
	names := s.machineNames(ctx)
	out := &replaceView{Move: m, FromName: names[m.From], ToName: names[m.To]}
	if m.State == "stopped" || m.State == "cleaning" {
		to, err := s.st.MachineByID(ctx, m.To)
		if err != nil || to.State != "active" {
			return nil
		}
		left, err := s.st.LeftOn(ctx, m.To)
		if err == nil && (left.Objects > 0 || left.Catalogue) {
			out.Left = &left
		}
		if m.State == "stopped" && out.Left == nil && (m.Reason == "" || m.Reason == "cleaned") {
			return nil
		}
	} else if from, err := s.st.MachineByID(ctx, m.From); err != nil || from.State != "active" && m.State == "done" {
		return nil
	}
	out.MoveProgress, _ = s.st.MoveCounts(ctx, m.ID)
	if m.State == "copying" {
		out.Phase = s.movePhase(m)
		if n := s.moves.note.Load(); n != nil && out.Phase == "catalogue" {
			out.Note = *n
		}
		if out.Phase != "duties" {
			if s.machines.hub(m.From) == nil {
				out.Waiting = "from"
			} else if s.machines.hub(m.To) == nil {
				out.Waiting = "to"
			}
		}
	}
	if m.State == "cleaning" && s.machines.hub(m.To) == nil {
		out.Waiting = "to"
	}
	return out
}

// startReplace runs the copier while the machine link runs.
func (s *server) startReplace() {
	s.moves = &replaceService{wake: make(chan struct{}, 1)}
	ctx := s.jobs.ctx
	s.loadMove(s.st.OpenMove(ctx))
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		var swept time.Time
		for ctx.Err() == nil {
			// Short when idle: a move the CLI started is picked up soon.
			wait := 5 * time.Second
			m, err := s.st.OpenMove(ctx)
			s.loadMove(m, err)
			switch {
			case err == nil && m.State == "copying":
				wait = s.replaceStep(ctx, m)
			case err == nil && m.State == "cleaning":
				wait = s.cleanupStep(ctx, m)
			case errors.Is(err, store.ErrNotFound) && time.Since(swept) > time.Minute:
				swept = time.Now()
				s.replaceSweep(ctx)
			}
			if wait == 0 {
				continue
			}
			select {
			case <-ctx.Done():
				return
			case <-s.moves.wake:
			case <-time.After(wait):
			}
		}
	}()
}

// moveCodec reads and writes objects on the new machine as this server
// does on the holder, with the same keys and without the playback cache.
func (s *server) moveCodec(h *vaultlink.Hub) (*vaultcodec.Storage, error) {
	v := s.vault
	v.mu.Lock()
	cfg := v.cfg
	v.mu.Unlock()
	return vaultcodec.New(h, vaultcodec.Config{Target: s.target, KeyDir: filepath.Join(v.dir, "keys"), ActiveKey: cfg.ActiveKey})
}

const moveBatch = 16

// replaceStep does a batch of the step a move is at, and switches when
// its part is there. It returns how long to wait before the next step.
func (s *server) replaceStep(ctx context.Context, m store.Move) time.Duration {
	if to, err := s.st.MachineByID(ctx, m.To); err != nil || to.State != "active" {
		s.endMove(ctx, m, "stopped", "to_gone")
		return 0
	}
	if from, err := s.st.MachineByID(ctx, m.From); err != nil || from.State != "active" {
		s.endMove(ctx, m, "stopped", "from_gone")
		return 0
	}
	if s.machines == nil {
		return 30 * time.Second
	}
	switch s.movePhase(m) {
	case "recordings":
		return s.moveRecordings(ctx, m)
	case "backups":
		return s.moveBackups(ctx, m)
	case "catalogue":
		return s.moveCatalogue(ctx, m)
	}
	return s.finishMove(ctx, m)
}

func (s *server) moveRecordings(ctx context.Context, m store.Move) time.Duration {
	if s.vault == nil || s.vault.storage == nil {
		return time.Minute
	}
	from, to := s.machines.hub(m.From), s.machines.hub(m.To)
	if from == nil || to == nil || s.paused(m.To) {
		return 5 * time.Second
	}
	dst, err := s.moveCodec(to)
	if err != nil {
		slog.Error("machine replace: storage keys", "err", err)
		return time.Minute
	}
	todo, err := s.st.MoveTodo(ctx, m.ID, moveBatch, false)
	if err != nil {
		return 10 * time.Second
	}
	if len(todo) > 0 {
		for _, o := range todo {
			if ctx.Err() != nil {
				return 0
			}
			if !s.moveObject(ctx, m, from, to, dst, o) {
				return 5 * time.Second
			}
		}
		s.adminChanged()
		return 0
	}
	// Objects stored since the list was made follow first.
	if n, err := s.st.CatchUpMove(ctx, m.ID, s.target); err != nil || n > 0 {
		return 0
	}
	p, err := s.st.MoveCounts(ctx, m.ID)
	if err != nil {
		return 10 * time.Second
	}
	if p.Failed > 0 {
		s.endMove(ctx, m, "failed", "checksum")
		return 0
	}
	wait, failed := s.switchLocked(ctx, m, from, to, dst)
	if failed {
		s.endMove(ctx, m, "failed", "checksum")
	}
	return wait
}

// switchLocked holds new copies back, copies what arrived meanwhile and
// moves class:recordings in one step.
func (s *server) switchLocked(ctx context.Context, m store.Move, from, to *vaultlink.Hub, dst *vaultcodec.Storage) (time.Duration, bool) {
	v := s.vault
	v.moveMu.Lock()
	defer v.moveMu.Unlock()
	for {
		if _, err := s.st.CatchUpMove(ctx, m.ID, s.target); err != nil {
			return 10 * time.Second, false
		}
		todo, err := s.st.MoveTodo(ctx, m.ID, moveBatch, false)
		if err != nil {
			return 10 * time.Second, false
		}
		if len(todo) == 0 {
			break
		}
		for _, o := range todo {
			if !s.moveObject(ctx, m, from, to, dst, o) {
				return 5 * time.Second, false
			}
		}
	}
	if p, err := s.st.MoveCounts(ctx, m.ID); err != nil {
		return 10 * time.Second, false
	} else if p.Failed > 0 {
		return 0, true
	}
	if err := s.st.SwitchRecordings(ctx, system, m.ID); err != nil {
		slog.Error("machine replace: switching the holder", "err", err)
		return 10 * time.Second, false
	}
	s.placementChanged()
	s.reconcile(m.To, to)
	slog.Info("machine replace: recordings switched", "from", m.From, "to", m.To)
	if s.transfers != nil {
		s.transfers.signal()
	}
	s.adminChanged()
	return 0, false
}

func (s *server) endMove(ctx context.Context, m store.Move, state, reason string) {
	if err := s.st.SetMoveState(ctx, system, m.ID, state, reason); err != nil {
		return
	}
	slog.Warn("machine replace "+state, "from", m.From, "to", m.To, "reason", reason)
	s.loadMove(s.st.OpenMove(ctx))
	s.adminChanged()
}

// transient: the machine or this server is not reachable now; the object
// is tried again later without counting against it.
func transient(err error) bool {
	return errors.Is(err, recstore.ErrUnavailable) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled)
}

// moveObject copies and checks one object; false means a machine is not
// reachable now and the step should wait.
func (s *server) moveObject(ctx context.Context, m store.Move, from, to *vaultlink.Hub, dst *vaultcodec.Storage, o store.MoveObject) bool {
	set := func(state, reason string, try bool) bool {
		if err := s.st.SetMoveObject(ctx, m.ID, o.Key, state, reason, try); err != nil {
			return false
		}
		return true
	}
	verified := func() (bool, error) {
		sum, err := checksum(ctx, dst, o.Key, o.Size)
		if err != nil {
			return false, err
		}
		return sum == o.Digest, nil
	}
	// Already there (an earlier, interrupted or stopped move): check it.
	if _, _, err := to.StatSum(ctx, o.Key); err == nil {
		ok, err := verified()
		if transient(err) {
			return false
		}
		if ok {
			return set("done", "", false)
		}
		// Published bytes never change: a wrong object stays until an
		// admin looks, and the switch waits.
		return set("failed", "conflict", true)
	} else if transient(err) {
		return false
	}
	size, sum, err := from.StatSum(ctx, o.Key)
	switch {
	case transient(err):
		return false
	case errors.Is(err, os.ErrNotExist):
		return s.moveFromHere(ctx, m, dst, o, set, verified, "missing")
	case err != nil:
		return s.moveFromHere(ctx, m, dst, o, set, verified, "checksum")
	}
	src, err := from.Get(ctx, o.Key)
	if err != nil {
		if transient(err) {
			return false
		}
		return s.moveFromHere(ctx, m, dst, o, set, verified, "checksum")
	}
	// The new machine commits only bytes that match the old machine's sum.
	err = to.Put(ctx, o.Key, src, size, sum)
	src.Close()
	if transient(err) {
		return false
	}
	if err != nil {
		return s.moveFromHere(ctx, m, dst, o, set, verified, "checksum")
	}
	ok, err := verified()
	if transient(err) {
		return false
	}
	if !ok {
		return set("failed", "conflict", true)
	}
	return set("done", "", false)
}

// moveFromHere writes an object to the new machine from this server's own
// copy of the original, when it has one: the same key gives the same
// stored bytes. Without one the object is marked missing (it was not on
// the old machine either) or failed (it did not match there).
func (s *server) moveFromHere(ctx context.Context, m store.Move, dst *vaultcodec.Storage, o store.MoveObject,
	set func(string, string, bool) bool, verified func() (bool, error), why string) bool {
	f, err := s.localOriginal(ctx, o)
	if err != nil {
		if why == "missing" {
			r := s.moveLost(ctx, o)
			if r == "gone" {
				return set("gone", "", false)
			}
			return set("missing", r, false)
		}
		return set("failed", why, true)
	}
	defer f.Close()
	if err := dst.Put(ctx, o.Key, f, o.Size, o.Digest); err != nil {
		if transient(err) {
			return false
		}
		return set("failed", why, true)
	}
	ok, err := verified()
	if transient(err) {
		return false
	}
	if !ok {
		return set("failed", why, true)
	}
	return set("done", "", false)
}

// moveBackups copies the sealed backups as they are and then moves
// class:backups. No backup runs while it switches.
func (s *server) moveBackups(ctx context.Context, m store.Move) time.Duration {
	from, to := s.machines.hub(m.From), s.machines.hub(m.To)
	if from == nil || to == nil || !from.HasBackups() || !to.HasBackups() || s.paused(m.To) {
		return 5 * time.Second
	}
	src, dst := from.Backups(), to.Backups()
	copyAll := func() (bool, time.Duration) {
		for {
			if _, err := s.st.CatchUpBackups(ctx, m.ID, m.From); err != nil {
				return false, 10 * time.Second
			}
			todo, err := s.st.MoveTodo(ctx, m.ID, moveBatch, true)
			if err != nil {
				return false, 10 * time.Second
			}
			if len(todo) == 0 {
				return true, 0
			}
			for _, o := range todo {
				if ctx.Err() != nil {
					return false, 0
				}
				if !s.moveBackup(ctx, m, src, dst, o) {
					return false, 5 * time.Second
				}
			}
			s.adminChanged()
		}
	}
	if ok, wait := copyAll(); !ok {
		return wait
	}
	b := s.backups
	if b == nil || !s.beginBackup(ctx, b) {
		return 2 * time.Second
	}
	defer b.end()
	if ok, wait := copyAll(); !ok {
		return wait
	}
	if p, err := s.st.MoveCounts(ctx, m.ID); err != nil {
		return 10 * time.Second
	} else if p.Failed > 0 {
		s.endMove(ctx, m, "failed", "checksum")
		return 0
	}
	if err := s.st.SwitchBackups(ctx, system, m.ID); err != nil {
		slog.Error("machine replace: switching backups", "err", err)
		return 10 * time.Second
	}
	// A backup pruned while the copy ran has no place on the new machine.
	if live, err := s.st.BackupLive(ctx, m.To); err == nil {
		if keys, err := s.st.MoveCopiedBackups(ctx, m.ID); err == nil {
			for _, k := range keys {
				if live[k] {
					continue
				}
				if err := dst.Delete(ctx, k); err == nil || errors.Is(err, os.ErrNotExist) {
					s.st.MoveGone(ctx, m.To, k)
				}
			}
		}
	}
	slog.Info("machine replace: backups switched", "from", m.From, "to", m.To)
	s.placementChanged()
	s.adminChanged()
	return 0
}

// moveBackup copies one sealed object as it is and reads it back on the
// new machine against the checksum this server recorded when it shipped
// it. A backup missing or damaged on the old machine is left behind: it
// could not restore anything.
func (s *server) moveBackup(ctx context.Context, m store.Move, src, dst vaultlink.Objects, o store.MoveObject) bool {
	if o.Kind == "bfile" {
		return s.moveBackupFile(ctx, m, src, dst, o)
	}
	set := func(state, reason string, try bool) bool {
		return s.st.SetMoveObject(ctx, m.ID, o.Key, state, reason, try) == nil
	}
	verified := func() (bool, error) {
		r, err := dst.Get(ctx, o.Key)
		if err != nil {
			return false, err
		}
		defer r.Close()
		h := sha256.New()
		n, err := io.Copy(h, r)
		if err != nil {
			return false, err
		}
		return n == o.Size && hex.EncodeToString(h.Sum(nil)) == o.Digest, nil
	}
	if _, _, err := dst.StatSum(ctx, o.Key); err == nil {
		ok, err := verified()
		if transient(err) {
			return false
		}
		if ok {
			return set("done", "", false)
		}
		return set("failed", "conflict", true)
	} else if transient(err) {
		return false
	}
	size, sum, err := src.StatSum(ctx, o.Key)
	switch {
	case transient(err):
		return false
	case err != nil || size != o.Size || sum != o.Digest:
		slog.Warn("machine replace: a backup is missing or damaged on the old machine and stays behind", "key", o.Key)
		return set("missing", "lost", false)
	}
	r, err := src.Get(ctx, o.Key)
	if err != nil {
		if transient(err) {
			return false
		}
		return set("missing", "lost", false)
	}
	err = dst.Put(ctx, o.Key, r, size, sum)
	r.Close()
	switch {
	case transient(err):
		return false
	case errors.Is(err, vaultlink.ErrIntegrity):
		// The new machine computed another checksum than the old machine
		// recorded: the bytes changed on the old machine.
		slog.Warn("machine replace: a backup is damaged on the old machine and stays behind", "key", o.Key)
		return set("missing", "lost", false)
	case err != nil:
		return set("failed", "checksum", true)
	}
	ok, err := verified()
	if transient(err) {
		return false
	}
	if !ok {
		return set("failed", "conflict", true)
	}
	return set("done", "", false)
}

// moveBackupFile copies the sealed copy of a recording or media file as it
// is. backup_objects records the size and SHA-256 of the file it seals, not
// of the sealed bytes, so the copy is read back and unsealed here with
// backup.key (which never leaves this host) and compared with those. The
// raw copy is checked against the old machine's own sum on the way. One
// that is missing on the old machine, or whose bytes there no longer
// unseal to the recorded file, stays behind: the next backup on the new
// machine seals that file again.
func (s *server) moveBackupFile(ctx context.Context, m store.Move, src, dst vaultlink.Objects, o store.MoveObject) bool {
	set := func(state, reason string, try bool) bool {
		return s.st.SetMoveObject(ctx, m.ID, o.Key, state, reason, try) == nil
	}
	k, err := s.backupKey(false)
	if err != nil {
		// Without backup.key nothing can be checked: wait for the admin.
		return set("failed", "key", true)
	}
	// verified: nil when the copy on dst unseals to the recorded file;
	// dbbackup.ErrCorrupt when it does not.
	verified := func() error {
		r, err := dst.Get(ctx, o.Key)
		if err != nil {
			return err
		}
		defer r.Close()
		n, sum, err := dbbackup.OpenObject(r, k, io.Discard)
		if err == nil && (n != o.Size || sum != o.Digest) {
			err = dbbackup.ErrCorrupt
		}
		return err
	}
	bad := func(err error) bool { return errors.Is(err, dbbackup.ErrCorrupt) || errors.Is(err, dbbackup.ErrKey) }
	if _, _, err := dst.StatSum(ctx, o.Key); err == nil {
		err := verified()
		switch {
		case transient(err):
			return false
		case err == nil:
			return set("done", "", false)
		}
		return set("failed", "conflict", true)
	} else if transient(err) {
		return false
	}
	size, sum, err := src.StatSum(ctx, o.Key)
	if transient(err) {
		return false
	} else if err != nil {
		slog.Warn("machine replace: a sealed file copy is missing on the old machine and stays behind", "key", o.Key)
		return set("missing", "lost", false)
	}
	r, err := src.Get(ctx, o.Key)
	if err != nil {
		if transient(err) {
			return false
		}
		return set("missing", "lost", false)
	}
	err = dst.Put(ctx, o.Key, r, size, sum)
	r.Close()
	switch {
	case transient(err):
		return false
	case errors.Is(err, vaultlink.ErrIntegrity):
		slog.Warn("machine replace: a sealed file copy is damaged on the old machine and stays behind", "key", o.Key)
		return set("missing", "lost", false)
	case err != nil:
		return set("failed", "checksum", true)
	}
	err = verified()
	switch {
	case transient(err):
		return false
	case bad(err):
		// The bytes are the old machine's, but they do not unseal to the
		// file: damaged there. Take the useless copy away again.
		slog.Warn("machine replace: a sealed file copy is damaged on the old machine and stays behind", "key", o.Key)
		if err := dst.Delete(ctx, o.Key); err != nil && !errors.Is(err, os.ErrNotExist) {
			return false
		}
		return set("missing", "lost", false)
	case err != nil:
		return set("failed", "checksum", true)
	}
	return set("done", "", false)
}

// moveCatalogue builds the catalogue on the new machine while the old one
// answers, and moves class:catalogue once the canary queries hit there.
func (s *server) moveCatalogue(ctx context.Context, m store.Move) time.Duration {
	l, err := s.st.CatalogueLocation(ctx)
	if err != nil {
		return time.Minute
	}
	if l.Pending != "" {
		note := "pending"
		s.moves.note.Store(&note)
		return 30 * time.Second
	}
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		return time.Minute
	}
	enabled := slices.ContainsFunc([]string{"musicbrainz", "chordonomicon", "choco"}, c.Enabled)
	from := s.machines.hub(m.From)
	if l.Where == "worker" && enabled {
		to := s.machines.hub(m.To)
		if to == nil || !to.HasCatalogue() || s.paused(m.To) {
			return 5 * time.Second
		}
		if !m.Catalogue {
			s.st.SetMoveCatalogue(ctx, m.ID)
		}
		sctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		ws, err := remoteCall[catalogue.Status](sctx, to, "status", struct{}{})
		if err == nil && !(ws.Configured && ws.Config == c) {
			if _, err = remoteCall[map[string]int64](sctx, to, "configure", catalogue.Configure{Config: c, Manifest: catalogue.Manifest()}); err == nil {
				_, err = remoteCall[struct{}](sctx, to, "refresh", map[string]bool{"force": false})
			}
			if err == nil {
				ws, err = remoteCall[catalogue.Status](sctx, to, "status", struct{}{})
			}
		}
		cancel()
		if err != nil {
			return 10 * time.Second
		}
		if !ready(c, ws.Datasets) {
			id, what := waitingFor(c, ws.Datasets)
			note := strings.TrimSpace(id + " " + what)
			s.moves.note.Store(&note)
			return 30 * time.Second
		}
		if hits := probeOn(ctx, to, c, l.Probes); hits < len(l.Probes) {
			note := "probes"
			s.moves.note.Store(&note)
			return 30 * time.Second
		}
		next := l
		next.Since = s.now().Unix()
		if err := s.st.SwitchCatalogue(ctx, system, m.ID, &l, &next); err != nil {
			slog.Error("machine replace: switching the catalogue", "err", err)
			return 10 * time.Second
		}
	} else if err := s.st.SwitchCatalogue(ctx, system, m.ID, nil, nil); err != nil {
		slog.Error("machine replace: switching the catalogue", "err", err)
		return 10 * time.Second
	}
	s.moves.note.Store(nil)
	// The old machine stops answering and removes its datasets.
	if from != nil && from.HasCatalogue() {
		dropCatalogue(ctx, from)
	}
	slog.Info("machine replace: catalogue switched", "from", m.From, "to", m.To)
	s.placementChanged()
	s.wakeCatalogueSync()
	s.adminChanged()
	return 0
}

// probeOn asks machine r the canary queries and counts the hits.
func probeOn(ctx context.Context, r remoteCatalogue, c catalogue.Config, probes []catalogue.Probe) (hits int) {
	for _, p := range probes {
		q := catalogue.Query{Rev: c.Rev, Artist: p.Artist, Title: p.Title, Spotify: p.Spotify}
		pctx, cancel := context.WithTimeout(ctx, remoteTimeout)
		var recs []catalogue.Recording
		var chs []catalogue.Chart
		var err error
		if p.Op == "records" {
			recs, err = remoteCall[[]catalogue.Recording](pctx, r, "records", q)
		} else {
			chs, err = remoteCall[[]catalogue.Chart](pctx, r, "charts", q)
		}
		cancel()
		if err == nil && p.Hit(catalogue.CleanRecords(c, recs), catalogue.CleanCharts(c, chs)) {
			hits++
		}
	}
	return
}

// dropCatalogue asks machine r to stop serving and remove each dataset.
func dropCatalogue(ctx context.Context, r remoteCatalogue) {
	for _, id := range []string{"musicbrainz", "chordonomicon", "choco"} {
		dctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		_, err := remoteCall[struct{}](dctx, r, "drop", map[string]string{"id": id})
		cancel()
		if err != nil {
			slog.Warn("catalogue drop on a machine failed", "dataset", id)
		}
	}
}

// finishMove gives the new machine the processing kinds it offers, sends
// the others back to this server and closes the move.
func (s *server) finishMove(ctx context.Context, m store.Move) time.Duration {
	to, err := s.st.MachineByID(ctx, m.To)
	if err != nil {
		return 10 * time.Second
	}
	var take []string
	for _, d := range s.duties()[m.From] {
		if strings.HasPrefix(d, "job:") && OffersDuty(to.Offers, d) {
			take = append(take, d)
		}
	}
	if err := s.st.FinishMove(ctx, system, m.ID, take); err != nil {
		slog.Error("machine replace: moving the processing kinds", "err", err)
		return 10 * time.Second
	}
	s.loadMove(s.st.OpenMove(ctx))
	s.machines.dropHub(m.From)
	s.stems.forget(s, m.From, false)
	s.placementChanged()
	slog.Info("machine replace done", "from", m.From, "to", m.To, "kinds", len(take))
	s.adminChanged()
	return 0
}

// cleanupStep deletes what stopped moves left on the new machine
// (Kopieën opruimen), then stops the move again.
func (s *server) cleanupStep(ctx context.Context, m store.Move) time.Duration {
	if s.machines == nil {
		return 30 * time.Second
	}
	if t, err := s.st.MachineByID(ctx, m.To); err != nil || t.State != "active" {
		s.endMove(ctx, m, "stopped", "cleaned")
		return 0
	}
	to := s.machines.hub(m.To)
	if to == nil {
		return 5 * time.Second
	}
	objs, err := s.st.LeftObjects(ctx, m.To, 64)
	if err != nil {
		return 10 * time.Second
	}
	if len(objs) > 0 && !to.Status().Ready {
		// Deletions wait for the machine's inventory of this boot. It
		// does not hold recordings, so nothing is checked against it.
		s.moves.mu.Lock()
		if s.moves.inventoried == nil {
			s.moves.inventoried = map[*vaultlink.Hub]bool{}
		}
		if !s.moves.inventoried[to] {
			s.moves.inventoried[to] = true
			s.jobs.wg.Add(1)
			go func() {
				defer s.jobs.wg.Done()
				to.Reconcile(s.jobs.ctx, func(context.Context, []string) (int, int, error) { return 0, 0, nil })
			}()
		}
		s.moves.mu.Unlock()
		return time.Second
	}
	for _, o := range objs {
		var err error
		if o.Kind == "backup" || o.Kind == "bfile" {
			if !to.HasBackups() {
				return 5 * time.Second
			}
			err = to.Backups().Delete(ctx, o.Key)
		} else {
			err = to.Delete(ctx, o.Key)
		}
		if transient(err) {
			return 5 * time.Second
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("machine replace: a left copy was not deleted", "key", o.Key, "err", err)
		}
		s.st.MoveGone(ctx, m.To, o.Key)
	}
	if len(objs) > 0 {
		s.adminChanged()
		return 0
	}
	if left, err := s.st.LeftOn(ctx, m.To); err == nil && left.Catalogue {
		if !to.HasCatalogue() {
			return 5 * time.Second
		}
		dropCatalogue(ctx, to)
		s.st.CatalogueLeftDone(ctx, m.To)
	}
	s.endMove(ctx, m, "stopped", "cleaned")
	return 0
}

// replaceSweep deletes from the new holder what was deleted after it was
// copied there: those keys no longer belong to anything. It waits for the
// holder's first inventory, as every deletion does.
func (s *server) replaceSweep(ctx context.Context) {
	m, err := s.st.LatestMove(ctx)
	if err != nil || m.State != "done" || s.classHolder("recordings") != m.To || s.remote == nil {
		return
	}
	if rep := s.vaultReport(); rep == nil || !rep.Ready {
		return
	}
	keys, err := s.st.MoveCopied(ctx, m.To)
	if err != nil || len(keys) == 0 {
		return
	}
	live, err := s.st.MoveLive(ctx, s.target)
	if err != nil {
		return
	}
	for _, k := range keys {
		if live[k] || ctx.Err() != nil {
			continue
		}
		if err := s.remote.Delete(ctx, k); err == nil || errors.Is(err, os.ErrNotExist) {
			s.st.MoveGone(ctx, m.To, k)
		}
	}
}

// moveLost: "gone" when the object was deleted meanwhile, "lost" when the
// database says the old machine had it,
// "pending" when its copy was not made yet (the next copy goes to the new
// machine).
func (s *server) moveLost(ctx context.Context, o store.MoveObject) string {
	if live, err := s.st.MoveLive(ctx, s.target); err == nil && !live[o.Key] {
		return "gone"
	}
	var there bool
	switch o.Kind {
	case "audio":
		s.st.DB.QueryRowContext(ctx, `SELECT s3_ok FROM recording_copies WHERE object_key=?`, o.Key).Scan(&there)
	case "media":
		s.st.DB.QueryRowContext(ctx, `SELECT s3_ok FROM media_copies WHERE object_key=?`, o.Key).Scan(&there)
	case "card":
		s.st.DB.QueryRowContext(ctx, `SELECT remote_ok FROM card_recordings WHERE object_key=?`, o.Key).Scan(&there)
	case "parts":
		s.st.DB.QueryRowContext(ctx, `SELECT policy<>'local' FROM recording_parts WHERE object_key=?`, o.Key).Scan(&there)
	}
	if there {
		return "lost"
	}
	return "pending"
}

// localOriginal opens this server's own copy of an object's original, only
// when the database says it is here under that object's key.
func (s *server) localOriginal(ctx context.Context, o store.MoveObject) (io.ReadSeekCloser, error) {
	switch o.Kind {
	case "audio":
		p, err := s.st.Placement(ctx, o.Ref)
		if err != nil || !p.Local || p.Key != o.Key || s.recDir == "" {
			return nil, os.ErrNotExist
		}
		var ext string
		if err := s.st.DB.QueryRowContext(ctx, `SELECT ext FROM recordings WHERE id=?`, o.Ref).Scan(&ext); err != nil {
			return nil, os.ErrNotExist
		}
		return s.localStore().Get(ctx, localKey(o.Ref, ext, p.LocalToken))
	case "media":
		p, err := s.st.MediaPlacement(ctx, o.Ref)
		l := s.mediaLocal()
		if err != nil || !p.Local || p.Key != o.Key || l == nil {
			return nil, os.ErrNotExist
		}
		return l.Get(ctx, mOrig(o.Ref, p.Ext))
	case "card":
		c, err := s.st.CardRecording(ctx, o.Ref)
		if err != nil || !c.Local || c.Key != o.Key {
			return nil, os.ErrNotExist
		}
		return os.Open(s.cardPath(c.ID, c.Ext))
	case "parts":
		if s.recDir == "" {
			return nil, os.ErrNotExist
		}
		return s.localStore().Get(ctx, o.Key)
	}
	return nil, os.ErrNotExist
}

// ReplaceEstimate is the preview of Vervangen door, for the CLI.
type ReplaceEstimate = replaceEstimate

// ReplaceView is a move as Beheer shows it, for the CLI.
type ReplaceView = replaceView

// ReplacePreview is `akkoord admin machine replace FROM TO` before -yes:
// the same preview as Beheer, with reachability from the machines' last
// contact (only the running server holds the link).
func ReplacePreview(ctx context.Context, st *store.Store, from, to store.Machine) (ReplaceEstimate, error) {
	fresh := func(m store.Machine) bool {
		now := time.Now().Unix()
		return m.State == "active" && m.CertNotAfter > now && now-m.Seen <= int64(machine.Stale/time.Second)
	}
	l, lerr := st.CatalogueLocation(ctx)
	c, _ := st.Catalogue(ctx)
	target := st.BoundTarget(ctx)
	_, open := st.OpenMove(ctx)
	live := replaceLive{storage: target != "", returning: st.Returning(ctx), catalogue: l, catalogueOK: lerr == nil, config: c,
		fromOnline: func(m store.Machine, _ []string) bool { return fresh(m) }, toOnline: fresh}
	return planReplace(ctx, st, target, from, to, open == nil, live)
}

// StartReplace starts a move after ReplacePreview found nothing blocking;
// the running server picks it up within seconds.
func StartReplace(ctx context.Context, st *store.Store, a store.Actor, from, to store.Machine) (store.Move, error) {
	return st.StartMove(ctx, a, from.ID, to.ID, st.BoundTarget(ctx))
}

// ReplaceStatus is the latest move with its progress and step, for the
// CLI (nil without one).
func ReplaceStatus(ctx context.Context, st *store.Store) (*ReplaceView, error) {
	m, err := st.LatestMove(ctx)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out := &replaceView{Move: m}
	if f, err := st.MachineByID(ctx, m.From); err == nil {
		out.FromName = f.Name
	}
	if t, err := st.MachineByID(ctx, m.To); err == nil {
		out.ToName = t.Name
	}
	if out.MoveProgress, err = st.MoveCounts(ctx, m.ID); err != nil {
		return nil, err
	}
	if m.State == "copying" {
		d, err := st.Duties(ctx)
		if err != nil {
			return nil, err
		}
		out.Phase = phaseOf(d[m.From])
	}
	if left, err := st.LeftOn(ctx, m.To); err == nil && (left.Objects > 0 || left.Catalogue) {
		out.Left = &left
	}
	return out, nil
}

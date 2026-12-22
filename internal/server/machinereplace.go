package server

// Vervangen door (DESIGN §9, Machines; M05 §3.6, 3.7): the machine that
// holds recordings hands everything it keeps to another machine, without
// this server needing room for it. Each object streams from the old
// machine to the new one through this server in blocks, the new machine
// commits it only when its bytes match the old machine's checksum, and this
// server then reads it back through its codec and compares the original's
// checksum from the database. An object that does not match on the old
// machine is taken from this server's own copy when there is one;
// otherwise the move waits for the admin (Opnieuw proberen or Stoppen) and
// nothing changes for the band. When every object is on the new machine,
// new copies wait for a moment, the objects stored meanwhile follow, and
// class:recordings moves to the new machine in one step. The old machine
// keeps its other duties and can then be retired (Uitfaseren) with nothing
// to bring back. Deletions go on during the copy; an object deleted after
// it reached the new machine is deleted there once it holds recordings.
//
//	PUT    /api/admin/machines/{id}/replace {to, rev, preview: true} → replaceEstimate with plan
//	PUT    /api/admin/machines/{id}/replace {to, rev, plan}          → {move}
//	POST   /api/admin/machines/{id}/replace/retry                   → 204 (failed objects again)
//	DELETE /api/admin/machines/{id}/replace                         → 204 (Stoppen)
//
// The move list survives a restart: an interrupted copy resumes where the
// new machine's partial object ends, and objects the new machine already
// has are checked, not sent again.

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultcodec"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type replaceEstimate struct {
	store.MoveEstimate
	FromName string   `json:"from_name"`
	ToName   string   `json:"to_name"`
	Free     int64    `json:"free"`  // on the new machine, for recordings
	Stays    []string `json:"stays"` // the old machine's other duties
	Blocked  string   `json:"blocked,omitempty"`
	Plan     string   `json:"plan,omitempty"`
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
	Waiting  string `json:"waiting,omitempty"` // from | to: that machine is not reachable now
}

// moveTarget is the machine an open move copies to ("" without one).
func (s *server) moveTarget() string {
	if s.vault == nil {
		return ""
	}
	if p := s.vault.moveTo.Load(); p != nil {
		return *p
	}
	return ""
}

// moveChanged reloads the open move after a change and wakes the copier.
func (s *server) moveChanged(ctx context.Context) {
	v := s.vault
	if v == nil {
		return
	}
	if m, err := s.st.OpenMove(ctx); err == nil {
		to := m.To
		v.moveTo.Store(&to)
	} else if errors.Is(err, store.ErrNotFound) {
		v.moveTo.Store(nil)
	}
	select {
	case v.moveWake <- struct{}{}:
	default:
	}
	s.adminChanged()
}

func (s *server) replaceEstimate(ctx context.Context, from, to store.Machine) (out replaceEstimate, err error) {
	out.FromName, out.ToName = from.Name, to.Name
	out.MoveEstimate, err = s.st.EstimateMove(ctx, s.target)
	if err != nil {
		return
	}
	out.Stays = []string{}
	for _, d := range s.duties()[from.ID] {
		if d != "class:recordings" {
			out.Stays = append(out.Stays, d)
		}
	}
	var offer machine.Offers
	if json.Unmarshal(to.Offers, &offer) != nil {
		offer = machine.Offers{}
	}
	for _, p := range offer.Pools {
		if p.OK && slices.Contains(p.Classes, "recordings") {
			out.Free = int64(p.Free)
			break
		}
	}
	_, fromHub := s.objectsHub()
	toStatus := s.machineStatus(to, false)
	switch {
	case s.vault == nil || s.vault.storage == nil:
		out.Blocked = "storage"
	case s.classHolder("recordings") != from.ID:
		out.Blocked = "holder"
	case from.ID == to.ID || to.Transport == "builtin":
		out.Blocked = "same"
	case s.moveTarget() != "":
		out.Blocked = "open"
	case s.st.Returning(ctx) != "":
		out.Blocked = "returning"
	case fromHub == nil || !fromHub.Status().Healthy:
		out.Blocked = "from_offline"
	case to.State != "active" || toStatus == "unreachable" || toStatus == "expired":
		out.Blocked = "to_offline"
	case to.Paused != 0:
		out.Blocked = "to_paused"
	case !OffersDuty(to.Offers, "class:recordings"):
		out.Blocked = "to_offer"
	case out.Free < out.Stored:
		out.Blocked = "to_space"
	}
	return
}

func (s *server) adminReplaceMachine(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	from, err := s.st.MachineByID(ctx, r.PathValue("id"))
	if err != nil {
		adminErr(w, err)
		return
	}
	v := s.vault
	if v == nil || v.storage == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "recordings on a machine are not set up on this server", "reason": "storage"})
		return
	}
	switch r.Method {
	case http.MethodDelete:
		s.replaceStop(w, r, from)
		return
	case http.MethodPost:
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
	v.planMu.Lock()
	defer v.planMu.Unlock()
	est, err := s.replaceEstimate(ctx, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	actor := s.actor(r)
	if in.Preview {
		if est.Blocked == "" {
			est.Plan = rand.Text()
			if v.replacePlans == nil {
				v.replacePlans = map[int64]replaceApproval{}
			}
			v.replacePlans[actor.Account] = replaceApproval{token: est.Plan, from: from.ID, to: to.ID, fromRev: from.Rev, toRev: to.Rev,
				estimate: est.MoveEstimate, expires: s.now().Add(5 * time.Minute)}
		}
		writeJSON(w, http.StatusOK, est)
		return
	}
	plan, ok := v.replacePlans[actor.Account]
	if !ok || plan.token != in.Plan || plan.from != from.ID || plan.to != to.ID || plan.fromRev != from.Rev || plan.toRev != to.Rev ||
		!s.now().Before(plan.expires) || est.Blocked != "" || est.MoveEstimate != plan.estimate {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "review the replacement again", "reason": cmpOr(est.Blocked, "stale")})
		return
	}
	delete(v.replacePlans, actor.Account)
	m, err := s.st.StartMove(ctx, actor, from.ID, to.ID, s.target)
	switch {
	case errors.Is(err, store.ErrMoveOpen):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "open"})
		return
	case errors.Is(err, store.ErrMoveHolder):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "holder"})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	slog.Info("machine replace", "from", from.Name, "to", to.Name, "objects", est.Objects)
	s.placementChanged()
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
// move and is never served.
func (s *server) replaceStop(w http.ResponseWriter, r *http.Request, from store.Machine) {
	m, err := s.st.OpenMove(r.Context())
	if err != nil || m.From != from.ID {
		writeErr(w, http.StatusNotFound, "no replacement")
		return
	}
	s.vault.moveMu.Lock()
	err = s.st.SetMoveState(r.Context(), s.actor(r), m.ID, "stopped", "")
	s.vault.moveMu.Unlock()
	if err != nil {
		adminErr(w, err)
		return
	}
	s.moveChanged(r.Context())
	s.placementChanged()
	w.WriteHeader(http.StatusNoContent)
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

// replaceStatus is the open move, or the latest one while its old machine
// is still linked, for Beheer → Machines.
func (s *server) replaceStatus(ctx context.Context) *replaceView {
	if s.vault == nil {
		return nil
	}
	m, err := s.st.LatestMove(ctx)
	if err != nil {
		return nil
	}
	names := s.machineNames(ctx)
	from, err := s.st.MachineByID(ctx, m.From)
	if err != nil || from.State != "active" && m.State != "copying" && m.State != "failed" {
		return nil
	}
	if m.State == "stopped" && m.Reason == "" {
		return nil
	}
	out := &replaceView{Move: m, FromName: names[m.From], ToName: names[m.To]}
	out.MoveProgress, _ = s.st.MoveCounts(ctx, m.ID)
	if m.State == "copying" {
		if s.machines.hub(m.From) == nil {
			out.Waiting = "from"
		} else if s.machines.hub(m.To) == nil {
			out.Waiting = "to"
		}
	}
	return out
}

// startReplace runs the copier while the app runs.
func (s *server) startReplace() {
	v := s.vault
	v.moveWake = make(chan struct{}, 1)
	ctx := s.jobs.ctx
	s.moveChanged(ctx)
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		for ctx.Err() == nil {
			wait := 30 * time.Second
			m, err := s.st.OpenMove(ctx)
			switch {
			case err == nil:
				to := m.To
				v.moveTo.Store(&to)
			case errors.Is(err, store.ErrNotFound):
				v.moveTo.Store(nil)
			}
			if err == nil && m.State == "copying" {
				wait = s.replaceStep(ctx, m)
			} else if errors.Is(err, store.ErrNotFound) {
				s.replaceSweep(ctx)
			}
			if wait == 0 {
				continue
			}
			select {
			case <-ctx.Done():
				return
			case <-v.moveWake:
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

// replaceStep copies a batch of a move, and switches the holder when
// nothing is left. It returns how long to wait before the next step.
func (s *server) replaceStep(ctx context.Context, m store.Move) time.Duration {
	if s.classHolder("recordings") != m.From {
		s.endMove(ctx, m, "stopped", "holder")
		return 0
	}
	if to, err := s.st.MachineByID(ctx, m.To); err != nil || to.State != "active" {
		s.endMove(ctx, m, "stopped", "to_gone")
		return 0
	}
	if s.machines == nil {
		return 30 * time.Second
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
	todo, err := s.st.MoveTodo(ctx, m.ID, moveBatch)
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
	return s.switchHolder(ctx, m, from, to, dst)
}

// switchHolder holds new copies back, copies what arrived meanwhile and
// moves the duty in one step.
func (s *server) switchHolder(ctx context.Context, m store.Move, from, to *vaultlink.Hub, dst *vaultcodec.Storage) time.Duration {
	wait, failed := s.switchLocked(ctx, m, from, to, dst)
	if failed {
		s.endMove(ctx, m, "failed", "checksum")
	}
	return wait
}

func (s *server) switchLocked(ctx context.Context, m store.Move, from, to *vaultlink.Hub, dst *vaultcodec.Storage) (time.Duration, bool) {
	v := s.vault
	v.moveMu.Lock()
	defer v.moveMu.Unlock()
	for {
		if _, err := s.st.CatchUpMove(ctx, m.ID, s.target); err != nil {
			return 10 * time.Second, false
		}
		todo, err := s.st.MoveTodo(ctx, m.ID, moveBatch)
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
	if err := s.st.FinishMove(ctx, system, m.ID); err != nil {
		slog.Error("machine replace: switching the holder", "err", err)
		return 10 * time.Second, false
	}
	v.moveTo.Store(nil)
	s.placementChanged()
	if ds := s.duties()[m.From]; !holdsData(ds) {
		s.machines.dropHub(m.From)
	}
	s.reconcile(m.To, to)
	slog.Info("machine replace done", "from", m.From, "to", m.To)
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
	if state == "stopped" {
		s.vault.moveTo.Store(nil)
	}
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

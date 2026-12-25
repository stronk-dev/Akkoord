// Package updater is the Compose update helper on one box (SELFHOST.md
// "Updating from Beheer on one box"). It runs as its own Compose service with
// the Docker socket and the app's data volume, and makes this server its own
// management host for the verified update path of Beheer:
//
//   - It fetches only a release the operator pinned (-pin) or the designated
//     admin asked for in Beheer. It never polls a registry and never picks
//     a newer version by itself.
//   - It offers that release to Beheer with the admin notes read from the
//     pulled image, and switches only when the app's own update decision
//     says so (approval or opt-in automatic, window, quiet server).
//   - It takes a backup first (the folder on this server or the backups
//     machine), keeps a copy of the stopped database, starts the new release
//     in a container with the same configuration and waits for it to be
//     healthy. If it is not, the old container and the database copy come
//     back.
//
// Every decision goes through the app's own `akkoord admin update` and
// `akkoord admin backup` commands inside the running app container, so the
// app's binary always reads its own database.
package updater

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

const previousSuffix = "-previous"

// Container is what the helper needs to know about a container.
type Container struct {
	ID, Name, Image, ImageID, Health string
	Running                          bool
}

// Engine is the part of the Docker Engine API the helper uses (Docker).
type Engine interface {
	Find(ctx context.Context, project, service string) (string, error)
	Inspect(ctx context.Context, id string) (Container, error)
	Pull(ctx context.Context, ref string) error
	ImageID(ctx context.Context, ref string) (string, error)
	Tag(ctx context.Context, image, ref string) error
	Run(ctx context.Context, image string, entrypoint []string) ([]byte, error)
	Exec(ctx context.Context, id string, cmd []string, stdin []byte) ([]byte, int, error)
	Stop(ctx context.Context, id string, seconds int) error
	Start(ctx context.Context, id string) error
	Rename(ctx context.Context, id, name string) error
	Remove(ctx context.Context, id string) error
	Clone(ctx context.Context, id, name, ref string) (string, error)
}

// Helper is one box's update helper.
type Helper struct {
	Engine  Engine
	Project string
	Service string // the app's Compose service, "akkoord"
	// Data is the app database as mounted in the helper (the same volume
	// as the app's /data); AppData the same file inside the app container.
	Data, AppData string
	Binary        string // akkoord inside the app image
	Pin           string // a release the operator pinned, or ""
	Health        time.Duration
	Backup        time.Duration // how long the backup before a switch may take
	Log           *slog.Logger

	problem, problemTag, compose string
	tried                        time.Time
	backedUp                     string // the plan of the last backup before a switch
	backupAt                     time.Time
}

// backupFresh: how long the backup before a switch counts for its plan.
const backupFresh = 15 * time.Minute

// A pinned release that could not be fetched is tried again after an hour,
// not on every pass.
const pinRetry = time.Hour

// Offer validity: the operator or admin decides within a week, as an
// operator's desired.json would.
const offerDays = 7

func (h *Helper) log() *slog.Logger {
	if h.Log != nil {
		return h.Log
	}
	return slog.Default()
}

// cli runs `akkoord admin update ACTION` in the app container.
func (h *Helper) cli(ctx context.Context, id, action string, body any) (json.RawMessage, error) {
	in, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	out, code, err := h.Engine.Exec(ctx, id, []string{h.Binary, "admin", "update", action, "-data", h.AppData}, in)
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("admin update %s refused", action)
	}
	return json.RawMessage(out), nil
}

func (h *Helper) status(ctx context.Context, id string) (store.UpdateStatus, error) {
	var st store.UpdateStatus
	raw, err := h.cli(ctx, id, "status", map[string]any{})
	if err == nil {
		err = json.Unmarshal(raw, &st)
	}
	return st, err
}

func (h *Helper) report(ctx context.Context, id, step, running string) {
	r := store.HelperReport{Step: step, Running: running, Problem: h.problem, Tag: h.problemTag, Compose: h.compose}
	if _, err := h.cli(ctx, id, "helper", map[string]any{"helper": r}); err != nil {
		h.log().Warn("update helper could not report", "err", err)
	}
}

func (h *Helper) fail(problem, tag string) {
	h.problem, h.problemTag = problem, tag
}

// running asks the app container's binary for its version.
func (h *Helper) running(ctx context.Context, id string) (string, error) {
	out, code, err := h.Engine.Exec(ctx, id, []string{h.Binary, "-version"}, nil)
	if err != nil {
		return "", err
	}
	if code != 0 {
		return "", errors.New("version unavailable")
	}
	return strings.TrimSpace(string(out)), nil
}

// ImageFor names release tag in the repository and flavour of the running
// image reference: ghcr.io/x/akkoord:latest → ghcr.io/x/akkoord:vT, :slim
// or :vS-slim → :vT-slim.
func ImageFor(current, tag string) string {
	repo, t := splitRef(current)
	if t == "slim" || strings.HasSuffix(t, "-slim") {
		return repo + ":" + tag + "-slim"
	}
	return repo + ":" + tag
}

// Unpublished tells a pull that failed because the registry has no image
// for the tag (yet) from any other failure: Docker answers "manifest
// unknown" or "manifest for … not found".
func Unpublished(err error) bool {
	m := strings.ToLower(err.Error())
	return strings.Contains(m, "manifest unknown") || strings.Contains(m, "manifest for ") && strings.Contains(m, "not found")
}

// moving reports whether the compose file names a tag that follows
// releases (latest, slim): the helper points it at the new image, so a later
// `docker compose up` keeps the new release.
func moving(ref string) bool {
	_, t := splitRef(ref)
	return t == "latest" || t == "slim"
}

// Pass does one round: report, offer a requested or pinned release, and
// switch when the app's decision allows it. Safe to call every half minute.
func (h *Helper) Pass(ctx context.Context) error {
	id, err := h.Engine.Find(ctx, h.Project, h.Service)
	if err != nil {
		return fmt.Errorf("the app's container: %w", err)
	}
	app, err := h.Engine.Inspect(ctx, id)
	if err != nil {
		return err
	}
	if strings.HasSuffix(app.Name, previousSuffix) {
		return h.recover(ctx, app)
	}
	if !app.Running {
		return errors.New("the app's container is not running")
	}
	running, err := h.running(ctx, id)
	if err != nil {
		return err
	}
	st, err := h.status(ctx, id)
	if err != nil {
		return err
	}
	want := st.Request
	if want == "" && h.Pin != "" && (st.Plan == "" || st.Tag != h.Pin) && version.Newer(h.Pin, running) &&
		(h.problemTag != h.Pin || time.Since(h.tried) > pinRetry) {
		want = h.Pin
	}
	if want != "" && (st.Plan == "" || st.Tag != want || !st.Newer) {
		h.offer(ctx, id, app, running, want)
		h.report(ctx, id, "idle", running)
		return nil
	}
	if st.Plan != "" && pending(st, "app") && st.Approved && st.Reason == "" && version.Newer(st.Tag, running) {
		return h.update(ctx, id, app, running, st)
	}
	h.report(ctx, id, "idle", running)
	return nil
}

func pending(st store.UpdateStatus, target string) bool {
	for _, t := range st.Targets {
		if t.Target == target {
			return t.State == "pending"
		}
	}
	return false
}

// offer pulls the release, reads its notes from the image and offers it.
func (h *Helper) offer(ctx context.Context, id string, app Container, running, tag string) {
	switch {
	case !version.IsRelease(running):
		h.fail("running", tag)
		return
	case !version.Newer(tag, running):
		h.fail("older", tag)
		return
	}
	ref := ImageFor(app.Image, tag)
	h.tried = time.Now()
	h.report(ctx, id, "pulling", running)
	if err := h.Engine.Pull(ctx, ref); err != nil {
		h.log().Warn("update helper could not fetch the release", "image", ref, "err", err)
		if Unpublished(err) {
			// The tag exists (the version check found it) before its
			// images are built and pushed: try again later, it is no fault.
			h.fail("unpublished", tag)
		} else {
			h.fail("pull", tag)
		}
		return
	}
	notes, imageID, err := h.release(ctx, ref, tag)
	if err != nil {
		h.log().Warn("update helper: the image is not the release it is named after", "image", ref, "err", err)
		h.fail("version", tag)
		return
	}
	digest := strings.TrimPrefix(imageID, "sha256:")
	artifact := fmt.Sprintf("%x", sha256.Sum256([]byte(ref+"\n"+imageID)))
	offer := store.UpdateOffer{Installation: "compose", Tag: tag, Manifest: digest, Artifact: artifact, Targets: []string{"app"},
		Expires: time.Now().Add(offerDays * 24 * time.Hour).Unix(), Newer: true, AdminNotes: notes.Since(running)}
	if _, err := h.cli(ctx, id, "publish", offer); err != nil {
		// The offer is valid, so the decision belongs to another
		// installation: a management host offers updates for this app.
		h.log().Warn("update helper: the app refused the offer; is a management host (deploy/UPDATES.md) updating this installation?", "err", err)
		h.fail("installation", tag)
		return
	}
	h.problem, h.problemTag = "", ""
	h.log().Info("update offered in Beheer", "version", tag)
}

// release reads the version and admin notes of a pulled image and checks it
// is the release it is named after.
func (h *Helper) release(ctx context.Context, ref, tag string) (version.ReleaseNotes, string, error) {
	var notes version.ReleaseNotes
	imageID, err := h.Engine.ImageID(ctx, ref)
	if err != nil {
		return notes, "", err
	}
	if !strings.HasPrefix(imageID, "sha256:") || len(imageID) != 71 {
		return notes, "", errors.New("unexpected image id")
	}
	out, err := h.Engine.Run(ctx, imageID, []string{h.Binary, "-admin-note"})
	if err != nil {
		return notes, "", err
	}
	if err := json.Unmarshal(out, &notes); err != nil {
		return notes, "", err
	}
	if notes.Version != tag {
		return notes, "", fmt.Errorf("image says %q", notes.Version)
	}
	return notes, imageID, nil
}

// update switches the app to the offered release: backup, a copy of the
// stopped database, the new container, its health; on failure everything
// back.
func (h *Helper) update(ctx context.Context, id string, app Container, running string, st store.UpdateStatus) error {
	tag := st.Tag
	ref := ImageFor(app.Image, tag)
	if _, imageID, err := h.release(ctx, ref, tag); err != nil {
		h.fail("version", tag)
		return h.refuse(ctx, id, running, st, err)
	} else {
		ref = imageID
	}
	// One backup per plan: a switch that waits for a quiet moment after it
	// does not make another one within the quarter of an hour.
	if h.backedUp != st.Plan || time.Since(h.backupAt) > backupFresh {
		h.report(ctx, id, "backup", running)
		bctx, cancel := context.WithTimeout(ctx, h.Backup)
		_, code, err := h.Engine.Exec(bctx, id, []string{h.Binary, "admin", "backup", "before-update", "-data", h.AppData, "-wait", h.Backup.String()}, nil)
		cancel()
		if err != nil || code != 0 {
			h.fail("backup", tag)
			return h.refuse(ctx, id, running, st, fmt.Errorf("backup before the update: exit %d %v", code, err))
		}
		h.backedUp, h.backupAt = st.Plan, time.Now()
		// The backup itself counted as work, for 40 seconds after it was
		// admitted: wait until the app says it is quiet again.
		for i := 0; i < 60; i++ {
			if now, err := h.status(ctx, id); err == nil && now.Plan == st.Plan && now.Reason == "" {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Second):
			}
		}
	}
	if err := h.space(); err != nil {
		h.fail("space", tag)
		return h.refuse(ctx, id, running, st, err)
	}
	var grant store.UpdateGrant
	raw, err := h.cli(ctx, id, "reserve", map[string]any{"plan": st.Plan, "target": "app"})
	if err == nil {
		err = json.Unmarshal(raw, &grant)
	}
	if err != nil || !grant.Ready {
		h.report(ctx, id, "idle", running)
		return err // deferred: try again on a later pass
	}
	ticket := map[string]any{"plan": st.Plan, "target": "app", "reservation": grant.Reservation}
	raw, err = h.cli(ctx, id, "confirm", ticket)
	if err == nil {
		grant = store.UpdateGrant{}
		err = json.Unmarshal(raw, &grant)
	}
	if err != nil || !grant.Ready || time.Now().Unix() >= grant.SwitchBy {
		h.report(ctx, id, "idle", running)
		return err
	}
	finish := func(target string, state string) error {
		_, err := h.cli(ctx, target, "finish", map[string]any{"plan": st.Plan, "reservation": grant.Reservation,
			"results": []store.UpdateResult{{Target: "app", State: state}}})
		return err
	}
	// From here the app is down until the new or the old one runs.
	h.report(ctx, id, "switching", running)
	h.log().Info("updating the app", "from", running, "to", tag)
	if err := h.Engine.Stop(ctx, id, 10); err != nil {
		h.Engine.Start(context.WithoutCancel(ctx), id)
		h.fail("docker", tag)
		return err
	}
	copyDir := filepath.Join(filepath.Dir(h.Data), "update-rollback")
	if err := saveDB(h.Data, copyDir); err != nil {
		h.Engine.Start(context.WithoutCancel(ctx), id)
		h.fail("space", tag)
		h.waitHealthy(ctx, id)
		finish(id, "failed")
		return err
	}
	name := app.Name
	if err := h.Engine.Rename(ctx, id, name+previousSuffix); err != nil {
		h.Engine.Start(context.WithoutCancel(ctx), id)
		h.fail("docker", tag)
		h.waitHealthy(ctx, id)
		finish(id, "failed")
		return err
	}
	next, err := h.Engine.Clone(ctx, id, name, ImageFor(app.Image, tag))
	if err == nil {
		err = h.Engine.Start(ctx, next)
	}
	if err == nil {
		err = h.waitHealthy(ctx, next)
	}
	if err == nil {
		var v string
		if v, err = h.running(ctx, next); err == nil && v != tag {
			err = fmt.Errorf("the new container runs %q", v)
		}
	}
	if err != nil {
		h.log().Warn("the new release did not come up healthy: rolling back", "version", tag, "err", err)
		return h.rollback(ctx, id, next, name, copyDir, running, tag, finish)
	}
	// Healthy: the previous container goes, its image stays for a manual
	// rollback. A compose file that follows :latest or :slim now points at
	// this release too.
	h.problem, h.problemTag, h.compose = "", "", ""
	if moving(app.Image) {
		if err := h.Engine.Tag(ctx, ref, app.Image); err != nil {
			h.log().Warn("update helper could not move the image tag", "tag", app.Image, "err", err)
			h.compose = ImageFor(app.Image, tag)
		}
	} else {
		h.compose = ImageFor(app.Image, tag)
	}
	h.Engine.Remove(ctx, id)
	if err := finish(next, "done"); err != nil {
		h.log().Warn("updated, but the app did not take the receipt", "err", err)
	}
	h.report(ctx, next, "idle", tag)
	h.log().Info("app updated", "version", tag)
	return nil
}

// refuse ends a plan that cannot be switched: the app records it as failed
// (the admin can try again in Beheer) and the problem shows there.
func (h *Helper) refuse(ctx context.Context, id, running string, st store.UpdateStatus, why error) error {
	h.log().Warn("update not started", "version", st.Tag, "problem", h.problem, "err", why)
	var grant store.UpdateGrant
	raw, err := h.cli(ctx, id, "reserve", map[string]any{"plan": st.Plan, "target": "app"})
	if err == nil && json.Unmarshal(raw, &grant) == nil && grant.Ready {
		h.cli(ctx, id, "finish", map[string]any{"plan": st.Plan, "reservation": grant.Reservation,
			"results": []store.UpdateResult{{Target: "app", State: "failed"}}})
	}
	h.report(ctx, id, "idle", running)
	return why
}

// recover finishes a switch that was cut off after the app's container was
// renamed and before a new one took its name (the helper or the box went
// down): the database copy goes back and the previous container returns
// under its own name.
func (h *Helper) recover(ctx context.Context, prev Container) error {
	name := strings.TrimSuffix(prev.Name, previousSuffix)
	h.log().Warn("an update was cut off: restoring the previous container", "container", name)
	if prev.Running {
		h.Engine.Stop(ctx, prev.ID, 10)
	}
	copyDir := filepath.Join(filepath.Dir(h.Data), "update-rollback")
	if err := restoreDB(copyDir, h.Data); err != nil && !errors.Is(err, os.ErrNotExist) {
		h.fail("rollback", "")
		return err
	}
	if err := h.Engine.Rename(ctx, prev.ID, name); err != nil {
		h.fail("rollback", "")
		return err
	}
	if err := h.Engine.Start(ctx, prev.ID); err != nil {
		h.fail("rollback", "")
		return err
	}
	h.fail("health", "")
	return h.waitHealthy(ctx, prev.ID)
}

func (h *Helper) rollback(ctx context.Context, old, next, name, copyDir, running, tag string, finish func(string, string) error) error {
	ctx = context.WithoutCancel(ctx)
	if next != "" {
		h.Engine.Stop(ctx, next, 10)
		h.Engine.Remove(ctx, next)
	}
	err := restoreDB(copyDir, h.Data)
	if err == nil {
		err = h.Engine.Rename(ctx, old, name)
	}
	if err == nil {
		err = h.Engine.Start(ctx, old)
	}
	if err == nil {
		err = h.waitHealthy(ctx, old)
	}
	if err != nil {
		h.fail("rollback", tag)
		h.log().Error("ROLLBACK FAILED: start the previous container by hand", "container", name+previousSuffix, "database copy", copyDir, "err", err)
		return err
	}
	h.fail("health", tag)
	if err := finish(old, "failed"); err != nil {
		h.log().Warn("rolled back, but the app did not take the receipt", "err", err)
	}
	h.report(ctx, old, "idle", running)
	return errors.New("rolled back to " + running)
}

// waitHealthy waits until the container runs and its health check passes.
// An image without a health check counts as healthy when its binary answers.
func (h *Helper) waitHealthy(ctx context.Context, id string) error {
	end := time.Now().Add(h.Health)
	for {
		c, err := h.Engine.Inspect(ctx, id)
		if err != nil {
			return err
		}
		switch {
		case !c.Running:
			return errors.New("the container stopped")
		case c.Health == "healthy":
			return nil
		case c.Health == "unhealthy":
			return errors.New("the health check failed")
		case c.Health == "":
			if _, err := h.running(ctx, id); err == nil {
				return nil
			}
		}
		if time.Now().After(end) {
			return errors.New("not healthy in time")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Second):
		}
	}
}

func (h *Helper) space() error {
	need := int64(0)
	for _, suffix := range []string{"", "-wal"} {
		if fi, err := os.Stat(h.Data + suffix); err == nil {
			need += fi.Size()
		}
	}
	if free, ok := diskFree(filepath.Dir(h.Data)); ok && int64(free) < need+need/10+16<<20 {
		return fmt.Errorf("%d bytes free, the database copy needs %d", free, need)
	}
	return nil
}

var dbFiles = []string{"", "-wal", "-shm"}

// saveDB copies the stopped database into dir, replacing an earlier copy.
func saveDB(db, dir string) error {
	if _, err := os.Stat(db); err != nil {
		return err
	}
	os.RemoveAll(dir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	for _, s := range dbFiles {
		if err := copyFile(db+s, filepath.Join(dir, filepath.Base(db)+s)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

// restoreDB puts the copy back exactly: files the copy lacks are removed.
func restoreDB(dir, db string) error {
	if _, err := os.Stat(filepath.Join(dir, filepath.Base(db))); err != nil {
		return err
	}
	for _, s := range dbFiles {
		src := filepath.Join(dir, filepath.Base(db)+s)
		if _, err := os.Stat(src); errors.Is(err, os.ErrNotExist) {
			if err := os.Remove(db + s); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			continue
		}
		if err := copyFile(src, db+s); err != nil {
			return err
		}
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	fi, err := in.Stat()
	if err != nil {
		return err
	}
	tmp := dst + ".tmp"
	out, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, fi.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err = io.Copy(out, in); err == nil {
		err = out.Sync()
	}
	if e := out.Close(); err == nil {
		err = e
	}
	if err == nil {
		owner(fi, tmp)
		err = os.Rename(tmp, dst)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

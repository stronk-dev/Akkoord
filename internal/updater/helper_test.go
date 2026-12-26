package updater

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// fakeEngine stands in for Docker: images are release versions, containers
// run them; Exec answers `akkoord admin update` from a real store, as the
// app container would.
type fakeImage struct {
	id, version string
	healthy     bool
	notes       []version.AdminNote
}

type fakeContainer struct {
	id, name, ref string
	img           *fakeImage
	running       bool
}

type fakeEngine struct {
	t          *testing.T
	st         *store.Store
	data       string
	registry   map[string]*fakeImage // what a pull can fetch
	local      map[string]*fakeImage // pulled or tagged references
	containers map[string]*fakeContainer
	backupOK   bool
	backups    int
	n          int
	pullErr    error // a registry that refuses every pull (denied, offline)
}

func (f *fakeEngine) Find(_ context.Context, project, service string) (string, error) {
	var found, prev []string
	for id, c := range f.containers {
		if strings.HasSuffix(c.name, previousSuffix) {
			prev = append(prev, id)
		} else {
			found = append(found, id)
		}
	}
	if len(found) == 0 && len(prev) == 1 {
		return prev[0], nil
	}
	if len(found) != 1 {
		return "", fmt.Errorf("%d containers", len(found))
	}
	return found[0], nil
}

func (f *fakeEngine) get(id string) (*fakeContainer, error) {
	c := f.containers[id]
	if c == nil {
		return nil, errors.New("no such container")
	}
	return c, nil
}

func (f *fakeEngine) Inspect(_ context.Context, id string) (Container, error) {
	c, err := f.get(id)
	if err != nil {
		return Container{}, err
	}
	health := "starting"
	if c.running {
		health = map[bool]string{true: "healthy", false: "unhealthy"}[c.img.healthy]
	}
	return Container{ID: c.id, Name: c.name, Image: c.ref, ImageID: c.img.id, Health: health, Running: c.running}, nil
}

func (f *fakeEngine) Pull(_ context.Context, ref string) error {
	if f.pullErr != nil {
		return f.pullErr
	}
	img := f.registry[ref]
	if img == nil {
		return errors.New("manifest unknown")
	}
	f.local[ref] = img
	return nil
}

func (f *fakeEngine) ImageID(_ context.Context, ref string) (string, error) {
	if img := f.local[ref]; img != nil {
		return img.id, nil
	}
	return "", errors.New("no such image")
}

func (f *fakeEngine) byID(id string) *fakeImage {
	for _, img := range f.local {
		if img.id == id {
			return img
		}
	}
	return nil
}

func (f *fakeEngine) Tag(_ context.Context, image, ref string) error {
	img := f.byID(image)
	if img == nil {
		return errors.New("no such image")
	}
	f.local[ref] = img
	return nil
}

func (f *fakeEngine) Run(_ context.Context, image string, entrypoint []string) ([]byte, error) {
	img := f.byID(image)
	if img == nil || len(entrypoint) != 2 || entrypoint[1] != "-admin-note" {
		return nil, errors.New("cannot run")
	}
	return json.Marshal(version.ReleaseNotes{Version: img.version, Notes: img.notes})
}

func (f *fakeEngine) Exec(ctx context.Context, id string, cmd []string, stdin []byte) ([]byte, int, error) {
	c, err := f.get(id)
	if err != nil || !c.running {
		return nil, 0, errors.New("container not running")
	}
	switch {
	case len(cmd) == 2 && cmd[1] == "-version":
		return []byte(c.img.version + "\n"), 0, nil
	case len(cmd) >= 4 && cmd[1] == "admin" && cmd[2] == "backup" && cmd[3] == "before-update":
		f.backups++
		if !f.backupOK {
			return nil, 1, nil
		}
		return []byte("backup made\n"), 0, nil
	case len(cmd) >= 4 && cmd[1] == "admin" && cmd[2] == "update":
		// The running app keeps its heartbeat fresh.
		if err := f.st.UpdatePulse(ctx, func() string { return "" }); err != nil {
			f.t.Fatal(err)
		}
		var uc store.UpdateCommand
		d := json.NewDecoder(bytes.NewReader(stdin))
		d.DisallowUnknownFields()
		if err := d.Decode(&uc); err != nil {
			f.t.Fatalf("%s: %v", cmd[3], err)
		}
		uc.Action = cmd[3]
		v, err := f.st.Update(ctx, store.CLI, uc)
		if err != nil {
			return nil, 1, nil
		}
		b, _ := json.Marshal(v)
		return b, 0, nil
	}
	return nil, 127, nil
}

func (f *fakeEngine) Stop(_ context.Context, id string, _ int) error {
	c, err := f.get(id)
	if err == nil {
		c.running = false
	}
	return err
}

func (f *fakeEngine) Start(_ context.Context, id string) error {
	c, err := f.get(id)
	if err != nil {
		return err
	}
	for _, o := range f.containers {
		if o != c && o.running {
			return errors.New("port already allocated")
		}
	}
	c.running = true
	// A newer release migrates the database as it starts.
	if b, _ := os.ReadFile(f.data); !strings.Contains(string(b), c.img.version) {
		os.WriteFile(f.data, []byte("schema of "+c.img.version), 0o600)
	}
	return nil
}

func (f *fakeEngine) Rename(_ context.Context, id, name string) error {
	c, err := f.get(id)
	if err != nil {
		return err
	}
	for _, o := range f.containers {
		if o != c && o.name == name {
			return errors.New("name in use")
		}
	}
	c.name = name
	return nil
}

func (f *fakeEngine) Remove(_ context.Context, id string) error {
	delete(f.containers, id)
	return nil
}

func (f *fakeEngine) Clone(_ context.Context, id, name, ref string) (string, error) {
	if _, err := f.get(id); err != nil {
		return "", err
	}
	img := f.local[ref]
	if img == nil {
		return "", errors.New("no such image")
	}
	for _, o := range f.containers {
		if o.name == name {
			return "", errors.New("name in use")
		}
	}
	f.n++
	nid := fmt.Sprintf("c%d", f.n)
	f.containers[nid] = &fakeContainer{id: nid, name: name, ref: ref, img: img}
	return nid, nil
}

const repo = "ghcr.io/example/akkoord"

func imageID(v string) string {
	return "sha256:" + strings.Repeat(fmt.Sprint(len(v)%10), 56) + fmt.Sprintf("%08x", len(v))
}

func rig(t *testing.T, newHealthy bool) (*fakeEngine, *Helper) {
	t.Helper()
	dir := t.TempDir()
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(dir, "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	data := filepath.Join(dir, "data", "akkoord.db")
	os.MkdirAll(filepath.Dir(data), 0o700)
	os.WriteFile(data, []byte("schema of v2031.01.01"), 0o600)
	old := &fakeImage{id: "sha256:" + strings.Repeat("1", 64), version: "v2031.01.01", healthy: true}
	next := &fakeImage{id: "sha256:" + strings.Repeat("2", 64), version: "v2031.01.02", healthy: newHealthy,
		notes: []version.AdminNote{
			{Version: "v2031.01.02", Date: "2031-01-02", Action: true, Text: map[string]string{"nl": "Zet eerst de back-up aan.", "en": "Switch on the backup first."}},
			{Version: "v2031.01.01", Date: "2031-01-01", Text: map[string]string{"nl": "Al geïnstalleerd."}},
		}}
	f := &fakeEngine{t: t, st: &store.Store{DB: conn}, data: data, backupOK: true,
		registry:   map[string]*fakeImage{repo + ":v2031.01.02": next, repo + ":v2031.01.01": old},
		local:      map[string]*fakeImage{repo + ":latest": old},
		containers: map[string]*fakeContainer{"c0": {id: "c0", name: "band-akkoord-1", ref: repo + ":latest", img: old, running: true}}}
	h := &Helper{Engine: f, Project: "band", Service: "akkoord", Data: data, AppData: "/data/akkoord.db",
		Binary: "/usr/local/bin/akkoord", Health: 2 * time.Second, Backup: time.Minute}
	// A quiet window around now, so an approved plan can switch.
	f.cli("policy", map[string]any{"auto": false, "hold": false, "from": time.Now().UTC().Add(-time.Hour).Format("15:04"),
		"until": time.Now().UTC().Add(time.Hour).Format("15:04"), "timezone": "UTC"})
	return f, h
}

// cli runs an admin update command as the operator would, in the app.
func (f *fakeEngine) cli(action string, body any) store.UpdateStatus {
	f.t.Helper()
	id, err := f.Find(context.Background(), "band", "akkoord")
	if err != nil {
		f.t.Fatal(err)
	}
	b, _ := json.Marshal(body)
	out, code, err := f.Exec(context.Background(), id, []string{"akkoord", "admin", "update", action}, b)
	if err != nil || code != 0 {
		f.t.Fatalf("%s: exit %d %v", action, code, err)
	}
	var st store.UpdateStatus
	json.Unmarshal(out, &st)
	return st
}

func (f *fakeEngine) app() *fakeContainer {
	id, err := f.Find(context.Background(), "band", "akkoord")
	if err != nil {
		f.t.Fatal(err)
	}
	return f.containers[id]
}

func target(st store.UpdateStatus) string {
	for _, t := range st.Targets {
		if t.Target == "app" {
			return t.State
		}
	}
	return ""
}

func TestHelperOffersOnlyWhatWasAskedAndSwitchesAfterApproval(t *testing.T) {
	f, h := rig(t, true)
	ctx := context.Background()
	if err := h.Pass(ctx); err != nil {
		t.Fatal(err)
	}
	st := f.cli("status", map[string]any{})
	if st.Plan != "" || len(f.local) != 1 {
		t.Fatalf("nothing asked, nothing fetched or offered: %+v %v", st, f.local)
	}
	if st.Helper == nil || !st.Helper.Connected || st.Helper.Running != "v2031.01.01" || st.Helper.Step != "idle" {
		t.Fatalf("the helper reports itself: %+v", st.Helper)
	}
	f.cli("request", map[string]any{"version": "v2031.01.02"})
	if err := h.Pass(ctx); err != nil {
		t.Fatal(err)
	}
	st = f.cli("status", map[string]any{})
	if st.Plan == "" || st.Tag != "v2031.01.02" || st.Request != "" || st.Approved || target(st) != "pending" {
		t.Fatalf("the asked release is offered and waits for approval: %+v", st)
	}
	if len(st.AdminNotes) != 1 || st.AdminNotes[0].Version != "v2031.01.02" || !st.AdminNotes[0].Action || st.AdminNotes[0].Text["nl"] != "Zet eerst de back-up aan." {
		t.Fatalf("the offer carries the admin notes since the running version: %+v", st.AdminNotes)
	}
	// Not approved: another pass changes nothing.
	if err := h.Pass(ctx); err != nil {
		t.Fatal(err)
	}
	if f.app().img.version != "v2031.01.01" || f.backups != 0 {
		t.Fatal("no switch without approval")
	}
	f.cli("approve", map[string]any{"plan": st.Plan})
	if err := h.Pass(ctx); err != nil {
		t.Fatal(err)
	}
	app := f.app()
	if app.img.version != "v2031.01.02" || app.name != "band-akkoord-1" || !app.running || len(f.containers) != 1 {
		t.Fatalf("the app runs the new release under its own name: %+v (%d containers)", app, len(f.containers))
	}
	if f.backups != 1 {
		t.Fatalf("one backup before the switch, got %d", f.backups)
	}
	if f.local[repo+":latest"].version != "v2031.01.02" {
		t.Fatal("the compose file's :latest points at the new release, so docker compose up keeps it")
	}
	st = f.cli("status", map[string]any{})
	if target(st) != "done" || st.Reason != "complete" || st.Helper.Running != "v2031.01.02" || st.Helper.Problem != "" {
		t.Fatalf("the update is done: %+v %+v", st, st.Helper)
	}
	copyDB, _ := os.ReadFile(filepath.Join(filepath.Dir(h.Data), "update-rollback", "akkoord.db"))
	if string(copyDB) != "schema of v2031.01.01" {
		t.Fatalf("a copy of the stopped database stays for a manual rollback: %q", copyDB)
	}
}

func TestHelperRollsBackWhenTheNewReleaseIsUnhealthy(t *testing.T) {
	f, h := rig(t, false)
	ctx := context.Background()
	f.cli("request", map[string]any{"version": "v2031.01.02"})
	h.Pass(ctx)
	st := f.cli("status", map[string]any{})
	f.cli("approve", map[string]any{"plan": st.Plan})
	if err := h.Pass(ctx); err == nil || !strings.Contains(err.Error(), "rolled back") {
		t.Fatalf("the pass reports the rollback: %v", err)
	}
	app := f.app()
	if app.img.version != "v2031.01.01" || app.name != "band-akkoord-1" || !app.running || len(f.containers) != 1 {
		t.Fatalf("the previous container runs again under its own name: %+v (%d)", app, len(f.containers))
	}
	if b, _ := os.ReadFile(h.Data); string(b) != "schema of v2031.01.01" {
		t.Fatalf("the database is back as it was before the switch: %q", b)
	}
	st = f.cli("status", map[string]any{})
	if target(st) != "failed" || st.Helper.Problem != "health" || st.Helper.Tag != "v2031.01.02" || st.Helper.Running != "v2031.01.01" {
		t.Fatalf("Beheer shows the failed update and why: %+v %+v", st.Targets, st.Helper)
	}
	if f.local[repo+":latest"].version != "v2031.01.01" {
		t.Fatal(":latest stays on the running release")
	}
}

func TestHelperRefusesWithoutBackup(t *testing.T) {
	f, h := rig(t, true)
	f.backupOK = false
	ctx := context.Background()
	f.cli("request", map[string]any{"version": "v2031.01.02"})
	h.Pass(ctx)
	st := f.cli("status", map[string]any{})
	f.cli("approve", map[string]any{"plan": st.Plan})
	if err := h.Pass(ctx); err == nil {
		t.Fatal("no backup, no update")
	}
	st = f.cli("status", map[string]any{})
	if f.app().img.version != "v2031.01.01" || target(st) != "failed" || st.Helper.Problem != "backup" {
		t.Fatalf("the app keeps running and Beheer says why: %+v %+v", st.Targets, st.Helper)
	}
}

func TestHelperRefusesOlderAndUnknownReleases(t *testing.T) {
	f, h := rig(t, true)
	ctx := context.Background()
	f.cli("request", map[string]any{"version": "v2031.01.01"})
	h.Pass(ctx)
	st := f.cli("status", map[string]any{})
	if st.Plan != "" || st.Request != "" || st.Helper.Problem != "older" || st.Helper.Tag != "v2031.01.01" {
		t.Fatalf("the running or an older release is never offered: %+v %+v", st, st.Helper)
	}
	f.cli("request", map[string]any{"version": "v2031.02.01"})
	h.Pass(ctx)
	st = f.cli("status", map[string]any{})
	if st.Plan != "" || st.Request != "" || st.Helper.Problem != "unpublished" || st.Helper.Tag != "v2031.02.01" {
		t.Fatalf("a tag without images (yet) says it is not published: %+v %+v", st, st.Helper)
	}
	f.pullErr = errors.New("pull access denied for ghcr.io/example/akkoord, repository does not exist or may require 'docker login'")
	f.cli("request", map[string]any{"version": "v2031.03.01"})
	h.Pass(ctx)
	st = f.cli("status", map[string]any{})
	if st.Plan != "" || st.Request != "" || st.Helper.Problem != "pull" || st.Helper.Tag != "v2031.03.01" {
		t.Fatalf("a registry that refuses says it could not fetch: %+v %+v", st, st.Helper)
	}
}

// Docker's words for a tag without an image, and for other failures.
func TestUnpublished(t *testing.T) {
	for msg, want := range map[string]bool{
		"manifest unknown": true,
		"manifest for ghcr.io/example/akkoord:v2031.02.01 not found: manifest unknown: manifest unknown": true,
		"Get \"https://ghcr.io/v2/\": dial tcp: lookup ghcr.io: no such host":                            false,
		"pull access denied for example/akkoord, repository does not exist":                              false,
	} {
		if Unpublished(errors.New(msg)) != want {
			t.Errorf("%q: %v", msg, !want)
		}
	}
}

func TestHelperOffersAPinAndAutoUpdates(t *testing.T) {
	f, h := rig(t, true)
	h.Pin = "v2031.01.02"
	ctx := context.Background()
	// The operator designates an admin and opts in to automatic updates.
	var account int64
	if err := f.st.DB.QueryRow(`INSERT INTO accounts DEFAULT VALUES RETURNING id`).Scan(&account); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.DB.Exec(`UPDATE accounts SET admin_at=1 WHERE id=?`, account); err != nil {
		t.Fatal(err)
	}
	f.cli("designate", map[string]any{"account": account})
	f.cli("policy", map[string]any{"auto": true, "hold": false, "from": time.Now().UTC().Add(-time.Hour).Format("15:04"),
		"until": time.Now().UTC().Add(time.Hour).Format("15:04"), "timezone": "UTC"})
	h.Pass(ctx)
	st := f.cli("status", map[string]any{})
	if st.Tag != "v2031.01.02" || !st.Approved {
		t.Fatalf("the pinned release is offered and approved automatically: %+v", st)
	}
	if err := h.Pass(ctx); err != nil {
		t.Fatal(err)
	}
	if f.app().img.version != "v2031.01.02" {
		t.Fatal("automatic update in the window")
	}
}

func TestHelperRestoresACutOffSwitch(t *testing.T) {
	f, h := rig(t, true)
	ctx := context.Background()
	// The box went down after the rename: only the previous container is left.
	saveDB(h.Data, filepath.Join(filepath.Dir(h.Data), "update-rollback"))
	os.WriteFile(h.Data, []byte("half migrated"), 0o600)
	c := f.containers["c0"]
	c.running, c.name = false, c.name+previousSuffix
	if err := h.Pass(ctx); err != nil {
		t.Fatal(err)
	}
	if c.name != "band-akkoord-1" || !c.running {
		t.Fatalf("the previous container is back: %+v", c)
	}
	if b, _ := os.ReadFile(h.Data); string(b) != "schema of v2031.01.01" {
		t.Fatalf("with its database: %q", b)
	}
}

func TestImageFor(t *testing.T) {
	for in, want := range map[string]string{
		"ghcr.io/x/akkoord:latest":            "ghcr.io/x/akkoord:v2031.01.02",
		"ghcr.io/x/akkoord":                   "ghcr.io/x/akkoord:v2031.01.02",
		"ghcr.io/x/akkoord:slim":              "ghcr.io/x/akkoord:v2031.01.02-slim",
		"ghcr.io/x/akkoord:v2030.05.05-slim":  "ghcr.io/x/akkoord:v2031.01.02-slim",
		"localhost:5000/akkoord:v2030.05.05":  "localhost:5000/akkoord:v2031.01.02",
		"ghcr.io/x/akkoord:latest@sha256:abc": "ghcr.io/x/akkoord:v2031.01.02",
	} {
		if got := ImageFor(in, "v2031.01.02"); got != want {
			t.Errorf("%s: %s, want %s", in, got, want)
		}
	}
}

func TestHelperDoesNotTakeOverAManagementHost(t *testing.T) {
	f, h := rig(t, true)
	f.cli("publish", store.UpdateOffer{Installation: "hosts", Tag: "v2031.01.02", Commit: strings.Repeat("a", 40), Manifest: strings.Repeat("b", 64),
		Artifact: strings.Repeat("c", 64), Targets: []string{"app", "disk"}, Expires: time.Now().Add(time.Hour).Unix(), Newer: true})
	f.cli("request", map[string]any{"version": "v2031.01.03"})
	f.registry[repo+":v2031.01.03"] = &fakeImage{id: "sha256:" + strings.Repeat("3", 64), version: "v2031.01.03", healthy: true}
	h.Pass(context.Background())
	st := f.cli("status", map[string]any{})
	if st.Tag != "v2031.01.02" || st.Helper.Problem != "installation" || st.Request != "" {
		t.Fatalf("the management host's offer stays and Beheer says why: %+v %+v", st, st.Helper)
	}
}

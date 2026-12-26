package server

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recovery"
	"github.com/stronk-dev/akkoord/internal/restore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// folderBackupFixture: a server with a band, a recording and media files
// that backed up to a folder; it returns the folder, the key and the
// checksums of its recordings and media folders.
func folderBackupFixture(t *testing.T) (usb string, k dbbackup.Key, recSums, mediaSums map[string]string) {
	t.Helper()
	ctx := context.Background()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	root := t.TempDir()
	rec, media := filepath.Join(root, "rec"), filepath.Join(root, "media")
	usb = filepath.Join(root, "usb")
	os.MkdirAll(usb, 0o700)
	var srv *server
	ts, st := setupWith(t, WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, ""), func(s *server) { srv = s })
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	recordWith(t, a, "Repetitie", mp3('r', 9000), true)
	os.MkdirAll(filepath.Join(media, "sub"), 0o700)
	os.WriteFile(filepath.Join(media, "7.o.jpg"), []byte("fixture-photo-original"), 0o600)
	os.WriteFile(filepath.Join(media, "sub", "8.o.mp4"), bytes.Repeat([]byte("fixture-video "), 50_000), 0o600)
	data, _ := srv.backupPaths()
	os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600)
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	for i := 0; ; i++ {
		var s backupStatus
		want(t, a.do("GET", "/api/admin/backups", nil, &s), 200)
		if s.Folder != nil && !s.Folder.Running && s.Folder.Last != nil {
			break
		}
		if i > 400 {
			t.Fatalf("no folder backup: %+v", s.Folder)
		}
		time.Sleep(25 * time.Millisecond)
	}
	k, err := dbbackup.LoadKey(filepath.Join(data, dbbackup.KeyFile), false)
	if err != nil {
		t.Fatal(err)
	}
	return usb, k, sums(t, rec), sums(t, media)
}

// A fresh server (no band, no account, no machine) offers only a restore at
// /herstel, behind the one-time code it writes next to its database: the backup folder and
// the code from the recovery sheet are checked in a staging folder, then
// "Terugzetten" stops the server and moves the copy into its own place
// (database, keys, recordings and media in their folders; what the first
// start made goes aside). After the start the page shows the result only to
// the browser that asked; everyone else learns the server is in use.
func TestFirstStartRestore(t *testing.T) {
	ctx := context.Background()
	logs := &lockedBuf{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	usb, k, recSums, mediaSums := folderBackupFixture(t)

	// The new host: other folders for recordings and media than the old one.
	root := t.TempDir()
	dbPath := filepath.Join(root, "data", "akkoord.db")
	rec, media := filepath.Join(root, "disk", "opnames"), filepath.Join(root, "disk", "media")
	os.MkdirAll(filepath.Dir(dbPath), 0o700)
	conn, err := dbtest.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	applied := make(chan func() error, 1)
	h := New(conn, WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, ""), WithFirstStart(func(apply func() error) { applied <- apply })).(Handler)
	ts := httptest.NewServer(h)
	closed := false
	stop := func() {
		if !closed {
			ts.Close()
			h.Close()
			conn.Close()
			closed = true
		}
	}
	t.Cleanup(stop)
	os.WriteFile(filepath.Join(root, "data", "provider.key"), []byte("made at the first start\n"), 0o600)

	codeText, _ := os.ReadFile(filepath.Join(root, "data", firstStartCodeFile))
	code := regexp.MustCompile(`^([0-9A-Z]{4}-[0-9A-Z]{4})\n$`).FindStringSubmatch(string(codeText))
	if code == nil || !strings.Contains(logs.String(), "/herstel") || strings.Contains(logs.String(), code[1]) {
		t.Fatalf("first start code %q not in its file or in the log:\n%s", codeText, logs.String())
	}
	jar, _ := cookiejar.New(nil)
	br := &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	page := func(c *http.Client) (int, string) {
		t.Helper()
		res, err := c.Get(ts.URL + "/herstel")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	post := func(c *http.Client, fields map[string]string, file []byte) (int, string) {
		t.Helper()
		var body bytes.Buffer
		w := multipart.NewWriter(&body)
		for k, v := range fields {
			w.WriteField(k, v)
		}
		if file != nil {
			fw, _ := w.CreateFormFile("file", "akkoord-herstel.txt")
			fw.Write(file)
		}
		w.Close()
		req, _ := http.NewRequest("POST", ts.URL+"/herstel", &body)
		req.Header.Set("Content-Type", w.FormDataContentType())
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	phase := func(html string) string {
		m := regexp.MustCompile(`data-herstel="(\w+)"`).FindStringSubmatch(html)
		if m == nil {
			return ""
		}
		return m[1]
	}

	if _, html := page(br); phase(html) != "code" || !strings.Contains(html, "akkoord invite") {
		t.Fatalf("first visit: %s", html)
	}
	// Another site cannot post the form.
	req, _ := http.NewRequest("POST", ts.URL+"/herstel", strings.NewReader("step=code&code="+code[1]))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	if res, _ := http.DefaultClient.Do(req); res.StatusCode != 403 {
		t.Fatal("cross-site post:", res.StatusCode)
	}
	if _, html := post(br, map[string]string{"step": "code", "code": "AAAA-AAAA"}, nil); phase(html) != "code" || !strings.Contains(html, "niet de code") {
		t.Fatalf("wrong code: %s", html)
	}
	// Without the code no step is reachable.
	if _, html := post(br, map[string]string{"step": "check", "folder": usb, "key": recovery.Code(k)}, nil); phase(html) != "code" {
		t.Fatalf("check without the code: %s", html)
	}
	if st, _ := post(br, map[string]string{"step": "code", "code": strings.ToLower(code[1])}, nil); st != http.StatusSeeOther {
		t.Fatal("the code from the log:", st)
	}
	// The code works once: another browser cannot use it again.
	other := &http.Client{CheckRedirect: br.CheckRedirect}
	if _, html := post(other, map[string]string{"step": "code", "code": code[1]}, nil); phase(html) != "locked" {
		t.Fatalf("code used twice: %s", html)
	}
	if _, html := page(br); phase(html) != "source" {
		t.Fatalf("after the code: %s", html)
	}
	check := func(fields map[string]string, file []byte) string {
		t.Helper()
		fields["step"] = "check"
		post(br, fields, file)
		for i := 0; i < 400; i++ {
			_, html := page(br)
			if p := phase(html); p != "staging" {
				return html
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatal("still staging")
		return ""
	}
	for name, c := range map[string]struct {
		fields map[string]string
		file   []byte
		says   string
	}{
		"relative":    {map[string]string{"folder": "usb", "key": recovery.Code(k)}, nil, "volledige pad"},
		"missing":     {map[string]string{"folder": filepath.Join(root, "nope"), "key": recovery.Code(k)}, nil, "bestaat niet"},
		"not backups": {map[string]string{"folder": root, "key": recovery.Code(k)}, nil, "geen back-up van Akkoord"},
		"no key":      {map[string]string{"folder": usb}, nil, "Typ de herstelcode"},
		"typo":        {map[string]string{"folder": usb, "key": strings.Replace(recovery.Code(k), recovery.Code(k)[:1], map[bool]string{true: "B", false: "A"}[recovery.Code(k)[0] == 'A'], 1)}, nil, "verkeerd overgetypt"},
		"other sheet": {map[string]string{"folder": usb, "key": recovery.Code(bytes.Repeat([]byte{7}, 32))}, nil, "ander herstelblad"},
		"bad file":    {map[string]string{"folder": usb}, []byte("-----BEGIN AKKOORD RECOVERY-----\nxx\n-----END AKKOORD RECOVERY-----\n"), "geen geldig herstelbestand"},
	} {
		if html := check(c.fields, c.file); phase(html) != "source" || !strings.Contains(html, c.says) {
			t.Fatalf("%s: %s", name, html)
		}
	}
	if _, err := os.Stat(filepath.Join(root, "data", "akkoord.db")); err != nil {
		t.Fatal("a refused check touched the place:", err)
	}
	html := check(map[string]string{"folder": usb, "key": strings.ToLower(recovery.Code(k))}, nil)
	if phase(html) != "staged" || !strings.Contains(html, "1 band, 1 account<") || !strings.Contains(html, "elk bestand klopt") || regexp.MustCompile(`\d{4}-\d{2}-\d{2}`).MatchString(html) {
		t.Fatalf("staged: %s", html)
	}
	if _, err := os.Stat(filepath.Join(root, "data", restore.StagingName, "akkoord.db")); err != nil {
		t.Fatal("not staged next to the database:", err)
	}
	// Nothing moves before Terugzetten; the server still runs fresh.
	if b, _ := os.ReadFile(filepath.Join(root, "data", "provider.key")); string(b) != "made at the first start\n" {
		t.Fatal("provider.key replaced before Terugzetten")
	}
	post(br, map[string]string{"step": "install"}, nil)
	if _, html := page(br); phase(html) != "installing" || !strings.Contains(html, `http-equiv="refresh"`) {
		t.Fatalf("installing: %s", html)
	}
	var apply func() error
	select {
	case apply = <-applied:
	case <-time.After(5 * time.Second):
		t.Fatal("no restart asked")
	}
	cookies := jar.Cookies(must(url.Parse(ts.URL + "/herstel")))
	stop() // as main does: the server stops and closes the database
	if err := apply(); err != nil {
		t.Fatal(err)
	}

	// The place: the database with the band, the keys, every file in the new
	// host's own folders; the first start's files aside.
	b, a, m, err := restore.Counts(ctx, dbPath)
	if err != nil || b != 1 || a != 1 || m != 0 {
		t.Fatal(b, a, m, err)
	}
	if got := sums(t, rec); !equalSums(got, recSums) {
		t.Fatalf("recordings: %v, want %v", got, recSums)
	}
	if got := sums(t, media); !equalSums(got, mediaSums) {
		t.Fatalf("media: %v, want %v", got, mediaSums)
	}
	if k2, err := dbbackup.LoadKey(filepath.Join(root, "data", dbbackup.KeyFile), false); err != nil || !bytes.Equal(k2, k) {
		t.Fatal("backup.key not in place", err)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "data", "provider.key")); string(b) != "provider-secret-fixture\n" {
		t.Fatalf("provider.key: %q", b)
	}
	moved, _ := filepath.Glob(filepath.Join(root, "data", "replaced-*", "provider.key"))
	if len(moved) != 1 {
		t.Fatal("the first start's provider.key was not moved aside")
	}
	if _, err := os.Stat(filepath.Join(root, "data", restore.StagingName)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the staging folder stayed")
	}

	// The start after: the result for this browser only.
	logs2 := &lockedBuf{}
	slog.SetDefault(slog.New(slog.NewTextHandler(logs2, &slog.HandlerOptions{Level: slog.LevelDebug})))
	conn2, err := dbtest.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn2.Close() })
	h2 := New(conn2, WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, ""), WithFirstStart(func(func() error) {})).(Handler)
	ts2 := httptest.NewServer(h2)
	t.Cleanup(func() { ts2.Close(); h2.Close() })
	if strings.Contains(logs2.String(), "first start: this server has no band") {
		t.Fatal("a restored server logs a first start code")
	}
	if !strings.Contains(logs2.String(), "restored from a backup into place") {
		t.Fatal("the restore is not in the log")
	}
	jar2, _ := cookiejar.New(nil)
	jar2.SetCookies(must(url.Parse(ts2.URL+"/herstel")), cookies)
	res, _ := (&http.Client{Jar: jar2}).Get(ts2.URL + "/herstel")
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if phase(string(body)) != "done" || !strings.Contains(string(body), "Akkoord is hersteld") {
		t.Fatalf("done: %s", body)
	}
	res, _ = http.Get(ts2.URL + "/herstel")
	body, _ = io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 404 || phase(string(body)) != "inuse" || strings.Contains(string(body), "Wolven") {
		t.Fatalf("someone else: %d %s", res.StatusCode, body)
	}
	st2 := &store.Store{DB: conn2}
	if log, _ := st2.AdminLog(ctx, 5); len(log) == 0 || log[0].Action != "restored into place" {
		t.Fatalf("audit: %+v", log)
	}

	// The old host may still be running against the same folder: nothing
	// is backed up until an admin says this is now the server.
	app := h2.jobs.s
	if p := app.backupState(ctx).Restored; p == nil || p.Snapshot == "" || p.Taken == 0 {
		t.Fatalf("backups not paused after the restore: %+v", p)
	}
	if _, err := app.destOnceKind(ctx, kindFolder); !errors.Is(err, errBackupRestored) {
		t.Fatal("a folder backup ran while paused:", err)
	}
	if _, err := app.destOnceKind(ctx, kindMachine); !errors.Is(err, errBackupRestored) {
		t.Fatal("a machine backup ran while paused:", err)
	}
	if err := st2.ConfirmRestored(ctx, store.CLI); err != nil {
		t.Fatal(err)
	}
	if app.backupState(ctx).Restored != nil {
		t.Fatal("still paused after the confirmation")
	}
	if _, err := app.destOnceKind(ctx, kindFolder); err != nil {
		t.Fatal("folder backup after the confirmation:", err)
	}
	if log, _ := st2.AdminLog(ctx, 5); len(log) == 0 || log[0].Action != "backups resumed after restore" {
		t.Fatalf("audit: %+v", log)
	}
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func equalSums(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

// Into place never overwrites a server in use: a database with a band, or
// files in its recordings folder, refuse before anything is written.
func TestRestoreInPlaceRefusesUsedPlace(t *testing.T) {
	ctx := context.Background()
	usb, k, _, _ := folderBackupFixture(t)
	root := t.TempDir()
	p, _ := restore.NewPlace(filepath.Join(root, "akkoord.db"), "", "")
	os.MkdirAll(p.Recordings, 0o700)
	os.WriteFile(filepath.Join(p.Recordings, "3.webm"), []byte("a take of this server"), 0o600)
	if _, err := p.Check(ctx); !errors.Is(err, restore.ErrInUse) || !strings.Contains(err.Error(), "3.webm") {
		t.Fatal(err)
	}
	// Staged anyway (as a stale page might), Install checks again.
	os.Remove(filepath.Join(p.Recordings, "3.webm"))
	st, err := restore.Stage(ctx, p, restore.Source{Folder: usb, Key: k}, db.Latest(), nil)
	if err != nil {
		t.Fatal(err)
	}
	conn, _ := dbtest.Open(ctx, p.DB)
	(&store.Store{DB: conn}).CreateWorkspace(ctx, "Eigen band")
	conn.Close()
	if _, err := st.Install(ctx, time.Now()); !errors.Is(err, restore.ErrInUse) {
		t.Fatal("installed over a band:", err)
	}
	if b, _, _, _ := restore.Counts(ctx, p.DB); b != 1 {
		t.Fatal("the place changed")
	}
}

// After a restore onto another host the app listens elsewhere. It has the
// same machine CA, so a linked machine re-pointed with the AKP1 code (no
// secret) reaches it again with its own identity and duties; Beheer lists
// it until it did. A code for another app is refused by the machine.
func TestRepointAfterRestore(t *testing.T) {
	ctx := context.Background()
	r := machineSetup(t)
	dir := t.TempDir()
	join := filepath.Join(t.TempDir(), "join")
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.JoinFile = join })
	id := <-enrolled
	r.until("kelder heartbeats", func() bool { m, _ := r.st.MachineByID(ctx, id); return m.Seen > 0 })
	// zolder runs in Docker: its code comes from AKKOORD_MACHINE_CODE.
	zdir := t.TempDir()
	stopZolder, zenrolled := r.startWith(r.code("zolder"), zdir, nil)
	zid := <-zenrolled
	r.until("zolder heartbeats", func() bool { m, _ := r.st.MachineByID(ctx, zid); return m.Seen > 0 })

	// The restore: the old app's database on a new host (another port).
	copyPath := filepath.Join(t.TempDir(), "restored.db")
	if _, err := r.st.DB.ExecContext(ctx, `VACUUM INTO ?`, copyPath); err != nil {
		t.Fatal(err)
	}
	conn, err := dbtest.Open(ctx, copyPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	moved := time.Now().Unix()
	h := New(conn, WithMachines([]netip.AddrPort{netip.MustParseAddrPort("127.0.0.1:0")})).(Handler)
	t.Cleanup(func() { h.Close() })
	app := h.jobs.s
	st := &store.Store{DB: conn}
	view := app.repointView(ctx)
	if view == nil {
		t.Fatal("no re-point step after the listener moved")
	}
	waiting := view["waiting"].([]map[string]any)
	if len(waiting) != 2 || waiting[0]["name"] == waiting[1]["name"] {
		t.Fatalf("waiting: %+v", waiting)
	}
	code, err := RepointCode(ctx, st)
	if err != nil || code != view["code"] || !strings.HasPrefix(code, "AKP1-") {
		t.Fatal(code, err)
	}
	rp, err := machine.ParseRepoint(code)
	if err != nil || rp.Addrs[0] != app.machines.addrs[0] {
		t.Fatal(rp, err)
	}

	// A code with another CA is refused; the link stays as it was.
	other := rp
	other.CA[0] ^= 1
	if _, _, err := machine.RepointState(dir, other); !errors.Is(err, machine.ErrOtherApp) {
		t.Fatal("other app's code:", err)
	}
	// The code in the machine's join file (as make machine CODE=… writes
	// it): the running machine takes it, keeps its identity and removes the
	// file.
	os.WriteFile(join, []byte(strings.ToLower(code)+"\n"), 0o600)
	r.until("kelder reaches the restored app; zolder still waits", func() bool {
		m, err := st.MachineByID(ctx, id)
		v := app.repointView(ctx)
		if err != nil || m.Seen < moved || v == nil {
			return false
		}
		w := v["waiting"].([]map[string]any)
		return len(w) == 1 && w[0]["name"] == "zolder"
	})
	// zolder: the AKP1 code in its environment and a restart.
	stopZolder()
	r.startWith(code, zdir, nil)
	r.until("zolder reaches the restored app after a restart with the code in its environment, and the step goes", func() bool {
		m, err := st.MachineByID(ctx, zid)
		return err == nil && m.Seen >= moved && app.repointView(ctx) == nil
	})
	if _, err := os.Stat(join); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the join file stayed")
	}
	if !strings.Contains(r.logs.String(), "machine re-pointed at the app's new listener") {
		t.Fatal("no re-point in the machine's log")
	}
	if at, err := machine.ReachApp(ctx, dir); err != nil || at != rp.Addrs[0].String() {
		t.Fatal("reach:", at, err)
	}
	if _, changed, _ := machine.RepointState(dir, rp); changed {
		t.Fatal("re-pointing twice changed the link")
	}
}

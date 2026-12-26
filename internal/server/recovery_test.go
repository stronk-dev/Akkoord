package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recovery"
)

// The recovery sheet (E20, DESIGN §9 "The recovery sheet"): with a folder
// backup running, Basis waits for the sheet; the server serves the bundle
// of every key file outside the database to a fresh admin session only;
// a wrong check code is refused; the right one confirms, Basis turns green
// and the sheet is never served again. After losing the server, the
// recovery file (or the typed code) and the backup folder bring back the
// database, every file and every key, and the restored server still
// accepts the signed media links the old one handed out. No secret reaches
// the log, the admin log or the settings export.
func TestRecoverySheet(t *testing.T) {
	ctx := context.Background()
	logs := &lockedBuf{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })

	const origin = "https://media.example"
	root := t.TempDir()
	rec, media, usb := filepath.Join(root, "rec"), filepath.Join(root, "media"), filepath.Join(root, "usb")
	os.MkdirAll(usb, 0o700)
	var srv *server
	ts, st := setupWith(t, WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, origin), func(s *server) { srv = s })
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	photo := upload(t, a, "n2026-12-12_avond_0", "k1", photoJPEG(t, 320, 200, 1), nil)
	link := photo.Src["display"]
	if link == "" {
		for _, v := range photo.Src {
			link = v
		}
	}
	if !strings.HasPrefix(link, origin+"/m/") {
		t.Fatalf("no signed media link: %v", photo.Src)
	}
	fetch := func(base, link string) (int, []byte) {
		t.Helper()
		u, _ := url.Parse(link)
		res, err := http.Get(base + u.RequestURI())
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, b
	}
	code, shown := fetch(ts.URL, link)
	if code != 200 || len(shown) == 0 {
		t.Fatal("signed link before", code)
	}
	data, _ := srv.backupPaths()
	os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600)

	health := func() (configured, sheet bool, need string) {
		t.Helper()
		var h struct {
			Backup struct {
				Configured bool
				Recovery   bool
			}
		}
		want(t, a.do("GET", "/api/admin/health", nil, &h), 200)
		return h.Backup.Configured, h.Backup.Recovery, srv.backupTruth(ctx).need()
	}
	wait := func() backupStatus {
		t.Helper()
		var b backupStatus
		for i := 0; i < 400; i++ {
			b = backupStatus{}
			want(t, a.do("GET", "/api/admin/backups", nil, &b), 200)
			if b.Folder != nil && !b.Folder.Running && b.Folder.Good > 0 {
				return b
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("no folder backup: %+v", b.Folder)
		return b
	}
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	b := wait()
	if b.Recovery.ConfirmedAt != 0 || b.Recovery.KeyID == "" || b.Recovery.Changed {
		t.Fatalf("recovery before: %+v", b.Recovery)
	}
	for _, n := range []string{"backup.key", "provider.key", "media/.urlkey"} {
		if !strings.Contains(strings.Join(b.Recovery.Files, " "), n) {
			t.Fatalf("the bundle lacks %s: %v", n, b.Recovery.Files)
		}
	}
	// A recent backup, but no sheet: Basis, Overzicht and the hand-over wait.
	if c, sheet, need := health(); !c || sheet || need != "sheet" {
		t.Fatal("before the sheet:", c, sheet, need)
	}
	var ov struct {
		Attention struct {
			NoSheet bool `json:"no_sheet"`
		} `json:"attention"`
	}
	want(t, a.do("GET", "/api/admin", nil, &ov), 200)
	if !ov.Attention.NoSheet {
		t.Fatal("Overzicht does not ask for the sheet")
	}

	// Confirming before the sheet was shown, and showing it to a session
	// that has not proved a credential lately, are refused.
	var why struct{ Reason string }
	want(t, a.do("POST", "/api/admin/backups/recovery", map[string]any{"check": "AAA-AAA"}, &why), 409)
	if why.Reason != "not_served" {
		t.Fatal(why)
	}
	st.DB.Exec(`UPDATE accounts SET password_hash = 'x' WHERE id = (SELECT account_id FROM sessions LIMIT 1)`)
	stale(t, st)
	var re struct{ Reauth bool }
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, &re), 403)
	if !re.Reauth {
		t.Fatal("no reauth asked")
	}
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)

	var sheet struct {
		KeyID   string `json:"key_id"`
		Created int64
		Files   []string
		Code    string
		Check   string
		Armor   string
	}
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, &sheet), 200)
	keyRaw, _ := os.ReadFile(filepath.Join(data, dbbackup.KeyFile))
	urlKey, _ := os.ReadFile(filepath.Join(media, ".urlkey"))
	k, err := recovery.ParseCode(sheet.Code)
	if err != nil || base64.StdEncoding.EncodeToString(k) != strings.TrimSpace(string(keyRaw)) || sheet.KeyID != k.ID() || sheet.Check == "" {
		t.Fatalf("the code on the sheet is not backup.key: %v", err)
	}
	bundle, err := recovery.Parse([]byte("Herstelbestand\n\n" + sheet.Armor))
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string][]byte{"backup.key": keyRaw, "provider.key": []byte("provider-secret-fixture\n"), "media/.urlkey": urlKey} {
		found := false
		for _, f := range bundle.Files {
			found = found || f.Name == name && bytes.Equal(f.Data, want)
		}
		if !found || len(want) == 0 {
			t.Fatalf("bundle: %s missing or different", name)
		}
	}
	// Shown again before confirming (printing and saving are two looks).
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, nil), 200)

	want(t, a.do("POST", "/api/admin/backups/recovery", map[string]any{"check": "AAA-AAA"}, &why), 400)
	if why.Reason != "wrong_check" {
		t.Fatal(why)
	}
	if _, sheetOK, _ := health(); sheetOK {
		t.Fatal("a wrong check code confirmed the sheet")
	}
	typed := strings.ToLower(strings.ReplaceAll(sheet.Check, "-", " "))
	var conf struct{ Status backupStatus }
	want(t, a.do("POST", "/api/admin/backups/recovery", map[string]any{"check": typed}, &conf), 200)
	if conf.Status.Recovery.ConfirmedAt == 0 || conf.Status.Recovery.By != "Anna" {
		t.Fatalf("confirmed: %+v", conf.Status.Recovery)
	}
	if c, sheetOK, need := health(); !c || !sheetOK || need != "" {
		t.Fatal("after the sheet:", c, sheetOK, need)
	}
	// Never served again; confirming again changes nothing.
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, &why), 410)
	if why.Reason != "confirmed" {
		t.Fatal(why)
	}
	want(t, a.do("POST", "/api/admin/backups/recovery", map[string]any{"check": typed}, nil), 409)
	_, body, _ := a.raw("GET", "/api/admin/backups", nil, nil)
	_, export, _ := a.raw("GET", "/api/admin/settings-export", nil, nil)
	var audit strings.Builder
	rows, _ := st.DB.Query(`SELECT action || ' ' || target || ' ' || detail FROM admin_log`)
	for rows.Next() {
		var l string
		rows.Scan(&l)
		audit.WriteString(l + "\n")
	}
	rows.Close()
	if !strings.Contains(audit.String(), "recovery sheet confirmed") {
		t.Fatalf("admin log: %s", audit.String())
	}

	// A fresh folder backup carries the media link key too.
	want(t, a.do("POST", "/api/admin/backups/folder/run", map[string]any{}, nil), 202)
	time.Sleep(50 * time.Millisecond)
	wait()

	// The server is lost. The recovery file and the folder bring it back.
	file := filepath.Join(t.TempDir(), "akkoord-herstel.txt")
	os.WriteFile(file, []byte("Akkoord · herstelbestand\n"+sheet.Armor), 0o600)
	fk, fb, err := recovery.KeyFrom(file)
	if err != nil || fb == nil || !bytes.Equal(fk, k) {
		t.Fatal("key from the recovery file", err)
	}
	to := filepath.Join(t.TempDir(), "new")
	if _, err := backupdir.Restore(ctx, usb, fk, "", to, db.Latest()); err != nil {
		t.Fatal(err)
	}
	if _, err := recovery.Install(*fb, to); err != nil {
		t.Fatal("installing the bundle next to the restored files:", err)
	}
	for name, want := range map[string][]byte{"backup.key": keyRaw, "provider.key": []byte("provider-secret-fixture\n"), "media/.urlkey": urlKey} {
		if got, _ := os.ReadFile(filepath.Join(to, filepath.FromSlash(name))); !bytes.Equal(got, want) {
			t.Fatalf("%s not restored", name)
		}
	}
	// The typed code opens the same folder.
	to2 := filepath.Join(t.TempDir(), "typed")
	if _, err := backupdir.Restore(ctx, usb, k, "", to2, db.Latest()); err != nil {
		t.Fatal("restore with the typed code:", err)
	}
	if got, _ := os.ReadFile(filepath.Join(to2, "media", ".urlkey")); !bytes.Equal(got, urlKey) {
		t.Fatal("the snapshot lacks the media link key")
	}

	// The restored server accepts the old signed link; without the media
	// link key it would not.
	serve := func(dir string) string {
		t.Helper()
		conn, err := dbtest.Open(ctx, filepath.Join(dir, dbbackup.DBName))
		if err != nil {
			t.Fatal(err)
		}
		h := New(conn, WithRecordings(filepath.Join(dir, "recordings"), 1<<30), WithMedia(filepath.Join(dir, "media"), 1<<30, 0, origin))
		ts2 := httptest.NewServer(h)
		t.Cleanup(func() { ts2.Close(); h.(Handler).Close(); conn.Close() })
		return ts2.URL
	}
	if code, got := fetch(serve(to), link); code != 200 || !bytes.Equal(got, shown) {
		t.Fatal("the restored server refuses the old media link", code)
	}
	os.Remove(filepath.Join(to2, "media", ".urlkey"))
	if code, _ := fetch(serve(to2), link); code != 404 {
		t.Fatal("control: a server without the media link key accepted the link", code)
	}

	// No secret anywhere it does not belong.
	code64 := strings.ReplaceAll(sheet.Code, "-", "")
	secrets := map[string]string{"backup.key": strings.TrimSpace(string(keyRaw)), "code": sheet.Code, "code digits": code64, "check": sheet.Check,
		"provider.key": "provider-secret", "url key": base64.StdEncoding.EncodeToString(urlKey), "armor": strings.Split(sheet.Armor, "\n")[1]}
	for where, text := range map[string]string{"log": logs.String(), "admin log": audit.String(), "backup status": string(body), "settings export": string(export)} {
		for what, s := range secrets {
			if strings.Contains(text, s) {
				t.Fatalf("%s holds %s", where, what)
			}
		}
	}
}

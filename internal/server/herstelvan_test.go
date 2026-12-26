package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recovery"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/recstore/s3fake"
	"github.com/stronk-dev/akkoord/internal/restore"
)

// storeCopy lists what a folder backup holds as store keys: the newest
// snapshot under its akb- key and every file under backupdir.ObjectKey.
func storeCopy(t *testing.T, usb string, k dbbackup.Key) map[string]string {
	t.Helper()
	snaps, err := backupdir.Snapshots(usb)
	if err != nil || len(snaps) == 0 {
		t.Fatal("no snapshot", err)
	}
	out := map[string]string{snaps[0].Key: backupdir.SnapshotPath(usb, snaps[0].Key)}
	f, _ := os.Open(backupdir.SnapshotPath(usb, snaps[0].Key))
	m, err := dbbackup.Restore(f, k, t.TempDir())
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range m.Objects {
		out[backupdir.ObjectKey(o.ID)] = backupdir.ObjectPath(usb, o.ID)
	}
	return out
}

// freshHerstel is a fresh server with the first start page; it returns the
// browser (past the one-time code), the page helpers and the server.
type herstelPage struct {
	t     *testing.T
	ts    *httptest.Server
	br    *http.Client
	logs  *lockedBuf
	root  string
	app   *server
	rec   string
	media string
}

func freshHerstel(t *testing.T, opts ...Option) *herstelPage {
	t.Helper()
	ctx := context.Background()
	logs := &lockedBuf{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	root := t.TempDir()
	dbPath := filepath.Join(root, "data", "akkoord.db")
	rec, media := filepath.Join(root, "disk", "opnames"), filepath.Join(root, "disk", "media")
	os.MkdirAll(filepath.Dir(dbPath), 0o700)
	conn, err := dbtest.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	var app *server
	opts = append([]Option{WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, ""), WithFirstStart(func(func() error) {}), func(s *server) { app = s }}, opts...)
	h := New(conn, opts...).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close(); conn.Close() })
	codeText, _ := os.ReadFile(filepath.Join(root, "data", firstStartCodeFile))
	jar, _ := cookiejar.New(nil)
	p := &herstelPage{t: t, ts: ts, logs: logs, root: root, app: app, rec: rec, media: media,
		br: &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if st, _ := p.post(map[string]string{"step": "code", "code": strings.TrimSpace(string(codeText))}); st != http.StatusSeeOther {
		t.Fatal("first start code:", st)
	}
	return p
}

func (p *herstelPage) page() string {
	p.t.Helper()
	res, err := p.br.Get(p.ts.URL + "/herstel")
	if err != nil {
		p.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return string(b)
}

func (p *herstelPage) post(fields map[string]string) (int, string) {
	p.t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	for k, v := range fields {
		w.WriteField(k, v)
	}
	w.Close()
	req, _ := http.NewRequest("POST", p.ts.URL+"/herstel", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	res, err := p.br.Do(req)
	if err != nil {
		p.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func herstelPhase(html string) string {
	m := regexp.MustCompile(`data-herstel="(\w+)"`).FindStringSubmatch(html)
	if m == nil {
		return ""
	}
	return m[1]
}

// check posts the check step and waits while it stages.
func (p *herstelPage) check(fields map[string]string) string {
	p.t.Helper()
	fields["step"] = "check"
	p.post(fields)
	for range 800 {
		html := p.page()
		if herstelPhase(html) != "staging" {
			return html
		}
		time.Sleep(25 * time.Millisecond)
	}
	p.t.Fatal("still staging")
	return ""
}

// M34 (leader 25 Dec, "Herstel direct van daar"): a fresh server restores
// straight from the bucket's akkoord/backups/ prefix. The admin types the
// address, bucket and keys once; nothing is written to the bucket, the
// keys are never shown again or logged, and the staged copy is the same as
// from a folder.
func TestHerstelFromS3(t *testing.T) {
	ctx := context.Background()
	usb, k, _, _ := folderBackupFixture(t)
	bucketDir := t.TempDir()
	fake, err := s3fake.Start(bucketDir, "e2e")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { fake.Close() })
	const access, secret = "AKIDHERSTELFIXTURE", "herstel-secret-fixture-9f3a"
	c, err := recstore.NewS3(recstore.Config{Endpoint: fake.URL, Bucket: fake.Bucket, Region: "garage", Access: access, Secret: secret})
	if err != nil {
		t.Fatal(err)
	}
	bk := c.Backups()
	put := func(key string, b []byte) {
		sum := sha256.Sum256(b)
		if err := bk.Put(ctx, key, bytes.NewReader(b), int64(len(b)), hex.EncodeToString(sum[:])); err != nil {
			t.Fatal(key, err)
		}
	}
	p := freshHerstel(t)
	// Before anything is in the bucket: an empty prefix says so.
	p.post(map[string]string{"step": "from", "from": "s3"})
	if html := p.page(); herstelPhase(html) != "source" || !strings.Contains(html, `data-source="s3"`) || !strings.Contains(html, `name="secret"`) {
		t.Fatalf("S3 form: %s", html)
	}
	s3 := func(extra map[string]string) map[string]string {
		f := map[string]string{"endpoint": fake.URL, "region": "garage", "bucket": fake.Bucket, "access": access, "secret": secret, "key": recovery.Code(k)}
		for a, b := range extra {
			f[a] = b
		}
		return f
	}
	if html := p.check(s3(nil)); herstelPhase(html) != "source" || !strings.Contains(html, "In deze bucket staat geen back-up") {
		t.Fatalf("empty bucket: %s", html)
	}
	for key, path := range storeCopy(t, usb, k) {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		put(key, b)
	}
	put(backupdir.StoreMarker, []byte(k.ID()+"\n"))
	before := bucketFiles(t, bucketDir)
	for name, c := range map[string]struct {
		fields map[string]string
		says   string
	}{
		"not https":   {s3(map[string]string{"endpoint": "ftp://example.com"}), "Controleer het adres"},
		"no keys":     {s3(map[string]string{"access": "", "secret": ""}), "Controleer het adres"},
		"other sheet": {s3(map[string]string{"key": recovery.Code(bytes.Repeat([]byte{7}, 32))}), "ander herstelblad"},
	} {
		if html := p.check(c.fields); herstelPhase(html) != "source" || !strings.Contains(html, c.says) {
			t.Fatalf("%s: %s", name, html)
		}
	}
	html := p.check(s3(nil))
	if herstelPhase(html) != "staged" || !strings.Contains(html, "1 band, 1 account<") || !strings.Contains(html, "elk bestand klopt") {
		t.Fatalf("staged from S3: %s", html)
	}
	if _, err := os.Stat(filepath.Join(p.root, "data", restore.StagingName, "akkoord.db")); err != nil {
		t.Fatal("not staged:", err)
	}
	// Read only: the bucket holds what it held.
	if after := bucketFiles(t, bucketDir); !equalSums(before, after) {
		t.Fatalf("the bucket changed: %v → %v", before, after)
	}
	// The keys: never on the page again, never in the log.
	for _, s := range []string{p.page(), p.logs.String()} {
		if strings.Contains(s, secret) || strings.Contains(s, access) {
			t.Fatal("an S3 key leaked into the page or the log")
		}
	}
	// "Andere back-up kiezen" goes back to the S3 form with the address,
	// never the keys.
	p.post(map[string]string{"step": "again"})
	if html := p.page(); !strings.Contains(html, `data-source="s3"`) || !strings.Contains(html, fake.URL) || strings.Contains(html, access) {
		t.Fatalf("again: %s", html)
	}
}

func bucketFiles(t *testing.T, dir string) map[string]string {
	t.Helper()
	return sums(t, dir)
}

// A copy of the bucket's prefix or a machine's backups/ folder on a disk
// is a source too: /herstel used to refuse it for want of a folder marker.
func TestHerstelFromCopiedStore(t *testing.T) {
	usb, k, _, _ := folderBackupFixture(t)
	copyDir := t.TempDir()
	for key, path := range storeCopy(t, usb, k) {
		b, _ := os.ReadFile(path)
		os.WriteFile(filepath.Join(copyDir, key+".object"), b, 0o600)
	}
	p := freshHerstel(t)
	if html := p.check(map[string]string{"folder": t.TempDir(), "key": recovery.Code(k)}); !strings.Contains(html, "geen back-up van Akkoord") {
		t.Fatalf("an empty folder is still no backup: %s", html)
	}
	if html := p.check(map[string]string{"folder": copyDir, "key": recovery.Code(k)}); herstelPhase(html) != "staged" {
		t.Fatalf("copied machine folder: %s", html)
	}
}

// A damaged newest snapshot is skipped for the one before it, and the page
// says so; a named damaged snapshot is still refused (CLI, Hersteltest).
func TestHerstelSkipsDamagedNewest(t *testing.T) {
	usb, k, _, _ := folderBackupFixture(t)
	copyDir := t.TempDir()
	var good string
	for key, path := range storeCopy(t, usb, k) {
		b, _ := os.ReadFile(path)
		os.WriteFile(filepath.Join(copyDir, key+".object"), b, 0o600)
		if strings.HasPrefix(key, "akb-") {
			good = string(b)
		}
	}
	bad := []byte(good)
	bad[len(bad)/2] ^= 0xff
	os.WriteFile(filepath.Join(copyDir, "akb-29991231T000000Z-zzzzzzzz.object"), bad, 0o600)
	p := freshHerstel(t)
	html := p.check(map[string]string{"folder": copyDir, "key": recovery.Code(k)})
	if herstelPhase(html) != "staged" || !strings.Contains(html, "De nieuwste back-up was beschadigd") {
		t.Fatalf("damaged newest not skipped: %s", html)
	}
}

// M35: a fresh server restores from a machine with the duty Backups. The
// page shows an AKR1 code for its own machine listener; the machine sends
// its sealed backups over it, only what the restore asks for, and hears
// when it is done. The code opens nothing else.
func TestHerstelFromMachine(t *testing.T) {
	ctx := t.Context()
	usb, k, _, _ := folderBackupFixture(t)
	pool := t.TempDir()
	// As a machine's store keeps them: each behind its vaultdisk header.
	for key, path := range storeCopy(t, usb, k) {
		b, _ := os.ReadFile(path)
		sum := sha256.Sum256(b)
		h := append([]byte("AKVAULT1"), binary.BigEndian.AppendUint64(nil, uint64(len(b)))...)
		os.WriteFile(filepath.Join(pool, key+".object"), append(append(h, sum[:]...), b...), 0o600)
	}
	p := freshHerstel(t, WithMachines([]netip.AddrPort{netip.MustParseAddrPort("127.0.0.1:0")}))
	p.post(map[string]string{"step": "from", "from": "machine"})
	html := p.page()
	m := regexp.MustCompile(`akkoord machine send-backups -code (AKR1-[A-Z2-7-]+)`).FindStringSubmatch(html)
	if m == nil || !strings.Contains(html, "data-machine-wait") || !strings.Contains(html, `http-equiv="refresh"`) || strings.Contains(html, `name="key"`) {
		t.Fatalf("machine step: %s", html)
	}
	code := m[1]
	// Checking before the machine is there says so.
	if html := p.check(map[string]string{"key": recovery.Code(k)}); !strings.Contains(html, "nog niet gemeld") {
		t.Fatalf("no machine yet: %s", html)
	}
	// A code that is not the page's opens nothing.
	other, _ := machine.NewRestore(p.app.st.MachineCodeAddrs(ctx), machine.Fingerprint(p.app.machines.ca.Cert))
	var out bytes.Buffer
	if err := machine.SendBackups(ctx, other.String(), pool, &out); err == nil || !strings.Contains(err.Error(), "refused") {
		t.Fatal("another code:", err, out.String())
	}
	done := make(chan error, 1)
	var sent lockedBuf
	go func() { done <- machine.SendBackups(ctx, code, pool, &sent) }()
	for i := 0; ; i++ {
		if html := p.page(); strings.Contains(html, "data-machine-here") {
			if !strings.Contains(html, "1 back-up in zijn map") || !strings.Contains(html, `name="key"`) {
				t.Fatalf("machine here: %s", html)
			}
			break
		}
		if i > 200 {
			t.Fatal("the machine never checked in:", sent.String())
		}
		time.Sleep(25 * time.Millisecond)
	}
	if html := p.check(map[string]string{"key": recovery.Code(k)}); herstelPhase(html) != "staged" || !strings.Contains(html, "elk bestand klopt") {
		t.Fatalf("staged from the machine: %s\n%s", html, sent.String())
	}
	select {
	case err := <-done:
		if err != nil || !strings.Contains(sent.String(), "done") {
			t.Fatal("send-backups:", err, sent.String())
		}
	case <-time.After(30 * time.Second):
		t.Fatal("send-backups did not hear done")
	}
	if strings.Contains(p.page(), code) || strings.Contains(p.logs.String(), code) || strings.Contains(sent.String(), code) {
		t.Fatal("the spent code is still shown, or logged")
	}
	// The spent code opens the lane no more.
	if err := machine.SendBackups(ctx, code, pool, io.Discard); err == nil {
		t.Fatal("a spent code was taken again")
	}
}

// The machine's folder finder takes the same flags as the machine.
func TestBackupsFolderFinder(t *testing.T) {
	store := t.TempDir()
	os.MkdirAll(filepath.Join(store, "backups"), 0o700)
	if _, err := machine.BackupsFolder("", store, nil); err == nil {
		t.Fatal("an empty backups folder was taken")
	}
	os.WriteFile(filepath.Join(store, "backups", "akb-20261224T120000Z-abcdefgh.object"), []byte("x"), 0o600)
	if got, err := machine.BackupsFolder("", store, nil); err != nil || got != filepath.Join(store, "backups") {
		t.Fatal(got, err)
	}
	space := t.TempDir()
	os.MkdirAll(filepath.Join(space, "akkoord", "backups"), 0o700)
	os.WriteFile(filepath.Join(space, "akkoord", "backups", "akb-20261224T120000Z-abcdefgh.object"), []byte("x"), 0o600)
	if got, err := machine.BackupsFolder("", "", []string{"", space}); err != nil || got != filepath.Join(space, "akkoord", "backups") {
		t.Fatal(got, err)
	}
}

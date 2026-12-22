package server

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

// adminCardView is the part of GET /api/admin/card the tests read.
type adminCardView struct {
	State   string   `json:"state"`
	Changed []string `json:"changed"`
	Missing []string `json:"missing"`
	Checked *struct {
		At int64  `json:"at"`
		By string `json:"by"`
	} `json:"checked"`
	Fields []struct {
		Key   string `json:"key"`
		Value string `json:"value"`
		At    int64  `json:"at"`
		By    string `json:"by"`
	} `json:"fields"`
	Machines []struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		New    bool   `json:"new"`
		Owner  struct{ Value, By string }
		Access struct{ Value, By string }
	} `json:"machines"`
	Facts struct {
		PublicURL string `json:"public_url"`
		DataDir   string `json:"data_dir"`
		Backup    struct {
			Folder  string `json:"folder"`
			Machine string `json:"machine"`
			Last    int64  `json:"last"`
		} `json:"backup"`
		RestoreTest *struct {
			At    int64  `json:"at"`
			OK    bool   `json:"ok"`
			Where string `json:"where"`
		} `json:"restore_test"`
		Sheet *struct {
			At int64  `json:"at"`
			By string `json:"by"`
		} `json:"sheet"`
		Listen  []string `json:"listen"`
		Admins  []string `json:"admins"`
		Updates struct {
			Managed bool `json:"managed"`
		} `json:"updates"`
	} `json:"facts"`
}

func (c adminCardView) field(k string) string {
	for _, f := range c.Fields {
		if f.Key == k {
			return f.Value
		}
	}
	return "?"
}

// The second admin's card (E49, DESIGN §6.4 "Beheerderskaart"): what lives
// outside the database, for whoever takes the server over. The server's own
// facts (backups, the last Hersteltest, the recovery sheet, machines, the
// machine listener, the admins) are derived on every read; what only a
// person knows is typed by an admin, kept with who and when, refused when it
// looks like a secret, and never overwritten from a stale page. A check
// confirms the whole card; a new machine, a new admin or 180 days make it
// unchecked again, and the hand-over list says so. Neither the card nor the
// settings export ever holds a key, a recovery code or a password.
func TestAdminCard(t *testing.T) {
	ctx := context.Background()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	clock, skip := skipClock()
	root := t.TempDir()
	rec, media, usb := filepath.Join(root, "rec"), filepath.Join(root, "media"), filepath.Join(root, "usb")
	os.MkdirAll(usb, 0o700)
	var srv *server
	ts, st := setupWith(t, clock, WithRecordings(rec, 1<<30), WithMedia(media, 1<<30, 0, "https://media.example"), func(s *server) { srv = s })
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	data, _ := srv.backupPaths()
	os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture-91c4f0aa77\n"), 0o600)
	st.DB.Exec(`INSERT INTO server_settings(key, value) VALUES ('mail_password', 'smtp-secret-fixture-5521')`)

	get := func(c *client) adminCardView {
		t.Helper()
		var v adminCardView
		want(t, c.do("GET", "/api/admin/card", nil, &v), 200)
		return v
	}
	handover := func() bool {
		t.Helper()
		var l struct {
			Checks []struct {
				Key string
				OK  bool
			}
		}
		want(t, a.do("GET", "/api/admin/lifecycle", nil, &l), 200)
		for _, c := range l.Checks {
			if c.Key == "card" {
				return c.OK
			}
		}
		t.Fatal("the hand-over checks have no card item")
		return false
	}

	// Only admins.
	want(t, b.do("GET", "/api/admin/card", nil, nil), 404)
	want(t, b.do("PUT", "/api/admin/card", map[string]any{"fields": map[string]any{}}, nil), 404)

	// A folder backup, its recovery sheet confirmed and a Hersteltest.
	waitFolder := func(why string, done func(backupStatus) bool) backupStatus {
		t.Helper()
		var s backupStatus
		for i := 0; i < 400; i++ {
			s = backupStatus{}
			want(t, a.do("GET", "/api/admin/backups", nil, &s), 200)
			if s.Folder != nil && done(s) {
				return s
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("%s: %+v", why, s.Folder)
		return s
	}
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	waitFolder("first backup", func(s backupStatus) bool { return !s.Folder.Running && s.Folder.Good > 0 })
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)
	var sheet struct{ Code, Check string }
	want(t, a.do("GET", "/api/admin/backups/recovery", nil, &sheet), 200)
	want(t, a.do("POST", "/api/admin/backups/recovery", map[string]any{"check": sheet.Check}, nil), 200)
	want(t, a.do("POST", "/api/admin/backups/folder/check", map[string]any{}, nil), 202)
	waitFolder("Hersteltest", func(s backupStatus) bool { return !s.Folder.Checking && s.Folder.Check != nil })
	// A linked machine (enrolment is machinelink's business).
	st.DB.Exec(`INSERT INTO machines(id, name, created_at, seen_at) VALUES ('m-kluis', 'kluis', unixepoch(), unixepoch())`)

	// ---- a card nobody filled in: the server's facts, every field missing ----
	c := get(a)
	if c.State != "new" || c.Checked != nil {
		t.Fatalf("a fresh card: %+v", c)
	}
	if !strings.HasSuffix(c.Facts.Backup.Folder, string(filepath.Separator)+"usb") || c.Facts.Backup.Last == 0 || c.Facts.DataDir != data {
		t.Fatalf("backup facts: %+v", c.Facts)
	}
	if rt := c.Facts.RestoreTest; rt == nil || !rt.OK || rt.At == 0 || rt.Where != "folder" {
		t.Fatalf("the last Hersteltest: %+v", c.Facts.RestoreTest)
	}
	if sh := c.Facts.Sheet; sh == nil || sh.By != "Anna" || sh.At == 0 {
		t.Fatalf("the recovery sheet: %+v", c.Facts.Sheet)
	}
	if strings.Join(c.Facts.Admins, ",") != "Anna" || c.Facts.Updates.Managed {
		t.Fatalf("admins and updates: %+v", c.Facts)
	}
	if len(c.Machines) != 1 || c.Machines[0].Name != "kluis" {
		t.Fatalf("machines: %+v", c.Machines)
	}
	for _, k := range []string{"host", "host_payer", "domain_payer", "config", "keys", "backups", "machine:m-kluis:owner", "machine:m-kluis:access"} {
		if !strings.Contains(","+strings.Join(c.Missing, ",")+",", ","+k+",") {
			t.Fatalf("missing lacks %s: %v", k, c.Missing)
		}
	}
	if handover() {
		t.Fatal("an empty card passes the hand-over check")
	}

	// ---- never a secret itself ----
	keyRaw, _ := os.ReadFile(filepath.Join(data, dbbackup.KeyFile))
	for _, secret := range []string{
		"wachtwoord: kerstboom2026",
		"root password=Hunter22",
		strings.TrimSpace(string(keyRaw)),
		sheet.Code,
		"-----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXktdjEAAAAA",
		"token ghp_8Fq2LmZx0rT5vW9yB3nK7cD1eA4hJ6sU",
	} {
		var e struct{ Error, Field string }
		want(t, a.do("PUT", "/api/admin/card", map[string]any{"fields": map[string]any{"keys": map[string]string{"value": secret, "was": ""}}}, &e), 400)
		if e.Error != "secret" || e.Field != "keys" {
			t.Fatalf("%q: %+v", secret, e)
		}
	}
	if get(a).field("keys") != "" {
		t.Fatal("a refused secret was kept")
	}

	// ---- Anna fills it in ----
	fill := map[string]string{
		"host":         "VPS bij een hoster in Amsterdam, 2 kernen",
		"host_payer":   "Anna, maandelijks van de bandrekening",
		"domain_payer": "Bas, jaarlijks in maart",
		"config":       "/srv/akkoord/compose.yml en /srv/akkoord/.env op de VPS",
		"keys":         "In de gegevensmap; het herstelblad ligt in de map Band thuis bij Anna",
		"backups":      "De USB-schijf zit aan de VPS-host; kluis staat bij Bas thuis",
	}
	body := map[string]any{}
	for k, v := range fill {
		body[k] = map[string]string{"value": v, "was": ""}
	}
	body["machine:m-kluis:owner"] = map[string]string{"value": "Bas", "was": ""}
	body["machine:m-kluis:access"] = map[string]string{"value": "Bas en Anna via SSH met hun eigen sleutel", "was": ""}
	want(t, a.do("PUT", "/api/admin/card", map[string]any{"fields": body}, nil), 200)
	c = get(a)
	for k, v := range fill {
		if c.field(k) != v {
			t.Fatalf("%s = %q", k, c.field(k))
		}
	}
	if m := c.Machines[0]; m.Owner.Value != "Bas" || m.Owner.By != "Anna" || !strings.Contains(m.Access.Value, "SSH") {
		t.Fatalf("kluis: %+v", m)
	}
	if len(c.Missing) != 0 || c.State != "new" {
		t.Fatalf("filled, not yet checked: %+v", c)
	}
	// A save from a page that showed an older value is refused, not merged.
	var conflict struct{ Error string }
	want(t, a.do("PUT", "/api/admin/card", map[string]any{"fields": map[string]any{"host": map[string]string{"value": "Thuis op een NAS", "was": ""}}}, &conflict), 409)
	if conflict.Error != "stale" || get(a).field("host") != fill["host"] {
		t.Fatalf("stale save: %+v", conflict)
	}

	// ---- checked ----
	want(t, a.do("POST", "/api/admin/card/check", map[string]any{}, nil), 200)
	c = get(a)
	if c.State != "checked" || c.Checked == nil || c.Checked.By != "Anna" {
		t.Fatalf("checked: %+v", c)
	}
	if !handover() {
		t.Fatal("a checked, complete card does not pass the hand-over check")
	}

	// ---- a second admin: the card asks to be checked again ----
	makeAdmin(t, st, b)
	c = get(b)
	if c.State != "changed" || strings.Join(c.Changed, ",") != "admins" || strings.Join(c.Facts.Admins, ",") != "Anna,Bas" {
		t.Fatalf("after a new admin: %+v", c)
	}
	if handover() {
		t.Fatal("the hand-over check passes on a card the new admin never saw")
	}
	want(t, b.do("POST", "/api/admin/card/check", map[string]any{}, nil), 200)
	if c = get(b); c.State != "checked" || c.Checked.By != "Bas" {
		t.Fatalf("Bas checked: %+v", c)
	}
	// A new machine without an owner.
	st.DB.Exec(`INSERT INTO machines(id, name, created_at) VALUES ('m-gpu', 'gpu', unixepoch())`)
	if c = get(b); c.State != "changed" || strings.Join(c.Changed, ",") != "machines" || !c.Machines[0].New && !c.Machines[1].New {
		t.Fatalf("after a new machine: %+v", c)
	}
	st.DB.Exec(`UPDATE machines SET state = 'revoked', revoked_at = unixepoch() WHERE id = 'm-gpu'`)
	if c = get(b); c.State != "checked" || len(c.Machines) != 1 {
		t.Fatalf("a revoked machine leaves the card: %+v", c)
	}

	// ---- nobody maintains it: after 180 days it is no longer a fact ----
	skip(181 * 24 * time.Hour)
	if c = get(b); c.State != "stale" || c.field("host") != fill["host"] {
		t.Fatalf("after 181 days: %+v", c)
	}
	if handover() {
		t.Fatal("a stale card passes the hand-over check")
	}

	// ---- no secret in the card or the settings export ----
	urlKey, _ := os.ReadFile(filepath.Join(media, ".urlkey"))
	secrets := map[string]string{
		"backup.key":           strings.TrimSpace(string(keyRaw)),
		"recovery code":        sheet.Code,
		"recovery code, bare":  strings.ReplaceAll(sheet.Code, "-", ""),
		"check code":           sheet.Check,
		"provider.key":         "provider-secret-fixture-91c4f0aa77",
		"media link key":       base64.StdEncoding.EncodeToString(urlKey),
		"media link key, text": strings.TrimSpace(string(urlKey)),
		"mail password":        "smtp-secret-fixture-5521",
	}
	for _, route := range []string{"/api/admin/card", "/api/admin/settings-export"} {
		_, raw, _ := a.raw("GET", route, nil, nil)
		for name, s := range secrets {
			if len(s) >= 6 && strings.Contains(string(raw), s) {
				t.Fatalf("%s holds the %s", route, name)
			}
		}
	}
	var audit strings.Builder
	rows, _ := st.DB.Query(`SELECT action || ' ' || target || ' ' || detail FROM admin_log`)
	for rows.Next() {
		var l string
		rows.Scan(&l)
		audit.WriteString(l + "\n")
	}
	rows.Close()
	if !strings.Contains(audit.String(), "admin_card ") || !strings.Contains(audit.String(), "admin_card_check") || strings.Contains(audit.String(), "kerstboom") {
		t.Fatalf("admin log: %s", audit.String())
	}
}

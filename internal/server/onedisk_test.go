package server

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// R2-6 (band leader's decision, 25 Dec 2026, "Telt als 'Deels'"): a backup
// folder on the database's own disk counts (hand-over and stopping accept
// it), but Basis hears one_disk and the bell asks once for a second disk.
// Another copy off that disk ends it.
func TestBackupOneDisk(t *testing.T) {
	now := time.Now().Unix()
	b := backupTruth{Configured: true, Sheet: true, At: now, Copies: 1, Folder: "/srv/backup", OneDisk: true}
	if b.need() != "" {
		t.Fatalf("one disk must still count: need %q", b.need())
	}
	var got []string
	for _, c := range backupChecks(b) {
		got = append(got, c.What)
		if c.What == "backup_one_disk" && c.After != backupNoneNotice {
			t.Fatal("the one-disk notice waits a day:", c.After)
		}
	}
	if strings.Join(got, ",") != "backup_one_disk" {
		t.Fatalf("notices %v", got)
	}
	if s := noticeNL.opsAlert("backup_one_disk", "", 0); !strings.Contains(s, "tweede schijf") {
		t.Fatal(s)
	}
	for _, l := range []noticeLanguage{noticeEN, noticeDE, noticeFR} {
		if l.opsAlert("backup_one_disk", "", 0) == noticeNL.opsAlert("backup_one_disk", "", 0) {
			t.Fatal("not translated")
		}
	}
	if p := store.OpsPath("backup_one_disk", "", 0); !strings.Contains(p, "admBackup") {
		t.Fatal("landing:", p)
	}

	// On a server: a folder next to the database is one disk.
	ctx := context.Background()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	var srv *server
	ts, st := setupWith(t, func(s *server) { srv = s })
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	usb := filepath.Join(t.TempDir(), "backup-hier")
	os.MkdirAll(usb, 0o700)
	want(t, a.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	for i := 0; ; i++ {
		var s backupStatus
		want(t, a.do("GET", "/api/admin/backups", nil, &s), 200)
		if s.Folder != nil && !s.Folder.Running && s.Folder.Last != nil {
			if !s.Folder.SameDisk {
				t.Skip("the test folders are not on one disk here")
			}
			break
		}
		if i > 400 {
			t.Fatalf("no folder backup: %+v", s.Folder)
		}
		time.Sleep(25 * time.Millisecond)
	}
	bt := srv.backupTruth(ctx)
	if !bt.OneDisk {
		t.Fatalf("one disk not seen: %+v", bt)
	}
	var h struct{ Backup map[string]any }
	want(t, a.do("GET", "/api/admin/health", nil, &h), 200)
	if h.Backup["one_disk"] != true {
		t.Fatalf("health: %+v", h.Backup)
	}
	att := srv.attention(ctx, 0)
	if att["backup_one_disk"] != true {
		t.Fatalf("Overzicht: %+v", att)
	}
}

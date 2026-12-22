package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recovery"
	"github.com/stronk-dev/akkoord/internal/restore"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

const backupHelp = `akkoord admin backup COMMAND [flags]   backups to any mix of targets: a folder on this server, the server's
                                     S3 bucket (Beheer) and every machine with the duty class:backups; each
                                     holds the database, the key files and every recordings and media file

  folder -data PATH [-path DIR | -off]
                                show, pick or stop the backup folder on this server (a second disk, USB
                                disk or NAS share mounted here; it must exist). The running server copies
                                the database, recordings and media there, sealed under backup.key
  list -dir DIR                 the snapshots in a backup folder, newest first
  restore -dir DIR (-key PATH | -code CODE) -to DIR [-snapshot KEY]
                                restore from a backup folder without a running server: the database, the
                                key files and every recordings and media file go into -to (empty or new)
                                as akkoord.db, backup.key, provider.key, storage/, recordings/ and media/;
                                each file is checked against its SHA-256 and the database with
                                integrity_check. -key is backup.key or the recovery file saved from Beheer;
                                -code is the recovery code printed on the recovery sheet. DIR may also be
                                a copy of a backup machine's <store>/backups/ folder, or of the S3
                                bucket's akkoord/backups/ prefix as an S3 tool downloads it
  restore -dir DIR (-key PATH | -code CODE) -in-place -data PATH [-recordings DIR] [-media DIR] [-snapshot KEY]
                                restore into this server's own place, with the server stopped: the
                                database at -data, the key files next to it, recordings and media in
                                their folders (the server's defaults unless given). The place must be
                                empty or a first start's (no band, account or machine); those files are
                                moved aside, never deleted. The backup is checked in a staging folder
                                first. Then start the server; linked machines are re-pointed with the
                                code from Beheer → Machines or "admin machine repoint-code".
                                While a fresh server runs, its first start page /herstel does the same
  recovery -data PATH [-media DIR] [-o FILE]
                                write a recovery file from the key files on this host (when the sheet
                                is lost; Beheer shows a confirmed sheet never again)
  restore-keys -key FILE -to DIR
                                put the key files of a recovery file into a data folder (for a database
                                restored by your own means); a file already there with other contents
                                stops it

  before-update -data PATH [-wait 10m]
                                take a backup now to every target (the running server makes it); the
                                Compose update helper runs this before it switches
  list -data PATH               the snapshots on every target, newest first per target
  run -data PATH [-wait 10m]    take a backup to every target now (the running server makes them)
  restore -data PATH -to DIR [-snapshot KEY] [-key PATH] [-wait 10m]
                                restore drill: the running server fetches the snapshot (default: the
                                newest on any target) from its target; this command opens it with backup.key into
                                DIR (empty or new), checks every file, PRAGMA integrity_check and the
                                schema version, and prints the result. The live database is not touched.
                                The recordings and media files stay on the target: restore them too
                                with restore -dir on a copy of it
  restore -from FILE -key PATH -to DIR
                                the same without a running server: FILE is a sealed backup, also a
                                <key>.object file copied from the machine's backups/ folder
  policy -data PATH [-interval MIN] [-keep N] [-daily N] [-weekly N] [-budget-mib N]
                                show or change when backups are taken and which are kept
`

func adminBackup(args []string) error {
	if len(args) == 0 || args[0] == "help" || args[0] == "-h" || args[0] == "--help" {
		fmt.Print(backupHelp)
		return nil
	}
	cmd := args[0]
	fs := flag.NewFlagSet("admin backup "+cmd, flag.ContinueOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	to := fs.String("to", "", "restore: an empty or new folder")
	snapshot := fs.String("snapshot", "", "restore: the snapshot key (default: the newest)")
	keyPath := fs.String("key", "", "restore: backup.key or a recovery file (default: backup.key next to the database)")
	code := fs.String("code", "", "restore -dir: the recovery code from the recovery sheet")
	mediaDir := fs.String("media", "", "recovery, restore -in-place: the media folder (default: media/ next to the database)")
	recDir := fs.String("recordings", "", "restore -in-place: the recordings folder (default: recordings/ next to the database)")
	inPlace := fs.Bool("in-place", false, "restore -dir: into this server's own place (-data), with the server stopped")
	out := fs.String("o", "", "recovery: the file to write (default: standard output)")
	from := fs.String("from", "", "restore: a sealed backup file, without a running server")
	dir := fs.String("dir", "", "list, restore: a backup folder")
	folderPath := fs.String("path", "", "folder: the backup folder on this server")
	folderOff := fs.Bool("off", false, "folder: stop backing up to the folder (its files stay)")
	wait := fs.Duration("wait", 10*time.Minute, "how long to wait for the running server")
	interval := fs.Int("interval", 0, "policy: minutes between backups (the data-loss window)")
	keep := fs.Int("keep", -1, "policy: keep the newest N")
	daily := fs.Int("daily", -1, "policy: keep one per day for N days")
	weekly := fs.Int("weekly", -1, "policy: keep one per week for N weeks")
	budget := fs.Int64("budget-mib", 0, "policy: at most this many MiB of backups")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	if fs.NArg() != 0 {
		return fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	ctx := context.Background()
	if *dir != "" {
		switch cmd {
		case "list":
			return listFolder(*dir)
		case "restore":
			if *keyPath == "" && *code == "" || (*to == "") == !*inPlace {
				return errors.New("restore -dir needs -key or -code, and -to DIR or -in-place")
			}
			if *inPlace {
				given := false
				fs.Visit(func(f *flag.Flag) { given = given || f.Name == "data" })
				if !given {
					return errors.New("restore -in-place needs -data, the path the server opens")
				}
				return restoreInPlace(ctx, *dir, *keyPath, *code, *snapshot, *dataPath, *recDir, *mediaDir)
			}
			return restoreFolder(ctx, *dir, *keyPath, *code, *snapshot, *to)
		}
	}
	switch cmd {
	case "recovery":
		return writeRecovery(*dataPath, *mediaDir, *out)
	case "restore-keys":
		if *keyPath == "" || *to == "" {
			return errors.New("restore-keys needs -key (a recovery file) and -to")
		}
		return restoreKeys(*keyPath, *to)
	}
	if cmd == "restore" && *from != "" {
		if *keyPath == "" || *to == "" {
			return errors.New("restore -from needs -key and -to")
		}
		return restoreBackup(ctx, *from, *keyPath, *to, "")
	}
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	// Every chosen target: the folder, the S3 bucket and each machine with
	// the duty Backups (DESIGN §9, Backups as a policy).
	type target struct{ dest, name string }
	var targets []target
	if f := st.BackupFolder(ctx); f.Path != "" {
		targets = append(targets, target{"folder", f.Path})
	}
	if b := st.BackupS3(ctx); b.Dest != "" {
		targets = append(targets, target{b.Dest, "s3:" + b.Where})
	}
	holders, err := st.ClassHolders(ctx, "backups")
	if err != nil {
		return err
	}
	names := map[string]string{}
	if ms, err := st.Machines(ctx); err == nil {
		for _, m := range ms {
			names[m.ID] = m.Name
		}
	}
	for _, id := range holders {
		targets = append(targets, target{id, names[id]})
	}
	const noTarget = "no backup target: pick a folder (admin backup folder), S3 or a machine with the duty class:backups in Beheer"
	switch cmd {
	case "folder":
		return backupFolderCmd(ctx, st, *dataPath, *folderPath, *folderOff)
	case "list":
		if len(targets) == 0 {
			return errors.New(noTarget)
		}
		tw := tabwriter.NewWriter(os.Stdout, 2, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "SNAPSHOT\tTARGET\tTAKEN\tSIZE\tDATABASE\tSCHEMA")
		for _, t := range targets {
			rows, err := st.DBBackups(ctx, t.dest)
			if err != nil {
				return err
			}
			for _, r := range rows {
				fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%d\n", r.Key, t.name, time.Unix(r.At, 0).Format("2006-01-02 15:04:05"), mib(r.Bytes), mib(r.DBBytes), r.Schema)
			}
		}
		return tw.Flush()
	case "before-update":
		r, err := request(ctx, st, "run", server.BeforeUpdate, *wait)
		if err != nil {
			return err
		}
		fmt.Println("backup made:", r.Detail)
		return nil
	case "run":
		if len(targets) == 0 {
			return errors.New(noTarget)
		}
		r, err := request(ctx, st, "run", "", *wait)
		if err != nil {
			return err
		}
		fmt.Println("backups made:", r.Detail)
		return nil
	case "restore":
		if *to == "" {
			return errors.New("restore needs -to DIR")
		}
		if len(targets) == 0 {
			return errors.New(noTarget + "; or use -from with a copied file, or -dir with a copied folder")
		}
		if *keyPath == "" {
			*keyPath = filepath.Join(filepath.Dir(*dataPath), dbbackup.KeyFile)
		}
		r, err := request(ctx, st, "fetch", *snapshot, *wait)
		if err != nil {
			return err
		}
		defer os.Remove(r.Detail)
		want := ""
		if row, err := st.DBBackup(ctx, filepath.Base(r.Detail[:len(r.Detail)-len(".akbak")])); err == nil {
			want = row.DBSHA256
		}
		return restoreBackup(ctx, r.Detail, *keyPath, *to, want)
	case "policy":
		p := dbbackup.DefaultPolicy
		if raw := st.BackupPolicy(ctx); raw != "" {
			json.Unmarshal([]byte(raw), &p)
		}
		changed := false
		fs.Visit(func(f *flag.Flag) {
			switch f.Name {
			case "interval":
				p.IntervalMin, changed = *interval, true
			case "keep":
				p.Keep, changed = *keep, true
			case "daily":
				p.Daily, changed = *daily, true
			case "weekly":
				p.Weekly, changed = *weekly, true
			case "budget-mib":
				p.BudgetMiB, changed = *budget, true
			}
		})
		if changed {
			if !p.Valid() {
				return errors.New("interval 5..1440 min, keep 1..500, daily 0..400, weekly 0..260, budget at least 64 MiB")
			}
			if err := st.SetBackupPolicy(ctx, store.CLI, p); err != nil {
				return err
			}
		}
		fmt.Printf("every %d min · keep %d newest, %d daily, %d weekly · budget %d MiB\n", p.IntervalMin, p.Keep, p.Daily, p.Weekly, p.BudgetMiB)
		return nil
	}
	return fmt.Errorf("unknown backup command %q", cmd)
}

// request asks the running server, which holds the machine link, and waits.
func request(ctx context.Context, st *store.Store, kind, snapshot string, wait time.Duration) (store.BackupRequest, error) {
	id, err := st.QueueBackupRequest(ctx, kind, snapshot)
	if err != nil {
		return store.BackupRequest{}, err
	}
	fmt.Fprintln(os.Stderr, "waiting for the running server…")
	for end := time.Now().Add(wait); time.Now().Before(end); time.Sleep(500 * time.Millisecond) {
		r, err := st.GetBackupRequest(ctx, id)
		if err != nil {
			return r, err
		}
		switch r.State {
		case "done":
			return r, nil
		case "failed":
			return r, fmt.Errorf("the server could not do it: %s", r.Detail)
		}
	}
	return store.BackupRequest{}, errors.New("no answer: is the server running?")
}

// restoreBackup opens a sealed file into dir and verifies it.
func restoreBackup(ctx context.Context, file, keyPath, dir, wantDB string) error {
	k, _, err := recovery.KeyFrom(keyPath)
	if err != nil {
		return fmt.Errorf("backup.key: %w", err)
	}
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	m, err := dbbackup.Restore(f, k, dir)
	if err != nil {
		return err
	}
	if wantDB != "" && m.DBSHA256 != wantDB {
		return dbbackup.ErrCorrupt
	}
	if err := dbbackup.Verify(ctx, dir, m, db.Latest()); err != nil {
		return err
	}
	fmt.Printf("restored into %s\n  taken    %s (Akkoord %s)\n  database %s, schema %d (this program: %d)\n  integrity_check ok\n",
		dir, time.Unix(m.Created, 0).Format("2006-01-02 15:04:05"), m.Version, mib(m.DBBytes), m.Schema, db.Latest())
	for _, x := range m.Files {
		fmt.Printf("  %s\n", x.Name)
	}
	if len(m.Objects) > 0 {
		var n int64
		for _, o := range m.Objects {
			n += o.Bytes
		}
		fmt.Printf("  files    %d recordings and media files (%s) are named in this snapshot and kept beside it:\n           restore them with restore -dir on a copy of the backup's folder (on a machine: <store>/backups/)\n", len(m.Objects), mib(n))
	}
	return nil
}

// writeKeyFile writes backup.key (base64, 0600) unless the same key is
// already there.
func writeKeyFile(p string, k dbbackup.Key) error {
	if have, err := dbbackup.LoadKey(p, false); err == nil {
		if string(have) == string(k) {
			return nil
		}
		return fmt.Errorf("%s is already there with another key", p)
	}
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(base64.StdEncoding.EncodeToString(k) + "\n")
	if e := f.Close(); err == nil {
		err = e
	}
	return err
}

// writeRecovery writes a recovery file from this host's key files.
func writeRecovery(dataPath, mediaDir, out string) error {
	data := filepath.Dir(dataPath)
	if mediaDir == "" {
		mediaDir = filepath.Join(data, "media")
	}
	src := []recovery.Source{{Name: recovery.KeyName, Path: filepath.Join(data, dbbackup.KeyFile)}, {Name: "provider.key", Path: filepath.Join(data, "provider.key")},
		{Name: "storage/config.json", Path: filepath.Join(data, "storage", "config.json")}, {Name: "media/.urlkey", Path: filepath.Join(mediaDir, ".urlkey")}}
	keys, _ := filepath.Glob(filepath.Join(data, "storage", "keys", "*.key"))
	for _, p := range keys {
		src = append(src, recovery.Source{Name: "storage/keys/" + filepath.Base(p), Path: p})
	}
	b, err := recovery.Collect(src, time.Now().Unix())
	if err != nil {
		return err
	}
	k, _ := b.Key()
	text := fmt.Sprintf("Akkoord recovery file\n\nRecovery code: %s\nKey fingerprint: %s\nFiles: %s\n\nRestore: akkoord admin backup restore -dir <backup folder> -key <this file> -to <new data folder>\n\n%s",
		recovery.Code(k), b.KeyID, strings.Join(b.Names(), ", "), b.Armor())
	if out == "" {
		_, err = os.Stdout.WriteString(text)
		return err
	}
	f, err := os.OpenFile(out, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if _, err = f.WriteString(text); err == nil {
		err = f.Close()
	} else {
		f.Close()
	}
	if err == nil {
		fmt.Fprintln(os.Stderr, "recovery file written:", out, "(keep it off this server; whoever has it can open your backups)")
	}
	return err
}

// restoreKeys puts a recovery file's key files into a data folder.
func restoreKeys(file, dir string) error {
	_, b, err := recovery.KeyFrom(file)
	if err != nil {
		return err
	}
	if b == nil {
		return errors.New("-key must be a recovery file here, not backup.key alone")
	}
	wrote, err := recovery.Install(*b, dir)
	for _, n := range wrote {
		fmt.Println("  " + n)
	}
	if err == nil {
		fmt.Printf("%d key files in %s (%d were already there)\n", len(wrote), dir, len(b.Files)-len(wrote))
	}
	return err
}

func mib(n int64) string { return fmt.Sprintf("%.1f MiB", float64(n)/(1<<20)) }

// backupFolderCmd shows, picks or stops the backup folder.
func backupFolderCmd(ctx context.Context, st *store.Store, dataPath, path string, off bool) error {
	switch {
	case off:
		if err := st.SetBackupFolder(ctx, store.CLI, ""); err != nil {
			return err
		}
		fmt.Println("folder backups stopped; the files in the folder stay")
		return nil
	case path != "":
		p, err := filepath.Abs(path)
		if err != nil {
			return err
		}
		k, err := dbbackup.LoadKey(filepath.Join(filepath.Dir(dataPath), dbbackup.KeyFile), true)
		if err != nil {
			return fmt.Errorf("backup.key: %w", err)
		}
		if err := backupdir.Init(p, k, time.Now().Unix()); err != nil {
			return err
		}
		if err := st.SetBackupFolder(ctx, store.CLI, p); err != nil {
			return err
		}
		fmt.Println("backup folder:", p, "(the running server makes the first backup within a minute)")
		return nil
	}
	f := st.BackupFolder(ctx)
	if f.Path == "" {
		fmt.Println("no backup folder")
		return nil
	}
	fmt.Println("backup folder:", f.Path)
	return listFolder(f.Path)
}

func listFolder(dir string) error {
	snaps, err := backupdir.Snapshots(dir)
	if err != nil {
		return err
	}
	tw := tabwriter.NewWriter(os.Stdout, 2, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "SNAPSHOT\tSIZE")
	for _, s := range snaps {
		fmt.Fprintf(tw, "%s\t%s\n", s.Key, mib(s.Bytes))
	}
	return tw.Flush()
}

// folderKey reads the key from -code or -key (backup.key or a recovery
// file, whose bundle comes along).
func folderKey(keyPath, code string) (dbbackup.Key, *recovery.Bundle, error) {
	var (
		k   dbbackup.Key
		b   *recovery.Bundle
		err error
	)
	if code != "" {
		k, err = recovery.ParseCode(code)
	} else {
		k, b, err = recovery.KeyFrom(keyPath)
	}
	if err != nil {
		return nil, nil, fmt.Errorf("backup.key: %w", err)
	}
	return k, b, nil
}

// restoreInPlace restores a backup folder into the server's own place
// (internal/restore) and says what is left to do.
func restoreInPlace(ctx context.Context, folder, keyPath, code, snapshot, dataPath, recDir, mediaDir string) error {
	k, bundle, err := folderKey(keyPath, code)
	if err != nil {
		return err
	}
	if folder, err = filepath.Abs(folder); err != nil {
		return err
	}
	p, err := restore.NewPlace(dataPath, recDir, mediaDir)
	if err != nil {
		return err
	}
	if _, err := p.Check(ctx); err != nil {
		return fmt.Errorf("%w\n  restore into an empty place, or use -to DIR for a copy", err)
	}
	fmt.Fprintln(os.Stderr, "restoring and checking in", p.Staging(), "…")
	st, err := restore.Stage(ctx, p, restore.Source{Folder: folder, Key: k, Bundle: bundle, Snapshot: snapshot}, db.Latest(), nil)
	if err != nil {
		return err
	}
	aside, err := st.Install(ctx, time.Now())
	if err != nil {
		return err
	}
	m := st.Manifest
	fmt.Printf("restored into place\n  database %s (%s, schema %d; this program: %d), integrity_check ok\n  taken    %s (Akkoord %s)\n  files    %d recordings and media files, %s, checksums ok\n  holds    %d bands, %d accounts, %d linked machines\n",
		p.DB, mib(m.DBBytes), m.Schema, db.Latest(), time.Unix(m.Created, 0).Format("2006-01-02 15:04:05"), m.Version, st.Files, mib(st.Bytes), st.Bands, st.Accounts, st.Machines)
	fmt.Printf("  recordings %s\n  media      %s\n", p.Recordings, p.Media)
	if aside != "" {
		fmt.Println("  the first start's files were moved to", aside)
	}
	fmt.Println("next: start the server with the same -data, -recordings and -media.")
	if st.Machines > 0 {
		fmt.Printf("then re-point the %d linked machines at this server's machine listener (-machines-listen):\n  Beheer → Machines shows the command, or: akkoord admin machine repoint-code -data %s\n", st.Machines, p.DB)
	}
	return nil
}

// restoreFolder restores a backup folder into dir and verifies it. The key
// comes from backup.key, the recovery file or the code on the recovery
// sheet; backup.key goes into dir too, so the restored server goes on
// backing up to the same folder. With a recovery file its key files are
// put in place where the snapshot did not already bring them.
func restoreFolder(ctx context.Context, folder, keyPath, code, snapshot, dir string) error {
	k, bundle, err := folderKey(keyPath, code)
	if err != nil {
		return err
	}
	if folder, err = filepath.Abs(folder); err != nil {
		return err
	}
	r, err := backupdir.Restore(ctx, folder, k, snapshot, dir, db.Latest())
	if err != nil {
		return err
	}
	if bundle != nil {
		if _, err := recovery.Install(*bundle, dir); err != nil {
			fmt.Fprintln(os.Stderr, "warning: the recovery file's keys were not all put in place (the backup's own copies stay):", err)
		}
	}
	if err := writeKeyFile(filepath.Join(dir, dbbackup.KeyFile), k); err != nil {
		return err
	}
	m := r.Manifest
	fmt.Printf("restored into %s\n  taken    %s (Akkoord %s)\n  database %s, schema %d (this program: %d)\n  integrity_check ok\n  files    %d recordings and media files, %s, checksums ok\n",
		dir, time.Unix(m.Created, 0).Format("2006-01-02 15:04:05"), m.Version, mib(m.DBBytes), m.Schema, db.Latest(), r.Files, mib(r.Bytes))
	for _, x := range m.Files {
		fmt.Printf("  %s\n", x.Name)
	}
	return nil
}

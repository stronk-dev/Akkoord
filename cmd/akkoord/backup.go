package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"text/tabwriter"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
)

const backupHelp = `akkoord admin backup COMMAND [flags]   backups to a folder on this server, or on the machine with the duty class:backups
                                     (both hold the database, the key files and every recordings and media file)

  folder -data PATH [-path DIR | -off]
                                show, pick or stop the backup folder on this server (a second disk, USB
                                disk or NAS share mounted here; it must exist). The running server copies
                                the database, recordings and media there, sealed under backup.key
  list -dir DIR                 the snapshots in a backup folder, newest first
  restore -dir DIR -key PATH -to DIR [-snapshot KEY]
                                restore from a backup folder without a running server: the database, the
                                key files and every recordings and media file go into -to (empty or new)
                                as akkoord.db, provider.key, storage/, recordings/ and media/; each file is
                                checked against its SHA-256 and the database with integrity_check.
                                DIR may also be a copy of a backup machine's <store>/backups/ folder

  list -data PATH               the snapshots on that machine, newest first
  run -data PATH [-wait 10m]    take a backup now (the running server ships it)
  restore -data PATH -to DIR [-snapshot KEY] [-key PATH] [-wait 10m]
                                restore drill: the running server fetches the snapshot (default: the
                                newest) from the machine; this command opens it with backup.key into
                                DIR (empty or new), checks every file, PRAGMA integrity_check and the
                                schema version, and prints the result. The live database is not touched.
                                The recordings and media files stay on the machine: restore them too
                                with restore -dir on a copy of its backups/ folder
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
	keyPath := fs.String("key", "", "restore: backup.key (default: next to the database)")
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
			if *keyPath == "" || *to == "" {
				return errors.New("restore -dir needs -key and -to")
			}
			return restoreFolder(ctx, *dir, *keyPath, *snapshot, *to)
		}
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
	holder, err := st.ClassHolder(ctx, "backups")
	if err != nil {
		return err
	}
	switch cmd {
	case "folder":
		return backupFolderCmd(ctx, st, *dataPath, *folderPath, *folderOff)
	case "list":
		if holder == "" {
			return errors.New("no machine has the duty class:backups (Beheer → Machines)")
		}
		rows, err := st.DBBackups(ctx, holder)
		if err != nil {
			return err
		}
		tw := tabwriter.NewWriter(os.Stdout, 2, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "SNAPSHOT\tTAKEN\tSIZE\tDATABASE\tSCHEMA")
		for _, r := range rows {
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%d\n", r.Key, time.Unix(r.At, 0).Format("2006-01-02 15:04:05"), mib(r.Bytes), mib(r.DBBytes), r.Schema)
		}
		return tw.Flush()
	case "run":
		if holder == "" {
			return errors.New("no machine has the duty class:backups (Beheer → Machines)")
		}
		r, err := request(ctx, st, "run", "", *wait)
		if err != nil {
			return err
		}
		fmt.Println("backup shipped:", r.Detail)
		return nil
	case "restore":
		if *to == "" {
			return errors.New("restore needs -to DIR")
		}
		if holder == "" {
			return errors.New("no machine has the duty class:backups; use -from with a copied file")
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
	return store.BackupRequest{}, errors.New("no answer: is the server running with -machines-listen?")
}

// restoreBackup opens a sealed file into dir and verifies it.
func restoreBackup(ctx context.Context, file, keyPath, dir, wantDB string) error {
	k, err := dbbackup.LoadKey(keyPath, false)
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

// restoreFolder restores a backup folder into dir and verifies it.
func restoreFolder(ctx context.Context, folder, keyPath, snapshot, dir string) error {
	k, err := dbbackup.LoadKey(keyPath, false)
	if err != nil {
		return fmt.Errorf("backup.key: %w", err)
	}
	r, err := backupdir.Restore(ctx, folder, k, snapshot, dir, db.Latest())
	if err != nil {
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

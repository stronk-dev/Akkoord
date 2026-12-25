package server

// The first start page (E21, DESIGN §9 "Restoring into place"): a fresh
// server, with no band, no account and no machine yet, offers one thing
// at /herstel: restore a backup folder with its recovery sheet into this
// server's own place. It creates no band and no admin (a new band starts
// on the command line, `akkoord invite`). A one-time code the server writes
// next to its database at start (never into the log) guards it; the browser that typed it gets a cookie for the rest
// of the steps. The backup is restored and checked in a staging folder
// first (internal/restore); "Terugzetten" stops the server, moves the copy
// into place and starts the program again with the same flags.
//
//	GET  /herstel   the step for this browser
//	POST /herstel   step=code | check | again | install

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/invite"
	"github.com/stronk-dev/akkoord/internal/recovery"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/restore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/web"
)

const firstStartCookie = "ak_herstel"

// WithFirstStart offers the first start page. restart stops the server,
// runs apply (the database closed) and starts the program again; without
// it the page is not offered.
func WithFirstStart(restart func(apply func() error)) Option {
	return func(s *server) { s.firstStart = &firstStart{restart: restart} }
}

type firstStart struct {
	restart func(apply func() error)

	mu        sync.Mutex
	code      string // the one-time code (firstStartCodeFile); "" once used
	codeFile  string // where the code was written, removed once used
	tries     int
	token     string // sha256 of the cookie of the browser that typed the code
	phase     string // "" | staging | staged | failed | installing
	done, all int
	err       string // a herstel.* label
	detail    string
	folder    string
	from      string       // where the backup is: "" (a folder here) | "s3" | "machine"
	s3        firstS3      // what was typed for S3, never the keys
	pull      *machinePull // "machine": the code and what the machine sent
	staged    restore.Staged
	restored  *restore.Marker // the last restore into place, read at start
}

var firstStartLabels = sync.OnceValue(func() map[string]map[string]string {
	out := make(map[string]map[string]string)
	for _, lang := range invite.Langs {
		data, err := web.Files.ReadFile("i18n/" + lang + ".json")
		var catalog map[string]string
		if err != nil || json.Unmarshal(data, &catalog) != nil {
			panic("missing first start translations")
		}
		out[lang] = make(map[string]string)
		for key, text := range catalog {
			if strings.HasPrefix(key, "herstel.") {
				out[lang][strings.TrimPrefix(key, "herstel.")] = text
			}
		}
	}
	return out
})

// newFirstStartCode is 8 characters as XXXX-XXXX (no 0/O, 1/I/L).
func newFirstStartCode() string {
	const abc = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
	b := make([]byte, 8)
	rand.Read(b)
	for i := range b {
		b[i] = abc[int(b[i])%len(abc)]
	}
	return string(b[:4]) + "-" + string(b[4:])
}

func normFirstCode(s string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r == '-' || r == ' ' || r == '\t':
			return -1
		case r >= 'a' && r <= 'z':
			return r - 'a' + 'A'
		}
		return r
	}, s)
}

// place is where this server keeps its data.
func (s *server) place() (restore.Place, error) {
	f := s.st.DBFile(context.Background())
	if f == "" {
		return restore.Place{}, errors.New("no database file")
	}
	media := ""
	if m, ok := s.media.(localMedia); ok {
		media = m.dir
	}
	return restore.NewPlace(f, s.recDir, media)
}

// pristine: no band, no account, no linked machine yet.
func (s *server) pristine(ctx context.Context) bool {
	var n int
	err := s.st.DB.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM workspaces) + (SELECT count(*) FROM accounts) +
		(SELECT count(*) FROM machines WHERE transport <> 'builtin' AND state <> 'revoked')`).Scan(&n)
	return err == nil && n == 0
}

// initFirstStart reads the marker of a restore into place and, on a fresh
// server, makes the one-time code for the first start page.
func (s *server) initFirstStart() {
	f := s.firstStart
	if f == nil {
		return
	}
	p, err := s.place()
	if err != nil {
		return
	}
	if m, ok := restore.ReadMarker(p.Data()); ok {
		f.restored = &m
		slog.Info("restored from a backup into place", "snapshot", m.Snapshot, "taken", time.Unix(m.Taken, 0).Format(time.DateTime), "moved_aside", m.Aside)
		s.st.LogRestored(context.Background(), fmt.Sprintf("snapshot %s, taken %s", m.Snapshot, time.Unix(m.Taken, 0).UTC().Format(time.DateTime)))
		// The old host may still run against the same folder or machine:
		// back up nothing until an admin says this is now the server.
		if err := s.st.PauseAfterRestore(context.Background(), store.RestoredPause{At: m.At, Snapshot: m.Snapshot, Taken: m.Taken}); err != nil {
			slog.Error("could not pause backups after the restore", "err", err)
		} else {
			slog.Warn("backups paused after the restore: once the old server is off, confirm in Beheer → Bewaken → Back-up (Dit is nu de server)")
		}
	}
	codeFile := filepath.Join(p.Data(), firstStartCodeFile)
	if !s.pristine(context.Background()) {
		os.Remove(codeFile) // a code of an earlier fresh start opens nothing now
		return
	}
	where := "/herstel"
	if s.rp != nil {
		where = s.rp.Origin + where
	}
	// The code stays out of the log (whoever reads the container's logs
	// could otherwise restore into a fresh server): it goes to a file next
	// to the database that only the server's user reads, and to the
	// terminal when the server runs in one.
	code := newFirstStartCode()
	if err := writeFirstStartCode(codeFile, code); err != nil {
		slog.Error("first start: could not write the one-time code for "+where+"; restore on the command line instead (akkoord admin backup restore -in-place)", "file", codeFile, "err", err)
		return
	}
	f.code, f.codeFile = code, codeFile
	slog.Warn("first start: this server has no band yet. To restore a backup instead, open "+where+" and type the one-time code from the file next to the database", "file", codeFile)
	if onTerminal(os.Stderr) {
		fmt.Fprintf(os.Stderr, "\n  First start: to restore a backup, open %s and type %s\n\n", where, code)
	}
}

// firstStartCodeFile holds a fresh server's one-time code for /herstel,
// next to the database (mode 0600); it is removed once the code is used or
// the server has a band.
const firstStartCodeFile = "herstel-code.txt"

func writeFirstStartCode(path, code string) error {
	if err := os.WriteFile(path, []byte(code+"\n"), 0o600); err != nil {
		return err
	}
	return os.Chmod(path, 0o600) // an older file may have had other bits
}

// onTerminal: f is an interactive terminal (not a pipe, file or journal).
func onTerminal(f *os.File) bool {
	fi, err := f.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0
}

func (s *server) firstStartRoutes(mux *http.ServeMux) {
	if s.firstStart == nil {
		return
	}
	mux.HandleFunc("GET /herstel", s.firstStartPage)
	mux.HandleFunc("POST /herstel", s.firstStartPage)
}

type firstStartView struct {
	Lang    string
	L       map[string]string
	Fonts   template.CSS
	Phase   string // code | source | staging | staged | installing | done | inuse | locked
	Error   string
	Folder  string
	From    string // "" | s3 | machine
	S3      firstS3
	Machine *machinePullView
	Refresh int
	Lines   []string
	Step    string
}

// firstS3 is what the S3 form keeps between steps: the address, the
// region and the bucket. The keys are used for one restore and never kept,
// shown again or logged.
type firstS3 struct{ Endpoint, Region, Bucket string }

func (s *server) firstStartPage(w http.ResponseWriter, r *http.Request) {
	f := s.firstStart
	lang := invite.Negotiate("", firstNonEmpty(r.Header.Get("Accept-Language"), "nl"))
	l := firstStartLabels()[lang]
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
	v := firstStartView{Lang: lang, L: l, Fonts: s.fontFaces()}
	render := func(status int) {
		h.Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(status)
		_ = firstStartTmpl.Execute(w, v)
	}
	if r.Method == http.MethodPost && !sameOrigin(r) {
		http.Error(w, l["forbidden"], http.StatusForbidden)
		return
	}
	mine := false
	if c, err := r.Cookie(firstStartCookie); err == nil && c.Value != "" {
		sum := sha256.Sum256([]byte(c.Value))
		hash := hex.EncodeToString(sum[:])
		f.mu.Lock()
		mine = f.token != "" && subtle.ConstantTimeCompare([]byte(hash), []byte(f.token)) == 1
		if f.restored != nil && f.restored.Token != "" && subtle.ConstantTimeCompare([]byte(hash), []byte(f.restored.Token)) == 1 {
			m := *f.restored
			f.mu.Unlock()
			v.Phase = "done"
			v.Lines = []string{fill(l["doneTaken"], "when", s.firstWhen(lang, m.Taken))}
			if m.Machines > 0 {
				v.Lines = append(v.Lines, l["doneMachines"])
			}
			render(http.StatusOK)
			return
		}
		f.mu.Unlock()
	}
	f.mu.Lock()
	installing := f.phase == "installing" && mine
	f.mu.Unlock()
	if installing {
		v.Phase, v.Refresh = "installing", 4
		render(http.StatusOK)
		return
	}
	if !s.pristine(r.Context()) {
		v.Phase = "inuse"
		render(http.StatusNotFound)
		return
	}
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 256<<10)
		if err := r.ParseMultipartForm(256 << 10); err != nil && !errors.Is(err, http.ErrNotMultipart) {
			http.Error(w, l["badRequest"], http.StatusBadRequest)
			return
		} else if errors.Is(err, http.ErrNotMultipart) && r.ParseForm() != nil {
			http.Error(w, l["badRequest"], http.StatusBadRequest)
			return
		}
		step := r.PostFormValue("step")
		if step == "code" {
			s.firstStartCode(w, r, &v)
			if v.Phase == "" {
				http.Redirect(w, r, "/herstel", http.StatusSeeOther)
				return
			}
			render(http.StatusOK)
			return
		}
		if !mine {
			v.Phase = "code"
			render(http.StatusOK)
			return
		}
		switch step {
		case "from":
			s.firstStartFrom(r.Context(), r.PostFormValue("from"))
		case "machinecode":
			s.firstStartFrom(r.Context(), "machine")
		case "check":
			s.firstStartCheck(r)
		case "again":
			f.mu.Lock()
			if f.phase != "staging" && f.phase != "installing" {
				f.phase, f.err, f.detail = "", "", ""
				if p, err := s.place(); err == nil {
					os.RemoveAll(p.Staging())
				}
				if f.from == "machine" && f.pull != nil {
					// A fresh code: the last one served the restore just checked.
					f.pull.close()
					f.pull = s.newMachinePull(r.Context())
				}
			}
			f.mu.Unlock()
		case "install":
			s.firstStartInstall()
		}
		http.Redirect(w, r, "/herstel", http.StatusSeeOther)
		return
	}
	if !mine {
		f.mu.Lock()
		v.Phase = "code"
		if f.code == "" && f.token == "" || f.tries >= 10 {
			v.Phase = "locked"
		}
		f.mu.Unlock()
		v.Step = fill(l["step"], "n", "1")
		render(http.StatusOK)
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	v.Folder, v.From, v.S3 = f.folder, f.from, f.s3
	switch f.phase {
	case "staging":
		v.Phase, v.Refresh, v.Step = "staging", 2, fill(l["step"], "n", "2")
		if f.all > 0 {
			v.Lines = []string{fill(fill(l["progress"], "done", strconv.Itoa(f.done)), "total", strconv.Itoa(f.all))}
		}
	case "staged":
		st := f.staged
		v.Phase, v.Step = "staged", fill(l["step"], "n", "3")
		v.Lines = []string{
			fill(fill(l["taken"], "when", s.firstWhen(lang, st.Manifest.Created)), "version", st.Manifest.Version),
			fill(fill(l["holds"], "bands", firstCount(lang, st.Bands, l["bands_one"], l["bands_other"])), "accounts", firstCount(lang, st.Accounts, l["accounts_one"], l["accounts_other"])),
			fill(firstCount(lang, st.Files, l["files_one"], l["files_other"]), "size", firstSize(lang, st.Bytes+st.Manifest.DBBytes)),
			l["whole"],
		}
		if st.Machines > 0 {
			v.Lines = append(v.Lines, firstCount(lang, st.Machines, l["machines_one"], l["machines_other"]))
		}
		if len(st.Skipped) > 0 {
			// The newest was damaged: an older good one is staged.
			v.Lines = append([]string{firstCount(lang, len(st.Skipped), l["skipped_one"], l["skipped_other"])}, v.Lines...)
		}
	default:
		v.Phase, v.Step = "source", fill(l["step"], "n", "2")
		if f.from == "machine" {
			v.Machine = f.pull.view(lang, l, s.now(), func(t int64) string { return s.firstWhen(lang, t) })
			if v.Machine != nil && !v.Machine.Here {
				v.Refresh = 5 // until the machine has said hello
			}
		}
		if f.phase == "failed" {
			v.Error = l[f.err]
			if f.err == "errOther" {
				v.Error = fill(l["errOther"], "detail", f.detail)
			}
		}
	}
	render(http.StatusOK)
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

func fill(text, name, value string) string { return strings.ReplaceAll(text, "{"+name+"}", value) }

// firstWhen is a time in the page's language on this server's clock.
func (s *server) firstWhen(lang string, unix int64) string {
	t := time.Unix(unix, 0)
	l := noticeNL
	for i, c := range noticeCodes {
		if c == lang {
			l = noticeLanguage(i)
		}
	}
	return l.date(t.Format(time.DateOnly)) + " " + t.Format("15:04")
}

// firstCount picks the singular or plural label ({n}); French takes the
// singular for 0 and 1, the other catalogue languages only for 1.
func firstCount(lang string, n int, one, other string) string {
	text := other
	if n == 1 || (lang == "fr" && n == 0) {
		text = one
	}
	return fill(text, "n", strconv.Itoa(n))
}

// firstSize is a size in MB or GB with the language's decimal mark.
func firstSize(lang string, n int64) string {
	v, unit := float64(n)/1e6, "MB"
	if v >= 1000 {
		v, unit = v/1000, "GB"
	}
	out := strconv.FormatFloat(v, 'f', 1, 64)
	if lang != "en" {
		out = strings.Replace(out, ".", ",", 1)
	}
	return out + " " + unit
}

// firstStartCode checks the one-time code (firstStartCodeFile); it works once.
func (s *server) firstStartCode(w http.ResponseWriter, r *http.Request, v *firstStartView) {
	f := s.firstStart
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.code == "" || f.tries >= 10 {
		v.Phase = "locked"
		return
	}
	typed := normFirstCode(r.PostFormValue("code"))
	if subtle.ConstantTimeCompare([]byte(typed), []byte(normFirstCode(f.code))) != 1 {
		f.tries++
		v.Phase, v.Error, v.Step = "code", v.L["codeWrong"], fill(v.L["step"], "n", "1")
		if f.tries >= 10 {
			v.Phase, v.Error = "locked", ""
			slog.Warn("first start: too many wrong codes; restart the server for a new one")
		}
		return
	}
	raw := make([]byte, 24)
	rand.Read(raw)
	cookie := hex.EncodeToString(raw)
	sum := sha256.Sum256([]byte(cookie))
	f.code, f.token = "", hex.EncodeToString(sum[:])
	if f.codeFile != "" {
		os.Remove(f.codeFile)
	}
	http.SetCookie(w, &http.Cookie{Name: firstStartCookie, Value: cookie, Path: "/herstel", MaxAge: 24 * 3600, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteStrictMode})
	v.Phase = ""
}

// firstStartFrom picks where the backup is: a folder on this server, the
// S3 bucket's backups prefix or a machine with the duty Backups. Picking a
// machine makes a fresh AKR1 code (machinepull.go).
func (s *server) firstStartFrom(ctx context.Context, from string) {
	f := s.firstStart
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.phase == "staging" || f.phase == "installing" {
		return
	}
	switch from {
	case "s3", "machine":
	default:
		from = ""
	}
	f.from, f.phase, f.err, f.detail = from, "", "", ""
	if f.pull != nil {
		f.pull.close()
		f.pull = nil
	}
	if from == "machine" {
		f.pull = s.newMachinePull(ctx)
	}
}

// firstStartKey reads the recovery code or the recovery file; errKey is a
// herstel.* label when neither works.
func firstStartKey(r *http.Request) (k dbbackup.Key, bundle *recovery.Bundle, errKey string) {
	if file, _, ferr := r.FormFile("file"); ferr == nil {
		raw, _ := io.ReadAll(io.LimitReader(file, 128<<10))
		file.Close()
		if len(raw) > 0 {
			b, perr := recovery.Parse(raw)
			if perr != nil {
				return nil, nil, "errFile"
			}
			k, err := b.Key()
			if err != nil {
				return nil, nil, "errFile"
			}
			return k, &b, ""
		}
	}
	code := strings.TrimSpace(r.PostFormValue("key"))
	if code == "" {
		return nil, nil, "errNoKey"
	}
	k, err := recovery.ParseCode(code)
	if err != nil {
		return nil, nil, "errCode"
	}
	return k, nil, ""
}

// firstStartCheck takes the source and the key and starts restoring into
// the staging folder.
func (s *server) firstStartCheck(r *http.Request) {
	f := s.firstStart
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.phase == "staging" || f.phase == "installing" {
		return
	}
	fail := func(key, detail string) { f.phase, f.err, f.detail = "failed", key, detail }
	var (
		src  restore.Source
		from backupdir.Source
		pull *machinePull
	)
	switch f.from {
	case "s3":
		f.s3 = firstS3{Endpoint: strings.TrimSpace(r.PostFormValue("endpoint")), Region: strings.TrimSpace(r.PostFormValue("region")), Bucket: strings.TrimSpace(r.PostFormValue("bucket"))}
		if f.s3.Region == "" {
			f.s3.Region = "us-east-1"
		}
		c, err := recstore.NewS3(recstore.Config{Endpoint: f.s3.Endpoint, Region: f.s3.Region, Bucket: f.s3.Bucket,
			Access: strings.TrimSpace(r.PostFormValue("access")), Secret: strings.TrimSpace(r.PostFormValue("secret"))})
		if err != nil {
			fail("errS3Config", "")
			return
		}
		from = backupdir.FromStore(c.Backups())
	case "machine":
		pull = f.pull
		if pull == nil || !pull.here() {
			fail("errMachineNone", "")
			return
		}
		from = pull.source()
	default:
		folder := strings.TrimSpace(r.PostFormValue("folder"))
		f.folder = folder
		if !filepath.IsAbs(folder) {
			fail("errRelative", "")
			return
		}
		if fi, err := os.Stat(folder); err != nil || !fi.IsDir() {
			fail("errNotThere", "")
			return
		}
		from = backupdir.Folder(folder)
		src.Folder = folder
	}
	k, bundle, errKey := firstStartKey(r)
	if errKey != "" {
		fail(errKey, "")
		return
	}
	src.From, src.Key, src.Bundle = from, k, bundle
	// The source answers within a short while, or says why not.
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	switch err := from.Check(ctx, k); {
	case err == nil:
	case errors.Is(err, backupdir.ErrMissing):
		fail("errNotThere", "")
		return
	case errors.Is(err, backupdir.ErrNotMounted):
		fail("errNotBackup", "")
		return
	case errors.Is(err, backupdir.ErrOtherKey):
		fail("errOtherKey", "")
		return
	case errors.Is(err, recstore.ErrAccess):
		fail("errS3Access", "")
		return
	case errors.Is(err, recstore.ErrUnavailable), errors.Is(err, context.DeadlineExceeded):
		fail("errS3Down", "")
		return
	default:
		fail("errOther", err.Error())
		return
	}
	if snaps, err := from.Snapshots(ctx); err != nil || len(snaps) == 0 {
		switch {
		case f.from == "s3" && errors.Is(err, recstore.ErrAccess):
			fail("errS3Access", "")
		case f.from == "s3" && errors.Is(err, fs.ErrNotExist):
			fail("errS3Empty", "")
		case f.from == "s3" && err != nil:
			fail("errS3Down", "")
		case f.from == "s3":
			fail("errS3Empty", "")
		default:
			fail("errNoSnapshot", "")
		}
		return
	}
	p, err := s.place()
	if err != nil {
		fail("errOther", err.Error())
		return
	}
	if _, err := p.Check(context.Background()); err != nil {
		fail("errInUse", "")
		return
	}
	kind := firstNonEmpty(f.from, "folder")
	f.phase, f.err, f.detail, f.done, f.all = "staging", "", "", 0, 0
	go func() {
		st, err := restore.Stage(context.Background(), p, src, db.Latest(), func(done, all int) {
			f.mu.Lock()
			f.done, f.all = done, all
			f.mu.Unlock()
		})
		f.mu.Lock()
		defer f.mu.Unlock()
		switch {
		case err == nil:
			f.phase, f.staged = "staged", st
			slog.Info("first start: backup restored into the staging folder and checked", "from", kind, "snapshot", st.Snapshot, "files", st.Files)
		case errors.Is(err, dbbackup.ErrKey), errors.Is(err, backupdir.ErrOtherKey):
			fail("errOtherKey", "")
		case errors.Is(err, dbbackup.ErrNewer):
			fail("errNewer", "")
		case errors.Is(err, errPullGone):
			fail("errMachineGone", "")
		case errors.Is(err, recstore.ErrAccess):
			fail("errS3Access", "")
		case errors.Is(err, recstore.ErrUnavailable):
			fail("errS3Down", "")
		case errors.Is(err, dbbackup.ErrCorrupt), errors.Is(err, fs.ErrNotExist):
			fail("errDamaged", "")
		default:
			fail("errOther", err.Error())
		}
		if pull != nil {
			pull.finish(err == nil)
		}
		if err != nil {
			slog.Warn("first start: restore check failed", "from", kind, "err", err)
		}
	}()
}

// firstStartInstall stops the server and moves the staged copy into place;
// the program then starts again with the same flags.
func (s *server) firstStartInstall() {
	f := s.firstStart
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.phase != "staged" || f.restart == nil {
		return
	}
	f.phase = "installing"
	st := f.staged
	st.Token = f.token
	slog.Info("first start: restoring into place; the server starts again", "snapshot", st.Snapshot)
	go func() {
		// Let the redirect reach the browser first.
		time.Sleep(300 * time.Millisecond)
		f.restart(func() error {
			aside, err := st.Install(context.Background(), time.Now())
			if aside != "" {
				slog.Info("first start: the fresh install's files were moved aside", "folder", aside)
			}
			return err
		})
	}()
}

var firstStartTmpl = template.Must(template.New("herstel").Parse(`<!doctype html>
<html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
{{if .Refresh}}<meta http-equiv="refresh" content="{{.Refresh}}">{{end}}
<title>{{if eq .Phase "done"}}{{.L.done}}{{else}}{{.L.title}}{{end}} · Akkoord</title>
<link rel="icon" href="/favicon.ico">
<style>{{.Fonts}}
*{box-sizing:border-box}body{margin:0;background:#f6f1e7;color:#1d2422;font:17px/1.55 Inter,system-ui,sans-serif}
main{width:min(92%,640px);margin:auto;padding:clamp(20px,6vw,64px) 0}
header{display:flex;align-items:center;gap:12px;margin-bottom:20px}header img{width:40px;height:40px}
h1{font:740 clamp(24px,4vw,34px)/1.15 Archivo,system-ui,sans-serif;margin:0 0 6px;text-wrap:balance}
.step{color:#5d675f;font-size:14px;font-weight:600;margin:0}
.card{background:#fffdf8;border:1px solid #ded6c6;border-radius:16px;padding:clamp(16px,4vw,28px);margin-top:18px}
label{display:block;font-weight:700;margin:16px 0 4px}label:first-child{margin-top:0}
input[type=text],input[type=password],textarea{width:100%;font:inherit;padding:11px 13px;border:1px solid #b9b09f;border-radius:10px;background:#fff}
textarea{min-height:5.5em;font-family:ui-monospace,Menlo,monospace;letter-spacing:.04em}
input[type=file]{font:inherit;max-width:100%}
.hint{color:#5d675f;font-size:14.5px;margin:4px 0 0}
button,a.btn{display:inline-flex;align-items:center;justify-content:center;font:inherit;font-weight:700;min-height:48px;padding:10px 22px;border-radius:26px;border:none;cursor:pointer;background:#c4421a;color:#fff;text-decoration:none;margin-top:18px}
button.sec{background:#ebe4d6;color:#1d2422}
.from{margin-top:18px}.from .row{gap:8px}.from form{display:contents}
button.tab{margin-top:6px;min-height:44px;padding:8px 18px;background:#ebe4d6;color:#1d2422;font-weight:600}
button.tab[aria-current]{background:#1d2422;color:#fffdf8}
.row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.err{background:#fde8e1;border:1px solid #e2a08c;color:#7b2410;border-radius:10px;padding:10px 14px;margin:0 0 14px}
.ok{border-left:4px solid #2e8540;padding-left:12px}
ul{padding-left:1.2em;margin:8px 0}li{margin:4px 0}
code{font-family:ui-monospace,Menlo,monospace;font-size:.92em;background:#ebe4d6;border-radius:5px;padding:1px 5px;overflow-wrap:anywhere}
.bar{height:8px;background:#ebe4d6;border-radius:4px;overflow:hidden;margin-top:12px}.bar i{display:block;height:100%;width:40%;background:#c4421a;animation:go 1.2s ease-in-out infinite alternate}
@keyframes go{from{margin-left:0}to{margin-left:60%}}
@media (prefers-reduced-motion:reduce){.bar i{animation:none;width:100%;opacity:.5}}
:focus-visible{outline:3px solid #1d6b8f;outline-offset:3px}
</style></head><body><main data-herstel="{{.Phase}}">
<header><img src="/brand/favicon.svg" alt=""><div>{{if .Step}}<p class="step">{{.Step}}</p>{{end}}<h1>{{if eq .Phase "done"}}{{.L.done}}{{else if eq .Phase "installing"}}{{.L.restarting}}{{else}}{{.L.title}}{{end}}</h1></div></header>
{{if eq .Phase "inuse"}}<div class="card"><p>{{.L.inUse}}</p><p class="hint"><code>akkoord admin backup restore -dir … -in-place -data …</code></p><a class="btn" href="/">{{.L.toApp}}</a></div>
{{else if eq .Phase "locked"}}<div class="card"><p role="alert">{{.L.locked}}</p></div>
{{else if eq .Phase "code"}}<p>{{.L.lead}}</p>
<form class="card" method="post" action="/herstel"><input type="hidden" name="step" value="code">
{{if .Error}}<p class="err" role="alert">{{.Error}}</p>{{end}}
<label for="code">{{.L.codeLabel}}</label><input type="text" id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required autofocus>
<p class="hint">{{.L.codeHint}}</p><button type="submit">{{.L.next}}</button></form>
<p class="hint">{{.L.newBand}}</p>
{{else if eq .Phase "source"}}<nav class="from" aria-label="{{.L.fromLabel}}"><p class="step">{{.L.fromLabel}}</p><div class="row">
<form method="post" action="/herstel"><input type="hidden" name="step" value="from"><input type="hidden" name="from" value="folder"><button type="submit" class="tab"{{if eq .From ""}} aria-current="true"{{end}} data-from="folder">{{.L.fromFolder}}</button></form>
<form method="post" action="/herstel"><input type="hidden" name="step" value="from"><input type="hidden" name="from" value="s3"><button type="submit" class="tab"{{if eq .From "s3"}} aria-current="true"{{end}} data-from="s3">{{.L.fromS3}}</button></form>
<form method="post" action="/herstel"><input type="hidden" name="step" value="from"><input type="hidden" name="from" value="machine"><button type="submit" class="tab"{{if eq .From "machine"}} aria-current="true"{{end}} data-from="machine">{{.L.fromMachine}}</button></form>
</div></nav>
{{if and (eq .From "machine") .Machine (not .Machine.Here)}}<div class="card" data-machine-pull>
{{if .Error}}<p class="err" role="alert">{{.Error}}</p>{{end}}
<p>{{.L.machineLead}}</p>
{{if .Machine.Off}}<p class="err" role="alert" data-machine-off>{{.L.machineOff}}</p>
{{else if .Machine.Expired}}<p class="err" role="alert">{{.L.machineExpired}}</p><form method="post" action="/herstel"><input type="hidden" name="step" value="machinecode"><button type="submit">{{.L.machineNewCode}}</button></form>
{{else}}<label>{{.L.machineStep}}</label><p><code data-restore-command>{{.Machine.Command}}</code></p>
<p class="hint">{{.L.machineHint}}</p>
<p role="status" data-machine-wait><strong>{{.L.machineWaiting}}</strong></p><div class="bar"><i></i></div>{{end}}
</div>
{{else}}<form class="card" method="post" action="/herstel" enctype="multipart/form-data" data-source="{{if .From}}{{.From}}{{else}}folder{{end}}"><input type="hidden" name="step" value="check">
{{if .Error}}<p class="err" role="alert">{{.Error}}</p>{{end}}
{{if eq .From "s3"}}<p>{{.L.s3Lead}}</p>
<label for="endpoint">{{.L.s3Endpoint}}</label><input type="text" id="endpoint" name="endpoint" value="{{.S3.Endpoint}}" placeholder="https://s3.example.com" spellcheck="false" autocomplete="off" required autofocus>
<p class="hint">{{.L.s3EndpointHint}}</p>
<label for="region">{{.L.s3Region}}</label><input type="text" id="region" name="region" value="{{if .S3.Region}}{{.S3.Region}}{{else}}us-east-1{{end}}" spellcheck="false" autocomplete="off">
<label for="bucket">{{.L.s3Bucket}}</label><input type="text" id="bucket" name="bucket" value="{{.S3.Bucket}}" spellcheck="false" autocomplete="off" required>
<label for="access">{{.L.s3Access}}</label><input type="text" id="access" name="access" spellcheck="false" autocomplete="off" required>
<label for="secret">{{.L.s3Secret}}</label><input type="password" id="secret" name="secret" autocomplete="off" required>
<p class="hint">{{.L.s3KeysHint}}</p>
{{else if eq .From "machine"}}<p class="ok" data-machine-here><strong>{{.L.machineHere}}</strong></p><ul>{{range .Machine.Lines}}<li>{{.}}</li>{{end}}</ul>
{{else}}<label for="folder">{{.L.folderLabel}}</label><input type="text" id="folder" name="folder" value="{{.Folder}}" placeholder="/mnt/usb/akkoord-backup" spellcheck="false" required autofocus>
<p class="hint">{{.L.folderHint}}</p>{{end}}
<label for="key">{{.L.keyLabel}}</label><textarea id="key" name="key" autocomplete="off" autocapitalize="characters" spellcheck="false"{{if eq .From "machine"}} autofocus{{end}}></textarea>
<p class="hint">{{.L.keyHint}}</p>
<label for="file">{{.L.fileLabel}}</label><input type="file" id="file" name="file" accept=".txt,text/plain">
<button type="submit">{{.L.check}}</button></form>{{end}}
{{else if eq .Phase "staging"}}<div class="card" role="status"><p><strong>{{.L.staging}}</strong></p>{{range .Lines}}<p>{{.}}</p>{{end}}<div class="bar"><i></i></div><p class="hint">{{.L.stagingNote}}</p></div>
{{else if eq .Phase "staged"}}<div class="card"><p class="ok"><strong>{{.L.checked}}</strong></p><ul>{{range .Lines}}<li>{{.}}</li>{{end}}</ul>
<p class="hint">{{.L.installNote}}</p>
<div class="row"><form method="post" action="/herstel"><input type="hidden" name="step" value="install"><button type="submit" autofocus>{{.L.install}}</button></form>
<form method="post" action="/herstel"><input type="hidden" name="step" value="again"><button type="submit" class="sec">{{.L.other}}</button></form></div></div>
{{else if eq .Phase "installing"}}<div class="card" role="status"><p>{{.L.restartingNote}}</p><div class="bar"><i></i></div></div>
{{else if eq .Phase "done"}}<div class="card"><p class="ok"><strong>{{.L.doneLogin}}</strong></p><ul>{{range .Lines}}<li>{{.}}</li>{{end}}</ul><a class="btn" href="/beheer">{{.L.toApp}}</a></div>
{{end}}</main></body></html>`))

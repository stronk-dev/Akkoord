package server

// /herstel "Van een machine" (DESIGN §9, "Restoring from S3 or a machine";
// leader 25 Dec, "Herstel direct van daar"). A fresh server shows a restore
// code (machine.Restore, AKR1) for its own machine listener; the machine
// with the duty Backups runs `akkoord machine send-backups -code …` and
// sends its sealed backups over that listener, one file at a time, only as
// the restore reads them (nothing is copied to disk first). The machine
// never gets a key and never receives anything but object names; the code
// enrolls nothing and dies after a restore, after 30 minutes, or when the
// page picks another source.

import (
	"context"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/machine"
)

// pullTTL is how long a restore code works.
const pullTTL = 30 * time.Minute

// pullWait is how long the restore waits for the machine to send a file
// it asked for (the machine asks again at least every pullPoll).
var (
	pullWait = 2 * time.Minute
	pullPoll = 25 * time.Second
)

// errPullGone: the machine stopped sending.
var errPullGone = errors.New("the machine stopped sending")

type machinePull struct {
	off     bool   // the machine listener is off: no code
	code    string // shown on the page only
	hash    string // machine.SecretHash of the secret
	expires time.Time

	mu     sync.Mutex
	hello  time.Time // when the machine said hello ("" not yet)
	snaps  []backupdir.Snapshot
	want   string             // the key the restore waits for
	asked  bool               // want was handed to the machine
	got    chan io.ReadCloser // the file for want, or nil for missing
	wake   chan struct{}      // a want or the end is ready for /next
	done   bool               // the restore ended
	ok     bool               // ... restored and checked
	closed bool               // another source was picked
}

type machinePullView struct {
	Off     bool
	Code    string
	Command string
	Expired bool
	Here    bool
	Lines   []string
}

// newMachinePull makes a restore code for this server's machine listener.
func (s *server) newMachinePull(ctx context.Context) *machinePull {
	p := &machinePull{wake: make(chan struct{}, 1)}
	if s.machines == nil || s.machines.ca == nil || len(s.machines.addrs) == 0 {
		p.off = true
		return p
	}
	addrs := s.st.MachineCodeAddrs(ctx)
	if len(addrs) == 0 {
		p.off = true
		return p
	}
	rc, err := machine.NewRestore(addrs, machine.Fingerprint(s.machines.ca.Cert))
	if err != nil {
		p.off = true
		return p
	}
	p.code, p.hash, p.expires = rc.String(), machine.SecretHash(rc.Secret[:]), s.now().Add(pullTTL)
	return p
}

func (p *machinePull) view(lang string, l map[string]string, now time.Time, when func(int64) string) *machinePullView {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	v := &machinePullView{Off: p.off, Code: p.code, Expired: !p.off && now.After(p.expires) && p.hello.IsZero()}
	if p.off {
		return v
	}
	v.Command = "akkoord machine send-backups -code " + p.code
	if !p.hello.IsZero() {
		v.Here = true
		newest := ""
		if len(p.snaps) > 0 {
			newest = p.snaps[0].Key
		}
		v.Lines = append(v.Lines, firstCount(lang, len(p.snaps), l["machineSnaps_one"], l["machineSnaps_other"]))
		if t, ok := snapshotTime(newest); ok {
			v.Lines = append(v.Lines, fill(l["machineNewest"], "when", when(t)))
		}
	}
	return v
}

// snapshotTime reads the time in a snapshot key (akb-20061231T150405Z-…).
func snapshotTime(key string) (int64, bool) {
	if len(key) < 20 {
		return 0, false
	}
	t, err := time.Parse("20060102T150405Z", key[4:20])
	if err != nil {
		return 0, false
	}
	return t.Unix(), true
}

func (p *machinePull) here() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return !p.hello.IsZero() && !p.closed
}

// finish ends the lane: the machine hears done at its next ask. A failed
// restore leaves the code usable until it expires (send again).
func (p *machinePull) finish(ok bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.done, p.ok = true, ok
	p.want, p.asked = "", false
	p.signal()
	if !ok {
		// A new run starts from a new hello.
		p.hello = time.Time{}
	}
}

func (p *machinePull) close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed, p.done = true, true
	p.signal()
}

func (p *machinePull) signal() {
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

// open: the code's secret matches and the lane may be used now.
func (p *machinePull) open(secret []byte, now time.Time) bool {
	if p == nil || p.off || len(secret) != 16 {
		return false
	}
	ok := subtle.ConstantTimeCompare([]byte(machine.SecretHash(secret)), []byte(p.hash)) == 1
	p.mu.Lock()
	defer p.mu.Unlock()
	return ok && !p.closed && !(p.done && p.ok) && (now.Before(p.expires) || !p.hello.IsZero())
}

// source reads the machine's backups as the restore asks for them.
func (p *machinePull) source() backupdir.Source { return pullSource{p} }

type pullSource struct{ p *machinePull }

func (s pullSource) Check(context.Context, dbbackup.Key) error { return nil }

func (s pullSource) Snapshots(context.Context) ([]backupdir.Snapshot, error) {
	s.p.mu.Lock()
	defer s.p.mu.Unlock()
	return append([]backupdir.Snapshot(nil), s.p.snaps...), nil
}

func (s pullSource) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	p := s.p
	got := make(chan io.ReadCloser, 1)
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return nil, errPullGone
	}
	p.want, p.asked, p.got, p.done = key, false, got, false
	p.signal()
	p.mu.Unlock()
	t := time.NewTimer(pullWait)
	defer t.Stop()
	select {
	case rc := <-got:
		if rc == nil {
			return nil, fs.ErrNotExist
		}
		return rc, nil
	case <-t.C:
		p.mu.Lock()
		if p.got == got {
			p.want, p.got = "", nil
		}
		p.mu.Unlock()
		return nil, errPullGone
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// pullBody hands an upload's body to the restore; Close lets the handler
// answer the machine.
type pullBody struct {
	io.Reader
	once sync.Once
	done chan struct{}
}

func (b *pullBody) Close() error {
	b.once.Do(func() { close(b.done) })
	return nil
}

// ---------- the restore lane on the machine listener ----------

func (l *machineLink) currentPull() *machinePull {
	f := l.s.firstStart
	if f == nil {
		return nil
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.from != "machine" {
		return nil
	}
	return f.pull
}

func (l *machineLink) restoreHello(w http.ResponseWriter, r *http.Request) {
	var in machine.RestoreHello
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&in) != nil {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	p := l.currentPull()
	if !p.open(in.Secret, l.s.now()) || !l.s.pristine(r.Context()) {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	var snaps []backupdir.Snapshot
	for _, sn := range in.Snapshots {
		if len(sn.Key) > 3 && sn.Key[:4] == "akb-" && machine.ValidBackupKey(sn.Key) && sn.Bytes > 0 {
			snaps = append(snaps, backupdir.Snapshot{Key: sn.Key, Bytes: sn.Bytes})
		}
		if len(snaps) >= 1000 {
			break
		}
	}
	p.mu.Lock()
	p.hello, p.snaps, p.done, p.ok = l.s.now(), snaps, false, false
	p.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (l *machineLink) restoreNext(w http.ResponseWriter, r *http.Request) {
	var in machine.RestoreAsk
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in) != nil {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	p := l.currentPull()
	if p == nil || p.off || len(in.Secret) != 16 || subtle.ConstantTimeCompare([]byte(machine.SecretHash(in.Secret)), []byte(p.hash)) != 1 {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	t := time.NewTimer(pullPoll)
	defer t.Stop()
	for {
		p.mu.Lock()
		switch {
		case p.closed:
			p.mu.Unlock()
			writeJSON(w, http.StatusOK, machine.RestoreWant{Done: true})
			return
		case p.want != "" && !p.asked:
			p.asked = true
			key := p.want
			p.mu.Unlock()
			writeJSON(w, http.StatusOK, machine.RestoreWant{Key: key})
			return
		case p.done:
			ok := p.ok
			p.mu.Unlock()
			writeJSON(w, http.StatusOK, machine.RestoreWant{Done: true, OK: ok})
			return
		case p.hello.IsZero():
			p.mu.Unlock()
			writeErr(w, http.StatusForbidden, "refused")
			return
		}
		p.mu.Unlock()
		select {
		case <-p.wake:
		case <-t.C:
			w.WriteHeader(http.StatusNoContent)
			return
		case <-r.Context().Done():
			// The machine went away: hand the key out again to the next ask.
			p.mu.Lock()
			p.asked = false
			p.mu.Unlock()
			return
		}
	}
}

func (l *machineLink) restoreObject(w http.ResponseWriter, r *http.Request) {
	secret, err := hex.DecodeString(r.Header.Get(machine.RestoreSecretHeader))
	p := l.currentPull()
	if err != nil || p == nil || p.off || len(secret) != 16 || subtle.ConstantTimeCompare([]byte(machine.SecretHash(secret)), []byte(p.hash)) != 1 {
		writeErr(w, http.StatusForbidden, "refused")
		return
	}
	key := r.URL.Query().Get("key")
	p.mu.Lock()
	if p.closed || p.want == "" || key != p.want || !p.asked || p.got == nil {
		p.mu.Unlock()
		writeErr(w, http.StatusConflict, "not asked")
		return
	}
	got := p.got
	p.want, p.asked, p.got = "", false, nil
	p.mu.Unlock()
	if r.URL.Query().Get("missing") == "1" {
		got <- nil
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	body := &pullBody{Reader: r.Body, done: make(chan struct{})}
	if n, _ := strconv.ParseInt(r.Header.Get("Content-Length"), 10, 64); n > 0 {
		body.Reader = io.LimitReader(r.Body, n)
	}
	got <- body
	select {
	case <-body.done:
	case <-r.Context().Done():
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

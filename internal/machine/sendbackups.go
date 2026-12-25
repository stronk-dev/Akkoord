package machine

// Restoring a fresh app from a machine's backups (DESIGN §9, "Restoring
// from S3 or a machine"). The app was lost; a machine with the duty Backups
// still holds the sealed snapshots and files in its backups folder, which
// it can never open (it never holds backup.key). The fresh app's /herstel
// page shows a restore code (AKR1): its machine listener addresses, the
// fingerprint of its own (new) machine CA and a 128-bit secret. On the
// machine, `akkoord machine send-backups -code AKR1-…` dials that listener
// (the machine dials the app, as always), pins the CA from the code and
// sends, file by file, only what the app asks for: the list of snapshots,
// then the newest snapshot and the files its manifest names. It sends
// nothing else, receives nothing but object names, and changes nothing in
// its folder or its link to the old app. The code is single-purpose: it
// enrolls nothing and opens no other route.
//
//	POST /m/v1/restore/hello   {secret, snapshots}       200 | 403
//	POST /m/v1/restore/next    {secret}                  {key} | {done, ok} | 204 (ask again)
//	POST /m/v1/restore/object?key=K  X-Akkoord-Restore: hex secret, body: the file as stored (missing=1: not here)

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Paths of the restore lane on the machine listener. They need no client
// certificate, only the restore code's secret, and answer only while a
// fresh app's /herstel page waits for a machine.
const (
	PathRestoreHello  = "/m/v1/restore/hello"
	PathRestoreNext   = "/m/v1/restore/next"
	PathRestoreObject = "/m/v1/restore/object"
	// RestoreSecretHeader carries the secret (hex) on an object upload.
	RestoreSecretHeader = "X-Akkoord-Restore"
)

const restorePrefix = "AKR1-"

var errRestoreCode = errors.New("not a valid AKR1 restore code")

// Restore is what an AKR1 code carries; the app keeps the secret's hash.
type Restore struct {
	Addrs  []netip.AddrPort
	CA     [32]byte
	Secret [16]byte
}

// NewRestore makes a restore code with a fresh secret.
func NewRestore(addrs []netip.AddrPort, ca [32]byte) (Restore, error) {
	r := Restore{Addrs: addrs, CA: ca}
	if len(addrs) == 0 || len(addrs) > 8 {
		return r, errors.New("restore code: 1 to 8 listener addresses")
	}
	_, err := rand.Read(r.Secret[:])
	return r, err
}

// String is the code people copy: AKR1- and base32 in groups of five.
func (r Restore) String() string {
	var b bytes.Buffer
	encodeAddrs(&b, r.Addrs)
	b.Write(r.CA[:])
	b.Write(r.Secret[:])
	return groupCode(restorePrefix, b.Bytes())
}

// ParseRestore reads a code; spaces, dashes and case do not matter.
func ParseRestore(s string) (Restore, error) {
	var r Restore
	b, ok := decodeCode(restorePrefix, s)
	if !ok {
		return r, errRestoreCode
	}
	addrs, b, ok := decodeAddrs(b)
	if !ok || len(b) != 32+16 {
		return r, errRestoreCode
	}
	r.Addrs = addrs
	copy(r.CA[:], b[:32])
	copy(r.Secret[:], b[32:])
	return r, nil
}

// RestoreSnap is one snapshot in the machine's backups folder.
type RestoreSnap struct {
	Key   string `json:"key"`
	Bytes int64  `json:"bytes"`
}

// RestoreHello opens the lane: the secret and the snapshots there are.
type RestoreHello struct {
	Secret    []byte        `json:"secret"`
	Snapshots []RestoreSnap `json:"snapshots"`
}

// RestoreAsk asks the app what it wants next.
type RestoreAsk struct {
	Secret []byte `json:"secret"`
}

// RestoreWant is the app's answer: a key to send, or done (ok: restored
// and checked; not ok: the app stopped, its page says why).
type RestoreWant struct {
	Key  string `json:"key,omitempty"`
	Done bool   `json:"done,omitempty"`
	OK   bool   `json:"ok,omitempty"`
}

// backupKey: the names a backups folder holds (dbbackup snapshots,
// backupdir objects, the marker), the only names the lane sends.
var backupKey = regexp.MustCompile(`^(akb-[0-9TZ]{16}-[a-z0-9]{8}|ako-[0-9a-f]{32})$`)

// ValidBackupKey reports whether key may be asked for on the restore lane.
func ValidBackupKey(key string) bool { return backupKey.MatchString(key) }

// BackupsFolder finds the backups folder of this machine: dir when given,
// else backups/ in the store folder, else akkoord/backups/ in a granted
// space; the first that holds snapshots.
func BackupsFolder(dir, store string, spaces []string) (string, error) {
	var tries []string
	if dir != "" {
		tries = append(tries, dir)
	} else {
		if store != "" {
			tries = append(tries, filepath.Join(store, "backups"))
		}
		for _, s := range spaces {
			if s = strings.TrimSpace(s); s != "" {
				tries = append(tries, filepath.Join(s, "akkoord", "backups"))
			}
		}
	}
	if len(tries) == 0 {
		return "", errors.New("say where the backups are: -dir, or the same -store or -spaces as the machine itself")
	}
	for _, t := range tries {
		if snaps, err := listSnapshots(t); err == nil && len(snaps) > 0 {
			return t, nil
		}
	}
	return "", fmt.Errorf("no Akkoord backups in %s", strings.Join(tries, ", "))
}

// listSnapshots lists the snapshots in a backups folder, newest first.
func listSnapshots(dir string) ([]RestoreSnap, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var out []RestoreSnap
	for _, e := range ents {
		key, ok := strings.CutSuffix(e.Name(), ".object")
		if !ok || !strings.HasPrefix(key, "akb-") || !backupKey.MatchString(key) || !e.Type().IsRegular() {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, RestoreSnap{Key: key, Bytes: fi.Size()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key > out[j].Key })
	return out, nil
}

// SendBackups is `akkoord machine send-backups`: it offers the backups in
// dir to the app named by the code and sends what the app asks for, until
// the app says it is done. Progress goes to out; the code is never printed.
func SendBackups(ctx context.Context, code, dir string, out io.Writer) error {
	rc, err := ParseRestore(code)
	if err != nil {
		return err
	}
	snaps, err := listSnapshots(dir)
	if err != nil {
		return err
	}
	if len(snaps) == 0 {
		return fmt.Errorf("no Akkoord backups in %s", dir)
	}
	fmt.Fprintf(out, "offering %d backups from %s (the newest: %s)\n", len(snaps), dir, snaps[0].Key)
	var (
		hc   *http.Client
		base string
		last error
	)
	hello, _ := json.Marshal(RestoreHello{Secret: rc.Secret[:], Snapshots: snaps})
	for _, a := range rc.Addrs {
		c := restoreClient(a, rc.CA)
		res, err := post(ctx, c, "https://"+a.String()+PathRestoreHello, hello)
		if err != nil {
			last = fmt.Errorf("%s: %w", a, err)
			continue
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return errors.New("the app refused the code: it is used, expired, or its page no longer waits for a machine; make a new one on /herstel")
		}
		hc, base = c, "https://"+a.String()
		fmt.Fprintf(out, "reached the app at %s; type the recovery code on its page\n", a)
		break
	}
	if hc == nil {
		return fmt.Errorf("no listener address in the code answered: %w", last)
	}
	ask, _ := json.Marshal(RestoreAsk{Secret: rc.Secret[:]})
	sent, bytesSent := 0, int64(0)
	for misses := 0; ; {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		res, err := post(ctx, hc, base+PathRestoreNext, ask)
		if err != nil {
			if misses++; misses > 12 {
				return fmt.Errorf("lost the app: %w", err)
			}
			time.Sleep(5 * time.Second)
			continue
		}
		misses = 0
		var want RestoreWant
		status := res.StatusCode
		if status == http.StatusOK {
			err = json.NewDecoder(io.LimitReader(res.Body, 4<<10)).Decode(&want)
		}
		res.Body.Close()
		switch {
		case status == http.StatusNoContent:
			continue
		case status != http.StatusOK || err != nil:
			return errors.New("the app no longer takes this code: make a new one on /herstel")
		case want.Done && want.OK:
			fmt.Fprintf(out, "done: the app restored and checked the backup (%d files, %d MiB sent)\n", sent, bytesSent>>20)
			return nil
		case want.Done:
			return errors.New("the app stopped the restore: its /herstel page says why")
		case !ValidBackupKey(want.Key):
			return errors.New("the app asked for something that is no backup")
		}
		n, err := sendObject(ctx, hc, base, rc.Secret[:], dir, want.Key)
		if err != nil {
			fmt.Fprintf(out, "could not send %s: %v (the app asks again)\n", want.Key, err)
			continue
		}
		sent++
		bytesSent += n
		if sent == 1 || sent%50 == 0 {
			fmt.Fprintf(out, "sent %d files (%d MiB)\n", sent, bytesSent>>20)
		}
	}
}

func sendObject(ctx context.Context, hc *http.Client, base string, secret []byte, dir, key string) (int64, error) {
	url := base + PathRestoreObject + "?key=" + key
	f, err := os.Open(filepath.Join(dir, key+".object"))
	var body io.Reader = http.NoBody
	var size int64
	if errors.Is(err, os.ErrNotExist) {
		url += "&missing=1"
	} else if err != nil {
		return 0, err
	} else {
		defer f.Close()
		fi, err := f.Stat()
		if err != nil {
			return 0, err
		}
		body, size = f, fi.Size()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, body)
	if err != nil {
		return 0, err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set(RestoreSecretHeader, hex.EncodeToString(secret))
	res, err := hc.Do(req)
	if err != nil {
		return 0, err
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("the app answered %d", res.StatusCode)
	}
	return size, nil
}

func post(ctx context.Context, hc *http.Client, url string, body []byte) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	return hc.Do(req)
}

// restoreClient talks to one listener address, pinned to the code's CA.
// No client certificate: the lane takes the code's secret.
func restoreClient(a netip.AddrPort, pin [32]byte) *http.Client {
	host := a.Addr().Unmap().String()
	tr := &http.Transport{
		DialContext:         (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
		TLSHandshakeTimeout: 10 * time.Second,
		TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS13, InsecureSkipVerify: true, ServerName: host,
			VerifyConnection: func(cs tls.ConnectionState) error { return VerifyListener(pin, host, time.Now())(cs) }},
		ResponseHeaderTimeout: 2 * time.Hour,
	}
	return &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

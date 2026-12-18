package catalogue

import (
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
)

// URLs are release metadata owned by the application, never operator or
// member input. Even a CDN redirect may only use the expected HTTPS hosts.
const musicBase = "https://ftp.musicbrainz.org/pub/musicbrainz/data/fullexport/"

var hosts = map[string]bool{
	"ftp.musicbrainz.org": true, "huggingface.co": true, "us.aws.cdn.hf.co": true,
	"cas-bridge.xethub.hf.co": true, "zenodo.org": true,
}

// Hosts lists the dataset hosts, for the connection test.
func Hosts() []string {
	out := make([]string, 0, len(hosts))
	for h := range hosts {
		out = append(out, h)
	}
	slices.Sort(out)
	return out
}

var dumpDate = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}$`)
var digestPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

func redirect(r *http.Request, prior []*http.Request) error {
	if r.URL.Scheme != "https" || r.URL.User != nil || !hosts[r.URL.Host] || len(prior) > 3 {
		return &netcheck.HostError{Host: r.URL.Hostname(), Err: netcheck.ErrRedirect}
	}
	return nil
}

// client has no overall time limit: a large download may take hours on a
// slow link. Connecting and the first answer are bounded; after that the
// build's stall watchdog stops a transfer that no longer moves.
func client() *http.Client {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.TLSHandshakeTimeout = 30 * time.Second
	t.ResponseHeaderTimeout = time.Minute
	return &http.Client{Transport: t, CheckRedirect: redirect}
}
func fetch(ctx context.Context, h *http.Client, raw string, offset int64) (*http.Response, error) {
	r, err := http.NewRequestWithContext(ctx, "GET", raw, nil)
	if err != nil || redirect(r, nil) != nil {
		return nil, errors.New("invalid catalogue host")
	}
	r.Header.Set("User-Agent", "Akkoord/1.0 (https://github.com/stronk-dev/Akkoord)")
	r.Header.Set("Accept-Encoding", "identity")
	if offset > 0 {
		r.Header.Set("Range", fmt.Sprintf("bytes=%d-", offset))
	}
	res, err := h.Do(r)
	if err != nil {
		return nil, &netcheck.HostError{Host: r.URL.Hostname(), Err: fmt.Errorf("catalogue server unavailable: %w", err)}
	}
	return res, nil
}

// hostOf names the host that answered, after any redirect.
func hostOf(res *http.Response, raw string) string {
	if res.Request != nil && res.Request.URL != nil {
		return res.Request.URL.Hostname()
	}
	if u, err := url.Parse(raw); err == nil {
		return u.Hostname()
	}
	return ""
}
func manifest(ctx context.Context, h *http.Client, raw string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	res, err := fetch(ctx, h, raw, 0)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return "", &netcheck.StatusError{Host: hostOf(res, raw), Code: res.StatusCode}
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, 65537))
	if err != nil || len(b) > 65536 {
		return "", errors.New("invalid catalogue manifest")
	}
	return strings.TrimSpace(string(b)), nil
}

type release struct {
	raw, digest string
	max         int64
}

// Source is one pinned dataset release as the app release knows it. The
// MusicBrainz entry names the export directory; its digest comes from the
// release's own SHA256SUMS.
type Source struct {
	ID     string `json:"id"`
	URL    string `json:"url"`
	Digest string `json:"digest,omitempty"`
	Size   int64  `json:"size,omitempty"`
}

// Manifest lists the releases compiled into this build, for a remote
// builder that must use exactly these.
func Manifest() []Source {
	out := []Source{{ID: "musicbrainz", URL: musicBase}}
	for _, id := range datasets[1:] {
		r, _ := pinned(id)
		out = append(out, Source{ID: id, URL: r.raw, Digest: r.digest, Size: r.max})
	}
	return out
}

var md5Pattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Valid checks a source against the compiled host list. A remote builder
// refuses any other host, whoever asks.
func (s Source) Valid() bool {
	u, err := url.Parse(s.URL)
	if err != nil || u.Scheme != "https" || u.User != nil || !hosts[u.Host] || len(s.URL) > 512 {
		return false
	}
	if s.ID == "musicbrainz" {
		return s.Digest == "" && s.Size == 0 && strings.HasSuffix(u.Path, "/")
	}
	return slices.Contains(datasets[1:], s.ID) && s.Size > 0 && s.Size <= 16<<30 &&
		(digestPattern.MatchString(s.Digest) || md5Pattern.MatchString(s.Digest))
}

func (m Manager) resolve(ctx context.Context, h *http.Client, id string) (release, error) {
	base := musicBase
	if p, ok := m.Pinned[id]; ok {
		if !p.Valid() || p.ID != id {
			return release{}, errors.New("invalid catalogue source")
		}
		if id != "musicbrainz" {
			return release{p.URL, p.Digest, p.Size}, nil
		}
		base = p.URL
	}
	if id != "musicbrainz" {
		return pinned(id)
	}
	stamp, err := manifest(ctx, h, base+"LATEST")
	if err != nil {
		return release{}, err
	}
	if !dumpDate.MatchString(stamp) {
		return release{}, formatError("invalid dump date")
	}
	root := base + stamp + "/"
	sums, err := manifest(ctx, h, root+"SHA256SUMS")
	if err != nil {
		return release{}, err
	}
	for _, line := range strings.Split(sums, "\n") {
		f := strings.Fields(line)
		if len(f) == 2 && strings.TrimPrefix(f[1], "*") == "mbdump.tar.bz2" && digestPattern.MatchString(f[0]) {
			return release{root + "mbdump.tar.bz2", f[0], 12 << 30}, nil
		}
	}
	return release{}, formatError("missing dataset checksum")
}

func pinned(id string) (release, error) {
	switch id {
	case "chordonomicon":
		return release{"https://huggingface.co/datasets/ailsntua/Chordonomicon/resolve/f3a8b678bd65639c01caa342921733f1db01be23/chordonomicon_v2.csv", "9d2f4ccdc876a4e816712f128e4772b2af558c2a2923cce5be3a0364fbad9a8d", 264198044}, nil
	case "choco":
		// Zenodo supplies only MD5 on this frozen deposit. It checks transport
		// integrity. Authentication is the platform's HTTPS certificate.
		return release{"https://zenodo.org/records/7706751/files/smashub/choco-v1.0.0.zip?download=1", "c26f23805e0f6beef7a0624df6be1ed0", 467069896}, nil
	}
	return release{}, errors.New("missing dataset checksum")
}

type boundedReader struct {
	ctx context.Context
	r   io.Reader
}

func (r boundedReader) Read(b []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.r.Read(b)
}

func download(ctx context.Context, h *http.Client, r release, path string, t *tracker) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	sum := func() hash.Hash {
		if len(r.digest) == md5.Size*2 {
			return md5.New()
		}
		return sha256.New()
	}
	dig := sum()
	if info, err := f.Stat(); err == nil {
		t.phase("verify", 0, min(info.Size(), r.max+1))
	}
	offset, err := io.Copy(dig, io.LimitReader(counting{boundedReader{ctx, f}, t}, r.max+1))
	if err != nil {
		return err
	}
	if hex.EncodeToString(dig.Sum(nil)) == r.digest {
		return nil
	}
	if offset >= r.max {
		offset = 0
	}
	res, err := fetch(ctx, h, r.raw, offset)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
		if err = f.Truncate(0); err != nil {
			return err
		}
		if _, err = f.Seek(0, 0); err != nil {
			return err
		}
		offset = 0
		dig = sum()
	case http.StatusPartialContent:
		if offset == 0 || !strings.HasPrefix(res.Header.Get("Content-Range"), "bytes "+strconv.FormatInt(offset, 10)+"-") {
			return errors.New("invalid catalogue resume offset")
		}
	case http.StatusRequestedRangeNotSatisfiable:
		_ = f.Truncate(0)
		return errors.New("obsolete partial download")
	default:
		return &netcheck.StatusError{Host: hostOf(res, r.raw), Code: res.StatusCode}
	}
	if res.ContentLength > r.max-offset {
		return formatError("download exceeds size limit")
	}
	total := r.max
	if res.ContentLength > 0 {
		total = offset + res.ContentLength
	}
	t.phase("download", offset, total)
	n, err := io.Copy(countingWriter{io.MultiWriter(f, dig), t}, io.LimitReader(res.Body, r.max-offset+1))
	if err != nil {
		return &netcheck.HostError{Host: hostOf(res, r.raw), Err: err}
	}
	if n+offset > r.max || hex.EncodeToString(dig.Sum(nil)) != r.digest {
		_ = f.Truncate(0)
		return errChecksum
	}
	return f.Sync()
}

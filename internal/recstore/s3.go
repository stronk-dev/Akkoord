package recstore

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

// Only transport interruptions and temporary service responses are safe to
// retry indefinitely. Never include request URLs or provider bodies in errors.
var (
	ErrUnavailable = errors.New("S3 temporarily unavailable")
	ErrAccess      = errors.New("S3 refused access")
	// ErrFull: the bucket has no room (507 Insufficient Storage, as MinIO
	// and other self-hosted stores answer a full disk or quota). Transfers
	// wait and retry like ErrUnavailable; the admins hear of it.
	ErrFull = errors.New("S3 has no room")
)

// Path-style SigV4, one operator-controlled target. No SDK, redirects,
// browser credentials or configuration fetched from the network.
type Config struct{ Endpoint, Bucket, Region, Access, Secret string }
type S3 struct {
	cfg    Config
	client *http.Client
	ID     string // stable across credential rotation, never across different buckets
	// pfx: the key prefix in the bucket ("" for the originals' prefix).
	pfx string
}

var simple = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]*$`)

func NewS3(c Config) (*S3, error) {
	c.Endpoint = strings.TrimRight(c.Endpoint, "/")
	u, err := url.Parse(c.Endpoint)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "" ||
		(u.Scheme != "https" && !(u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback())) ||
		!simple.MatchString(c.Bucket) || !simple.MatchString(c.Region) || !simple.MatchString(c.Access) || c.Secret == "" {
		return nil, errors.New("incomplete or invalid S3 configuration")
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.DisableCompression = true
	tr.ResponseHeaderTimeout = 45 * time.Second
	client := &http.Client{Transport: tr, Timeout: 2 * time.Hour, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return &S3{cfg: c, client: client, ID: hash(c.Endpoint + "/" + c.Bucket + "/" + c.Region)}, nil
}
func hash(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
func mac(key []byte, s string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(s))
	return h.Sum(nil)
}
func sign(r *http.Request, c Config, now time.Time, digest string) {
	stamp := now.UTC().Format("20060102T150405Z")
	day := stamp[:8]
	r.Header.Set("X-Amz-Date", stamp)
	r.Header.Set("X-Amz-Content-Sha256", digest)
	signed := "host;x-amz-content-sha256;x-amz-date"
	headers := "host:" + r.URL.Host + "\nx-amz-content-sha256:" + digest + "\nx-amz-date:" + stamp + "\n"
	canonical := strings.Join([]string{r.Method, r.URL.EscapedPath(), r.URL.RawQuery, headers, signed, digest}, "\n")
	scope := day + "/" + c.Region + "/s3/aws4_request"
	key := mac(mac(mac(mac([]byte("AWS4"+c.Secret), day), c.Region), "s3"), "aws4_request")
	sig := hex.EncodeToString(mac(key, "AWS4-HMAC-SHA256\n"+stamp+"\n"+scope+"\n"+hash(canonical)))
	r.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+c.Access+"/"+scope+", SignedHeaders="+signed+", Signature="+sig)
}

const (
	prefix = "akkoord/originals/"
	// backupsPrefix holds sealed backups (Backups), never listed with the
	// originals and never mixed with them.
	backupsPrefix = "akkoord/backups/"
)

// Backups is the same bucket under a prefix of its own for sealed backups
// (DESIGN §9, One backup scope): the same endpoint and credentials, a
// different ID, so its manifest never mixes with the originals'.
func (s *S3) Backups() *S3 {
	c := *s
	c.pfx = backupsPrefix
	c.ID = hash(s.ID + "/" + backupsPrefix)
	return &c
}

// Where names the bucket and the prefix for Beheer: never the endpoint's
// credentials.
func (s *S3) Where() string { return s.cfg.Bucket + "/" + s.prefix() }

func (s *S3) prefix() string {
	if s.pfx != "" {
		return s.pfx
	}
	return prefix
}

func (s *S3) request(ctx context.Context, method, key string, q url.Values, r io.Reader, n int64, digest, span string) (*http.Response, error) {
	target := s.cfg.Endpoint + "/" + s.cfg.Bucket
	if key != "" {
		if !simple.MatchString(key) {
			return nil, os.ErrInvalid
		}
		target += "/" + s.prefix() + key
	} else if q == nil {
		return nil, os.ErrInvalid
	}
	req, err := http.NewRequestWithContext(ctx, method, target, r)
	if err != nil {
		return nil, err
	}
	req.URL.RawQuery = strings.ReplaceAll(q.Encode(), "+", "%20")
	req.ContentLength = n
	if span != "" {
		req.Header.Set("Range", span)
	}
	if digest == "" {
		digest = hash("")
	}
	sign(req, s.cfg, time.Now(), digest)
	resp, err := s.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, ErrUnavailable
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || span != "" && resp.StatusCode != 206 {
		resp.Body.Close()
		switch resp.StatusCode {
		case 404:
			return nil, os.ErrNotExist
		case 401, 403:
			return nil, ErrAccess
		case 408, 429, 500, 502, 503, 504:
			return nil, ErrUnavailable
		case 507:
			return nil, ErrFull
		}
		return nil, fmt.Errorf("S3 %s failed (%d)", method, resp.StatusCode)
	}
	return resp, nil
}
func (s *S3) Put(ctx context.Context, k string, r io.Reader, n int64, digest string) error {
	if n <= 0 || n > 5<<30 || len(digest) != 64 {
		return os.ErrInvalid
	}
	resp, err := s.request(ctx, http.MethodPut, k, nil, io.LimitReader(r, n), n, digest, "")
	if err != nil {
		return err
	}
	return resp.Body.Close()
}
func (s *S3) Stat(ctx context.Context, k string) (int64, error) {
	resp, err := s.request(ctx, http.MethodHead, k, nil, nil, 0, "", "")
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.ContentLength < 0 {
		return 0, io.ErrUnexpectedEOF
	}
	return resp.ContentLength, nil
}
func (s *S3) Delete(ctx context.Context, k string) error {
	resp, err := s.request(ctx, http.MethodDelete, k, nil, nil, 0, "", "")
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return resp.Body.Close()
}
func (s *S3) List(ctx context.Context) ([]string, error) {
	var out []string
	q := url.Values{"list-type": {"2"}, "prefix": {s.prefix()}}
	for {
		resp, err := s.request(ctx, http.MethodGet, "", q, nil, 0, "", "")
		if err != nil {
			return nil, err
		}
		var page struct {
			Keys                  []string `xml:"Contents>Key"`
			IsTruncated           bool
			NextContinuationToken string
		}
		err = xml.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&page)
		resp.Body.Close()
		if err != nil {
			return nil, err
		}
		for _, k := range page.Keys {
			if name, ok := strings.CutPrefix(k, s.prefix()); ok && simple.MatchString(name) {
				out = append(out, name)
			}
		}
		if !page.IsTruncated {
			return out, nil
		}
		if page.NextContinuationToken == "" || q.Get("continuation-token") == page.NextContinuationToken {
			return nil, io.ErrUnexpectedEOF
		}
		q.Set("continuation-token", page.NextContinuationToken)
	}
}

type object struct {
	s         *S3
	ctx       context.Context
	key       string
	pos, size int64
	body      io.ReadCloser
}

func (s *S3) Get(ctx context.Context, k string) (io.ReadSeekCloser, error) {
	size, err := s.Stat(ctx, k)
	if err != nil {
		return nil, err
	}
	return &object{s: s, ctx: ctx, key: k, size: size}, nil
}
func (o *object) Close() error {
	if o.body == nil {
		return nil
	}
	err := o.body.Close()
	o.body = nil
	return err
}
func (o *object) Seek(n int64, whence int) (int64, error) {
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		n += o.pos
	case io.SeekEnd:
		n += o.size
	default:
		return 0, os.ErrInvalid
	}
	if n < 0 {
		return 0, os.ErrInvalid
	}
	if n != o.pos {
		o.Close()
		o.pos = n
	}
	return n, nil
}
func (o *object) Read(p []byte) (int, error) {
	if o.pos >= o.size {
		return 0, io.EOF
	}
	if o.body == nil {
		span := ""
		if o.pos > 0 {
			span = fmt.Sprintf("bytes=%d-", o.pos)
		}
		resp, err := o.s.request(o.ctx, http.MethodGet, o.key, nil, nil, 0, "", span)
		if err != nil {
			return 0, err
		}
		if resp.ContentLength != o.size-o.pos || span != "" && resp.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", o.pos, o.size-1, o.size) {
			resp.Body.Close()
			return 0, io.ErrUnexpectedEOF
		}
		o.body = resp.Body
	}
	n, err := o.body.Read(p)
	o.pos += int64(n)
	if err != nil && (err != io.EOF || o.pos < o.size) && o.ctx.Err() == nil {
		err = ErrUnavailable
	}
	return n, err
}

//go:build linux || darwin

package procworker

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/version"
)

type client struct {
	http      *http.Client
	base      string
	workspace *int64 // nil: no pin (the app scopes Partijen itself)
}

type claim struct {
	video      *videoSlot // machine-local reservation, never supplied over the link
	Lease, Key string
	Size       int64
	Duration   float64
	// Kind is empty from an app that predates derivation jobs: Partijen.
	Kind      string
	Recipe    recipe
	DeadlineS int `json:"deadline_s"`
}

// recipe carries numbers only, never names or titles. Chapter ids are
// opaque timeline ids.
type recipe struct {
	Channels int
	Render   *mediaproc.RenderRecipe // short, chapter
	Takes    []struct {              // publish
		Chapter string
		Render  mediaproc.RenderRecipe
	}
	Step    float64 // align, align-vocal: the envelope's step in seconds
	Low     bool    // mstream: include a progressive 480p MP4
	LowOnly bool    // mstream: the regular stream is already present
	Photo   bool    // mprep: a HEIC to convert to JPEG
	Poster  bool    // mprep of a video: also grab a poster frame
	At      float64 // mprep: the poster frame's time
}

func (j claim) parts() bool { return j.Kind == "" || j.Kind == "parts" }

var errLost = errors.New("lease expired")

// newClient talks to the jobs lane at base with hc (the machine's mutual-TLS
// client; tests pass a plain one).
func newClient(base string, hc *http.Client) *client {
	if hc == nil {
		hc = &http.Client{Transport: &http.Transport{ResponseHeaderTimeout: 30 * time.Minute, IdleConnTimeout: time.Minute}}
	}
	hc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &client{base: strings.TrimSuffix(base, "/"), http: hc}
}

func (c *client) send(req *http.Request, lease string) (*http.Response, error) {
	if c.workspace != nil && req.URL.Path != "/ready" {
		req.Header.Set("X-Workspace", strconv.FormatInt(*c.workspace, 10))
	}
	if lease != "" {
		req.Header.Set("X-Lease", lease)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	switch resp.StatusCode {
	case 200, 204, 206:
		return resp, nil
	case 507:
		resp.Body.Close()
		return nil, errYield
	case 409, 410:
		// 410: the subject was deleted or replaced. Stop and wipe scratch.
		resp.Body.Close()
		return nil, errLost
	default:
		resp.Body.Close()
		return nil, fmt.Errorf("unexpected HTTP status %d", resp.StatusCode)
	}
}

// Confirm scope before each claim, including after an app restart. Missing
// workspace is never interpreted as an explicit all-band confirmation.
func (c *client) checkScope(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, "GET", c.base+"/ready", nil)
	if err != nil {
		return err
	}
	resp, err := c.send(req, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var ready struct {
		Workspace *int64 `json:"workspace"`
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	if err != nil || len(data) > 4096 || json.Unmarshal(data, &ready) != nil || ready.Workspace == nil || *ready.Workspace != *c.workspace {
		return errors.New("Partijen workspace mismatch")
	}
	return nil
}

// Control requests have short deadlines independent of audio transfers.
// Nothing received from the server is copied to logs or subprocess arguments.
func (c *client) post(ctx context.Context, path, lease string, data any, out *claim) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var b bytes.Buffer
	if data != nil {
		if err := json.NewEncoder(&b).Encode(data); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, "POST", c.base+path, &b)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if path == "/claim" {
		if c.workspace != nil {
			if err := c.checkScope(ctx); err != nil {
				return err
			}
		}
		if m, ok := data.(map[string]any); ok && m["kinds"] != nil {
			req.Header.Set("X-Jobs", version.JobsProtocol)
		} else {
			req.Header.Set("X-Model", version.ComputeProtocol)
		}
	}
	resp, err := c.send(req, lease)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if path == "/claim" && c.workspace != nil && resp.Header.Get("X-Workspace") != strconv.FormatInt(*c.workspace, 10) {
		return errors.New("unconfirmed Partijen workspace")
	}
	if resp.StatusCode == 204 {
		return nil
	}
	if out == nil {
		return errors.New("unexpected body")
	}
	// A publish recipe lists every take's spans; still far below this.
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out); err != nil {
		return err
	}
	key, err := hex.DecodeString(out.Key)
	if err != nil || len(key) != sha256.Size || out.Lease == "" || out.Size <= 0 || out.Duration < 0 {
		return errors.New("invalid claim")
	}
	return nil
}

// source downloads the original. A derivation's transfer that breaks off
// resumes with a Range request from the bytes already written, a few
// times; the Partijen lane keeps the plain single request.
func (c *client) source(ctx context.Context, j claim, path string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Hour)
	defer cancel()
	f, err := os.OpenFile(path, os.O_EXCL|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	io.WriteString(h, j.Key)
	var n int64
	tries := 1
	if !j.parts() {
		tries = 4
	}
	for try := 0; ; try++ {
		var got int64
		got, err = c.sourceFrom(ctx, j, n, io.MultiWriter(f, h))
		n += got
		if err == nil || errors.Is(err, errLost) || errors.Is(err, errYield) || ctx.Err() != nil || try+1 >= tries || n >= j.Size {
			break
		}
		select {
		case <-ctx.Done():
		case <-time.After(time.Duration(try+1) * time.Second):
		}
	}
	closeErr := f.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	if n != j.Size {
		return "", errors.New("incomplete source")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// sourceFrom writes the original from byte from on into w.
func (c *client) sourceFrom(ctx context.Context, j claim, from int64, w io.Writer) (int64, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", c.base+"/source", nil)
	if err != nil {
		return 0, err
	}
	if from > 0 {
		req.Header.Set("Range", "bytes="+strconv.FormatInt(from, 10)+"-")
	}
	resp, err := c.send(req, j.Lease)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	want := j.Size - from
	switch {
	case from == 0 && resp.StatusCode != 200,
		from > 0 && (resp.StatusCode != 206 || resp.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", from, j.Size-1, j.Size)),
		resp.ContentLength >= 0 && resp.ContentLength != want:
		return 0, errors.New("source size mismatch")
	}
	n, err := io.Copy(w, io.LimitReader(resp.Body, want+1))
	if err == nil && n > want {
		err = errors.New("source too long")
	}
	if err == nil && n < want {
		err = io.ErrUnexpectedEOF
	}
	return n, err
}

var parts = []string{"vocals", "drums", "bass", "rest", "no-vocals", "no-drums", "no-bass", "no-rest"}

func (c *client) complete(ctx context.Context, lease, dir string) error {
	ctx, cancel := context.WithTimeout(ctx, time.Hour)
	defer cancel()
	var sizes []string
	var readers []io.Reader
	var size int64
	h := sha256.New()
	for _, name := range parts {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		path := filepath.Join(dir, name+".m4a")
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 2<<30 {
			return errors.New("invalid part")
		}
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		n, err := io.Copy(h, f)
		if err != nil || n != info.Size() {
			return errors.New("incomplete part")
		}
		readers = append(readers, io.NewSectionReader(f, 0, n))
		sizes = append(sizes, strconv.FormatInt(n, 10))
		size += n
	}
	req, err := http.NewRequestWithContext(ctx, "POST", c.base+"/complete", io.MultiReader(readers...))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-Sizes", strings.Join(sizes, ","))
	req.Header.Set("X-SHA256", hex.EncodeToString(h.Sum(nil)))
	req.ContentLength = size
	resp, err := c.send(req, lease)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 204 {
		return errors.New("unexpected completion status")
	}
	return nil
}

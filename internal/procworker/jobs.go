//go:build linux || darwin

package procworker

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Derivation jobs (peaks, proxy, rlow, short, chapter, publish, the alignment
// envelope, and a clean photo or video's preparation and playback copy)
// next to Partijen. The operator lists the
// kinds with -kinds; a kind is advertised only after the ffmpeg self-check
// and claimed only from an app that reports the same jobs protocol. The
// recipes are internal/mediaproc, the same package the app runs locally.

// audioKinds are the derivation kinds this worker can run.
var audioKinds = []string{"peaks", "proxy", "rlow", "short", "chapter", "publish", "align", "align-vocal", "mprep", "mstream"}

// maxEnvelope caps the decoded seconds of an alignment source, as the app does.
const maxEnvelope = 12 * 3600

type jobs struct {
	video   *videoPool
	tools   mediaproc.Tools
	kinds   []string // asked for with -kinds, excluding parts
	slots   map[string]int
	mu      sync.Mutex
	checked time.Time
	ok      bool // the self-check passed
}

// parseKinds validates -kinds. parts stays the Partijen lane.
func parseKinds(raw string) (parts bool, audio []string, err error) {
	for _, k := range strings.Split(raw, ",") {
		k = strings.TrimSpace(k)
		switch {
		case k == "":
		case k == "parts":
			parts = true
		case slices.Contains(audioKinds, k):
			if !slices.Contains(audio, k) {
				audio = append(audio, k)
			}
		default:
			return false, nil, fmt.Errorf("unknown kind %q (parts, %s)", k, strings.Join(audioKinds, ", "))
		}
	}
	if !parts && len(audio) == 0 {
		return false, nil, errors.New("-kinds names nothing to do")
	}
	return parts, audio, nil
}

// parseSlots reads class=n pairs, e.g. audio=1,video=1.
func parseSlots(raw string) (map[string]int, error) {
	out := map[string]int{"audio": 1, "video": 1, "parts": 1}
	for _, p := range strings.Split(raw, ",") {
		if strings.TrimSpace(p) == "" {
			continue
		}
		k, v, ok := strings.Cut(strings.TrimSpace(p), "=")
		n, err := strconv.Atoi(v)
		if !ok || err != nil || n < 0 || n > 8 || k != "audio" && k != "video" && k != "parts" {
			return nil, fmt.Errorf("bad slot %q, want audio=1,video=1", p)
		}
		out[k] = n
	}
	return out, nil
}

// advertised runs the self-check at most every 10 minutes.
func (j *jobs) advertised(ctx context.Context) []string {
	if j == nil || len(j.kinds) == 0 {
		return nil
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	if time.Since(j.checked) > 10*time.Minute {
		first := j.checked.IsZero()
		j.checked = time.Now()
		err := errors.New("no ffmpeg")
		if j.tools.FFmpeg != "" {
			err = j.tools.SelfCheck(ctx)
		}
		if err != nil && (j.ok || first) {
			log.Print("ffmpeg self-check failed: audio kinds are not offered")
		}
		j.ok = err == nil
	}
	if !j.ok {
		return nil
	}
	return j.kinds
}

func (r *runner) caps(ctx context.Context) *stemload.Caps {
	c := &stemload.Caps{Jobs: version.JobsProtocol, Kinds: []string{}, Slots: map[string]int{}}
	if r.partsLane {
		c.Kinds = append(c.Kinds, "parts")
		c.Slots["parts"] = 1
	}
	if r.jobs != nil && r.jobs.video != nil {
		c.Kinds = append(c.Kinds, "mstream")
		c.Slots["video"] = r.jobs.slots["video"]
	}
	if k := r.jobs.advertised(ctx); len(k) > 0 {
		c.Kinds = append(c.Kinds, k...)
		c.Slots["audio"] = r.jobs.slots["audio"]
	}
	return c
}

// appJobs asks the app whether it speaks the jobs protocol. An older app
// never gets a claim naming kinds.
func (c *client) appJobs(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", c.base+"/ready", nil)
	if err != nil {
		return false
	}
	resp, err := c.send(req, "")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var ready struct {
		Jobs   string `json:"jobs"`
		Ranges bool   `json:"ranges"`
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	return err == nil && len(data) <= 4096 && json.Unmarshal(data, &ready) == nil && ready.Jobs == version.JobsProtocol
}

// cpuFree: CPU derivations wait while the box is busy, as Partijen do.
// The monitor's memory veto (8 GiB free for a separation model) does not
// apply: ffmpeg needs a fraction of that.
// Every veto counts: a busy CPU waits also when the monitor names low memory
// first, or when the CPU is no Partijen device (disabled).
func cpuFree(s stemload.Status) bool {
	for _, d := range s.Devices {
		if d.ID == "cpu" && (d.Reason == "busy" || slices.Contains(d.Vetoes, "busy")) {
			return false
		}
	}
	return true
}

// runJobs is one derivation slot.
func (r *runner) runJobs(ctx context.Context, video bool) {
	for ctx.Err() == nil {
		var slot *videoSlot
		var kinds []string
		if video {
			if slot = r.jobs.video.acquire(ctx); slot != nil {
				kinds = []string{"mstream"}
			}
		} else if cpuFree(r.monitor.Status()) {
			kinds = r.jobs.advertised(ctx)
		}
		if len(kinds) > 0 && r.appJobs(ctx) {
			var j claim
			err := r.post(ctx, "/claim", "", map[string]any{"kinds": kinds}, &j)
			if err != nil && ctx.Err() == nil {
				log.Print("cannot claim a derivation")
			}
			if err == nil && j.Lease != "" {
				if slices.Contains(kinds, j.Kind) {
					j.video = slot
					r.derive(ctx, j)
					if slot != nil {
						slot.release()
					}
					continue // look for more at once
				}
				r.post(context.Background(), "/yield", j.Lease, nil, nil)
			}
		}
		if slot != nil {
			slot.release()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(r.jobsPoll):
		}
	}
}

// failReason maps a local error to the app's fixed reason codes.
func failReason(kind string, err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, errYield):
		return ""
	case errors.Is(err, errSource):
		return "other"
	case errors.Is(err, errInput):
		return "input"
	case kind != "peaks" && kind != "align" && kind != "align-vocal":
		return "encode"
	}
	return "decode"
}

var errSource = errors.New("source transfer failed")

// derive runs one claimed derivation in a private scratch directory that
// is always removed afterwards.
func (r *runner) derive(parent context.Context, j claim) {
	deadline := time.Duration(max(j.DeadlineS, 60)) * time.Second
	ctx, stop := context.WithTimeout(parent, deadline)
	defer stop()
	ctx, cancel := context.WithCancelCause(ctx)
	var progress sync.Map
	progress.Store("p", 0.0)
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(r.beat)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				p, _ := progress.Load("p")
				if err := r.post(ctx, "/heartbeat", j.Lease, map[string]float64{"progress": p.(float64)}, nil); err != nil {
					cancel(err) // 409/410 kill the ffmpeg process group
					return
				}
			}
		}
	}()
	key, _ := hex.DecodeString(j.Key)
	dir := filepath.Join(r.state, "work-"+hex.EncodeToString(key[:8]))
	defer os.RemoveAll(dir)
	err := os.MkdirAll(dir, 0700)
	if err == nil {
		err = r.deriveIn(ctx, j, dir, func(f float64) { progress.Store("p", min(max(f, 0), 1)) })
	}
	cancel(nil)
	<-done
	if err == nil {
		return
	}
	if errors.Is(err, errLost) || errors.Is(context.Cause(ctx), errLost) {
		log.Print("derivation lease revoked")
		return
	}
	if parent.Err() != nil || errors.Is(err, errYield) {
		r.post(context.Background(), "/yield", j.Lease, nil, nil)
		return
	}
	log.Print("derivation failed")
	if r.post(context.Background(), "/fail", j.Lease, map[string]string{"reason": failReason(j.Kind, err)}, nil) != nil {
		log.Print("unable to release lease")
	}
}

func (r *runner) deriveIn(ctx context.Context, j claim, dir string, progress func(float64)) error {
	input := filepath.Join(dir, "source")
	if _, err := r.source(ctx, j, input); err != nil {
		if errors.Is(err, errLost) || errors.Is(err, errYield) {
			return err
		}
		return fmt.Errorf("%w: %v", errSource, err)
	}
	out := map[string]string{}
	meta := map[string]any{}
	switch j.Kind {
	case "peaks":
		est := float64(max(j.Duration, 1) * mediaproc.PeakRate)
		n, err := r.jobs.tools.Peaks(ctx, input, func(spp int) string { return filepath.Join(dir, "peaks."+strconv.Itoa(spp)) },
			func(samples int64) { progress(float64(samples) / est) })
		if err != nil {
			return err
		}
		if n == 0 {
			return errors.New("no audio decoded")
		}
		for _, spp := range mediaproc.PeakLevels {
			name := "peaks." + strconv.Itoa(spp)
			out[name] = filepath.Join(dir, name)
		}
		meta["samples"] = n
	case "proxy", "rlow":
		path := filepath.Join(dir, j.Kind+".webm")
		if err := r.jobs.tools.ListeningCopy(ctx, input, path, j.Recipe.Channels, j.Kind == "rlow", func(sec float64) { progress(sec / max(j.Duration, 1)) }); err != nil {
			return err
		}
		out[j.Kind+".webm"] = path
		if r.jobs.tools.FFprobe != "" {
			if d, _, err := r.jobs.tools.Probe(ctx, path, 1e9); err == nil {
				meta["duration"] = d
			}
		}
	case "short", "chapter":
		if j.Recipe.Render == nil || j.Recipe.Render.Valid(j.Duration) != nil {
			return errInput
		}
		path := filepath.Join(dir, "render.webm")
		if err := r.jobs.tools.RenderRecipe(ctx, input, path, *j.Recipe.Render, progress); err != nil {
			return err
		}
		out["render.webm"] = path
	case "publish":
		return r.publish(ctx, j, input, dir, progress)
	case "align", "align-vocal":
		// Audio in, numbers out: one amplitude per 50 ms.
		if j.Recipe.Step != mediaproc.EnvelopeStep {
			return errInput
		}
		f, err := os.Open(input)
		if err != nil {
			return err
		}
		amps, err := r.jobs.tools.Envelope(ctx, f, maxEnvelope)
		f.Close()
		if err != nil {
			return err
		}
		path := filepath.Join(dir, "envelope.f32")
		if err := os.WriteFile(path, mediaproc.EnvelopeBytes(amps), 0o600); err != nil {
			return err
		}
		out["envelope.f32"] = path
	case "mstream":
		vm, err := r.jobs.tools.ProbeVideo(ctx, input)
		if err != nil {
			return errInput
		}
		var normal, small string
		if !j.Recipe.LowOnly {
			normal = filepath.Join(dir, "stream.mp4")
		}
		if j.Recipe.Low {
			small = filepath.Join(dir, "low.mp4")
		}
		if j.video == nil {
			return errYield
		}
		made, err := r.jobs.tools.PlaybackOn(ctx, input, normal, small, vm, func(sec float64) { progress(sec / max(j.Duration, vm.Duration, 1)) }, func(failed bool) (string, error) { return j.video.device(ctx, failed) })
		if err != nil {
			return err
		}
		if normal != "" {
			out["stream.mp4"] = normal
		}
		if made {
			out["low.mp4"] = small
		}
	case "mprep":
		if j.Recipe.Photo {
			path := filepath.Join(dir, "photo.jpg")
			if err := r.jobs.tools.HEICToJPEG(ctx, input, path); err != nil {
				return err
			}
			out["photo.jpg"] = path
			break
		}
		vm, err := r.jobs.tools.ProbeVideo(ctx, input)
		if err != nil {
			return errInput
		}
		meta["duration"], meta["width"], meta["height"] = vm.Duration, vm.Width, vm.Height
		meta["codec"], meta["pix_fmt"], meta["hdr"], meta["audio"] = vm.Codec, vm.PixFmt, vm.HDR, vm.Audio
		if j.Recipe.Poster {
			// A video without a usable frame still gets ready, without poster.
			path := filepath.Join(dir, "poster.jpg")
			if err := r.jobs.tools.Poster(ctx, input, path, min(max(j.Recipe.At, 0), 1), vm.HDR); err == nil {
				out["poster.jpg"] = path
			} else if ctx.Err() != nil {
				return ctx.Err()
			}
		}
	default:
		return errors.New("unsupported kind")
	}
	os.Remove(input)
	type entry struct {
		Name   string `json:"name"`
		Size   int64  `json:"size"`
		SHA256 string `json:"sha256"`
	}
	var manifest []entry
	names := make([]string, 0, len(out))
	for name := range out {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		size, sum, err := r.putOutput(ctx, j.Lease, name, out[name])
		if err != nil {
			return err
		}
		manifest = append(manifest, entry{name, size, sum})
	}
	return r.post(ctx, "/complete", j.Lease, map[string]any{"outputs": manifest, "meta": meta}, nil)
}

// errInput: the recipe is not one this worker will run.
var errInput = errors.New("invalid recipe")

// publish renders every take of the recipe in turn. Each take is uploaded
// and installed on its own (POST /complete?part=<chapter>), so a retry after
// an interruption starts at the first take the app does not have yet.
func (r *runner) publish(ctx context.Context, j claim, input, dir string, progress func(float64)) error {
	takes := j.Recipe.Takes
	if len(takes) == 0 || len(takes) > 1000 {
		return errInput
	}
	for _, t := range takes {
		if !chapterID(t.Chapter) || t.Render.Valid(j.Duration) != nil {
			return errInput
		}
	}
	for k, t := range takes {
		name := "take-" + t.Chapter + ".webm"
		path := filepath.Join(dir, name)
		f := func(p float64) { progress((float64(k) + p*0.99) / float64(len(takes))) }
		if err := r.jobs.tools.RenderRecipe(ctx, input, path, t.Render, f); err != nil {
			return err
		}
		size, sum, err := r.putOutput(ctx, j.Lease, name, path)
		if err != nil {
			return err
		}
		entry := map[string]any{"name": name, "size": size, "sha256": sum}
		if err := r.post(ctx, "/complete?part="+t.Chapter, j.Lease, map[string]any{"outputs": []any{entry}}, nil); err != nil {
			return err
		}
		os.Remove(path)
	}
	return r.post(ctx, "/complete", j.Lease, map[string]any{"outputs": []any{}}, nil)
}

// chapterID: an opaque timeline id, safe in a file name and a query.
func chapterID(id string) bool {
	if id == "" || len(id) > 16 {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}

// putOutput uploads one file and returns its size and SHA-256.
func (c *client) putOutput(ctx context.Context, lease, name, path string) (int64, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, "", err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return 0, "", err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, "", err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Hour)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "PUT", c.base+"/output/"+name, io.NopCloser(io.LimitReader(f, n)))
	if err != nil {
		return 0, "", err
	}
	req.ContentLength = n
	req.Header.Set("Content-Type", "application/octet-stream")
	resp, err := c.send(req, lease)
	if err != nil {
		return 0, "", err
	}
	resp.Body.Close()
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

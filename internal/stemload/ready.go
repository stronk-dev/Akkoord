package stemload

import (
	"context"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// GPUReady is one NVIDIA card as the readiness report shows it: its index
// and model name (never the UUID), the live load, the NVENC sessions in use
// and why video or Partijen would wait on it now. Sessions -1: the driver
// does not count them.
type GPUReady struct {
	Index    int
	Name     string
	Busy     int
	Encode   int
	Decode   int
	Free     int // MiB
	Sessions int
	Video    string // "" can start; sessions, video, memory, unknown
	Parts    string // "" can start; video, memory, busy, unknown
}

// Ready is what the GPU host can report about its NVIDIA side: NVIDIA is
// "ok", "missing" (no nvidia-smi on PATH), "failed" (it did not answer) or
// "off" (-devices cpu).
type Ready struct {
	NVIDIA string
	Driver string
	CUDA   string
	GPUs   []GPUReady
}

// Readiness asks nvidia-smi once, bounded, for the selected cards. limit is
// the NVENC session limit per card (-nvenc-sessions).
func Readiness(ctx context.Context, devices string, limit int) Ready {
	if devices == "cpu" {
		return Ready{NVIDIA: "off"}
	}
	var indices []string
	if devices != "" && devices != "auto" && devices != "cuda" {
		indices = strings.Split(devices, ",")
	}
	if _, err := exec.LookPath("nvidia-smi"); err != nil {
		return Ready{NVIDIA: "missing"}
	}
	q, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	load, err := exec.CommandContext(q, "nvidia-smi", "--query-gpu="+readyFields, "--format=csv,noheader,nounits").Output()
	if err != nil {
		return Ready{NVIDIA: "failed"}
	}
	head, _ := exec.CommandContext(q, "nvidia-smi", "-q", "-d", "COMPUTE").Output()
	r := Ready{NVIDIA: "ok", GPUs: readyGPUs(string(load), indices, limit)}
	r.Driver, r.CUDA = driverVersions(string(head))
	return r
}

const readyFields = "index,uuid,name,utilization.gpu,utilization.encoder,utilization.decoder,memory.free,encoder.stats.sessionCount"

var (
	driverRe = regexp.MustCompile(`(?m)^\s*Driver Version\s*:\s*([0-9][0-9.]{0,23})\s*$`)
	cudaRe   = regexp.MustCompile(`(?m)^\s*CUDA Version\s*:\s*([0-9][0-9.]{0,11})\s*$`)
)

// driverVersions reads the header of `nvidia-smi -q`: the driver and the
// highest CUDA version it supports.
func driverVersions(out string) (driver, cuda string) {
	if m := driverRe.FindStringSubmatch(out); m != nil {
		driver = m[1]
	}
	if m := cudaRe.FindStringSubmatch(out); m != nil {
		cuda = m[1]
	}
	return
}

// readyGPUs parses the readiness query. A name may hold commas, so the
// numbers are read from the end. Selected indices that did not answer are
// listed as unknown; at most 32 cards.
func readyGPUs(csv string, indices []string, limit int) []GPUReady {
	found := map[int]GPUReady{}
	var order []int
	for line := range strings.SplitSeq(csv, "\n") {
		f := strings.Split(line, ",")
		if len(f) < 8 {
			continue
		}
		for i := range f {
			f[i] = strings.TrimSpace(f[i])
		}
		n := len(f)
		if !validIndex(f[0]) {
			continue
		}
		idx, _ := strconv.Atoi(f[0])
		if _, dup := found[idx]; dup {
			return nil
		}
		g := GPUReady{Index: idx, Name: gpuName(strings.Join(f[2:n-5], ", "))}
		r := reading{ID: "cuda:" + f[0], known: true}
		for i, dst := range []*int{&r.busy, &r.encode, &r.decode, &r.free} {
			v, err := strconv.Atoi(f[n-5+i])
			if err != nil || v < 0 || v > 1<<20 || i < 3 && v > 100 {
				r.known = false
				continue
			}
			*dst = v
		}
		g.Sessions = -1
		if v, err := strconv.Atoi(f[n-1]); err == nil && v >= 0 && v < 1<<16 {
			g.Sessions, r.sessions = v, v
		}
		g.Busy, g.Encode, g.Decode, g.Free = r.busy, r.encode, r.decode, r.free
		g.Video, g.Parts = videoWait(r, g.Sessions, limit), r.veto()
		found[idx] = g
		order = append(order, idx)
	}
	if len(indices) == 0 {
		for _, i := range order {
			indices = append(indices, strconv.Itoa(i))
		}
	}
	var out []GPUReady
	for _, id := range indices[:min(32, len(indices))] {
		if !validIndex(id) {
			continue
		}
		i, _ := strconv.Atoi(id)
		g, ok := found[i]
		if !ok {
			g = GPUReady{Index: i, Sessions: -1, Video: "unknown", Parts: "unknown"}
		}
		out = append(out, g)
	}
	return out
}

// videoWait is the NVENC side of videoCapacity, as a reason.
func videoWait(r reading, sessions, limit int) string {
	switch {
	case !r.known || sessions < 0:
		return "unknown"
	case sessions >= max(1, limit):
		return "sessions"
	case r.encode >= 60 || r.decode >= 60:
		return "video"
	case r.free < 512:
		return "memory"
	}
	return ""
}

// gpuName keeps a card's model name printable and short.
func gpuName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return -1
	}, strings.TrimSpace(s))
	if r := []rune(s); len(r) > 64 {
		s = string(r[:64])
	}
	return s
}

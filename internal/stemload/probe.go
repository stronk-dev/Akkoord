package stemload

import (
	"context"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// /proc/stat's guest columns are already included in user and nice.
func cpuCounters() (busy, total uint64) {
	data, err := os.ReadFile("/proc/stat")
	if err != nil {
		return
	}
	line, _, _ := strings.Cut(string(data), "\n")
	fields := strings.Fields(line)
	if len(fields) < 9 || fields[0] != "cpu" {
		return
	}
	for i, s := range fields[1:9] {
		n, err := strconv.ParseUint(s, 10, 64)
		if err != nil {
			return 0, 0
		}
		total += n
		if i != 3 && i != 4 {
			busy += n
		}
	}
	return
}

func availableRAM() int {
	data, err := os.ReadFile("/proc/meminfo")
	if err == nil {
		for line := range strings.SplitSeq(string(data), "\n") {
			if rest, ok := strings.CutPrefix(line, "MemAvailable:"); ok {
				f := strings.Fields(rest)
				if len(f) == 2 && f[1] == "kB" {
					n, err := strconv.ParseUint(f[0], 10, 64)
					if err == nil {
						return int(min(n/1024, 1<<20))
					}
				}
			}
		}
	}
	return 0
}

func (m *Monitor) probe(ctx context.Context) []reading {
	a, start := cpuCounters()
	var gpu []reading
	if m.mode != "cpu" {
		query, cancel := context.WithTimeout(ctx, 4*time.Second)
		defer cancel()
		cmd := exec.CommandContext(query, "nvidia-smi", "--query-gpu=index,uuid,utilization.gpu,utilization.encoder,utilization.decoder,memory.free", "--format=csv,noheader,nounits")
		data, err := cmd.Output()
		if err != nil {
			data = nil
		}
		gpu = gpuReadings(string(data), m.indices)
	}
	select {
	case <-ctx.Done():
		return nil
	case <-time.After(300 * time.Millisecond):
	}
	b, end := cpuCounters()
	cpu := reading{ID: "cpu", uuid: "cpu", free: availableRAM()}
	if end > start && start > 0 && b >= a && b-a <= end-start && cpu.free > 0 {
		cpu.busy = int(100 * (b - a) / (end - start))
		cpu.known = true
	}
	return append(gpu, cpu)
}

// nvidia-smi's numeric index can change at reboot. Select by index but map
// the chosen card to CUDA_VISIBLE_DEVICES by validated UUID. Never train a
// profile or start work on unsupported or partial telemetry.
func gpuReadings(csv string, indices []string) []reading {
	var order []string
	found := map[string]reading{}
	for line := range strings.SplitSeq(csv, "\n") {
		f := strings.Split(line, ",")
		if len(f) != 6 {
			continue
		}
		for i := range f {
			f[i] = strings.TrimSpace(f[i])
		}
		if !validIndex(f[0]) || !strings.HasPrefix(f[1], "GPU-") || len(f[1]) != 40 || strings.Trim(f[1][4:], "0123456789abcdefABCDEF-") != "" {
			continue
		}
		r := reading{ID: "cuda:" + f[0], uuid: f[1], known: true}
		for i, dst := range []*int{&r.busy, &r.encode, &r.decode, &r.free} {
			v, err := strconv.Atoi(f[i+2])
			if err != nil || v < 0 || v > 1<<20 || i < 3 && v > 100 {
				r.known = false
				continue
			}
			*dst = v
		}
		if _, ok := found[f[0]]; ok {
			return nil
		}
		found[f[0]] = r
		order = append(order, f[0])
	}
	if len(indices) == 0 {
		indices = order
	}
	var out []reading
	for _, id := range indices[:min(32, len(indices))] {
		r, ok := found[id]
		if !ok {
			r = reading{ID: "cuda:" + id, uuid: "missing:" + id}
		}
		out = append(out, r)
	}
	return out
}

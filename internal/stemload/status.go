// Package stemload chooses a local separation device without competing with
// live media jobs. Only bounded operational data crosses the worker boundary.
package stemload

import (
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/version"
)

// Status is a snapshot for the loopback runner and server administrators.
// Device is empty when nothing can start, and identifies the actual device
// throughout a lease, even if a different device has since become quieter.
type Status struct {
	Version        string   `json:"version,omitempty"`
	Model          string   `json:"model,omitempty"`
	ScratchBlocked bool     `json:"scratch_blocked,omitempty"`
	Device         string   `json:"device"`
	Short          bool     `json:"short"`
	Active         bool     `json:"active"`
	Progress       float64  `json:"progress"`
	Slot           int      `json:"slot"` // 0 is Monday 00:00 in the worker's local time zone.
	Devices        []Device `json:"devices"`
	// Caps is what the worker can do. An older worker sends none and is
	// offered Partijen only.
	Caps *Caps `json:"caps,omitempty"`
}

// JobKinds are the derivation kinds a worker may advertise.
var JobKinds = []string{"parts", "peaks", "proxy", "rlow", "short", "chapter", "publish", "mstream", "mprep", "align", "align-vocal"}

// Caps are advertised only after a real check on the worker: the Partijen
// model preflight, or an ffmpeg self-check for the derivation kinds.
type Caps struct {
	Jobs  string         `json:"jobs"`
	Kinds []string       `json:"kinds"`
	Slots map[string]int `json:"slots,omitempty"` // per resource class: audio, video, parts
}

func (c *Caps) valid() bool {
	if c == nil {
		return true
	}
	if len(c.Jobs) > 40 || len(c.Kinds) > len(JobKinds) || len(c.Slots) > 3 {
		return false
	}
	seen := map[string]bool{}
	for _, k := range c.Kinds {
		if seen[k] || !slices.Contains(JobKinds, k) {
			return false
		}
		seen[k] = true
	}
	for class, n := range c.Slots {
		if class != "audio" && class != "video" && class != "parts" || n < 0 || n > 8 {
			return false
		}
	}
	return true
}

// Has reports whether the worker advertises kind. Without caps only parts.
func (s *Status) Has(kind string) bool {
	if s.Caps == nil {
		return kind == "parts"
	}
	return slices.Contains(s.Caps.Kinds, kind)
}

type Device struct {
	ID     string `json:"id"`
	Busy   int    `json:"busy"` // Live utilisation, percent.
	Encode int    `json:"encode"`
	Decode int    `json:"decode"`
	Free   int    `json:"free"` // Free GPU memory, MiB.
	Reason string `json:"reason"`
	// Every veto that applies (unknown, video, memory, busy); Reason names
	// the first, or a softer state. Older machines send none.
	Vetoes []string  `json:"vetoes,omitempty"`
	Week   [168]int8 `json:"week"` // Percent of observations blocked. -1 = unknown.
}

func validIndex(s string) bool {
	i, err := strconv.Atoi(s)
	return err == nil && i >= 0 && i < 256 && strconv.Itoa(i) == s
}

func (s Status) Valid() bool {
	switch s.Model {
	case "", "checking", "ready", "missing", "failed", "pending":
	default:
		return false
	}
	if version.Reported(s.Version) != s.Version {
		return false
	}
	if !s.Caps.valid() {
		return false
	}
	if s.Slot < 0 || s.Slot >= 168 || len(s.Devices) > 33 || math.IsNaN(s.Progress) || s.Progress < 0 || s.Progress > 1 || s.Active && s.Device == "" {
		return false
	}
	seen := map[string]bool{}
	for _, d := range s.Devices {
		if d.ID != "cpu" && (!strings.HasPrefix(d.ID, "cuda:") || !validIndex(strings.TrimPrefix(d.ID, "cuda:"))) || seen[d.ID] {
			return false
		}
		seen[d.ID] = true
		switch d.Reason {
		case "", "measuring", "unknown", "video", "memory", "busy", "rising", "short", "disabled":
		default:
			return false
		}
		if len(d.Vetoes) > 4 {
			return false
		}
		for _, v := range d.Vetoes {
			switch v {
			case "unknown", "video", "memory", "busy":
			default:
				return false
			}
		}
		if d.Busy < 0 || d.Busy > 100 || d.Encode < 0 || d.Encode > 100 || d.Decode < 0 || d.Decode > 100 || d.Free < 0 || d.Free > 1<<20 {
			return false
		}
		for _, n := range d.Week {
			if n < -1 || n > 100 {
				return false
			}
		}
	}
	return s.Device == "" || seen[s.Device]
}

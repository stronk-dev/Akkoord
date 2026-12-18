// Package stemload chooses a local separation device without competing with
// live media jobs. Only bounded operational data crosses the worker boundary.
package stemload

import (
	"errors"
	"math"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/version"
)

// WorkspaceID parses a positive decimal SQLite ID. A malformed setting
// must never silently select the zero value (all workspaces).
func WorkspaceID(raw string) (int64, error) {
	n, err := strconv.ParseUint(raw, 10, 63)
	if err != nil || n == 0 {
		return 0, errors.New("expected a positive decimal workspace ID")
	}
	return int64(n), nil
}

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
}

type Device struct {
	ID     string    `json:"id"`
	Busy   int       `json:"busy"` // Live utilisation, percent.
	Encode int       `json:"encode"`
	Decode int       `json:"decode"`
	Free   int       `json:"free"` // Free GPU memory, MiB.
	Reason string    `json:"reason"`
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

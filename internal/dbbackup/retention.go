package dbbackup

import (
	"slices"
	"time"
)

// Snap is one stored backup.
type Snap struct {
	Key   string `json:"key"`
	At    int64  `json:"at"`
	Bytes int64  `json:"bytes"`
}

// Policy is when backups are taken and which are kept.
type Policy struct {
	// IntervalMin: a backup at most this many minutes after the last
	// change; this is the data-loss window.
	IntervalMin int `json:"interval_min"`
	// Keep the newest Keep backups, the newest of each of the last Daily
	// days and of each of the last Weekly ISO weeks.
	Keep   int `json:"keep"`
	Daily  int `json:"daily"`
	Weekly int `json:"weekly"`
	// BudgetMiB: the kept backups never take more; the oldest go first,
	// never the newest.
	BudgetMiB int64 `json:"budget_mib"`
}

// DefaultPolicy: every 15 minutes, the last 8, 7 daily, 8 weekly, 20 GiB.
var DefaultPolicy = Policy{IntervalMin: 15, Keep: 8, Daily: 7, Weekly: 8, BudgetMiB: 20 << 10}

// Valid reports whether p is in range.
func (p Policy) Valid() bool {
	return p.IntervalMin >= 5 && p.IntervalMin <= 24*60 && p.Keep >= 1 && p.Keep <= 500 &&
		p.Daily >= 0 && p.Daily <= 400 && p.Weekly >= 0 && p.Weekly <= 260 && p.BudgetMiB >= 64 && p.BudgetMiB <= 1<<30
}

// Prune splits snaps into the ones to keep and the ones to delete under p,
// with days and weeks in loc. The newest backup is always kept.
func Prune(snaps []Snap, p Policy, loc *time.Location) (keep, drop []Snap) {
	s := slices.Clone(snaps)
	slices.SortStableFunc(s, func(a, b Snap) int {
		if a.At != b.At {
			return int(b.At - a.At)
		}
		if a.Key > b.Key {
			return -1
		}
		return 1
	})
	kept := make([]bool, len(s))
	for i := range min(p.Keep, len(s)) {
		kept[i] = true
	}
	bucket := func(n int, key func(time.Time) [2]int) {
		seen := map[[2]int]bool{}
		for i, x := range s {
			k := key(time.Unix(x.At, 0).In(loc))
			if seen[k] {
				continue
			}
			if len(seen) == n {
				return
			}
			seen[k] = true
			kept[i] = true
		}
	}
	bucket(p.Daily, func(t time.Time) [2]int { return [2]int{t.Year(), t.YearDay()} })
	bucket(p.Weekly, func(t time.Time) [2]int { y, w := t.ISOWeek(); return [2]int{y, w} })
	var total int64
	budget := p.BudgetMiB << 20
	for i, x := range s {
		if !kept[i] {
			continue
		}
		if i > 0 && total+x.Bytes > budget {
			kept[i] = false
			continue
		}
		total += x.Bytes
	}
	for i, x := range s {
		if kept[i] {
			keep = append(keep, x)
		} else {
			drop = append(drop, x)
		}
	}
	return keep, drop
}

package main

import (
	"encoding/csv"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// writeUsage prints `akkoord admin usage` as CSV (E50; the same numbers as
// Beheer → Plannen → Hosten voor andere bands).
func writeUsage(w io.Writer, m store.UsageMonth, bands []store.HostedUsage) error {
	day := func(t int64) string { return time.Unix(t, 0).Format("2006-01-02") }
	c := csv.NewWriter(w)
	c.Write([]string{"band", "id", "month", "state", "plan", "plan_since", "members", "joined", "left", "max_members",
		"storage_mb", "media_mb", "max_storage_mb", "live_hours", "live_hours_limit", "frameworks_mb", "plan_changes"})
	mb := func(n int64) string { return fmt.Sprintf("%.1f", float64(n)/(1<<20)) }
	for _, b := range bands {
		var ch []string
		for _, x := range b.Changes {
			what := x.Kind + " " + x.Plan
			if x.Kind == "plan" {
				what = "plan " + x.From + " -> " + x.Plan
			} else if x.Kind != "plan_edit" {
				what += " " + string(x.Exceptions)
			}
			ch = append(ch, day(x.At)+" "+what)
		}
		since := day(b.PlanSince)
		if b.SinceAtLatest {
			since = "<=" + since
		}
		c.Write([]string{b.Name, fmt.Sprint(b.Band), m.Month, b.State, b.Plan, since, fmt.Sprint(b.Members), fmt.Sprint(b.Joined), fmt.Sprint(b.Left), fmt.Sprint(b.MaxMembers),
			mb(b.Storage), mb(b.Media), mb(b.StorageMax), fmt.Sprintf("%.1f", float64(b.LiveSecs)/3600), fmt.Sprint(b.LiveHours), mb(b.FWBytes), strings.Join(ch, "; ")})
	}
	c.Flush()
	return c.Error()
}

package server

import (
	"sort"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// askBundleWindow: date asks from one sender in one band that follow each
// other within this time are one notice (a leader entering ten dates in a
// row is one buzz and one mail, not ten).
const askBundleWindow = 10 * time.Minute

// alertsOf is alertOf for a person's whole notice list, with the date asks
// bundled: two or more pending date asks (Kun je?) from the same sender in
// the same band, each within askBundleWindow of the next, share one alert,
// "N nieuwe datums: kun je?". It carries the oldest ask's tag, so it
// replaces that notification on the device, and opens the earliest date's
// Kom je? on its day sheet, whose Volgende › walks the others. It has no
// Kan or Kan niet: those stay on a single ask. The mail lists every date
// with its own answer links (asks). The bell keeps every ask as its own row.
func (l noticeLanguage) alertsOf(ns []store.BandNotice) []*Alert {
	out := make([]*Alert, len(ns))
	type key struct{ band, by string }
	runs := map[key][]int{}
	for i, n := range ns {
		out[i] = l.alertOf(n)
		if out[i] != nil && out[i].Answer != nil && !n.Read {
			k := key{n.HomeSlug, n.By}
			runs[k] = append(runs[k], i)
		}
	}
	window := askBundleWindow.Milliseconds()
	for _, idx := range runs {
		sort.Slice(idx, func(a, b int) bool {
			if ns[idx[a]].At != ns[idx[b]].At {
				return ns[idx[a]].At < ns[idx[b]].At
			}
			return ns[idx[a]].ID < ns[idx[b]].ID
		})
		start := 0
		for i := 1; i <= len(idx); i++ {
			if i < len(idx) && ns[idx[i]].At-ns[idx[i-1]].At <= window {
				continue
			}
			if run := idx[start:i]; len(run) > 1 {
				b := l.askBundle(ns, out, run)
				for _, j := range run {
					out[j] = b
				}
			}
			start = i
		}
	}
	return out
}

func (l noticeLanguage) askBundle(ns []store.BandNotice, alerts []*Alert, run []int) *Alert {
	first := alerts[run[0]]
	b := &Alert{Kind: "datum", Title: first.Title, Lang: first.Lang, Tag: first.Tag,
		Body: l.line("asks", len(run)), newest: ns[run[len(run)-1]].At, asks: &askRun{}}
	byDay := append([]int(nil), run...)
	sort.SliceStable(byDay, func(x, y int) bool {
		nx, ny := ns[byDay[x]], ns[byDay[y]]
		return nx.Day < ny.Day || nx.Day == ny.Day && partOrder(nx.What) < partOrder(ny.What)
	})
	b.Path = alerts[byDay[0]].Path
	for _, j := range byDay {
		a := *alerts[j]
		a.Body = capital(l.day(ns[j].Day)) + " (" + l.part(ns[j].What) + ")"
		b.asks.dates = append(b.asks.dates, &a)
	}
	return b
}

// askRun: the dates of a bundle (a pointer keeps Alert comparable).
type askRun struct{ dates []*Alert }

func partOrder(p string) int {
	switch p {
	case "ochtend":
		return 0
	case "middag":
		return 1
	}
	return 2
}

// uniqueAlerts keeps one alert per tag (a bundle stands for several notices).
func uniqueAlerts(as []*Alert) []*Alert {
	seen := map[string]bool{}
	out := as[:0]
	for _, a := range as {
		if a == nil || seen[a.Tag] {
			continue
		}
		seen[a.Tag] = true
		out = append(out, a)
	}
	return out
}

package server

import (
	"fmt"
	"math"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One home per daily question (I09, E76): Vandaag only counts and points.
// Straks carries two more pointer lines for the tab's band, read through the
// band's own routes and gates:
//
//   - Net geweest: the last evening with an appointment, for three days after
//     it, when it has recordings, takes, photos or videos. It opens that
//     evening's page (the afspraak on Erna), the one home of "the recording of
//     Thursday".
//   - Geld: after a gig, while the viewer's balance in the band is open, "jij
//     krijgt" or "jij geeft" with the amount. It opens Band → Geld. When the
//     balance is settled the line goes; nobody has to clear it.
//
// Nothing here is stored: both lines are worked out from what the band keeps.

// netGeweestDays: how long after an evening Straks points to it.
const netGeweestDays = 3

// geldAfterGigDays: how long after a gig an open balance shows on Vandaag.
const geldAfterGigDays = 60

type startNight struct {
	Slug       string `json:"slug"`
	Band       string `json:"band"`
	Event      int64  `json:"event"`
	Day        string `json:"day"`
	Kind       string `json:"kind"`
	Recordings int    `json:"recordings"`
	Takes      int    `json:"takes"`
	Photos     int    `json:"photos"`
	Videos     int    `json:"videos"`
}

type startMoney struct {
	Slug    string `json:"slug"`
	Band    string `json:"band"`
	Balance int64  `json:"balance"` // cents: above 0 the band owes the viewer
	Day     string `json:"day"`     // the gig it follows
	Event   int64  `json:"event"`
}

func daysAgo(day string, now time.Time) int {
	d, err := time.ParseInLocation(time.DateOnly, day, now.Location())
	if err != nil {
		return -1
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	return int(math.Round(today.Sub(d).Hours() / 24))
}

// startOneHome: Net geweest and Geld for the tab's band (players only).
func (s *server) startOneHome(r *http.Request, b store.MyBand, o *startOut, now time.Time) {
	if !store.Full(b.Tier) {
		return
	}
	var idx struct {
		Past []store.NightIndexRow `json:"past"`
	}
	q := fmt.Sprintf("/api/sessions?today=%s&hour=%d&limit=20", now.Format(time.DateOnly), now.Hour())
	if s.sub(r, b.Slug, q, &idx) != http.StatusOK {
		return
	}
	for _, p := range idx.Past {
		if p.Event == 0 {
			continue
		}
		if ago := daysAgo(p.Day, now); ago >= 0 && ago <= netGeweestDays && p.Recordings+p.Takes+p.Photos+p.Videos > 0 {
			o.night = &startNight{Slug: b.Slug, Band: b.Name, Event: p.Event, Day: p.Day, Kind: p.Kind,
				Recordings: p.Recordings, Takes: p.Takes, Photos: p.Photos, Videos: p.Videos}
		}
		break // only the latest evening
	}
	var gig *store.NightIndexRow
	for i, p := range idx.Past {
		if p.Event != 0 && p.Kind == "optreden" && p.State != "geschrapt" {
			if ago := daysAgo(p.Day, now); ago >= 0 && ago <= geldAfterGigDays {
				gig = &idx.Past[i]
			}
			break
		}
	}
	if gig == nil {
		return
	}
	var pot struct {
		Balances []store.PotBalance `json:"balances"`
	}
	if s.sub(r, b.Slug, "/api/pot", &pot) != http.StatusOK {
		return
	}
	for _, x := range pot.Balances {
		if x.Member == b.Member && x.Balance != 0 {
			o.money = &startMoney{Slug: b.Slug, Band: b.Name, Balance: x.Balance, Day: gig.Day, Event: gig.Event}
		}
	}
}

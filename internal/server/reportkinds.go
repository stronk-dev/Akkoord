package server

import (
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Report kinds of the social features beyond messages, members and band
// cards (trust.go's reportKinds): a Muzikantkaart ("card") and a scene event
// ("event"). Each checks that the reporter can see the item and snapshots
// what the reporter sees.
func init() {
	reportKinds["card"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx := r.Context()
		acct, err := s.st.CardAccount(ctx, id)
		if err != nil {
			return reportTarget{}, err
		}
		c, err := s.st.Card(ctx, acct)
		if err != nil || !c.On {
			return reportTarget{}, store.ErrNotFound
		}
		text := "Muzikantkaart: " + c.Name
		for _, x := range []string{strings.Join(c.Instruments, ", "), c.Availability, c.About} {
			if x != "" {
				text += " · " + x
			}
		}
		return reportTarget{Account: acct, Label: c.Name, Snapshot: []store.SnapItem{{ID: id, Who: c.Name, Text: text, Reported: true}}}, nil
	}
	reportKinds["event"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx := r.Context()
		m := member(r)
		e, err := s.st.SceneEvent(ctx, id)
		if err != nil {
			return reportTarget{}, store.ErrNotFound
		}
		tiers, err := s.st.AccountTiers(ctx, m.Account)
		if err != nil {
			return reportTarget{}, err
		}
		rv, has := s.st.MyRSVP(ctx, e.ID, m.Account)
		if !store.SceneVisible(e.Visibility, e.State, tiers[e.Band], has && rv.Status != "removed") {
			return reportTarget{}, store.ErrNotFound
		}
		text := "Evenement (" + e.Kind + "): " + e.BandName + ", " + e.Day
		if e.Blurb != "" {
			text += " · " + e.Blurb
		}
		return reportTarget{Account: e.HostAccount, Band: e.Band, Label: e.BandName, Snapshot: []store.SnapItem{{ID: id, Who: e.BandName, Text: text, Reported: true}}}, nil
	}
}

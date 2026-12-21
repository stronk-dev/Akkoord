package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Only the two people meet. A jam slot, a co-player, a mutual interest
// or a visible card identifies the recipient, never a raw account id.
func (s *server) coffee(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Card       int64  `json:"card"`
		Together   int64  `json:"together"`
		Mutual     int64  `json:"mutual"`
		Jam        int64  `json:"jam"`
		Player     int64  `json:"player"`
		Text       string `json:"text"`
		Preference string `json:"preference"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m := r.Context(), member(r)
	if !s.st.Musician(ctx, m.Account) {
		writeErr(w, 403, "musicians only")
		return
	}
	if !s.allowReach(w, r, 0, "contact") {
		return
	}
	text, ok := cleanText(q.Text, 180)
	if !ok || utf8.RuneCountInString(q.Text) > 180 || strings.IndexFunc(text, unicode.IsDigit) >= 0 || hasLink(text) || strings.Contains(text, "@") {
		writeErr(w, 400, "short note without contact details required")
		return
	}
	var to int64
	var name string
	if q.Jam != 0 || q.Player != 0 || q.Together != 0 {
		if q.Card != 0 || q.Mutual != 0 || q.Jam <= 0 || (q.Player > 0) == (q.Together > 0) || q.Player < 0 || q.Together < 0 {
			writeErr(w, 400, "one recipient required")
			return
		}
		r.SetPathValue("id", strconv.FormatInt(q.Jam, 10))
		v, ok := s.scene(w, r)
		if !ok {
			return
		}
		if q.Together > 0 && v.participant() {
			var err error
			to, name, err = s.st.CoffeeFromRound(ctx, v.e, m.Account, q.Together, store.SamenOpen(v.e.Day, s.now()))
			if err != nil {
				storeErr(w, err)
				return
			}
		} else if q.Player > 0 && v.e.Kind == "jam" && store.Full(m.Tier) && v.insider() && (v.host || v.rsvp.ShowName) {
			rows, err := s.st.RSVPs(ctx, q.Jam)
			if err != nil {
				serverErr(w, err)
				return
			}
			for _, x := range rows {
				if x.ID == q.Player && x.Musician && !x.Aanhang && x.ShowName && x.Status == "going" && x.Category == store.CatPlay {
					to, name = x.Account, x.Name
					break
				}
			}
		}
	} else {
		var err error
		to, name, err = s.st.CoffeeTarget(ctx, m.Account, q.Card, q.Mutual)
		if err != nil {
			storeErr(w, err)
			return
		}
	}
	if to == 0 || to == m.Account || s.st.BlockedBy(ctx, m.Account, to) {
		writeErr(w, 404, "not found")
		return
	}
	if !s.st.ContactOpen(ctx, to) {
		writeJSON(w, 403, map[string]any{"error": "closed", "closed": true})
		return
	}
	err := s.mayReach(ctx, m.Account, to, "contact")
	if err != nil && !errors.Is(err, errBlocked) {
		reachErr(w, err)
		return
	}
	deliver := err == nil
	c, err := s.st.RequestCoffee(ctx, m, to, name, text, q.Preference, deliver)
	if errors.Is(err, store.ErrRate) {
		writeJSON(w, 429, map[string]bool{"limited": true})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if deliver {
		for _, topic := range []string{"security", "privacy"} {
			s.hub.publishAccount(to, liveEvent{Type: "changed", Topic: topic})
		}
	}
	writeJSON(w, 201, c)
}

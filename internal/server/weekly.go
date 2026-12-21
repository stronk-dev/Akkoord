package server

import (
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) notificationPrefs(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	available := s.mail.use(ctx, "digest")
	if r.Method == http.MethodPut {
		var req struct {
			store.NotificationPrefs
			Weekly   bool `json:"weekly"`
			WasEmail bool `json:"was_email"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if req.Weekly && req.Email && !available {
			writeErr(w, 409, "email unavailable")
			return
		}
		err := s.st.PutNotificationPrefs(ctx, acct, req.NotificationPrefs, req.Weekly, req.WasEmail, s.now())
		switch err {
		case nil:
		case store.ErrConflict, store.ErrNotFound:
			writeErr(w, 409, "check address and subscription")
			return
		case store.ErrPlein:
			writeErr(w, 400, "check hours and topics")
			return
		default:
			serverErr(w, err)
			return
		}
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "mail", Client: clientID(r)})
	}
	p, err := s.st.NotificationPrefs(ctx, acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	a, ok := s.st.MailAddress(ctx, acct)
	writeJSON(w, 200, struct {
		store.NotificationPrefs
		Available bool `json:"available"`
		Verified  bool `json:"verified"`
	}{p, available, ok && a.Verified != 0})
}

func (s *server) weekOverview(w http.ResponseWriter, r *http.Request) {
	now := s.now()
	week, err := s.st.Week(r.Context(), member(r).Account, now, now.Add(-7*24*time.Hour).UnixMilli(), false)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, week)
}

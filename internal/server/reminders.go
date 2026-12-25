package server

import (
	"context"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) reminderSettings(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "only for planner members")
		return
	}
	if r.Method == http.MethodPut {
		var req struct {
			Enabled *bool `json:"enabled"`
			Member  int64 `json:"member"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if req.Enabled == nil || req.Member != m.ID {
			writeErr(w, http.StatusBadRequest, "expected the current membership and reminder setting")
			return
		}
		if err := s.st.SetRemindersEnabled(r.Context(), m, *req.Enabled); err != nil {
			storeErr(w, err)
			return
		}
		s.pingNotices(r, []int64{m.ID})
		writeJSON(w, http.StatusOK, map[string]bool{"enabled": *req.Enabled})
		return
	}
	enabled, err := s.st.RemindersEnabled(r.Context(), m)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": enabled})
}

func (s *server) remind(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if m.Tier != store.TierLid && m.Tier != store.TierInvaller {
		writeErr(w, http.StatusForbidden, "only for lids")
		return
	}
	var q store.Reminder
	if !readJSON(w, r, &q) {
		return
	}
	// An invaller may remind only on an event they planned (store.MayManageEvent);
	// a vote stays a lid's. Remind checks the event's creator again.
	if m.Tier == store.TierInvaller {
		e, err := s.st.Event(r.Context(), m.Workspace.ID, q.Event)
		if q.Conv != 0 || q.Event <= 0 || err != nil || !store.MayManageEvent(m, e) {
			writeErr(w, http.StatusForbidden, "only for lids")
			return
		}
	}
	if !s.allowPost(w, m) {
		return
	}
	ids, already, err := s.st.Remind(r.Context(), m, q)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingNotices(r, ids)
	reached, app := s.reminderReach(r.Context(), ids, q.Conv != 0)
	writeJSON(w, http.StatusOK, map[string]any{"already": already, "reached": reached, "app": app})
}

// reminderReach splits the members a Herinner told into those it reaches
// outside the app (a device with that kind of notice on, or a confirmed
// address that mails it) and those who see it only in the app's bell (M38,
// A2 BC-5: Herinner says honestly whom it cannot reach). Names only.
func (s *server) reminderReach(ctx context.Context, ids []int64, vote bool) (reached, app []string) {
	reached, app = []string{}, []string{}
	kind := "datum"
	if vote {
		kind = "reminders"
	}
	pushOn := !s.st.PushOff(ctx)
	mailSt, mailOn := s.mail.ready(ctx)
	mailOn = mailOn && mailSt.Notices
	for _, id := range ids {
		var acct int64
		var name string
		if s.st.DB.QueryRowContext(ctx, `SELECT coalesce(account_id, 0), display_name FROM members WHERE id = ?`, id).Scan(&acct, &name) != nil {
			continue
		}
		ok := false
		if pushOn && acct != 0 {
			if subs, err := s.st.PushSubs(ctx, acct, ""); err == nil {
				for _, sub := range subs {
					ok = ok || has(sub.Kinds, kind)
				}
			}
		}
		if !ok && mailOn && acct != 0 {
			if a, found := s.st.MailAddress(ctx, acct); found && a.Verified != 0 {
				ok = has(a.Kinds, kind)
			}
		}
		if ok {
			reached = append(reached, name)
		} else {
			app = append(app, name)
		}
	}
	return reached, app
}

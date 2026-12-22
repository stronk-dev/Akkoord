package server

import (
	"context"
	"net/url"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// An e-mail address is the person's own way back in (DESIGN §10.15): a
// follower (aanhang), a former member (oud-lid) and someone still waiting
// (wacht) set, confirm, change and remove their own address and mail
// choices like a lid, and Vandaag and Ik → Overzicht show its state. The
// routes act on the signed-in account only: nobody reaches another
// person's address, and the tier still keeps the band's material closed.
func TestMailEveryTier(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	e.confirm(t, anna, "anna@example.org")

	for _, tc := range []struct{ tier, name, addr string }{
		{store.TierAanhang, "Fien", "fien@example.org"},
		{store.TierOudLid, "Sanne", "sanne@example.org"},
		{store.TierWacht, "Wim", "wim@example.org"},
	} {
		t.Run(tc.tier, func(t *testing.T) {
			c := joined(t, e.ts, e.st, ws, tc.name)
			setTierDB(t, e.st, c, tc.tier)
			if tc.tier == store.TierWacht {
				neverLetIn(t, e.st, c) // a newcomer who was never let in anywhere
			}
			if got := meTier(t, c); got != tc.tier {
				t.Fatalf("tier = %s", got)
			}
			var me mailOut
			want(t, c.do("GET", "/api/mail", nil, &me), 200)
			if !me.Available || me.Address != "" {
				t.Fatalf("before: %+v", me)
			}

			// Added, not yet confirmed: Vandaag asks to confirm it.
			n := len(e.box.all())
			want(t, c.do("PUT", "/api/mail/address", map[string]string{"address": tc.addr}, &me), 200)
			if me.Address != tc.addr || me.Verified {
				t.Fatalf("added: %+v", me)
			}
			if m := e.box.wait(t, n+1)[n]; m.msg.To != tc.addr {
				t.Fatalf("confirmation went to %s", m.msg.To)
			}
			var start struct{ Todo []startTodo }
			want(t, c.do("GET", "/api/me/start", nil, &start), 200)
			if !hasTodo(start.Todo, "mail") {
				t.Fatalf("Vandaag has no confirm line: %+v", start.Todo)
			}
			// The link again (after the one-a-minute wait).
			e.st.DB.Exec(`UPDATE mail_tokens SET created_at = created_at - 120`)
			e.st.DB.Exec(`UPDATE mail_sent SET at = at - 120`)
			n = len(e.box.all())
			want(t, c.do("POST", "/api/mail/resend", nil, nil), 200)
			m := e.box.wait(t, n+1)[n]
			if l := links(m); m.msg.To != tc.addr || len(l) != 1 {
				t.Fatalf("resent: %+v", m.msg)
			} else if code, _ := c.form(l[0], nil, url.Values{"soort": {"ja"}}); code != 200 {
				t.Fatalf("confirm = %d", code)
			}

			// Confirmed: choices and the Overzicht line.
			want(t, c.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"requests"}, "digest": false}, &me), 200)
			if !me.Verified || len(me.Kinds) != 1 || me.Kinds[0] != "requests" {
				t.Fatalf("prefs: %+v", me)
			}
			var ov struct{ Account ovAccount }
			want(t, c.do("GET", "/api/me/overzicht", nil, &ov), 200)
			if ov.Account.Mail != "confirmed" {
				t.Fatalf("overzicht mail = %q", ov.Account.Mail)
			}

			// Only their own: Anna's address is untouched.
			var am mailOut
			want(t, anna.do("GET", "/api/mail", nil, &am), 200)
			if am.Address != "anna@example.org" || !am.Verified {
				t.Fatalf("anna: %+v", am)
			}

			// Removing it: the old address hears it.
			n = len(e.box.all())
			me = mailOut{}
			want(t, c.do("DELETE", "/api/mail/address", nil, &me), 200)
			if me.Address != "" {
				t.Fatalf("removed: %+v", me)
			}
			if m := e.box.wait(t, n+1)[n]; m.msg.To != tc.addr {
				t.Fatalf("removal notice went to %s", m.msg.To)
			}
			want(t, anna.do("GET", "/api/mail", nil, &am), 200)
			if am.Address != "anna@example.org" || !am.Verified {
				t.Fatalf("anna after: %+v", am)
			}

			// The tier still keeps the band closed.
			want(t, c.do("GET", "/api/songs", nil, nil), 403)
			want(t, c.do("GET", "/api/setlists", nil, nil), 403)
			want(t, c.do("PATCH", "/api/band", map[string]string{"name": "Van mij"}, nil), 403)
			if tc.tier != store.TierAanhang {
				want(t, c.do("GET", "/api/convs", nil, nil), 403)
				want(t, c.do("GET", "/api/members", nil, nil), 403)
			}
		})
	}
}

// A band paused read-only refuses changes to the band, never to the
// person's own e-mail address (the way back in).
func TestMailReadOnlyBand(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	want(t, anna.do("PUT", "/api/admin/bands/"+itoa(ws), map[string]any{"status": map[string]string{"state": "readonly", "reason": "plan", "note": "Plan verlopen"}}, nil), 204)
	want(t, bas.do("PATCH", "/api/band", map[string]string{"name": "Van mij"}, nil), 403)
	e.confirm(t, bas, "bas@example.org")
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"requests"}, "digest": false}, nil), 200)
	want(t, bas.do("DELETE", "/api/mail/address", nil, nil), 200)
}

func hasTodo(ts []startTodo, kind string) bool {
	for _, t := range ts {
		if t.Kind == kind {
			return true
		}
	}
	return false
}

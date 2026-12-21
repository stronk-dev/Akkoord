package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestWeeklyOverview(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	acct := account(bas)
	monday := time.Date(2026, 12, 21, 10, 0, 0, 0, e.m.zone)

	path := "/api/me/notifications"
	p := seedPlein(t, anna, "Versterkers", "onderwerp", "", "muzikanten")
	want(t, bas.do("POST", "/api/pleinen/"+itoa(p.ID)+"/join", map[string]bool{"on": true}, nil), 200)
	code, msg, _ := pleinPost(t, anna, p.Conv, map[string]any{"text": "Privebericht KANARIE"})
	want(t, code, 201)
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-22", "part": "avond", "kind": "repetitie", "start": "20:00", "place": "PAPEGAAI", "note": "PARKIET"}, nil), 201)
	var initial store.NotificationPrefs
	want(t, bas.do("GET", path, nil, &initial), 200)
	if !initial.Scene || initial.Email || initial.Band || initial.Digest {
		t.Fatal(initial)
	}
	prefs := map[string]any{"quiet": true, "from": 21, "to": 11, "tz": 60, "weekly": true, "band": true, "digest": true, "scene": false, "email": true}
	want(t, anna.do("PUT", path, prefs, nil), 409) // no verified address
	prefs["email"] = false
	want(t, bas.do("PUT", path, prefs, nil), 200)
	live, err := e.st.Week(ctx, acct, time.Now(), 0, false)
	if err != nil || len(live.Pleinen) != 1 || live.Upcoming != 0 {
		t.Fatalf("in app: %+v %v", live, err)
	}
	var raw json.RawMessage
	want(t, bas.do("GET", "/api/me/week", nil, &raw), 200)
	if strings.Contains(string(raw), "PAPEGAAI") || strings.Contains(string(raw), "PARKIET") || !strings.Contains(string(raw), "KANARIE") {
		t.Fatal(string(raw))
	}
	want(t, anna.do("GET", "/api/me/week", nil, &raw), 200)
	if strings.Contains(string(raw), "KANARIE") || strings.Contains(string(raw), "repetitie") {
		t.Fatal("preferences leaked into another account")
	}
	if _, err := e.st.DB.Exec("UPDATE messages SET created_at=? WHERE id=?", monday.Add(-time.Hour).UnixMilli(), msg.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.MaybeDigest(ctx, acct, monday.AddDate(0, 0, -8)); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if made, err := e.st.MaybeDigest(ctx, acct, monday); err != nil || made != (i == 0) {
			t.Fatalf("bell %d: %v %v", i, made, err)
		}
	}
	prefs["email"] = true
	want(t, bas.do("PUT", path, prefs, nil), 200)
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{}}, nil), 200)
	a, _ := e.st.MailAddress(ctx, acct)
	if !a.Digest {
		t.Fatal("kind edit undid digest consent")
	}
	if w, _ := e.st.Week(ctx, acct, monday, 0, false); len(w.Pleinen)+len(w.Events) > 0 {
		t.Fatal("duplicate delivery")
	}
	base := len(e.box.all())
	e.m.quiet = true
	e.at(monday)
	e.m.round(ctx)
	if len(e.box.all()) != base {
		t.Fatal("mailed in personal quiet hours")
	}
	e.at(monday.Add(time.Hour))
	e.m.round(ctx)
	mail := e.box.wait(t, base+1)[base].msg
	b, _ := json.Marshal(mail)
	for _, secret := range []string{"Versterkers", "KANARIE", "PAPEGAAI", "PARKIET"} {
		if strings.Contains(string(b), secret) {
			t.Fatal("private detail in mail", secret)
		}
	}
	if !strings.Contains(mail.Body, "repetitie") || !strings.Contains(mail.Body, "Pleinen") || strings.Contains(mail.Body, "Scene") {
		t.Fatal(mail.Body)
	}
	if err := e.st.SetMailPrefs(ctx, acct, nil, false); err != nil {
		t.Fatal(err)
	}
	prefs["was_email"] = true
	want(t, bas.do("PUT", path, prefs, nil), 409)
	prefs["weekly"] = false
	want(t, bas.do("PUT", path, prefs, nil), 200)
	if a, _ := e.st.MailAddress(ctx, acct); a.Digest {
		t.Fatal("stale tab resubscribed")
	}
	prefs["from"] = 11
	want(t, bas.do("PUT", path, prefs, nil), 400)
}

func TestAccountQuietAndDevice(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	fp := newFakePush(t)
	want(t, fp.subscribe(bas, "/private-endpoint", "talk"), 200)
	var a store.Account
	want(t, bas.do("GET", "/api/account", nil, &a), 200)
	if len(a.Devices) != 1 || a.Devices[0].Push == 0 || a.Devices[0].Kinds != "talk" || a.Devices[0].Service != "127.0.0.1" {
		t.Fatal(a.Devices)
	}
	id := a.Devices[0].Push
	var raw json.RawMessage
	want(t, bas.do("GET", "/api/account", nil, &raw), 200)
	if strings.Contains(string(raw), "private-endpoint") {
		t.Fatal("push endpoint leaked")
	}
	quiet := map[string]any{"quiet": true, "from": 11, "to": 14, "tz": 0}
	want(t, bas.do("PUT", "/api/me/notifications", quiet, nil), 200)
	want(t, anna.do("POST", "/api/convs/"+itoa(channelID(t, anna, "Algemeen"))+"/messages", map[string]any{"text": "@Bas test"}, nil), 201)
	acct := account(bas)
	for deadline := time.Now().Add(2 * time.Second); ; {
		p.mu.Lock()
		n := len(p.held[acct])
		p.mu.Unlock()
		if n > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("push never held")
		}
		time.Sleep(10 * time.Millisecond)
	}
	p.releaseHeld()
	if len(fp.messages("/private-endpoint")) != 0 {
		t.Fatal("push during rest")
	}
	// An open tab sees the pending notice in its bell and the delay for
	// local alerts. Re-evaluating the interval follows the current preference.
	hour := time.Now().UTC().Hour()
	quiet["from"], quiet["to"] = (hour+23)%24, (hour+2)%24
	want(t, bas.do("PUT", "/api/me/notifications", quiet, nil), 200)
	var ns []alertNotice
	want(t, bas.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) != 1 || ns[0].Alert == nil || ns[0].QuietMS <= 0 {
		t.Fatal(ns)
	}
	// Use the choice at delivery, even if it changed while the push was held.
	setNoticeLanguage(t, bas, "fr")
	quiet["quiet"] = false
	want(t, bas.do("PUT", "/api/me/notifications", quiet, nil), 200)
	ns = nil
	want(t, bas.do("GET", "/api/notices", nil, &ns), 200)
	if len(ns) != 1 || ns[0].Alert == nil || ns[0].QuietMS != 0 {
		t.Fatal(ns)
	}
	p.releaseHeld()
	p.releaseHeld()
	if a := fp.waitFor(t, "/private-endpoint", 1)[0]; a.Body != "Anna t’a mentionné dans Algemeen" || a != *ns[0].Alert {
		t.Fatal(a)
	}
	want(t, anna.do("DELETE", "/api/push/devices/"+itoa(id), nil, nil), 404)
	want(t, bas.do("DELETE", "/api/push/devices/"+itoa(id), nil, nil), 204)
	want(t, fp.subscribe(bas, "/private-endpoint", "talk"), 409)
	var current store.Account
	want(t, bas.do("GET", "/api/account", nil, &current), 200)
	if len(current.Devices) != 1 || current.Devices[0].Push != 0 || !current.Devices[0].Current {
		t.Fatalf("push off signed out: %+v", current.Devices)
	}
}

func TestWeeklyLegacyAndZone(t *testing.T) {
	e, _, bas, _ := noticeEnv(t)
	acct := account(bas)
	ctx := context.Background()
	if err := e.st.SetMailPrefs(ctx, acct, nil, true); err != nil {
		t.Fatal(err)
	}
	var p store.NotificationPrefs
	want(t, bas.do("PUT", "/api/me/notifications", map[string]any{"quiet": true, "from": 21, "to": 9, "zone": "Europe/Amsterdam", "tz": 60}, &p), 200)
	if !p.Legacy || !p.Email || !p.Scene || !p.Band || p.Digest {
		t.Fatal(p)
	}
	app, err := e.st.Week(ctx, acct, time.Now(), 0, false)
	if err != nil || app.Band {
		t.Fatal("existing band mail appeared in app", err)
	}
	for _, m := range []time.Month{time.January, time.July} {
		now := time.Date(2026, m, 4, 0, 0, 0, 0, time.UTC)
		end := store.QuietUntil(p.PleinPrefs, now)
		expected := 8
		if m == time.July {
			expected = 7
		}
		if end.UTC().Hour() != expected {
			t.Fatalf("quiet end in %s: %v", m, end)
		}
	}
	// A rest spanning Monday morning and the following midnight still sends once.
	due := time.Date(2026, 12, 21, 8, 0, 0, 0, e.m.zone)
	e.m.quiet = true
	if err := e.st.PutPleinPrefs(ctx, acct, store.PleinPrefs{Quiet: true, From: 7, To: 1, TZ: 60}); err != nil {
		t.Fatal(err)
	}
	e.at(due)
	e.m.round(ctx)
	if e.st.MailMarks(ctx, acct).DigestWeek != "" {
		t.Fatal("handled during rest")
	}
	e.at(due.Add(17 * time.Hour))
	e.m.round(ctx)
	if e.st.MailMarks(ctx, acct).DigestWeek == "" {
		t.Fatal("missed after midnight")
	}
}

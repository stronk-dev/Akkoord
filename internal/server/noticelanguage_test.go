package server

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

func TestNoticeTemplates(t *testing.T) {
	slots := regexp.MustCompile("%.")
	for name, row := range noticePhrases {
		want := strings.Join(slots.FindAllString(row[0], -1), "")
		for i, text := range row {
			if text == "" || strings.Join(slots.FindAllString(text, -1), "") != want {
				t.Errorf("%s (%s): missing text or mismatched placeholders", name, noticeCodes[i])
			}
		}
	}
	for i, code := range noticeCodes {
		l := noticeLanguage(i)
		for _, kind := range []string{"talk", "events", "wbw", "volgen", "requests", "mededeling", "beheer", "digest", "reminders"} {
			if l.mailKindLabel(kind) == "" {
				t.Errorf("%s: missing topic %s", code, kind)
			}
		}
		for _, k := range []string{"musicians", "requests", "reports", "waiting.talk", "waiting.events", "waiting.requests", "waiting.wbw", "waiting.reminders"} {
			if l.pending(k, 1) == "" || !strings.Contains(l.pending(k, 2), "2") {
				t.Errorf("%s: missing counts for %s", code, k)
			}
		}
		for _, stage := range []string{"announce", "week", "readonly", "cancel"} {
			sd := &store.Shutdown{Readonly: "2027-03-01", Final: "2027-04-04", Notice: "Concert 100%"}
			original := store.ShutdownReminder(sd, stage)
			if stage == "cancel" {
				original = store.ShutdownCancelled
			}
			subject, body := l.shutdownText(sd, stage, original)
			a := l.shutdownPush(sd, stage)
			if subject == "" || body == "" || a.Body == "" || strings.Contains(a.Body, sd.Notice) || (stage != "cancel" && !strings.Contains(body, sd.Notice)) || (l != noticeNL && (body == original || a.Body == noticeNL.shutdownPush(sd, stage).Body)) {
				t.Errorf("%s shutdown %s: %s %s %+v", code, stage, subject, body, a)
			}
		}
	}
}

func setNoticeLanguage(t *testing.T, c *client, lang string) {
	t.Helper()
	var doc settingsDoc
	want(t, c.do("GET", "/api/me/settings", nil, &doc), 200)
	doc.Settings["lang"] = lang
	want(t, c.do("PUT", "/api/me/settings", doc, nil), 200)
}

// A single message has several recipients in the same workspace. The bell
// and encrypted push must agree for each recipient, including the fallback.
func TestNoticeLanguagesPush(t *testing.T) {
	ts, st, _ := setupPush(t)
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De club")
	author := joined(t, ts, st, ws, "Mira")
	setNoticeLanguage(t, author, "fr")
	var people []*client
	for i, lang := range []string{"en", "de", "fr", "", "xx", "nl"} {
		c := joined(t, ts, st, ws, fmt.Sprintf("Lid%d", i))
		setNoticeLanguage(t, c, lang)
		want(t, fp.subscribe(c, fmt.Sprintf("/%d", i), "talk"), 200)
		people = append(people, c)
	}
	alg := channelID(t, author, "Algemeen")
	want(t, author.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]string{"text": "@Lid0 @Lid1 @Lid2 @Lid3 @Lid4 @Lid5 VERBORGEN"}, nil), 201)
	for i, c := range people {
		a := fp.waitFor(t, fmt.Sprintf("/%d", i), 1)[0]
		expected := "Mira noemde je in Algemeen"
		if i < 3 {
			expected = []string{"Mira mentioned you in Algemeen", "Mira hat dich in Algemeen erwähnt", "Mira t’a mentionné dans Algemeen"}[i]
		}
		var ns []alertNotice
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		if len(ns) != 1 || ns[0].Alert == nil || *ns[0].Alert != a || a.Lang != []string{"en", "de", "fr", "nl", "nl", "nl"}[i] || a.Body != expected || a.Title != "De club" {
			t.Errorf("recipient %d: push %+v vs %d notices", i, a, len(ns))
		}
	}
}

func TestNoticeLanguagesMail(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	setNoticeLanguage(t, anna, "en")
	var preview struct {
		Subject string
		HTML    string
	}
	want(t, anna.do("GET", "/api/admin/mail/preview", nil, &preview), 200)
	if preview.Subject != "Akkoord: 2 new notifications" || !strings.Contains(preview.HTML, `<html lang="en">`) || !strings.Contains(preview.HTML, ">View</a>") {
		t.Errorf("wrong preview %q", preview.Subject)
	}
	setNoticeLanguage(t, bas, "fr")
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"talk"}, "digest": false}, nil), 200)
	n := len(e.box.all())
	alg := channelID(t, anna, "Algemeen")
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]string{"text": "@Bas VERBORGEN"}, nil), 201)
	e.later(t, time.Now().Add(time.Minute))
	e.m.round(ctx)
	m := e.box.wait(t, n+1)[n].msg
	html, err := mail.RenderHTML(m.Page, "")
	if err != nil || !strings.Contains(m.Subject, "Anna t’a mentionné dans Algemeen") || !strings.Contains(m.Body, "Ne plus recevoir d’e-mails sur « Échanges »") || !strings.Contains(html, `<html lang="fr">`) || !strings.Contains(html, "Le bouton ne fonctionne pas") || strings.Contains(m.Body+html, "VERBORGEN") || m.Unsubscribe == "" {
		t.Fatalf("notice mail %q (%v)", m.Subject, err)
	}
	acct := e.st.MemberAccount(ctx, meID(bas))
	addr, _ := e.st.MailAddress(ctx, acct)
	setNoticeLanguage(t, bas, "de")
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"talk"}, "digest": true}, nil), 200)
	want(t, anna.do("POST", "/api/planner/events", map[string]string{"day": "2026-12-22", "part": "avond", "kind": "repetitie", "start": "20:00", "place": "Geheim", "note": "BERICHT"}, nil), 201)
	digest, ok := e.m.digestMail(ctx, e.m.settings(ctx), addr, time.Date(2026, 12, 21, 8, 30, 0, 0, e.m.zone))
	if !ok || digest.Page.Lang != "de" || !strings.Contains(digest.Subject, "deine Woche") || !strings.Contains(digest.Body, "Di 22. Dezember · Probe · 20:00") || !strings.Contains(digest.Body, "Wochenübersicht") || strings.Contains(digest.Body, "Geheim") || strings.Contains(digest.Body, "BERICHT") {
		t.Errorf("wrong digest %q", digest.Subject)
	}
	e.m.security(acct, "password_changed", "")
	sec := e.box.wait(t, n+2)[n+1].msg
	html, err = mail.RenderHTML(sec.Page, "")
	if err != nil || !strings.Contains(sec.Body, "Das Passwort deines Akkoord-Kontos wurde geändert.") || !strings.Contains(html, "Sicherheit") || !strings.Contains(html, "Geräte") || sec.Unsubscribe != "" || len(sec.Page.Links) > 0 {
		t.Errorf("security %q", sec.Subject)
	}
	// A different account tries to link the address. Only the address owner
	// learns of it and the language of the sender must never be exposed.
	want(t, anna.do("PUT", "/api/mail/address", map[string]string{"address": "bas@example.org"}, nil), 200)
	taken := e.box.wait(t, n+3)[n+2].msg
	if taken.Page.Lang != "de" || !strings.Contains(taken.Body, "Diese Adresse gehört") || taken.Page.Action != nil {
		t.Errorf("address conflict %q", taken.Subject)
	}
	setNoticeLanguage(t, bas, "en")
	want(t, newClient(t, e.ts.URL).do("POST", "/api/mail/recover", map[string]string{"address": "bas@example.org"}, nil), 202)
	recovery := e.box.wait(t, n+4)[n+3].msg
	if recovery.Subject != "Sign in to your Akkoord account" || recovery.Page.Lang != "en" || recovery.Page.Action == nil || !strings.Contains(recovery.Body, "30 minutes") || !strings.Contains(recovery.Page.Action.URL, "/m/h/") || recovery.Unsubscribe != "" {
		t.Errorf("recovery %q", recovery.Subject)
	}
}

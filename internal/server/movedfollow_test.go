package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A band that moves to another server (V16; the band leader's decision of
// 23 Dec 2026, AGENTS.md rule 5 e-mail): every confirmed follower by e-mail
// gets one last mail in their own language, "{band} is verhuisd · volg ze
// opnieuw op het nieuwe adres", with the band's public page on the new
// server (also without the band's public-redirect tick) and the one-click
// unsubscribe; then the address is deleted on this
// server. Unconfirmed addresses go without a mail. Addresses never travel.
func TestMovedFollowersLastMail(t *testing.T) {
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Lantaarns")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	follow := func(ws int64, addr, lang string, confirmed bool) {
		t.Helper()
		v := any(nil)
		if confirmed {
			v = time.Now().Unix()
		}
		if _, err := e.st.DB.Exec(`INSERT INTO mail_follows(workspace_id, address, lookup, lang, added_at, asked_at, verified_at) VALUES (?,?,?,?,unixepoch(),unixepoch(),?)`,
			ws, addr, e.st.MailLookup(ctx, addr), lang, v); err != nil {
			t.Fatal(err)
		}
	}
	follow(ws, "fan@example.org", "nl", true)
	follow(ws, "fan@example.com", "en", true)
	follow(ws, "half@example.org", "nl", false)
	quiet, _ := e.st.CreateWorkspace(ctx, "De Stillen")
	follow(quiet, "stil@example.org", "nl", true)

	release := func(ws int64, move string, redirect bool) {
		t.Helper()
		if _, err := e.st.FenceForMove(ctx, ws, move, "https://nieuw.example", redirect); err != nil {
			t.Fatal(err)
		}
		if err := e.st.PackMove(ctx, move, `{"offer":1}`, nil); err != nil {
			t.Fatal(err)
		}
		if _, err := e.st.ReleaseMove(ctx, storeRelease(move)); err != nil {
			t.Fatal(err)
		}
	}
	move := strings.Repeat("ab", 16)
	n := len(e.box.all())
	release(ws, move, true) // public redirects ticked; the page is not public there yet (an import starts off)
	var left, queued int
	e.st.DB.QueryRow(`SELECT count(*) FROM mail_follows WHERE workspace_id = ?`, ws).Scan(&left)
	e.st.DB.QueryRow(`SELECT count(*) FROM mail_follow_moved`).Scan(&queued)
	if left != 0 || queued != 2 {
		t.Fatalf("at the release the followers leave the band's list: %d left, %d queued (only the confirmed)", left, queued)
	}
	// The last mail waits until the new server says the band page is public
	// there (the band leader's decision of 25 Dec 2026, "Mail wacht").
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if got := len(e.box.all()); got != n {
		t.Fatalf("the last mail went while the new page is closed: %d mails", got-n)
	}
	if ok, err := e.st.PeerPublic(ctx, move); err != nil || !ok {
		t.Fatalf("the word that the page is public: %v %v", ok, err)
	}
	e.m.round(ctx)
	ms := e.box.wait(t, n+2)[n:]
	link := "https://nieuw.example/verhuisd/" + move + "/page/0"
	byTo := map[string]sentMail{}
	for _, m := range ms {
		byTo[m.msg.To] = m
	}
	nl, en := byTo["fan@example.org"].msg, byTo["fan@example.com"].msg
	if nl.Subject != "De Lantaarns is verhuisd" || !strings.Contains(nl.Body, "De Lantaarns is verhuisd · volg ze opnieuw op het nieuwe adres") ||
		!strings.Contains(nl.Body, link) || nl.Unsubscribe == "" || !strings.Contains(nl.Body, nl.Unsubscribe) {
		t.Fatalf("the Dutch last mail: %+v", nl)
	}
	if en.Subject != "De Lantaarns has moved" || !strings.Contains(en.Body, "follow them again at the new address") || !strings.Contains(en.Body, link) {
		t.Fatalf("the English last mail: %+v", en)
	}
	if _, ok := byTo["half@example.org"]; ok {
		t.Fatal("an unconfirmed address got a mail")
	}
	e.st.DB.QueryRow(`SELECT count(*) FROM mail_follow_moved`).Scan(&queued)
	if queued != 0 {
		t.Fatalf("after the last mail the addresses are deleted: %d left", queued)
	}
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if len(e.box.all()) != n+2 {
		t.Fatal("one last mail, not two")
	}
	// The unsubscribe answers calmly after the address is gone.
	req, _ := http.NewRequest("POST", strings.Replace(nl.Unsubscribe, "https://akkoord.example", e.ts.URL, 1), strings.NewReader("List-Unsubscribe=One-Click"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != 200 {
		t.Fatalf("one-click unsubscribe: %v %v", res, err)
	}

	// Without the band's public-redirect tick (the band leader's decision of
	// 23 Dec 2026, "Wel de link"): the last mail still carries the new
	// server's fixed address, which says "not public yet" until the band
	// switches its page on there. The tick only governs the old server's
	// own public pages (the tombstone names no target).
	n = len(e.box.all())
	quietMove := strings.Repeat("cd", 16)
	release(quiet, quietMove, false)
	e.m.round(ctx)
	time.Sleep(100 * time.Millisecond)
	if got := len(e.box.all()); got != n {
		t.Fatalf("the last mail went before the page was public or 30 days passed: %d", got-n)
	}
	// Nobody switched the page on: after 30 days the mail goes anyway.
	e.st.DB.Exec(`UPDATE mail_follow_moved SET queued_at = queued_at - ?`, int64((store.MovedFollowHold+time.Hour)/time.Second))
	e.m.round(ctx)
	m := e.box.wait(t, n+1)[n].msg
	quietLink := "https://nieuw.example/verhuisd/" + quietMove + "/page/0"
	if m.To != "stil@example.org" || !strings.Contains(m.Body, quietLink) || !strings.Contains(m.Body, "De Stillen is verhuisd · volg ze opnieuw op het nieuwe adres") ||
		m.Page.Action == nil || m.Page.Action.URL != quietLink {
		t.Fatalf("the last mail without public redirects carries the link all the same: %+v", m)
	}
	var target any
	e.st.DB.QueryRow(`SELECT target_origin FROM band_tombstones WHERE move = ?`, quietMove).Scan(&target)
	if target != nil {
		t.Fatalf("without the tick the old public pages name no server: %v", target)
	}
}

func storeRelease(move string) store.MoveRelease {
	return store.MoveRelease{Move: move, Receipt: `{"r":1}`, Release: `{"v":1}`, PeerKey: "k", PeerPub: []byte("p"), ReleasedAt: time.Now().Unix()}
}

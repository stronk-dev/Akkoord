package server

import (
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func chatShow(t *testing.T, record bool) (*broadcastFixture, publisher) {
	t.Helper()
	f := broadcastSetup(t)
	f.enable()
	p := f.create(map[string]any{"event": f.event, "encoder": true, "record": record})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	return f, p
}
// Lids of the band moderate (AGENTS rule 5); invallers watch and write like
// any viewer, so tests of ordinary viewers use them.
func invaller(f *broadcastFixture, c *client) *client {
	f.exec("UPDATE members SET tier='invaller' WHERE account_id=?", account(c))
	return c
}
func chatChange(t *testing.T, c *client, p publisher, action string, id int64, body string, status int) store.LiveChat {
	t.Helper()
	var v store.LiveChat
	got := c.do("POST", p.path()+"/chat", store.LiveChatAction{Action: action, ID: id, Body: body}, &v)
	if got != status {
		t.Fatalf("%s %d returned %d, want %d", action, id, got, status)
	}
	return v
}
func chatSay(t *testing.T, c *client, p publisher, body string) int64 {
	t.Helper()
	v := chatChange(t, c, p, "post", 0, body, 200)
	if len(v.Messages) < 1 || v.Messages[0].Body != body || !v.Messages[0].Mine {
		t.Fatalf("post: %+v", v)
	}
	return v.Messages[0].ID
}
func TestLiveChatPrivacyAndReport(t *testing.T) {
	f, p := chatShow(t, false)
	path := p.path() + "/chat"
	want(t, f.guest.do("GET", path, nil, nil), 401)
	want(t, f.visitor.do("GET", path, nil, nil), 404)
	chatChange(t, f.visitor, p, "post", 0, "No access", 404)
	chatChange(t, f.host, p, "post", 0, "  ", 400)
	chatChange(t, f.host, p, "post", 0, strings.Repeat("x", 501), 400)
	id := chatSay(t, f.member, p, "Kan de bas harder?")
	var v map[string]any
	want(t, f.host.do("GET", path, nil, &v), 200)
	row := v["messages"].([]any)[0].(map[string]any)
	for _, key := range []string{"account", "viewer", "viewers", "streamer", "workspace", "key", "playback"} {
		if row[key] != nil || v[key] != nil {
			t.Fatalf("chat leaked %s", key)
		}
	}
	report := map[string]any{"kind": "live_chat", "id": id, "category": "spam", "note": "spam", "context": []int64{999}}
	want(t, f.visitor.do("POST", "/api/reports", report, nil), 404)
	var res struct{ ID int64 }
	want(t, f.host.do("POST", "/api/reports", report, &res), 201)
	r, err := f.st.ReportByID(t.Context(), res.ID)
	if err != nil || len(r.Snapshot) != 1 || r.Snapshot[0].Text != "Kan de bas harder?" || r.Snapshot[0].Who != "Lars" || r.TargetAccount != account(f.member) || r.TargetLabel != "Uitzending "+itoa(p.ID) {
		t.Fatalf("wrong report: %+v %v", r, err)
	}
	want(t, f.host.do("POST", "/api/admin/reports/"+itoa(res.ID), map[string]any{"action": "hide", "reason": "spam"}, nil), 204)
	var chat store.LiveChat
	want(t, f.member.do("GET", path, nil, &chat), 200)
	if len(chat.Messages) > 0 {
		t.Fatal("hidden message visible")
	}
	want(t, f.host.do("POST", "/api/reports", report, nil), 404)
	f.exec("UPDATE members SET tier='aanhang' WHERE account_id=?", account(f.member))
	want(t, f.member.do("GET", path, nil, nil), 404)
	f.exec("INSERT INTO social_events(event_id,workspace_id,visibility,created_at,updated_at) VALUES(?,?,'aanhang',unixepoch(),unixepoch()) ON CONFLICT(event_id) DO UPDATE SET visibility='aanhang'", f.event, f.ws)
	f.exec("UPDATE live_settings SET audience='aanhang',rev=rev+1 WHERE event_id=?", f.event)
	f.exec("UPDATE live_streams SET audience='aanhang' WHERE id=?", p.ID)
	chatSay(t, f.member, p, "Ik hoor het weer")
}
func TestLiveChatModeration(t *testing.T) {
	f, p := chatShow(t, false)
	invaller(f, f.member)
	id := chatSay(t, f.member, p, "Ik kan helpen")
	chatChange(t, f.member, p, "assign", id, "", 403)
	many := make([]int64, 4)
	for i := range many {
		name := "Robin " + itoa(int64(i))
		c := invaller(f, joined(t, f.ts, f.st, f.ws, name))
		many[i] = chatSay(t, c, p, name)
	}
	v := chatChange(t, f.host, p, "assign", id, "", 200)
	if len(v.Moderators) != 1 {
		t.Fatal("assignment missing")
	}
	for _, other := range many[:2] {
		chatChange(t, f.host, p, "assign", other, "", 200)
	}
	chatChange(t, f.host, p, "assign", many[2], "", 409)
	chatChange(t, f.member, p, "remove", many[3], "", 200)
	chatChange(t, f.member, p, "disable", 0, "", 403)
	chatChange(t, f.member, p, "slow", 0, "", 200)
	chatChange(t, f.member, p, "post", 0, "Te snel", 429)
	f.exec("UPDATE live_chat SET at=at-30")
	chatSay(t, f.member, p, "Na dertig seconden")
	chatChange(t, f.host, p, "unassign", v.Moderators[0].ID, "", 200)
	chatChange(t, f.member, p, "remove", many[2], "", 403)
	chatChange(t, f.host, p, "mute", id, "", 200)
	chatChange(t, f.member, p, "post", 0, "Gedempt", 403)
	var muted store.LiveChat
	want(t, f.member.do("GET", p.path()+"/chat", nil, &muted), 200)
	if !muted.Muted || muted.Wait < 590 || muted.Wait > 600 {
		t.Fatalf("mute: %+v", muted)
	}
	f.exec("UPDATE live_mutes SET until_at=until_at-600")
	chatChange(t, f.host, p, "normal", 0, "", 200)
	chatSay(t, f.member, p, "Weer terug")
	off := chatChange(t, f.host, p, "disable", 0, "", 200)
	if off.Enabled || len(off.Messages) == 0 {
		t.Fatal("turning off chat must keep history")
	}
	chatChange(t, f.member, p, "post", 0, "Uit", 403)
	chatChange(t, f.host, p, "enable", 0, "", 200)
}
func TestLiveChatBlockAndExpiry(t *testing.T) {
	f, p := chatShow(t, false)
	invaller(f, f.member)
	ctx := t.Context()
	id := chatSay(t, f.member, p, "Bas")
	chatChange(t, f.host, p, "block", id, "", 200)
	chatChange(t, f.member, p, "post", 0, "Blocked", 403)
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	var v store.LiveChat
	want(t, f.member.do("GET", p.path()+"/chat", nil, &v), 200)
	if !v.Closed || len(v.Messages) != 1 {
		t.Fatal("replay must be read only")
	}
	chatChange(t, f.host, p, "post", 0, "Late", 403)
	next := f.create(map[string]any{"event": f.event, "encoder": true})
	f.fake.Signal(true, 3)
	f.poll(next.ID, "live")
	chatChange(t, f.member, next, "post", 0, "Still blocked", 403)
	var privacy struct {
		Blocks []store.ChatPerson `json:"live_blocks"`
	}
	want(t, f.host.do("GET", "/api/me/privacy", nil, &privacy), 200)
	if len(privacy.Blocks) != 1 {
		t.Fatal("missing chat block")
	}
	path := "/api/me/live-blocks/" + itoa(privacy.Blocks[0].ID)
	want(t, f.member.do("DELETE", path, nil, nil), 204)
	chatChange(t, f.member, next, "post", 0, "Still blocked", 403)
	want(t, f.host.do("DELETE", path, nil, nil), 204)
	chatSay(t, f.member, next, "Opnieuw")
	chatChange(t, f.host, next, "remove", id, "", 404)
	f.exec("UPDATE live_streams SET stopped_at=? WHERE id=?", time.Now().Unix()-7*86400, p.ID)
	want(t, f.host.do("GET", p.path()+"/chat", nil, nil), 404)
	if err := f.st.PurgeLiveChat(ctx); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := f.st.DB.QueryRow("SELECT count(*) FROM live_chat").Scan(&n); err != nil || n != 1 {
		t.Fatalf("purge removed wrong room: %d %v", n, err)
	}
}

func TestLiveChatRecordedRetention(t *testing.T) {
	f, p := chatShow(t, true)
	ctx := t.Context()
	chatSay(t, f.member, p, "Tot straks")
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	f.s.fwTick(ctx)
	parts, err := f.st.BroadcastParts(ctx, p.ID)
	if err != nil || len(parts) == 0 {
		t.Fatalf("missing replay: %v", err)
	}
	f.exec("UPDATE live_streams SET stopped_at=? WHERE id=?", time.Now().Unix()-10*86400, p.ID)
	if err := f.st.PurgeLiveChat(ctx); err != nil {
		t.Fatal(err)
	}
	var v store.LiveChat
	want(t, f.member.do("GET", p.path()+"/chat", nil, &v), 200)
	if !v.Closed || len(v.Messages) != 1 {
		t.Fatal("chat should follow replay after seven days")
	}
	f.exec("DELETE FROM live_recordings WHERE stream_id=?", p.ID)
	want(t, f.member.do("GET", p.path()+"/chat", nil, nil), 404)
	if err := f.st.PurgeLiveChat(ctx); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := f.st.DB.QueryRow("SELECT count(*) FROM live_chat").Scan(&n); err != nil || n != 0 {
		t.Fatalf("chat survived expired replay: %d %v", n, err)
	}
}
func TestLiveChatPublicManagementRequiresSignIn(t *testing.T) {
	f := broadcastSetup(t)
	f.exec("UPDATE accounts SET probation_off=unixepoch()")
	if _, err := f.st.SaveCard(t.Context(), account(f.host), store.MusicianCard{Name: "Noor", On: true}); err != nil {
		t.Fatal(err)
	}
	p := f.create(map[string]any{"audience": "public", "rights": true, "encoder": true})
	f.fake.Signal(true, 8)
	f.poll(p.ID, "live")
	path := p.path() + "/chat"
	want(t, f.guest.do("GET", path, nil, nil), 401)
	chatChange(t, f.guest, p, "post", 0, "No", 401)
	v := chatChange(t, f.visitor, p, "post", 0, "Mooie klank", 200)
	if !v.Public || v.Manager || v.Moderate {
		t.Fatalf("public state %+v", v)
	}
}

func TestLiveChatPublicWatchAccess(t *testing.T) {
	f, p, key := publicJam(t)
	path := "/api/kijken/" + key + "/chat"
	id := chatSay(t, f.member, p, "Mooi gespeeld")
	var got map[string]any
	want(t, f.guest.do("GET", path, nil, &got), 200)
	row := got["messages"].([]any)[0].(map[string]any)
	if len(got) != 3 || len(row) != 2 || row["name"] != "Lars" || row["body"] != "Mooi gespeeld" || got["closed"] != false {
		t.Fatalf("public reply %+v", got)
	}
	// Writing on the watch page is for a kijklink only (E79); a public
	// watch link stays read-only, signed in or not.
	want(t, f.guest.do("POST", path, map[string]string{"action": "post", "body": "Gast"}, nil), 401)
	want(t, f.visitor.do("POST", path, map[string]string{"body": "Gast"}, nil), 404)
	for _, action := range []string{"post", "remove", "block", "assign"} {
		chatChange(t, f.guest, p, action, id, "Gast", 401)
	}
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", account(f.host), account(f.visitor))
	want(t, f.visitor.do("GET", path, nil, nil), 404)
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", account(f.member), account(f.host))
	want(t, f.host.do("GET", path, nil, &got), 200)
	if len(got["messages"].([]any)) != 0 {
		t.Fatal("blocked speaker visible")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(t.Context())
	want(t, f.guest.do("GET", path, nil, &got), 200)
	if got["closed"] != true || len(got["messages"].([]any)) != 1 {
		t.Fatal("public replay chat missing")
	}
	f.exec("UPDATE social_events SET public=0 WHERE event_id=?", f.event)
	want(t, f.guest.do("GET", path, nil, nil), 404)
	f.exec("UPDATE social_events SET public=1 WHERE event_id=?", f.event)
	f.exec("UPDATE live_streams SET replay_until=1 WHERE id=?", p.ID)
	want(t, f.guest.do("GET", path, nil, nil), 404)
}

// Moderators picked in the night's Live settings moderate from the first
// second of the stream, beside the streamer and anyone appointed from a chat
// line, within one shared cap of three; a pick lapses with its membership.
func TestLiveChatModeratorsBeforeShow(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	roos := joined(t, f.ts, f.st, f.ws, "Roos")
	f.exec("UPDATE members SET tier='aanhang' WHERE account_id=?", account(roos))
	f.exec("INSERT INTO social_events(event_id,workspace_id,visibility,created_at,updated_at) VALUES(?,?,'aanhang',unixepoch(),unixepoch()) ON CONFLICT(event_id) DO UPDATE SET visibility='aanhang'", f.event, f.ws)
	f.exec("UPDATE live_settings SET audience='aanhang',rev=rev+1 WHERE event_id=?", f.event)
	mods := "/api/live/events/" + itoa(f.event) + "/moderators"
	var opt struct {
		Moderators []store.ModeratorCandidate `json:"moderators"`
	}
	want(t, f.host.do("GET", "/api/live/options?event="+itoa(f.event), nil, &opt), 200)
	ids := map[string]int64{}
	for _, c := range opt.Moderators {
		ids[c.Name] = c.Member
		if c.Name == "Roos" && (c.Role != "aanhang" || c.Sees != "aanhang") || c.Name == "Lars" && c.Sees != "band" {
			t.Fatalf("candidate: %+v", c)
		}
	}
	if ids["Roos"] == 0 || ids["Lars"] == 0 || ids["Piet"] != 0 {
		t.Fatalf("candidates: %+v", opt.Moderators)
	}
	var piet int64
	if err := f.st.DB.QueryRow("SELECT id FROM members WHERE account_id=?", account(f.visitor)).Scan(&piet); err != nil {
		t.Fatal(err)
	}
	want(t, f.visitor.do("PUT", mods, map[string]any{"members": []int64{ids["Roos"]}}, nil), 404)
	want(t, f.host.do("PUT", mods, map[string]any{"members": []int64{piet}}, nil), 404)
	want(t, f.host.do("PUT", mods, map[string]any{"members": []int64{1, 2, 3, 4}}, nil), 409)
	want(t, f.member.do("PUT", mods, map[string]any{"members": []int64{ids["Roos"]}}, nil), 200)

	p := f.create(map[string]any{"event": f.event, "encoder": true, "audience": "aanhang"})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	// First second: nobody wrote yet and the room does not exist.
	var v store.LiveChat
	want(t, roos.do("GET", p.path()+"/chat", nil, &v), 200)
	if !v.Moderate || v.Manager {
		t.Fatalf("picked moderator lacks rights at the start: %+v", v)
	}
	chatChange(t, roos, p, "slow", 0, "", 200)
	chatChange(t, roos, p, "normal", 0, "", 200)
	chatChange(t, roos, p, "disable", 0, "", 403)
	spam := invaller(f, joined(t, f.ts, f.st, f.ws, "Spam"))
	id := chatSay(t, spam, p, "Koop nu")
	chatChange(t, roos, p, "mute", id, "", 200)
	chatChange(t, spam, p, "post", 0, "Nog eens", 403)
	var host store.LiveChat
	want(t, f.host.do("GET", p.path()+"/chat", nil, &host), 200)
	if len(host.Ahead) != 1 || host.Ahead[0].Name != "Roos" {
		t.Fatalf("host does not see the pick: %+v", host.Ahead)
	}
	// Changing picks during the show does not stop it and counts in the cap.
	want(t, f.host.do("PUT", mods, map[string]any{"members": []int64{ids["Roos"], ids["Lars"]}}, nil), 200)
	if b, err := f.st.LiveStream(t.Context(), p.ID); err != nil || b.State != "live" {
		t.Fatalf("stream stopped: %+v %v", b, err)
	}
	// A moderator cannot silence another moderator, picked or appointed.
	roosLine := chatSay(t, roos, p, "Ik let op")
	chatChange(t, f.member, p, "slow", 0, "", 200)
	chatChange(t, f.member, p, "mute", roosLine, "", 403)
	chatChange(t, f.member, p, "normal", 0, "", 200)
	a := invaller(f, joined(t, f.ts, f.st, f.ws, "Anna"))
	b := invaller(f, joined(t, f.ts, f.st, f.ws, "Bas"))
	chatChange(t, f.host, p, "assign", chatSay(t, a, p, "Anna hier"), "", 200)
	chatChange(t, f.host, p, "assign", chatSay(t, b, p, "Bas hier"), "", 409)
	// The pick lapses when the membership ends.
	f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(roos))
	f.exec("UPDATE social_events SET visibility='hub' WHERE event_id=?", f.event)
	want(t, f.host.do("GET", p.path()+"/chat", nil, &host), 200)
	if len(host.Ahead) != 1 || host.Ahead[0].Name != "Lars" {
		t.Fatalf("removed member still a pick: %+v", host.Ahead)
	}
}

// At every stream of a band each lid of that band moderates the chat, on top
// of the streamer, the organiser and the picked moderators, outside the cap
// of three. Invallers and aanhang do not, and nobody can silence a lid.
func TestLiveChatBandLidsModerate(t *testing.T) {
	f, p := chatShow(t, false)
	var v store.LiveChat
	want(t, f.member.do("GET", p.path()+"/chat", nil, &v), 200)
	if !v.Moderate || v.Manager {
		t.Fatalf("a lid of the band does not moderate: %+v", v)
	}
	sub := invaller(f, joined(t, f.ts, f.st, f.ws, "Vera"))
	line := chatSay(t, sub, p, "Invaller hier")
	want(t, sub.do("GET", p.path()+"/chat", nil, &v), 200)
	if v.Moderate {
		t.Fatal("an invaller moderates")
	}
	chatChange(t, f.member, p, "slow", 0, "", 200)
	chatChange(t, f.member, p, "normal", 0, "", 200)
	chatChange(t, f.member, p, "remove", line, "", 200)
	chatChange(t, f.member, p, "disable", 0, "", 403)
	chatChange(t, f.member, p, "assign", chatSay(t, sub, p, "Nog een"), "", 403)
	lars := chatSay(t, f.member, p, "Lars let op")
	chatChange(t, f.host, p, "mute", lars, "", 403)
	chatChange(t, f.host, p, "assign", lars, "", 403)
	// Lids do not count towards the three.
	for _, name := range []string{"Anna", "Bas", "Cees"} {
		c := invaller(f, joined(t, f.ts, f.st, f.ws, name))
		chatChange(t, f.host, p, "assign", chatSay(t, c, p, name+" hier"), "", 200)
	}
	// A lid who leaves the band loses the rights at once.
	f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(f.member))
	want(t, f.member.do("GET", p.path()+"/chat", nil, nil), 404)
}

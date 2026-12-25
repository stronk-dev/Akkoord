package transfer

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Direct hand-off between two servers (V16, product/V09/design.md §9.2,
// AGENTS.md rule 5 "Band moves"): when both admins entered each other's
// address for a move, a tap on Versturen sends that move's statements and
// the bundle to that one origin as signed requests. The receiver takes them
// only from the key it pinned, only for a move it expects and only within
// the size caps; it keeps them for its admin, who still types the code.
// Nothing is retried without a new tap, and the files stay the fallback.

// waitSend polls Beheer until the move's send is no longer running.
func (sd *appSide) waitSend(t *testing.T, admin, move string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		m := sd.adminMove(t, admin, move)
		d, _ := m["direct"].(map[string]any)
		if d == nil {
			t.Fatalf("no direct link on %s: %v", move, m)
		}
		if snd, _ := d["send"].(map[string]any); snd != nil && snd["state"] != "sending" {
			return snd
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("the send of %s did not end", move)
	return nil
}

// expected is the new admin's waiting link for origin.
func (sd *appSide) expected(t *testing.T, admin, origin string) map[string]any {
	t.Helper()
	v := sd.must(t, 200, "GET", "/api/admin/moves", admin, nil)
	list, _ := v["expected"].([]any)
	for _, x := range list {
		e := x.(map[string]any)
		if e["host"] == strings.TrimPrefix(origin, "http://") {
			return e
		}
	}
	return nil
}

// signed sends a request to sd's federation route, signed with key (the
// way another server would), and returns status and body.
func (sd *appSide) signed(t *testing.T, key *fed.ServerKey, path string, body []byte) (int, string) {
	t.Helper()
	req, err := http.NewRequest("POST", sd.origin+path, bytes.NewReader(body))
	check(t, err)
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("Content-Type", "application/octet-stream")
	if key != nil {
		check(t, fed.Sign(req, key))
	}
	return sendRaw(t, req)
}

func sendRaw(t *testing.T, req *http.Request) (int, string) {
	t.Helper()
	res, err := http.DefaultClient.Do(req)
	check(t, err)
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(raw)
}

func serverKey(t *testing.T, sd *appSide) *fed.ServerKey {
	t.Helper()
	k, err := (&fed.Keys{DB: sd.st.DB}).Current(t.Context())
	check(t, err)
	k.Host = fed.HostOf(sd.origin)
	return k
}

func TestMoveDirect(t *testing.T) {
	defer func(n int) { server.MoveDirectChunk = n }(server.MoveDirectChunk)
	server.MoveDirectChunk = 1 << 10 // many chunks, so the resume path runs
	old, nieuw := newAppSide(t), newAppSide(t)
	sanne, mira := old.admin(t, "Sanne"), nieuw.admin(t, "Mira")
	b := newLantaarns(t, old)
	old.must(t, 200, "POST", band(b.slug, "/band/verhuizen"), b.ruben, map[string]any{"target": nieuw.origin, "at": time.Now().Unix()})
	q := old.must(t, 200, "POST", band(b.slug, "/band/verhuizen/akkoord"), b.fenna, nil)["request"].(map[string]any)
	reqID := int64(q["id"].(float64))
	old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/key", reqID), sanne, nil)
	move := old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/approve", reqID), sanne, map[string]any{"now": true})["request"].(map[string]any)["move"].(string)
	verhuiscode := old.adminMove(t, sanne, move)["code"].(string)
	oldKey, newKey := serverKey(t, old), serverKey(t, nieuw)

	// Nothing goes without the old admin's own entry of the address.
	if c, v := old.call(t, "POST", "/api/admin/moves/"+move+"/send", sanne, nil); c != 409 || v["no_link"] != true {
		t.Fatalf("send without an address entered: %d %v", c, v)
	}
	if old.adminMove(t, sanne, move)["direct"] != nil {
		t.Fatal("no direct link before the admin entered one")
	}
	// Only the move's own target, and only by an admin.
	old.must(t, 404, "POST", "/api/admin/moves/"+move+"/link", b.ruben, map[string]any{"origin": nieuw.origin})
	if c, v := old.call(t, "POST", "/api/admin/moves/"+move+"/link", sanne, map[string]any{"origin": "http://localhost:1"}); c != 400 || v["wrong_origin"] != true {
		t.Fatalf("another address than the move's target: %d %v", c, v)
	}
	link := old.must(t, 200, "POST", "/api/admin/moves/"+move+"/link", sanne, map[string]any{"origin": strings.TrimPrefix(nieuw.origin, "http://")})
	if link["key"] != newKey.ID {
		t.Fatalf("the old admin's link pins the new server's key: %v, want %s", link, newKey.ID)
	}

	// The new admin has not entered the old server's address: the send is
	// refused there, changes nothing, and is not retried by itself.
	counts := tableCounts(t, nieuw.st.DB)
	old.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", sanne, nil)
	if snd := old.waitSend(t, sanne, move); snd["state"] != "failed" || snd["error"] != "not_expected" {
		t.Fatalf("a send nobody expects: %v", snd)
	}
	hits := nieuw.fedHits.Load()
	if hits == 0 {
		t.Fatal("the tap made a request")
	}
	if d := diffCounts(counts, tableCounts(t, nieuw.st.DB)); len(d) > 0 {
		t.Fatalf("an unexpected send changed %v", d)
	}
	time.Sleep(400 * time.Millisecond)
	if nieuw.fedHits.Load() != hits {
		t.Fatal("a failed send is retried only on a new tap, never in the background")
	}

	// The new admin enters the old server's address: its key is pinned.
	if c, _ := nieuw.call(t, "POST", "/api/admin/move-expected", mira, map[string]any{"origin": nieuw.origin}); c != 400 {
		t.Fatalf("this server is not another server: %d", c)
	}
	exp := nieuw.must(t, 200, "POST", "/api/admin/move-expected", mira, map[string]any{"origin": old.origin})
	if exp["key"] != oldKey.ID {
		t.Fatalf("the new admin's link pins the old server's key: %v, want %s", exp, oldKey.ID)
	}

	// Only the pinned key gets in: unsigned, a stranger's key, a replay.
	path := "/api/fed/move/" + move + "/verhuisbrief"
	offer := old.file(t, sanne, move, "verhuisbrief.json")
	if c, _ := nieuw.signed(t, nil, path, offer); c != 401 {
		t.Fatalf("unsigned: %d", c)
	}
	stranger := newAppSide(t)
	if c, _ := nieuw.signed(t, serverKey(t, stranger), path, offer); c != 401 {
		t.Fatalf("a key nobody pinned: %d", c)
	}
	// Only what this move expects, and within the caps.
	if c, _ := nieuw.signed(t, oldKey, "/api/fed/move/"+strings.Repeat("a", 32)+"/verhuisbrief", offer); c != 404 {
		t.Fatalf("a verhuisbrief under another move id: %d", c)
	}
	if c, _ := nieuw.signed(t, oldKey, "/api/fed/move/"+move+"/vrijgave", offer); c != 404 {
		t.Fatalf("a vrijgave for a move this server does not hold: %d", c)
	}
	if c, _ := nieuw.signed(t, oldKey, path, bytes.Repeat([]byte("x"), 65<<10)); c != 413 {
		t.Fatalf("a statement over 64 KiB: %d", c)
	}
	if c, _ := nieuw.signed(t, oldKey, "/api/fed/move/"+move+"/bundle?at=0&size=1", []byte("x")); c != 404 {
		t.Fatalf("a bundle before its verhuisbrief: %d", c)
	}
	if e := nieuw.expected(t, mira, old.origin); e == nil || e["offer"] != nil {
		t.Fatalf("still waiting for the verhuisbrief: %v", e)
	}
	// A replayed request is refused (the nonce).
	req, _ := http.NewRequest("POST", nieuw.origin+path, bytes.NewReader(offer))
	req.Header.Set("X-Akkoord", "1")
	check(t, fed.Sign(req, oldKey))
	again := req.Clone(t.Context())
	again.Body, _ = req.GetBody()
	if c, body := sendRaw(t, req); c != 200 {
		t.Fatalf("the verhuisbrief from the pinned key: %d %s", c, body)
	}
	if c, _ := sendRaw(t, again); c != 401 {
		t.Fatalf("a replay: %d", c)
	}
	if c, _ := nieuw.signed(t, oldKey, "/api/fed/move/"+move+"/bundle?at=0&size="+fmt.Sprint(server.MoveDirectBundleMax+1), []byte("x")); c != 413 {
		t.Fatalf("a bundle over the cap: %d", c)
	}
	if c, _ := nieuw.signed(t, oldKey, "/api/fed/move/"+move+"/bundle?at=5&size=10", []byte("x")); c != 409 {
		t.Fatalf("a chunk past what arrived: %d", c)
	}

	// The tap: the verhuisbrief again (the same bytes) and the bundle in chunks.
	old.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", sanne, nil)
	if snd := old.waitSend(t, sanne, move); snd["state"] != "sent" {
		t.Fatalf("sent: %v", snd)
	}
	e := nieuw.expected(t, mira, old.origin)
	if e == nil || e["offer"] == nil || e["bundle"].(map[string]any)["complete"] != true {
		t.Fatalf("the verhuisbrief and the bundle are in: %v", e)
	}
	if o := e["offer"].(map[string]any); o["band"] != "De Lantaarns" || o["move"] != move {
		t.Fatalf("the admin sees which band: %v", o)
	}
	// Nothing is received before the new admin types the verhuiscode.
	var n int
	nieuw.st.DB.QueryRow(`SELECT count(*) FROM band_moves`).Scan(&n)
	if n != 0 {
		t.Fatal("a direct verhuisbrief waits for the code")
	}
	expID := fmt.Sprint(e["id"])
	counts = tableCounts(t, nieuw.st.DB)
	nieuw.must(t, 409, "POST", "/api/admin/move-expected/"+expID+"/receive", mira, map[string]any{"code": "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA"})
	if d := diffCounts(counts, tableCounts(t, nieuw.st.DB)); len(d) > 0 {
		t.Fatalf("a wrong code changed %v", d)
	}
	rc := nieuw.must(t, 200, "POST", "/api/admin/move-expected/"+expID+"/receive", mira, map[string]any{"code": verhuiscode})
	if rc["move"] != move || rc["state"] != store.MoveReceived {
		t.Fatalf("received directly: %v", rc)
	}
	if nieuw.expected(t, mira, old.origin) != nil {
		t.Fatal("the waiting card is gone once received")
	}
	// The link carried over to the received move.
	if d, _ := nieuw.adminMove(t, mira, move)["direct"].(map[string]any); d == nil || d["key"] != oldKey.ID {
		t.Fatalf("the new side's link for this move: %v", d)
	}

	// The band says Klopt; the new admin sends the ontvangstbewijs.
	var rubenSeat int64
	for _, s := range rc["seats"].([]any) {
		if s.(map[string]any)["name"] == "Ruben" {
			rubenSeat = int64(s.(map[string]any)["id"].(float64))
		}
	}
	seat := nieuw.must(t, 200, "POST", fmt.Sprintf("/api/admin/moves/%s/seats/%d", move, rubenSeat), mira, nil)
	rubenNew, _, _, err := nieuw.st.Join(t.Context(), strings.TrimPrefix(seat["path"].(string), "/i/"), "", 0, true)
	check(t, err)
	var newSlug string
	check(t, nieuw.st.DB.QueryRow(`SELECT w.slug FROM workspaces w JOIN band_moves m ON m.workspace_id = w.id WHERE m.move = ?`, move).Scan(&newSlug))
	ontvangstcode := nieuw.must(t, 200, "POST", band(newSlug, "/band/verhuizen/klopt"), rubenNew, nil)["code"].(string)
	nieuw.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", mira, nil)
	if snd := nieuw.waitSend(t, mira, move); snd["state"] != "sent" {
		t.Fatalf("the ontvangstbewijs sent: %v", snd)
	}
	am := old.adminMove(t, sanne, move)
	inbox, _ := am["inbox"].([]any)
	if len(inbox) != 1 || inbox[0].(map[string]any)["kind"] != "ontvangstbewijs" || inbox[0].(map[string]any)["needs_code"] != true {
		t.Fatalf("the old admin sees the ontvangstbewijs waiting for its code: %v", am)
	}
	if st, _ := old.status(t, b.ws); st != store.BandReadonly {
		t.Fatal("an ontvangstbewijs that arrived releases nothing by itself")
	}
	old.must(t, 409, "POST", "/api/admin/moves/"+move+"/inbox/ontvangstbewijs", sanne, map[string]any{"code": verhuiscode})
	rel := old.must(t, 200, "POST", "/api/admin/moves/"+move+"/inbox/ontvangstbewijs", sanne, map[string]any{"code": ontvangstcode})
	if rel["state"] != store.MoveReleased {
		t.Fatalf("released: %v", rel)
	}
	// A later, different ontvangstbewijs is not taken.
	if c, _ := old.signed(t, newKey, "/api/fed/move/"+move+"/ontvangstbewijs", []byte(`{"statement":"e30=","sig":"","key":""}`)); c != 401 && c != 404 && c != 409 {
		t.Fatalf("another statement after the release: %d", c)
	}

	// The old admin sends the vrijgave; the new admin applies it.
	old.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", sanne, nil)
	if snd := old.waitSend(t, sanne, move); snd["state"] != "sent" {
		t.Fatalf("the vrijgave sent: %v", snd)
	}
	nm := nieuw.adminMove(t, mira, move)
	inbox, _ = nm["inbox"].([]any)
	if len(inbox) != 1 || inbox[0].(map[string]any)["kind"] != "vrijgave" || inbox[0].(map[string]any)["needs_code"] != false {
		t.Fatalf("the new admin sees the vrijgave: %v", nm)
	}
	home := nieuw.must(t, 200, "POST", "/api/admin/moves/"+move+"/inbox/vrijgave", mira, nil)
	if home["state"] != store.MoveHome {
		t.Fatalf("home: %v", home)
	}
	if nm := nieuw.adminMove(t, mira, move); len(nm["inbox"].([]any)) != 0 {
		t.Fatalf("an applied statement leaves the inbox: %v", nm["inbox"])
	}

	// The band leader's decision of 25 Dec 2026 ("Mail wacht"): the old
	// server's followers get their last mail once the band page is public
	// here. Before, the lids are told; a lid switching the page on makes
	// one signed request to the old server, which then sends the mails.
	if v := nieuw.must(t, 200, "GET", band(newSlug, "/band/verhuizen"), rubenNew, nil); v["page_wait"] != true {
		t.Fatalf("the lids are told the followers wait for the page: %v", v)
	}
	peerPublic := func() (at int64) {
		old.st.DB.QueryRow(`SELECT coalesce(peer_public_at, 0) FROM band_moves WHERE move = ?`, move).Scan(&at)
		return at
	}
	if peerPublic() != 0 {
		t.Fatal("the old server heard the page is public before it was")
	}
	nieuw.must(t, 200, "PUT", band(newSlug, "/band/page"), rubenNew, map[string]any{"public": map[string]any{"on": true}})
	for i := 0; i < 100 && peerPublic() == 0; i++ {
		time.Sleep(50 * time.Millisecond)
	}
	if peerPublic() == 0 {
		t.Fatal("switching the page on did not reach the old server")
	}
	if v := nieuw.must(t, 200, "GET", band(newSlug, "/band/verhuizen"), rubenNew, nil); v["page_wait"] == true {
		t.Fatalf("the hint stays after the old server took the word: %v", v)
	}
	// The word is the move id and nothing else, and only from the pinned key.
	if c, _ := old.signed(t, oldKey, "/api/fed/move/"+move+"/openbaar", []byte(`{"kind":"openbaar","move":"`+move+`"}`)); c != 401 && c != 404 {
		t.Fatalf("the word from another key: %d", c)
	}

	// Never a key, code or credential in a response or the audit log.
	for _, sd := range []*appSide{old, nieuw} {
		_, raw := sd.do(t, "GET", "/api/admin/moves", map[*appSide]string{old: sanne, nieuw: mira}[sd], nil, "")
		var logs bytes.Buffer
		rows, err := sd.st.DB.Query(`SELECT action || ' ' || target || ' ' || detail FROM admin_log`)
		check(t, err)
		for rows.Next() {
			var l string
			rows.Scan(&l)
			logs.WriteString(l + "\n")
		}
		rows.Close()
		for _, k := range []*fed.ServerKey{oldKey, newKey} {
			priv := fmt.Sprintf("%x", []byte(k.Private))
			for _, out := range []string{string(raw), logs.String()} {
				if strings.Contains(out, priv) || strings.Contains(out, b64(k.Private)) {
					t.Fatal("a private key in a response or the log")
				}
			}
		}
		for _, c := range []string{verhuiscode, ontvangstcode} {
			if strings.Contains(logs.String(), c) {
				t.Fatalf("a code in the audit log of %s", sd.origin)
			}
		}
		if !strings.Contains(logs.String(), "band_move_direct") {
			t.Fatalf("the direct steps are in the audit log: %s", logs.String())
		}
	}
}

// The other ways: a stop sends the afbreking; the new server's weigering
// goes back with its code; a link can be removed and the files still work.
func TestMoveDirectAbortDecline(t *testing.T) {
	old, nieuw := newAppSide(t), newAppSide(t)
	sanne, mira := old.admin(t, "Sanne"), nieuw.admin(t, "Mira")
	b := newLantaarns(t, old)
	ask := func() string {
		t.Helper()
		old.must(t, 200, "POST", band(b.slug, "/band/verhuizen"), b.ruben, map[string]any{"target": nieuw.origin, "at": time.Now().Unix()})
		q := old.must(t, 200, "POST", band(b.slug, "/band/verhuizen/akkoord"), b.fenna, nil)["request"].(map[string]any)
		return old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%.0f/approve", q["id"]), sanne, map[string]any{"now": true})["request"].(map[string]any)["move"].(string)
	}

	// 1. Sent, received, then the old admin stops: the afbreking goes directly.
	move := ask()
	code := old.adminMove(t, sanne, move)["code"].(string)
	old.must(t, 200, "POST", "/api/admin/moves/"+move+"/link", sanne, map[string]any{"origin": nieuw.origin})
	e := nieuw.must(t, 200, "POST", "/api/admin/move-expected", mira, map[string]any{"origin": old.origin})
	// One waiting link per address: entering it again keeps the same one.
	if again := nieuw.must(t, 200, "POST", "/api/admin/move-expected", mira, map[string]any{"origin": old.origin}); fmt.Sprint(again["id"]) != fmt.Sprint(e["id"]) {
		t.Fatalf("one waiting link per address: %v %v", e, again)
	}
	old.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", sanne, nil)
	if snd := old.waitSend(t, sanne, move); snd["state"] != "sent" {
		t.Fatalf("sent: %v", snd)
	}
	nieuw.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-expected/%v/receive", e["id"]), mira, map[string]any{"code": code})
	old.must(t, 200, "POST", "/api/admin/moves/"+move+"/abort", sanne, nil)
	old.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", sanne, nil)
	if snd := old.waitSend(t, sanne, move); snd["state"] != "sent" {
		t.Fatalf("the afbreking sent: %v", snd)
	}
	inbox := nieuw.adminMove(t, mira, move)["inbox"].([]any)
	if len(inbox) != 1 || inbox[0].(map[string]any)["kind"] != "afbreking" {
		t.Fatalf("the afbreking waits for the new admin: %v", inbox)
	}
	if r := nieuw.must(t, 200, "POST", "/api/admin/moves/"+move+"/inbox/afbreking", mira, nil); r["state"] != store.MoveDropped {
		t.Fatalf("dropped: %v", r)
	}

	// 2. The file route: no link on the new side; the old one sends nothing there.
	move = ask()
	code = old.adminMove(t, sanne, move)["code"].(string)
	c, raw := nieuw.do(t, "PUT", "/api/admin/moves/upload", mira, bytes.NewReader(old.file(t, sanne, move, "bundle.zip")), "application/zip")
	if c != 200 {
		t.Fatalf("upload %d %s", c, raw)
	}
	var up struct{ Upload string }
	check(t, json.Unmarshal(raw, &up))
	nieuw.must(t, 200, "POST", "/api/admin/moves/receive", mira, map[string]any{"upload": up.Upload, "offer": string(old.file(t, sanne, move, "verhuisbrief.json")), "code": code})
	// The new admin declines, then links this move to send the weigering back.
	dec := nieuw.must(t, 200, "POST", "/api/admin/moves/"+move+"/decline", mira, map[string]any{"reason": "wrong"})
	if c, v := nieuw.call(t, "POST", "/api/admin/moves/"+move+"/link", mira, map[string]any{"origin": "http://localhost:1"}); c != 400 || v["wrong_origin"] != true {
		t.Fatalf("only the old server of this move: %d %v", c, v)
	}
	nieuw.must(t, 200, "POST", "/api/admin/moves/"+move+"/link", mira, map[string]any{"origin": old.origin})
	nieuw.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", mira, nil)
	if snd := nieuw.waitSend(t, mira, move); snd["state"] != "failed" || snd["error"] != "not_expected" {
		t.Fatalf("the old admin has no link for this move yet: %v", snd)
	}
	old.must(t, 200, "POST", "/api/admin/moves/"+move+"/link", sanne, map[string]any{"origin": nieuw.origin})
	nieuw.must(t, 202, "POST", "/api/admin/moves/"+move+"/send", mira, nil)
	if snd := nieuw.waitSend(t, mira, move); snd["state"] != "sent" {
		t.Fatalf("the weigering sent on the new tap: %v", snd)
	}
	inbox = old.adminMove(t, sanne, move)["inbox"].([]any)
	if len(inbox) != 1 || inbox[0].(map[string]any)["kind"] != "weigering" || inbox[0].(map[string]any)["needs_code"] != true {
		t.Fatalf("the weigering waits for its code: %v", inbox)
	}
	old.must(t, 200, "POST", "/api/admin/moves/"+move+"/inbox/weigering", sanne, map[string]any{"code": dec["code"]})
	if st, _ := old.status(t, b.ws); st != store.BandActive {
		t.Fatalf("declined: writable again: %s", st)
	}

	// 3. Removing a link: nothing is taken from that key for the move any more.
	move = ask()
	old.must(t, 200, "POST", "/api/admin/moves/"+move+"/link", sanne, map[string]any{"origin": nieuw.origin})
	old.must(t, 200, "DELETE", "/api/admin/moves/"+move+"/link", sanne, nil)
	if old.adminMove(t, sanne, move)["direct"] != nil {
		t.Fatal("the link is gone")
	}
	if c, _ := old.signed(t, serverKey(t, nieuw), "/api/fed/move/"+move+"/weigering", []byte(`{}`)); c != 401 {
		t.Fatalf("no link, no key: %d", c)
	}
	e = nieuw.must(t, 200, "POST", "/api/admin/move-expected", mira, map[string]any{"origin": old.origin})
	nieuw.must(t, 200, "DELETE", fmt.Sprintf("/api/admin/move-expected/%v", e["id"]), mira, nil)
	if nieuw.expected(t, mira, old.origin) != nil {
		t.Fatal("Niet meer verwachten: the waiting link is gone")
	}
}

func b64(b []byte) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.Encode(b)
	return strings.Trim(strings.TrimSpace(buf.String()), `"`)
}

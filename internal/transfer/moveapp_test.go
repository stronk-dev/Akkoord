package transfer

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Verhuizen in the app (V15, product/V09/design.md §10): two isolated
// servers, each with its own database, folders, key and loopback origin.
// The lids ask and confirm in Band → Instellingen, the admins act in
// Beheer, and the only things that pass between the servers are the files
// the test carries and the codes people read out, plus the one key check an
// admin taps (rule 5).

type appSide struct {
	root, origin string
	st           *store.Store
	srv          *httptest.Server
	fedHits      atomic.Int64 // requests to /api/fed/ (V16: the direct hand-off)
}

func newAppSide(t *testing.T) *appSide {
	t.Helper()
	root, st := instance(t)
	sd := &appSide{root: root, st: st}
	sd.srv = httptest.NewUnstartedServer(nil)
	sd.origin = "http://" + sd.srv.Listener.Addr().String()
	h := server.New(st.DB, server.WithPublicURL(sd.origin),
		server.WithMoves(NewAppMoves(filepath.Join(root, "akkoord.db"), "", ""), filepath.Join(root, "moves")))
	sd.srv.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/fed/") {
			sd.fedHits.Add(1)
		}
		h.ServeHTTP(w, r)
	})
	sd.srv.Start()
	t.Cleanup(func() {
		sd.srv.Close()
		if c, ok := h.(interface{ Close() }); ok {
			c.Close()
		}
	})
	return sd
}

// person joins band ws as a lid (a setup link) and returns the session.
func (sd *appSide) person(t *testing.T, ws int64, name string) string {
	t.Helper()
	tok, err := sd.st.CreateSetup(t.Context(), ws, time.Hour)
	check(t, err)
	session, _, _, err := sd.st.Join(t.Context(), tok, name, 0, true)
	check(t, err)
	return session
}

// admin: someone who runs this server, in a band of their own.
func (sd *appSide) admin(t *testing.T, name string) string {
	t.Helper()
	ws, err := sd.st.CreateWorkspace(t.Context(), "Beheer "+name)
	check(t, err)
	session := sd.person(t, ws, name)
	me, err := sd.st.SessionMember(t.Context(), session)
	check(t, err)
	_, err = sd.st.DB.Exec(`UPDATE accounts SET admin_at = unixepoch() WHERE id = ?`, me.Account)
	check(t, err)
	return session
}

func (sd *appSide) do(t *testing.T, method, path, session string, body io.Reader, ctype string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequest(method, sd.srv.URL+path, body)
	check(t, err)
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("Accept", "application/json")
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	if session != "" {
		req.AddCookie(&http.Cookie{Name: "ak_s", Value: session})
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	check(t, err)
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, raw
}

func (sd *appSide) call(t *testing.T, method, path, session string, body any) (int, map[string]any) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	code, raw := sd.do(t, method, path, session, rd, "application/json")
	var v map[string]any
	json.Unmarshal(raw, &v)
	if v == nil {
		v = map[string]any{"_raw": string(raw)}
	}
	return code, v
}

func (sd *appSide) must(t *testing.T, want int, method, path, session string, body any) map[string]any {
	t.Helper()
	code, v := sd.call(t, method, path, session, body)
	if code != want {
		t.Fatalf("%s %s: %d %v (want %d)", method, path, code, v, want)
	}
	return v
}

func (sd *appSide) status(t *testing.T, ws int64) (state, reason string) {
	t.Helper()
	sd.st.DB.QueryRow(`SELECT status, status_reason FROM workspaces WHERE id = ?`, ws).Scan(&state, &reason)
	return
}

// adminMove is the admin's view of one move.
func (sd *appSide) adminMove(t *testing.T, admin, move string) map[string]any {
	t.Helper()
	v := sd.must(t, 200, "GET", "/api/admin/moves", admin, nil)
	for _, x := range v["moves"].([]any) {
		m := x.(map[string]any)
		if m["move"] == move {
			return m
		}
	}
	t.Fatalf("move %s not in Beheer: %v", move, v)
	return nil
}

func (sd *appSide) file(t *testing.T, admin, move, name string) []byte {
	t.Helper()
	code, raw := sd.do(t, "GET", "/api/admin/moves/"+move+"/files/"+name, admin, nil, "")
	if code != 200 {
		t.Fatalf("file %s: %d %s", name, code, raw)
	}
	return raw
}

// lantaarns: De Lantaarns on the old server, with two lids, a song with a
// revision and two shared links.
type lantaarns struct {
	ws             int64
	slug           string
	ruben, fenna   string
	invaller       string
	song, rev      int64
	share, lesbrief string
}

func newLantaarns(t *testing.T, sd *appSide) lantaarns {
	t.Helper()
	ctx := t.Context()
	var b lantaarns
	var err error
	b.ws, err = sd.st.CreateWorkspace(ctx, "De Lantaarns")
	check(t, err)
	check(t, sd.st.DB.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, b.ws).Scan(&b.slug))
	b.ruben = sd.person(t, b.ws, "Ruben")
	b.fenna = sd.person(t, b.ws, "Fenna")
	ruben, err := sd.st.SessionMember(ctx, b.ruben)
	check(t, err)
	b.invaller = sd.person(t, b.ws, "Jules")
	jules, err := sd.st.SessionMember(ctx, b.invaller)
	check(t, err)
	_, err = sd.st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, jules.ID)
	check(t, err)
	doc, err := sd.st.CreateSong(ctx, b.ws, ruben.ID, "Title: Lantaarnlicht\n\n[Couplet]\nG C\nhet licht gaat aan\n")
	check(t, err)
	b.song, b.rev = doc.ID, doc.Rev
	link, err := sd.st.CreateShareLink(ctx, store.ShareLink{WorkspaceID: b.ws, Kind: "song", TargetID: b.song, Rights: "public-scat"}, ruben.ID)
	check(t, err)
	b.share = link.Token
	set, err := sd.st.CreateSetlist(ctx, b.ws, "Les", []byte(`{"slots":[]}`))
	check(t, err)
	tok, _, err := sd.st.NewLessonBrief(ctx, ruben, store.LessonBrief{Setlist: set.ID, Times: "di 19:00", Expires: time.Now().Add(30 * 24 * time.Hour).Unix()}, false)
	check(t, err)
	b.lesbrief = tok
	return b
}

func band(slug, path string) string { return "/api/b/" + slug + path }

func TestMoveInTheApp(t *testing.T) {
	old, nieuw := newAppSide(t), newAppSide(t)
	sanne, mira := old.admin(t, "Sanne"), nieuw.admin(t, "Mira")
	b := newLantaarns(t, old)
	at := time.Now().Add(48 * time.Hour).Unix()

	// M1: only a lid asks; never this server; the second lid confirms.
	old.must(t, 403, "POST", band(b.slug, "/band/verhuizen"), b.invaller, map[string]any{"target": nieuw.origin, "at": at})
	old.must(t, 400, "POST", band(b.slug, "/band/verhuizen"), b.ruben, map[string]any{"target": old.origin, "at": at})
	before := old.must(t, 200, "GET", band(b.slug, "/band/verhuizen"), b.ruben, nil)
	if p, ok := before["preview"].(map[string]any); !ok || p["go"].(map[string]any)["songs"].(float64) != 1 {
		t.Fatalf("the lids see what travels: %v", before)
	}
	asked := old.must(t, 200, "POST", band(b.slug, "/band/verhuizen"), b.ruben, map[string]any{"target": strings.TrimPrefix(nieuw.origin, "http://"), "at": at, "public_redirect": true})
	if q := asked["request"].(map[string]any); q["state"] != store.MoveAsked {
		t.Fatalf("with two lids the request waits for the second: %v", q)
	}
	if q := asked["request"].(map[string]any); q["target"] != nieuw.origin {
		t.Fatalf("a loopback host typed bare is not an https origin: %v", q["target"])
	}
	old.must(t, 403, "POST", band(b.slug, "/band/verhuizen/akkoord"), b.ruben, nil) // the second lid is another lid
	old.must(t, 409, "POST", band(b.slug, "/band/verhuizen"), b.fenna, map[string]any{"target": nieuw.origin, "at": at})
	agreed := old.must(t, 200, "POST", band(b.slug, "/band/verhuizen/akkoord"), b.fenna, nil)
	q := agreed["request"].(map[string]any)
	if q["state"] != store.MoveAgreed || q["lids_agreed"].(float64) != 2 {
		t.Fatalf("agreed: %v", q)
	}
	reqID := int64(q["id"].(float64))
	// M2: every member sees the planned move; the band still takes changes.
	if me := old.must(t, 200, "GET", band(b.slug, "/me"), b.invaller, nil); me["move_planned"] == nil {
		t.Fatalf("the bar before the move: %v", me)
	}
	if st, _ := old.status(t, b.ws); st != store.BandActive {
		t.Fatalf("before the moment the band is writable: %s", st)
	}

	// The admin checks the new server's key (one GET, rule 5) and fences now.
	key := old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/key", reqID), sanne, nil)
	nk, err := (&fed.Keys{DB: nieuw.st.DB}).Current(t.Context())
	check(t, err)
	if key["key"] != nk.ID {
		t.Fatalf("key check: %v, want %s", key, nk.ID)
	}
	old.must(t, 404, "GET", "/api/admin/moves", b.ruben, nil) // Beheer is the admin's
	ap := old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/approve", reqID), sanne, map[string]any{"now": true})
	q = ap["request"].(map[string]any)
	if q["state"] != store.MoveReqFence || q["move"] == "" {
		t.Fatalf("approved now: fenced and packed: %v", q)
	}
	move := q["move"].(string)
	if st, reason := old.status(t, b.ws); st != store.BandReadonly || reason != store.ReasonMove {
		t.Fatalf("fenced: %s %s", st, reason)
	}
	old.must(t, 403, "PUT", band(b.slug, fmt.Sprintf("/songs/%d", b.song)), b.ruben, map[string]any{"body": "Title: Lantaarnlicht\n\nnieuw\n", "base": b.rev})
	am := old.adminMove(t, sanne, move)
	lidView := old.must(t, 200, "GET", band(b.slug, "/band/verhuizen"), b.ruben, nil)["move"].(map[string]any)
	if am["code"] == "" || am["code"] != lidView["code"] || lidView["code_kind"] != "verhuiscode" {
		t.Fatalf("the lid reads the admin's verhuiscode: admin %v, lid %v", am["code"], lidView)
	}
	verhuiscode := am["code"].(string)
	bundle := old.file(t, sanne, move, "bundle.zip")
	offer := old.file(t, sanne, move, "verhuisbrief.json")
	var sf statementFile
	check(t, json.Unmarshal(offer, &sf))
	stmt, _ := base64.StdEncoding.DecodeString(sf.Statement)
	var ost offerStatement
	check(t, json.Unmarshal(stmt, &ost))
	if ost.TargetKey != nk.ID || ost.LidsAgreed != 2 {
		t.Fatalf("the offer pins the checked key and counts the lids: %+v", ost)
	}

	// M5: the new admin uploads, a wrong code changes nothing, the right one receives.
	code, raw := nieuw.do(t, "PUT", "/api/admin/moves/upload", mira, bytes.NewReader(bundle), "application/zip")
	if code != 200 {
		t.Fatalf("upload: %d %s", code, raw)
	}
	var up struct{ Upload string }
	check(t, json.Unmarshal(raw, &up))
	counts := tableCounts(t, nieuw.st.DB)
	nieuw.must(t, 409, "POST", "/api/admin/moves/receive", mira, map[string]any{"upload": up.Upload, "offer": string(offer), "code": "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA"})
	if d := diffCounts(counts, tableCounts(t, nieuw.st.DB)); len(d) > 0 {
		t.Fatalf("a wrong code changed %v", d)
	}
	okey := nieuw.must(t, 200, "POST", "/api/admin/moves/key", mira, map[string]any{"offer": string(offer)})
	if okey["match"] != true {
		t.Fatalf("the old server's key matches the offer: %v", okey)
	}
	rc := nieuw.must(t, 200, "POST", "/api/admin/moves/receive", mira, map[string]any{"upload": up.Upload, "offer": string(offer), "code": strings.ToLower(verhuiscode)})
	target := int64(rc["workspace"].(float64))
	var rubenSeat int64
	for _, s := range rc["seats"].([]any) {
		if s.(map[string]any)["name"] == "Ruben" {
			rubenSeat = int64(s.(map[string]any)["id"].(float64))
		}
	}
	link := nieuw.must(t, 200, "POST", fmt.Sprintf("/api/admin/moves/%s/seats/%d", move, rubenSeat), mira, nil)
	tok := strings.TrimPrefix(link["path"].(string), "/i/")
	rubenNew, _, _, err := nieuw.st.Join(t.Context(), tok, "", 0, true)
	check(t, err)
	var newSlug string
	check(t, nieuw.st.DB.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, target).Scan(&newSlug))
	view := nieuw.must(t, 200, "GET", band(newSlug, "/band/verhuizen"), rubenNew, nil)["move"].(map[string]any)
	if view["role"] != "target" || view["state"] != store.MoveReceived || view["peer_origin"] != old.origin {
		t.Fatalf("received: %v", view)
	}

	// M6–M7: Klopt, hier verder; the lid reads the ontvangstcode.
	ok := nieuw.must(t, 200, "POST", band(newSlug, "/band/verhuizen/klopt"), rubenNew, nil)
	ontvangstcode := ok["code"].(string)
	if ontvangstcode == "" || ok["code_kind"] != "ontvangstcode" || nieuw.adminMove(t, mira, move)["code"] != ontvangstcode {
		t.Fatalf("klopt: %v", ok)
	}
	receipt := nieuw.file(t, mira, move, "ontvangstbewijs.json")

	// M8: the old admin loads the receipt; a wrong code changes nothing.
	old.must(t, 409, "POST", "/api/admin/moves/statement", sanne, map[string]any{"file": string(receipt), "code": verhuiscode})
	rel := old.must(t, 200, "POST", "/api/admin/moves/statement", sanne, map[string]any{"file": string(receipt), "code": ontvangstcode})
	if rel["state"] != store.MoveReleased {
		t.Fatalf("release: %v", rel)
	}
	if r, _ := old.st.MoveRequestByID(t.Context(), reqID); r.State != store.MoveReqDone {
		t.Fatalf("the request is done: %s", r.State)
	}
	if _, err := os.Stat(filepath.Join(old.root, "moves", fmt.Sprintf("req-%d", reqID))); !os.IsNotExist(err) {
		t.Fatalf("the packed bundle is removed after the release: %v", err)
	}
	code, gone := old.call(t, "GET", band(b.slug, fmt.Sprintf("/songs/%d?base=%d", b.song, b.rev)), b.ruben, nil)
	mv, _ := gone["moved"].(map[string]any)
	if code != 410 || mv["target"] != nieuw.origin || mv["song"] == nil || mv["base"] == nil {
		t.Fatalf("a former member's device is told where the band went: %d %v", code, gone)
	}
	// Old secret links: a calm page, never the new server on a lesbrief.
	code, page := old.do(t, "GET", "/lesbrief/"+b.lesbrief, "", nil, "")
	if code != 410 || !strings.Contains(string(page), "docent") || strings.Contains(string(page), nieuw.origin) || strings.Contains(string(page), strings.TrimPrefix(nieuw.origin, "http://")) {
		t.Fatalf("old lesbrief: %d %s", code, page)
	}
	code, page = old.do(t, "GET", "/api/s/"+b.share, "", nil, "")
	if code != 410 || !strings.Contains(string(page), "vraag de band om een nieuwe") {
		t.Fatalf("old share link: %d %s", code, page)
	}

	// M9: the new admin loads the vrijgave: the band lives here.
	vrijgave := old.file(t, sanne, move, "vrijgave.json")
	home := nieuw.must(t, 200, "POST", "/api/admin/moves/statement", mira, map[string]any{"file": string(vrijgave)})
	if home["state"] != store.MoveHome {
		t.Fatalf("settle: %v", home)
	}
	if st, _ := nieuw.status(t, target); st != store.BandActive {
		t.Fatalf("writable at home: %s", st)
	}
	h := nieuw.must(t, 200, "GET", band(newSlug, "/band/verhuizen"), rubenNew, nil)
	if h["intents"].(float64) != 2 {
		t.Fatalf("two links to make again: %v", h)
	}

	// Opnieuw delen: one tap per old link, a new token; the old token grants nothing here.
	nieuw.must(t, 404, "GET", "/api/s/"+b.share, "", nil)
	list := nieuw.must(t, 200, "GET", band(newSlug, "/band/opnieuw-delen"), rubenNew, nil)["intents"].([]any)
	made := map[string]string{}
	for _, x := range list {
		in := x.(map[string]any)
		r := nieuw.must(t, 201, "POST", band(newSlug, fmt.Sprintf("/band/opnieuw-delen/%.0f", in["id"])), rubenNew, nil)
		made[in["kind"].(string)] = r["path"].(string)
	}
	if !strings.HasPrefix(made["song"], "/s/") || !strings.HasPrefix(made["lesbrief"], "/lesbrief/") {
		t.Fatalf("re-shared: %v", made)
	}
	if code, v := nieuw.call(t, "GET", "/api/s/"+strings.TrimPrefix(made["song"], "/s/"), "", nil); code != 200 || strings.Contains(fmt.Sprint(v), "het licht gaat aan") {
		t.Fatalf("the new scat link works and carries no lyrics: %d %v", code, v)
	}
	if code, _ := nieuw.do(t, "GET", made["lesbrief"], "", nil, ""); code != 200 {
		t.Fatalf("the new lesbrief works: %d", code)
	}
	if n := nieuw.st.ShareIntentCount(t.Context(), target); n != 0 {
		t.Fatalf("intents used up: %d", n)
	}
}

func TestMoveInTheAppDeclineStopWipe(t *testing.T) {
	old, nieuw := newAppSide(t), newAppSide(t)
	sanne, mira := old.admin(t, "Sanne"), nieuw.admin(t, "Mira")
	b := newLantaarns(t, old)
	at := time.Now().Unix()
	ask := func() (int64, string, []byte, []byte, string) {
		t.Helper()
		old.must(t, 200, "POST", band(b.slug, "/band/verhuizen"), b.ruben, map[string]any{"target": nieuw.origin, "at": at, "wipe_now": true})
		q := old.must(t, 200, "POST", band(b.slug, "/band/verhuizen/akkoord"), b.fenna, nil)["request"].(map[string]any)
		id := int64(q["id"].(float64))
		q = old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/approve", id), sanne, map[string]any{"now": true})["request"].(map[string]any)
		move := q["move"].(string)
		return id, move, old.file(t, sanne, move, "bundle.zip"), old.file(t, sanne, move, "verhuisbrief.json"), old.adminMove(t, sanne, move)["code"].(string)
	}
	receive := func(move string, bundle, offer []byte, code string) (int64, string, string) {
		t.Helper()
		c, raw := nieuw.do(t, "PUT", "/api/admin/moves/upload", mira, bytes.NewReader(bundle), "application/zip")
		if c != 200 {
			t.Fatalf("upload %d %s", c, raw)
		}
		var up struct{ Upload string }
		check(t, json.Unmarshal(raw, &up))
		rc := nieuw.must(t, 200, "POST", "/api/admin/moves/receive", mira, map[string]any{"upload": up.Upload, "offer": string(offer), "code": code})
		ws := int64(rc["workspace"].(float64))
		seat := int64(rc["seats"].([]any)[0].(map[string]any)["id"].(float64))
		link := nieuw.must(t, 200, "POST", fmt.Sprintf("/api/admin/moves/%s/seats/%d", move, seat), mira, nil)
		session, _, _, err := nieuw.st.Join(t.Context(), strings.TrimPrefix(link["path"].(string), "/i/"), "", 0, true)
		check(t, err)
		var slug string
		check(t, nieuw.st.DB.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, ws).Scan(&slug))
		return ws, slug, session
	}

	// Klopt niet: the copy goes, the weigering and its code take the band back.
	id, move, bundle, offer, code := ask()
	ws, slug, lid := receive(move, bundle, offer, code)
	nieuw.must(t, 400, "POST", band(slug, "/band/verhuizen/klopt-niet"), lid, map[string]any{"reason": "expired"})
	nieuw.must(t, 200, "POST", band(slug, "/band/verhuizen/klopt-niet"), lid, map[string]any{"reason": "incomplete", "line": "De opnames van november ontbreken"})
	var n int
	nieuw.st.DB.QueryRow(`SELECT count(*) FROM workspaces WHERE id = ?`, ws).Scan(&n)
	if n != 0 {
		t.Fatal("the declined copy is deleted")
	}
	dm := nieuw.adminMove(t, mira, move)
	weigering := nieuw.file(t, mira, move, "weigering.json")
	old.must(t, 409, "POST", "/api/admin/moves/statement", sanne, map[string]any{"file": string(weigering), "code": code})
	old.must(t, 200, "POST", "/api/admin/moves/statement", sanne, map[string]any{"file": string(weigering), "code": dm["code"]})
	if st, _ := old.status(t, b.ws); st != store.BandActive {
		t.Fatalf("declined: the band is writable on the old server again: %s", st)
	}
	if r, _ := old.st.MoveRequestByID(t.Context(), id); r.State != store.MoveCanceled {
		t.Fatalf("the request ended: %s", r.State)
	}

	// A lid asks to stop after the fence; the admin stops it.
	_, move, _, _, _ = ask()
	stop := old.must(t, 200, "DELETE", band(b.slug, "/band/verhuizen"), b.fenna, nil)
	if stop["stop_asked"] != true || old.adminMove(t, sanne, move)["request"].(map[string]any)["stop_asked_name"] != "Fenna" {
		t.Fatalf("stop asked: %v", stop)
	}
	old.must(t, 200, "POST", "/api/admin/moves/"+move+"/abort", sanne, nil)
	if st, _ := old.status(t, b.ws); st != store.BandActive {
		t.Fatalf("stopped: writable again: %s", st)
	}
	if len(old.file(t, sanne, move, "afbreking.json")) == 0 {
		t.Fatal("the afbreking is there to send")
	}

	// Meteen wissen: the old server deletes the band at the release.
	_, move, bundle, offer, code = ask()
	_, slug, lid = receive(move, bundle, offer, code)
	ontvangst := nieuw.must(t, 200, "POST", band(slug, "/band/verhuizen/klopt"), lid, nil)["code"].(string)
	old.must(t, 200, "POST", "/api/admin/moves/statement", sanne, map[string]any{"file": string(nieuw.file(t, mira, move, "ontvangstbewijs.json")), "code": ontvangst})
	old.st.DB.QueryRow(`SELECT count(*) FROM workspaces WHERE id = ?`, b.ws).Scan(&n)
	if n != 0 {
		t.Fatal("ticked Meteen wissen: the band's rows are gone at the release")
	}
	// The former member is still told where the band went.
	if code, v := old.call(t, "GET", band(b.slug, "/songs"), b.ruben, nil); code != 410 || v["moved"] == nil {
		t.Fatalf("after the wipe: %d %v", code, v)
	}
}

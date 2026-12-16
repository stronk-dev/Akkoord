package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/store"
)

func noRedirect() *http.Client {
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func getWellKnown(t *testing.T, url string) fed.Document {
	t.Helper()
	res, err := http.Get(url + fed.WellKnownPath)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("well-known: %d %s", res.StatusCode, res.Header.Get("Content-Type"))
	}
	var d fed.Document
	json.NewDecoder(res.Body).Decode(&d)
	return d
}

// /.well-known/akkoord: off by default, with the key and version; the
// admin's settings turn it on and fill in the operator; rotation publishes
// the new key next to the old one with a verifiable succession.
func TestWellKnownAndFedSettings(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	d := getWellKnown(t, ts.URL)
	if d.Software != "akkoord" || d.Federation != "off" || d.Register || len(d.Keys) != 1 || d.Protocols[0] != fed.Protocol ||
		d.ProtocolVersion != fed.ProtocolVersion || d.MinPeerProtocol != fed.MinPeerProtocol || d.Version == "" {
		t.Fatalf("default well-known: %+v", d)
	}
	// While off, nothing else federation-shaped exists.
	for _, p := range []string{fed.WellKnownPath + "/moved/x", "/fed/v1/directory"} {
		res, _ := http.Get(ts.URL + p)
		res.Body.Close()
		if res.StatusCode != 404 {
			t.Errorf("GET %s = %d while off", p, res.StatusCode)
		}
	}

	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	want(t, b.do("GET", "/api/admin/federation", nil, nil), 404)
	want(t, b.do("PUT", "/api/admin/federation", map[string]any{"on": true}, nil), 404)

	set := map[string]any{"on": true, "register_mode": false, "register_urls": []string{"https://register.example/"}, "extra_peers": []string{"peer.example"},
		"blocked_servers": []string{"https://evil.example"}, "operator_name": "Marco", "operator_contact": "beheer@example.org"}
	want(t, a.do("PUT", "/api/admin/federation", set, nil), 204)
	var got struct {
		Settings fed.Settings
		Keys     []struct{ ID, Fingerprint string }
		Origin   string
	}
	want(t, a.do("GET", "/api/admin/federation", nil, &got), 200)
	if !got.Settings.On || got.Settings.RegisterURLs[0] != "https://register.example" || got.Settings.OperatorContact != "beheer@example.org" || len(got.Keys) != 1 || got.Origin != ts.URL {
		t.Fatalf("settings: %+v", got)
	}
	want(t, a.do("PUT", "/api/admin/federation", map[string]any{"on": true, "extra_peers": []string{"ftp://x"}}, nil), 400)
	if d = getWellKnown(t, ts.URL); d.Federation != "on" || d.Operator.Name != "Marco" || d.Operator.Contact != "beheer@example.org" {
		t.Fatalf("on: %+v", d)
	}

	old := d.Keys[0]
	want(t, a.do("POST", "/api/admin/federation/rotate", nil, nil), 204)
	d = getWellKnown(t, ts.URL)
	if len(d.Keys) != 2 || d.Keys[1].ID != old.ID || d.Keys[1].Retired == "" || d.Keys[0].Succession == "" {
		t.Fatalf("after rotation: %+v", d.Keys)
	}
	oldPub, _ := d.Key(old.ID, time.Now())
	if s, err := fed.VerifySuccession(oldPub, d.Keys[0].Succession, d.Keys[0].SuccessionSig); err != nil || s.New != d.Keys[0].ID {
		t.Fatalf("succession: %v", err)
	}
	var log []store.LogEntry
	want(t, a.do("GET", "/api/admin/log", nil, &log), 200)
	if len(log) < 2 || log[0].Action != "key_rotate" || log[1].Action != "federation" {
		t.Fatalf("log: %+v", log)
	}
}

// Global names: band@domain from the slug and the public URL.
func TestBandHandle(t *testing.T) {
	ts, st := setupWith(t, WithPublicURL("https://Akkoord.Example/"))
	ws, _ := st.CreateWorkspace(context.Background(), "De Wolven")
	a := joined(t, ts, st, ws, "Anna")
	var mv struct{ Handle string }
	want(t, a.do("GET", "/api/band/move", nil, &mv), 200)
	if mv.Handle != "de-wolven@akkoord.example" {
		t.Fatal(mv.Handle)
	}
}

type fedSong struct {
	ID  int64 `json:"id"`
	Rev int64 `json:"rev"`
}

// bandWithHistory makes a band on st with songs, several revisions each,
// a sheet linked to a song, a setlist and a scat share link.
func bandWithHistory(t *testing.T, ts *httptest.Server, st *store.Store) (int64, *client, []fedSong, string) {
	t.Helper()
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	var songs []fedSong
	for i, title := range []string{"Zon", "Maan", "Sterren"} {
		var s fedSong
		want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: " + title + "\n\n[Couplet]\nC\nla la"}, &s), 201)
		for j, who := range []*client{b, a, b} {
			var out fedSong
			body := "Title: " + title + "\nKey: G\n\n[Couplet]\n" + []string{"G", "Am", "D"}[j] + "\nla la " + itoa(int64(i*10+j))
			want(t, who.do("PUT", "/api/songs/"+itoa(s.ID), map[string]any{"body": body, "base": s.Rev, "checkpoint": true}, &out), 200)
			s.Rev = out.Rev
		}
		songs = append(songs, s)
	}
	want(t, a.do("POST", "/api/songs/"+itoa(songs[0].ID)+"/sheet", map[string]any{"name": "", "chords": []any{grip("G")}}, nil), 201)
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Najaar", "items": []any{map[string]any{"song": songs[2].ID}, map[string]any{"break": true}, map[string]any{"song": songs[0].ID}}}, nil), 201)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/songs/"+itoa(songs[1].ID)+"/share", map[string]any{}, &link), 200)
	return ws, a, songs, link.Token
}

func download(t *testing.T, c *client, path string) (int, []byte) {
	t.Helper()
	req, _ := http.NewRequest("GET", c.url+path, nil)
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b
}

func importBundle(t *testing.T, c *client, data []byte, out any) int {
	t.Helper()
	req, _ := http.NewRequest("POST", c.url+"/api/admin/import", bytes.NewReader(data))
	req.Header.Set("Content-Type", "application/zip")
	req.Header.Set("X-Akkoord", "1")
	res, err := c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

// rezip rewrites one file of a bundle.
func rezip(t *testing.T, data []byte, name string, edit func([]byte) []byte) []byte {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, f := range z.File {
		rc, _ := f.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		if f.Name == name {
			b = edit(b)
		}
		fw, _ := w.Create(f.Name)
		fw.Write(b)
	}
	w.Close()
	return buf.Bytes()
}

type revRow struct {
	Title, Body string
	Author      string
	Parent      bool
}

func history(t *testing.T, st *store.Store, ws int64) []revRow {
	t.Helper()
	rows, err := st.DB.Query(`SELECT s.title, r.body, coalesce(m.display_name, ''), r.parent_id IS NOT NULL FROM revisions r JOIN songs s ON s.id = r.song_id
 LEFT JOIN members m ON m.id = r.author_id WHERE s.workspace_id = ? ORDER BY s.created_at, s.id, r.id`, ws)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []revRow
	for rows.Next() {
		var r revRow
		rows.Scan(&r.Title, &r.Body, &r.Author, &r.Parent)
		out = append(out, r)
	}
	return out
}

// The move: a lid on A downloads the signed bundle; tampering is caught;
// an admin on B imports it into a band with the same songs and revisions
// (authors, parents, heads), the sheet, the setlist and the share link;
// the start link brings the band in. Then A's "Verhuisd naar" record makes
// old links redirect to B for a year, and members on A get the notice.
func TestBandMove(t *testing.T) {
	skip, tick := skipClock()
	tsA, stA := setupWith(t, skip)
	tsB, stB := setupWith(t)
	ctx := context.Background()
	wsA, a, songs, shareTok := bandWithHistory(t, tsA, stA)

	// Only lids download the bundle (it carries every song text).
	aanhang := joined(t, tsA, stA, wsA, "Cor")
	stA.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Cor'`)
	if code, _ := download(t, aanhang, "/api/band/move/bundle"); code != 403 {
		t.Fatalf("aanhang bundle: %d", code)
	}
	code, data := download(t, a, "/api/band/move/bundle")
	if code != 200 || len(data) < 100 {
		t.Fatalf("bundle: %d", code)
	}
	man, _, bundle, err := readBundle(data)
	if err != nil || man.Band != "wolven@"+fed.HostOf(tsA.URL) || man.From != tsA.URL || len(bundle.Songs) != 3 || len(bundle.Songs[0].Revisions) != 4 {
		t.Fatalf("bundle: %v %+v", err, man)
	}
	// The manifest's key is A's published key.
	if d := getWellKnown(t, tsA.URL); d.Keys[0].ID != man.Key.ID {
		t.Fatal("bundle not signed with the published key")
	}
	// Nothing about accounts or credentials travels.
	for _, leak := range []string{"account", "recovery", "passkey", "password", "session", "hash\":\"\""} {
		if strings.Contains(strings.ToLower(string(mustBand(t, data))), leak) {
			t.Errorf("band.json mentions %q", leak)
		}
	}

	// B: an admin.
	wsAdm, _ := stB.CreateWorkspace(ctx, "Beheer")
	adm := joined(t, tsB, stB, wsAdm, "Beheerder")
	makeAdmin(t, stB, adm)
	other := joined(t, tsB, stB, wsAdm, "Iemand")
	if importBundle(t, other, data, nil) != 404 {
		t.Fatal("non-admin import")
	}

	// Tampering: a changed band.json, a changed manifest, a foreign signature.
	var bad map[string]any
	if code := importBundle(t, adm, rezip(t, data, "band.json", func(b []byte) []byte { return bytes.Replace(b, []byte("la la"), []byte("lo lo"), 1) }), &bad); code != 400 || bad["signature"] != false {
		t.Fatalf("tampered band.json: %d %v", code, bad)
	}
	if code := importBundle(t, adm, rezip(t, data, "manifest.json", func(b []byte) []byte { return bytes.Replace(b, []byte(`"Wolven"`), []byte(`"Wolfjes"`), 1) }), &bad); code != 400 || bad["signature"] != false {
		t.Fatalf("tampered manifest: %d %v", code, bad)
	}
	if code := importBundle(t, adm, rezip(t, data, "manifest.sig", func(b []byte) []byte { return []byte(strings.Repeat("A", len(b)-2) + "==") }), &bad); code != 400 {
		t.Fatalf("bad signature: %d", code)
	}
	if code := importBundle(t, adm, []byte("not a zip"), nil); code != 400 {
		t.Fatalf("not a zip: %d", code)
	}
	// Importing on the server it came from is refused.
	admA := joined(t, tsA, stA, wsA, "BeheerA")
	makeAdmin(t, stA, admA)
	if code := importBundle(t, admA, data, nil); code != 400 {
		t.Fatalf("import on the old server: %d", code)
	}

	var imp struct {
		Band    store.ImportedBand
		Link    string
		Address string
		From    string
	}
	if code := importBundle(t, adm, data, &imp); code != 201 || imp.Band.Slug != "wolven" || imp.Band.Songs != 3 || imp.From != man.Band || !strings.HasPrefix(imp.Link, tsB.URL+"/i/") {
		t.Fatalf("import: %d %+v", code, imp)
	}
	if code := importBundle(t, adm, data, nil); code != 409 {
		t.Fatalf("second import: %d", code)
	}

	// Same songs and revisions: bodies, order, authors, parents.
	ha, hb := history(t, stA, wsA), history(t, stB, imp.Band.ID)
	if len(ha) != 12 || len(ha) != len(hb) {
		t.Fatalf("revisions: A %d, B %d", len(ha), len(hb))
	}
	for i := range ha {
		if ha[i] != hb[i] {
			t.Fatalf("revision %d: A %+v, B %+v", i, ha[i], hb[i])
		}
	}
	var heads int
	stB.DB.QueryRow(`SELECT count(*) FROM songs s JOIN revisions r ON r.id = s.head_revision_id WHERE s.workspace_id = ? AND r.song_id = s.id
 AND r.id = (SELECT max(id) FROM revisions WHERE song_id = s.id)`, imp.Band.ID).Scan(&heads)
	if heads != 3 {
		t.Fatalf("heads: %d", heads)
	}

	// The band joins B with the start link and finds its songs, sheet and setlist.
	tok := strings.TrimPrefix(imp.Link, tsB.URL+"/i/")
	nb := newClient(t, tsB.URL)
	want(t, nb.do("POST", "/api/join", map[string]string{"token": tok, "name": "Anna"}, nil), 200)
	var list []struct {
		ID    int64
		Title string
	}
	want(t, nb.do("GET", "/api/songs", nil, &list), 200)
	if len(list) != 3 {
		t.Fatalf("songs on B: %+v", list)
	}
	var sets []struct {
		Items []struct {
			Song  int64
			Break bool
		}
	}
	want(t, nb.do("GET", "/api/setlists", nil, &sets), 200)
	byTitle := map[int64]string{}
	for _, s := range list {
		byTitle[s.ID] = s.Title
	}
	if len(sets) != 1 || len(sets[0].Items) != 3 || byTitle[sets[0].Items[0].Song] != "Sterren" || !sets[0].Items[1].Break || byTitle[sets[0].Items[2].Song] != "Zon" {
		t.Fatalf("setlist on B: %+v (%v)", sets, byTitle)
	}
	var sheetSong int64
	stB.DB.QueryRow(`SELECT count(*) FROM voicing_sheets v JOIN songs s ON s.id = v.song_id AND s.voicing_sheet_id = v.id WHERE v.workspace_id = ? AND s.title = 'Zon'`, imp.Band.ID).Scan(&sheetSong)
	if sheetSong != 1 {
		t.Fatal("the song's sheet did not come along")
	}
	var shared map[string]any
	want(t, newClient(t, tsB.URL).do("GET", "/api/s/"+shareTok, nil, &shared), 200)
	if !strings.Contains(mustJSONs(shared), "Maan") {
		t.Fatalf("share link on B: %v", shared)
	}
	var mvB struct {
		CameFrom string `json:"came_from"`
	}
	want(t, nb.do("GET", "/api/band/move", nil, &mvB), 200)
	if mvB.CameFrom != man.Band {
		t.Fatalf("came_from: %+v", mvB)
	}

	// ---- A: "Verhuisd naar" ----
	for _, to := range []string{"", "ftp://x/b/wolven", tsB.URL + "/liedjes", tsA.URL + "/b/wolven", tsB.URL + "/b/wolven?x=1"} {
		want(t, a.do("POST", "/api/band/move", map[string]string{"to": to}, nil), 400)
	}
	want(t, aanhang.do("POST", "/api/band/move", map[string]string{"to": imp.Address}, nil), 403)
	var mv struct {
		Moved struct{ To string }
	}
	want(t, a.do("POST", "/api/band/move", map[string]string{"to": imp.Address + "/"}, &mv), 200)
	if mv.Moved.To != imp.Address {
		t.Fatalf("moved: %+v", mv)
	}
	anon := noRedirect()
	expect := func(path, to string) {
		t.Helper()
		res, err := anon.Get(tsA.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if to == "" {
			if res.StatusCode != 200 {
				t.Errorf("GET %s = %d, want 200", path, res.StatusCode)
			}
			return
		}
		if res.StatusCode != 302 || res.Header.Get("Location") != to {
			t.Errorf("GET %s = %d %q, want %q", path, res.StatusCode, res.Header.Get("Location"), to)
		}
	}
	expect("/b/wolven", imp.Address)
	expect("/b/wolven/liedjes/"+itoa(songs[0].ID), imp.Address+"/liedjes/"+itoa(songs[0].ID))
	expect("/b/wolven/liedjes?q=zon", imp.Address+"/liedjes?q=zon")
	expect("/p/wolven", tsB.URL+"/p/wolven")
	expect("/s/"+shareTok, tsB.URL+"/s/"+shareTok)
	expect("/s/unknown-token", "")
	expect("/liedjes", "")
	// The share link works on B (followed).
	res, err := http.Get(tsA.URL + "/s/" + shareTok)
	if err != nil || res.Request.URL.Host != fed.HostOf(tsB.URL) {
		t.Fatalf("followed share link: %v", err)
	}
	res.Body.Close()

	// Members on A: no redirect, the notice, read-only; undo works.
	if code, _ := download(t, a, "/b/wolven/liedjes"); code != 200 {
		t.Fatalf("member redirected: %d", code)
	}
	var me map[string]any
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if bm, _ := me["band_moved"].(map[string]any); bm["to"] != imp.Address {
		t.Fatalf("notice: %v", me)
	}
	var refused map[string]any
	want(t, a.do("PUT", "/api/songs/"+itoa(songs[0].ID), map[string]any{"body": "Title: Zon\n\n[Couplet]\nE\nla", "base": songs[0].Rev}, &refused), 403)
	if refused["moved"] != true || refused["to"] != imp.Address {
		t.Fatalf("write on a moved band: %v", refused)
	}
	want(t, a.do("GET", "/api/songs", nil, nil), 200)
	if code, _ := download(t, a, "/api/band/move/bundle"); code != 200 {
		t.Fatal("bundle after the move")
	}
	// The signed record verifies with A's key; served only with federation on.
	var rec MoveRecord
	m := stA.BandMoveOf(ctx, wsA)
	json.Unmarshal([]byte(m.Record), &rec)
	pub, _ := getWellKnown(t, tsA.URL).Key(m.KeyID, time.Now())
	if !fed.VerifyBlob(pub, []byte(m.Record), m.Sig) || rec.T != "akkoord.band-moved" || rec.To != imp.Address || rec.Band != man.Band || rec.Until-rec.At != 365*24*3600 {
		t.Fatalf("record: %+v", rec)
	}
	res, _ = http.Get(tsA.URL + fed.WellKnownPath + "/moved/wolven")
	res.Body.Close()
	if res.StatusCode != 404 {
		t.Fatal("move record served while federation is off")
	}
	stA.SetFedSettings(ctx, store.CLI, fed.Settings{On: true})
	res, _ = http.Get(tsA.URL + fed.WellKnownPath + "/moved/wolven")
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatal("move record not served with federation on")
	}

	// After a year the redirects stop.
	tick(366 * 24 * time.Hour)
	expect("/b/wolven/liedjes", "")
	tick(-366 * 24 * time.Hour)
	expect("/b/wolven/liedjes", imp.Address+"/liedjes")
	// Undo: links stay here again, writes work.
	want(t, a.do("DELETE", "/api/band/move", nil, nil), 204)
	expect("/b/wolven/liedjes", "")
	want(t, a.do("PUT", "/api/songs/"+itoa(songs[0].ID), map[string]any{"body": "Title: Zon\n\n[Couplet]\nE\nla", "base": songs[0].Rev}, nil), 200)
}

func mustBand(t *testing.T, data []byte) []byte {
	z, _ := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	for _, f := range z.File {
		if f.Name == "band.json" {
			rc, _ := f.Open()
			b, _ := io.ReadAll(rc)
			rc.Close()
			return b
		}
	}
	t.Fatal("no band.json")
	return nil
}

func mustJSONs(v any) string { b, _ := json.Marshal(v); return string(b) }

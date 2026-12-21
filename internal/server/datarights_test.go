package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

// unzip reads a whole zip answer into name → content.
func unzip(t *testing.T, body []byte) map[string][]byte {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatalf("not a zip (%d bytes): %v: %.200s", len(body), err, body)
	}
	out := map[string][]byte{}
	for _, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(r)
		r.Close()
		out[f.Name] = b
	}
	return out
}

func zipNames(files map[string][]byte) string {
	var ns []string
	for n := range files {
		ns = append(ns, n)
	}
	return strings.Join(ns, " ")
}

// recordWith uploads and completes a recording of c; share makes it the band's.
func recordWith(t *testing.T, c *client, name string, data []byte, shared bool) int64 {
	t.Helper()
	var rec recDoc
	if code := c.do("POST", "/api/recordings", map[string]any{"name": name, "day": "2026-12-12", "size": len(data)}, &rec); code != 201 {
		t.Fatalf("create recording = %d", code)
	}
	if code, _ := chunk(c, rec.ID, 0, data); code != 200 {
		t.Fatalf("chunk = %d", code)
	}
	if code := c.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil); code != 200 {
		t.Fatalf("complete = %d", code)
	}
	if shared {
		share(t, c, rec.ID)
	}
	return rec.ID
}

func mp3(seed byte, n int) []byte {
	b := fakeMP3(n)
	for i := 16; i < len(b); i += 97 {
		b[i] = seed
	}
	return b
}

// Mijn gegevens downloaden: only the person's own data. Another member's
// private recording, their revisions and their messages are not in it; no
// secrets (password hash, session tokens) either.
func TestMyExportOwnDataOnly(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 200)

	var song store.SongDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen lied\n\n[Couplet]\nC\nAnna's regel\n"}, &song), 201)
	var bs store.SongDoc
	want(t, b.do("PUT", "/api/songs/"+itoa(song.ID), map[string]any{"body": "Title: Eigen lied\n\n[Couplet]\nC\nBas zijn regel\n", "base": song.Rev}, &bs), 200)
	want(t, a.do("PUT", "/api/planner/availability", map[string]any{"day": "2027-01-10", "part": "avond", "answer": "kan"}, nil), 204)
	a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Onderwerp", "text": "Bericht van Anna"}, nil)
	b.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Ander", "text": "Bericht van Bas"}, nil)

	mine := recordWith(t, a, "Annas take", mp3('a', 3000), false)
	bPrivate := recordWith(t, b, "Bas privé", mp3('b', 3000), false)
	bShared := recordWith(t, b, "Bas gedeeld", mp3('c', 3000), true)
	photo := upload(t, a, "n2026-12-12__0", "foto1", photoJPEG(t, 40, 30, 1), nil)

	code, body, hdr := a.raw("GET", "/api/account/export", nil, nil)
	if code != 200 || hdr.Get("Content-Type") != "application/zip" || !strings.Contains(hdr.Get("Content-Disposition"), "akkoord-mijn-gegevens-") {
		t.Fatalf("export = %d %v", code, hdr)
	}
	files := unzip(t, body)
	for _, n := range []string{"README.txt", "account.json", "bands.json", "liedjes.json", "berichten.json", "beschikbaarheid.json", "opnames.json", "fotos-en-videos.json"} {
		if files[n] == nil {
			t.Fatalf("missing %s in %s", n, zipNames(files))
		}
	}
	all := string(bytes.Join(func() [][]byte {
		var v [][]byte
		for _, b := range files {
			v = append(v, b)
		}
		return v
	}(), []byte("\n")))
	if !strings.Contains(all, "Anna's regel") || strings.Contains(all, "Bas zijn regel") {
		t.Fatal("the export holds my revisions only")
	}
	if !strings.Contains(all, "Bericht van Anna") || strings.Contains(all, "Bericht van Bas") {
		t.Fatal("the export holds my messages only")
	}
	if !strings.Contains(string(files["beschikbaarheid.json"]), "2027-01-10") {
		t.Fatal("availability missing")
	}
	for _, secret := range []string{"argon2", "password_hash", "token_hash", "public_key"} {
		if strings.Contains(all, secret) {
			t.Fatalf("export leaks %s", secret)
		}
	}
	var recs []map[string]any
	json.Unmarshal(files["opnames.json"], &recs)
	if len(recs) != 1 || int64(recs[0]["id"].(float64)) != mine {
		t.Fatalf("opnames.json: %v", recs)
	}
	audio := files[recs[0]["file"].(string)]
	if !bytes.Equal(audio, mp3('a', 3000)) {
		t.Fatalf("my original is not in the zip at %v (%s)", recs[0]["file"], zipNames(files))
	}
	for n, f := range files {
		if bytes.Equal(f, mp3('b', 3000)) || bytes.Equal(f, mp3('c', 3000)) {
			t.Fatalf("another member's recording in my export: %s (%d, %d)", n, bPrivate, bShared)
		}
	}
	var media []map[string]any
	json.Unmarshal(files["fotos-en-videos.json"], &media)
	if len(media) != 1 || int64(media[0]["id"].(float64)) != photo.ID || files[media[0]["file"].(string)] == nil {
		t.Fatalf("fotos-en-videos.json: %v", media)
	}
	var acct map[string]any
	json.Unmarshal(files["account.json"], &acct)
	if acct["account"].(map[string]any)["username"] != "anna" || len(acct["devices"].([]any)) != 1 {
		t.Fatalf("account.json: %v", acct)
	}
	// Bas's export does not hold Anna's private take either.
	_, body, _ = b.raw("GET", "/api/account/export", nil, nil)
	for n, f := range unzip(t, body) {
		if bytes.Equal(f, mp3('a', 3000)) {
			t.Fatalf("Anna's private take in Bas's export: %s", n)
		}
	}
	// Signed out: nothing.
	if code, _, _ := newClient(t, ts.URL).raw("GET", "/api/account/export", nil, nil); code != 401 {
		t.Fatalf("signed out export = %d", code)
	}
}

// Mijn gegevens downloaden finds what the person made by their account:
// their song versions, messages, recordings and photos of a band stay in
// it after their member row there is gone.
func TestMyExportByAccount(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	raven, _ := st.CreateWorkspace(ctx, "Raven")
	a := joined(t, ts, st, wolven, "Anna")
	var song store.SongDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Eigen lied\n\n[Couplet]\nC\nAnna's regel\n"}, &song), 201)
	a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Onderwerp", "text": "Bericht van Anna"}, nil)
	rec := recordWith(t, a, "Annas take", mp3('a', 3000), false)
	photo := upload(t, a, "n2026-12-12__0", "foto1", photoJPEG(t, 40, 30, 1), nil)
	acct := meAccount(t, a)
	ownersComplete(t, st)
	want(t, joinWith(t, a, st, raven, "Anna"), 200)
	var member int64
	if err := st.DB.QueryRow(`SELECT id FROM members WHERE account_id = ? AND workspace_id = ?`, acct, wolven).Scan(&member); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`DELETE FROM members WHERE id = ?`, member); err != nil {
		t.Fatal(err)
	}
	code, body, _ := a.raw("GET", "/api/account/export", nil, nil)
	if code != 200 {
		t.Fatalf("export = %d", code)
	}
	files := unzip(t, body)
	var songs, msgs, recs, media []map[string]any
	json.Unmarshal(files["liedjes.json"], &songs)
	json.Unmarshal(files["berichten.json"], &msgs)
	json.Unmarshal(files["opnames.json"], &recs)
	json.Unmarshal(files["fotos-en-videos.json"], &media)
	if len(songs) != 1 || !strings.Contains(string(files[songs[0]["file"].(string)]), "Anna's regel") {
		t.Fatalf("liedjes.json: %v (%s)", songs, zipNames(files))
	}
	if len(msgs) != 1 || msgs[0]["body"] != "Bericht van Anna" {
		t.Fatalf("berichten.json: %v", msgs)
	}
	if len(recs) != 1 || int64(recs[0]["id"].(float64)) != rec || !bytes.Equal(files[recs[0]["file"].(string)], mp3('a', 3000)) {
		t.Fatalf("opnames.json: %v", recs)
	}
	if len(media) != 1 || int64(media[0]["id"].(float64)) != photo.ID || files[media[0]["file"].(string)] == nil {
		t.Fatalf("fotos-en-videos.json: %v", media)
	}
}

// ownersComplete fails when a person-made row lacks its author's account
// (migration 0108), whichever insert path wrote it.
func ownersComplete(t *testing.T, st *store.Store) {
	t.Helper()
	if miss, err := db.MissingOwners(context.Background(), st.DB); err != nil || len(miss) > 0 {
		t.Fatalf("rows without their author's account: %v %v", miss, err)
	}
}

// Account verwijderen keeps the band's work and removes access.
func TestDeleteAccountKeepsContent(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	acct := meAccount(t, a)
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 200)
	var song store.SongDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Van Anna\n\n[Couplet]\nC\nla la\n"}, &song), 201)
	a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Onderwerp", "text": "Bericht van Anna"}, nil)

	// The typed word, then a fresh sign-in.
	want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "ja"}, nil), 400)
	staleAll(t, st)
	var out map[string]any
	want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, &out), 403)
	if out["reauth"] != true {
		t.Fatalf("stale: %v", out)
	}
	want(t, a.do("POST", "/api/account/reauth", map[string]string{"password": "lang genoeg wachtwoord"}, nil), 200)
	var check struct {
		LastLid []store.LastLidBand `json:"last_lid"`
		Fresh   bool
	}
	want(t, a.do("GET", "/api/account/delete", nil, &check), 200)
	if len(check.LastLid) != 0 || !check.Fresh {
		t.Fatalf("check: %+v", check)
	}
	want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": " Verwijderen "}, nil), 200)

	// Signed out everywhere; no sign-in works any more.
	want(t, a.do("GET", "/api/me", nil, nil), 401)
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 401)
	if _, err := st.SignIn(ctx, acct, ""); err == nil {
		t.Fatal("a deleted account got a session")
	}
	var n int
	for _, q := range []string{`SELECT count(*) FROM sessions WHERE account_id = ?`, `SELECT count(*) FROM passkeys WHERE account_id = ?`,
		`SELECT count(*) FROM accounts WHERE id = ? AND (password_hash IS NOT NULL OR username IS NOT NULL OR recovery_hash IS NOT NULL OR deleted_at IS NULL)`,
		`SELECT count(*) FROM members WHERE account_id = ? AND removed_at IS NULL`} {
		st.DB.QueryRow(q, acct).Scan(&n)
		if n != 0 {
			t.Fatalf("%s = %d", q, n)
		}
	}
	// The band keeps the song, the revision under her name and the message.
	var revs []store.Revision
	want(t, b.do("GET", "/api/songs/"+itoa(song.ID)+"/revisions", nil, &revs), 200)
	if len(revs) == 0 || revs[0].Author != "Anna" {
		t.Fatalf("revisions: %+v", revs)
	}
	st.DB.QueryRow(`SELECT count(*) FROM messages WHERE body = 'Bericht van Anna'`).Scan(&n)
	if n != 1 {
		t.Fatal("the message is gone")
	}
	var ms []store.Member
	b.do("GET", "/api/members", nil, &ms)
	if len(ms) != 1 || ms[0].DisplayName != "Bas" {
		t.Fatalf("members: %+v", ms)
	}
	// She left like any leaver (U15): a finished departure as lid, so the
	// Kroniek shows her joining and leaving under her name.
	var kron struct{ Entries []struct{ Kind, Text string } }
	want(t, b.do("GET", "/api/kroniek", nil, &kron), 200)
	var joinedK, leftK bool
	for _, k := range kron.Entries {
		joinedK = joinedK || k.Kind == "join" && strings.Contains(k.Text, "Anna")
		leftK = leftK || k.Kind == "leave" && strings.Contains(k.Text, "Anna")
	}
	if !joinedK || !leftK {
		t.Fatalf("kroniek: %+v", kron)
	}
	// Twice is a no-op error, not a crash.
	if _, err := st.DeleteAccount(ctx, acct, "Anna", store.DeleteOpts{OrphanOK: true}); err == nil {
		t.Fatal("deleted twice")
	}
}

func meAccount(t *testing.T, c *client) int64 {
	t.Helper()
	var me struct{ Account int64 }
	want(t, c.do("GET", "/api/me", nil, &me), 200)
	if me.Account == 0 {
		t.Fatal("no account in /api/me")
	}
	return me.Account
}

// The last lid of a band cannot just leave it without a lid: hand over, or
// the band becomes read-only.
func TestDeleteAccountLastLid(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Solo")
	a := joined(t, ts, st, ws, "Anna")
	y := newClient(t, ts.URL)
	inviteAs(t, a, a, y, "aanhang", "Yuri")
	var out struct {
		LastLid []store.LastLidBand `json:"last_lid"`
	}
	want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, &out), 409)
	if len(out.LastLid) != 1 || out.LastLid[0].Name != "Solo" || out.LastLid[0].Others != 1 {
		t.Fatalf("last lid: %+v", out)
	}
	want(t, a.do("GET", "/api/me", nil, nil), 200) // nothing happened

	// Handing over clears it: with a second lid there is no guard.
	ws2, _ := st.CreateWorkspace(ctx, "Duo")
	c := joined(t, ts, st, ws2, "Cor")
	d := joined(t, ts, st, ws2, "Dirk")
	want(t, c.do("GET", "/api/account/delete", nil, &out), 200)
	if len(out.LastLid) != 0 {
		t.Fatalf("two lids: %+v", out)
	}
	want(t, c.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, nil), 200)
	want(t, d.do("GET", "/api/me", nil, nil), 200)

	// orphan_ok: the band becomes read-only, the aanhang can still read.
	want(t, a.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	bs := st.BandStatusOf(ctx, ws)
	if bs.State != store.BandReadonly || bs.Note != store.OrphanNote {
		t.Fatalf("band status: %+v", bs)
	}
	want(t, y.do("GET", "/api/me", nil, nil), 200)
	want(t, y.do("GET", "/api/members", nil, nil), 200)
}

// Band → Exporteren: lid only; the band's songs with every revision, the
// recordings the whole band hears, the shared photos; never a member's
// private recording.
func TestBandExport(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	inv, aan := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, a, b, inv, "invaller", "Ivo")
	inviteAs(t, a, a, aan, "aanhang", "Yuri")

	var song store.SongDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Het lied\n\n[Couplet]\nC\neerste versie\n"}, &song), 201)
	var v2 store.SongDoc
	want(t, b.do("PUT", "/api/songs/"+itoa(song.ID), map[string]any{"body": "Title: Het lied\n\n[Couplet]\nG\ntweede versie\n", "base": song.Rev}, &v2), 200)
	a.do("POST", "/api/setlists", map[string]any{"name": "Kerstset", "items": []any{}}, nil)
	var event store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-10", "part": "avond", "kind": "repetitie", "place": "De Kroeg"}, &event), 201)
	want(t, a.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil), 200)
	want(t, a.do("PUT", "/api/needs/profile", map[string]any{"rev": 0, "role": "zang", "items": store.SuggestNeeds("zang")}, nil), 200)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(event.ID)+"/needs", map[string]any{"rev": 0, "op": map[string]any{
		"op": "extra", "item": map[string]any{"k": "overig", "l": "Congas"}, "member": meID(a),
	}}, nil), 200)
	shared := recordWith(t, a, "Gedeeld", mp3('s', 2000), true)
	recordWith(t, b, "Privé van Bas", mp3('p', 2000), false)
	ph := upload(t, a, "n2026-12-12__0", "foto1", photoJPEG(t, 40, 30, 1), nil)
	want(t, a.do("POST", "/api/media/share", map[string]any{"ids": []int64{ph.ID}}, nil), 200)
	upload(t, b, "n2026-12-12__0", "foto2", photoJPEG(t, 50, 30, 1), nil) // never shared

	code, body, hdr := b.raw("GET", "/api/band/export", nil, nil)
	if code != 200 || !strings.Contains(hdr.Get("Content-Disposition"), "akkoord-wolven-") {
		t.Fatalf("band export = %d %v %s", code, hdr, body)
	}
	files := unzip(t, body)
	var idx struct {
		Band       map[string]any
		Members    []map[string]any
		Songs      []map[string]any
		Revisions  []map[string]any
		Setlists   []map[string]any
		Events     []map[string]any
		Profiles   []struct{ Profile string }            `json:"room_needs_profile"`
		Needs      []struct{ Day, Part, Changes string } `json:"room_needs"`
		Recordings []map[string]any
		Media      []map[string]any
	}
	if err := json.Unmarshal(files["index.json"], &idx); err != nil {
		t.Fatalf("index.json: %v (%s)", err, zipNames(files))
	}
	if idx.Band["name"] != "Wolven" || len(idx.Members) != 4 || len(idx.Songs) != 1 || len(idx.Revisions) != 2 || len(idx.Setlists) != 1 || len(idx.Events) != 1 {
		t.Fatalf("index: %+v", idx)
	}
	if len(idx.Profiles) != 1 || !strings.Contains(idx.Profiles[0].Profile, "zang") || len(idx.Needs) != 1 ||
		idx.Needs[0].Day != "2027-01-10" || idx.Needs[0].Part != "avond" || !strings.Contains(idx.Needs[0].Changes, "Congas") {
		t.Fatalf("room needs: %+v %+v", idx.Profiles, idx.Needs)
	}
	for _, key := range []string{"room_needs_profile", "room_needs"} {
		if !strings.Contains(string(files["README.txt"]), "("+key+")") {
			t.Errorf("missing %s in export guide", key)
		}
	}
	head := files[idx.Songs[0]["file"].(string)]
	if !strings.Contains(string(head), "tweede versie") {
		t.Fatalf("head text: %q", head)
	}
	for _, rv := range idx.Revisions {
		if files[rv["file"].(string)] == nil || rv["author"] == "" {
			t.Fatalf("revision %v not in the zip", rv)
		}
	}
	if len(idx.Recordings) != 1 || int64(idx.Recordings[0]["id"].(float64)) != shared || !bytes.Equal(files[idx.Recordings[0]["file"].(string)], mp3('s', 2000)) {
		t.Fatalf("recordings: %+v", idx.Recordings)
	}
	for n, f := range files {
		if bytes.Equal(f, mp3('p', 2000)) {
			t.Fatalf("a private recording in the band export: %s", n)
		}
	}
	if len(idx.Media) != 1 || int64(idx.Media[0]["id"].(float64)) != ph.ID || files[idx.Media[0]["file"].(string)] == nil {
		t.Fatalf("media: %+v", idx.Media)
	}
	if files["README.txt"] == nil {
		t.Fatal("no README.txt")
	}
	// Tiers: invaller and aanhang may not; it is a lid's.
	if code, _, _ := inv.raw("GET", "/api/band/export", nil, nil); code != 403 {
		t.Fatalf("invaller export = %d", code)
	}
	if code, _, _ := aan.raw("GET", "/api/band/export", nil, nil); code != 403 {
		t.Fatalf("aanhang export = %d", code)
	}
	// A read-only band still exports (it is a read).
	st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly})
	if code, _, _ := a.raw("GET", "/api/b/wolven/band/export", nil, nil); code != 200 {
		t.Fatalf("read-only band export = %d", code)
	}
}

// /privacy, /huisregels and /cookies: readable signed out; the template
// until the admin edits it, then the admin's text with its date; escaped.
func TestPolicyPagesSignedOut(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	out := newClient(t, ts.URL)
	for _, k := range []string{"privacy", "huisregels", "cookies"} {
		code, body, hdr := out.raw("GET", "/"+k, nil, nil)
		if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "text/html") || !strings.Contains(string(body), "standaardsjabloon") {
			t.Fatalf("/%s = %d %s", k, code, body)
		}
		if strings.Contains(string(body), "fonts.googleapis") || strings.Contains(string(body), "<script") {
			t.Fatalf("/%s loads something", k)
		}
	}
	_, body, _ := out.raw("GET", "/privacy", nil, nil)
	for _, s := range []string{"Wat we niet verzamelen", "geen e-mailadres", "LRCLIB", "Leeftijdsverklaring", "Opnames zonder band"} {
		if !strings.Contains(strings.ToLower(string(body)), strings.ToLower(s)) {
			t.Fatalf("privacy template lacks %q", s)
		}
	}
	_, body, _ = out.raw("GET", "/cookies", nil, nil)
	if !strings.Contains(string(body), "geen cookiebanner") {
		t.Fatal("cookies: no banner sentence")
	}

	want(t, b.do("PUT", "/api/admin/policies/privacy", map[string]string{"text": "x"}, nil), 404)
	makeAdmin(t, st, a)
	want(t, a.do("PUT", "/api/admin/policies/privacy", map[string]string{"text": "## Wie\nBeheerd door **Marco** <script>alert(1)</script>\n- geen e-mail"}, nil), 204)
	want(t, a.do("PUT", "/api/admin/policies/nope", map[string]string{"text": "x"}, nil), 400)
	_, body, _ = out.raw("GET", "/privacy", nil, nil)
	page := string(body)
	if !strings.Contains(page, "<strong>Marco</strong>") || !strings.Contains(page, "&lt;script&gt;") || !strings.Contains(page, "<li>geen e-mail</li>") || !strings.Contains(page, "Laatst gewijzigd: ") {
		t.Fatalf("edited privacy page: %s", page)
	}
	var list []map[string]any
	want(t, a.do("GET", "/api/admin/policies", nil, &list), 200)
	if len(list) != 3 || list[0]["updated"].(float64) == 0 || list[0]["template"] == "" {
		t.Fatalf("policies: %v", list)
	}
	// Empty goes back to the template.
	want(t, a.do("PUT", "/api/admin/policies/privacy", map[string]string{"text": ""}, nil), 204)
	_, body, _ = out.raw("GET", "/privacy", nil, nil)
	if !strings.Contains(string(body), "standaardsjabloon") {
		t.Fatal("reset did not go back to the template")
	}
}

// Probleem melden: the route loses band and ids, errors lose quoted text
// and numbers; it reaches /beheer, where the admin marks it done.
func TestProblemReportRedaction(t *testing.T) {
	for in, want := range map[string]string{
		"/b/de-wolven/liedjes/12?q=geheim#x": "/b/…/liedjes/…",
		"/opnames/sessie/2026-12-16-avond":   "/opnames/sessie/…",
		"/i/ABCDEFGHIJKLMNOPQRSTUVWXYZ":      "/i/…",
		"/planner":                           "/planner",
	} {
		if got := redactRoute(in); got != want {
			t.Errorf("redactRoute(%q) = %q, want %q", in, got, want)
		}
	}
	e := redactError(`TypeError: cannot read "En de zon gaat onder bij de zee" at https://x.example/b/wolven/api/songs/123?t=secret line 4567`)
	if strings.Contains(e, "zon") || strings.Contains(e, "wolven") || strings.Contains(e, "123") || strings.Contains(e, "secret") || !strings.Contains(e, "TypeError") {
		t.Fatalf("redactError = %q", e)
	}

	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	want(t, b.do("POST", "/api/problems", map[string]any{"note": ""}, nil), 400)
	var got map[string]any
	want(t, b.do("POST", "/api/problems", map[string]any{"note": "De speler stopt", "route": "/b/wolven/opnames/77", "screen": "390×844@3x",
		"errors": []string{`Error: "dit is een songregel die geheim blijft" in /b/wolven/x/9`}}, &got), 200)
	want(t, newClient(t, ts.URL).do("POST", "/api/problems", map[string]any{"note": "x"}, nil), 401)
	makeAdmin(t, st, a)
	var ps []store.Problem
	want(t, a.do("GET", "/api/admin/problems", nil, &ps), 200)
	if len(ps) != 1 || ps[0].Route != "/b/…/opnames/…" || ps[0].Name != "Bas" || ps[0].Screen != "390×844@3x" || ps[0].Version == "" ||
		strings.Contains(ps[0].Errors, "songregel") || strings.Contains(ps[0].Errors, "wolven") || ps[0].Done != 0 {
		t.Fatalf("problems: %+v", ps)
	}
	var ov map[string]any
	a.do("GET", "/api/admin", nil, &ov)
	if ov["open_problems"].(float64) != 1 {
		t.Fatalf("overview: %v", ov["open_problems"])
	}
	want(t, a.do("PUT", "/api/admin/problems/"+itoa(ps[0].ID), map[string]any{"done": true}, nil), 204)
	a.do("GET", "/api/admin/problems", nil, &ps)
	if ps[0].Done == 0 || ps[0].DoneBy != "Anna" {
		t.Fatalf("done: %+v", ps[0])
	}
	want(t, b.do("GET", "/api/admin/problems", nil, nil), 404)
	// Five a day.
	for i := 0; i < 4; i++ {
		want(t, b.do("POST", "/api/problems", map[string]any{"note": "nog een"}, nil), 200)
	}
	want(t, b.do("POST", "/api/problems", map[string]any{"note": "te veel"}, nil), 429)
}

// /beheer → Server: disk use of the database, recordings and media (and
// per band), version and uptime, and the backup stamp's age.
func TestAdminHealth(t *testing.T) {
	dir := t.TempDir()
	stamp := filepath.Join(dir, "last-backup")
	os.WriteFile(stamp, nil, 0o600)
	old := time.Now().Add(-72 * time.Hour)
	os.Chtimes(stamp, old, old)
	ts, st := setupWith(t, WithRecordings(filepath.Join(dir, "rec"), 1<<20), WithMedia(filepath.Join(dir, "media"), 1<<20, 0, ""), WithBackupStamp(stamp))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	recordWith(t, a, "Take", mp3('h', 5000), true)
	makeAdmin(t, st, a)
	type disk struct{ Bytes, Free int64 }
	var h struct {
		Version    string
		Uptime     int64
		Started    int64
		DB         disk
		Recordings disk
		Media      disk
		Bands      []store.BandUsage
		Backup     struct {
			Configured, Stale bool
			Age               int64
		}
	}
	want(t, a.do("GET", "/api/admin/health", nil, &h), 200)
	if h.Version == "" || h.Started == 0 || h.DB.Bytes <= 0 || h.Recordings.Bytes < 5000 {
		t.Fatalf("health: %+v", h)
	}
	if len(h.Bands) != 1 || h.Bands[0].Name != "Wolven" || h.Bands[0].Recordings != 5000 {
		t.Fatalf("bands: %+v", h.Bands)
	}
	if !h.Backup.Configured || !h.Backup.Stale || h.Backup.Age < 71*3600 {
		t.Fatalf("stale backup: %+v", h.Backup)
	}
	now := time.Now()
	os.Chtimes(stamp, now, now)
	a.do("GET", "/api/admin/health", nil, &h)
	if h.Backup.Stale || h.Backup.Age > 60 {
		t.Fatalf("fresh backup: %+v", h.Backup)
	}
	os.Remove(stamp)
	var raw map[string]any
	a.do("GET", "/api/admin/health", nil, &raw)
	if bk := raw["backup"].(map[string]any); bk["missing"] != true || bk["stale"] != true {
		t.Fatalf("missing stamp: %v", bk)
	}
	want(t, newClient(t, ts.URL).do("GET", "/api/admin/health", nil, nil), 404)
}

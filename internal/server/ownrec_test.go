package server

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Recordings and media without a band (route C, ownership step 5; DESIGN
// DESIGN §9 "Without a band"): only the owner's account reaches them, only through
// /api/me/recordings and /api/me/media, also without any band; no band
// route reaches them, not even for the owner; nothing of a band can be
// attached to them; the sweeps skip them; deleting the account deletes them.

type ownList struct {
	Recordings []struct {
		ID    int64
		Name  string
		Audio string
		Kind  string
	}
	Media []struct {
		ID   int64
		Name string
		File string
	}
	Card int
}

// bandRoutes reads every band route of the recordings and media that names
// one item ({id}) from this package's sources, so a route added later is
// walked too.
func bandRoutes(t *testing.T) []string {
	t.Helper()
	re := regexp.MustCompile(`"(GET|PUT|POST|DELETE|PATCH) (/api/(?:recordings|media)/\{id\}[^"]*)"`)
	ents, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, e := range ents {
		if !strings.HasSuffix(e.Name(), ".go") || strings.HasSuffix(e.Name(), "_test.go") {
			continue
		}
		b, _ := os.ReadFile(e.Name())
		for _, m := range re.FindAllStringSubmatch(string(b), -1) {
			seen[m[1]+" "+m[2]] = true
		}
	}
	out := make([]string, 0, len(seen))
	for r := range seen {
		out = append(out, r)
	}
	sort.Strings(out)
	if len(out) < 20 {
		t.Fatalf("found only %d band routes: %v", len(out), out)
	}
	return out
}

func TestBandlessRecordingsAreTheOwnersAlone(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	anna := joined(t, ts, st, wolven, "Anna")
	bas := joined(t, ts, st, wolven, "Bas")
	xena := joined(t, ts, st, kraaien, "Xena")

	// Anna's private round and a photo still in her own tray; then both lose
	// their band context, as ownership step 6 does when she takes them along.
	rec := uploadRec(t, anna, "Thuis ingespeeld", false)
	photo := upload(t, anna, "n2026-11-01__0", "eigen", photoJPEG(t, 90, 60, 1), nil)
	if photo.State != "ready" {
		t.Fatalf("photo = %+v", photo)
	}
	if _, err := st.DB.Exec(`UPDATE recordings SET workspace_id = NULL WHERE id = ?`, rec); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE media SET workspace_id = NULL WHERE id = ?`, photo.ID); err != nil {
		t.Fatal(err)
	}
	var annaAcct int64
	st.DB.QueryRow(`SELECT owner_account FROM recordings WHERE id = ?`, rec).Scan(&annaAcct)
	if annaAcct == 0 {
		t.Fatal("no owner")
	}

	// No band route reaches either, for anyone, the owner included; nothing changes.
	ids := map[string]int64{"recordings": rec, "media": photo.ID}
	for _, route := range bandRoutes(t) {
		method, path, _ := strings.Cut(route, " ")
		kind := strings.Split(path, "/")[2]
		p := strings.Replace(path, "{id}", itoa(ids[kind]), 1)
		for _, c := range []*client{anna, bas, xena} {
			code, body, _ := c.raw(method, p, []byte(`{}`), map[string]string{"Content-Type": "application/json"})
			if code >= 200 && code < 300 {
				t.Errorf("%s %s = %d %s", method, p, code, body)
			}
			if method == "GET" && code != 404 {
				t.Errorf("%s %s = %d, want 404", method, p, code)
			}
		}
	}
	var name string
	var ws any
	st.DB.QueryRow(`SELECT name, workspace_id FROM recordings WHERE id = ?`, rec).Scan(&name, &ws)
	if name != "Thuis ingespeeld" || ws != nil {
		t.Fatalf("a band route changed it: %q %v", name, ws)
	}
	// Not in any band list or count either.
	var list []recDoc
	want(t, anna.do("GET", "/api/recordings", nil, &list), 200)
	for _, r := range list {
		if r.ID == rec {
			t.Fatal("in the band's list")
		}
	}
	night, _ := list2(anna, "n2026-11-01__0")
	if strings.Contains(night, `"id":`+itoa(photo.ID)+`,`) {
		t.Fatalf("in the band's night: %s", night)
	}

	// The owner's own routes: Anna lists, plays, renames; nobody else does.
	var mine ownList
	want(t, anna.do("GET", "/api/me/recordings", nil, &mine), 200)
	if len(mine.Recordings) != 1 || mine.Recordings[0].ID != rec || len(mine.Media) != 1 || mine.Media[0].ID != photo.ID {
		t.Fatalf("Anna's own = %+v", mine)
	}
	for _, c := range []*client{bas, xena} {
		var other ownList
		want(t, c.do("GET", "/api/me/recordings", nil, &other), 200)
		if len(other.Recordings)+len(other.Media) != 0 {
			t.Fatalf("someone else lists Anna's: %+v", other)
		}
		want(t, c.do("GET", mine.Recordings[0].Audio, nil, nil), 404)
		want(t, c.do("GET", mine.Media[0].File, nil, nil), 404)
		want(t, c.do("PUT", "/api/me/recordings/"+itoa(rec), map[string]any{"name": "x"}, nil), 404)
		want(t, c.do("DELETE", "/api/me/recordings/"+itoa(rec), nil, nil), 404)
		want(t, c.do("DELETE", "/api/me/media/"+itoa(photo.ID), nil, nil), 404)
	}
	code, body, hdr := anna.raw("GET", mine.Recordings[0].Audio, nil, nil)
	if code != 200 || !bytes.Equal(body, fakeMP3(20_000)) || !strings.Contains(hdr.Get("Cache-Control"), "no-store") {
		t.Fatalf("Anna plays = %d %d bytes %q", code, len(body), hdr.Get("Cache-Control"))
	}
	if code, _, _ := anna.raw("GET", mine.Media[0].File, nil, nil); code != 200 {
		t.Fatalf("Anna's photo = %d", code)
	}
	want(t, anna.do("PUT", "/api/me/recordings/"+itoa(rec), map[string]any{"name": "Thuis, eerste versie"}, nil), 200)
	// A band recording is never reachable through the own routes.
	bandRec := uploadRec(t, bas, "Repetitie", true)
	want(t, bas.do("GET", "/api/me/recordings/"+itoa(bandRec)+"/audio", nil, nil), 404)
	want(t, bas.do("PUT", "/api/me/recordings/"+itoa(bandRec), map[string]any{"name": "x"}, nil), 404)
	want(t, anna.do("DELETE", "/api/me/recordings/"+itoa(bandRec), nil, nil), 404)

	// Ik → Overzicht counts them; the export carries them without a band.
	var ov struct {
		Own     *store.OwnSummary
		Storage *struct{ Bytes, Private int64 }
	}
	want(t, anna.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.Own == nil || ov.Own.Recordings != 1 || ov.Own.Media != 1 || ov.Storage == nil || ov.Storage.Private < ov.Own.Bytes {
		t.Fatalf("overzicht = %+v %+v", ov.Own, ov.Storage)
	}
	code, zipped, _ := anna.raw("GET", "/api/account/export", nil, nil)
	if code != 200 {
		t.Fatalf("export = %d", code)
	}
	zr, err := zip.NewReader(bytes.NewReader(zipped), int64(len(zipped)))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{}
	for _, f := range zr.File {
		rc, _ := f.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		files[f.Name] = string(b)
	}
	if !strings.Contains(files["opnames.json"], "Thuis, eerste versie") || !strings.Contains(files["fotos-en-videos.json"], "eigen") {
		t.Fatalf("export: %s / %s", files["opnames.json"], files["fotos-en-videos.json"])
	}
	if _, ok := files["opnames/"+itoa(rec)+"-Thuis-eerste-versie.mp3"]; !ok {
		var names []string
		for n := range files {
			names = append(names, n)
		}
		t.Fatalf("no original without a band folder: %v", names)
	}

	// The sweeps that walk every row skip them without failing.
	if _, err := st.UnderivedRecordings(ctx); err != nil {
		t.Fatal(err)
	}
	if err := st.ScheduleStorage(ctx, 0); err != nil {
		t.Fatal(err)
	}
	if err := st.ScheduleMediaStorage(ctx, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PlacementReport(ctx, ""); err != nil {
		t.Fatal(err)
	}
	var jobs int
	st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE kind = 'storage' AND (recording_id = ? OR media_id = ?)`, rec, photo.ID).Scan(&jobs)
	if jobs != 0 {
		t.Fatalf("%d storage jobs for rows without a band", jobs)
	}
	if _, err := st.MediaToDerive(ctx); err != nil {
		t.Fatal(err)
	}

	// The owner deletes the photo; deleting the account takes the recording.
	want(t, anna.do("DELETE", "/api/me/media/"+itoa(photo.ID), nil, nil), 204)
	if _, err := st.DeleteAccount(ctx, annaAcct, "Anna", store.DeleteOpts{OrphanOK: true}); err != nil {
		t.Fatal(err)
	}
	var left int
	st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE id = ?`, rec).Scan(&left)
	var cleanup int64 = -1
	st.DB.QueryRow(`SELECT workspace_id FROM recording_cleanup WHERE recording_id = ?`, rec).Scan(&cleanup)
	if left != 0 || cleanup != 0 {
		t.Fatalf("after account deletion: rows %d, cleanup band %d", left, cleanup)
	}
	st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE id = ?`, bandRec).Scan(&left)
	if left != 1 {
		t.Fatal("a band's recording went with someone else's account")
	}
}

// list2 is the raw band night list (media_test.go's list without decoding).
func list2(c *client, night string) (string, int) {
	code, body, _ := c.raw("GET", "/api/media?night="+night, nil, nil)
	return string(body), code
}

// Someone in no band keeps their recordings without a band.
func TestBandlessAccountKeepsOwnRecordings(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	joris := joined(t, ts, st, wolven, "Joris")
	setTierDB(t, st, joris, store.TierAanhang)
	var me struct{ Account int64 }
	want(t, joris.do("GET", "/api/me", nil, &me), 200)
	want(t, joris.do("POST", "/api/band/leave", nil, nil), 200)
	// In no band the place is there before anything is in it, and a recording can be added (the account's own).
	var empty struct{ Own *store.OwnSummary }
	want(t, joris.do("GET", "/api/me/overzicht", nil, &empty), 200)
	if empty.Own == nil || empty.Own.Recordings != 0 {
		t.Fatalf("bandless overzicht before anything = %+v", empty.Own)
	}
	added := cardUpload(t, joris, "Thuis opgenomen", fakeMP3(600))
	var card struct{ Recordings []cardRecView }
	want(t, joris.do("GET", "/api/me/opnames", nil, &card), 200)
	if len(card.Recordings) != 1 || card.Recordings[0].ID != added.ID {
		t.Fatalf("bandless card recordings = %+v", card.Recordings)
	}
	want(t, joris.do("DELETE", "/api/me/opnames/"+itoa(added.ID), nil, nil), 204)
	res, err := st.DB.Exec(`INSERT INTO recordings(workspace_id, owner_account, name, day, size, received, state, visibility, ext, mime)
		VALUES (NULL, ?, 'Solo', '2026-12-01', 10, 10, 'draft', 'private', 'mp3', 'audio/mpeg')`, me.Account)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	var mine ownList
	want(t, joris.do("GET", "/api/me/recordings", nil, &mine), 200)
	if len(mine.Recordings) != 1 || mine.Recordings[0].Name != "Solo" {
		t.Fatalf("bandless own = %+v", mine)
	}
	want(t, joris.do("PUT", "/api/me/recordings/"+itoa(id), map[string]any{"name": "Solo 2"}, nil), 200)
	var ov struct{ Own *store.OwnSummary }
	want(t, joris.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.Own == nil || ov.Own.Recordings != 1 {
		t.Fatalf("bandless overzicht = %+v", ov.Own)
	}
	want(t, joris.do("DELETE", "/api/me/recordings/"+itoa(id), nil, nil), 204)
	want(t, joris.do("GET", "/api/me/recordings/"+itoa(id)+"/audio", nil, nil), 404)
	// Band routes stay closed to someone in no band.
	want(t, joris.do("GET", "/api/recordings", nil, nil), 403)
}

// What a row without a band may be is fixed in the schema (migration 0127).
func TestBandlessRecordingInvariants(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, wolven, "Anna")
	rec := uploadRec(t, anna, "Privé", false)
	shared := uploadRec(t, anna, "Gedeeld", true)
	var acct int64
	st.DB.QueryRow(`SELECT owner_account FROM recordings WHERE id = ?`, rec).Scan(&acct)
	var song int64
	st.DB.QueryRow(`INSERT INTO songs(workspace_id, title, created_at, updated_at) VALUES (?, 'Lied', 0, 0) RETURNING id`, wolven).Scan(&song)

	refuse := func(what, q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err == nil {
			t.Errorf("%s: accepted", what)
		}
	}
	allow := func(what, q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Errorf("%s: %v", what, err)
		}
	}
	refuse("a shared recording loses its band", `UPDATE recordings SET workspace_id = NULL WHERE id = ?`, shared)
	allow("a private round loses its band", `UPDATE recordings SET workspace_id = NULL WHERE id = ?`, rec)
	refuse("shared with a band", `UPDATE recordings SET visibility = 'band' WHERE id = ?`, rec)
	refuse("a song link", `UPDATE recordings SET song_id = ? WHERE id = ?`, song, rec)
	refuse("a chapter on a song", `UPDATE recordings SET chapters_json = json_array(json_object('title','a','start',0,'end',1,'song',?)) WHERE id = ?`, song, rec)
	refuse("a chapter on a setlist item", `UPDATE recordings SET chapters_json = '[{"title":"a","start":0,"end":1,"item":2}]' WHERE id = ?`, rec)
	allow("a chapter the owner named", `UPDATE recordings SET chapters_json = '[{"title":"Intro","start":0,"end":1}]' WHERE id = ?`, rec)
	refuse("someone else's song (Origineel)", `UPDATE recordings SET kind = 'original' WHERE id = ?`, rec)
	refuse("a helper", `INSERT INTO recording_helpers(recording_id, member_id, added_at) VALUES (?, (SELECT id FROM members LIMIT 1), 0)`, rec)
	refuse("a band take made from it", `INSERT INTO recordings(workspace_id, name, day, size, source_id, source_rev) VALUES (?, 't', '2026-01-01', 1, ?, 1)`, wolven, rec)
	refuse("no owner", `INSERT INTO recordings(workspace_id, name, day, size, state) VALUES (NULL, 'x', '2026-01-01', 1, 'draft')`)
	refuse("unfinished", `INSERT INTO recordings(workspace_id, owner_account, name, day, size, state, visibility) VALUES (NULL, ?, 'x', '2026-01-01', 1, 'uploading', 'private')`, acct)
	refuse("media shared", `INSERT INTO media(workspace_id, owner_account, day, size, state, shared_at, created_at, updated_at) VALUES (NULL, ?, '2026-01-01', 1, 'ready', 1, 0, 0)`, acct)
	refuse("media on an event", `INSERT INTO media(workspace_id, owner_account, day, size, state, event_id, created_at, updated_at) VALUES (NULL, ?, '2026-01-01', 1, 'ready', 3, 0, 0)`, acct)
	allow("media of its owner", `INSERT INTO media(workspace_id, owner_account, day, size, state, created_at, updated_at) VALUES (NULL, ?, '2026-01-01', 1, 'ready', 0, 0)`, acct)
	// Closing a band never takes a row without one.
	if _, err := st.DB.Exec(`DELETE FROM workspaces WHERE id = ?`, wolven); err != nil {
		t.Fatal(err)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE id = ?`, rec).Scan(&n)
	if n != 1 {
		t.Fatal("a recording without a band went with a band")
	}
}

func TestLeaveKeepsOnlyNeverSharedFiles(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	private := uploadRec(t, anna, "Solo", false)
	photo := upload(t, anna, "n2026-11-01__0", "eigen", photoJPEG(t, 90, 60, 1), nil)
	withdrawn := uploadRec(t, anna, "Eerder gedeeld", true)
	if err := st.ShareRecording(ctx, ws, withdrawn, false); err != nil {
		t.Fatal(err)
	}
	other := uploadRec(t, bas, "Van Bas", false)
	// The rendered take has its own audio and stays with the band.
	cut := uploadRec(t, anna, "Gedeelde take", true)
	if _, err := st.DB.Exec(`UPDATE recordings SET source_id=?,source_rev=1 WHERE id=?`, private, cut); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO recording_copies(object_key,workspace_id,recording_id,target,digest) VALUES('fixture',?,?,'fixture','')`, ws, private); err != nil {
		t.Fatal(err)
	}
	setTierDB(t, st, anna, store.TierAanhang)
	want(t, anna.do("POST", "/api/band/leave", nil, nil), 200)
	var mine ownList
	want(t, anna.do("GET", "/api/me/recordings", nil, &mine), 200)
	if len(mine.Recordings) != 1 || mine.Recordings[0].ID != private || len(mine.Media) != 1 || mine.Media[0].ID != photo.ID {
		t.Fatalf("personal library after leaving: %+v", mine)
	}
	want(t, anna.do("GET", mine.Media[0].File, nil, nil), 200)
	want(t, bas.do("GET", "/api/recordings/"+itoa(cut)+"/audio", nil, nil), 200)
	want(t, bas.do("GET", "/api/recordings/"+itoa(withdrawn)+"/audio", nil, nil), 404)
	var n int
	if err := st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE workspace_id=? AND id IN (?,?,?) AND source_id IS NULL`, ws, cut, withdrawn, other).Scan(&n); err != nil || n != 3 {
		t.Fatalf("band recordings = %d, %v", n, err)
	}
	if err := st.DB.QueryRow(`SELECT workspace_id FROM recording_copies WHERE recording_id=?`, private).Scan(&n); err != nil || n != 0 {
		t.Fatalf("copy band = %d, %v", n, err)
	}
}

func TestDeleteAccountUnsharedFiles(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	private := uploadRec(t, anna, "Solo", false)
	shared := uploadRec(t, anna, "Repetitie", true)
	tray := upload(t, anna, "n2026-11-01__0", "eigen", photoJPEG(t, 90, 60, 1), nil)
	photo := upload(t, anna, "n2026-11-01__0", "groep", photoJPEG(t, 80, 60, 1), nil)
	want(t, anna.do("POST", "/api/media/share", map[string]any{"ids": []int64{photo.ID}}, nil), 200)
	want(t, anna.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, nil), 200)
	var n int
	if err := st.DB.QueryRow(`SELECT (SELECT count(*) FROM recordings WHERE id=?)+(SELECT count(*) FROM media WHERE id=?)`, private, tray.ID).Scan(&n); err != nil || n != 0 {
		t.Fatalf("private files after deleting account: %d, %v", n, err)
	}
	want(t, bas.do("GET", "/api/recordings/"+itoa(shared)+"/audio", nil, nil), 200)
	want(t, bas.do("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil), 200)
}

func TestPersonalLibrary(t *testing.T) {
	ts, st, _ := setupMedia(t, 1<<22, 1<<30)
	ws, _ := st.CreateWorkspace(t.Context(), "De Vinken")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	solo := cardUpload(t, a, "Solo", fakeMP3(1500))
	round := uploadRec(t, a, "Eigen ronde", false)
	if round != solo.ID {
		t.Fatal("fixture needs overlapping recording IDs")
	}
	card := map[string]any{"on": true, "name": "Anna", "sample_own": round}
	// The same account owns it, but a band still holds it.
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	if _, err := st.DB.Exec("UPDATE recordings SET workspace_id=NULL WHERE id=?", round); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	card["sample_rec"] = solo.ID
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	delete(card, "sample_rec")
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	path := "/api/muzikanten/" + itoa(cardID(t, a)) + "/opname"
	var list struct {
		Recordings []ownRecView
		Used       int64
	}
	want(t, a.do("GET", "/api/me/recordings?library=1", nil, &list), 200)
	if len(list.Recordings) != 2 || list.Used != 1500 {
		t.Fatalf("library = %+v", list)
	}
	for _, x := range list.Recordings {
		if !x.Shareable || x.Selected == x.Upload || x.Shown != x.Selected {
			t.Fatalf("unexpected selection %+v", x)
		}
		want(t, b.do("GET", x.Audio, nil, nil), 404)
	}
	// Both ids are 1. Old tabs address all rows by id alone.
	var legacy ownList
	want(t, a.do("GET", "/api/me/recordings", nil, &legacy), 200)
	if len(legacy.Recordings) != 1 || legacy.Recordings[0].Name != "Eigen ronde" || legacy.Card != 1 {
		t.Fatalf("legacy list %+v", legacy)
	}
	var picker struct{ Own ownList }
	want(t, a.do("GET", "/api/me/muzikantkaart", nil, &picker), 200)
	if len(picker.Own.Recordings) != 1 || picker.Own.Recordings[0].Name != "Solo" {
		t.Fatalf("legacy card %+v", picker)
	}
	want(t, a.do("GET", "/api/me/muzikantkaart?library=1", nil, &picker), 200)
	if len(picker.Own.Recordings) != 2 {
		t.Fatalf("library card %+v", picker)
	}
	var ov struct {
		Own     store.OwnSummary
		Storage struct{ Bytes, Private int64 }
	}
	want(t, a.do("GET", "/api/me/overzicht", nil, &ov), 200)
	if ov.Own.Recordings != 2 || ov.Own.Bytes != 21500 || ov.Storage.Bytes != 21500 || ov.Storage.Private != 1500 {
		t.Fatalf("storage %+v", ov)
	}
	code, body, _ := b.raw("GET", path+"?dl=1", nil, nil)
	if code != 200 || !bytes.Equal(body, fakeMP3(20000)[10:]) {
		t.Fatalf("sample %d, %d bytes", code, len(body))
	}
	want(t, a.do("DELETE", "/api/me/muzikantkaart", nil, nil), 204)
	want(t, b.do("GET", path, nil, nil), 404)
	want(t, a.do("GET", "/api/me/recordings?library=1", nil, &list), 200)
	if len(list.Recordings) != 2 || list.Recordings[0].Selected || list.Recordings[1].Selected {
		t.Fatalf("after deleting card %+v", list)
	}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	path = "/api/muzikanten/" + itoa(cardID(t, a)) + "/opname"
	want(t, a.do("DELETE", "/api/me/recordings/"+itoa(round), nil, nil), 204)
	want(t, b.do("GET", path, nil, nil), 404)
	want(t, a.do("GET", solo.Audio, nil, nil), 200)
	var mine struct{ Card store.MusicianCard }
	want(t, a.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	if mine.Card.SampleOwn != 0 {
		t.Fatal("deleted sample still selected")
	}
}

package server

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Own recordings on the Muzikantkaart (U71, DESIGN §7.0.5): private to the
// account until chosen as Zo klinkt het; then played, by the card's rule,
// to whoever may see the card and not to someone the person blocked;
// deleting the account deletes them, deleting the card keeps them; a quota
// per account.

// cardUpload uploads data as one of c's own recordings and completes it.
func cardUpload(t *testing.T, c *client, name string, data []byte) cardRecView {
	t.Helper()
	var rec cardRecView
	want(t, c.do("POST", "/api/me/opnames", map[string]any{"name": name, "size": len(data)}, &rec), 201)
	if code, body, _ := c.raw("PUT", "/api/me/opnames/"+itoa(rec.ID)+"/chunk?offset=0", data, nil); code != 200 {
		t.Fatalf("chunk = %d %s", code, body)
	}
	want(t, c.do("POST", "/api/me/opnames/"+itoa(rec.ID)+"/complete", map[string]any{"duration": 3}, &rec), 200)
	return rec
}

// cardRecReady waits until the server finished its work on id.
func cardRecReady(t *testing.T, c *client, id int64) cardRecView {
	t.Helper()
	for range 200 {
		var own struct{ Recordings []cardRecView }
		want(t, c.do("GET", "/api/me/opnames", nil, &own), 200)
		for _, r := range own.Recordings {
			if r.ID == id && r.State == "ready" && !r.Working {
				return r
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("recording %d never got ready", id)
	return cardRecView{}
}

func TestCardRecordingSessionSwitch(t *testing.T) {
	f := newReleaseFixture(t)
	want(t, f.a.do("POST", "/api/me/opnames", map[string]any{"size": 1024, "expected_account": -1}, nil), 409)
}

func TestCardRecordingVisibility(t *testing.T) {
	f := newReleaseFixture(t)
	rec := cardUpload(t, f.a, "Oefenen thuis", fakeMP3(1000))
	rec = cardRecReady(t, f.a, rec.ID)
	if !rec.Shareable || rec.Name != "Oefenen thuis" || string(rec.Peaks) == "[]" {
		t.Fatalf("after the server's work: %+v (%s)", rec, rec.Peaks)
	}
	// The listening copy is made without the file's tags.
	args, _ := os.ReadFile(filepath.Join(filepath.Dir(mustLookPath(t, "ffmpeg")), "args.log"))
	if !strings.Contains(string(args), "-map_metadata -1") {
		t.Fatalf("listening copy keeps metadata: %s", args)
	}
	// The owner plays it; nobody else, while it is not chosen.
	want(t, f.a.do("GET", rec.Audio, nil, nil), 200)
	want(t, f.other.do("GET", rec.Audio, nil, nil), 404)
	card := map[string]any{"on": true, "name": "Anna", "instruments": []string{"zang"}, "bands": []int64{}}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	anna := cardID(t, f.a)
	sample := "/api/muzikanten/" + itoa(anna) + "/opname"
	want(t, f.other.do("GET", sample, nil, nil), 404)
	var p cardPageRes
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(anna), nil, &p), 200)
	if p.Sample != nil {
		t.Fatalf("a recording not chosen is on the page: %+v", p.Sample)
	}

	// Someone else's recording, or both kinds of sample at once, is refused.
	card["sample_rec"] = rec.ID
	want(t, f.other.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	card["sample"] = int64(1)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	delete(card, "sample")
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)

	// Chosen: others who may see the card hear the listening copy.
	p = cardPageRes{}
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(anna), nil, &p), 200)
	if p.Sample == nil || !p.Sample.Own || p.Sample.Title != "Oefenen thuis" || p.Sample.Audio != sample || p.Sample.BandName != "" {
		t.Fatalf("Olga's page: %+v", p.Sample)
	}
	code, body, hdr := f.other.raw("GET", sample, nil, nil)
	if code != 200 || hdr.Get("Content-Type") != "audio/webm" || string(body) != "fake opus in webm" || !strings.Contains(hdr.Get("Cache-Control"), "no-store") {
		t.Fatalf("sample = %d %s %q", code, hdr.Get("Content-Type"), body)
	}
	want(t, f.fan.do("GET", sample, nil, nil), 403) // Muzikanten is for musicians: aanhang only with a card on (tiers.go musicianRoutes)
	// Not signed out, not someone Anna blocked.
	if code, _, _ := f.out.raw("GET", sample, nil, nil); code == 200 {
		t.Fatal("signed out hears the sample")
	}
	want(t, f.personal.do("GET", sample, nil, nil), 404)
	p = cardPageRes{}
	want(t, f.personal.do("GET", "/api/muzikanten/"+itoa(anna), nil, &p), 200)
	if p.Sample != nil {
		t.Fatalf("a blocked person sees the sample: %+v", p.Sample)
	}
	// The card switched off: gone for everyone else.
	card["on"] = false
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	want(t, f.other.do("GET", sample, nil, nil), 404)

	// Not audio: refused and dropped.
	var bad cardRecView
	want(t, f.a.do("POST", "/api/me/opnames", map[string]any{"name": "x", "size": 20}, &bad), 201)
	if code, _, _ := f.a.raw("PUT", "/api/me/opnames/"+itoa(bad.ID)+"/chunk?offset=0", []byte("<html>not audio</html"), nil); code != 415 {
		t.Fatalf("html chunk = %d", code)
	}
	want(t, f.a.do("GET", "/api/me/opnames/"+itoa(bad.ID)+"/audio", nil, nil), 404)

	// The quota per account.
	f.st.DB.Exec(`INSERT INTO server_settings(key, value) VALUES ('card_quota_mb', '1')`)
	var q map[string]any
	if code := f.a.do("POST", "/api/me/opnames", map[string]any{"name": "Lang", "size": 1 << 20}, &q); code != 507 || q["error"] != "quota" {
		t.Fatalf("over quota = %d %v", code, q)
	}

	// Deleting the card keeps the person's own recordings: they are the
	// account's, not the card's. The card and Zo klinkt het go; the
	// recording is private again and still plays for its owner.
	var before int
	f.st.DB.QueryRow(`SELECT count(*) FROM card_recordings WHERE account_id = (SELECT account_id FROM musician_cards WHERE id = ?)`, anna).Scan(&before)
	filesBefore, _ := os.ReadDir(filepath.Join(f.dir, "card"))
	want(t, f.a.do("DELETE", "/api/me/muzikantkaart", nil, nil), 204)
	var n int
	f.st.DB.QueryRow(`SELECT count(*) FROM card_recordings WHERE id = ?`, rec.ID).Scan(&n)
	if left, _ := os.ReadDir(filepath.Join(f.dir, "card")); before == 0 || n != 1 || len(left) != len(filesBefore) {
		t.Fatalf("after deleting the card: row %d (of %d), files %v (were %v)", n, before, left, filesBefore)
	}
	want(t, f.a.do("GET", rec.Audio, nil, nil), 200)
	want(t, f.other.do("GET", rec.Audio, nil, nil), 404)
	want(t, f.other.do("GET", sample, nil, nil), 404)
	var mine struct {
		Card struct {
			ID        int64
			SampleRec int64 `json:"sample_rec"`
		}
		Own struct{ Recordings []cardRecView }
	}
	want(t, f.a.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	if mine.Card.ID != 0 || len(mine.Own.Recordings) != 1 || mine.Own.Recordings[0].ID != rec.ID || mine.Own.Recordings[0].Name != "Oefenen thuis" {
		t.Fatalf("a deleted card: %+v", mine)
	}
	var list struct{ Recordings []cardRecView }
	want(t, f.a.do("GET", "/api/me/opnames", nil, &list), 200)
	if len(list.Recordings) != 1 || list.Recordings[0].ID != rec.ID {
		t.Fatalf("own recordings after deleting the card: %+v", list)
	}
	// A new card starts without Zo klinkt het; choosing the kept recording works again.
	card = map[string]any{"on": true, "name": "Anna", "instruments": []string{"zang"}, "bands": []int64{}}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	mine.Card.ID, mine.Card.SampleRec = 0, 0
	want(t, f.a.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	if mine.Card.ID == 0 || mine.Card.SampleRec != 0 {
		t.Fatalf("a new card: %+v", mine.Card)
	}
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(mine.Card.ID)+"/opname", nil, nil), 404)
	card["sample_rec"] = rec.ID
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(mine.Card.ID)+"/opname", nil, nil), 200)

	// Deleting the account deletes them, and retires a remote copy.
	cor := cardUpload(t, f.c, "Cor solo", fakeMP3(800))
	cardRecReady(t, f.c, cor.ID)
	f.st.DB.Exec(`UPDATE card_recordings SET object_key = 'k-cor', target = 's3', digest = 'd', remote_ok = 1 WHERE id = ?`, cor.ID)
	want(t, f.c.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, nil), 200)
	f.st.DB.QueryRow(`SELECT count(*) FROM card_recordings WHERE id = ?`, cor.ID).Scan(&n)
	var tomb int
	f.st.DB.QueryRow(`SELECT count(*) FROM recording_copies WHERE object_key = 'k-cor' AND recording_id IS NULL`).Scan(&tomb)
	left, _ := os.ReadDir(filepath.Join(f.dir, "card"))
	for _, e := range left {
		if strings.HasPrefix(e.Name(), itoa(cor.ID)+".") {
			t.Fatalf("after deleting the account a file stays: %s", e.Name())
		}
	}
	if n != 0 || tomb != 1 {
		t.Fatalf("after deleting the account: %d rows, tombstone %d", n, tomb)
	}
}

func mustLookPath(t *testing.T, name string) string {
	t.Helper()
	p, _ := FindFFmpeg("", "")
	if p == "" {
		t.Fatal("no fake ffmpeg")
	}
	return p
}

// Without ffmpeg: an mp3 or wav plays to others with its tags cut out; any
// other container waits for a listening copy and cannot be chosen.
func TestCardRecordingWithoutFFmpeg(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws1, _ := st.CreateWorkspace(t.Context(), "One")
	ws2, _ := st.CreateWorkspace(t.Context(), "Two")
	a := joined(t, ts, st, ws1, "Anna")
	x := joined(t, ts, st, ws2, "Xan")
	pcm := bytes.Repeat([]byte{1, 2}, 400)
	wav := testWav(pcm, "Geheime titel van Anna")
	rec := cardUpload(t, a, "Wav", wav)
	if !rec.Shareable || rec.Working {
		t.Fatalf("wav without ffmpeg: %+v", rec)
	}
	m4a := append([]byte("\x00\x00\x00\x18ftypM4A "), make([]byte, 200)...)
	other := cardUpload(t, a, "M4a", m4a)
	if other.Shareable {
		t.Fatalf("m4a without a listening copy is shareable: %+v", other)
	}
	card := map[string]any{"on": true, "name": "Anna", "instruments": []string{"zang"}, "sample_rec": other.ID}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	card["sample_rec"] = rec.ID
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	code, body, _ := x.raw("GET", "/api/muzikanten/"+itoa(cardID(t, a))+"/opname", nil, nil)
	if code != 200 || bytes.Contains(body, []byte("Geheime titel")) || !bytes.HasSuffix(body, pcm) || string(body[:4]) != "RIFF" ||
		int(binary.LittleEndian.Uint32(body[4:8])) != len(body)-8 {
		t.Fatalf("stripped wav = %d %q", code, body[:min(len(body), 64)])
	}
	// The owner gets the original.
	_, own, _ := a.raw("GET", rec.Audio, nil, nil)
	if !bytes.Equal(own, wav) {
		t.Fatal("the owner's playback is not the original")
	}
}

func testWav(pcm []byte, title string) []byte {
	var b bytes.Buffer
	chunk := func(id string, body []byte) {
		b.WriteString(id)
		binary.Write(&b, binary.LittleEndian, uint32(len(body)))
		b.Write(body)
		if len(body)%2 == 1 {
			b.WriteByte(0)
		}
	}
	fmtc := make([]byte, 16)
	binary.LittleEndian.PutUint16(fmtc[0:], 1)
	binary.LittleEndian.PutUint16(fmtc[2:], 1)
	binary.LittleEndian.PutUint32(fmtc[4:], 8000)
	binary.LittleEndian.PutUint32(fmtc[8:], 16000)
	binary.LittleEndian.PutUint16(fmtc[12:], 2)
	binary.LittleEndian.PutUint16(fmtc[14:], 16)
	b.WriteString("RIFF\x00\x00\x00\x00WAVE")
	chunk("fmt ", fmtc)
	chunk("LIST", append([]byte("INFOINAM"), append(binary.LittleEndian.AppendUint32(nil, uint32(len(title))), title...)...))
	chunk("data", pcm)
	out := b.Bytes()
	binary.LittleEndian.PutUint32(out[4:8], uint32(len(out)-8))
	return out
}

func TestStrippedMP3(t *testing.T) {
	audio := bytes.Repeat([]byte{0xFF, 0xFB, 0x90, 0x00}, 100)
	id3 := append([]byte("ID3\x04\x00\x00\x00\x00\x00\x14"), bytes.Repeat([]byte("T"), 20)...) // a 20-byte tag body
	v1 := append([]byte("TAG"), bytes.Repeat([]byte("x"), 125)...)
	file := append(append(append([]byte{}, id3...), audio...), v1...)
	r, err := strippedAudio(bytes.NewReader(file), "mp3", int64(len(file)))
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(r)
	if !bytes.Equal(got, audio) {
		t.Fatalf("stripped mp3: %d bytes, want %d", len(got), len(audio))
	}
	// Seeking within the view (Range requests).
	r.Seek(4, io.SeekStart)
	part := make([]byte, 4)
	io.ReadFull(r, part)
	if !bytes.Equal(part, audio[4:8]) {
		t.Fatal("seek in the stripped view")
	}
}

// Mijn gegevens downloaden holds the person's own card recordings: each
// original, wherever its placement keeps it, and eigen-opnames.json with
// name, day, duration and which one is Zo klinkt het. Never someone
// else's; an original that cannot be read now is marked missing.
func TestMyExportCardRecordings(t *testing.T) {
	conn, err := dbtest.Open(t.Context(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	remoteDir := t.TempDir()
	h := New(conn, WithRecordings(filepath.Join(t.TempDir(), "recordings"), 1<<20), func(s *server) {
		s.remote = recstore.Local(remoteDir)
		s.target = "private-fixture"
	}).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	st := &store.Store{DB: conn}
	ws1, _ := st.CreateWorkspace(t.Context(), "One")
	ws2, _ := st.CreateWorkspace(t.Context(), "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws2, "Bas")

	pcm := bytes.Repeat([]byte{3, 4}, 400)
	local := testWav(pcm, "Thuis")
	solo := cardUpload(t, a, "Thuis geoefend", local)
	card := map[string]any{"on": true, "name": "Anna", "instruments": []string{"zang"}, "sample_rec": solo.ID, "about": "Zingt graag tweede stem",
		"levels": map[string]any{"zang": map[string]any{"step": "podium", "line": "alt"}}}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	// Bas follows her card: who follows it is never in her export.
	want(t, b.do("PUT", "/api/muzikanten/"+itoa(cardID(t, a))+"/follow", map[string]any{"on": true}, nil), 200)
	if n := 0; st.DB.QueryRow(`SELECT count(*) FROM card_follows`).Scan(&n) != nil || n != 1 {
		t.Fatalf("Bas does not follow: %d", n)
	}

	// The next one goes to the recordings target and leaves this server.
	st.DB.Exec(`INSERT INTO server_settings(key, value) VALUES ('recording_storage', 's3')`)
	placed := testWav(bytes.Repeat([]byte{5, 6}, 300), "Ver weg")
	away := cardUpload(t, a, "Op de bucket", placed)
	placedAway := func(id int64) {
		for i := 0; ; i++ {
			c, _ := st.CardRecording(t.Context(), id)
			if c.Remote && !c.Local {
				return
			}
			if i > 200 {
				t.Fatalf("never placed: %+v", c)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	placedAway(away.ID)
	// One kept by a machine that is not linked now (moved there once the
	// server's own placement is done, so it does not write over it).
	gone := cardUpload(t, a, "Op de machine", testWav(pcm, "M"))
	placedAway(gone.ID)
	st.DB.Exec(`UPDATE card_recordings SET object_key = 'k-m', target = 'worker-7', remote_ok = 1, local_ok = 0 WHERE id = ?`, gone.ID)
	bas := testWav(bytes.Repeat([]byte{7, 8}, 200), "Bas")
	cardUpload(t, b, "Bas solo", bas)

	code, body, _ := a.raw("GET", "/api/account/export", nil, nil)
	if code != 200 {
		t.Fatalf("export = %d", code)
	}
	files := unzip(t, body)
	var recs []map[string]any
	if err := json.Unmarshal(files["eigen-opnames.json"], &recs); err != nil || len(recs) != 3 {
		t.Fatalf("eigen-opnames.json: %s (%s)", files["eigen-opnames.json"], zipNames(files))
	}
	byName := map[string]map[string]any{}
	for _, r := range recs {
		byName[r["name"].(string)] = r
	}
	today := time.Now().Format("2006-01-02")
	for name, data := range map[string][]byte{"Thuis geoefend": local, "Op de bucket": placed} {
		r := byName[name]
		path, _ := r["file"].(string)
		if !strings.HasPrefix(path, "eigen-opnames/") || !strings.HasSuffix(path, ".wav") || !bytes.Equal(files[path], data) {
			t.Fatalf("%s: file %v not the original (%s)", name, r["file"], zipNames(files))
		}
		if r["day"] != today || r["duration"].(float64) <= 0 || r["missing"] != nil {
			t.Fatalf("%s: %v", name, r)
		}
	}
	if byName["Thuis geoefend"]["zo_klinkt_het"] != true || byName["Op de bucket"]["zo_klinkt_het"] != false {
		t.Fatalf("Zo klinkt het: %v", recs)
	}
	if m := byName["Op de machine"]; m["file"] != nil || m["missing"] != true {
		t.Fatalf("unreadable original: %v", m)
	}
	for n, f := range files {
		if bytes.Equal(f, bas) {
			t.Fatalf("Bas's own recording in Anna's export: %s", n)
		}
	}
	// Her Muzikantkaart as she filled it in, with Zo klinkt het by name.
	var mk map[string]any
	if err := json.Unmarshal(files["muzikantkaart.json"], &mk); err != nil {
		t.Fatalf("muzikantkaart.json: %s", files["muzikantkaart.json"])
	}
	lv, _ := mk["levels"].(map[string]any)["zang"].(map[string]any)
	zk, _ := mk["zo_klinkt_het"].(map[string]any)
	if mk["name"] != "Anna" || mk["shown"] != true || mk["about"] != "Zingt graag tweede stem" || lv["step"] != "podium" || lv["line"] != "alt" ||
		zk["kind"] != "eigen_opname" || zk["name"] != "Thuis geoefend" || mk["updated_at"].(float64) <= 0 {
		t.Fatalf("muzikantkaart.json: %v", mk)
	}
	if s := string(files["muzikantkaart.json"]); strings.Contains(s, "Bas") || strings.Contains(s, "follow") || strings.Contains(s, "volg") {
		t.Fatalf("muzikantkaart.json tells who follows: %s", s)
	}
	if !strings.Contains(string(files["README.txt"]), "eigen-opnames.json") || !strings.Contains(string(files["README.txt"]), "muzikantkaart.json") {
		t.Fatal("README does not explain eigen-opnames.json")
	}
}

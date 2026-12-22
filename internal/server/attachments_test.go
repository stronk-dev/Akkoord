package server

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type attachRes struct {
	ID       int64
	Kind     string
	State    string
	Name     string
	Duration float64
	Message  int64
	Src      map[string]string
	Mine     bool
}

type attachMsg struct {
	ID          int64
	Body        string
	Attachments []attachRes
}

// attach uploads one attachment for conv and completes it.
func attach(t *testing.T, c *client, conv int64, name string, data []byte, extra map[string]any) attachRes {
	t.Helper()
	req := map[string]any{"name": name, "size": len(data), "client_key": "a-" + name}
	for k, v := range extra {
		req[k] = v
	}
	var it attachRes
	if code := c.do("POST", "/api/convs/"+itoa(conv)+"/attachments", req, &it); code != 201 {
		t.Fatalf("create attachment %s = %d", name, code)
	}
	if code, got := mChunk(c, it.ID, 0, data); code != 200 || got != int64(len(data)) {
		t.Fatalf("chunk %s = %d %d", name, code, got)
	}
	var done attachRes
	if code := c.do("POST", "/api/media/"+itoa(it.ID)+"/complete", nil, &done); code != 200 {
		t.Fatalf("complete %s = %d", name, code)
	}
	return done
}

func voiceWebM() []byte {
	return append([]byte("\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01webm-opus-voice"), bytes.Repeat([]byte{7}, 400)...)
}

func pdfFile() []byte {
	return append([]byte("%PDF-1.4\n% setlijst zaterdag\n"), bytes.Repeat([]byte("x"), 300)...)
}

// TestConversationAttachments: a photo, a voice message and a file in a
// private conversation reach its readers and nobody else in the band; the
// location is out of the photo; a file is a download; a file at a song's
// thread; aanhang reads the Aanhang channel's photo but sends nothing;
// deleting the message deletes them; the export has them; an unsent one is
// swept after a week.
func TestConversationAttachments(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Een")
	other, _ := st.CreateWorkspace(ctx, "Twee")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	cor := joined(t, ts, st, ws, "Cor")
	d := joined(t, ts, st, ws, "Dirk")
	setTierDB(t, st, d, store.TierAanhang)
	x := joined(t, ts, st, other, "Xander")

	var pc store.Conv
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Na de repetitie", "people": []int64{memberID(t, b)}}, &pc); code != 201 {
		t.Fatalf("private = %d", code)
	}
	cch, cclose := stream(t, cor, "pageC")
	defer cclose()
	next(t, cch, "presence")

	photo := attach(t, a, pc.ID, "IMG_0042.jpg", photoJPEG(t, 120, 80, 1), nil)
	voice := attach(t, a, pc.ID, "spraakbericht.webm", voiceWebM(), map[string]any{"voice": true, "duration": 30.4})
	file := attach(t, a, pc.ID, "setlijst.pdf", pdfFile(), nil)
	if photo.Kind != "photo" || voice.Kind != "voice" || file.Kind != "file" || voice.Duration != 30.4 || photo.State != "ready" {
		t.Fatalf("kinds = %+v %+v %+v", photo, voice, file)
	}
	files := func(it attachRes) []string {
		id := "/api/media/" + itoa(it.ID)
		return []string{id, id + "/file?v=o", id + "/file?v=t", id + "/file?v=d"}
	}
	// Unsent: only Anna.
	if code, _, _ := b.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil); code != 404 {
		t.Fatalf("Bas reads an unsent attachment = %d", code)
	}
	if code, _, _ := a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil); code != 200 {
		t.Fatalf("Anna reads her unsent attachment = %d", code)
	}
	// Someone else's upload cannot be sent; the tray share does not take it.
	if code, _ := post(t, b, pc.ID, map[string]any{"attachments": []int64{photo.ID}}); code != 409 {
		t.Fatalf("Bas sends Anna's attachment = %d", code)
	}
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{photo.ID}}, nil)

	var sent attachMsg
	if code := a.do("POST", "/api/convs/"+itoa(pc.ID)+"/messages", map[string]any{"text": "", "attachments": []int64{photo.ID, voice.ID, file.ID}}, &sent); code != 201 || len(sent.Attachments) != 3 {
		t.Fatalf("send = %d %+v", code, sent)
	}
	// Sent once: the same ids cannot go again.
	if code, _ := post(t, a, pc.ID, map[string]any{"attachments": []int64{photo.ID}}); code != 409 {
		t.Fatalf("send twice = %d", code)
	}

	// Bas reads them in the conversation and opens each.
	var cv struct {
		Messages []attachMsg
	}
	b.do("GET", "/api/convs/"+itoa(pc.ID), nil, &cv)
	if len(cv.Messages) != 1 || len(cv.Messages[0].Attachments) != 3 || cv.Messages[0].Attachments[1].Src["o"] == "" {
		t.Fatalf("Bas's view = %+v", cv)
	}
	code, orig, _ := b.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil)
	if code != 200 || bytes.Contains(orig, []byte("GPS")) || bytes.Contains(orig, []byte("Utrecht")) {
		t.Fatalf("photo for Bas = %d, location removed: %v", code, !bytes.Contains(orig, []byte("GPS")))
	}
	if code, body, hdr := b.raw("GET", "/api/media/"+itoa(voice.ID)+"/file?v=o", nil, nil); code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "audio/webm") || !bytes.Equal(body, voiceWebM()) {
		t.Fatalf("voice for Bas = %d %q", code, hdr.Get("Content-Type"))
	}
	if code, _, hdr := b.raw("GET", "/api/media/"+itoa(file.ID)+"/file?v=o", nil, nil); code != 200 || !strings.HasPrefix(hdr.Get("Content-Disposition"), "attachment") || !strings.Contains(hdr.Get("Content-Disposition"), "setlijst.pdf") {
		t.Fatalf("file for Bas = %d %q", code, hdr.Get("Content-Disposition"))
	}
	var convs []store.Conv
	b.do("GET", "/api/convs", nil, &convs)
	for _, c := range convs {
		if c.ID == pc.ID && c.LastAttach != "photo" {
			t.Fatalf("list preview = %+v", c)
		}
	}

	// Cor, in the band but not in the conversation, and Xander get nothing.
	for _, who := range []*client{cor, x, d} {
		for _, it := range []attachRes{photo, voice, file} {
			for _, p := range files(it) {
				if code, _, _ := who.raw("GET", p, nil, nil); code != 404 {
					t.Errorf("outsider GET %s = %d", p, code)
				}
			}
			if code := who.do("DELETE", "/api/media/"+itoa(it.ID), nil, nil); code != 404 && code != 403 {
				t.Errorf("outsider deletes = %d", code)
			}
		}
	}
	for _, p := range []string{"/api/media/nights", "/api/videos", "/api/convs", "/api/notices", "/api/media?night=n2026-12-12_avond_0"} {
		if _, body, _ := cor.raw("GET", p, nil, nil); strings.Contains(string(body), "IMG_0042") || strings.Contains(string(body), "setlijst") {
			t.Errorf("Cor's %s names an attachment: %s", p, body)
		}
	}
	end := time.After(300 * time.Millisecond)
	for wait := true; wait; {
		select {
		case ev := <-cch:
			if ev.Topic == "talk" && strings.Contains(ev.Path, "/api/convs/"+itoa(pc.ID)) || ev.Topic == "media" {
				t.Fatalf("Cor got an event: %+v", ev)
			}
		case <-end:
			wait = false
		}
	}
	// Bas's notice names no part of it (push and mail use the same line).
	_, nb, _ := b.raw("GET", "/api/notices", nil, nil)
	if strings.Contains(string(nb), "setlijst") || strings.Contains(string(nb), "IMG_0042") {
		t.Fatalf("notice names an attachment: %s", nb)
	}

	// A file at a song: the song's thread.
	var song struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]any{"body": "Title: Na de repetitie\n\n[Couplet]\nC\nla la\n"}, &song)
	var th store.Conv
	if code := a.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Akkoorden", "song": song.ID}, &th); code != 201 {
		t.Fatalf("song thread = %d", code)
	}
	tab := attach(t, b, th.ID, "akkoorden.pdf", pdfFile(), nil)
	if code, m := post(t, b, th.ID, map[string]any{"text": "zo speel ik hem", "attachments": []int64{tab.ID}}); code != 201 || m.Body != "zo speel ik hem" {
		t.Fatalf("file at a song = %d", code)
	}
	if code, _, _ := cor.raw("GET", "/api/media/"+itoa(tab.ID)+"/file?v=o", nil, nil); code != 200 {
		t.Fatalf("Cor opens the song's file = %d", code)
	}
	if code, _, _ := d.raw("GET", "/api/media/"+itoa(tab.ID)+"/file?v=o", nil, nil); code != 404 {
		t.Fatalf("aanhang opens a file at a song = %d", code)
	}

	// Aanhang reads the Aanhang channel's photo, but sends nothing.
	aan := channel(t, a, "Aanhang")
	pic := attach(t, a, aan.ID, "podium.jpg", photoJPEG(t, 60, 40, 1), nil)
	if code, _ := post(t, a, aan.ID, map[string]any{"text": "Zaterdag!", "attachments": []int64{pic.ID}}); code != 201 {
		t.Fatalf("aanhang channel photo = %d", code)
	}
	if code, _, _ := d.raw("GET", "/api/media/"+itoa(pic.ID)+"/file?v=d", nil, nil); code != 200 {
		t.Fatalf("aanhang sees the Aanhang channel's photo = %d", code)
	}
	if code := d.do("POST", "/api/convs/"+itoa(aan.ID)+"/attachments", map[string]any{"name": "x.jpg", "size": 10, "client_key": "d1"}, nil); code != 403 {
		t.Fatalf("aanhang uploads = %d", code)
	}
	// Not in a 1-on-1, a space or a post: their readers are outside the band.
	if code := x.do("POST", "/api/convs/"+itoa(pc.ID)+"/attachments", map[string]any{"name": "x.jpg", "size": 10, "client_key": "x1"}, nil); code != 404 {
		t.Fatalf("another band uploads = %d", code)
	}

	// The export holds Anna's own attachments with their conversation.
	_, zbody, _ := a.raw("GET", "/api/account/export", nil, nil)
	zf := unzip(t, zbody)
	var media []map[string]any
	json.Unmarshal(zf["fotos-en-videos.json"], &media)
	got := 0
	for _, m := range media {
		if c, _ := m["conversation"].(float64); int64(c) == pc.ID {
			got++
		}
	}
	if got != 3 {
		t.Fatalf("export attachments = %d in %s", got, zf["fotos-en-videos.json"])
	}

	// Deleting the message deletes its attachments, for everyone.
	if code := a.do("DELETE", "/api/messages/"+itoa(sent.ID), nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	for _, it := range []attachRes{photo, voice, file} {
		if code, _, _ := b.raw("GET", "/api/media/"+itoa(it.ID)+"/file?v=o", nil, nil); code != 404 {
			t.Fatalf("after delete Bas GET = %d", code)
		}
		if _, err := st.MediaByID(ctx, ws, it.ID); err == nil {
			t.Fatal("row stays after its message went")
		}
	}

	// An unsent one goes after a week.
	left := attach(t, a, pc.ID, "vergeten.pdf", pdfFile(), nil)
	st.DB.Exec(`UPDATE media SET created_at = ? WHERE id = ?`, time.Now().Add(-8*24*time.Hour).UnixMilli(), left.ID)
	attach(t, a, pc.ID, "nieuw.pdf", pdfFile(), nil)
	var kept int
	st.DB.QueryRow(`SELECT count(*) FROM media WHERE name = 'vergeten.pdf'`).Scan(&kept)
	if kept != 0 {
		t.Fatal("unsent attachment kept after a week")
	}
}

package frameworks_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os/exec"
	"strings"
	"testing"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
)

func testChapter(t *testing.T, data []byte) (*fw.Client, *fwfake.Fake, string, fw.DVRChapter) {
	t.Helper()
	ctx := t.Context()
	f := fwfake.New()
	f.AutoSignal = true
	f.ChapterBytes = data
	api, err := fw.New(fwfake.Endpoint, "test", f)
	if err != nil {
		t.Fatal(err)
	}
	id, err := api.CreateBroadcast(ctx, "ak-test-stream-1", true)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := api.BroadcastState(ctx, id); err != nil || !ok {
		t.Fatal("no source", err)
	}
	recs, err := api.BroadcastRecordings(ctx, id)
	if err != nil || len(recs) != 1 {
		t.Fatal("recording", err)
	}
	remote := recs[0].DeleteID
	if ch, err := api.DVRChapters(ctx, remote); err != nil || len(ch) > 0 {
		t.Fatal("open chapter leaked", ch, err)
	}
	if err := api.RetainDVR(ctx, remote, 30); err != fw.Invalid {
		t.Fatal("retained active stream", err)
	}
	if err := api.EndPublisher(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	chapters, err := api.DVRChapters(ctx, remote)
	if err != nil || len(chapters) != 1 {
		t.Fatal("missing chapter", err)
	}
	ch := chapters[0]
	if !ch.Complete || ch.ID == "" || ch.ID == remote || ch.ID == recs[0].PlaybackID || ch.From != recs[0].CreatedAt.UnixMilli() || ch.To-ch.From != 5000 {
		t.Fatal("wrong chapter", ch)
	}
	return api, f, remote, ch
}

func TestDVRDownloadAndRetention(t *testing.T) {
	ctx := t.Context()
	data := []byte("synthetic recording")
	api, f, remote, ch := testChapter(t, data)
	if _, _, err := api.DownloadChapter(ctx, remote); err != fw.Missing {
		t.Fatal("download by parent ID", err)
	}
	r, n, err := api.DownloadChapter(ctx, ch.ID)
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(r)
	r.Close()
	if err != nil || n != int64(len(data)) || !bytes.Equal(data, got) {
		t.Fatal(n, got, err)
	}
	f.Corrupt = true
	if _, _, err := api.DownloadChapter(ctx, ch.ID); err != fw.Invalid {
		t.Fatal("short chapter", err)
	}
	if err := api.RetainDVR(ctx, remote, 30); err != nil || f.Objects[remote].Expires < time.Now().Unix()+29*86400 {
		t.Fatal("finite retention", err)
	}
	if err := api.RetainDVR(ctx, remote, 0); err != nil || f.Objects[remote].Expires != 0 {
		t.Fatal("indefinite retention", err)
	}
	if err := api.Delete(ctx, f.Objects[remote]); err != nil {
		t.Fatal(err)
	}
	if _, err := api.DVRChapters(ctx, remote); err != fw.Missing {
		t.Fatal("deleted recording", err)
	}
	if _, _, err := api.DownloadChapter(ctx, ch.ID); err != fw.Missing {
		t.Fatal("deleted chapter", err)
	}
	before := len(f.Calls)
	if api.RetainDVR(ctx, remote, -1) != fw.Invalid || len(f.Calls) != before {
		t.Fatal("negative retention sent")
	}
}

// The CLI transport used in the live archive journey synthesizes its own
// media. Check that fixture when the optional media tools are installed.
func TestDVRFakeMedia(t *testing.T) {
	if testing.Short() {
		t.Skip("media fixture")
	}
	for _, tool := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skip("media tools unavailable")
		}
	}
	api, _, _, ch := testChapter(t, nil)
	r, n, err := api.DownloadChapter(t.Context(), ch.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	cmd := exec.CommandContext(t.Context(), "ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", "pipe:0")
	cmd.Stdin = r
	got, err := cmd.Output()
	if err != nil || n == 0 || !bytes.Contains(got, []byte("video")) || !bytes.Contains(got, []byte("audio")) {
		t.Fatal("unplayable archive fixture", string(got), err)
	}
}

type dvrRoundTrip func(*http.Request) string

func (rt dvrRoundTrip) RoundTrip(req *http.Request) (*http.Response, error) {
	defer req.Body.Close()
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(rt(req)))}, nil
}

func TestDVRFinalizedPrefix(t *testing.T) {
	state, id := "FINALIZING", "b"
	rt := dvrRoundTrip(func(r *http.Request) string {
		var q struct {
			OperationName, Query string
			Variables            struct{ After string }
		}
		if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
			t.Fatal(err)
		}
		if q.OperationName == "RetainDVR" {
			return `{"data":{"updateMediaRetention":{"__typename":"EffectiveRetention","retentionDays":30}}}`
		}
		if q.OperationName != "DVRChapters" || !strings.Contains(q.Query, "playbackId") {
			t.Fatal("wrong operation")
		}
		if q.Variables.After == "" {
			return `{"data":{"dvrRecording":{"status":"completed","chapters":{"nodes":[{"state":"FROZEN","startMs":1e3,"endMs":2000.0,"playbackId":"a"}],"pageInfo":{"hasNextPage":true,"endCursor":"next"}}}}}`
		}
		if q.Variables.After != "next" {
			t.Fatal("bad cursor")
		}
		return `{"data":{"dvrRecording":{"status":"completed","chapters":{"nodes":[{"state":"` + state + `","startMs":2000,"endMs":3000,"playbackId":"` + id + `"}],"pageInfo":{"hasNextPage":false}}}}}`
	})
	api, err := fw.New(fwfake.Endpoint, "test", rt)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	got, err := api.DVRChapters(ctx, "recording")
	if err != nil || len(got) != 1 || got[0].ID != "a" || got[0].Complete {
		t.Fatal("unfinished tail", got, err)
	}
	state = "RECLAIMED"
	got, err = api.DVRChapters(ctx, "recording")
	if err != nil || len(got) != 2 || got[0].Complete || !got[1].Complete || got[1].ID != "b" {
		t.Fatal("whole recording", got, err)
	}
	id = "a"
	if _, err = api.DVRChapters(ctx, "recording"); err != fw.Invalid {
		t.Fatal("duplicate chapter", err)
	}
	state = "FAILED_PERMANENT"
	if _, err = api.DVRChapters(ctx, "recording"); err != fw.Invalid {
		t.Fatal("broken timeline", err)
	}
	if err = api.RetainDVR(ctx, "recording", 0); err != fw.Invalid {
		t.Fatal("capped retention mistaken for indefinite", err)
	}
}

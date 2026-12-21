package fwfake

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
)

type fakeChapter struct {
	id   string
	from int64
	done bool
}

func (f *Fake) startDVR(id string, b *fakeBroadcast) string {
	hash, start := fw.RandomID(), time.Now().UTC()
	f.chapters[hash] = &fakeChapter{id: fw.RandomID(), from: start.UnixMilli()}
	size := int64(len(f.ChapterBytes))
	if size == 0 {
		size = 1200
	} // estimate while the source is live
	b.recordings = append(b.recordings, m{"kind": "DVR", "deleteId": hash, "playbackId": fw.RandomID(), "sizeBytes": size, "createdAt": start})
	f.Objects[hash] = fw.Object{Kind: "dvr", ID: hash, Name: f.Objects[id].Name, Bytes: size}
	return hash
}

func (f *Fake) signal(id string, b *fakeBroadcast, live bool, viewers int) {
	if b.record && live && !b.live {
		f.startDVR(id, b)
	}
	if !live && b.live && len(b.recordings) > 0 {
		hash, _ := b.recordings[len(b.recordings)-1]["deleteId"].(string)
		if ch := f.chapters[hash]; ch != nil && !ch.done {
			ch.done = true
			if f.AutoSignal && f.ChapterBytes == nil {
				f.ChapterBytes = sampleChapter()
			}
			if len(f.ChapterBytes) > 0 {
				o := f.Objects[hash]
				o.Bytes, o.Seconds = int64(len(f.ChapterBytes)), 5
				f.Objects[hash] = o
				b.recordings[len(b.recordings)-1]["sizeBytes"] = o.Bytes
			}
		}
	}
	b.live, b.viewers = live, viewers
}

// Generate once, only when a synthetic stream actually gets archived. The
// on-disk mux writes the same seekable MKV metadata as a saved chapter.
func sampleChapter() []byte {
	dir, err := os.MkdirTemp("", "akkoord-dvr-")
	if err != nil {
		return nil
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "chapter.mkv")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error",
		"-f", "lavfi", "-i", "testsrc2=size=160x90:rate=12:duration=5",
		"-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=5",
		"-threads", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-shortest", path).Run() != nil {
		return nil
	}
	data, _ := os.ReadFile(path)
	return data
}

func (f *Fake) dvr(op, id string, in m) (m, int) {
	switch op {
	case "DVRChapters":
		ch := f.chapters[id]
		if ch == nil {
			return m{"dvrRecording": nil}, 200
		}
		status, state := "recording", "OPEN"
		if ch.done {
			status, state = "completed", "FINALIZED"
		}
		if f.Status[id] != "" {
			status = f.Status[id]
		}
		node := m{"state": state, "playbackId": ch.id, "startMs": ch.from, "endMs": ch.from + 5000}
		return m{"dvrRecording": m{"status": status, "isExpired": false, "chapters": m{"nodes": []m{node}, "pageInfo": m{"hasNextPage": false}}}}, 200
	case "RetainDVR":
		remote, _ := in["targetId"].(string)
		days, ok := in["retentionDays"].(float64)
		ch := f.chapters[remote]
		if ch == nil {
			return m{"updateMediaRetention": m{"__typename": "NotFoundError"}}, 200
		}
		if !ch.done || in["targetType"] != "DVR" || !ok || days < 0 {
			return m{"updateMediaRetention": m{"__typename": "ValidationError"}}, 200
		}
		o := f.Objects[remote]
		o.Expires = 0
		if days > 0 {
			o.Expires = time.Now().Unix() + int64(days)*86400
		}
		f.Objects[remote] = o
		return m{"updateMediaRetention": m{"__typename": "EffectiveRetention", "retentionDays": days}}, 200
	case "DownloadChapter":
		for hash, ch := range f.chapters {
			if ch.id != id || !ch.done {
				continue
			}
			if f.ChapterBytes == nil {
				f.ChapterBytes = sampleChapter()
			}
			if len(f.ChapterBytes) == 0 {
				return nil, 503
			}
			return m{"createMediaDownload": m{"__typename": "MediaDownload", "url": "https://chapters.test/" + hash, "sizeBytes": len(f.ChapterBytes)}}, 200
		}
		return m{"createMediaDownload": m{"__typename": "NotFoundError"}}, 200
	}
	return nil, 400
}

func (f *Fake) chapterResponse(req *http.Request) (*http.Response, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if req.Method != "GET" || req.Header.Get("Authorization") != "" || req.Header.Get("Cookie") != "" {
		return nil, fw.Auth
	}
	if ch := f.chapters[strings.TrimPrefix(req.URL.Path, "/")]; ch == nil || !ch.done || len(f.ChapterBytes) == 0 {
		return nil, fw.Missing
	}
	data := f.ChapterBytes
	if f.Corrupt {
		data = data[:len(data)-1]
	}
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data)), Request: req}, nil
}

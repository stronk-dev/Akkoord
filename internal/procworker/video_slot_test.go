//go:build linux || darwin

package procworker

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/stemload"
)

func TestVideoLease(t *testing.T) {
	for _, tc := range []struct {
		name                            string
		gpuFailure, busy, veto, lowOnly bool
		hardware, software              int
	}{
		{"both copies", false, false, false, false, 2, 0},
		{"driver failure", true, false, false, false, 1, 2},
		{"driver failure while busy", true, true, false, false, 1, 0},
		{"driver failure on small copy", true, true, false, false, 2, 0},
		{"busy after download", false, true, true, false, 0, 0},
		{"low only", false, false, false, true, 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			write := func(name, body string) string {
				path := filepath.Join(dir, name)
				if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0700); err != nil {
					t.Fatal(err)
				}
				return path
			}
			fp := write("ffprobe", `echo '{"format":{"duration":"1"},"streams":[{"codec_type":"video","codec_name":"hevc","color_transfer":"smpte2084","width":3840,"height":2160}]}'`)
			fail := ""
			if tc.gpuFailure {
				fail = `case " $* " in *" h264_nvenc "*) exit 1;; esac`
				if tc.hardware == 2 {
					fail = `case " $* " in *" h264_nvenc "*"low.mp4 "*) exit 1;; esac`
				}
			}
			ff := write("ffmpeg", `printf '%s|%s\n' "$CUDA_VISIBLE_DEVICES" "$*" >>"$0.log"
for out in "$@"; do :; done
printf 'partial' >"$out"
`+fail+`
printf 'verified' >"$out"`)
			var mu sync.Mutex
			calls := map[string]int{}
			r, _ := fixture(t, "", func(w http.ResponseWriter, req *http.Request) {
				mu.Lock()
				defer mu.Unlock()
				path := req.URL.Path
				calls[path]++
				if path == "/source" {
					w.Write([]byte("test"))
					return
				}
				if strings.HasPrefix(path, "/output/") {
					body, _ := io.ReadAll(req.Body)
					if string(body) != "verified" {
						t.Errorf("incomplete copy %q", body)
					}
				}
				w.WriteHeader(http.StatusNoContent)
			})
			load := stemload.VideoCapacity{GPUs: []string{"GPU-fixture"}}
			p := &videoPool{enc: VideoEncoders{Software: true, GPUs: load.GPUs, SessionLimit: 1}, sample: func(context.Context, int) stemload.VideoCapacity { return load }}
			r.jobs = &jobs{tools: mediaproc.Tools{FFmpeg: ff, FFprobe: fp}, video: p, slots: map[string]int{"video": 1}}
			slot := p.acquire(t.Context())
			if slot == nil || slot.gpu == "" || p.acquire(t.Context()) != nil {
				t.Fatal("exclusive GPU reservation missing")
			}
			load.CPU = !tc.busy
			if tc.veto {
				load.GPUs = nil
			}
			r.derive(t.Context(), claim{Kind: "mstream", Key: strings.Repeat("ab", 32), Lease: "lease", Size: 4, Duration: 1, DeadlineS: 60, Recipe: recipe{Low: true, LowOnly: tc.lowOnly}, video: slot})
			slot.release()
			if tc.gpuFailure {
				load.CPU = false
				if p.acquire(t.Context()) != nil {
					t.Fatal("driver failure did not back off")
				}
			}
			log, _ := os.ReadFile(ff + ".log")
			s := string(log)
			if strings.Count(s, "h264_nvenc") != tc.hardware || strings.Count(s, "libx264") != tc.software {
				t.Fatalf("encoders: %s", s)
			}
			if tc.hardware > 0 {
				for _, arg := range []string{"GPU-fixture|", "-hwaccel cuda", "scale_cuda=", ":format=p010le", "tonemap=tonemap=hable", "hwupload_cuda", "-map_metadata -1", "-map_chapters -1", "+faststart"} {
					if !strings.Contains(s, arg) {
						t.Errorf("missing %s in %s", arg, s)
					}
				}
			}
			mu.Lock()
			defer mu.Unlock()
			if calls["/fail"] != 0 {
				t.Fatal(calls)
			}
			if tc.busy {
				if calls["/yield"] != 1 || calls["/complete"] != 0 || calls["/output/stream.mp4"] != 0 || calls["/output/low.mp4"] != 0 {
					t.Fatal(calls)
				}
			} else if calls["/complete"] != 1 || calls["/yield"] != 0 || calls["/output/low.mp4"] != 1 || (calls["/output/stream.mp4"] == 1) == tc.lowOnly {
				t.Fatal(calls)
			}
		})
	}
}

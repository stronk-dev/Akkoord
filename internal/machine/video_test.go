//go:build linux || darwin

package machine

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestMachineVideoCheck(t *testing.T) {
	// All executables, including GPU telemetry, are fixtures. A compiled
	// encoder whose synthetic transcode fails cannot advertise mstream.
	tmp := t.TempDir()
	t.Setenv("PATH", tmp)
	write := func(name, body string) string {
		path := filepath.Join(tmp, name)
		if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0700); err != nil {
			t.Fatal(err)
		}
		return path
	}
	const uuid = "GPU-11111111-2222-3333-4444-555555555555"
	write("nvidia-smi", "echo '2,"+uuid+",15,5,0,5000,0'")
	fp := write("ffprobe", `echo '{"format":{"duration":"0.3"},"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv420p","width":600,"height":480},{"codec_type":"audio","codec_name":"aac"}]}'`)
	ff := write("ffmpeg", `case " $* " in
        *" -encoders "*) echo " libopus libx264 h264_nvenc ";;
        *" libopus "*) printf '\032\105\337\243';;
        *" libx264 "*) exit 1;;
        *" h264_nvenc "*)
           [ "$CUDA_VISIBLE_DEVICES" = "`+uuid+`" ] || exit 1
           case " $* " in
              *" -hwaccel cuda "*"scale_cuda="*) echo "checked" > "$0.ok";;
              *" color="*) :;;
              *) exit 1;;
           esac;;
        *) exit 1;;
    esac`)
	p := Probe{FFmpeg: ff, FFprobe: fp, Restrict: []string{"mstream"}, Devices: "cpu"}
	if q := p.Run(t.Context()); len(q.Kinds) != 0 {
		t.Fatal("listing alone advertised H.264", q)
	}
	p.Devices = "2"
	q, v := p.Check(t.Context())
	if !slices.Equal(q.Kinds, []string{"mstream"}) || v.Software || !slices.Equal(v.GPUs, []string{uuid}) {
		t.Fatal(q, v)
	}
	if _, err := os.Stat(ff + ".ok"); err != nil {
		t.Fatal("no scaled round trip", err)
	}
	wire, _ := json.Marshal(q)
	if strings.Contains(string(wire), uuid) || strings.Contains(string(wire), tmp) {
		t.Fatal("private capability data on link")
	}
	p.VideoOff = true
	if len(p.Run(t.Context()).Kinds) != 0 {
		t.Fatal("zero video slots advertised mstream")
	}
	p.VideoOff = false
	write("nvidia-smi", "echo '2,"+uuid+",15,5,0,5000,1'")
	if len(p.Run(t.Context()).Kinds) != 0 {
		t.Fatal("opened an occupied session")
	}
	write("ffmpeg", "exit 0")
	write("ffprobe", `echo '{"format":{"duration":"0.3"},"streams":[{"codec_type":"video","codec_name":"hevc","width":640,"height":512}]}'`)
	if len(p.Run(t.Context()).Kinds) != 0 {
		t.Fatal("advertised a failed playback output check")
	}
}

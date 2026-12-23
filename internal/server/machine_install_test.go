package server

import (
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/version"
)

// Machine toevoegen offers a docker run line and a download line for a
// machine of this release: a release build names its own image tag, any
// other build the newest release. The code response says whether the
// listener is loopback only (then the container needs the host's network).
func TestMachineInstallLines(t *testing.T) {
	for v, want := range map[string]machineFrom{
		"v2026.12.22":            {machineImage + ":v2026.12.22", machineImage + ":v2026.12.22-cuda", machineImage + ":v2026.12.22-parts", version.Source + "/releases/download/v2026.12.22/akkoord-linux-amd64"},
		"v2026.12.22.2":          {machineImage + ":v2026.12.22.2", machineImage + ":v2026.12.22.2-cuda", machineImage + ":v2026.12.22.2-parts", version.Source + "/releases/download/v2026.12.22.2/akkoord-linux-amd64"},
		"v2026.12.22-3-gabcdef1": {machineImage + ":latest", machineImage + ":cuda", machineImage + ":parts", version.Source + "/releases/latest/download/akkoord-linux-amd64"},
		"dev":                    {machineImage + ":latest", machineImage + ":cuda", machineImage + ":parts", version.Source + "/releases/latest/download/akkoord-linux-amd64"},
		"v2026.12.22-dirty":      {machineImage + ":latest", machineImage + ":cuda", machineImage + ":parts", version.Source + "/releases/latest/download/akkoord-linux-amd64"},
	} {
		if got := machineInstall(v); got != want {
			t.Errorf("%s: %+v, want %+v", v, got, want)
		}
	}

	r := machineSetup(t)
	var out struct {
		Code, Image, Binary string
		Loopback            bool
	}
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "nas"}, &out), 200)
	if !strings.HasPrefix(out.Code, "AKM1-") || out.Image != machineImage+":latest" || !out.Loopback || !strings.HasSuffix(out.Binary, "/akkoord-linux-amd64") {
		t.Fatalf("code response: %+v", out)
	}
	// The JSON field is image_cuda.
	var raw map[string]any
	want(t, r.ad.do("POST", "/api/admin/machines/codes", map[string]any{"name": "nas2"}, &raw), 200)
	if raw["image_cuda"] != machineImage+":cuda" || raw["image_parts"] != machineImage+":parts" {
		t.Fatalf("image_cuda, image_parts: %v %v", raw["image_cuda"], raw["image_parts"])
	}
}

// The machine images run `akkoord machine` with the state in /state, owned
// by the unprivileged user, so the docker run line's named volume starts
// with the right owner and the code comes from AKKOORD_MACHINE_CODE.
func TestDockerfileMachineStages(t *testing.T) {
	b, err := os.ReadFile("../../Dockerfile")
	if err != nil {
		t.Fatal(err)
	}
	stages := map[string]string{}
	var name string
	for _, line := range strings.Split(string(b), "\n") {
		if m := regexp.MustCompile(`^FROM .* AS (\S+)`).FindStringSubmatch(line); m != nil {
			name = m[1]
		}
		if name != "" {
			stages[name] += line + "\n"
		}
	}
	entry := `ENTRYPOINT ["/usr/local/bin/akkoord", "machine", "-state", "/state", "-join", "/state/join"]`
	for _, st := range []string{"machine", "machine-cuda"} {
		s := stages[st]
		for _, want := range []string{entry, "USER 65532:65532", `VOLUME ["/state"]`, "--chown=65532:65532 /out/state /state", "ffmpeg"} {
			if !strings.Contains(s, want) {
				t.Errorf("stage %s lacks %q", st, want)
			}
		}
		if strings.Contains(s, "EXPOSE") {
			t.Errorf("stage %s exposes a port; a machine only dials out", st)
		}
	}
	for _, st := range []string{"machine-cuda", "machine-parts"} {
		if !strings.Contains(stages[st], "NVIDIA_DRIVER_CAPABILITIES=compute,video,utility") || !strings.Contains(stages[st], "AKKOORD_MACHINE_GPU=1") {
			t.Errorf("%s must ask the toolkit for the video (NVENC) libraries and report its GPU readiness", st)
		}
	}
	// The Partijen image (E67): the machine with the separator runtime, no
	// models (a read-only volume), state and user as the other machines.
	parts := stages["machine-parts"]
	for _, want := range []string{
		`ENTRYPOINT ["/usr/local/bin/akkoord", "machine", "-state", "/state", "-join", "/state/join", "-python", "python", "-script", "/opt/akkoord-stems/worker.py", "-models", "/opt/akkoord-stems/models"]`,
		"FROM python:3.14", "requirements-cuda.txt", "tools/stems/worker.py", "tools/stems/weights.py", "USER 65532:65532", `VOLUME ["/state"]`,
		"--chown=65532:65532 /out/state /state", "install -d -o 65532 -g 65532 -m 0755 /opt/akkoord-stems/models", "ffmpeg",
	} {
		if !strings.Contains(parts, want) {
			t.Errorf("stage machine-parts lacks %q", want)
		}
	}
	if strings.Contains(parts, "EXPOSE") {
		t.Error("the Partijen image exposes a port; a machine only dials out")
	}
	for _, line := range strings.Split(parts, "\n") {
		if strings.HasPrefix(line, "RUN") && strings.Contains(line, "weights.py") {
			t.Error("the Partijen image must not fetch the models at build time")
		}
	}
	if !strings.Contains(stages["build"], "mkdir -m 0700 /out/state") {
		t.Error("the state folder must start private (0700)")
	}
	// The app image stays the default (last) stage.
	if !strings.Contains(string(b[strings.LastIndex(string(b), "\nFROM "):]), "AS ffmpeg") {
		t.Error("the last stage must stay the app image with ffmpeg")
	}
}

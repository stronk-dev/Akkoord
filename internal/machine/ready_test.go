package machine

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/procworker"
	"github.com/stronk-dev/akkoord/internal/stemload"
)

// A GPU host reports its readiness; a NAS without a driver, a GPU asked
// for or a Partijen runtime reports none. A container that asks for CUDA
// but sees no driver says so (missing), and the models are listed by name.
func TestReadinessReport(t *testing.T) {
	at := time.Unix(1_800_000_000, 0)
	nv := func(r stemload.Ready) func(context.Context, string, int) stemload.Ready {
		return func(context.Context, string, int) stemload.Ready { return r }
	}
	ctx := context.Background()
	none := Readiness{Devices: "auto", Script: "/nonexistent/worker.py", Models: "/nonexistent/models", probe: nv(stemload.Ready{NVIDIA: "missing"})}
	if r := none.Report(ctx); r != nil {
		t.Fatalf("a NAS reports readiness: %+v", r)
	}
	if r := (Readiness{Devices: "cpu", probe: nv(stemload.Ready{NVIDIA: "off"})}).Report(ctx); r != nil {
		t.Fatalf("-devices cpu without Partijen: %+v", r)
	}
	asked := Readiness{Devices: "cuda", Now: func() time.Time { return at }, probe: nv(stemload.Ready{NVIDIA: "missing"})}
	if r := asked.Report(ctx); r == nil || r.NVIDIA != "missing" || r.At != at.Unix() || r.NVENCLimit != 0 || r.Parts != nil {
		t.Fatalf("cuda asked, no driver visible: %+v", r)
	}

	dir := t.TempDir()
	script := filepath.Join(dir, "worker.py")
	models := filepath.Join(dir, "models")
	os.WriteFile(script, []byte("#"), 0o644)
	os.Mkdir(models, 0o755)
	os.WriteFile(filepath.Join(models, procworker.ModelFiles[0]), []byte("onnx"), 0o644)
	gpu := stemload.Ready{NVIDIA: "ok", Driver: "570.86.15", CUDA: "12.8", GPUs: []stemload.GPUReady{{Index: 0, Name: "RTX", Free: 9000, Sessions: 2, Video: "", Parts: "busy"}}}
	r := Readiness{Devices: "auto", SessionLimit: 3, Script: script, Python: "sh", Models: models, Now: func() time.Time { return at }, probe: nv(gpu)}.Report(ctx)
	if r == nil || r.Driver != "570.86.15" || r.CUDA != "12.8" || r.NVENCLimit != 3 || len(r.GPUs) != 1 || r.GPUs[0].NVENCUsed != 2 || r.GPUs[0].Parts != "busy" {
		t.Fatalf("GPU host: %+v", r)
	}
	p := r.Parts
	if p == nil || !p.Script || !p.Python || len(p.Models) != len(procworker.ModelFiles) || !p.Models[0].OK || p.Models[1].OK || p.Models[1].Name != procworker.ModelFiles[1] {
		t.Fatalf("Partijen runtime: %+v", p)
	}
	if r := (Readiness{Devices: "auto", GPU: true, probe: nv(stemload.Ready{NVIDIA: "missing"})}).Report(ctx); r == nil || r.NVIDIA != "missing" {
		t.Fatalf("a GPU image without --gpus all: %+v", r)
	}
	// The model folder alone (an image without its models mounted yet) still reports.
	os.Remove(script)
	if r := (Readiness{Devices: "auto", Script: script, Models: models, probe: nv(stemload.Ready{NVIDIA: "missing"})}).Report(ctx); r == nil || r.Parts == nil || r.Parts.Script {
		t.Fatalf("models without script: %+v", r)
	}
}

package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/machine"
)

// A GPU host's readiness is kept to known words and bounded numbers: an
// unknown state, reason or version text is dropped, never shown in Beheer.
func TestCleanReady(t *testing.T) {
	in := machine.Offers{Version: "v1", Ready: &machine.Ready{At: 1_800_000_000, NVIDIA: "ok", Driver: "570.86.15", CUDA: "12.8", NVENCLimit: 900,
		GPUs: []machine.ReadyGPU{
			{Index: 0, Name: "NVIDIA GeForce RTX 3060", Busy: 140, Free: 10240, NVENCUsed: 1, Video: "", Parts: "memory"},
			{Index: 1, Name: "x", Video: "rm -rf", Parts: ""},
			{Index: 2, Name: strings.Repeat("é", 100), NVENCUsed: -7, Video: "sessions", Parts: "video"},
		},
		Parts: &machine.ReadyParts{Script: true, Python: false, Models: []machine.ReadyModel{{Name: "mel-roformer.fp16.onnx", OK: true}}}}}
	var out machine.Offers
	if err := json.Unmarshal(cleanOffers(in), &out); err != nil {
		t.Fatal(err)
	}
	r := out.Ready
	if r == nil || r.Driver != "570.86.15" || r.CUDA != "12.8" || r.NVENCLimit != 64 || len(r.GPUs) != 2 {
		t.Fatalf("ready: %+v", r)
	}
	if g := r.GPUs[0]; g.Busy != 100 || g.Parts != "memory" || g.NVENCUsed != 1 {
		t.Errorf("first card: %+v", g)
	}
	if g := r.GPUs[1]; g.Index != 2 || len([]rune(g.Name)) != 64 || g.NVENCUsed != -1 {
		t.Errorf("long name, bad counter: %+v", g)
	}
	if r.Parts == nil || !r.Parts.Script || r.Parts.Python || len(r.Parts.Models) != 1 {
		t.Errorf("parts: %+v", r.Parts)
	}
	for _, bad := range []*machine.Ready{{NVIDIA: "maybe"}, {NVIDIA: "ok", Driver: "<b>570</b>", CUDA: "12.8; rm"}} {
		b := cleanOffers(machine.Offers{Ready: bad})
		out = machine.Offers{}
		json.Unmarshal(b, &out)
		if bad.NVIDIA == "maybe" && out.Ready != nil || bad.NVIDIA == "ok" && (out.Ready == nil || out.Ready.Driver != "" || out.Ready.CUDA != "") {
			t.Errorf("%+v kept as %s", bad, b)
		}
	}
	// A machine without the block (a NAS, an older version) reports none.
	if b := cleanOffers(machine.Offers{Version: "v1"}); strings.Contains(string(b), `"ready"`) {
		t.Errorf("no ready block expected: %s", b)
	}
}

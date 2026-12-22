package stemload

import "testing"

// The readiness report reads nvidia-smi's query and header: names with
// commas, a driver without a session counter, unselected and missing cards,
// and the reason video or Partijen would wait.
func TestReadyGPUs(t *testing.T) {
	const a = "GPU-11111111-2222-3333-4444-555555555555"
	const b = "GPU-66666666-2222-3333-4444-555555555555"
	csv := "0, " + a + ", NVIDIA GeForce RTX 3060, 12, 0, 0, 10240, 1\n" +
		"1, " + b + ", Tesla T4, rev, 5, 70, 0, 9000, 3\n"
	gs := readyGPUs(csv, nil, 3)
	if len(gs) != 2 {
		t.Fatalf("%+v", gs)
	}
	if g := gs[0]; g.Name != "NVIDIA GeForce RTX 3060" || g.Sessions != 1 || g.Video != "" || g.Parts != "" || g.Free != 10240 {
		t.Errorf("first card: %+v", g)
	}
	if g := gs[1]; g.Name != "Tesla T4, rev" || g.Sessions != 3 || g.Video != "sessions" || g.Parts != "video" {
		t.Errorf("a name with a comma, every session in use: %+v", g)
	}
	// The selected card only; one that did not answer is unknown.
	gs = readyGPUs(csv, []string{"1", "4"}, 8)
	if len(gs) != 2 || gs[0].Index != 1 || gs[0].Video != "video" || gs[1].Index != 4 || gs[1].Video != "unknown" || gs[1].Parts != "unknown" || gs[1].Sessions != -1 {
		t.Errorf("selected: %+v", gs)
	}
	// An older driver without the session counter: video unknown, Partijen still judged.
	gs = readyGPUs("0, "+a+", RTX, 10, 0, 0, 4000, [N/A]\n", nil, 1)
	if len(gs) != 1 || gs[0].Sessions != -1 || gs[0].Video != "unknown" || gs[0].Parts != "memory" {
		t.Errorf("no counter: %+v", gs)
	}
	if readyGPUs("0, "+a+", x, 1, 0, 0, 9000, 0\n0, "+b+", y, 1, 0, 0, 9000, 0\n", nil, 1) != nil {
		t.Error("a duplicate index must not be trusted")
	}
	if g := readyGPUs("0, "+a+", "+string(rune(7))+"Card, 1, 0, 0, 9000, 0\n", nil, 1); g[0].Name != "Card" {
		t.Errorf("control characters: %q", g[0].Name)
	}
}

func TestDriverVersions(t *testing.T) {
	out := "==============NVSMI LOG==============\n\nTimestamp                                 : Tue Dec 22 10:00:00 2026\nDriver Version                            : 570.86.15\nCUDA Version                              : 12.8\n\nAttached GPUs                             : 1\n"
	if d, c := driverVersions(out); d != "570.86.15" || c != "12.8" {
		t.Fatal(d, c)
	}
	if d, c := driverVersions("garbage"); d != "" || c != "" {
		t.Fatal(d, c)
	}
}

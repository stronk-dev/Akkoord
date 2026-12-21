package stemload

import (
	"strings"
	"testing"
)

func TestVideoCapacity(t *testing.T) {
	const id = "GPU-11111111-2222-3333-4444-555555555555"
	for _, tc := range []struct {
		sample string
		ok     bool
	}{
		{"59,20,1800,1", true},
		{"60,20,1800,1", false},
		{"10,60,1800,0", false},
		{"0,0,1800,2", false},
		{"0,0,1800,N/A", false},
		{"0,0,1800", false},
		{"0,0,22,0", false},
		{"-1,0,1800,0", false},
	} {
		rows := gpuLoad("3,"+id+",8,"+tc.sample, []string{"3"}, true)
		state := videoCapacity(rows, 2)
		if (strings.Join(state.GPUs, ",") == id) != tc.ok {
			t.Errorf("%s: %+v", tc.sample, state)
		}
	}
	if len(videoCapacity(gpuLoad("3,"+id+",0,0,0,9000,0", []string{"2"}, true), 1).GPUs) > 0 {
		t.Fatal("unselected device")
	}
	for _, busy := range []int{48, 50, 90} {
		c := videoCapacity([]reading{{ID: "cpu", busy: busy, known: true, free: 4096}}, 1)
		if c.CPU != (busy < 50) {
			t.Fatal(c, busy)
		}
	}
}

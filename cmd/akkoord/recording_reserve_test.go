package main

import "testing"

func TestRecordingReserve(t *testing.T) {
	for raw, want := range map[string]uint64{"": 256 << 20, "1": 1 << 20, "30720": 30 << 30} {
		if got, err := recordingReserve(raw); err != nil || got != want {
			t.Errorf("%q: got %d, %v, want %d", raw, got, err, want)
		}
	}
	for _, raw := range []string{"0", "-1", "3.5", "1GiB", "17592186044416"} {
		if _, err := recordingReserve(raw); err == nil {
			t.Errorf("accepted invalid reserve %q", raw)
		}
	}
}

package store

import (
	"slices"
	"testing"
)

func TestMonthlyWeekdays(t *testing.T) {
	for _, want := range [][]string{
		{"2024-02-29", "2024-05-30", "2024-08-29"},
		{"2026-03-08", "2026-04-12", "2026-05-10"},
		{"2025-12-01", "2026-01-05", "2026-02-02"},
	} {
		got, err := monthlyWeekdays(want[0], len(want))
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("got %v, %v; want %v", got, err, want)
		}
	}
	if _, err := monthlyWeekdays("2100-12-09", 2); err == nil {
		t.Fatal("past last supported year")
	}
}

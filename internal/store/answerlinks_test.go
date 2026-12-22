package store

import (
	"testing"
	"time"
)

// A mailed answer link expires at the appointment's start (its day's end
// without a start), and never more than 30 days after it was made.
func TestAskExpiry(t *testing.T) {
	at := time.Date(2027, 1, 1, 0, 0, 0, 0, time.Local)
	for _, c := range []struct {
		day, start string
		want       time.Time
	}{
		{"2027-01-05", "20:00", time.Date(2027, 1, 5, 20, 0, 0, 0, time.Local)},
		{"2027-01-05", "", time.Date(2027, 1, 6, 0, 0, 0, 0, time.Local)},
		{"2027-06-05", "20:00", time.Date(2027, 1, 31, 0, 0, 0, 0, time.Local)},
	} {
		if got := askExpiry(c.day, c.start, at); got != c.want.Unix() {
			t.Errorf("%s %s: %v", c.day, c.start, time.Unix(got, 0))
		}
	}
}

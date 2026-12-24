package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// S96 B5 (leader 23 Dec, Q2): availability is per day part, so Straks's Kom
// je? names every band date of the day part its answer covers, and only when
// there are two or more.
func TestCoverNextNamesTheEvening(t *testing.T) {
	reh := store.MyEvent{ID: 1, Slug: "wolven", Day: "2027-01-09", Part: "avond", Kind: "repetitie", Start: "19:00", State: "bevestigd", Waits: true}
	gig := store.MyEvent{ID: 2, Slug: "wolven", Day: "2027-01-09", Part: "avond", Kind: "optreden", Start: "21:30", State: "voorstel", Waits: true}
	other := store.MyEvent{ID: 3, Slug: "kraaien", Day: "2027-01-09", Part: "avond", Kind: "optreden", State: "bevestigd", Waits: true}
	jam := store.MyEvent{ID: 4, Slug: "wolven", Day: "2027-01-09", Part: "avond", Kind: "jam", Source: "scene"}
	lone := store.MyEvent{ID: 5, Slug: "wolven", Day: "2027-01-10", Part: "avond", Kind: "repetitie", State: "bevestigd", Waits: true}
	agenda := []store.MyEvent{reh, gig, other, jam, lone}
	next := []store.MyEvent{reh, other, lone}
	coverNext(next, agenda)
	if c := next[0].Covers; len(c) != 2 || c[0].ID != 1 || c[1].ID != 2 || c[1].Start != "21:30" || c[1].State != "voorstel" {
		t.Fatalf("the rehearsal's answer covers the try-out too, not another band's date or a Scene evening: %+v", c)
	}
	if next[1].Covers != nil || next[2].Covers != nil {
		t.Fatalf("one band date in its day part: nothing to say: %+v %+v", next[1].Covers, next[2].Covers)
	}
	answered := []store.MyEvent{{ID: 1, Slug: "wolven", Day: "2027-01-09", Part: "avond", Kind: "repetitie"}}
	coverNext(answered, agenda)
	if answered[0].Covers != nil {
		t.Fatalf("a date that does not wait asks nothing: %+v", answered[0].Covers)
	}
}

package server

import (
	"fmt"
	"testing"
)

func TestRecordingOverview(t *testing.T) {
	f := newTakeFixture(t)
	for _, tc := range []struct {
		who  *client
		want int
	}{{f.a, 1}, {f.b, 0}, {f.c, 1}} {
		var page struct {
			Counts  map[string]int
			Records []struct{ ID int64 }
		}
		if code := tc.who.do("GET", "/api/recordings?overview=whole&limit=1", nil, &page); code != 200 || page.Counts["whole"] != tc.want || len(page.Records) != tc.want || (tc.want == 1 && page.Records[0].ID != f.src.ID) {
			t.Fatalf("private recording: %d %+v, want %d", code, page, tc.want)
		}
	}
	for _, args := range []string{"unknown", "songs&offset=-1", "whole&limit=0", "loose&limit=51", "songs&month=13"} {
		if code := f.a.do("GET", "/api/recordings?overview="+args, nil, nil); code != 400 {
			t.Fatalf("%s: %d", args, code)
		}
	}
	data := fakeMP3(1000)
	for i := range 3 {
		var r struct{ ID int64 }
		f.b.do("POST", "/api/recordings", map[string]any{"name": fmt.Sprintf("Café %d", i), "day": "2026-11-02", "size": len(data)}, &r)
		chunk(f.b, r.ID, 0, data)
		f.b.do("POST", "/api/recordings/"+itoa(r.ID)+"/complete", nil, nil)
	}
	f.jobs.waitIdle()
	for i := range 4 {
		var page struct {
			Counts  map[string]int
			Records []struct{ Name string }
		}
		code := f.b.do("GET", fmt.Sprintf("/api/recordings?overview=whole&q=cafe&month=11&limit=1&offset=%d", i), nil, &page)
		if code != 200 || page.Counts["whole"] != 3 || len(page.Records) != min(1, 3-i) || i < 3 && page.Records[0].Name != fmt.Sprintf("Café %d", 2-i) {
			t.Fatalf("page %d: %d %+v", i, code, page)
		}
	}
}

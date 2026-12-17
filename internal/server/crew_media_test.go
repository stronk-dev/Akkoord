package server

import (
	"bytes"
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestCrewMaterial(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Host band")
	other, _ := st.CreateWorkspace(ctx, "Other band")
	host := joined(t, ts, st, ws, "Planner")
	helper := joined(t, ts, st, other, "Sound")
	stranger := joined(t, ts, st, other, "Unrelated")
	var gig store.Event
	want(t, host.do("POST", "/api/planner/events", map[string]any{
		"day": dayAhead(2), "part": "avond", "kind": "optreden", "state": "bevestigd",
		"details": map[string]string{"contact": "Joost", "phone": "06-12345678", "notes": "Gage contant"},
	}, &gig), 201)
	want(t, host.do("PUT", "/api/stageplot", map[string]any{"body": plotBody{
		Items:  []plotItem{{K: "zang", L: "Lead <one>", X: 50, Y: 40}},
		Inputs: []plotInput{{Ch: 1, Src: "Kick", Mic: "Beta 52"}},
	}}, nil), 200)
	var link struct{ Ref, Path string }
	want(t, host.do("POST", "/api/stageplot/links", nil, &link), 201)

	night := store.Night{Day: gig.Day, Part: gig.Part, Event: gig.ID}.Key()
	pic := upload(t, host, night, "stage-left", photoJPEG(t, 120, 80, 1), nil)
	extra := upload(t, host, night, "other-photo", photoJPEG(t, 122, 80, 1), nil)
	video := upload(t, host, night, "intro", movFile(), map[string]any{"name": "intro.mp4"})
	upload(t, host, night, "private-tray", photoJPEG(t, 123, 80, 1), nil)
	want(t, host.do("POST", "/api/media/share", map[string]any{"ids": []int64{pic.ID, extra.ID, video.ID}}, nil), 200)
	assets, err := crewAssets(ctx, st.DB, ws, gig.ID)
	if err != nil || len(assets) != 3 {
		t.Fatalf("available event media = %+v, %v", assets, err)
	}
	for _, a := range assets {
		if a.Video != (a.ID == video.ID) || a.Name == "" {
			t.Fatalf("bad event media projection %+v", a)
		}
	}
	if got, err := crewAssets(ctx, st.DB, other, gig.ID); err != nil || len(got) != 0 {
		t.Fatalf("other band sees host media = %+v, %v", got, err)
	}

	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	var job int64
	if err := st.DB.QueryRowContext(ctx, `INSERT INTO crew_jobs(event_id,workspace_id,role) VALUES(?,?,'sound') RETURNING id`, gig.ID, ws).Scan(&job); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO crew_assets(job_id,media_id) VALUES(?,?),(?,?)`, job, pic.ID, job, video.ID)
	base := "/api/crew/" + itoa(job)
	plot, media := base+"/plot", base+"/media/"
	photo, clip := media+itoa(pic.ID), media+itoa(video.ID)
	guest := newClient(t, ts.URL)
	want(t, guest.do("GET", plot, nil, nil), 401)
	want(t, guest.do("GET", photo, nil, nil), 401)
	exec(`INSERT INTO crew_helpers(job_id,member_id,account_id,state)
		SELECT ?,id,account_id,'pending' FROM members WHERE id=?`, job, meID(helper))
	want(t, helper.do("GET", plot, nil, nil), 404)
	want(t, helper.do("GET", photo, nil, nil), 404)
	want(t, host.do("GET", photo, nil, nil), 200)
	exec(`UPDATE crew_helpers SET state='confirmed' WHERE job_id=?`, job)
	for _, c := range []*client{host, helper} {
		code, page, h := c.raw("GET", plot, nil, nil)
		want(t, code, 200)
		if !strings.Contains(h.Get("Cache-Control"), "no-store") || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") {
			t.Fatalf("plot headers = %v", h)
		}
		for _, required := range []string{"Host band", "Lead &lt;one&gt;", "Beta 52"} {
			if !bytes.Contains(page, []byte(required)) {
				t.Errorf("plot missing %q", required)
			}
		}
		for _, private := range []string{"Planner", "Joost", "Gage contant", "06-12345678", link.Ref, link.Path, "Other band"} {
			if bytes.Contains(page, []byte(private)) {
				t.Errorf("plot exposed %q", private)
			}
		}
		want(t, c.do("GET", media+itoa(extra.ID), nil, nil), 404)
	}
	want(t, stranger.do("GET", plot, nil, nil), 404)
	want(t, stranger.do("GET", photo, nil, nil), 404)
	want(t, helper.do("GET", "/api/media/"+itoa(pic.ID)+"/file?v=o", nil, nil), 404)

	_, display, _ := host.raw("GET", "/api/media/"+itoa(pic.ID)+"/file?v=d", nil, nil)
	code, data, h := helper.raw("GET", photo+"?v=o&dl=1", nil, nil)
	want(t, code, 200)
	if !bytes.Equal(display, data) || h.Get("Content-Disposition") != "inline" || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatalf("expected inline display copy, got %v", h)
	}
	rng := map[string]string{"Range": "bytes=4-7"}
	code, data, h = helper.raw("GET", clip, nil, rng)
	if code != 206 || string(data) != "ftyp" || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatalf("video range = %d, %q, %v", code, data, h)
	}
	// The selection cannot override the media's current publication status.
	exec(`UPDATE media SET warn='meta' WHERE id=?`, pic.ID)
	want(t, host.do("GET", photo, nil, nil), 404)
	want(t, helper.do("GET", photo, nil, nil), 404)
	exec(`UPDATE media SET warn='', event_id=0 WHERE id=?`, pic.ID)
	want(t, helper.do("GET", photo, nil, nil), 404)
	exec(`UPDATE crew_jobs SET role='door' WHERE id=?`, job)
	want(t, helper.do("GET", plot, nil, nil), 404)
	want(t, helper.do("GET", clip, nil, nil), 200)
	exec(`DELETE FROM crew_helpers WHERE job_id=?`, job)
	code, _, _ = helper.raw("GET", clip, nil, rng)
	want(t, code, 404)
}

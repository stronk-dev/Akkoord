package server

import (
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestAdminPages(t *testing.T) {
	ts, st := setupWith(t, WithBackupStamp(filepath.Join(t.TempDir(), "missing")))
	ctx := t.Context()
	ws, err := st.CreateWorkspace(ctx, "Wolven")
	if err != nil {
		t.Fatal(err)
	}
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	admin := makeAdmin(t, st, a)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<120)
 INSERT INTO workspaces(name,allowed) SELECT printf('Proef %03d',i),i%2 FROM n`)
	exec(`INSERT INTO accounts(username) SELECT name FROM workspaces WHERE name LIKE 'Proef %'`)
	exec(`INSERT INTO admin_log(at,actor_name,action,target) SELECT 100,'CLI','plan',name FROM workspaces WHERE name LIKE 'Proef %'`)
	exec(`INSERT INTO admin_log(at,actor_name,action,target) VALUES (4321,'CLI','problem_done','melding 2')`)
	exec(`INSERT INTO mod_log(at,actor_name,action,target,reason) VALUES(4320,'Anna','dismiss','Band','Test')`)
	exec(`INSERT INTO recordings(workspace_id,day,name,state,size,ext) VALUES(?,'2026-01-02','SECRET','draft',500,'wav')`, ws)
	exec(`INSERT INTO jobs(workspace_id,recording_id,kind,spec_json,state,created_at,updated_at)
 SELECT workspace_id,id,'peaks','{}','failed',1,1 FROM recordings`)
	if err := st.SetBandAllowed(ctx, store.CLI, ws, true); err != nil {
		t.Fatal(err)
	}
	var counts struct {
		Attention struct {
			Stale  bool `json:"stale_backup"`
			Failed int  `json:"failed_jobs"`
		}
	}
	want(t, a.do("GET", "/api/admin", nil, &counts), 200)
	if !counts.Attention.Stale || counts.Attention.Failed != 1 {
		t.Fatal(counts)
	}
	var bands store.AdminPage[store.AdminBand]
	want(t, a.do("GET", "/api/admin/bands?page=2&q=Proef&sort=name", nil, &bands), 200)
	if bands.Total != 120 || bands.Page != 2 || len(bands.Items) != 50 || bands.Items[0].Name != "Proef 051" {
		t.Fatal(bands.Total, bands.Page, len(bands.Items))
	}
	want(t, a.do("GET", "/api/admin/bands?page=9&q=Proef&sort=newest&category=allowed&plan=basis", nil, &bands), 200)
	if bands.Total != 60 || bands.Page != 2 || len(bands.Items) != 10 || bands.Items[0].Name != "Proef 019" {
		t.Fatal(bands)
	}
	var accounts store.AdminPage[store.AccountInfo]
	want(t, a.do("GET", "/api/admin/accounts?page=3&q=Proef&sort=newest", nil, &accounts), 200)
	if accounts.Total != 120 || len(accounts.Items) != 20 || accounts.Items[0].Username != "Proef 020" {
		t.Fatal(accounts)
	}
	want(t, a.do("GET", "/api/admin/accounts?page=1&category=admin&band="+itoa(ws), nil, &accounts), 200)
	if accounts.Total != 1 || accounts.Items[0].Name != "Anna" || accounts.Items[0].ID != admin || accounts.Items[0].HasPassword || accounts.Items[0].LastActive == 0 {
		t.Fatal(accounts)
	}
	var log store.AdminPage[store.LogEntry]
	want(t, a.do("GET", "/api/admin/log?page=2&q=Proef&category=plans", nil, &log), 200)
	if log.Total != 120 || len(log.Items) != 50 || log.Items[0].Category != "plans" {
		t.Fatal(log)
	}
	want(t, a.do("GET", "/api/admin/log?page=1&band="+itoa(ws)+"&category=cli", nil, &log), 200)
	if log.Total != 1 || log.Items[0].Action != "band_allow" {
		t.Fatal(log)
	}
	want(t, a.do("GET", "/api/admin/log?page=1&account="+itoa(admin), nil, &log), 200)
	if log.Total != 1 || log.Items[0].Action != "admin_grant" {
		t.Fatal(log)
	}
	// Name searches include the account as a subject and as a historical
	// actor, even when the moderation row only retains the display name.
	want(t, a.do("GET", "/api/admin/log?page=1&accountName=Anna", nil, &log), 200)
	if log.Total != 2 || log.Items[0].Action != "admin_grant" || log.Items[1].Action != "dismiss" {
		t.Fatal(log)
	}
	want(t, a.do("GET", "/api/admin/accounts?page=1&account="+itoa(admin), nil, &accounts), 200)
	if accounts.Total != 1 || accounts.Items[0].ID != admin {
		t.Fatal(accounts)
	}
	var history store.AdminPage[store.ModerationEntry]
	want(t, a.do("GET", "/api/admin/moderation?page=1", nil, &history), 200)
	if history.Total != 2 || history.Items[0].Category != "problems" || history.Items[1].Reason != "Test" {
		t.Fatal(history)
	}
	exec(`INSERT INTO mod_log(at,actor_name,action,target,reason) VALUES(4322,'Anna','lift_probation','Lid','Test')`)
	want(t, a.do("GET", "/api/admin/moderation?page=1&category=accounts", nil, &history), 200)
	if history.Total != 1 || history.Items[0].Action != "lift_probation" {
		t.Fatal(history)
	}
	want(t, a.do("GET", "/api/admin/bands?page=-1", nil, nil), 400)
	want(t, a.do("GET", "/api/admin/log?page=1&sort=unknown", nil, nil), 400)
	want(t, a.do("GET", "/api/admin/accounts?page=1&category=unknown", nil, nil), 400)
	var detail struct {
		Band        store.AdminBand
		Members     []store.AdminMember
		PartsPolicy string              `json:"parts_policy"`
		Processors  []map[string]string `json:"parts_processors"`
	}
	path := "/api/admin/bands/" + itoa(ws)
	want(t, a.do("GET", path, nil, &detail), 200)
	if detail.PartsPolicy == "" || detail.Processors == nil {
		t.Fatal(detail)
	}
	if err := st.SetPartsPolicy(t.Context(), store.CLI, ws, "takes", 1, 1); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("GET", path, nil, &detail), 200)
	if detail.PartsPolicy != "takes" {
		t.Fatal(detail)
	}
	if detail.Band.Recordings != 500 || detail.Band.Storage != 500 || len(detail.Members) != 2 || detail.Members[0].Account != admin {
		t.Fatal(detail)
	}
	for _, url := range []string{path, "/api/admin/moderation?page=1", "/api/admin/accounts?page=1", "/api/admin/log?page=1"} {
		want(t, b.do("GET", url, nil, nil), 404)
		want(t, newClient(t, ts.URL).do("GET", url, nil, nil), 404)
	}
	staleAll(t, st)
	want(t, a.do("GET", path, nil, nil), 403)
}

func TestAdminCapabilities(t *testing.T) {
	ts, st, _ := setupMedia(t, 2<<20, 3<<20)
	ctx := t.Context()
	ws, err := st.CreateWorkspace(ctx, "Trio")
	if err != nil {
		t.Fatal(err)
	}
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	path := "/api/admin/plans/klein"
	band := "/api/admin/bands/" + itoa(ws)
	p := store.Plan{Label: "Klein", MaxFileMB: 1, MediaMB: 10, MayInvite: true, MayPublic: false, Parts: "off", Video: false, Alignment: false, Live: true}
	want(t, b.do("PUT", path, p, nil), 404)
	want(t, a.do("PUT", path, p, nil), 204)
	want(t, a.do("PUT", path, p, nil), 409)
	var overview struct {
		Plans    []store.Plan
		Ceilings struct{ Live bool }
	}
	want(t, a.do("GET", "/api/admin", nil, &overview), 200)
	for _, x := range overview.Plans {
		if x.Key == "klein" {
			p = x
		}
	}
	if p.Rev == 0 || p.Video || p.Alignment || !p.Live || overview.Ceilings.Live {
		t.Fatal(overview)
	}
	want(t, a.do("DELETE", path+"?rev="+itoa(p.Rev+1), nil, nil), 409)
	want(t, a.do("PUT", band, map[string]any{"plan": "klein", "rev": 0}, nil), 204)
	want(t, a.do("DELETE", path+"?rev="+itoa(p.Rev), nil, nil), 409)
	current, err := st.AdminBandByID(ctx, ws)
	if err != nil || current.Effective.Parts != "off" || !current.Effective.Live || current.Rev <= 0 || st.MediaQuota(ctx, ws, 3<<20) != 3<<20 {
		t.Fatal(current, err)
	}
	var caps struct {
		Capabilities store.Capabilities
		Max          int64 `json:"max_file"`
	}
	want(t, b.do("GET", "/api/recordings/caps", nil, &caps), 200)
	if caps.Capabilities.Live || caps.Capabilities.Alignment || caps.Capabilities.Video || caps.Max != 1<<20 {
		t.Fatal(caps)
	}
	want(t, b.do("POST", "/api/recordings", map[string]any{"day": "2026-12-12", "name": "Repetitie", "size": 2 << 20}, nil), 413)
	pathRec, _ := partUpload(t, b, partFixture())
	var status partStatus
	want(t, b.do("GET", pathRec+"/parts", nil, &status), 200)
	if status.Reason != "plan" || status.Request || status.Available {
		t.Fatal(status)
	}
	want(t, b.do("POST", pathRec+"/parts", nil, nil), 403)
	song, _ := mkSong(t, b, "Title: Maanlicht\n[Vers]\nOnder de maan\n")
	var list store.AlignmentList
	want(t, b.do("GET", "/api/songs/"+itoa(song)+"/alignments", nil, &list), 200)
	if list.Automatic || list.Reason != "plan" {
		t.Fatal(list)
	}
	const night = "n2026-12-12__0"
	video := movFile()
	want(t, b.do("POST", "/api/media", map[string]any{"night": night, "type": "video/mp4", "size": len(video)}, nil), 403)
	want(t, b.do("POST", "/api/media", map[string]any{"night": night, "size": 2 << 20}, nil), 413)
	// Falsifying the declared MIME type must not sneak video through.
	var up struct{ ID int64 }
	want(t, b.do("POST", "/api/media", map[string]any{"night": night, "type": "image/jpeg", "size": len(video)}, &up), 201)
	code, _, _ := b.raw("PUT", "/api/media/"+itoa(up.ID)+"/chunk?offset=0", video, nil)
	want(t, code, 403)
	upload(t, b, night, "still", photoJPEG(t, 20, 20, 1), nil)
	edit := map[string]any{"overrides": map[string]any{"parts": "request", "video": true, "alignment": true}, "rev": current.Rev}
	want(t, a.do("PUT", band, edit, nil), 204)
	want(t, a.do("PUT", band, edit, nil), 409)
	updated, err := st.AdminBandByID(ctx, ws)
	if err != nil || updated.Effective.Parts != "request" || !updated.Effective.Video || !updated.Effective.Alignment {
		t.Fatal(updated, err)
	}
	want(t, b.do("POST", "/api/media", map[string]any{"night": night, "type": "video/mp4", "size": len(video)}, nil), 201)
	want(t, a.do("PUT", band, map[string]any{"rev": updated.Rev, "overrides": map[string]any{}}, nil), 204)
	f, err := st.Features(ctx, ws)
	if err != nil || f.Video || f.Alignment || f.Parts != "off" {
		t.Fatal(f, err)
	}
}

func TestPlanConcurrentUploads(t *testing.T) {
	ts, st, _ := setupMedia(t, 2<<20, 3<<20)
	ctx := t.Context()
	ws, err := st.CreateWorkspace(ctx, "Trio")
	if err != nil {
		t.Fatal(err)
	}
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	if err := st.SavePlan(ctx, store.CLI, store.Plan{Key: "small", StorageMB: 1, MayInvite: true}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetBandPlan(ctx, store.CLI, ws, "small"); err != nil {
		t.Fatal(err)
	}
	const size = 650_000
	start := make(chan struct{})
	result := make(chan int, 2)
	// Separate uploads reserve against the same combined quota.
	for _, x := range []struct {
		c         *client
		url, body string
	}{
		{a, "/api/media", `{"night":"n2026-12-12__0","size":650000}`},
		{b, "/api/recordings", `{"day":"2026-12-12","size":650000,"name":"Avond"}`},
	} {
		r, err := http.NewRequestWithContext(ctx, "POST", ts.URL+x.url, strings.NewReader(x.body))
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("X-Akkoord", "1")
		r.Header.Set("Content-Type", "application/json")
		go func() {
			<-start
			response, err := x.c.c.Do(r)
			if err != nil {
				result <- 0
				return
			}
			response.Body.Close()
			result <- response.StatusCode
		}()
	}
	close(start)
	x, y := <-result, <-result
	if min(x, y) != 201 || max(x, y) != 507 || st.BandStorage(ctx, ws) != size {
		t.Fatal("overcommitted quota", x, y, st.BandStorage(ctx, ws))
	}
}

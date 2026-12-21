package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestVideoGrant(t *testing.T) {
	ctx := t.Context()
	s, f, ws := videoConnector(t)
	id := addTestVideo(t, s, ws, []byte("original"))
	setVideoTarget(t, s, ws, "frameworks", true)
	s.fwTick(ctx)
	s.fwTick(ctx)
	read := func() (store.Media, bool) { it, err := s.st.MediaByID(ctx, ws, id); return it, err == nil }
	grant := func(reader func() (store.Media, bool)) videoGrant {
		w := httptest.NewRecorder()
		s.resolveVideo(w, httptest.NewRequest("GET", "/api/video/"+itoa(id)+"/play", nil), reader)
		var g videoGrant
		if w.Code != 200 || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || json.Unmarshal(w.Body.Bytes(), &g) != nil {
			t.Fatal("invalid grant envelope", w.Code)
		}
		return g
	}
	local := videoGrant{Via: "akkoord"}
	calls := len(f.Calls)
	if grant(read) != local || len(f.Calls) != calls {
		t.Fatal("a private tray must not resolve an edge")
	}
	nightExec(t, s.st, "UPDATE media SET shared_at=1 WHERE id=?", id)
	allowed := grant(read)
	if allowed.Via != "frameworks" || allowed.Token == "" || allowed.Expires < time.Now().Unix()+295 || allowed.HLS != "https://playback.test/hls/index.m3u8" {
		t.Fatal("grant missing", f.Calls)
	}
	if grant(read).Token == allowed.Token {
		t.Fatal("grant reused")
	}
	checks := 0
	withdrawn := func() (store.Media, bool) {
		checks++
		if checks == 2 {
			nightExec(t, s.st, "UPDATE media SET shared_at=NULL WHERE id=?", id)
		}
		return read()
	}
	if grant(withdrawn) != local || checks != 2 {
		t.Fatal("sharing changed while resolving the edge")
	}
	nightExec(t, s.st, "UPDATE media SET shared_at=1 WHERE id=?", id)
	f.Fail = 503
	if grant(read) != local {
		t.Fatal("outage must stay on the progressive source")
	}
	f.Fail = 0
	calls = len(f.Calls)
	nightExec(t, s.st, "UPDATE video_policies SET delivery=0 WHERE workspace_id=?", ws)
	if grant(read) != local {
		t.Fatal("storage alone does not authorise delivery")
	}
	nightExec(t, s.st, "UPDATE video_policies SET delivery=1 WHERE workspace_id=?", ws)
	nightExec(t, s.st, "UPDATE media SET warn='meta' WHERE id=?", id)
	if grant(read) != local {
		t.Fatal("metadata warning ignored")
	}
	nightExec(t, s.st, "UPDATE media SET warn='' WHERE id=?", id)
	nightExec(t, s.st, "UPDATE fw_objects SET expires_at=1 WHERE media_id=?", id)
	if grant(read) != local || len(f.Calls) != calls {
		t.Fatal("ineligible object requested an edge")
	}
}

package server

import (
	"context"
	"strings"
	"testing"
)

// The Web API's `public` flag is the profile listing. Spotify has been seen
// to make a playlist `public: true` despite `public: false` on create; the
// save reads the flag back, switches it off with Change Playlist Details and
// says plainly when Spotify still lists it, without failing the save.
func TestSpotifyPlaylistOffProfile(t *testing.T) {
	f := newFakeSpotify()
	ts, st := setupWith(t, withFake(f, &lookupClient{transport: f}))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	want(t, a.do("PUT", "/api/admin/song-lookup", map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234"}, nil), 200)
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true}, nil), 200)
	if _, to := consent(t, a, linkURL(t, a)); to != "/ik/instellingen?spotify=gekoppeld#diensten" {
		t.Fatal(to)
	}
	var sg struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]any{"title": "Zon", "body": "Title: Zon\nLink: https://open.spotify.com/track/1111111111AAAAAAAAAAAA\n\n[Couplet]\nC\nla"}, &sg), 201)
	var set struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Kroon", "items": []SetItem{{Song: sg.ID}}}, &set), 201)

	save := func(body map[string]any) map[string]any {
		t.Helper()
		var out map[string]any
		want(t, a.do("POST", "/api/spotify/playlist", body, &out), 200)
		return out
	}
	type call struct{ method, path, query, body string }
	since := func(mark int) []call {
		var out []call
		for _, r := range f.calls()[mark:] {
			if r.Host == "api.spotify.com" {
				out = append(out, call{r.Method, r.Path, r.Query, r.Body})
			}
		}
		return out
	}
	details := func(cs []call) int {
		n := 0
		for _, c := range cs {
			if c.method == "PUT" && !strings.HasSuffix(c.path, "/items") {
				if c.body != `{"public":false}` {
					t.Fatal("details body", c.body)
				}
				n++
			}
		}
		return n
	}
	flag := func(pid string) bool {
		f.mu.Lock()
		defer f.mu.Unlock()
		return f.public[pid]
	}

	// Spotify honours public:false: read back once, no details call.
	mark := len(f.calls())
	out := save(map[string]any{"kind": "setlist", "id": set.ID})
	pid := out["id"].(string)
	cs := since(mark)
	if out["profile"] != false || details(cs) != 0 || cs[len(cs)-1].method != "GET" || cs[len(cs)-1].query != "fields=public" {
		t.Fatal(out, cs)
	}

	// Spotify lists the new playlist anyway: switched off and verified.
	f.mu.Lock()
	f.forcePublic = true
	f.mu.Unlock()
	mark = len(f.calls())
	out = save(map[string]any{"kind": "setlist", "id": set.ID, "new": true})
	pid = out["id"].(string)
	if cs = since(mark); out["profile"] != false || details(cs) != 1 || flag(pid) {
		t.Fatal(out, cs)
	}
	for _, c := range cs {
		if c.method == "GET" && c.query != "fields=public" {
			t.Fatal("asked for more than the flag", c)
		}
	}

	// An update of a playlist that ended up listed: switched off too, with
	// the flag read in the existence check (no extra read before).
	f.mu.Lock()
	f.public[pid] = true
	f.mu.Unlock()
	mark = len(f.calls())
	out = save(map[string]any{"kind": "setlist", "id": set.ID})
	cs = since(mark)
	if out["created"] != false || out["profile"] != false || details(cs) != 1 || flag(pid) || cs[0].query != "fields=id,public" {
		t.Fatal(out, cs)
	}
	// Not listed on update: no details call, no extra read.
	mark = len(f.calls())
	out = save(map[string]any{"kind": "setlist", "id": set.ID})
	if cs = since(mark); out["profile"] != false || details(cs) != 0 || len(cs) != 2 {
		t.Fatal(out, cs)
	}

	// Spotify keeps it listed: the save stands and says so.
	f.mu.Lock()
	f.stickyPublic = true
	f.mu.Unlock()
	out = save(map[string]any{"kind": "setlist", "id": set.ID, "new": true})
	if out["profile"] != true || out["count"].(float64) != 1 {
		t.Fatal(out)
	}
	// The details call refused: the save still stands and says so.
	f.mu.Lock()
	f.stickyPublic, f.detailsDenied = false, true
	f.mu.Unlock()
	out = save(map[string]any{"kind": "setlist", "id": set.ID, "new": true})
	if out["profile"] != true || !flag(out["id"].(string)) {
		t.Fatal(out)
	}

	// Never a scope beyond the playlist one, and nothing of the answers kept.
	var scopes string
	st.DB.QueryRow(`SELECT scopes FROM provider_links`).Scan(&scopes)
	if scopes != "playlist-modify-private" {
		t.Fatal(scopes)
	}
	var cols int
	st.DB.QueryRow(`SELECT count(*) FROM pragma_table_info('provider_playlists') WHERE name LIKE '%public%'`).Scan(&cols)
	if cols != 0 {
		t.Fatal("public flag stored")
	}
}

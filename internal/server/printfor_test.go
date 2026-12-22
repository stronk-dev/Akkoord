package server

import (
	"context"
	"fmt"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Voor wie (E33): a lid prints for a bandmate with their part, key, capo and
// paper. Only print settings leave the account; another band, an aanhang and
// a stranger get nothing.
func TestPrintForBandmate(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	other, _ := st.CreateWorkspace(ctx, "Other")
	lead := joined(t, ts, st, ws, "Lena")
	quiet := joined(t, ts, st, ws, "Henk")
	fan := joined(t, ts, st, ws, "Fan")
	x := joined(t, ts, st, other, "Xavi")
	qid, fid := meID(quiet), meID(fan)

	var song struct {
		ID int64 `json:"id"`
	}
	if code := lead.do("POST", "/api/songs", map[string]any{"title": "Wals", "body": "[Vers]\nC G\nla la"}, &song); code != 200 && code != 201 {
		t.Fatalf("song = %d", code)
	}
	if code := quiet.do("PUT", fmt.Sprintf("/api/songs/%d/myview", song.ID), map[string]any{"semis": -2, "capo": 3}, nil); code != 200 {
		t.Fatalf("myview = %d", code)
	}
	if code := quiet.do("PUT", "/api/me/settings", map[string]any{"rev": 0, "settings": map[string]any{
		"paper": "letter", "punch": "4", "textSize": "large", "theme": "dark", "lang": "en", "hiddenNight": map[string]any{"x": 1}}}, nil); code != 200 {
		t.Fatalf("settings = %d", code)
	}
	if _, err := st.DB.Exec(`UPDATE members SET instrument = 'trombone' WHERE id = ?`, qid); err != nil {
		t.Fatal(err)
	}

	var p struct {
		ID         int64            `json:"id"`
		Name       string           `json:"name"`
		Lang       string           `json:"lang"`
		Instrument string           `json:"instrument"`
		Usual      []string         `json:"usual"`
		Settings   map[string]any   `json:"settings"`
		Views      []store.SongView `json:"views"`
	}
	if code := lead.do("GET", fmt.Sprintf("/api/members/%d/print", qid), nil, &p); code != 200 {
		t.Fatalf("print for = %d", code)
	}
	if p.Name != "Henk" || p.Instrument != "trombone" || p.Settings["paper"] != "letter" || p.Settings["punch"] != "4" || p.Settings["textSize"] != "large" {
		t.Fatalf("profile = %+v", p)
	}
	// The cover and labels speak Henk's own interface language (only the
	// language code leaves the account, outside the print settings).
	if p.Lang != "en" {
		t.Fatalf("lang = %q, want Henk's own en", p.Lang)
	}
	for _, k := range []string{"theme", "lang", "hiddenNight"} {
		if _, ok := p.Settings[k]; ok {
			t.Fatalf("non-print setting %q left the account: %+v", k, p.Settings)
		}
	}
	if len(p.Views) != 1 || p.Views[0].Song != song.ID || p.Views[0].Semis != -2 || p.Views[0].Capo == nil || *p.Views[0].Capo != 3 {
		t.Fatalf("views = %+v", p.Views)
	}
	if p.Usual == nil {
		t.Fatalf("usual must be a list: %+v", p)
	}
	// No language chosen (automatic, from his browser) or none known: Dutch,
	// as for notices; never the printing person's language.
	var q struct {
		Lang string `json:"lang"`
	}
	if code := lead.do("GET", fmt.Sprintf("/api/members/%d/print", meID(lead)), nil, &q); code != 200 || q.Lang != "nl" {
		t.Fatalf("no language chosen: %d %q, want nl", code, q.Lang)
	}

	// Another band, an aanhang target, an aanhang asking, an unknown id, anonymous.
	if code := x.do("GET", fmt.Sprintf("/api/members/%d/print", qid), nil, nil); code != 404 {
		t.Fatalf("other band = %d", code)
	}
	if _, err := st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, fid); err != nil {
		t.Fatal(err)
	}
	if code := lead.do("GET", fmt.Sprintf("/api/members/%d/print", fid), nil, nil); code != 404 {
		t.Fatalf("aanhang target = %d", code)
	}
	if code := fan.do("GET", fmt.Sprintf("/api/members/%d/print", qid), nil, nil); code != 403 && code != 404 {
		t.Fatalf("aanhang asking = %d", code)
	}
	if code := lead.do("GET", "/api/members/999999/print", nil, nil); code != 404 {
		t.Fatalf("unknown = %d", code)
	}
	if code := newClient(t, ts.URL).do("GET", fmt.Sprintf("/api/members/%d/print", qid), nil, nil); code != 401 {
		t.Fatalf("anonymous = %d", code)
	}
}

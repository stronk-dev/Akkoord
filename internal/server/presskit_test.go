package server

import (
	"net/http"
	"strings"
	"testing"
)

// The press kit (C29, E98): one link for venues and press, off by default,
// and every part unticked by default. An unticked part never reaches the
// page, its images or its link preview; a ticked part appears only with
// content; member names never appear (the stage plot shows roles); the page
// follows the visitor's language and goes with the public page.
func TestPressKitOnlyTickedParts(t *testing.T) {
	f := newPublicFixture(t)
	a, base := f.a, f.ts.URL
	kit := base + "/p/" + f.slug + "/perskit"

	want(t, a.do("PATCH", "/api/band", map[string]any{"bio": "Wij spelen folk uit de polder."}, nil), 200)
	readBody(t, a.rawT("PUT", "/api/band/photo", "image/jpeg", photoJPEG(t, 640, 480, 1), nil), &struct{}{})
	// The stage plot follows the line-up: its people carry first names.
	want(t, a.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"gitaar"}}, nil), 200)
	plot := map[string]any{"rev": 0, "body": map[string]any{"auto": true, "items": []any{},
		"inputs": []any{map[string]any{"ch": 9, "src": "Akoestische gitaar", "who": "Anna", "mic": "DI"}},
		"note":   "Twee monitoren graag."}}
	want(t, a.do("PUT", "/api/stageplot", plot, nil), 200)

	// Off by default: no page, no link from the public page, nothing ticked.
	var doc struct {
		Kit map[string]any `json:"kit"`
		URL string         `json:"url"`
	}
	want(t, a.do("GET", "/api/band/presskit", nil, &doc), 200)
	for k, v := range doc.Kit {
		if v == true {
			t.Errorf("part %q is on by default", k)
		}
	}
	if code, _, _ := pubGet(t, kit, nil); code != http.StatusNotFound {
		t.Fatalf("kit before it is switched on = %d", code)
	}
	if _, page, _ := pubGet(t, base+"/p/"+f.slug, nil); strings.Contains(page, "/perskit") {
		t.Fatal("the public page links a kit that is off")
	}

	// On, nothing ticked: the name only.
	contact := "Boekingen: boek@example.org"
	put := func(parts map[string]any) {
		t.Helper()
		body := map[string]any{"on": true, "contact_text": contact}
		for k, v := range parts {
			body[k] = v
		}
		want(t, a.do("PUT", "/api/band/presskit", body, nil), 200)
	}
	put(nil)
	markers := map[string][]string{
		"bio":     {"Wij spelen folk uit de polder."},
		"photos":  {"/p/" + f.slug + "/perskit/photo"},
		"tracks":  {"Nachtbus", "/p/" + f.slug + "/r/" + f.id},
		"plot":    {"Akoestische gitaar", "Twee monitoren graag.", "gitaar"},
		"contact": {"boek@example.org"},
	}
	code, page, h := pubGet(t, kit, nil)
	if code != 200 || !strings.Contains(page, "<h1") || !strings.Contains(page, "One") {
		t.Fatalf("kit on = %d", code)
	}
	if !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") || strings.Contains(page, "<script") {
		t.Fatalf("kit headers %v", h)
	}
	for part, ms := range markers {
		for _, m := range ms {
			if part == "plot" && m == "gitaar" {
				continue
			}
			if strings.Contains(page, m) {
				t.Errorf("unticked %s shows %q", part, m)
			}
		}
	}
	if code, _, _ := pubGet(t, kit+"/photo", nil); code != http.StatusNotFound {
		t.Errorf("the photo of an unticked part = %d", code)
	}
	if strings.Contains(page, `property="og:description" content="Wij spelen`) {
		t.Error("the link preview carries an unticked bio")
	}
	if _, p, _ := pubGet(t, base+"/p/"+f.slug, nil); !strings.Contains(p, `href="/p/`+f.slug+`/perskit"`) {
		t.Error("the public page lacks the kit link")
	}

	// Each part on its own: it appears, the others stay away.
	for part, ms := range markers {
		put(map[string]any{part: true})
		_, page, _ = pubGet(t, kit, nil)
		for _, m := range ms {
			if !strings.Contains(page, m) {
				t.Errorf("ticked %s lacks %q", part, m)
			}
		}
		for other, oms := range markers {
			if other == part {
				continue
			}
			for _, m := range oms {
				if m == "gitaar" || part == "plot" && m == "Akoestische gitaar" {
					continue
				}
				if strings.Contains(page, m) {
					t.Errorf("with only %s ticked the kit shows %s's %q", part, other, m)
				}
			}
		}
		if part == "photos" {
			if code, _, _ := pubGet(t, kit+"/photo", nil); code != 200 {
				t.Errorf("the photo of a ticked part = %d", code)
			}
		}
		if part == "plot" && strings.Contains(page, "Anna") {
			t.Error("the stage plot names a member")
		}
		if part == "bio" && !strings.Contains(page, `property="og:description" content="Wij spelen folk`) {
			t.Error("the link preview lacks the ticked bio")
		}
	}
	if !strings.Contains(page, `property="og:title"`) {
		t.Error("no link preview title")
	}

	// The visitor's language.
	if _, en, _ := pubGet(t, kit, map[string]string{"Accept-Language": "en"}); !strings.Contains(en, "Press kit") {
		t.Error("the kit does not follow the visitor's language")
	}

	// The public page off: the kit goes with it.
	want(t, a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": false}}, nil), 200)
	if code, _, _ := pubGet(t, kit, nil); code != http.StatusNotFound {
		t.Errorf("kit of a page that is off = %d", code)
	}
}

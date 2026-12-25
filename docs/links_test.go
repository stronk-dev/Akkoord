// Package docs holds no code: this test keeps the repo's front door (README
// and the guides next to it) pointing at files that exist.
package docs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	mdLink  = regexp.MustCompile(`\]\(([^)\s]+)\)`)
	htmlRef = regexp.MustCompile(`(?:src|srcset|href)="([^"]+)"`)
)

func TestFrontDoorLinks(t *testing.T) {
	root := ".."
	files := []string{"README.md", "CONTRIBUTING.md", "DEVELOPING.md", "SECURITY.md", "SELFHOST.md",
		"docs/DESIGN.md", "docs/STEMS.md", "docs/CHANGELOG.md", "docs/README.md", ".github/PULL_REQUEST_TEMPLATE.md", ".github/CODE_OF_CONDUCT.md"}
	images := 0
	for _, f := range files {
		raw, err := os.ReadFile(filepath.Join(root, f))
		if err != nil {
			t.Errorf("%s: %v", f, err)
			continue
		}
		src := string(raw)
		var refs []string
		for _, re := range []*regexp.Regexp{mdLink, htmlRef} {
			for _, m := range re.FindAllStringSubmatch(src, -1) {
				refs = append(refs, m[1])
			}
		}
		for _, ref := range refs {
			if strings.Contains(ref, "://") || strings.HasPrefix(ref, "mailto:") || strings.HasPrefix(ref, "#") {
				continue
			}
			path, _, _ := strings.Cut(ref, "#")
			full := filepath.Join(root, filepath.Dir(f), filepath.FromSlash(path))
			if _, err := os.Stat(full); err != nil {
				t.Errorf("%s links to %q, which does not exist", f, ref)
			}
			if f == "README.md" && strings.HasSuffix(path, ".png") {
				images++
			}
		}
	}
	if images < 4 {
		t.Errorf("README shows %d screenshots; make screenshots writes them to docs/img", images)
	}
}

// Every screenshot make screenshots writes exists in all four variants.
func TestScreenshotsComplete(t *testing.T) {
	shots, _ := filepath.Glob(filepath.Join("img", "*.png"))
	have := map[string]bool{}
	for _, s := range shots {
		have[filepath.Base(s)] = true
	}
	for s := range have {
		name := strings.SplitN(s, "-", 2)[0]
		for _, v := range []string{"desktop-light", "desktop-dark", "phone-light", "phone-dark"} {
			if !have[name+"-"+v+".png"] {
				t.Errorf("%s exists but %s-%s.png does not", s, name, v)
			}
		}
	}
}

// Repository readers choose their own Akkoord host. A root-relative Markdown
// link would open GitHub, so the guides put a copyable path after each screen.
func TestGuideScreenPaths(t *testing.T) {
	app := func(name string) string {
		b, err := os.ReadFile("../web/src/app/" + name + ".ts")
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	main, admin, ik, band := app("main"), app("adminroute"), app("ik"), app("band")
	// Labels asked from the catalogue (t('key')) read as their Dutch text.
	if b, err := os.ReadFile("../web/i18n/nl.json"); err == nil {
		var nl map[string]string
		if json.Unmarshal(b, &nl) == nil {
			admin = regexp.MustCompile(`t\('([\w.]+)'\)`).ReplaceAllStringFunc(admin, func(m string) string {
				k := m[3 : len(m)-2]
				if v, ok := nl[k]; ok && !strings.ContainsAny(v, "'") {
					return "'" + v + "'"
				}
				return m
			})
		}
	}
	scene, talk := app("sceneview"), app("talkview")
	paths := map[string]string{}
	for _, name := range []string{"Beheer", "Vandaag"} {
		path := "/" + strings.ToLower(name)
		if strings.Contains(main, `^\`+path+`\/?$`) {
			paths[name] = path
		}
	}
	// A view must be under the correct parent tab, even for repeated names
	// such as Meldingen. Toelaten has its own view list outside views.
	pair := regexp.MustCompile(`\['([a-z]+)',\s*'([^']+)'\]`)
	tabs, _, _ := strings.Cut(admin, "] as const;")
	for _, tab := range pair.FindAllStringSubmatch(tabs, -1) {
		name, path := "Beheer → "+tab[2], paths["Beheer"]+"?tab="+tab[1]
		paths[name] = path

		_, views, ok := strings.Cut(admin, "\n  "+tab[1]+": [[")
		if ok {
			row, _, _ := strings.Cut(views, "]]")
			for _, view := range pair.FindAllStringSubmatch("[["+row+"]]", -1) {
				paths[name+" → "+view[2]] = path + "&view=" + view[1]
			}
		}
	}
	_, admission, _ := strings.Cut(admin, "tab==='toelaten' && [")
	admission, _, _ = strings.Cut(admission, "]")
	for _, name := range []string{"Aanvragen", "Uitnodigingen"} {
		id := strings.ToLower(name)
		if strings.Contains(admission, "'"+id+"'") {
			paths["Beheer → Toelaten → "+name] = paths["Beheer → Toelaten"] + "&view=" + id
		}
	}
	for root, labels := range map[string][]string{
		"Ik":   {"Mijn agenda", "Mijn notities", "Instellingen", "Invalwerk", "Mijn opnames", "Muzikantkaart", "Uitnodigen", "Wie betaalde wat"},
		"Band": {"Bandpagina", "Instellingen", "Leden", "Pot"},
	} {
		base := "/" + strings.ToLower(root)
		_, sub, ok := strings.Cut(main, `m = /^\`+base+`(?:\/(`)
		if !ok {
			continue
		}
		sub, _, _ = strings.Cut(sub, "))")
		paths[root+" → Overzicht"] = base
		for _, label := range labels {
			id := strings.ToLower(strings.ReplaceAll(strings.TrimPrefix(label, "Mijn "), " ", ""))
			switch label {
			case "Wie betaalde wat":
				id = "wiebetaaldwat"
			case "Mijn notities":
				id = "aantekeningen"
			}
			if strings.Contains("|"+sub+"|", "|"+id+"|") {
				paths[root+" → "+label] = base + "/" + id
			}
		}
	}
	_, order, _ := strings.Cut(ik, "const ORDER: GroupId[] = [")
	order, _, _ = strings.Cut(order, "]")
	for id, label := range map[string]string{
		"account": "Account", "apparaten": "Apparaten", "dit-apparaat": "App en offline", "gegevens": "Je gegevens en hulp", "ingrijpend": "Ingrijpend",
		"luisteren": "Spelers en diensten", "meldingen": "Meldingen", "privacy": "Contact en blokkeren", "weergave": "Weergave", "muziek": "Grepen en akkoorden",
	} {
		if strings.Contains(order, "'"+id+"'") {
			paths["Ik → Instellingen → "+label] = paths["Ik → Instellingen"] + "#" + id
		}
	}
	// The four tabs of Instellingen (P0-30): #apparaat, #muzikant, #veilig, #ingrijpend.
	for id, label := range map[string]string{"apparaat": "Dit apparaat", "muzikant": "Ik als muzikant", "veilig": "Account en veiligheid"} {
		if strings.Contains(ik, "'"+id+"'") {
			paths["Ik → Instellingen → "+label] = paths["Ik → Instellingen"] + "#" + id
		}
	}
	for id, label := range map[string]string{"opheffen": "Band opheffen", "exporteren": "Gegevens", "plan": "Plan en gebruik", "verhuizen": "Verhuizen"} {
		if strings.Contains(band, id+": [") {
			paths["Band → Instellingen → "+label] = paths["Band → Instellingen"] + "#" + id
		}
	}
	for id, label := range map[string]string{"uitgaven": "Releases", "gevonden": "Gevonden worden", "links": "Links"} {
		tab := "Bandpagina"
		if id == "links" {
			tab = "Leden"
		}
		if strings.Contains(band, id+": '"+strings.ToLower(tab)+"'") {
			paths["Band → "+tab+" → "+label] = paths["Band → "+tab] + "#" + id
		}
	}
	for path, label := range map[string]string{
		"/scene": "Scene → Voor jou", "/scene/muzikanten": "Scene → Gids", "/scene/bands": "Scene → Gids → Bands",
		"/scene/luisteren": "Scene → Uitgebracht", "/scene/prikbord": "Scene → Prikbord", "/scene/spelen": "Uitagenda",
	} {
		if strings.Contains(scene, "'"+path+"'") {
			paths[label] = path
		}
	}
	if strings.Contains(talk, "p === '/overleg/inbox'") {
		paths["Overleg → Alle gesprekken"] = "/overleg/inbox"
	}

	ref := regexp.MustCompile("((?:Beheer|Ik|Band|Scene|Overleg|Vandaag|Uitagenda)(?: → [\\p{L} -]+)*) \\(`(/[^`\\n]+)`")
	crumb := regexp.MustCompile(`\b(?:Beheer|Ik|Band|Scene|Overleg)\s*→`)
	for _, f := range []string{"../SELFHOST.md", "STEMS.md", "DESIGN.md"} {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for i, line := range strings.Split(string(b), "\n") {
			for _, m := range ref.FindAllStringSubmatch(line, -1) {
				if paths[m[1]] != m[2] {
					t.Errorf("%s:%d: %s has path %q, expected %q", f, i+1, m[1], m[2], paths[m[1]])
				}
			}
			if crumb.MatchString(ref.ReplaceAllString(line, "")) {
				t.Errorf("%s:%d: screen needs a copyable path", f, i+1)
			}
		}
	}
}

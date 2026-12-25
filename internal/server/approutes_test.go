package server

import (
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"regexp/syntax"
	"sort"
	"strings"
	"testing"
)

// The client routes pages by matching location.pathname against regex literals
// (main.ts route(), talkview.ts, sceneview.ts, prikbord.ts). A reload or a
// copied link asks the server for that path first, so every path the client
// routes must reach a server handler; a path the server lacks reloads to 404.
// This test reads the client's path regexes, makes concrete paths from them
// and asks the server for each.
var clientRouteFiles = []string{"main.ts", "talkview.ts", "sceneview.ts", "prikbord.ts"}

// Pages whose server handler answers 404 on purpose to anyone without the role
// (admin.go adminPage, mediation.go mediatorPage).
var roleGatedPages = map[string]bool{"/beheer": true, "/bemiddeling": true}

// Route patterns are anchored at both ends; prefix tests (a band path's head,
// PUBLIC) end otherwise and are left out.
var pathRegexLiteral = regexp.MustCompile(`/(\^\\/(?:[^/\\\n]|\\.)*\$)/[a-z]*`)

func TestEveryClientRouteReloads(t *testing.T) {
	ts, _ := setup(t)
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	paths := map[string]string{}
	for _, f := range clientRouteFiles {
		src, err := os.ReadFile(filepath.Join("..", "..", "web", "src", "app", f))
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range pathRegexLiteral.FindAllStringSubmatch(string(src), -1) {
			re, err := syntax.Parse(m[1], syntax.Perl)
			if err != nil {
				t.Fatalf("%s: %s: %v", f, m[1], err)
			}
			for _, p := range routeSamples(re) {
				// The app never emits a trailing slash; the client's patterns only tolerate one.
				if p == "" || (len(p) > 1 && strings.HasSuffix(p, "/")) {
					continue
				}
				if _, ok := paths[p]; !ok {
					paths[p] = f + " " + m[1]
				}
			}
		}
	}
	if len(paths) < 100 {
		t.Fatalf("only %d client paths found; did the route regexes move?", len(paths))
	}
	// The scene problem notice (admincalls) and its plain counterpart.
	paths["/hulp?melding=7"] = "notice /hulp?melding=N"
	keys := make([]string, 0, len(paths))
	for p := range paths {
		keys = append(keys, p)
	}
	sort.Strings(keys)
	for _, p := range keys {
		if roleGatedPages[strings.SplitN(p, "?", 2)[0]] {
			continue
		}
		res, err := c.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode == http.StatusNotFound {
			t.Errorf("GET %s = 404 (client route %s); add it to appPagePatterns", p, paths[p])
		}
	}
}

// routeSamples returns concrete strings the regex matches: every alternative
// and both sides of every optional part, one representative per class.
func routeSamples(re *syntax.Regexp) []string {
	switch re.Op {
	case syntax.OpLiteral:
		return []string{string(re.Rune)}
	case syntax.OpCharClass:
		for _, c := range "1xa-_" {
			for i := 0; i+1 < len(re.Rune); i += 2 {
				if c >= re.Rune[i] && c <= re.Rune[i+1] {
					return []string{string(c)}
				}
			}
		}
		if len(re.Rune) > 0 {
			return []string{string(re.Rune[0])}
		}
		return nil
	case syntax.OpAnyChar, syntax.OpAnyCharNotNL:
		return []string{"x"}
	case syntax.OpCapture:
		return routeSamples(re.Sub[0])
	case syntax.OpPlus:
		return routeSamples(re.Sub[0])
	case syntax.OpStar, syntax.OpQuest:
		return append([]string{""}, routeSamples(re.Sub[0])...)
	case syntax.OpRepeat:
		out := []string{""}
		n := max(re.Min, 1)
		for range n {
			out = product(out, routeSamples(re.Sub[0]))
		}
		if re.Min == 0 {
			out = append([]string{""}, out...)
		}
		return out
	case syntax.OpConcat:
		out := []string{""}
		for _, s := range re.Sub {
			out = product(out, routeSamples(s))
		}
		return out
	case syntax.OpAlternate:
		var out []string
		for _, s := range re.Sub {
			out = append(out, routeSamples(s)...)
		}
		return out
	default: // anchors, empty match, word boundaries
		return []string{""}
	}
}

func product(a, b []string) []string {
	out := make([]string, 0, len(a)*len(b))
	for _, x := range a {
		for _, y := range b {
			out = append(out, x+y)
		}
	}
	if len(out) > 500 {
		out = out[:500]
	}
	return out
}

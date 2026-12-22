package server

// Route discovery and path building for the permission matrix
// (audit_matrix_test.go). Candidates come from the package source: every
// string literal of the form "METHOD /path", plus the app-shell loops that
// register "GET "+p over a literal list. Which candidates the real ServeMux
// serves is decided at run time (auditRegistered), so the list follows the
// code without a hand-kept copy.

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type auditRoute struct {
	Method, Pattern string
	File            string
	Line            int
}

func (r auditRoute) key() string { return r.Method + " " + r.Pattern }

// auditRelationRoutes: routes whose {id} names another band or account, a
// relation the caller owns (a block), not an object of a band. Unblocking an
// absent block is idempotent, so 204 for any id is by design (batch 68 notes),
// not a cross-band answer.
var auditRelationRoutes = map[string]bool{
	"DELETE /api/blocks/{id}":         true,
	"DELETE /api/me/live-blocks/{id}": true,
}

var auditPatternRE = regexp.MustCompile(`^(GET|POST|PUT|DELETE|PATCH|HEAD) (/\S*)$`)

// auditCandidates parses the non-test Go files of this package.
func auditCandidates(t *testing.T) []auditRoute {
	t.Helper()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	seen := map[string]auditRoute{}
	add := func(method, pattern string, pos token.Pos) {
		p := fset.Position(pos)
		r := auditRoute{Method: method, Pattern: pattern, File: filepath.Base(p.Filename), Line: p.Line}
		if _, ok := seen[r.key()]; !ok {
			seen[r.key()] = r
		}
	}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, f, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(file, func(n ast.Node) bool {
			switch x := n.(type) {
			case *ast.BasicLit:
				if x.Kind != token.STRING {
					return true
				}
				s, err := strconv.Unquote(x.Value)
				if err != nil {
					return true
				}
				if m := auditPatternRE.FindStringSubmatch(s); m != nil {
					add(m[1], m[2], x.Pos())
				}
			case *ast.RangeStmt:
				// for _, p := range []string{"/a", "/b"} { mux.HandleFunc("GET "+p, …) }
				lit, ok := x.X.(*ast.CompositeLit)
				if !ok {
					return true
				}
				v, ok := x.Value.(*ast.Ident)
				if !ok {
					return true
				}
				method := ""
				ast.Inspect(x.Body, func(n ast.Node) bool {
					b, ok := n.(*ast.BinaryExpr)
					if !ok || b.Op != token.ADD {
						return true
					}
					l, lok := b.X.(*ast.BasicLit)
					r, rok := b.Y.(*ast.Ident)
					if lok && rok && r.Name == v.Name {
						if s, err := strconv.Unquote(l.Value); err == nil && strings.HasSuffix(s, " ") {
							method = strings.TrimSpace(s)
						}
					}
					return true
				})
				if method == "" {
					return true
				}
				for _, e := range lit.Elts {
					if bl, ok := e.(*ast.BasicLit); ok {
						if s, err := strconv.Unquote(bl.Value); err == nil && strings.HasPrefix(s, "/") {
							add(method, s, bl.Pos())
						}
					}
				}
			}
			return true
		})
	}
	// Built from a constant of another package (server.go), and one page
	// per policy key (datarights.go: "GET /"+k): not literals.
	seen["GET /.well-known/akkoord"] = auditRoute{Method: "GET", Pattern: "/.well-known/akkoord", File: "server.go"}
	delete(seen, "GET /")
	delete(seen, "GET /b/{slug}/")
	for _, k := range store.Policies {
		seen["GET /"+k] = auditRoute{Method: "GET", Pattern: "/" + k, File: "datarights.go"}
		seen["GET /b/{slug}/"+k] = auditRoute{Method: "GET", Pattern: "/b/{slug}/" + k, File: "datarights.go"}
	}
	out := make([]auditRoute, 0, len(seen))
	for _, r := range seen {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Pattern != out[j].Pattern {
			return out[i].Pattern < out[j].Pattern
		}
		return out[i].Method < out[j].Method
	})
	return out
}

var auditWildRE = regexp.MustCompile(`\{([a-zA-Z_]+)(\.\.\.)?\}`)

// auditIDs fills the wildcards of a pattern from the fixture. Each wildcard
// is looked up by "segment/{name}" (the segment before it), then by its name
// alone, then falls back to def.
type auditIDs map[string]string

func (ids auditIDs) path(pattern, def string) string {
	p := strings.TrimSuffix(pattern, "{$}")
	segs := strings.Split(p, "/")
	for i, s := range segs {
		m := auditWildRE.FindStringSubmatch(s)
		if m == nil {
			continue
		}
		prev := ""
		if i > 0 {
			prev = segs[i-1]
		}
		v, ok := ids[prev+"/"+m[1]]
		if !ok {
			v, ok = ids[m[1]]
		}
		if !ok {
			v = def
		}
		segs[i] = auditWildRE.ReplaceAllString(s, v)
	}
	return strings.Join(segs, "/")
}

// hasWild: the pattern names an object (an id, token or slug).
func auditHasWild(pattern string) bool { return auditWildRE.MatchString(pattern) }

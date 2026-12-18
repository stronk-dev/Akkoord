package server

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"path"
	"strings"

	"github.com/stronk-dev/akkoord/web"
)

// assets serves web/dist and the self-hosted fonts (web/fonts) under
// content-hashed names (songs.3f2a…9c.js, inter.…woff2), so Cloudflare and
// browsers may cache them forever and a deploy is never stale.
type assets struct {
	byName map[string][]byte // hashed name -> content
	hashed map[string]string // plain name -> hashed name
}

func loadAssets() *assets {
	a := &assets{byName: map[string][]byte{}, hashed: map[string]string{}}
	for _, dir := range []string{"dist", "fonts", "i18n"} {
		entries, _ := fs.ReadDir(web.Files, dir)
		for _, e := range entries {
			if dir == "i18n" && e.Name() == "nl.json" {
				continue // Dutch is compiled into app.js
			}
			b, err := fs.ReadFile(web.Files, dir+"/"+e.Name())
			if err != nil || e.IsDir() {
				continue
			}
			sum := sha256.Sum256(b)
			ext := path.Ext(e.Name())
			h := strings.TrimSuffix(e.Name(), ext) + "." + hex.EncodeToString(sum[:6]) + ext
			a.byName[h] = b
			a.hashed[e.Name()] = h
		}
	}
	return a
}

// rewrite points /assets/<plain> references in a page at the hashed names.
func (a *assets) rewrite(page []byte) []byte {
	s := string(page)
	for plain, h := range a.hashed {
		s = strings.ReplaceAll(s, "/assets/"+plain+`"`, "/assets/"+h+`"`)
	}
	return []byte(s)
}

func (a *assets) serve(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	b, ok := a.byName[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	switch path.Ext(name) {
	case ".js":
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	case ".css":
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
	case ".json":
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
	case ".woff2":
		w.Header().Set("Content-Type", "font/woff2")
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Write(b)
}

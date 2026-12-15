package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/web"
)

// serviceWorker builds /sw.js once: the template from web/sw.js with this
// build's version and the asset URLs to precache. Its bytes change with every
// deploy that changes an asset, so browsers install the new worker.
func (a *assets) serviceWorker() []byte {
	tpl, err := fs.ReadFile(web.Files, "sw.js")
	if err != nil {
		panic("embedded sw.js missing: " + err.Error())
	}
	urls := []string{"/manifest.webmanifest", "/brand/favicon.svg", "/brand/apple-touch-icon.png", "/brand/icon-192.png"}
	for _, h := range a.hashed {
		urls = append(urls, "/assets/"+h)
	}
	sort.Strings(urls)
	list, _ := json.Marshal(urls)
	sum := sha256.Sum256(list)
	s := strings.Replace(string(tpl), "'__VERSION__'", "'"+hex.EncodeToString(sum[:6])+"'", 1)
	s = strings.Replace(s, "__ASSETS__", string(list), 1)
	return []byte(s)
}

// serveSW serves the worker uncached (Cloudflare included), so updates are seen at once.
func serveSW(body []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Header().Set("Service-Worker-Allowed", "/")
		w.Write(body)
	}
}

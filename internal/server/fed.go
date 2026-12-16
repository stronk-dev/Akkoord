package server

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Federation, phase 0 (docs/FEDERATION.md, docs/federation/CONTRACT.md).
// Nothing here calls another server: the server key, /.well-known/akkoord,
// the federation settings in /beheer, and moving a band ("Verhuizen"):
//
//	GET    /.well-known/akkoord                 public; federation:"off" by default
//	GET    /.well-known/akkoord/moved/{slug}    the signed "Verhuisd naar" record (federation on only)
//	GET    /api/band/move                       the band's handle and its move record (any member)
//	GET    /api/band/move/bundle                lid: the signed move bundle (zip)
//	POST   /api/band/move           {to}        lid: "Verhuisd naar": old links redirect for a year
//	DELETE /api/band/move                       lid: undo it
//	GET    /api/admin/federation                admin: settings, keys, the well-known document
//	PUT    /api/admin/federation    {settings}  admin
//	POST   /api/admin/federation/rotate         admin: a new server key, signed by the old one
//	POST   /api/admin/import        (zip body)  admin: a band from a move bundle, with a start link

const (
	moveFor      = 365 * 24 * time.Hour // old links redirect this long
	maxBundle    = 64 << 20             // upload cap of a move bundle
	maxBundleRaw = 256 << 20            // uncompressed cap of band.json
)

var fedAdminRoutes = []string{"GET /api/admin/federation", "PUT /api/admin/federation", "POST /api/admin/federation/rotate", "POST /api/admin/import"}

// moveRoutes: band.json carries every song text, so the bundle is for lids
// (lidOnly); GET /api/band/move (the notice) is for every member.
var moveRoutes = []string{"GET /api/band/move/bundle", "POST /api/band/move", "DELETE /api/band/move"}

// fedPersonal: the band's handle and move notice, for every member.
var fedPersonal = []string{"GET /api/band/move"}

// moves caches the "Verhuisd naar" records for the redirect middleware.
type moves struct {
	mu     sync.RWMutex
	bySlug map[string]store.BandMove
	byWS   map[int64]store.BandMove
}

func (m *moves) load(ctx context.Context, st *store.Store) {
	all, err := st.BandMoves(ctx)
	if err != nil {
		slog.Error("band moves", "err", err)
		return
	}
	bySlug, byWS := map[string]store.BandMove{}, map[int64]store.BandMove{}
	for _, x := range all {
		bySlug[x.Slug], byWS[x.Workspace] = x, x
	}
	m.mu.Lock()
	m.bySlug, m.byWS = bySlug, byWS
	m.mu.Unlock()
}

func (m *moves) slug(s string) (store.BandMove, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	x, ok := m.bySlug[s]
	return x, ok
}

func (m *moves) band(ws int64) (store.BandMove, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	x, ok := m.byWS[ws]
	return x, ok
}

func (m *moves) any() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return len(m.byWS) > 0
}

func (s *server) fedRoutes(mux *http.ServeMux) {
	s.node = &fed.Node{Keys: &fed.Keys{DB: s.st.DB, Now: s.st.Now}, Settings: s.st.FedSettings, Origin: s.publicURL}
	s.moved = &moves{}
	ctx := context.Background()
	if _, err := s.node.Keys.Current(ctx); err != nil { // first start: the server key
		slog.Error("server key", "err", err)
	}
	s.moved.load(ctx, s.st)
	mux.HandleFunc("GET "+fed.WellKnownPath, s.wellKnown)
	mux.HandleFunc("GET "+fed.WellKnownPath+"/moved/{slug}", s.movedRecord)
	mux.Handle("GET /api/band/move", s.auth(s.getMove))
	mux.Handle("GET /api/band/move/bundle", s.auth(s.moveBundle))
	mux.Handle("POST /api/band/move", s.auth(s.postMove))
	mux.Handle("DELETE /api/band/move", s.auth(s.deleteMove))
	h := map[string]http.HandlerFunc{
		"GET /api/admin/federation": s.adminFed, "PUT /api/admin/federation": s.adminFedPut,
		"POST /api/admin/federation/rotate": s.adminFedRotate, "POST /api/admin/import": s.adminImport,
	}
	for p, f := range h {
		mux.Handle(p, s.adminOnly(f))
	}
}

// origin is our public origin: -public-url, else what this request used.
func (s *server) origin(r *http.Request) string {
	if s.publicURL != "" {
		return s.publicURL
	}
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	return scheme + "://" + strings.ToLower(r.Host)
}

// nodeFor is the node with our origin (the request's when -public-url is unset).
func (s *server) nodeFor(r *http.Request) *fed.Node {
	n := *s.node
	n.Origin = s.origin(r)
	return &n
}

func (s *server) wellKnown(w http.ResponseWriter, r *http.Request) { s.nodeFor(r).ServeWellKnown(w, r) }

func (s *server) movedRecord(w http.ResponseWriter, r *http.Request) {
	mv, ok := s.moved.slug(r.PathValue("slug"))
	if !ok || !s.st.FedSettings(r.Context()).On {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=3600")
	writeJSON(w, http.StatusOK, map[string]string{"record": mv.Record, "sig": mv.Sig, "key_id": mv.KeyID})
}

// ---------- the band's side: Verhuizen ----------

func (s *server) moveOut(r *http.Request, ws int64, slug string) map[string]any {
	out := map[string]any{"handle": fed.BandHandle(slug, s.origin(r))}
	if mv, ok := s.moved.band(ws); ok {
		out["moved"] = map[string]any{"to": mv.To, "at": mv.At, "until": mv.Until}
	}
	if o := s.st.BandImport(r.Context(), ws); o != nil {
		out["came_from"] = o.FromBand
	}
	return out
}

func (s *server) getMove(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	writeJSON(w, http.StatusOK, s.moveOut(r, m.Workspace.ID, s.slugOf(r, m.Workspace.ID)))
}

func (s *server) slugOf(r *http.Request, ws int64) string {
	var slug string
	s.st.DB.QueryRowContext(r.Context(), `SELECT coalesce(slug, '') FROM workspaces WHERE id = ?`, ws).Scan(&slug)
	return slug
}

// Manifest is manifest.json of a move bundle; manifest.sig signs its exact
// bytes with the old server's key.
type Manifest struct {
	T        string            `json:"t"` // "akkoord.band-move"
	V        int               `json:"v"`
	Schema   int               `json:"schema"`
	Band     string            `json:"band"` // band@domain
	Name     string            `json:"name"`
	From     string            `json:"from"` // origin of the old server
	Created  int64             `json:"created"`
	Software string            `json:"software"`
	Version  string            `json:"version"`
	Protocol string            `json:"protocol"`
	Key      ManifestKey       `json:"key"`
	Files    map[string]string `json:"files"` // name → Content-Digest (sha-256)
}

type ManifestKey struct {
	ID      string `json:"id"`
	Ed25519 string `json:"ed25519"`
}

const bundleReadme = `Akkoord: verhuizing van een band
================================

Dit bestand is de hele band: liedjes met al hun versies, grepen, setlijsten
en deellinks. Er staan songteksten in: deel het alleen met de beheerder van
de nieuwe server.

  manifest.json  wat erin zit, van welke server, met welke sleutel
  manifest.sig   de handtekening van de oude server over manifest.json
  band.json      de band zelf

Op de nieuwe server: Beheer -> Federatie -> Band ontvangen.
`

// buildBundle makes the signed zip for a band.
func (s *server) buildBundle(ctx context.Context, origin string, ws int64) ([]byte, string, error) {
	b, err := s.st.ExportBand(ctx, ws)
	if err != nil {
		return nil, "", err
	}
	data, err := json.MarshalIndent(b, "", " ")
	if err != nil {
		return nil, "", err
	}
	n := *s.node
	n.Origin = origin
	key, err := n.Signer(ctx)
	if err != nil {
		return nil, "", err
	}
	man, _ := json.MarshalIndent(Manifest{T: "akkoord.band-move", V: 1, Schema: b.Schema, Band: fed.BandHandle(b.Band.Slug, origin), Name: b.Band.Name,
		From: origin, Created: time.Now().Unix(), Software: "akkoord", Version: fed.Version, Protocol: fed.Protocol,
		Key: ManifestKey{ID: key.ID, Ed25519: base64.StdEncoding.EncodeToString(key.Public)}, Files: map[string]string{"band.json": fed.ContentDigest(data)}}, "", " ")
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for _, f := range []struct {
		name string
		data []byte
	}{{"manifest.json", man}, {"manifest.sig", []byte(fed.SignBlob(key, man))}, {"band.json", data}, {"LEESMIJ.txt", []byte(bundleReadme)}} {
		w, err := z.Create(f.name)
		if err != nil {
			return nil, "", err
		}
		w.Write(f.data)
	}
	if err := z.Close(); err != nil {
		return nil, "", err
	}
	return buf.Bytes(), b.Band.Slug, nil
}

func (s *server) moveBundle(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	data, slug, err := s.buildBundle(r.Context(), s.origin(r), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="akkoord-verhuizing-%s-%s.zip"`, slug, time.Now().Format("2006-01-02")))
	w.Write(data)
}

// MoveRecord is the signed "Verhuisd naar" record.
type MoveRecord struct {
	T     string `json:"t"` // "akkoord.band-moved"
	V     int    `json:"v"`
	Band  string `json:"band"` // band@old-domain
	From  string `json:"from"`
	To    string `json:"to"` // https://new.example/b/slug
	At    int64  `json:"at"`
	Until int64  `json:"until"`
}

// parseMoveTarget accepts http(s)://host/b/{slug} on another server.
func parseMoveTarget(raw, ourOrigin string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("give the band's address on the new server, like https://akkoord.example/b/de-band")
	}
	slug, ok := strings.CutPrefix(strings.TrimRight(u.Path, "/"), "/b/")
	if !ok || !validSlug(slug) {
		return "", errors.New("the address must end in /b/<band>")
	}
	if strings.EqualFold(u.Host, fed.HostOf(ourOrigin)) {
		return "", errors.New("that is this server")
	}
	return u.Scheme + "://" + strings.ToLower(u.Host) + "/b/" + slug, nil
}

func (s *server) postMove(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var req struct {
		To string `json:"to"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	origin := s.origin(r)
	to, err := parseMoveTarget(req.To, origin)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	slug := s.slugOf(r, m.Workspace.ID)
	key, err := s.nodeFor(r).Signer(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	now := s.st.Clock()
	rec, _ := json.Marshal(MoveRecord{T: "akkoord.band-moved", V: 1, Band: fed.BandHandle(slug, origin), From: origin, To: to, At: now, Until: now + int64(moveFor/time.Second)})
	mv := store.BandMove{Workspace: m.Workspace.ID, Slug: slug, To: to, Record: string(rec), Sig: fed.SignBlob(key, rec), KeyID: key.ID, By: m.ID, At: now, Until: now + int64(moveFor/time.Second)}
	if err := s.st.SetBandMove(r.Context(), mv); err != nil {
		serverErr(w, err)
		return
	}
	s.moved.load(r.Context(), s.st)
	writeJSON(w, http.StatusOK, s.moveOut(r, m.Workspace.ID, slug))
}

func (s *server) deleteMove(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if err := s.st.DeleteBandMove(r.Context(), m.Workspace.ID); err != nil {
		serverErr(w, err)
		return
	}
	s.moved.load(r.Context(), s.st)
	w.WriteHeader(http.StatusNoContent)
}

// movedGate: a moved band is read-only here (reads, downloads, the person's
// own things and undoing the move still work).
func (s *server) movedGate(w http.ResponseWriter, r *http.Request, m store.Member) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead || gateHas(wachtGate, r) || (r.Method == http.MethodDelete && r.URL.Path == "/api/band/move") {
		return false
	}
	mv, ok := s.moved.band(m.Workspace.ID)
	if !ok {
		return false
	}
	writeJSON(w, http.StatusForbidden, map[string]any{"error": "this band moved", "moved": true, "to": mv.To, "readonly": true})
	return true
}

// redirectMoved sends old links of a moved band to its new server for a
// year: /b/{slug}/… pages, /p/{slug} and share links /s/{token}. Signed-in
// members of the band stay (they see the notice and can still read and
// download here).
func (s *server) redirectMoved(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.Method != http.MethodGet && r.Method != http.MethodHead) || !s.moved.any() {
			next.ServeHTTP(w, r)
			return
		}
		p := r.URL.Path
		var mv store.BandMove
		var ok bool
		var rest string
		kind := ""
		switch {
		case strings.HasPrefix(p, "/b/"):
			slug, tail, _ := strings.Cut(strings.TrimPrefix(p, "/b/"), "/")
			if mv, ok = s.moved.slug(slug); ok {
				kind, rest = "b", tail
			}
		case strings.HasPrefix(p, "/p/"):
			if mv, ok = s.moved.slug(strings.Trim(strings.TrimPrefix(p, "/p/"), "/")); ok {
				kind = "p"
			}
		case strings.HasPrefix(p, "/s/"):
			tok := strings.TrimPrefix(p, "/s/")
			if ws := s.st.ShareBand(r.Context(), tok); ws != 0 {
				if mv, ok = s.moved.band(ws); ok {
					kind, rest = "s", tok
				}
			}
		}
		if !ok || s.st.Clock() > mv.Until || (kind == "b" && s.memberOf(r, mv.Workspace)) {
			next.ServeHTTP(w, r)
			return
		}
		u, err := url.Parse(mv.To)
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		newSlug := strings.TrimPrefix(u.Path, "/b/")
		target := mv.To
		switch kind {
		case "b":
			if rest != "" {
				target += "/" + rest
			}
		case "p":
			target = u.Scheme + "://" + u.Host + "/p/" + newSlug
		case "s":
			target = u.Scheme + "://" + u.Host + "/s/" + rest
		}
		if r.URL.RawQuery != "" && kind != "s" {
			target += "?" + r.URL.RawQuery
		}
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Header().Set("Akkoord-Moved-To", mv.To)
		http.Redirect(w, r, target, http.StatusFound)
	})
}

// memberOf: is this request signed in as a member of band ws?
func (s *server) memberOf(r *http.Request, ws int64) bool {
	acct := s.signedInAccount(r)
	if acct == 0 {
		return false
	}
	ms, err := s.st.AccountMembers(r.Context(), acct)
	if err != nil {
		return false
	}
	for _, m := range ms {
		if m.Workspace.ID == ws {
			return true
		}
	}
	return false
}

// ---------- the admin's side ----------

type adminKey struct {
	ID          string `json:"id"`
	Fingerprint string `json:"fingerprint"`
	Created     int64  `json:"created"`
	Retired     int64  `json:"retired,omitempty"`
}

func (s *server) adminFed(w http.ResponseWriter, r *http.Request) {
	n := s.nodeFor(r)
	keys, err := n.Keys.Published(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	ks := []adminKey{}
	for _, k := range keys {
		ak := adminKey{ID: k.ID, Fingerprint: fingerprint(k.Public), Created: k.Created.Unix()}
		if !k.Retired.IsZero() {
			ak.Retired = k.Retired.Unix()
		}
		ks = append(ks, ak)
	}
	doc, _ := n.WellKnown(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{"settings": s.st.FedSettings(r.Context()), "keys": ks, "well_known": doc,
		"origin": n.Origin, "public_url": s.publicURL != "", "version": fed.Version, "protocol": fed.Protocol})
}

// fingerprint: the key in groups of four, for comparing by eye.
func fingerprint(pub ed25519.PublicKey) string {
	h := strings.ToUpper(fmt.Sprintf("%x", []byte(pub)))[:32]
	var parts []string
	for i := 0; i < len(h); i += 4 {
		parts = append(parts, h[i:i+4])
	}
	return strings.Join(parts, " ")
}

func (s *server) adminFedPut(w http.ResponseWriter, r *http.Request) {
	var req fed.Settings
	if !readJSON(w, r, &req) {
		return
	}
	s.done(w, s.st.SetFedSettings(r.Context(), s.actor(r), req))
}

func (s *server) adminFedRotate(w http.ResponseWriter, r *http.Request) {
	k, err := s.node.Keys.Rotate(r.Context())
	if err == nil {
		err = s.st.LogAdmin(r.Context(), s.actor(r), "key_rotate", k.ID, "")
	}
	s.done(w, err)
}

var errBundleSig = errors.New("the signature of this move bundle does not match")

// readBundle opens and verifies a move bundle: manifest.sig over
// manifest.json with the key named in it, band.json's digest, the schema.
func readBundle(data []byte) (*Manifest, []byte, *store.Bundle, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, nil, nil, store.ErrBundle
	}
	files := map[string][]byte{}
	for _, f := range z.File {
		if f.Name != "manifest.json" && f.Name != "manifest.sig" && f.Name != "band.json" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return nil, nil, nil, store.ErrBundle
		}
		b, err := io.ReadAll(io.LimitReader(rc, maxBundleRaw+1))
		rc.Close()
		if err != nil || len(b) > maxBundleRaw {
			return nil, nil, nil, store.ErrBundle
		}
		files[f.Name] = b
	}
	man, sig, band := files["manifest.json"], files["manifest.sig"], files["band.json"]
	var m Manifest
	if man == nil || band == nil || json.Unmarshal(man, &m) != nil || m.T != "akkoord.band-move" || m.V != 1 {
		return nil, nil, nil, store.ErrBundle
	}
	pub, err := base64.StdEncoding.DecodeString(m.Key.Ed25519)
	if err != nil || len(pub) != ed25519.PublicKeySize || fed.KeyID(pub) != m.Key.ID || !fed.VerifyBlob(pub, man, strings.TrimSpace(string(sig))) {
		return nil, nil, nil, errBundleSig
	}
	if fed.CheckDigest(m.Files["band.json"], band) != nil {
		return nil, nil, nil, errBundleSig
	}
	var b store.Bundle
	if err := json.Unmarshal(band, &b); err != nil || b.Schema != m.Schema {
		return nil, nil, nil, store.ErrBundle
	}
	return &m, man, &b, nil
}

func (s *server) adminImport(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBundle))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "the bundle is too large")
		return
	}
	m, man, b, err := readBundle(data)
	if errors.Is(err, errBundleSig) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "signature": false})
		return
	}
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.EqualFold(fed.HostOf(m.From), fed.HostOf(s.origin(r))) {
		writeErr(w, http.StatusBadRequest, "this bundle comes from this server")
		return
	}
	var dup int
	s.st.DB.QueryRowContext(r.Context(), `SELECT count(*) FROM band_imports WHERE manifest = ?`, string(man)).Scan(&dup)
	if dup > 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "this bundle was imported already", "duplicate": true})
		return
	}
	pub, _ := base64.StdEncoding.DecodeString(m.Key.Ed25519)
	band, err := s.st.ImportBand(r.Context(), s.actor(r), b, store.BandOrigin{FromBand: m.Band, FromOrigin: m.From, KeyID: m.Key.ID, Public: pub, Manifest: string(man)})
	if errors.Is(err, store.ErrBundle) {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	tok, err := s.st.CreateSetup(r.Context(), band.ID, 14*24*time.Hour)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	origin := s.origin(r)
	writeJSON(w, http.StatusCreated, map[string]any{"band": band, "link": origin + "/i/" + tok, "address": origin + "/b/" + band.Slug,
		"from": m.Band, "from_origin": m.From, "key_id": m.Key.ID, "fingerprint": fingerprint(pub)})
}

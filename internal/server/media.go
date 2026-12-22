package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Photos and videos of a night (docs/SESSION_PHOTOS.md). They hang on the
// night (day, part, event), shared by every sessie, take and planner event of
// that night. A new upload sits in its uploader's own tray until they share
// it ("Delen met band"). Any lid deletes a shared item, the uploader their own.
// "Ook voor aanhang" is one switch per night.
//
//	GET    /api/media?night=KEY            the night: items, my tray, its settings, quota
//	GET    /api/media/nights               nights with items the viewer sees (covers, counts)
//	POST   /api/media                      {night, name, size, type, taken_at, taken_src, client_key, sha256?}
//	                                       -> 201 item | 200 item (same client_key: resume) | 200 {dup, item}
//	PUT    /api/media/{id}/chunk?offset=N  raw bytes (the recordings' protocol)
//	POST   /api/media/{id}/complete        metadata stripped, copies made -> item
//	PUT    /api/media/{id}/poster          a browser-made poster (servers without ffmpeg)
//	GET    /api/media/{id}                 one item
//	GET    /api/media/{id}/file?v=t|d|o|p|s[&dl=1]   thumb, display, original, poster, playback
//	DELETE /api/media/{id}
//	POST   /api/media/{id}/retry           the uploader: a failed step again (procview.go)
//	POST   /api/media/share                {ids} my tray items to the band
//	PUT    /api/media/night?night=KEY      {aanhang?, cover?}  lids
//	GET    /api/media/marks?recording=ID   photos on a recording's or take's timeline
//	PUT    /api/media/clock?recording=ID   {start, src} from the device, or {offset} (the uploader's nudge)
//	GET    /m/{ws}/{id}/{v}?e=&t=          the separate media host (-media-url), signed
//
// Privacy: every endpoint and live event goes through mayViewMedia; what the
// viewer may not see is a 404, and never in a list, a count, a cover, a card
// or an event. Media is never in share links, scat views or the .ics feed.

func (s *server) mediaRoutes(mux *http.ServeMux) {
	h := func(f http.HandlerFunc) http.Handler { return s.auth(s.mediaOn(f)) }
	s.standaloneRoutes(mux)
	mux.Handle("GET /api/media", h(s.listMedia))
	mux.Handle("GET /api/media/nights", h(s.listNights))
	mux.Handle("POST /api/media", h(s.createMedia))
	mux.Handle("POST /api/media/share", h(s.shareMedia))
	mux.Handle("PUT /api/media/night", h(s.putNight))
	mux.Handle("GET /api/media/marks", h(s.mediaMarks))
	mux.Handle("PUT /api/media/clock", h(s.putClock))
	mux.Handle("GET /api/media/{id}", h(s.getMedia))
	mux.Handle("DELETE /api/media/{id}", h(s.deleteMedia))
	mux.Handle("PUT /api/media/{id}/chunk", h(s.mediaChunk))
	mux.Handle("POST /api/media/{id}/complete", h(s.completeMedia))
	mux.Handle("PUT /api/media/{id}/poster", h(s.putPoster))
	mux.Handle("GET /api/media/{id}/file", h(s.mediaFile))
	mux.Handle("GET /api/video/{id}/play", h(s.videoPlay))
	mux.Handle("POST /api/media/{id}/retry", h(s.retryMedia))
	mux.HandleFunc("GET /m/{ws}/{id}/{v}", s.signedMedia)
}

func (s *server) mediaOn(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.media == nil {
			writeErr(w, http.StatusServiceUnavailable, "media are not enabled on this server")
			return
		}
		h(w, r)
	}
}

func (s *server) mediaFF() bool { return s.ff.ffmpeg != "" && s.ff.ffprobe != "" && s.media != nil }

// ---------- the one visibility rule ----------

const (
	tierLid      = store.TierLid
	tierInvaller = store.TierInvaller
	tierAanhang  = store.TierAanhang
)

// mediaTier is how a member belongs to the band (members.tier, tiers.go);
// "" for a member that is gone, which sees nothing.
func (s *server) mediaTier(ctx context.Context, member int64) string {
	t, _ := s.st.TierOf(ctx, member)
	return t
}

// mayViewMedia is the only place that decides who sees an item:
//   - the uploader always (their tray, and items still being processed);
//   - nobody else before it is shared and ready;
//   - lids and invallers every shared item of their band;
//   - aanhang only when the whole night is marked "Ook voor aanhang".
func mayViewMedia(viewer int64, tier string, it store.Media, aanhangNight bool) bool {
	if it.Uploader != 0 && it.Uploader == viewer {
		return true
	}
	if it.SharedAt == 0 || it.State != "ready" || it.Warn != "" {
		return false
	}
	if tier == tierAanhang {
		return aanhangNight
	}
	return tier == tierLid || tier == tierInvaller
}

// mayDeleteMedia: the uploader their own; any lid anything shared.
func mayDeleteMedia(viewer int64, tier string, it store.Media) bool {
	return it.Uploader == viewer || tier == tierLid && it.SharedAt != 0
}

// viewer is who asks, resolved once per request.
type viewer struct {
	id, ws    int64
	cardOwner int64
	tier      string
	mem       store.Member               // who asks (attachments: the conversation's rule)
	nights    map[string]store.NightInfo // lazily: the band's night settings
}

func (s *server) viewerOf(r *http.Request) *viewer {
	m := member(r)
	if r.Context().Value(cardUploadScope{}) == true {
		return &viewer{cardOwner: m.Account}
	}
	tier, _ := s.st.MemberTier(r.Context(), m)
	return &viewer{id: m.ID, ws: m.Workspace.ID, tier: tier, mem: m}
}

func (s *server) aanhangNight(ctx context.Context, v *viewer, n store.Night) bool {
	if v.nights == nil {
		v.nights, _ = s.st.AllNightSettings(ctx, v.ws)
		if v.nights == nil {
			v.nights = map[string]store.NightInfo{}
		}
	}
	return v.nights[n.Key()].Aanhang
}

func (s *server) sees(ctx context.Context, v *viewer, it store.Media) bool {
	if it.Workspace != v.ws {
		return false
	}
	if it.Conv != 0 { // an attachment: the conversation decides (attachments.go)
		return s.seesAttachment(ctx, v, it)
	}
	if v.tier == store.TierOudLid { // the afscheidsmap: their own, while the band leaves it open (lineup.go)
		return it.Uploader == v.id && it.State == "ready" && s.st.AfscheidOpen(ctx, v.id)
	}
	return mayViewMedia(v.id, v.tier, it, s.aanhangNight(ctx, v, it.Night))
}

// mediaAudience: the members of ws who may see at least one of items (for
// live events; default deny).
func (s *server) mediaAudience(ctx context.Context, ws int64, items ...store.Media) func(int64) bool {
	nights, _ := s.st.AllNightSettings(ctx, ws)
	return func(id int64) bool {
		tier := s.mediaTier(ctx, id)
		for _, it := range items {
			if it.Conv == 0 && mayViewMedia(id, tier, it, nights[it.Night.Key()].Aanhang) {
				return true
			}
		}
		return false
	}
}

// announce tells those who may see any of items (before or after a change)
// that their night changed. Never the whole band by default.
func (s *server) announce(r *http.Request, items ...store.Media) {
	night := items[:0:0]
	for _, it := range items {
		if it.Conv != 0 {
			s.attachmentChanged(it) // its conversation's readers, never the night's
		} else {
			night = append(night, it)
		}
	}
	items = night
	if len(items) == 0 {
		return
	}
	ws := items[0].Workspace
	if ws == 0 {
		return
	}
	allow := s.mediaAudience(context.Background(), ws, items...)
	keys := map[string]bool{}
	for _, it := range items {
		keys[it.Night.Key()] = true
	}
	ev := liveEvent{Type: "changed", Topic: "media"}
	if r != nil {
		m := member(r)
		ev.By, ev.Member, ev.Client = m.DisplayName, m.ID, clientID(r)
	}
	for k := range keys {
		ev.Path = "/api/media?night=" + k
		s.hub.publishTo(ws, ev, allow)
	}
}

// ---------- views ----------

type mediaView struct {
	CanPublic        bool  `json:"can_public,omitempty"`
	SourceEncoder    bool  `json:"source_encoder,omitempty"`
	CanClip          bool  `json:"can_clip,omitempty"`
	SourceStream     int64 `json:"source_stream,omitempty"`
	SourceMoment     int64 `json:"source_moment,omitempty"`
	SessionRecording int64 `json:"session_recording,omitempty"`
	store.Media
	FWExpires int64             `json:"fw_expires,omitempty"`
	Src       map[string]string `json:"src"`
	Mine      bool              `json:"mine,omitempty"`
	Shared    bool              `json:"shared,omitempty"`
	CanDelete bool              `json:"can_delete,omitempty"`
	Work      *jobView          `json:"work,omitempty"` // processing that waits, runs or (uploader only) failed (procview.go)
}

func (s *server) mview(v *viewer, it store.Media) mediaView {
	out := mediaView{Media: it, Src: map[string]string{}, Mine: it.Uploader == v.id, Shared: it.SharedAt != 0, CanDelete: mayDeleteMedia(v.id, v.tier, it)}
	if it.Conv != 0 {
		out.CanDelete = it.Uploader == v.id // an attachment: its sender only
	}
	if v.cardOwner != 0 || v.id != 0 && v.id == it.Uploader || v.tier == tierLid {
		out.FWExpires = it.FWExpiry
	}
	out.CanPublic = it.SourceStream != 0 && it.State == "ready" && it.Warn == "" && (v.cardOwner != 0 && it.HasReplay || v.tier == tierLid && (it.SharedAt != 0 || it.HasReplay))
	out.CanClip = it.SourceStream != 0 && it.SourceMoment == 0 && it.State == "ready" && it.Warn == "" && s.mediaFF() && (store.Full(v.tier) || v.cardOwner != 0)
	if out.Mine {
		out.SourceEncoder = it.SourceEncoder
		out.SourceStream, out.SourceMoment, out.SessionRecording = it.SourceStream, it.SourceMoment, it.SessionRecording
	}
	if it.Uploader != v.id {
		out.Received, out.Size = 0, it.Size
	}
	if it.State == "uploading" {
		return out
	}
	if it.Thumb {
		out.Src["t"] = s.mediaSrc(it.Workspace, it.ID, "t")
	}
	if it.Display {
		out.Src["d"] = s.mediaSrc(it.Workspace, it.ID, "d")
	}
	if it.Poster {
		out.Src["p"] = s.mediaSrc(it.Workspace, it.ID, "p")
	}
	if it.Kind == "video" && it.State == "ready" && !(it.SourcePart > 0 && it.Warn != "") {
		out.Src["s"] = s.mediaSrc(it.Workspace, it.ID, "s")
		if it.SharedAt != 0 && it.Workspace != 0 {
			out.Src["play"] = "/api/video/" + strconv.FormatInt(it.ID, 10) + "/play"
		} else if v.cardOwner != 0 && it.CardVideo {
			out.Src["play"] = "/api/me/videos/" + strconv.FormatInt(it.ID, 10) + "/play"
		}
		if it.LowCopy {
			out.Src["z"] = s.mediaSrc(it.Workspace, it.ID, "z")
		}
	}
	if it.State == "ready" {
		out.Src["o"] = s.mediaSrc(it.Workspace, it.ID, "o")
		if it.SourcePart > 0 && it.Warn != "" && it.Workspace != 0 {
			out.Src["o"] = "/api/media/" + strconv.FormatInt(it.ID, 10) + "/file?v=o"
		}
	}
	return out
}

// coverOf is the night's cover among visible items: the one a lid picked,
// else the first landscape photo by capture time, else the first item.
func coverOf(items []store.Media, picked int64) *store.Media {
	var first, land *store.Media
	for i := range items {
		it := &items[i]
		if it.SharedAt == 0 || !it.Thumb {
			continue
		}
		if it.ID == picked {
			return it
		}
		if first == nil {
			first = it
		}
		if land == nil && it.Kind == "photo" && it.Width > it.Height {
			land = it
		}
	}
	if land != nil {
		return land
	}
	return first
}

// ---------- the night ----------

func nightParam(w http.ResponseWriter, r *http.Request) (store.Night, bool) {
	n, ok := store.ParseNight(r.URL.Query().Get("night"))
	if !ok || !validDay(n.Day) {
		writeErr(w, http.StatusBadRequest, "night must be YYYY-MM-DD[_middag|_avond][_eID]")
		return n, false
	}
	return n, true
}

type quotaView struct {
	Used int64 `json:"used"`
	Max  int64 `json:"max,omitempty"`
	Warn bool  `json:"warn,omitempty"`
}

func (s *server) quota(ctx context.Context, ws int64) quotaView {
	used, _ := s.st.BandMediaBytes(ctx, ws)
	max := s.st.MediaQuota(ctx, ws, s.mediaQuota)
	q := quotaView{Used: used, Max: max}
	q.Warn = max > 0 && float64(used) >= mediaQuotaWarn*float64(max)
	return q
}

func (s *server) listMedia(w http.ResponseWriter, r *http.Request) {
	n, ok := nightParam(w, r)
	if !ok {
		return
	}
	ctx, v := r.Context(), s.viewerOf(r)
	all, err := s.st.NightMedia(ctx, v.ws, n)
	if err != nil {
		serverErr(w, err)
		return
	}
	ni, err := s.st.NightSettings(ctx, v.ws, n)
	if err != nil {
		serverErr(w, err)
		return
	}
	items, tray := []mediaView{}, []mediaView{}
	var seen []store.Media
	for _, it := range all {
		if !mayViewMedia(v.id, v.tier, it, ni.Aanhang) {
			continue
		}
		if it.SharedAt == 0 {
			tray = append(tray, s.mview(v, it))
			continue
		}
		seen = append(seen, it)
		items = append(items, s.mview(v, it))
	}
	s.mediaWork(ctx, v, tray)
	s.mediaWork(ctx, v, items)
	night := map[string]any{"key": n.Key(), "day": n.Day, "part": n.Part, "event": n.Event, "aanhang": ni.Aanhang}
	if c := coverOf(seen, ni.Cover); c != nil {
		night["cover"] = c.ID
		if c.ID == ni.Cover {
			night["cover_by"] = ni.CoverBy
		}
	}
	if ni.Aanhang && v.tier == tierLid {
		night["aanhang_by"] = ni.AanhangBy
	}
	caps, err := s.st.Features(ctx, v.ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	limit, err := s.st.MaxFile(ctx, v.ws, s.mediaMax)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := map[string]any{"night": night, "items": items, "tray": tray, "can_manage": v.tier == tierLid,
		"caps": map[string]any{"ffmpeg": s.mediaFF(), "max_file": limit, "video": caps.Video}}
	if v.tier == tierLid {
		out["quota"] = s.quota(ctx, v.ws)
	}
	writeJSON(w, http.StatusOK, out)
}

type nightView struct {
	Key    string   `json:"key"`
	Day    string   `json:"day"`
	Part   string   `json:"part,omitempty"`
	Event  int64    `json:"event,omitempty"`
	Count  int      `json:"count"`
	Videos int      `json:"videos,omitempty"`
	Tray   int      `json:"tray,omitempty"` // my items not shared yet
	Cover  string   `json:"cover,omitempty"`
	Thumbs []string `json:"thumbs,omitempty"`
}

// nightsOf groups the visible items into nights, newest first.
func (s *server) nightsOf(ctx context.Context, v *viewer, all []store.Media) []nightView {
	byKey := map[string][]store.Media{}
	var order []string
	tray := map[string]int{}
	for _, it := range all {
		if !s.sees(ctx, v, it) {
			continue
		}
		k := it.Night.Key()
		if _, ok := byKey[k]; !ok {
			order = append(order, k)
			byKey[k] = nil
		}
		if it.SharedAt == 0 {
			tray[k]++
			continue
		}
		byKey[k] = append(byKey[k], it)
	}
	out := []nightView{}
	for _, k := range order {
		items := byKey[k]
		n, _ := store.ParseNight(k)
		nv := nightView{Key: k, Day: n.Day, Part: n.Part, Event: n.Event, Count: len(items), Tray: tray[k]}
		for _, it := range items {
			if it.Kind == "video" {
				nv.Videos++
			}
			if it.Thumb && len(nv.Thumbs) < 4 {
				nv.Thumbs = append(nv.Thumbs, s.mediaSrc(it.Workspace, it.ID, "t"))
			}
		}
		if c := coverOf(items, v.nights[k].Cover); c != nil {
			nv.Cover = s.mediaSrc(c.Workspace, c.ID, "t")
		}
		out = append(out, nv)
	}
	slices.SortStableFunc(out, func(a, b nightView) int { return strings.Compare(b.Key, a.Key) })
	return out
}

func (s *server) listNights(w http.ResponseWriter, r *http.Request) {
	ctx, v := r.Context(), s.viewerOf(r)
	all, err := s.st.BandMedia(ctx, v.ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.nightsOf(ctx, v, all))
}

// nightThumbs: up to n thumbnails of a night the viewer may see and how many
// items there are (the sessie card in Overleg).
func (s *server) nightThumbs(r *http.Request, n store.Night, max int) ([]string, int) {
	if s.media == nil {
		return nil, 0
	}
	ctx, v := r.Context(), s.viewerOf(r)
	all, err := s.st.NightMedia(ctx, v.ws, n)
	if err != nil {
		return nil, 0
	}
	var out []string
	count := 0
	for _, it := range all {
		if it.SharedAt == 0 || !s.sees(ctx, v, it) {
			continue
		}
		count++
		if it.Thumb && len(out) < max {
			out = append(out, s.mediaSrc(it.Workspace, it.ID, "t"))
		}
	}
	return out, count
}

// ---------- one item ----------

// item loads item {id} of the viewer's band, writing 404 when they may not see it.
func (s *server) item(w http.ResponseWriter, r *http.Request) (store.Media, *viewer, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Media{}, nil, false
	}
	v := s.viewerOf(r)
	var it store.Media
	var err error
	if v.cardOwner != 0 {
		it, err = s.st.OwnMediaOf(r.Context(), v.cardOwner, id)
		if err == nil && !it.CardVideo {
			err = store.ErrNotFound
		}
	} else {
		it, err = s.st.MediaByID(r.Context(), v.ws, id)
		if err == nil && !s.sees(r.Context(), v, it) {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return it, v, false
	}
	if err != nil {
		serverErr(w, err)
		return it, v, false
	}
	return it, v, true
}

func (s *server) getMedia(w http.ResponseWriter, r *http.Request) {
	if it, v, ok := s.item(w, r); ok {
		out := []mediaView{s.mview(v, it)}
		s.mediaWork(r.Context(), v, out)
		writeJSON(w, http.StatusOK, out[0])
	}
}

func (s *server) mediaFile(w http.ResponseWriter, r *http.Request) {
	if it, _, ok := s.item(w, r); ok {
		s.serveMediaFile(w, r, it, r.URL.Query().Get("v"))
	}
}

// serveMediaFile streams one file of a visible item with Range support.
// Private and never stored by a cache (as /api is).
func (s *server) serveMediaFile(w http.ResponseWriter, r *http.Request, it store.Media, v string) {
	if it.State == "uploading" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if it.Kind == "video" && it.State == "ready" && (v == "s" || v == "z" && it.LowCopy) && r.Method == http.MethodGet {
		if fresh, err := s.st.PlayVideo(r.Context(), it.ID); err == nil && fresh && s.jobs != nil {
			if !it.Poster && s.derives("mprep") {
				s.jobs.addMedia(it.Workspace, it.ID, "mprep")
			} else if s.derives("mstream") {
				s.jobs.addMedia(it.Workspace, it.ID, "mstream")
			}
		}
	}
	name, mime := "", ""
	switch v {
	case "t":
		name, mime = mThumb(it.ID), "image/jpeg"
		if !it.Thumb {
			name = ""
		}
	case "d":
		name, mime = mDisplay(it.ID), "image/jpeg"
		if !it.Display {
			name = ""
		}
	case "p":
		name, mime = mPoster(it.ID), "image/jpeg"
		if !it.Poster {
			name = ""
		}
	case "z":
		if it.Kind == "video" && it.State == "ready" && it.LowCopy {
			name, mime = mLow(it.ID), "video/mp4"
		}
	case "s":
		if it.Kind != "video" {
			break
		}
		if it.Stream == "copy" {
			name, mime = mStream(it.ID), "video/mp4"
		} else if it.State == "ready" {
			name, mime = mOrig(it.ID, it.Ext), it.Mime
		}
	case "o":
		if it.State == "ready" {
			name, mime = mOrig(it.ID, it.Ext), it.Mime
		}
	}
	if name == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var f io.ReadSeekCloser
	var err error
	if name == mOrig(it.ID, it.Ext) {
		f, err = s.mediaOriginal(r.Context(), it)
	} else {
		f, err = s.media.Open(name)
	}
	if err != nil {
		if errors.Is(err, recstore.ErrUnavailable) || errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "30")
			writeErr(w, http.StatusServiceUnavailable, "file temporarily unavailable")
			return
		}
		writeErr(w, http.StatusNotFound, "file missing")
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", mime)
	h.Set("Cache-Control", "private, no-store")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if r.URL.Query().Get("dl") == "1" || it.Kind == "file" { // a sent file is always a download
		h.Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(downloadName(it)))
	} else {
		h.Set("Content-Disposition", "inline")
	}
	http.ServeContent(w, r, "", time.UnixMilli(it.CreatedAt), f)
}

// downloadName: the uploaded name with the stored extension.
func downloadName(it store.Media) string {
	base := strings.TrimSuffix(it.Name, pathExt(it.Name))
	base = strings.Map(func(c rune) rune {
		if c < 32 || strings.ContainsRune(`/\:*?"<>|`, c) {
			return '-'
		}
		return c
	}, base)
	if base == "" {
		base = "akkoord-" + strconv.FormatInt(it.ID, 10)
	}
	return base + "." + it.Ext
}

func pathExt(n string) string {
	if i := strings.LastIndexByte(n, '.'); i > 0 && len(n)-i <= 6 {
		return n[i:]
	}
	return ""
}

// ---------- upload ----------

type mediaReq struct {
	Standalone bool   `json:"standalone"`
	Song       int64  `json:"song"`
	Night      string `json:"night"`
	Name       string `json:"name"`
	Size       int64  `json:"size"`
	Type       string `json:"type"`
	TakenAt    int64  `json:"taken_at"`
	TakenSrc   string `json:"taken_src"`
	ClientKey  string `json:"client_key"`
	SHA        string `json:"sha256"`
}

func validKey(k string) bool {
	if len(k) > 80 {
		return false
	}
	for _, c := range k {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.') {
			return false
		}
	}
	return true
}

func plausibleTime(ms int64) bool {
	return ms > time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC).UnixMilli() && ms < time.Now().Add(48*time.Hour).UnixMilli()
}

func (s *server) createMedia(w http.ResponseWriter, r *http.Request) {
	var q mediaReq
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m, v := r.Context(), member(r), s.viewerOf(r)
	n, ok := store.ParseNight(q.Night)
	if v.cardOwner != 0 {
		s.createPersonalVideo(w, r, q, v)
		return
	}
	if q.Standalone && q.Night == "" {
		n = store.Night{}
		if !s.videoAllowed(w, r) {
			return
		}
		if q.Song != 0 && !s.st.VideoSong(ctx, v.ws, q.Song) {
			writeErr(w, 404, "song not found")
			return
		}
	} else if !ok || !validDay(n.Day) || q.Song != 0 || q.Standalone {
		writeErr(w, http.StatusBadRequest, "night must be YYYY-MM-DD[_middag|_avond][_eID]")
		return
	}
	if !s.st.ValidEvent(ctx, v.ws, n.Event) {
		writeErr(w, http.StatusBadRequest, "unknown event")
		return
	}
	if !validKey(q.ClientKey) {
		writeErr(w, http.StatusBadRequest, "bad client_key")
		return
	}
	// The same file again from this device: the row it already has (resume, retry).
	if q.ClientKey != "" {
		if it, err := s.st.MediaByClientKey(ctx, v.ws, v.id, q.ClientKey); err == nil {
			writeJSON(w, http.StatusOK, s.mview(v, it))
			return
		}
	}
	if !s.fileAllowed(w, r, q.Size, s.mediaMax) || strings.HasPrefix(strings.ToLower(q.Type), "video/") && !s.videoAllowed(w, r) {
		return
	}
	// The same bytes are already in the band where the uploader sees them: stored once.
	if len(q.SHA) == 64 {
		if _, err := hex.DecodeString(q.SHA); err == nil {
			if it, ok := s.duplicate(ctx, v, strings.ToLower(q.SHA), 0); ok {
				writeJSON(w, http.StatusOK, map[string]any{"dup": true, "item": s.mview(v, it)})
				return
			}
		}
	}
	s.purgeAbandonedMedia(ctx)
	if err := s.media.Ensure(); err != nil {
		serverErr(w, err)
		return
	}
	// The original, a playback copy of about its size and the stills.
	if free, ok := s.media.Free(); ok && free < uint64(q.Size)*2+diskReserve {
		writeJSON(w, http.StatusInsufficientStorage, map[string]any{"error": "disk"})
		return
	}
	src := q.TakenSrc
	if !plausibleTime(q.TakenAt) || (src != "exif" && src != "meta" && src != "file") {
		q.TakenAt, src = time.Now().UnixMilli(), "upload"
	}
	kind := ""
	if q.Standalone {
		kind = "video"
	}
	var it store.Media
	if !s.admitActivity(w, r, "upload") {
		return
	}
	defer s.admissions.Add(-1)
	err := s.reserveUpload(w, r, q.Size, true, func() error {
		var err error
		it, err = s.st.CreateMedia(ctx, store.Media{Workspace: v.ws, Night: n, Uploader: m.ID, Song: q.Song, Kind: kind, Name: cleanName(q.Name, 200), Size: q.Size,
			ClientKey: q.ClientKey, TakenAt: q.TakenAt, TakenSrc: src})
		return err
	})
	if errors.Is(err, errPlanLimit) {
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.mview(v, it))
}

// duplicate finds an item with these bytes the viewer may see (not except).
func (s *server) duplicate(ctx context.Context, v *viewer, sha string, except int64) (store.Media, bool) {
	if v.cardOwner != 0 {
		return s.st.CardVideoDuplicate(ctx, v.cardOwner, "", sha, except)
	}
	same, err := s.st.MediaBySHA(ctx, v.ws, sha)
	if err != nil {
		return store.Media{}, false
	}
	for _, it := range same {
		if it.ID != except && it.State != "failed" && s.sees(ctx, v, it) {
			return it, true
		}
	}
	return store.Media{}, false
}

// purgeAbandonedMedia drops uploads nobody continued for a week.
func (s *server) purgeAbandonedMedia(ctx context.Context) {
	s.sweepAttachments(ctx)
	old, err := s.st.AbandonedMedia(ctx, time.Now().Add(-mediaAbandonedAfter).UnixMilli())
	if err != nil {
		return
	}
	for _, it := range old {
		s.dropMedia(ctx, it)
	}
}

// dropMedia removes an item's row, files and jobs.
func (s *server) dropMedia(ctx context.Context, it store.Media) {
	unlock := s.mediaLocks.lock(it.ID)
	defer unlock()
	s.dropLocked(ctx, it)
}

// dropLocked is dropMedia for a caller that holds the item's lock.
func (s *server) dropLocked(ctx context.Context, it store.Media) {
	var err error
	if it.CardVideo {
		err = s.st.DropPersonalUpload(ctx, it.ID)
	} else {
		err = s.st.DeleteMedia(ctx, it.Workspace, it.ID)
	}
	if err != nil {
		return // It may already have moved to the owner's personal library.
	}
	s.jobs.forgetMedia(it.ID)
	s.media.RemoveItem(it.ID)
}

func (s *server) mediaChunk(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	off, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || off < 0 {
		writeErr(w, http.StatusBadRequest, "offset required")
		return
	}
	if r.ContentLength > maxChunk {
		writeErr(w, http.StatusRequestEntityTooLarge, "chunk too large")
		return
	}
	unlock := s.mediaLocks.lock(id)
	defer unlock()
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	switch {
	case it.Uploader != v.id:
		writeErr(w, http.StatusForbidden, "only the uploader can upload")
		return
	case it.State != "uploading":
		writeJSON(w, http.StatusConflict, map[string]any{"error": "complete", "received": it.Received})
		return
	case off > it.Received:
		writeJSON(w, http.StatusConflict, map[string]any{"error": "gap", "received": it.Received})
		return
	}
	if !it.CardVideo && (!s.fileAllowed(w, r, it.Size, s.mediaMax) || it.Kind == "video" && !s.videoAllowed(w, r)) {
		return
	}
	limit := min(int64(maxChunk), it.Size-off)
	body := io.Reader(http.MaxBytesReader(w, r.Body, maxChunk))
	part := s.media.Path(mPart(it.ID))
	if off < it.Received { // a retry: it must match what is there, only the rest is appended
		f, err := os.Open(part)
		if err != nil {
			serverErr(w, err)
			return
		}
		defer f.Close()
		buf, prev := make([]byte, 64<<10), make([]byte, 64<<10)
		for off < it.Received {
			n, err := io.ReadFull(body, buf[:min(int64(len(buf)), it.Received-off)])
			if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
				writeErr(w, 400, "incomplete retry")
				return
			}
			if n == 0 {
				writeJSON(w, 200, map[string]any{"received": it.Received})
				return
			}
			if _, err = f.ReadAt(prev[:n], off); err != nil {
				serverErr(w, err)
				return
			}
			if !bytes.Equal(prev[:n], buf[:n]) {
				writeErr(w, 422, "different file")
				return
			}
			off += int64(n)
			limit -= int64(n)
		}
	}
	if off == 0 {
		head := make([]byte, min(32, it.Size))
		n, _ := io.ReadFull(body, head)
		head = head[:n]
		kind, ext, mime := sniffMedia(head)
		code := ""
		if it.Conv != 0 {
			kind, ext, mime, code = s.sniffAttachment(r.Context(), it, head)
		} else if !it.CardVideo && kind == "video" && !s.videoAllowed(w, r) {
			s.dropLocked(r.Context(), it)
			return
		}
		switch {
		case code != "" || it.Conv != 0: // an attachment: sniffAttachment decided
		case kind == "" || it.Night.Day == "" && kind != "video":
			code = "type"
		case ext == "heic" && !s.derives("mprep"):
			code = "heic"
		case ext == "webm" && !s.mediaFF():
			code = "webm"
		case kind == "photo" && it.Size > maxImgSize:
			code = "photo_size"
		}
		if code != "" {
			s.dropLocked(r.Context(), it)
			writeJSON(w, http.StatusUnsupportedMediaType, map[string]any{"error": "unsupported", "code": code})
			return
		}
		if err := s.st.SetMediaType(r.Context(), it.ID, kind, ext, mime); err != nil {
			serverErr(w, err)
			return
		}
		body = io.MultiReader(bytes.NewReader(head), body)
	}
	f, err := os.OpenFile(part, os.O_WRONLY|os.O_CREATE, 0o600)
	if err != nil {
		serverErr(w, err)
		return
	}
	n, err := io.Copy(io.NewOffsetWriter(f, off), io.LimitReader(body, limit+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	over := n > limit
	n = min(n, limit)
	if got := off + n; got > it.Received {
		if serr := s.st.SetMediaReceived(r.Context(), it.ID, got); serr != nil {
			serverErr(w, serr)
			return
		}
		it.Received = got
	}
	switch {
	case over:
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "chunk too large or past the declared size", "received": it.Received})
	case errors.Is(err, syscall.ENOSPC):
		writeJSON(w, http.StatusInsufficientStorage, map[string]any{"error": "disk", "received": it.Received})
	case err != nil:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "upload interrupted", "received": it.Received})
	default:
		writeJSON(w, http.StatusOK, map[string]any{"received": it.Received})
	}
}

// fileSHA is the SHA-256 of a file, hex.
func fileSHA(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (s *server) completeMedia(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.mediaLocks.lock(id)
	it, v, ok := s.item(w, r)
	if !ok {
		unlock()
		return
	}
	if it.State != "uploading" { // done already: idempotent
		unlock()
		writeJSON(w, http.StatusOK, s.mview(v, it))
		return
	}
	if it.Uploader != v.id {
		unlock()
		writeErr(w, http.StatusForbidden, "only the uploader can upload")
		return
	}
	if !it.CardVideo && (!s.fileAllowed(w, r, it.Size, s.mediaMax) || it.Kind == "video" && !s.videoAllowed(w, r)) {
		unlock()
		return
	}
	if it.Received != it.Size || it.Ext == "" {
		unlock()
		writeJSON(w, http.StatusConflict, map[string]any{"error": "incomplete", "received": it.Received})
		return
	}
	part := s.media.Path(mPart(it.ID))
	if f, err := os.OpenFile(part, os.O_WRONLY, 0); err == nil {
		f.Truncate(it.Size)
		f.Close()
	}
	sha, err := fileSHA(part)
	if err != nil {
		unlock()
		serverErr(w, err)
		return
	}
	it.SHA = sha
	if dup, ok := s.duplicate(r.Context(), v, sha, it.ID); ok && it.Conv == 0 { // an attachment is its own copy
		unlock()
		s.dropMedia(r.Context(), it)
		writeJSON(w, http.StatusOK, map[string]any{"dup": true, "item": s.mview(v, dup)})
		return
	}
	it, code, err := s.ingest(r.Context(), it)
	unlock()
	if err != nil {
		s.dropMedia(r.Context(), it)
		if code != 0 {
			writeJSON(w, code, map[string]any{"error": err.Error(), "code": "unreadable"})
			return
		}
		serverErr(w, err)
		return
	}
	s.announce(r, it)
	writeJSON(w, http.StatusOK, s.mview(v, it))
}

// ingest turns a complete upload into a stored item (see mediaimg.go,
// mediavideo.go). An error with a code is the file's fault (the caller
// drops the item and answers with code).
func (s *server) ingest(ctx context.Context, it store.Media) (store.Media, int, error) {
	part := s.media.Path(mPart(it.ID))
	orig := s.media.Path(mOrig(it.ID, it.Ext))
	it.State = "ready"
	next := ""
	switch {
	case it.Kind == "photo" && it.Ext == "heic":
		if err := os.Rename(part, orig); err != nil {
			return it, 0, err
		}
		it.State = "processing"
		next = "mclean" // its location goes first, here
	case it.Kind == "photo":
		if err := s.stripPhoto(part, orig, &it); err != nil {
			return it, http.StatusUnsupportedMediaType, err
		}
		os.Remove(part)
		if err := s.photoDerive(&it, 0); err != nil {
			return it, http.StatusUnsupportedMediaType, err
		}
	case it.Kind == "video":
		if it.Ext != "webm" {
			mi, err := blankMovMeta(part)
			if err != nil {
				it.Warn = "meta" // the location may be in there: the tray only, unless ffmpeg cleans it
			}
			it.Duration, it.Width, it.Height = mi.Duration, mi.Width, mi.Height
			if mi.Created != 0 && (it.TakenSrc == "upload" || it.TakenSrc == "file") {
				it.TakenAt, it.TakenSrc = mi.Created, "meta"
			}
		}
		if err := os.Rename(part, orig); err != nil {
			return it, 0, err
		}
		switch {
		case it.Warn != "" && s.mediaFF():
			it.State, next = "processing", "mclean" // ffmpeg removes what the Go walk could not, here
		case it.Warn == "" && s.derives("mprep"):
			it.State, next = "processing", "mprep"
		}
	case it.Kind == "voice" && it.Conv != 0:
		if it.Ext == "m4a" {
			if _, err := blankMovMeta(part); err != nil {
				it.Warn = "meta" // not sendable: the composer says so
			}
		}
		if err := os.Rename(part, orig); err != nil {
			return it, 0, err
		}
	case it.Kind == "file" && it.Conv != 0:
		if err := os.Rename(part, orig); err != nil {
			return it, 0, err
		}
	default:
		return it, http.StatusUnsupportedMediaType, errNotImage
	}
	s.media.Commit(mOrig(it.ID, it.Ext))
	it.Received = it.Size
	it.Bytes = s.itemBytes(it)
	if err := s.st.SaveMedia(ctx, it); err != nil {
		return it, 0, err
	}
	if next != "" { // after the row says so: the job reads it
		s.jobs.addMedia(it.Workspace, it.ID, next)
	} else if it.Warn == "" && it.Kind != "file" { // a file stays here (store.mediaPlacedSQL)
		s.jobs.placeMedia(it.ID)
	}
	return it, 0, nil
}

// stripPhoto writes the original without metadata and reads its capture time.
func (s *server) stripPhoto(in, out string, it *store.Media) error {
	src, err := os.Open(in)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(out+".tmp", os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	switch it.Ext {
	case "jpg":
		var info exifInfo
		info, err = stripJPEG(src, dst)
		if t := takenFromExif(info); err == nil && t != 0 && plausibleTime(t) && it.TakenSrc != "exif" {
			it.TakenAt, it.TakenSrc = t, "exif"
		}
		it.Width = info.Orientation // carried to photoDerive; replaced by the size there
	case "png":
		err = stripPNG(src, dst)
	case "webp":
		var b, c []byte
		if b, err = io.ReadAll(io.LimitReader(src, maxImgSize)); err == nil {
			if c, err = stripWebP(b); err == nil {
				_, err = dst.Write(c)
			}
		}
	default:
		err = errNotImage
	}
	if cerr := dst.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(out+".tmp", out)
	}
	if err != nil {
		os.Remove(out + ".tmp")
	}
	return err
}

// photoDerive makes the display copy and thumbnail (one photo at a time).
// orientation 0: what stripPhoto left in Width.
func (s *server) photoDerive(it *store.Media, orientation int) error {
	if orientation == 0 {
		orientation = it.Width
	}
	s.imgSem <- struct{}{}
	defer func() { <-s.imgSem }()
	w, h, err := photoCopies(s.media.Path(mOrig(it.ID, it.Ext)), s.media.Path(mDisplay(it.ID)), s.media.Path(mThumb(it.ID)), orientation)
	if err != nil {
		return err
	}
	s.media.Commit(mDisplay(it.ID))
	s.media.Commit(mThumb(it.ID))
	it.Width, it.Height, it.Display, it.Thumb = w, h, true, true
	return nil
}

func (s *server) itemBytes(it store.Media) int64 {
	n := s.media.Size(mOrig(it.ID, it.Ext))
	for _, f := range []string{mDisplay(it.ID), mThumb(it.ID), mPoster(it.ID), mStream(it.ID), mLow(it.ID)} {
		n += s.media.Size(f)
	}
	return n
}

// putPoster takes a poster frame the browser grabbed from the uploader's
// video (servers without ffmpeg; one made by ffmpeg is not replaced).
func (s *server) putPoster(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.mediaLocks.lock(id)
	defer unlock()
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	if it.Uploader != v.id || it.Kind != "video" || it.State == "uploading" {
		writeErr(w, http.StatusForbidden, "the uploader's video only")
		return
	}
	if it.Poster && s.mediaFF() {
		writeJSON(w, http.StatusOK, s.mview(v, it))
		return
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "poster too large")
		return
	}
	if k, ext, _ := sniffMedia(b); k != "photo" || ext != "jpg" {
		writeErr(w, http.StatusUnsupportedMediaType, "a JPEG poster")
		return
	}
	p := s.media.Path(mPoster(it.ID))
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		serverErr(w, err)
		return
	}
	_, err = stripJPEG(bytes.NewReader(b), f)
	f.Close()
	if err != nil {
		os.Remove(p)
		writeErr(w, http.StatusUnsupportedMediaType, "unreadable poster")
		return
	}
	s.imgSem <- struct{}{}
	pw, ph, err := thumbFrom(p, s.media.Path(mThumb(it.ID)))
	<-s.imgSem
	if err != nil {
		os.Remove(p)
		writeErr(w, http.StatusUnsupportedMediaType, "unreadable poster")
		return
	}
	it.Poster, it.Thumb = true, true
	if it.Width == 0 {
		it.Width, it.Height = pw, ph
	}
	it.Bytes = s.itemBytes(it)
	if err := s.st.SaveMedia(r.Context(), it); err != nil {
		serverErr(w, err)
		return
	}
	s.announce(r, it)
	writeJSON(w, http.StatusOK, s.mview(v, it))
}

// ---------- sharing, deleting, the night ----------

func (s *server) shareMedia(w http.ResponseWriter, r *http.Request) {
	var q struct {
		IDs []int64 `json:"ids"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if len(q.IDs) == 0 || len(q.IDs) > maxMediaPerShareCall {
		writeErr(w, http.StatusBadRequest, "ids required")
		return
	}
	ctx, v := r.Context(), s.viewerOf(r)
	done, err := s.st.ShareMedia(ctx, v.ws, v.id, q.IDs)
	if err != nil {
		serverErr(w, err)
		return
	}
	items, _ := s.st.MediaIDs(ctx, v.ws, done)
	s.announce(r, items...)
	refused := []int64{}
	for _, id := range q.IDs {
		if !slices.Contains(done, id) {
			refused = append(refused, id)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"shared": done, "refused": refused})
}

func (s *server) deleteMedia(w http.ResponseWriter, r *http.Request) {
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	if it.Conv != 0 {
		s.removeAttachment(w, r, it, v)
		return
	}
	if !mayDeleteMedia(v.id, v.tier, it) {
		writeErr(w, http.StatusForbidden, "only the uploader or a lid deletes this")
		return
	}
	allow := s.mediaAudience(r.Context(), v.ws, it) // who saw it, before it goes
	s.dropMedia(r.Context(), it)
	m := member(r)
	s.hub.publishTo(v.ws, liveEvent{Type: "changed", Topic: "media", Path: "/api/media?night=" + it.Night.Key(), By: m.DisplayName, Member: m.ID, Client: clientID(r)}, allow)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) putNight(w http.ResponseWriter, r *http.Request) {
	n, ok := nightParam(w, r)
	if !ok {
		return
	}
	var q struct {
		Aanhang *bool  `json:"aanhang"`
		Cover   *int64 `json:"cover"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx, v := r.Context(), s.viewerOf(r)
	if v.tier != tierLid {
		writeErr(w, http.StatusForbidden, "lids only")
		return
	}
	all, err := s.st.NightMedia(ctx, v.ws, n)
	if err != nil {
		serverErr(w, err)
		return
	}
	if q.Cover != nil && *q.Cover != 0 {
		i := slices.IndexFunc(all, func(it store.Media) bool { return it.ID == *q.Cover })
		if i < 0 || all[i].SharedAt == 0 || !s.sees(ctx, v, all[i]) {
			writeErr(w, http.StatusBadRequest, "not an item of this night")
			return
		}
	}
	// Those who see something of the night, with the switch either way.
	before := s.mediaAudience(ctx, v.ws, all...)
	if q.Aanhang != nil {
		if err := s.st.SetNightAanhang(ctx, v.ws, n, *q.Aanhang, v.id); err != nil {
			serverErr(w, err)
			return
		}
	}
	if q.Cover != nil {
		if err := s.st.SetNightCover(ctx, v.ws, n, *q.Cover, v.id); err != nil {
			serverErr(w, err)
			return
		}
	}
	after := s.mediaAudience(ctx, v.ws, all...)
	m := member(r)
	s.hub.publishTo(v.ws, liveEvent{Type: "changed", Topic: "media", Path: "/api/media?night=" + n.Key(), By: m.DisplayName, Member: m.ID, Client: clientID(r)},
		func(id int64) bool { return before(id) || after(id) || id == m.ID })
	r.URL.RawQuery = "night=" + url.QueryEscape(n.Key())
	s.listMedia(w, r)
}

// ---------- on the timeline ----------

// clockOf is a recording's wall-clock start in unix ms, where it came from,
// the stored nudge, and whether it was stored at all.
func (s *server) clockOf(ctx context.Context, rec store.Recording) (int64, string, int64) {
	if c, ok := s.st.RecClock(ctx, rec.ID); ok {
		start := c.Start
		if c.Src == "file_end" {
			start -= int64(math.Round(rec.Duration * 1000))
		}
		return start + c.Offset, c.Src, c.Offset
	}
	// No clock from the device: the recording's creation time (for a
	// browser recording its start; for an upload, when it was uploaded,
	// which the uploader nudges in the editor).
	return rec.CreatedAt * 1000, "created", 0
}

type mediaMark struct {
	ID    int64   `json:"id"`
	T     float64 `json:"t"` // seconds on the recording's own clock
	Kind  string  `json:"kind"`
	Thumb string  `json:"thumb,omitempty"`
	Night string  `json:"night"`
}

// markSource: the recording whose clock rec runs on (a take: its source)
// and rec's spans on that clock, in order.
func (s *server) markSource(ctx context.Context, ws int64, rec store.Recording) (store.Recording, []recSpan, bool) {
	if rec.Take {
		if rec.Source == 0 {
			return rec, nil, false
		}
		src, err := s.st.Recording(ctx, ws, rec.Source)
		if err != nil {
			return rec, nil, false
		}
		return src, parseSpec(rec.SourceSpec).Keeps, true
	}
	return rec, []recSpan{{0, rec.Duration}}, true
}

// onClock maps a time on the source's clock onto rec's (false: cut out).
func onClock(keeps []recSpan, t float64) (float64, bool) {
	at := 0.0
	for _, k := range keeps {
		if t >= k.Start && t <= k.End {
			return roundMS(at + t - k.Start), true
		}
		at += k.End - k.Start
	}
	return 0, false
}

func (s *server) mediaMarks(w http.ResponseWriter, r *http.Request) {
	r.SetPathValue("id", r.URL.Query().Get("recording"))
	rec, ok := s.recording(w, r) // the recording's own rule: 404 when not visible
	if !ok {
		return
	}
	ctx, v := r.Context(), s.viewerOf(r)
	out := map[string]any{"marks": []mediaMark{}}
	src, keeps, ok := s.markSource(ctx, v.ws, rec)
	if !ok || rec.State == "uploading" {
		writeJSON(w, http.StatusOK, out)
		return
	}
	start, how, offset := s.clockOf(ctx, src)
	if src.Uploader == v.id { // only the one who may nudge it learns the clock
		out["clock"] = map[string]any{"start": start, "src": how, "offset": offset, "editable": true}
	}
	items, err := s.st.MediaTakenBetween(ctx, v.ws, start, start+int64(src.Duration*1000))
	if err != nil {
		serverErr(w, err)
		return
	}
	marks := []mediaMark{}
	for _, it := range items {
		if it.SharedAt == 0 && it.Uploader != v.id || !s.sees(ctx, v, it) || it.State != "ready" {
			continue
		}
		t, ok := onClock(keeps, float64(it.TakenAt-start)/1000)
		if !ok {
			continue
		}
		mk := mediaMark{ID: it.ID, T: t, Kind: it.Kind, Night: it.Night.Key()}
		if it.Thumb {
			mk.Thumb = s.mediaSrc(it.Workspace, it.ID, "t")
		}
		marks = append(marks, mk)
	}
	out["marks"] = marks
	writeJSON(w, http.StatusOK, out)
}

// putClock: the recording's device clock ({start, src}, right after the
// upload or recording starts) or the uploader's nudge ({offset}, ms).
func (s *server) putClock(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Start  *int64 `json:"start"`
		Src    string `json:"src"`
		Offset *int64 `json:"offset"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	r.SetPathValue("id", r.URL.Query().Get("recording"))
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	src, _, ok := s.markSource(ctx, m.Workspace.ID, rec)
	if !ok {
		writeErr(w, http.StatusConflict, "this take has no source recording any more")
		return
	}
	if src.Uploader != m.ID {
		writeErr(w, http.StatusForbidden, "the recording's uploader sets its clock")
		return
	}
	switch {
	case q.Start != nil:
		if (q.Src != "start" && q.Src != "file_end") || !plausibleTime(*q.Start) {
			writeErr(w, http.StatusBadRequest, "start (unix ms) and src start|file_end")
			return
		}
		if err := s.st.SetRecClock(ctx, src.ID, *q.Start, q.Src, m.ID); err != nil {
			serverErr(w, err)
			return
		}
	case q.Offset != nil:
		if absMS(*q.Offset) > 24*3600*1000 {
			writeErr(w, http.StatusBadRequest, "offset at most a day")
			return
		}
		c, has := s.st.RecClock(ctx, src.ID)
		if !has {
			c = store.Clock{Start: src.CreatedAt * 1000, Src: "created"}
		}
		if err := s.st.SetRecClockOffset(ctx, src.ID, c.Start, c.Src, *q.Offset, m.ID); err != nil {
			serverErr(w, err)
			return
		}
	default:
		writeErr(w, http.StatusBadRequest, "start or offset required")
		return
	}
	// Marks moved on this recording and its takes; the path names nothing.
	s.hub.publishTo(m.Workspace.ID, liveEvent{Type: "changed", Topic: "media", Path: "/api/media/marks", Member: m.ID, Client: clientID(r)}, nil)
	s.mediaMarks(w, r)
}

func absMS(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}

// ---------- server work (ffmpeg, the job queue) ----------

// deriveMedia queues what stored items still miss (at startup).
func (s *server) deriveMedia() {
	if !s.derives("mprep") {
		return
	}
	us, err := s.st.MediaToDerive(s.jobs.ctx)
	if err != nil {
		slog.Error("media to derive", "err", err)
		return
	}
	for _, it := range us {
		if it.State == "ready" && it.Kind == "video" && it.Stream != "" && it.Poster && !it.LowCopy {
			if s.derives("mstream") {
				s.jobs.addMedia(it.Workspace, it.ID, "mstream")
			}
			continue
		}
		s.jobs.addMedia(it.Workspace, it.ID, firstStep(it))
	}
}

// firstStep: an item that may still hold its location starts with mclean
// on this server; any other starts with mprep, which may run on a machine.
func firstStep(it store.Media) string {
	if it.State == "processing" && (it.Ext == "heic" || it.Warn != "") {
		return "mclean"
	}
	return "mprep"
}

// streamTargets keeps a browser-ready original as the normal stream.
// Only an explicit remake replaces existing copies.
func (s *server) streamTargets(ctx context.Context, it store.Media, by int64) (main, low bool) {
	if it.Kind != "video" {
		return false, false
	}
	keep, small := s.st.VideoCopies(ctx, it.ID)
	if it.Stream != "copy" && s.st.FWNeedsCopy(ctx, it.ID) {
		return true, keep && small && !it.LowCopy
	}
	if !keep && by == 0 {
		return false, false
	}
	return it.Stream == "" || it.Stream == "copy" && by != 0, small && (!it.LowCopy || by != 0)
}

// runMediaJob: "mclean" removes the location (always here) and queues
// "mprep"; "mprep" makes an item ready (HEIC to JPEG; a video's clean
// remux, its size and length, its poster) and queues "mstream", the
// playback copy. mprep and mstream may also run on a machine (workmedia.go)
// once the item is clean.
func (s *server) runMediaJob(ctx context.Context, q *job) error {
	it, err := s.st.MediaForJob(ctx, q.ws, q.media)
	if errors.Is(err, store.ErrNotFound) || err == nil && it.State == "uploading" {
		return errGone
	}
	if err != nil {
		return err
	}
	tctx, cancel := context.WithTimeout(ctx, jobBaseTimeout+4*time.Duration(it.Duration*float64(time.Second)))
	defer cancel()
	ctx = tctx
	// A placed original may live only on the storage target: work on a
	// verified scratch copy then (DESIGN §9b, Storage).
	orig, done, err := s.mediaSource(ctx, it)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return errGone
		}
		return err
	}
	defer done()
	// Render privately into attempt-scoped files. Publish only under the
	// matching lease, even after a worker pause or a concurrent deletion.
	outputs := []string{}
	staged := func(name string) string { return q.temp(s.media.Path(name)) }
	defer func() {
		for _, name := range outputs {
			os.Remove(staged(name))
		}
	}()
	var remove, next string
	stream := false
	it.Error = ""
	fail := func(msg string, err error) error {
		if ctx.Err() != nil || q.failures+1 < store.MaxJobAttempts {
			return err
		}
		it.State, it.Error = "failed", msg
		if it.Kind == "video" && it.Warn == "" {
			it.State = "ready" // the original is clean already; it just has no copies
		}
		it.Bytes = s.itemBytes(it)
		s.st.SaveProcessedMedia(ctx, it, func(*store.Media) error { return nil })
		return err
	}
	switch q.Kind {
	case "mclean":
		if it.State != "processing" {
			return nil
		}
		switch {
		case it.Kind == "photo" && it.Ext == "heic":
			// Blank in place, only the original in the media folder: an
			// unplaced upload is always there.
			it.Warn = ""
			if local := s.media.Path(mOrig(it.ID, it.Ext)); orig != local || blankHEIC(local) != nil {
				it.Warn = "meta" // mprep converts it here, where -map_metadata -1 drops it
				if !s.mediaFF() {
					it.State, it.Error = "failed", "heic" // nobody may convert it
					break
				}
			}
			next = "mprep"
		case it.Kind == "video" && it.Warn != "" && s.mediaFF():
			clean := staged(mOrig(it.ID, it.Ext))
			if err := s.ff.remuxClean(ctx, orig, clean, it.Ext); err == nil {
				outputs = append(outputs, mOrig(it.ID, it.Ext))
				it.Warn = ""
			} else {
				os.Remove(clean)
				if ctx.Err() != nil {
					return ctx.Err()
				}
				slog.Warn("media remux failed", "media", it.ID, "err", err)
			}
			next = "mprep"
		default:
			next = "mprep"
		}
	case "mprep":
		if it.Kind == "photo" && it.Ext == "heic" {
			jpg, display, thumb := mOrig(it.ID, "jpg"), mDisplay(it.ID), mThumb(it.ID)
			outputs = append(outputs, jpg, display, thumb)
			if err := s.ff.heicToJPEG(ctx, orig, staged(jpg)); err != nil {
				return fail("heic", err)
			}
			s.imgSem <- struct{}{}
			w, h, err := photoCopies(staged(jpg), staged(display), staged(thumb), 1)
			<-s.imgSem
			if err != nil {
				return fail("heic", err)
			}
			it.Width, it.Height, it.Display, it.Thumb = w, h, true, true
			it.Ext, it.Mime, it.Warn = "jpg", "image/jpeg", "" // the conversion keeps no metadata
			remove = orig
			it.State = "ready"
			break
		}
		if it.Kind != "video" {
			return nil
		}
		// An archive original was already remuxed, stripped and checked
		// locally. Do not change the bytes behind its verified digest.
		if it.State == "processing" && it.SourceStream == 0 || it.Warn != "" {
			clean := staged(mOrig(it.ID, it.Ext))
			if err := s.ff.remuxClean(ctx, orig, clean, it.Ext); err == nil {
				outputs = append(outputs, mOrig(it.ID, it.Ext))
				orig = clean
			} else {
				os.Remove(clean)
				if ctx.Err() != nil {
					return ctx.Err()
				}
				slog.Warn("media remux failed", "media", it.ID, "err", err)
				if it.Ext == "webm" {
					it.Warn = "meta" // nothing in Go cleaned a WebM: it stays in the tray, and on this server
				}
			}
		}
		vm, err := s.ff.probeVideo(ctx, orig)
		if err != nil {
			return fail("probe", err)
		}
		// Do not clear the original's metadata warning if probing the
		// staged remux failed. It only becomes clean on installation.
		if orig == staged(mOrig(it.ID, it.Ext)) {
			it.Warn = ""
		}
		it.Width, it.Height = vm.Width, vm.Height
		if vm.Duration > 0 {
			it.Duration = vm.Duration
		}
		keep, _ := s.st.VideoCopies(ctx, it.ID)
		if !it.Poster && keep {
			p := staged(mPoster(it.ID))
			defer os.Remove(p)
			defer os.Remove(staged(mThumb(it.ID)))
			if err := s.ff.poster(ctx, orig, p, min(1, it.Duration/3), vm.HDR); err == nil {
				if _, _, err := thumbFrom(p, staged(mThumb(it.ID))); err == nil {
					outputs = append(outputs, mPoster(it.ID), mThumb(it.ID))
					it.Poster, it.Thumb = true, true
				}
			}
		}
		it.State = "ready"
		if it.Stream == "" && playsAsIs(vm, it.Ext) {
			it.Stream = "orig"
		}
		main, low := s.streamTargets(ctx, it, q.by)
		stream = main || low
	case "mstream":
		main, low := s.streamTargets(ctx, it, q.by)
		if !main && !low {
			return nil
		}
		vm, err := s.ff.probeVideo(ctx, orig)
		if err != nil {
			return fail("probe", err)
		}
		if free, ok := s.media.Free(); ok && free < uint64(it.Size)+diskReserve {
			return errDiskFull
		}
		var normal, small string
		if main {
			normal = staged(mStream(it.ID))
			defer os.Remove(normal)
		}
		if low {
			small = staged(mLow(it.ID))
			defer os.Remove(small)
		}
		total := max(it.Duration, vm.Duration, 1)
		made, err := s.ff.mp().PlaybackCopies(ctx, orig, normal, small, vm, func(sec float64) { s.progress(q, sec/total) })
		if err != nil {
			return fail("stream", err)
		}
		if main {
			outputs = append(outputs, mStream(it.ID))
			it.Stream = "copy"
		}
		if made {
			outputs = append(outputs, mLow(it.ID))
			it.LowCopy = true
		}
	default:
		return fmt.Errorf("unknown media job %q", q.Kind)
	}
	err = s.st.SaveProcessedMedia(ctx, it, func(m *store.Media) error {
		for _, name := range outputs {
			if err := os.Rename(staged(name), s.media.Path(name)); err != nil {
				return err
			}
			if err := s.media.Commit(name); err != nil {
				return err
			}
		}
		m.Bytes = s.itemBytes(*m)
		return nil
	})
	if err != nil {
		return err
	}
	if remove != "" {
		os.Remove(remove)
	}
	if stream {
		next = "mstream"
	}
	if next != "" {
		s.jobs.addMedia(it.Workspace, it.ID, next)
	}
	if it.State == "ready" && it.Warn == "" {
		s.jobs.placeMedia(it.ID)
	}
	return nil
}

// mediaJobDone tells those who may see the item that it changed.
func (s *server) mediaJobDone(q *job, err error) {
	it, gerr := s.st.MediaForJob(context.Background(), q.ws, q.media)
	if gerr != nil {
		return
	}
	s.announce(nil, it)
}

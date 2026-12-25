package server

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Camera link (DESIGN §13 Camera link, docs/LIVE.md, AGENTS.md rule 5): a
// lid who may go live at an event, or the organiser of a scene evening,
// hands that one night's camera to a named helper without an account.
//
//	GET    /api/live/events/{id}/cameras              the night's camera lines (lid, organiser)
//	POST   /api/live/events/{id}/cameras              {person, contact, rights, notice} → {id, url}
//	DELETE /api/live/events/{id}/cameras/{cam}        revoke: stop a running stream, the link is dead
//	POST   /api/live/events/{id}/cameras/{cam}/device Andere telefoon toestaan: stop, forget the device
//	POST   /api/live/streams/{id}/hint                {kind}: a fixed hint from a watching lid to the camera
//
// The helper's side needs no account and ignores any session:
//
//	GET  /optreden/{token}                  the page (for a gig the personal brief with the camera in it)
//	POST /optreden/{token}/camera/pair      Camera aan: binds the link to this device (cookie)
//	POST /optreden/{token}/camera/start     {encoder}: the stream, as the maker's; the key once
//	POST /optreden/{token}/camera/ingest    {key, protocol}: a fresh edge for that key
//	POST /optreden/{token}/camera/live      an encoder's prepared stream goes live
//	GET  /optreden/{token}/camera/status    the state, viewer count and the band's hints
//	POST /optreden/{token}/camera/stop      stop (a new start gets a new key)
//
// Every use re-checks cameraHost: the link is not revoked, the maker may
// still go live there (streamHost, frozen, plan, band state), the event is
// confirmed with Live on, and it is inside the event's live window. A GET
// never changes anything, so link previews in chats are harmless.

const cameraCookie = "akkoord_camera"

// cameraHints are the fixed hints a watching lid may send to the camera;
// the page shows them in the helper's language, never chat text or names.
var cameraHints = []string{"geluid", "scheef", "dichterbij", "ver", "goed"}

type cameraHint struct {
	Kind string `json:"kind"`
	At   int64  `json:"at"` // unix ms
}

// cameraHub keeps the last hints per stream in memory: they matter only
// for the minutes the camera runs.
type cameraHub struct {
	mu    sync.Mutex
	hints map[int64][]cameraHint
	last  map[int64]time.Time // per band (or organiser) the last hint
	start map[int64][]time.Time
}

func (h *cameraHub) init() {
	if h.hints == nil {
		h.hints, h.last, h.start = map[int64][]cameraHint{}, map[int64]time.Time{}, map[int64][]time.Time{}
	}
}

// allowStart: at most six starts per link in ten minutes.
func (h *cameraHub) allowStart(id int64, now time.Time) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.init()
	var keep []time.Time
	for _, t := range h.start[id] {
		if now.Sub(t) < 10*time.Minute {
			keep = append(keep, t)
		}
	}
	if len(keep) >= 6 {
		h.start[id] = keep
		return false
	}
	h.start[id] = append(keep, now)
	return true
}

func (h *cameraHub) send(stream, band int64, kind string, now time.Time) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.init()
	if now.Sub(h.last[band]) < 10*time.Second {
		return false
	}
	h.last[band] = now
	list := append(h.hints[stream], cameraHint{kind, now.UnixMilli()})
	if len(list) > 3 {
		list = list[len(list)-3:]
	}
	h.hints[stream] = list
	return true
}

func (h *cameraHub) recent(stream int64, now time.Time) []cameraHint {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.init()
	out := []cameraHint{}
	for _, x := range h.hints[stream] {
		if now.UnixMilli()-x.At < 120_000 {
			out = append(out, x)
		}
	}
	return out
}

func (s *server) cameraRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/live/events/{id}/cameras", s.auth(s.eventCameras))
	mux.Handle("POST /api/live/events/{id}/cameras", s.auth(s.makeCamera))
	mux.Handle("DELETE /api/live/events/{id}/cameras/{cam}", s.auth(s.revokeCamera))
	mux.Handle("POST /api/live/events/{id}/cameras/{cam}/device", s.auth(s.releaseCamera))
	mux.Handle("POST /api/live/streams/{id}/hint", s.auth(s.sendCameraHint))
	mux.HandleFunc("POST /optreden/{token}/camera/pair", limits.limit(s.cameraPair))
	mux.HandleFunc("POST /optreden/{token}/camera/start", limits.limit(s.cameraStart))
	mux.HandleFunc("POST /optreden/{token}/camera/ingest", limits.limit(s.cameraIngest))
	mux.HandleFunc("POST /optreden/{token}/camera/live", limits.limit(s.cameraGoLive))
	mux.HandleFunc("GET /optreden/{token}/camera/status", limits.limit(s.cameraStatus))
	mux.HandleFunc("POST /optreden/{token}/camera/stop", limits.limit(s.cameraStop))
}

// cameraBriefOK: a link riding on a personal brief works only while that
// brief exists (revoking the brief revokes the camera).
func (s *server) cameraBriefOK(ctx context.Context, cam store.Camera) bool {
	if cam.BriefRef == "" {
		return true
	}
	var n int
	err := s.st.DB.QueryRowContext(ctx, `SELECT count(*) FROM event_brief_links WHERE ref = ? AND event_id = ?`, cam.BriefRef, cam.Event).Scan(&n)
	return err == nil && n == 1
}

// cameraHost: what the link may publish now, as its maker. ErrNotFound when
// the link is revoked, its brief gone, the maker may no longer go live
// there, the event is not confirmed or Live is off, or outside the window.
func (s *server) cameraHost(ctx context.Context, c store.FWConfig, cam store.Camera) (broadcastOptions, error) {
	if cam.Revoked != 0 || !s.cameraBriefOK(ctx, cam) {
		return broadcastOptions{}, store.ErrNotFound
	}
	o, err := s.broadcastOptions(ctx, c, cam.Maker, cam.Event)
	if err != nil || !o.Settings.Enabled || !o.Window || !cameraOpen(o.Event, time.Now()) || !o.Budget.Live {
		return o, store.ErrNotFound
	}
	return o, nil
}

// cameraStreamOK: the camera link a running stream was started from still
// lets it run (checked with every recheck, so the poller stops it).
func (s *server) cameraStreamOK(ctx context.Context, b store.LiveStream) bool {
	cam, err := s.st.Camera(ctx, b.Camera)
	return err == nil && cam.Revoked == 0 && cam.Paired && cam.Maker == b.Streamer && cam.Event == b.Event && s.cameraBriefOK(ctx, cam)
}

// stopCameraStream stops the link's running stream at once (revoke, another
// device). The durable stop replaces the key: a new start gets a new one.
func (s *server) stopCameraStream(ctx context.Context, cam int64) {
	b, err := s.st.CameraStream(ctx, cam)
	if err != nil || b.State == "ended" {
		return
	}
	if b.State != "stopping" {
		if s.st.TransitionBroadcast(ctx, b, "stopping") != nil {
			return
		}
		b.State = "stopping"
	}
	if c, err := s.st.Frameworks(ctx); err == nil && c.Ready() {
		s.pollBroadcast(ctx, c, b)
	}
}

// --- The band's side ---

// cameraEvent: the event of the path, if the signed-in person may act on
// its camera links: someone who may go live there (a lid of the band, the
// organiser of a scene evening).
func (s *server) cameraEvent(w http.ResponseWriter, r *http.Request) (store.SceneEvent, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.SceneEvent{}, false
	}
	e, host := s.streamHost(r.Context(), member(r).Account, id)
	if !host || id == 0 {
		writeErr(w, 404, "not found")
		return e, false
	}
	return e, true
}

// actorName: how the band reads who revoked or released a link.
func (s *server) actorName(ctx context.Context, acct, band int64) string {
	var name string
	if band != 0 {
		_ = s.st.DB.QueryRowContext(ctx, `SELECT display_name FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL ORDER BY tier = 'lid' DESC LIMIT 1`, acct, band).Scan(&name)
	}
	if name == "" {
		name = s.st.PersonName(ctx, acct)
	}
	return name
}

type cameraLine struct {
	ID          int64  `json:"id"`
	Person      string `json:"person"`
	By          string `json:"by"`
	Mine        bool   `json:"mine"`
	State       string `json:"state"` // shared | paired | live | stopped | ended | revoked
	DeviceLabel string `json:"device,omitempty"`
	Acted       string `json:"acted,omitempty"`
	ActedBy     string `json:"acted_by,omitempty"`
	Stream      int64  `json:"stream,omitempty"`
	Started     int64  `json:"started,omitempty"`
	Record      bool   `json:"record,omitempty"`
	Viewers     *int   `json:"viewers,omitempty"` // the maker only, never who
	Brief       bool   `json:"brief"`
}

func (s *server) eventCameras(w http.ResponseWriter, r *http.Request) {
	e, ok := s.cameraEvent(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	list, err := s.st.EventCameras(ctx, e.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	c, _ := s.st.Frameworks(ctx)
	out := []cameraLine{}
	for _, cam := range list {
		l := cameraLine{ID: cam.ID, Person: cam.Person, By: s.actorName(ctx, cam.Maker, e.Band), Mine: cam.Maker == acct, State: "shared",
			DeviceLabel: cam.DeviceLabel, Acted: cam.Acted, ActedBy: cam.ActedBy, Brief: cam.BriefRef != ""}
		if cam.Paired {
			l.State = "paired"
		}
		if b, err := s.st.CameraStream(ctx, cam.ID); err == nil {
			l.Stream, l.Record = b.ID, b.Record
			switch b.State {
			case "live", "interrupted", "starting", "preview":
				l.State, l.Started = "live", b.Started
				if b.State == "preview" {
					l.State = "paired"
				}
				if l.Mine && b.State == "live" && c.Ready() {
					if api, _, err := s.broadcastClient(ctx, c); err == nil {
						if n, err := api.Viewers(ctx, b.Object.Remote); err == nil {
							l.Viewers = &n
						}
					}
				}
			case "stopping", "ended":
				if b.Started > 0 {
					l.State = "stopped"
				}
			}
		}
		if cam.Revoked != 0 {
			l.State = "revoked"
		}
		out = append(out, l)
	}
	// What a new link would carry: the night's Live block, as the asker.
	resp := map[string]any{"cameras": out}
	if c.Ready() {
		if o, err := s.broadcastOptions(ctx, c, acct, e.ID); err == nil {
			resp["settings"], resp["notice_required"], resp["window"] = o.Settings, o.Notice, o.Window
			resp["public_reason"] = o.Choices["public"]
			if o.Probation != 0 {
				resp["probation_until"] = o.Probation
			}
			resp["can"] = o.Settings.Enabled && o.Budget.Live
		}
	}
	resp["brief"] = e.Band != 0 && e.PlanKind == "optreden"
	resp["until"] = cameraUntil(e.Day)
	writeJSON(w, 200, resp)
}

// cameraWindow: a helper's camera link works from two hours before the
// start until the end of the evening, 06:00 the next morning when the
// night's live window closes (band leader's decision, 25 Dec 2026; DESIGN
// §13). Without a start time the day part's usual start counts (middag
// 12:00, avond 18:00); with neither, 12:00. Never before the day's 00:00,
// when the night's live window opens. Local time, as JamWindow.
func cameraWindow(e store.SceneEvent) (open, end time.Time, ok bool) {
	d, err := time.ParseInLocation(time.DateOnly, e.Day, time.Local)
	if err != nil {
		return open, end, false
	}
	start := e.Start
	if !startRe.MatchString(start) {
		start = "12:00"
		if e.Part == "avond" {
			start = "18:00"
		}
	}
	at, err := time.ParseInLocation("2006-01-02 15:04", e.Day+" "+start, time.Local)
	if err != nil {
		return open, end, false
	}
	// Never before the night's own live window opens (its day, 00:00).
	open = at.Add(-2 * time.Hour)
	if open.Before(d) {
		open = d
	}
	return open, d.Add(30 * time.Hour), true
}

// cameraOpen: is now inside the camera link's window?
func cameraOpen(e store.SceneEvent, now time.Time) bool {
	open, end, ok := cameraWindow(e)
	return ok && !now.Before(open) && now.Before(end)
}

// cameraUntil: the morning the live window of a night on day closes.
func cameraUntil(day string) string {
	d, err := time.Parse(time.DateOnly, day)
	if err != nil {
		return ""
	}
	return d.AddDate(0, 0, 1).Format(time.DateOnly)
}

func (s *server) makeCamera(w http.ResponseWriter, r *http.Request) {
	e, ok := s.cameraEvent(w, r)
	if !ok {
		return
	}
	var in struct {
		Person  string `json:"person"`
		Contact bool   `json:"contact"`
		Rights  bool   `json:"rights"`
		Notice  bool   `json:"notice"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	person := cleanName(in.Person, 60)
	if person == "" {
		writeErr(w, 400, "a camera link needs a name")
		return
	}
	ctx, acct := r.Context(), member(r).Account
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	o, err := s.broadcastOptions(ctx, c, acct, e.ID)
	if err != nil || !o.Settings.Enabled || !o.Budget.Live {
		writeErr(w, 409, "live is off for this event")
		return
	}
	// Public needs the maker's own rights tick, never in their probation.
	if o.Settings.Audience == "public" && (o.Choices["public"] != "" || !in.Rights) {
		writeErr(w, 403, "rights")
		return
	}
	if o.Notice && !in.Notice {
		writeErr(w, 403, "notice")
		return
	}
	// One link per person and night: a new one for the same name replaces it.
	old, err := s.st.CamerasFor(ctx, e.ID, person)
	if err != nil {
		serverErr(w, err)
		return
	}
	by := s.actorName(ctx, acct, e.Band)
	for _, id := range old {
		s.fw.broadcast.Lock()
		s.stopCameraStream(ctx, id)
		s.fw.broadcast.Unlock()
		_ = s.st.RevokeCamera(ctx, id, by)
	}
	var tok, ref string
	if e.Band != 0 && e.PlanKind == "optreden" {
		// For a gig the camera rides on the helper's personal brief (E14).
		var m store.Member
		err := s.st.DB.QueryRowContext(ctx, `SELECT id, display_name FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL AND tier = 'lid' LIMIT 1`, acct, e.Band).Scan(&m.ID, &m.DisplayName)
		if err != nil {
			writeErr(w, 404, "not found")
			return
		}
		m.Workspace.ID, m.Account = e.Band, acct
		tok, ref, err = s.st.NewBriefLink(ctx, m, e.ID, store.BriefShow{}, store.BriefPerson{Name: person, Role: ""})
		if err != nil {
			eventErr(w, err)
			return
		}
		s.hub.publish(e.Band, liveEvent{Type: "changed", Topic: "planner"})
	} else {
		tok, _ = store.NewToken()
	}
	cam, err := s.st.NewCamera(ctx, e.ID, acct, tok, ref, person, in.Rights && o.Settings.Audience == "public", in.Notice, in.Contact)
	if err != nil {
		serverErr(w, err)
		return
	}
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	path := "/optreden/" + tok
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 201, map[string]any{"id": cam.ID, "path": path, "url": scheme + "://" + r.Host + path, "until": cameraUntil(e.Day)})
}

func (s *server) cameraOf(w http.ResponseWriter, r *http.Request, e store.SceneEvent) (store.Camera, bool) {
	id, err := strconv.ParseInt(r.PathValue("cam"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 404, "not found")
		return store.Camera{}, false
	}
	cam, err := s.st.Camera(r.Context(), id)
	if err != nil || cam.Event != e.ID {
		writeErr(w, 404, "not found")
		return cam, false
	}
	return cam, true
}

// revokeCamera: any lid (or the organiser) withdraws a link. A running
// stream stops (its key dies with it); for a gig the brief goes too.
func (s *server) revokeCamera(w http.ResponseWriter, r *http.Request) {
	e, ok := s.cameraEvent(w, r)
	if !ok {
		return
	}
	cam, ok := s.cameraOf(w, r, e)
	if !ok {
		return
	}
	ctx := r.Context()
	if err := s.st.RevokeCamera(ctx, cam.ID, s.actorName(ctx, member(r).Account, e.Band)); err != nil {
		storeErr(w, err)
		return
	}
	s.fw.broadcast.Lock()
	s.stopCameraStream(ctx, cam.ID)
	s.fw.broadcast.Unlock()
	if cam.BriefRef != "" && e.Band != 0 {
		if err := s.st.RevokeBriefLink(ctx, e.Band, e.ID, cam.BriefRef); err == nil {
			s.hub.publish(e.Band, liveEvent{Type: "changed", Topic: "planner"})
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// releaseCamera: Andere telefoon toestaan. The running stream stops, the
// device is forgotten; the next device that taps Camera aan has it.
func (s *server) releaseCamera(w http.ResponseWriter, r *http.Request) {
	e, ok := s.cameraEvent(w, r)
	if !ok {
		return
	}
	cam, ok := s.cameraOf(w, r, e)
	if !ok {
		return
	}
	ctx := r.Context()
	if err := s.st.ReleaseCamera(ctx, cam.ID, s.actorName(ctx, member(r).Account, e.Band)); err != nil {
		storeErr(w, err)
		return
	}
	s.fw.broadcast.Lock()
	s.stopCameraStream(ctx, cam.ID)
	s.fw.broadcast.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// sendCameraHint: a lid watching a camera link's stream sends one of the
// fixed hints. At most one per ten seconds per band.
func (s *server) sendCameraHint(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct{ Kind string }
	if !readJSON(w, r, &in) {
		return
	}
	known := false
	for _, k := range cameraHints {
		known = known || k == in.Kind
	}
	if !known {
		writeErr(w, 400, "kind")
		return
	}
	ctx, acct := r.Context(), member(r).Account
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.Camera == 0 || !s.cameraHinter(ctx, c, b, acct) {
		writeErr(w, 404, "not found")
		return
	}
	key := b.Workspace
	if key == 0 {
		key = -b.Streamer
	}
	if !s.cam.send(b.ID, key, in.Kind, time.Now()) {
		writeErr(w, 429, "wait")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// cameraHinter: a viewer who may send hints to the camera and read its
// name: a lid of the band (the organiser at a scene evening) who may watch.
func (s *server) cameraHinter(ctx context.Context, c store.FWConfig, b store.LiveStream, acct int64) bool {
	if b.Camera == 0 || acct == 0 || !s.mayWatch(ctx, c, b, acct) {
		return false
	}
	_, host := s.streamHost(ctx, acct, b.Event)
	return host
}

// cameraPerson: the helper's name for the band's player, never outside it.
func (s *server) cameraPerson(ctx context.Context, b store.LiveStream) string {
	cam, err := s.st.Camera(ctx, b.Camera)
	if err != nil {
		return ""
	}
	return cam.Person
}

// --- The helper's side (no session) ---

// cameraState is what the helper's page reads.
type cameraState struct {
	Phase    string       `json:"phase"`  // before | window | after | ingetrokken | verlopen
	Device   string       `json:"device"` // mine | other | none
	State    string       `json:"state,omitempty"`
	Stream   int64        `json:"stream,omitempty"`
	Started  int64        `json:"started,omitempty"`
	Now      int64        `json:"now"`
	Viewers  *int         `json:"viewers,omitempty"`
	Signal   bool         `json:"signal,omitempty"`
	Encoder  bool         `json:"encoder,omitempty"`
	Hints    []cameraHint `json:"hints"`
	Record   bool         `json:"record"`
	Chat     bool         `json:"chat"`
	Audience string       `json:"audience,omitempty"`
}

// cameraLink resolves the path's token for the helper's routes. It answers
// itself when the link does not exist (404) and sets no headers beyond
// no-store and noindex.
func (s *server) cameraLink(w http.ResponseWriter, r *http.Request) (store.Camera, store.SceneEvent, bool) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer")
	tok := r.PathValue("token")
	if tok == "" || len(tok) > 64 {
		writeErr(w, 404, "not found")
		return store.Camera{}, store.SceneEvent{}, false
	}
	cam, err := s.st.CameraByToken(r.Context(), tok)
	if err != nil {
		storeErr(w, err)
		return cam, store.SceneEvent{}, false
	}
	e, err := s.st.SceneEvent(r.Context(), cam.Event)
	if err != nil {
		writeErr(w, 404, "not found")
		return cam, e, false
	}
	return cam, e, true
}

// cameraPhase: where the link stands now. The dead ends say why, so the
// helper knows whom to ask about what: ingetrokken (a lid withdrew the link
// or its brief went), afgezegd (the gig is cancelled), liveuit (Live is off
// for the night, the gig is no longer confirmed, or its maker may no longer
// go live there), verlopen (the night is over).
func (s *server) cameraPhase(ctx context.Context, cam store.Camera, e store.SceneEvent, now time.Time) string {
	open, _, _ := cameraWindow(e)
	switch {
	case cam.Revoked != 0 || !s.cameraBriefOK(ctx, cam):
		return "ingetrokken"
	case e.State == "geschrapt":
		return "afgezegd"
	case now.Format(time.DateOnly) > cameraUntil(e.Day):
		return "verlopen"
	case e.State != "bevestigd" || !s.cameraLiveOn(ctx, cam, e):
		return "liveuit"
	case cameraOpen(e, now):
		return "window"
	case now.Before(open):
		return "before"
	case now.Format(time.DateOnly) <= cameraUntil(e.Day):
		return "after"
	}
	return "verlopen"
}

// cameraLiveOn: Live is on for the night and the link's maker may still go
// live there (the plan's own limits are checked at the start).
func (s *server) cameraLiveOn(ctx context.Context, cam store.Camera, e store.SceneEvent) bool {
	ls, err := s.st.LiveSettings(ctx, e.ID)
	if err != nil || !ls.Enabled {
		return false
	}
	_, ok := s.streamHost(ctx, cam.Maker, cam.Event)
	return ok && s.st.FrozenUntil(ctx, cam.Maker) == 0
}

func cameraDevice(r *http.Request) []byte {
	c, err := r.Cookie(cameraCookie)
	if err != nil || c.Value == "" || len(c.Value) > 64 {
		return nil
	}
	return store.HashToken(c.Value)
}

// cameraPost: the guard of the helper's POSTs (no session to lean on).
func cameraPost(w http.ResponseWriter, r *http.Request) bool {
	if r.Header.Get("X-Akkoord") != "1" || !sameOrigin(r) {
		writeErr(w, 403, "forbidden")
		return false
	}
	return true
}

func (s *server) cameraStatus(w http.ResponseWriter, r *http.Request) {
	cam, e, ok := s.cameraLink(w, r)
	if !ok {
		return
	}
	ctx, now := r.Context(), time.Now()
	v := cameraState{Phase: s.cameraPhase(ctx, cam, e, now), Device: "none", Now: now.UnixMilli(), Hints: []cameraHint{}}
	dev := cameraDevice(r)
	switch {
	case dev != nil && s.st.CameraDevice(ctx, cam.ID, dev):
		v.Device = "mine"
	case cam.Paired:
		v.Device = "other"
	}
	if v.Phase == "window" || v.Phase == "after" {
		if c, err := s.st.Frameworks(ctx); err == nil && c.Ready() {
			if o, err := s.broadcastOptions(ctx, c, cam.Maker, cam.Event); err == nil {
				v.Record, v.Chat, v.Audience = o.Settings.Record, o.Settings.Chat, o.Settings.Audience
			}
			if v.Device == "mine" {
				if b, err := s.st.CameraStream(ctx, cam.ID); err == nil {
					v.State, v.Stream, v.Started, v.Encoder, v.Record = b.State, b.ID, b.Started, b.Encoder, b.Record
					v.Hints = s.cam.recent(b.ID, now)
					if b.State == "live" || b.State == "preview" {
						if api, _, err := s.broadcastClient(ctx, c); err == nil {
							if b.State == "live" {
								if n, err := api.Viewers(ctx, b.Object.Remote); err == nil {
									v.Viewers = &n
								}
							} else if sig, err := api.BroadcastState(ctx, b.Object.Remote); err == nil {
								v.Signal = sig
							}
						}
					}
				}
			}
		}
	}
	writeJSON(w, 200, v)
}

func (s *server) cameraPair(w http.ResponseWriter, r *http.Request) {
	if !cameraPost(w, r) {
		return
	}
	cam, e, ok := s.cameraLink(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	if s.cameraPhase(ctx, cam, e, time.Now()) != "window" {
		writeErr(w, 409, "closed")
		return
	}
	secret := ""
	if c, err := r.Cookie(cameraCookie); err == nil && c.Value != "" && len(c.Value) <= 64 {
		secret = c.Value
	} else {
		b := make([]byte, 24)
		rand.Read(b)
		secret = base64.RawURLEncoding.EncodeToString(b)
	}
	if err := s.st.PairCamera(ctx, cam.ID, store.HashToken(secret), cameraLabel(r.UserAgent())); err != nil {
		if errors.Is(err, store.ErrCameraDevice) {
			writeErr(w, 409, "other device")
			return
		}
		serverErr(w, err)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: cameraCookie, Value: secret, Path: "/optreden/" + r.PathValue("token") + "/camera",
		MaxAge: 2 * 86400, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteStrictMode})
	writeJSON(w, 200, map[string]string{"device": "mine"})
}

// cameraMine: the link on its own paired device, inside its window.
func (s *server) cameraMine(w http.ResponseWriter, r *http.Request) (store.Camera, store.SceneEvent, bool) {
	if !cameraPost(w, r) {
		return store.Camera{}, store.SceneEvent{}, false
	}
	cam, e, ok := s.cameraLink(w, r)
	if !ok {
		return cam, e, false
	}
	dev := cameraDevice(r)
	if dev == nil || !s.st.CameraDevice(r.Context(), cam.ID, dev) {
		writeErr(w, 409, "other device")
		return cam, e, false
	}
	return cam, e, true
}

func (s *server) cameraStart(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Encoder bool `json:"encoder"`
	}
	cam, _, ok := s.cameraMine(w, r)
	if !ok || !readJSON(w, r, &in) {
		return
	}
	if !s.cam.allowStart(cam.ID, time.Now()) {
		w.Header().Set("Retry-After", "60")
		writeErr(w, 429, "try again later")
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	o, err := s.cameraHost(ctx, c, cam)
	if err != nil {
		writeErr(w, 404, "not found")
		return
	}
	v := o.Settings
	b := store.LiveStream{LiveSettings: v, Streamer: cam.Maker, Event: cam.Event, Workspace: o.Event.Band, Rights: cam.Rights, Notice: cam.Notice, Encoder: in.Encoder, Camera: cam.ID}
	key, ok := s.openBroadcast(w, r, c, o, &b, in.Encoder)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 201, map[string]any{"id": b.ID, "state": b.State, "key": key, "record": b.Record, "encoder": b.Encoder})
}

// cameraCurrent: the link's running stream, for its own device.
func (s *server) cameraCurrent(w http.ResponseWriter, r *http.Request, cam store.Camera) (store.FWConfig, store.LiveStream, bool) {
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return c, store.LiveStream{}, false
	}
	b, err := s.st.CameraStream(r.Context(), cam.ID)
	if err != nil || b.State == "ended" || b.State == "stopping" || b.State == "preparing" {
		writeErr(w, 404, "not found")
		return c, b, false
	}
	return c, b, true
}

func (s *server) cameraIngest(w http.ResponseWriter, r *http.Request) {
	var in struct{ Key, Protocol string }
	cam, _, ok := s.cameraMine(w, r)
	if !ok || !readJSON(w, r, &in) {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, b, ok := s.cameraCurrent(w, r, cam)
	if !ok {
		return
	}
	if b.Encoder != (in.Protocol == "RTMP" || in.Protocol == "SRT") || !b.Encoder && in.Protocol != "WHIP" || s.recheckBroadcast(r.Context(), c, b) != nil {
		writeErr(w, 404, "not found")
		return
	}
	s.publisherEdge(w, r, c, b, in.Key, in.Protocol)
}

func (s *server) cameraGoLive(w http.ResponseWriter, r *http.Request) {
	cam, _, ok := s.cameraMine(w, r)
	if !ok {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, b, ok := s.cameraCurrent(w, r, cam)
	if !ok {
		return
	}
	if b.State != "preview" || s.recheckBroadcast(r.Context(), c, b) != nil {
		writeErr(w, 404, "not found")
		return
	}
	s.beginBroadcast(w, r, c, b)
}

func (s *server) cameraStop(w http.ResponseWriter, r *http.Request) {
	cam, _, ok := s.cameraMine(w, r)
	if !ok {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	s.stopCameraStream(r.Context(), cam.ID)
	writeJSON(w, 200, map[string]any{"stopped": true})
}

// cameraLabel: a coarse device name, as the band sees it.
func cameraLabel(ua string) string { return strings.ReplaceAll(deviceLabel(ua), " · ", ", ") }

package server

import (
	"bytes"
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Attachments in a conversation (DESIGN §10, "Attachments"): a photo, a
// video, a voice message or a file sent with a message, so a band can share
// what it would otherwise send to a group app. Each is a media row of the
// band (store/attachments.go) and goes up with the media chunk protocol:
//
//	POST /api/convs/{id}/attachments {name, size, type, voice?, duration?, client_key, taken_at?, taken_src?}
//	PUT  /api/media/{id}/chunk?offset=   POST /api/media/{id}/complete
//	POST /api/convs/{id}/messages {text?, attachments: [ids]}
//
// Photos and videos take the album's path: the location is removed on the
// app host before anything else (§9b), then the original may be placed like
// any media original. A voice message is the browser's own recording
// (WebM/Opus, MP4/AAC or Ogg); its MP4 metadata boxes are blanked too. A
// file is any other document: it is stored as uploaded, always served as a
// download, and never placed on a machine or bucket (it may hold song text).
//
// Who reads one: its uploader while it is unsent; once sent, exactly the
// readers of the conversation, while the message stands (not deleted, not
// hidden by a moderator, not from someone the viewer blocked). Push and
// e-mail about the message carry no part of it. Deleting the message, or the
// conversation, deletes its attachments; an unsent one goes after a week.

const (
	attachFileMax  = 100 << 20 // a voice message or a file
	attachVoiceMax = 15 * 60   // seconds a voice message may say it lasts
	attachUnsent   = 7 * 24 * time.Hour
)

// attachable: attachments go in a band's own conversations (band, internal,
// aanhang, private and every thread anchored to a song, date, set or take);
// not in a space, a 1-on-1, a plein or a channel post, whose readers are
// outside the band.
func attachable(c store.Conv, m store.Member) bool {
	if c.Plein != 0 || c.Band() == 0 || c.Band() != m.Workspace.ID {
		return false
	}
	switch c.Scope {
	case store.ScopeBand, store.ScopeInternal, store.ScopeAanhang, store.ScopePrivate:
		return true
	}
	return false
}

type attachReq struct {
	Name      string  `json:"name"`
	Size      int64   `json:"size"`
	Type      string  `json:"type"`
	Voice     bool    `json:"voice"`
	Duration  float64 `json:"duration"`
	ClientKey string  `json:"client_key"`
	TakenAt   int64   `json:"taken_at"`
	TakenSrc  string  `json:"taken_src"`
}

// createAttachment starts an upload for conversation {id}: a row only its
// uploader sees until a message carries it.
func (s *server) createAttachment(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q attachReq
	if !readJSON(w, r, &q) {
		return
	}
	ctx, m, v := r.Context(), member(r), s.viewerOf(r)
	c, err := s.st.Conv(ctx, m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	switch {
	case !attachable(c, m):
		writeErr(w, http.StatusBadRequest, "attachments are for a band's own conversations")
		return
	case c.Archived != 0:
		writeErr(w, http.StatusConflict, "archived")
		return
	case !store.Full(v.tier):
		writeErr(w, http.StatusForbidden, "only lids and invallers send attachments")
		return
	case !validKey(q.ClientKey):
		writeErr(w, http.StatusBadRequest, "bad client_key")
		return
	}
	if q.ClientKey != "" {
		if it, err := s.st.MediaByClientKey(ctx, v.ws, v.id, q.ClientKey); err == nil && it.Conv == id && it.Message == 0 {
			writeJSON(w, http.StatusOK, s.mview(v, it))
			return
		}
	}
	limit := s.mediaMax
	if q.Voice {
		limit = attachFileMax
	}
	if !s.fileAllowed(w, r, q.Size, limit) {
		return
	}
	s.purgeAbandonedMedia(ctx)
	if err := s.media.Ensure(); err != nil {
		serverErr(w, err)
		return
	}
	if free, ok := s.media.Free(); ok && free < uint64(q.Size)*2+diskReserve {
		writeJSON(w, http.StatusInsufficientStorage, map[string]any{"error": "disk"})
		return
	}
	src := q.TakenSrc
	if !plausibleTime(q.TakenAt) || (src != "exif" && src != "meta" && src != "file") {
		q.TakenAt, src = time.Now().UnixMilli(), "upload"
	}
	kind, dur := "", 0.0
	if q.Voice {
		kind, dur = "voice", min(max(q.Duration, 0), attachVoiceMax)
	}
	if !s.admitActivity(w, r, "upload") {
		return
	}
	defer s.admissions.Add(-1)
	var it store.Media
	err = s.reserveUpload(w, r, q.Size, true, func() error {
		var err error
		it, err = s.st.CreateMedia(ctx, store.Media{Workspace: v.ws, Uploader: m.ID, Kind: kind, Name: cleanName(q.Name, 200), Size: q.Size,
			ClientKey: q.ClientKey, TakenAt: q.TakenAt, TakenSrc: src, Conv: id, Duration: dur})
		return err
	})
	if err == errPlanLimit {
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.mview(v, it))
}

// sniffAttachment names an attachment's kind from its first bytes. A photo
// or video is one (and takes the album's path); a declared voice message
// must be an audio container a browser records; anything else is a file.
// code: why it is refused (the client's 415 text).
func (s *server) sniffAttachment(ctx context.Context, it store.Media, head []byte) (kind, ext, mime, code string) {
	if it.Kind == "voice" {
		switch {
		case bytes.HasPrefix(head, []byte("\x1a\x45\xdf\xa3")):
			return "voice", "webm", "audio/webm", ""
		case len(head) >= 8 && string(head[4:8]) == "ftyp":
			return "voice", "m4a", "audio/mp4", ""
		case bytes.HasPrefix(head, []byte("OggS")):
			return "voice", "ogg", "audio/ogg", ""
		}
		return "", "", "", "type"
	}
	kind, ext, mime = sniffMedia(head)
	switch kind {
	case "photo":
		switch {
		case ext == "heic" && !s.derives("mprep"):
			code = "heic"
		case it.Size > maxImgSize:
			code = "photo_size"
		}
		return
	case "video":
		if f, err := s.st.Features(ctx, it.Workspace); err != nil || !f.Video {
			code = "video" // never as a file: the location must come out first
		} else if ext == "webm" && !s.mediaFF() {
			code = "webm"
		}
		return
	}
	if it.Size > attachFileMax {
		return "", "", "", "file_size"
	}
	mime = "application/octet-stream"
	if bytes.HasPrefix(head, []byte("%PDF")) {
		mime = "application/pdf"
	}
	return "file", fileExt(it.Name), mime, ""
}

// fileExt is a file's own extension, lower case, letters and digits only
// ("bin" when it has none).
func fileExt(name string) string {
	e := strings.ToLower(strings.TrimPrefix(pathExt(name), "."))
	if e == "" || strings.IndexFunc(e, func(c rune) bool { return !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') }) >= 0 {
		return "bin"
	}
	return e
}

// seesAttachment: its uploader while unsent (and their own, sent, while they
// read the conversation); otherwise only a sent, ready attachment of a
// message the viewer may read as it stands.
func (s *server) seesAttachment(ctx context.Context, v *viewer, it store.Media) bool {
	if v.mem.ID == 0 || it.Workspace != v.ws {
		return false
	}
	if it.Message == 0 {
		return it.Uploader != 0 && it.Uploader == v.id
	}
	if (it.State != "ready" || it.Warn != "") && it.Uploader != v.id {
		return false
	}
	msg, err := s.st.Message(ctx, v.mem, it.Message) // CanSeeConversation first
	if err != nil || msg.Deleted || msg.Moderated || msg.Blocked || msg.Hidden && !msg.Mine {
		return false
	}
	return true
}

// attachments fills the attachments of messages for the viewer of r.
func (s *server) attachments(r *http.Request, c store.Conv, ms []store.Message) {
	if c.Plein != 0 || c.Band() == 0 || len(ms) == 0 {
		return
	}
	ids := make([]int64, 0, len(ms))
	for _, m := range ms {
		if !m.Deleted && !m.Moderated && !m.Blocked && (!m.Hidden || m.Mine) {
			ids = append(ids, m.ID)
		}
	}
	if len(ids) == 0 {
		return
	}
	by, err := s.st.MessageAttachments(r.Context(), ids)
	if err != nil || len(by) == 0 {
		return
	}
	v := s.viewerOf(r)
	for i := range ms {
		list := by[ms[i].ID]
		if len(list) == 0 || !slices.Contains(ids, ms[i].ID) {
			continue
		}
		out := make([]mediaView, 0, len(list))
		for _, it := range list {
			if it.Workspace != v.ws {
				continue
			}
			out = append(out, s.mview(v, it))
		}
		if len(out) > 0 {
			ms[i].Attachments = out
		}
	}
}

// takeAttachments checks the attachments a new message names: the poster's
// own, unsent, of this conversation, uploaded and with the location out.
// It answers the request itself when they are not.
func (s *server) takeAttachments(w http.ResponseWriter, r *http.Request, c store.Conv, ids []int64) ([]int64, bool) {
	m := member(r)
	if !attachable(c, m) {
		writeErr(w, http.StatusBadRequest, "attachments are for a band's own conversations")
		return nil, false
	}
	uniq := []int64{}
	for _, id := range ids {
		if id > 0 && !slices.Contains(uniq, id) {
			uniq = append(uniq, id)
		}
	}
	if len(uniq) == 0 || len(uniq) > store.MaxAttachments {
		writeErr(w, http.StatusBadRequest, "1 to 10 attachments")
		return nil, false
	}
	items, err := s.st.AttachmentMedia(r.Context(), m.Workspace.ID, m.ID, c.ID, uniq)
	if err != nil {
		serverErr(w, err)
		return nil, false
	}
	if len(items) != len(uniq) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "attachment gone", "code": "gone"})
		return nil, false
	}
	for _, it := range items {
		switch {
		case it.State != "ready" && it.State != "processing":
			writeJSON(w, http.StatusConflict, map[string]any{"error": "attachment not uploaded", "code": "upload", "id": it.ID})
			return nil, false
		case it.Warn != "":
			writeJSON(w, http.StatusConflict, map[string]any{"error": "location could not be removed", "code": "meta", "id": it.ID})
			return nil, false
		}
	}
	return uniq, true
}

// dropAttachments deletes the attachments of a message (it was deleted).
func (s *server) dropAttachments(ctx context.Context, msg int64) {
	items, err := s.st.AttachmentsOf(ctx, msg)
	if err != nil {
		return
	}
	for _, it := range items {
		s.dropMedia(ctx, it)
	}
}

// sweepAttachments deletes unsent attachments older than a week and those
// of messages or conversations that are gone.
func (s *server) sweepAttachments(ctx context.Context) {
	items, err := s.st.AttachmentsToSweep(ctx, time.Now().Add(-attachUnsent).UnixMilli())
	if err != nil {
		return
	}
	for _, it := range items {
		s.dropMedia(ctx, it)
	}
}

// attachmentChanged: a sent attachment finished processing or went. Its
// message is marked changed and the conversation's readers are told, never
// anyone else (the album's night events are not used for attachments).
func (s *server) attachmentChanged(it store.Media) {
	if it.Message == 0 || it.Workspace == 0 {
		return
	}
	ctx := context.Background()
	if err := s.st.TouchMessage(ctx, it.Message); err != nil {
		return
	}
	up, err := s.st.MemberByID(ctx, it.Workspace, it.Uploader)
	if err != nil {
		return
	}
	c, err := s.st.Conv(ctx, up, it.Conv)
	if err != nil {
		return
	}
	ps, err := s.st.People(ctx, up, c)
	if err != nil {
		return
	}
	ids := make([]int64, len(ps))
	for i, p := range ps {
		ids[i] = p.ID
	}
	s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(c.ID, 10)})
}

// removeAttachment: DELETE /api/media/{id} of an attachment, by its uploader
// only. The message stays unless nothing is left of it.
func (s *server) removeAttachment(w http.ResponseWriter, r *http.Request, it store.Media, v *viewer) {
	if it.Uploader != v.id {
		writeErr(w, http.StatusForbidden, "only the sender removes an attachment")
		return
	}
	s.dropMedia(r.Context(), it)
	if it.Message != 0 {
		m := member(r)
		if msg, err := s.st.Message(r.Context(), m, it.Message); err == nil && strings.TrimSpace(msg.Body) == "" && len(msg.Card) == 0 {
			if left, _ := s.st.AttachmentsOf(r.Context(), it.Message); len(left) == 0 {
				s.st.DeleteMessage(r.Context(), m, it.Message)
			}
		}
		s.attachmentChanged(it)
	}
	w.WriteHeader(http.StatusNoContent)
}

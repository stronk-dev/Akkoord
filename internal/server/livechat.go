package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Listening parties supply their own audience and clock, independent of video.
var releaseChatRoom func(*server, context.Context, int64, int64) (store.LiveChatRoom, error)

func (s *server) liveChatRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/kijken/{key}/chat", s.watchLim.poll(s.publicChat)) // every 3 s per open page (watchlimit.go)
	for _, method := range []string{"GET", "POST"} {
		mux.Handle(method+" /api/live/streams/{id}/chat", s.auth(s.liveChat("stream")))
		mux.Handle(method+" /api/releases/{id}/chat", s.auth(s.liveChat("release")))
	}
	mux.Handle("DELETE /api/me/live-blocks/{id}", s.auth(func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		if err := s.st.UnblockLiveChat(r.Context(), member(r).Account, id); err != nil {
			serverErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
}

// Only an active public watch link can open this read-only window. Public
// clips and premieres never confer access to a source stream's chat.
func (s *server) publicChat(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	ctx := r.Context()
	viewer, ok := s.publicViewer(r)
	if !ok {
		writeErr(w, 404, "not found")
		return
	}
	source, _, ok := s.publicSource(ctx, r.PathValue("key"), viewer)
	if !ok || source.Stream <= 0 || source.Media != 0 {
		writeErr(w, 404, "not found")
		return
	}
	b, err := s.st.LiveStream(ctx, source.Stream)
	// A kijklink (E79) reads the chat of the stream it plays.
	_, kerr := s.st.KijklinkByToken(ctx, r.PathValue("key"))
	kijk := kerr == nil
	if err != nil || !kijk && (b.Audience != "public" || !b.Rights) || b.Trial {
		writeErr(w, 404, "not found")
		return
	}
	room := store.LiveChatRoom{ID: b.ID, Kind: "stream", Host: b.Streamer, Disabled: !b.Chat, Closed: source.Replay, Public: true}
	chat, err := s.st.LiveChat(ctx, room, viewer)
	if err != nil {
		serverErr(w, err)
		return
	}
	// Omit account, message and moderation identifiers even for a signed-in host.
	type line struct {
		Name string `json:"name"`
		Body string `json:"body"`
	}
	messages := make([]line, len(chat.Messages))
	for i, x := range chat.Messages {
		messages[len(messages)-i-1] = line{Name: x.Name, Body: x.Body}
	}
	out := map[string]any{"enabled": chat.Enabled, "closed": chat.Closed, "messages": messages}
	// A signed-in kijklink viewer writes along on the page (E79).
	if kijk {
		seat := kijkSeat{}
		if room, ok := s.kijkChatRoom(ctx, r.PathValue("key"), viewer); ok {
			seat = s.kijkSeatOf(ctx, room, viewer)
		}
		out["write"], out["muted"], out["wait"] = seat.Write, seat.Muted, seat.Wait
	}
	writeJSON(w, 200, out)
}

func (s *server) chatRoom(ctx context.Context, kind string, id, viewer int64) (store.LiveChatRoom, error) {
	var room store.LiveChatRoom
	if viewer <= 0 {
		return room, store.ErrNotFound
	}
	if kind == "release" && releaseChatRoom != nil {
		x, err := releaseChatRoom(s, ctx, id, viewer)
		if err != nil {
			return room, err
		}
		if x.ID != id || x.Host <= 0 || x.Kind != kind || x.Until <= time.Now().Unix() {
			return room, store.ErrNotFound
		}
		return x, nil
	}
	if kind != "stream" {
		return room, store.ErrNotFound
	}
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.Trial || b.Started == 0 {
		return room, store.ErrNotFound
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() || !c.On || c.Disconnecting {
		return room, store.ErrNotFound
	}
	room = store.LiveChatRoom{Kind: kind, ID: id, Host: b.Streamer, Disabled: !b.Chat, Public: b.Audience == "public", Closed: b.State == "ended" || b.State == "stopping"}
	room.Kijk = s.st.KijkCount(ctx, b.Event, b.ID) > 0
	if !room.Closed {
		if !s.mayWatch(ctx, c, b, viewer) {
			return room, store.ErrNotFound
		}
	} else {
		// No new messages after stop. Keep the current audience restrictions, but
		// a replay does not have to be inside the day of the original event.
		opt, e := s.broadcastOptions(ctx, c, b.Streamer, b.Event)
		if e != nil || !opt.Settings.Enabled || opt.Event.Band != b.Workspace || !opt.permitted(b.LiveSettings) ||
			b.Event > 0 && liveRank(b.Audience) > liveRank(opt.Settings.Audience) ||
			!s.broadcastAudience(ctx, b, viewer) {
			return room, store.ErrNotFound
		}
		parts, e := s.st.BroadcastParts(ctx, id)
		if e != nil {
			return room, e
		}
		replay := b.Record && len(parts) > 0
		if !replay {
			room.Until = b.Stopped + 7*86400
		}
		now := time.Now().Unix()
		if b.Stopped <= 0 || room.Until > 0 && room.Until <= now || room.Public && (b.Replay == "none" || b.ReplayUntil > 0 && b.ReplayUntil <= now) && viewer != b.Streamer {
			return room, store.ErrNotFound
		}
	}
	if b.Event > 0 {
		event, err := s.st.SceneEvent(ctx, b.Event)
		if err != nil {
			return room, store.ErrNotFound
		}
		room.Organiser = event.HostAccount
		room.Manager = event.HostAccount == viewer
		room.Event, room.Band = b.Event, event.Band
	}
	return room, nil
}

func (s *server) liveChat(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		m, ctx := member(r), r.Context()
		room, err := s.chatRoom(ctx, kind, id, m.Account)
		if err != nil {
			storeErr(w, err)
			return
		}
		if r.Method == http.MethodPost {
			var a store.LiveChatAction
			if !readJSON(w, r, &a) {
				return
			}
			if s.st.FrozenUntil(ctx, m.Account) != 0 {
				storeErr(w, store.ErrForbidden)
				return
			}
			if !s.allowPost(w, m) {
				return
			}
			name := ""
			switch a.Action {
			case "post":
				a.Body, ok = cleanText(a.Body, 500)
				if !ok {
					storeErr(w, store.ErrBadChoice)
					return
				}
				name = m.DisplayName
				if name == "" {
					name = s.st.PersonName(ctx, m.Account)
				}
			case "assign", "mute", "block":
				// Only existing speakers can be chosen. Never list viewers, expose an
				// account id, or let a moderator silence the host or event organiser.
				k, owner, x, e := s.st.ChatTarget(ctx, m.Account, a.ID)
				if e != nil || k != kind || owner != id {
					storeErr(w, store.ErrNotFound)
					return
				}
				target, e := s.chatRoom(ctx, kind, id, x.Account)
				// Someone who wrote through a kijklink (E79) is outside the
				// audience: muted or blocked as any writer, never assigned.
				outside := errors.Is(e, store.ErrNotFound) && kind == "stream" && a.Action != "assign"
				if e != nil && !outside || target.Manager || x.Account == room.Host || a.Action == "assign" && s.st.FrozenUntil(ctx, x.Account) != 0 {
					storeErr(w, store.ErrForbidden)
					return
				}
			}
			if err = s.st.ChangeLiveChat(ctx, room, m.Account, name, a); err != nil {
				if errors.Is(err, store.ErrChatWait) {
					writeErr(w, 429, "Langzaam staat aan. Wacht even.")
					return
				}
				storeErr(w, err)
				return
			}
		}
		v, err := s.st.LiveChat(ctx, room, m.Account)
		if err != nil {
			storeErr(w, err)
			return
		}
		if s.st.FrozenUntil(ctx, m.Account) != 0 {
			v.Blocked = true
			v.Moderate = false
			v.Manager = false
			v.Moderators = nil
		}
		writeJSON(w, 200, v)
	}
}

func init() {
	reportKinds["live_chat"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx, viewer := r.Context(), member(r).Account
		kind, owner, x, err := s.st.ChatTarget(ctx, viewer, id)
		if err != nil {
			return reportTarget{}, err
		}
		if _, err = s.chatRoom(ctx, kind, owner, viewer); err != nil {
			return reportTarget{}, err
		}
		label := "Uitzending"
		if kind == "release" {
			label = "Première"
		}
		return reportTarget{Account: x.Account, Label: fmt.Sprintf("%s %d", label, owner), Snapshot: []store.SnapItem{{ID: id, Who: x.Name, Text: x.Body, At: x.At, Reported: true}}}, nil
	}
}

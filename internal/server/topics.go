package server

import (
	"errors"
	"net/http"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) listTopics(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	topics, err := s.st.Topics(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	card, _ := s.st.Card(r.Context(), m.Account)
	writeJSON(w, 200, map[string]any{"topics": topics, "region": regionKey(card.Region)})
}

func (s *server) startTopic(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	var req struct{ Title, Text, Region string }
	if !readJSON(w, r, &req) {
		return
	}
	title := cleanName(req.Title, 120)
	body, ok := cleanText(req.Text, 4000)
	region := regionKey(req.Region)
	if title == "" || len([]rune(strings.TrimSpace(req.Title))) > 120 || !ok || body == "" || req.Region != "" && region == "" {
		writeProblem(w, 400, "topic_fields", "Vul een titel en bericht in en kies een bekende regio of geen regio.")
		return
	}
	m := member(r)
	ctx := r.Context()
	if err := s.mayReach(ctx, m.Account, 0, "post"); err != nil {
		trustErr(w, err)
		return
	}
	if !s.pleinText(w, r, title+"\n"+body) || !s.allowPost(w, m) {
		return
	}
	id, err := s.st.StartTopic(ctx, m, p.ID, title, body, region, s.now())
	if errors.Is(err, store.ErrLimit) {
		writeProblem(w, 429, "topic_limit", "Vandaag kun je geen nieuw onderwerp meer beginnen. Tijdens de proeftijd mag je er twee per dag beginnen, daarna vijf.")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if c, err := s.st.Conv(ctx, m, id); err == nil {
		s.pingConv(r, c)
		s.pingTold(r, s.st.NotifyTopicStart(ctx, m, c, s.now()))
	}
	writeJSON(w, 201, map[string]any{"id": id})
}

func (s *server) topicPage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	c, err := s.st.Conv(r.Context(), m, id)
	if err != nil || c.Plein == 0 {
		writeErr(w, 404, "not found")
		return
	}
	topics, err := s.st.Topics(r.Context(), m, c.Plein)
	if err != nil {
		storeErr(w, err)
		return
	}
	for _, topic := range topics {
		if topic.ID == id {
			if err := s.st.TopicDetails(r.Context(), m, &topic); err != nil {
				serverErr(w, err)
				return
			}
			writeJSON(w, 200, map[string]any{"plein": c.Plein, "topic": topic})
			return
		}
	}
	writeErr(w, 404, "not found")
}

func (s *server) followTopic(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct{ On bool }
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.FollowTopic(r.Context(), member(r), id, req.On); err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, req)
}

func (s *server) moderateTopic(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var ch store.TopicChange
	if !readJSON(w, r, &ch) {
		return
	}
	ctx, m := r.Context(), member(r)
	c, err := s.st.Conv(ctx, m, id)
	if err != nil || c.Plein == 0 || c.Kind != store.KindTopic {
		writeErr(w, 404, "not found")
		return
	}
	if !s.st.IsPleinModerator(ctx, m.Account, c.Plein) {
		storeErr(w, store.ErrForbidden)
		return
	}
	if c.Plein != ch.Plein {
		storeErr(w, store.ErrConflict)
		return
	}
	if ch.Action == "move" {
		target, err := s.st.Plein(ctx, m, ch.Target)
		if err != nil || !target.Moderator || target.State != store.PleinOpen {
			storeErr(w, store.ErrForbidden)
			return
		}
	}
	ch.Reason = strings.TrimSpace(ch.Reason)
	ch.Rename = strings.TrimSpace(ch.Rename)
	if ch.Reason == "" || len([]rune(ch.Reason)) > 200 || ch.Action == "rename" && (ch.Rename == "" || len([]rune(ch.Rename)) > 120) {
		writeProblem(w, 400, "topic_reason", "Vul een korte reden en een geldige titel in.")
		return
	}
	ch.Reason = cleanName(ch.Reason, 200)
	ch.Rename = cleanName(ch.Rename, 120)
	if !s.pleinText(w, r, ch.Reason) || ch.Action == "rename" && !s.pleinText(w, r, ch.Rename) {
		return
	}
	if err := s.st.ModerateTopic(ctx, m, id, ch); err != nil {
		if errors.Is(err, store.ErrLimit) {
			writeProblem(w, 409, "pin_limit", "Er staan al drie onderwerpen vast. Maak er eerst één los.")
			return
		}
		storeErr(w, err)
		return
	}
	s.pingConv(r, c)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) moderationLog(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	entries, err := s.st.ModerationLog(r.Context(), p.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, entries)
}

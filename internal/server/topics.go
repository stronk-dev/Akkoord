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
		writeErr(w, 400, "Vul een titel en bericht in en kies een bekende regio of geen regio.")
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
		writeErr(w, 429, "Vandaag kun je geen nieuw onderwerp meer beginnen. Tijdens de proeftijd mag je er twee per dag beginnen, daarna vijf.")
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

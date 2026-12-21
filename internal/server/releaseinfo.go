package server

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

var releaseLinkLine = regexp.MustCompile(`(?i)^\s*(?:(?:link|links|url|spotify|youtube|deezer|luister|listen)\s*:\s*)?(https?://\S+)(?:\s+·\s+.+)?\s*$`)

func releaseLink(raw string) (store.ReleaseLink, bool) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 1024 || u.Hostname() == "" || u.User != nil || u.Scheme != "https" && u.Scheme != "http" || strings.ContainsAny(raw, " \t\r\n\\") {
		return store.ReleaseLink{}, false
	}
	host := strings.ToLower(strings.TrimPrefix(u.Hostname(), "www."))
	label := host
	for site, name := range map[string]string{"spotify.com": "Spotify", "bandcamp.com": "Bandcamp", "music.apple.com": "Apple Music", "youtube.com": "YouTube", "youtu.be": "YouTube", "deezer.com": "Deezer", "soundcloud.com": "SoundCloud"} {
		if host == site || strings.HasSuffix(host, "."+site) {
			label = name
			break
		}
	}
	return store.ReleaseLink{Kind: label, URL: raw}, true
}

// Only the URL in the header is a suggestion. The label, lyrics, chords
// and private recording never become part of the release.
func releaseSongLinks(body string) []store.ReleaseLink {
	var out []store.ReleaseLink
	seen := map[string]bool{}
	for _, line := range strings.Split(body, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "[") || len(out) == 12 {
			break
		}
		if m := releaseLinkLine.FindStringSubmatch(line); m != nil && !seen[m[1]] {
			if link, ok := releaseLink(m[1]); ok {
				seen[link.URL] = true
				out = append(out, link)
			}
		}
	}
	return out
}

func (s *server) releaseSuggestions(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	var x store.Release
	var links []store.ReleaseLink
	roles := map[int64][]string{}
	if r.PathValue("id") != "" {
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		x.Band = m.Workspace.ID
		var rec store.Recording
		var err error
		if r.URL.Query().Get("video") == "1" {
			x.MediaID, x.CreatedBy = id, m.ID
			_, rec, err = s.videoSource(ctx, x)
			x.ID = s.st.LiveVideoRelease(ctx, id)
		} else {
			rec, err = s.st.Recording(ctx, x.Band, id)
			x.ID = s.st.LiveRelease(ctx, id, true)
		}
		if err != nil || x.MediaID == 0 && !rec.Published() {
			writeErr(w, 404, "take")
			return
		}

		songID := rec.Song
		if songID == 0 {
			var chapters []recChapter
			if json.Unmarshal(rec.Chapters, &chapters) == nil && len(chapters) == 1 {
				songID = chapters[0].Song
			}
		}
		if songID != 0 {
			if song, err := s.st.Song(ctx, x.Band, songID); err == nil {
				links = releaseSongLinks(song.Body)
			}
		}
		event := rec.Event
		if event == 0 && rec.Source != 0 {
			if src, err := s.st.Recording(ctx, x.Band, rec.Source); err == nil {
				event = src.Event
			}
		}
		var slots []store.LineupSlot
		if event != 0 {
			slots, _, _ = s.st.EventLineup(ctx, x.Band, event)
		} else {
			slots, _, _ = s.st.BandLineup(ctx, x.Band)
		}
		for _, slot := range slots {
			if slot.Member != 0 {
				roles[slot.Member] = append(roles[slot.Member], slot.Role)
			}
		}
	} else if raw := r.URL.Query().Get("release"); raw != "" {
		r.SetPathValue("id", raw)
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		rel, err := s.st.ReleaseByID(ctx, id)
		if err != nil || rel.Account != m.Account {
			writeErr(w, 404, "release")
			return
		}
		x = rel
	}
	choices, err := s.st.CreditChoices(ctx, x.Band, m.Account)
	if err != nil {
		storeErr(w, err)
		return
	}
	saved := map[int64]string{}
	if x.ID != 0 {
		links = s.st.ReleaseLinks(ctx, x.ID)
		for _, c := range s.st.Credits(ctx, x.ID, m.Account, true) {
			saved[c.Card] = c.Role
		}
	}
	for i, c := range choices {
		if x.ID != 0 {
			choices[i].Role, choices[i].Selected = saved[c.Card]
		} else if x.Band != 0 {
			choices[i].Role = cleanName(strings.Join(roles[c.Member], ", "), 80)
			choices[i].Selected = len(roles[c.Member]) > 0
		}
	}
	writeJSON(w, 200, map[string]any{"credits": choices, "links": links})
}

func (s *server) releaseDetails(ctx context.Context, m store.Member, x *store.Release, req releaseReq) (string, error) {
	if len(req.Links) > 12 || len(req.Credits) > store.LineupMax {
		return "details", nil
	}
	if req.Links != nil {
		seen := map[string]bool{}
		x.Links = []store.ReleaseLink{}
		for _, raw := range req.Links {
			l, ok := releaseLink(raw)
			if !ok || seen[l.URL] {
				return "details", nil
			}
			seen[l.URL] = true
			x.Links = append(x.Links, l)
		}
	}
	if req.Credits != nil {
		choices, err := s.st.CreditChoices(ctx, x.Band, m.Account)
		if err != nil {
			return "", err
		}
		allowed := map[int64]store.ReleaseCredit{}
		for _, c := range choices {
			allowed[c.Card] = c
		}
		x.Credits = []store.ReleaseCredit{}
		for _, in := range req.Credits {
			c, ok := allowed[in.Card]
			if !ok {
				return "details", nil
			}
			delete(allowed, in.Card)
			c.Role = cleanName(in.Role, 80)
			if x.Account != 0 && s.cardQuote(ctx, x.Account, c.Role) || x.Band != 0 && s.quotesAnySong(ctx, x.Band, c.Role) {
				return "lyrics", nil
			}
			x.Credits = append(x.Credits, c)
		}
	}
	return "", nil
}

func (s *server) answerCredit(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	var req struct {
		Request int64 `json:"request"`
		On      *bool `json:"on"`
		Public  bool  `json:"public"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On == nil || req.Request <= 0 || req.Public && !*req.On {
		writeErr(w, 400, "consent")
		return
	}
	if err := s.st.AnswerCredit(r.Context(), member(r).Account, c.x.ID, req.Request, *req.On, req.Public); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(204)
}

// Use only the published audio's peak pairs. No source location, waveform
// of the original session, or request to the private recording API.
func releaseWave(c releaseCtx) string {
	data := c.rec.Peaks
	if c.x.Account != 0 {
		data = c.take.Peaks
	}
	var samples []float64
	if json.Unmarshal(data, &samples) != nil || len(samples) < 2 {
		return ""
	}
	var path strings.Builder
	const width = 240
	highest := 0.0
	for _, p := range samples {
		highest = math.Max(highest, math.Abs(p))
	}
	if highest == 0 {
		return ""
	}
	for i := 0; i < width; i++ {
		max := 0.0
		lo, hi := i*len(samples)/width, (i+1)*len(samples)/width
		for _, s := range samples[lo:hi] {
			max = math.Max(max, math.Abs(s))
		}
		h := 1 + int(29*(max/highest))
		fmt.Fprintf(&path, "M%d %dv%d", i*2, 30-h, h*2)
	}
	return path.String()
}

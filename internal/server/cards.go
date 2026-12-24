package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Cards: a message can carry a live reference to a song, setlist, planner
// event or recording (optionally one chapter). The stored reference is only
// {kind, id[, chapter]} (band) or {kind, item} (space); what a card shows is
// built here at read time, for the viewer, from current data. So a card
// follows edits, and a card never shows more than the viewer may see:
//
//   - band / private conversation: the band's own items, a recording only when
//     RecordingVisible(viewer) — otherwise the card just says it is not there;
//   - space conversation: the item must still be shared (space_items, owning
//     band still in the space). A song shows title, artist, key and capo; its
//     text is only ever served as server-made scat (GET /api/spaces/{id}/items/{item}).
//     An event shows day, part, time, place and kind; RSVP only for the owning
//     band. A recording plays through the share-scoped audio endpoint.
//
// What may be carded of recordings (shareableRec): never a private round (a
// session source; not even by its uploader or a helper), nor a chapter of a
// published take (the take itself is the card). Into a space only a published
// take crosses, whole: never a source, a whole session or a chapter of one
// (the space audio endpoint streams the whole file). Of the loose recordings
// (migration 0040) only own work (a home take or a stem with the eigen-werk
// tick) crosses; another artist's track never does (mayShareTrack).

type storedCard struct {
	Kind    string `json:"kind"`
	ID      int64  `json:"id,omitempty"`
	Item    int64  `json:"item,omitempty"`
	Chapter string `json:"chapter,omitempty"`
}

var errCard = errors.New("unknown or invisible item")

// chapterOf finds a chapter by id in a recording's chapters.
func chapterOf(rec store.Recording, id string) (recChapter, bool) {
	var chs []recChapter
	json.Unmarshal(rec.Chapters, &chs)
	for _, c := range chs {
		if c.ID == id {
			return c, true
		}
	}
	return recChapter{}, false
}

// shareableRec: may this recording (or chapter of it) be carded? space: into
// a space (only a whole published take), else into a band conversation (what
// the band already sees: not a private round, no chapter of a take).
func shareableRec(rec store.Recording, chapter string, space bool) bool {
	if rec.ReleaseMaster || rec.Visibility != "band" || rec.State == "uploading" || rec.Parent != 0 {
		return false
	}
	if space {
		if rec.Loose() {
			// A home take or a stem with the eigen-werk tick, whole; never another artist's track (tracks.go).
			return chapter == "" && mayShareTrack(rec, shareSpace)
		}
		return rec.Take && chapter == ""
	}
	return chapter == "" || !rec.Take
}

// checkItem: kind/id is an item of m's band that m may see and may share
// (into a space when space is set).
func (s *server) checkItem(ctx context.Context, m store.Member, in cardIn, space bool) error {
	ws := m.Workspace.ID
	if t, err := s.st.MemberTier(ctx, m); err != nil || !store.Full(t) {
		return errCard // aanhang cards nothing of the band
	}
	var err error
	switch in.Kind {
	case "song":
		_, err = s.st.Song(ctx, ws, in.ID)
	case "setlist":
		_, err = s.st.Setlist(ctx, ws, in.ID)
	case "event":
		_, err = s.st.Event(ctx, ws, in.ID)
	case "recording":
		ok, e := s.st.RecordingVisible(ctx, in.ID, m)
		if e != nil || !ok {
			return errCard
		}
		rec, e := s.st.Recording(ctx, ws, in.ID)
		if e != nil || !shareableRec(rec, in.Chapter, space) {
			return errCard
		}
		if in.Chapter != "" {
			if _, ok := chapterOf(rec, in.Chapter); !ok {
				return errCard
			}
		}
	case "sessie":
		// A publish batch: only in the band, and only when m sees a take of it.
		if space {
			return errCard
		}
		_, err = s.st.BatchOf(ctx, ws, m.ID, in.ID)
	default:
		return errCard
	}
	if err != nil {
		return errCard
	}
	return nil
}

// cardRef validates a card from the composer and returns what to store. In a
// space the item is shared into the space first: that is the moment band data
// crosses to the other bands, and only because a member posted it there.
func (s *server) cardRef(r *http.Request, c store.Conv, in cardIn) (json.RawMessage, int, error) {
	m := member(r)
	if in.ID <= 0 || len(in.Chapter) > 16 || (in.Chapter != "" && in.Kind != "recording") {
		return nil, http.StatusBadRequest, errCard
	}
	if err := s.checkItem(r.Context(), m, in, c.Scope == store.ScopeSpace); err != nil {
		return nil, http.StatusBadRequest, err
	}
	if c.Scope == store.ScopeSpace {
		it, err := s.st.ShareItem(r.Context(), m, c.Space, in.Kind, in.ID, in.Chapter)
		if err != nil {
			return nil, http.StatusInternalServerError, err
		}
		return jsonRaw(storedCard{Kind: in.Kind, Item: it.ID}), 0, nil
	}
	if c.Band() != m.Workspace.ID || c.Scope == store.ScopeAanhang {
		// Aanhang sees no band material through cards (until items can be marked for aanhang).
		return nil, http.StatusBadRequest, errCard
	}
	return jsonRaw(storedCard{Kind: in.Kind, ID: in.ID, Chapter: in.Chapter}), 0, nil
}

var partLabel = map[string]string{"middag": "middag", "avond": "avond"}

// cards resolves the cards of messages in conversation c for the viewer.
func (s *server) cards(r *http.Request, c store.Conv, ms []store.Message) {
	if c.Scope == store.ScopePlein {
		s.pleinPics(r, c, ms)
	}
	s.attachments(r, c, ms)
	for i := range ms {
		if len(ms[i].Card) == 0 || ms[i].Deleted {
			continue
		}
		var sc storedCard
		if json.Unmarshal(ms[i].Card, &sc) != nil {
			continue
		}
		if c.Scope == store.ScopePlein {
			ms[i].CardOut = s.pleinCardOut(r, c, ms[i].ID, ms[i].Card)
		} else if c.Scope == store.ScopeSpace {
			ms[i].CardOut = s.spaceCard(r, c.Space, sc)
		} else {
			ms[i].CardOut = s.bandCard(r, c, sc)
		}
	}
}

func gone(kind string) map[string]any { return map[string]any{"kind": kind, "gone": true} }

// bandCard: a card in a band or private conversation, for a member of that band.
func (s *server) bandCard(r *http.Request, c store.Conv, sc storedCard) map[string]any {
	ctx, m := r.Context(), member(r)
	ws := c.Band()
	if ws != m.Workspace.ID || c.Scope == store.ScopeAanhang {
		return gone(sc.Kind)
	}
	if t, err := s.st.MemberTier(ctx, m); err != nil || !store.Full(t) && sc.Kind != "recording" {
		return gone(sc.Kind) // aanhang in a private conversation: no band material (a take only when marked for them)
	}
	id := strconv.FormatInt(sc.ID, 10)
	switch sc.Kind {
	case "song":
		d, err := s.st.Song(ctx, ws, sc.ID)
		if err != nil {
			return gone(sc.Kind)
		}
		return map[string]any{"kind": "song", "id": d.ID, "title": d.Title, "artist": d.Artist, "key": d.Key, "capo": d.Capo, "tempo": songTempo(d.Body),
			"status": d.Status, "archived": d.Archived != 0, "href": "/liedjes/" + id}
	case "setlist":
		sl, err := s.st.Setlist(ctx, ws, sc.ID)
		if err != nil {
			return gone(sc.Kind)
		}
		var b struct {
			Items []struct {
				Song  int64 `json:"song"`
				Break bool  `json:"break"`
			} `json:"items"`
		}
		json.Unmarshal(sl.Body, &b)
		n := 0
		for _, it := range b.Items {
			if it.Song != 0 {
				n++
			}
		}
		titles := []string{}
		for _, x := range s.setlistSongs(ctx, ws, sl) {
			if len(titles) < 4 {
				titles = append(titles, x.Title)
			}
		}
		return map[string]any{"kind": "setlist", "id": sl.ID, "title": sl.Name, "songs": n, "titles": titles, "href": "/setlijsten/" + id}
	case "event":
		ev, err := s.st.Event(ctx, ws, sc.ID)
		if err != nil {
			return gone(sc.Kind)
		}
		return map[string]any{"kind": "event", "id": ev.ID, "event_kind": ev.Kind, "day": ev.Day, "part": partLabel[ev.Part], "start": ev.Start,
			"place": ev.Place, "note": ev.Note, "rsvp": true, "answer": s.st.Answer(ctx, m, ev.Day, ev.Part), "answers": s.st.Answers(ctx, ws, ev.Day, ev.Part),
			"href": "/planner/" + ev.Day[:7]}
	case "recording":
		if ok, err := s.st.RecordingVisible(ctx, sc.ID, m); err != nil || !ok {
			return gone(sc.Kind) // no name, no date: nothing about a recording you may not see
		}
		rec, err := s.st.Recording(ctx, ws, sc.ID)
		// A private round (a session source) never shows as a card, not even
		// to its uploader: it was never the band's to see.
		if err != nil || rec.State == "uploading" || rec.Visibility != "band" {
			return gone(sc.Kind)
		}
		out := map[string]any{"kind": "recording", "id": rec.ID, "title": rec.Name, "day": rec.Day, "duration": rec.Duration, "take": rec.Take, "href": "/opnames/" + id}
		out["comments"] = s.st.RecCommentCount(ctx, rec.ID)
		out["subtitle"], out["ctx"] = rec.Subtitle, rec.Ctx()
		if rec.Song != 0 { // the song's key facts, live (never its text)
			if d, err := s.st.Song(ctx, ws, rec.Song); err == nil {
				out["song_meta"] = map[string]any{"artist": d.Artist, "key": d.Key, "tempo": songTempo(d.Body), "status": d.Status}
			}
		}
		if sc.Chapter != "" {
			ch, ok := chapterOf(rec, sc.Chapter)
			if !ok {
				return gone(sc.Kind)
			}
			// A chapter by its song (live) and its own title as subtitle (takename.go).
			st := ""
			if ch.Song != 0 {
				if d, err := s.st.Song(ctx, ws, ch.Song); err == nil {
					st = d.Title
				}
			}
			t, sub := store.TakeName(ch.Title, st, "")
			if sub != "" {
				t += " · " + sub
			}
			out["chapter"] = map[string]any{"id": ch.ID, "title": t, "start": ch.Start, "end": ch.End}
			out["wave"] = miniWave(rec, ch.Start, ch.End)
		} else {
			out["wave"] = miniWave(rec, 0, rec.Duration)
		}
		return out
	case "sessie":
		return s.batchCard(r, sc.ID)
	case "vraag":
		// A visitor's question from the public band page (bandquestions.go):
		// only in the band's own channel, only while it is kept.
		q, err := s.st.BandQuestionOf(ctx, ws, sc.ID)
		if err != nil || c.Scope != store.ScopeBand {
			return gone(sc.Kind)
		}
		t, _ := s.st.MemberTier(ctx, m)
		out := map[string]any{"kind": "vraag", "id": q.ID, "title": q.Name, "contact": q.Contact, "period": q.Period, "body": q.Body,
			"at": q.At, "until": q.At + store.BandQuestionKeep, "may_delete": tierMay(t, ruleBeheer)}
		// W34: the band's answer on the visitor's status page and the gig made of it.
		if q.Answer != "" {
			out["answer"], out["answer_at"] = q.Answer, q.AnswerAt
		}
		if q.Event != 0 {
			out["event"], out["day"] = q.Event, q.EventDay
		}
		return out
	}
	return gone(sc.Kind)
}

// sessieHref: a batch's place, its night's page with its group highlighted (UX §4d).
func sessieHref(b store.Batch) string {
	if b.Night == "" {
		return "/opnames/sessie/" + strconv.FormatInt(b.ID, 10)
	}
	return "/opnames/sessie/" + b.Night + "?groep=" + strconv.FormatInt(b.ID, 10)
}

// batchCard: a publish batch ("sessie") as the viewer sees it: its visible
// takes in order with their length and comment count, and what the night was
// (day, event, setlist) from those takes. Nothing about the source.
func (s *server) batchCard(r *http.Request, id int64) map[string]any {
	ctx, m := r.Context(), member(r)
	b, err := s.st.BatchOf(ctx, m.Workspace.ID, m.ID, id)
	if err != nil {
		return gone("sessie")
	}
	out := map[string]any{"kind": "sessie", "id": b.ID, "by": b.UploadedBy, "href": sessieHref(b)}
	var takes []map[string]any
	for i, t := range b.Takes {
		rec, err := s.st.Recording(ctx, m.Workspace.ID, t)
		if err != nil {
			continue
		}
		if i == 0 {
			out["day"], out["part"], out["event_kind"], out["title"] = rec.Day, partLabel[rec.Part], rec.EventKind, rec.SetName
			// The night's photos and videos, only what this viewer may see (media.go).
			n := store.Night{Day: rec.Day, Part: rec.Part, Event: rec.Event}
			if thumbs, count := s.nightThumbs(r, n, 4); count > 0 {
				out["media"], out["media_count"], out["night"] = thumbs, count, n.Key()
			}
		}
		takes = append(takes, map[string]any{"id": rec.ID, "title": rec.Name, "subtitle": rec.Subtitle, "duration": rec.Duration, "comments": s.st.RecCommentCount(ctx, rec.ID)})
	}
	if len(takes) == 0 {
		return gone("sessie")
	}
	out["takes"] = takes
	return out
}

// sharedRecording loads a shared recording if its sharer may still see it and
// the band still does (a source taken back into its uploader's own round stops
// streaming). A chapter item streams only when the recording is a take (the
// audio endpoint serves the whole file; a session's chapter would give away
// the whole session). Items made before only takes could be shared keep
// working when they are a whole recording the band sees.
func (s *server) sharedRecording(ctx context.Context, it store.SpaceItem) (store.Recording, bool) {
	var sharer store.Member
	sharer.Workspace.ID = it.Band
	if err := s.st.DB.QueryRowContext(ctx, `SELECT coalesce(shared_by, 0) FROM space_items WHERE id = ?`, it.ID).Scan(&sharer.ID); err != nil || sharer.ID == 0 {
		return store.Recording{}, false
	}
	if ok, err := s.st.RecordingVisible(ctx, it.Ref, sharer); err != nil || !ok {
		return store.Recording{}, false
	}
	rec, err := s.st.Recording(ctx, it.Band, it.Ref)
	// A track whose kind or eigen-werk tick changed since stops streaming (tracks.go).
	if err != nil || rec.State == "uploading" || rec.Visibility != "band" || (it.Chapter != "" && !rec.Take) || !mayShareTrack(rec, shareSpace) {
		return store.Recording{}, false
	}
	return rec, true
}

// spaceCard: a card in a space, from the shared item only.
func (s *server) spaceCard(r *http.Request, space int64, sc storedCard) map[string]any {
	ctx, m := r.Context(), member(r)
	it, err := s.st.SpaceItem(ctx, m, space, sc.Item)
	if err != nil || it.Kind != sc.Kind {
		return map[string]any{"kind": sc.Kind, "gone": true, "unshared": true}
	}
	base := "/api/spaces/" + strconv.FormatInt(space, 10) + "/items/" + strconv.FormatInt(it.ID, 10)
	out := map[string]any{"kind": it.Kind, "item": it.ID, "space": space, "band": it.BandName, "mine": it.Mine, "view": base}
	switch it.Kind {
	case "song":
		d, err := s.st.Song(ctx, it.Band, it.Ref)
		if err != nil {
			return gone(it.Kind)
		}
		out["title"], out["artist"], out["key"], out["capo"] = d.Title, d.Artist, d.Key, d.Capo
		if it.Mine {
			out["href"] = "/liedjes/" + strconv.FormatInt(d.ID, 10)
		}
	case "setlist":
		sl, err := s.st.Setlist(ctx, it.Band, it.Ref)
		if err != nil {
			return gone(it.Kind)
		}
		out["title"] = sl.Name
		out["songs"] = len(s.setlistSongs(ctx, it.Band, sl))
		if it.Mine {
			out["href"] = "/setlijsten/" + strconv.FormatInt(sl.ID, 10)
		}
	case "event":
		ev, err := s.st.Event(ctx, it.Band, it.Ref)
		if err != nil {
			return gone(it.Kind)
		}
		// Date, time, place and what it is. Never the band's notes.
		out["event_kind"], out["day"], out["part"], out["start"], out["place"] = ev.Kind, ev.Day, partLabel[ev.Part], ev.Start, ev.Place
		if it.Mine { // RSVP only for the owning band
			out["rsvp"], out["answer"], out["answers"], out["id"] = true, s.st.Answer(ctx, m, ev.Day, ev.Part), s.st.Answers(ctx, it.Band, ev.Day, ev.Part), ev.ID
		}
	case "recording":
		rec, ok := s.sharedRecording(ctx, it)
		if !ok {
			return gone(it.Kind)
		}
		// Title and subtitle only: the other band sees nothing else of ours (no pills).
		out["title"], out["day"], out["duration"], out["audio"], out["take"] = rec.Name, rec.Day, rec.Duration, base+"/audio", rec.Take
		if rec.Subtitle != "" {
			out["subtitle"] = rec.Subtitle
		}
		out["wave"] = miniWave(rec, 0, rec.Duration)
		if it.Chapter != "" {
			ch, ok := chapterOf(rec, it.Chapter)
			if !ok {
				return gone(it.Kind)
			}
			out["chapter"] = map[string]any{"id": ch.ID, "title": ch.Title, "start": ch.Start, "end": ch.End}
			out["wave"] = miniWave(rec, ch.Start, ch.End)
		}
	}
	return out
}

type setSong struct {
	Title  string `json:"title"`
	Artist string `json:"artist"`
	Key    string `json:"key"`
}

// setlistSongs: the titles, artists and keys of a setlist's songs (no text).
func (s *server) setlistSongs(ctx context.Context, ws int64, sl store.Setlist) []setSong {
	var b struct {
		Items []struct {
			Song int64 `json:"song"`
		} `json:"items"`
	}
	json.Unmarshal(sl.Body, &b)
	out := []setSong{}
	for _, it := range b.Items {
		if it.Song == 0 {
			continue
		}
		if d, err := s.st.Song(ctx, ws, it.Song); err == nil {
			out = append(out, setSong{d.Title, d.Artist, d.Key})
		}
	}
	return out
}

// songTempo: the "Tempo:" (or "BPM:") header field of a song's text, digits
// only. Only header lines before the first section are read: never lyrics.
func songTempo(body string) int {
	for _, l := range strings.Split(body, "\n") {
		l = strings.TrimSpace(l)
		if strings.HasPrefix(l, "[") {
			break
		}
		k, v, ok := strings.Cut(l, ":")
		if !ok {
			continue
		}
		if k = strings.ToLower(strings.TrimSpace(k)); k != "tempo" && k != "bpm" {
			continue
		}
		n := 0
		for _, r := range strings.TrimSpace(v) {
			if r < '0' || r > '9' {
				break
			}
			n = n*10 + int(r-'0')
			if n > 999 {
				return 0
			}
		}
		if n >= 20 {
			return n
		}
		return 0
	}
	return 0
}

// miniWave: a 48-bar sketch (0..100) of the recording's overview peaks
// between from and to seconds, for a card. Nil without peaks.
func miniWave(rec store.Recording, from, to float64) []int {
	var p []int
	if json.Unmarshal(rec.Peaks, &p) != nil || len(p) < 2 || rec.Duration <= 0 {
		return nil
	}
	a, b := int(from/rec.Duration*float64(len(p))), int(to/rec.Duration*float64(len(p)))
	a, b = max(0, min(a, len(p)-1)), max(0, min(b, len(p)))
	if b-a < 1 {
		return nil
	}
	const bars = 48
	out := make([]int, bars)
	top := 1
	for _, v := range p[a:b] {
		top = max(top, abs(v))
	}
	for i := range out {
		lo, hi := a+i*(b-a)/bars, a+(i+1)*(b-a)/bars
		if hi <= lo {
			hi = lo + 1
		}
		m := 0
		for _, v := range p[lo:min(hi, b)] {
			m = max(m, abs(v))
		}
		out[i] = m * 100 / top
	}
	return out
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

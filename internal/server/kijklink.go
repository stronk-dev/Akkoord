package server

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Kijklinks (I12, E79; DESIGN §7.0b, docs/LIVE.md): an unlisted audience for
// one night or one home stream. A lid of the band (or the host of a personal
// night, or the streamer at home) makes one with a name only the band sees
// and a term; the token is shown once and only its hash is kept. Whoever has
// it watches at /kijken/{token} as a viewer without an account: the player,
// Alleen geluid, the chat read along. It works for every audience except a
// trial, needs no rights tick and has no viewer cap. It ends on its date or
// when revoked; running grants lapse within five minutes.
//
//	GET    /api/live/events/{id}/kijklinks          → {links:[{id,label,by,term,until}]}
//	POST   /api/live/events/{id}/kijklinks          {label, term: night|7d|30d} → 201 {…, path}
//	DELETE /api/live/events/{id}/kijklinks/{ref}    → 204
//	… and the same under /api/live/streams/{id}/kijklinks for a home stream.
const (
	kijkGone = "gone" // revoked or expired: "Deze link werkt niet meer"
	kijkOff  = "off"  // the night was cancelled or Live switched off
	kijkNone = "none" // the night is over without any stream
)

func (s *server) kijkRoutes(mux *http.ServeMux) {
	for _, scope := range []string{"events", "streams"} {
		mux.Handle("GET /api/live/"+scope+"/{id}/kijklinks", s.auth(s.kijkList(scope)))
		mux.Handle("POST /api/live/"+scope+"/{id}/kijklinks", s.auth(s.kijkMake(scope)))
		mux.Handle("DELETE /api/live/"+scope+"/{id}/kijklinks/{ref}", s.auth(s.kijkRevoke(scope)))
	}
}

type kijkJSON struct {
	ID    int64  `json:"id"`
	Label string `json:"label"`
	By    string `json:"by"`
	Term  string `json:"term"`
	Until int64  `json:"until"`
	Path  string `json:"path,omitempty"`
}

// kijkScope: the night or home stream this signed-in person may make links
// for (event, stream), or false. A night: whoever may stream it (a lid of
// the band, the host or co-host of a personal night) while Live is on and
// not Openbaar (that already has its link). A home stream: its streamer,
// not a trial and not Openbaar.
func (s *server) kijkScope(r *http.Request, scope string) (int64, int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, 0, false
	}
	ctx, acct := r.Context(), member(r).Account
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return 0, 0, false
	}
	if scope == "events" {
		e, ok := s.streamHost(ctx, acct, id)
		if !ok || e.State == "geschrapt" {
			return 0, 0, false
		}
		ls, err := s.st.LiveSettings(ctx, id)
		if err != nil || !ls.Enabled || ls.Audience == "public" {
			return 0, 0, false
		}
		return id, 0, true
	}
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.Streamer != acct || b.Event != 0 || b.Trial || b.Audience == "public" {
		return 0, 0, false
	}
	return 0, id, true
}

func kijkOut(k store.Kijklink) kijkJSON {
	return kijkJSON{ID: k.ID, Label: k.Label, By: k.By, Term: k.Term, Until: k.Until}
}

func (s *server) kijkList(scope string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		event, stream, ok := s.kijkScope(r, scope)
		if !ok {
			writeErr(w, 404, "not found")
			return
		}
		list, err := s.st.Kijklinks(r.Context(), event, stream)
		if err != nil {
			serverErr(w, err)
			return
		}
		out := make([]kijkJSON, len(list))
		for i, k := range list {
			out[i] = s.kijkNamed(r.Context(), k)
		}
		writeJSON(w, 200, map[string]any{"links": out})
	}
}

// kijkNamed fills who made the link: their name in the band, else their
// own name; nobody when the account is gone.
func (s *server) kijkNamed(ctx context.Context, k store.Kijklink) kijkJSON {
	if k.By == "" && k.MadeBy != 0 {
		k.By = s.st.PersonName(ctx, k.MadeBy)
	}
	return kijkOut(k)
}

func (s *server) kijkMake(scope string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Label string `json:"label"`
			Term  string `json:"term"`
		}
		if !readJSON(w, r, &in) {
			return
		}
		event, stream, ok := s.kijkScope(r, scope)
		if !ok {
			writeErr(w, 404, "not found")
			return
		}
		label, ok := cleanText(in.Label, 60)
		if in.Term == "" {
			in.Term = "7d"
		}
		if !ok || label == "" || !store.KijkTerms[in.Term] {
			storeErr(w, store.ErrBadChoice)
			return
		}
		k, token, err := s.st.MakeKijklink(r.Context(), store.Kijklink{Event: event, Stream: stream, MadeBy: member(r).Account, Label: label, Term: in.Term})
		if err != nil {
			storeErr(w, err)
			return
		}
		out := s.kijkNamed(r.Context(), k)
		out.Path = "/kijken/" + token
		writeJSON(w, 201, out)
	}
}

func (s *server) kijkRevoke(scope string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		event, stream, ok := s.kijkScope(r, scope)
		ref, err := strconv.ParseInt(r.PathValue("ref"), 10, 64)
		if !ok || err != nil {
			writeErr(w, 404, "not found")
			return
		}
		if err = s.st.RevokeKijklink(r.Context(), event, stream, ref); err != nil {
			storeErr(w, err)
			return
		}
		_ = s.st.ReleaseKijkHolds(r.Context())
		w.WriteHeader(http.StatusNoContent)
	}
}

// kijkStreams: the night's or home stream's started streams, newest first.
func (s *server) kijkStreams(ctx context.Context, k store.Kijklink) []store.LiveStream {
	var ids []int64
	if k.Event != 0 {
		ids, _ = s.st.WatchStreams(ctx, store.WatchLink{Event: k.Event})
	} else {
		ids = []int64{k.Stream}
	}
	var out []store.LiveStream
	for _, id := range ids {
		if b, err := s.st.LiveStream(ctx, id); err == nil && !b.Trial && b.Started > 0 {
			out = append(out, b)
		}
	}
	return out
}

// kijkName: the public name the link shows (the band, or the host of a
// personal night, or the streamer at home) and the night's date and start.
func (s *server) kijkName(ctx context.Context, k store.Kijklink) (title, day, start, part string, band, host int64) {
	if k.Event != 0 {
		if e, err := s.st.SceneEvent(ctx, k.Event); err == nil {
			title, day, start, part, band, host = e.BandName, e.Day, e.Start, e.Part, e.Band, e.HostAccount
			if band == 0 {
				title = s.st.PersonName(ctx, host)
			}
		}
		return
	}
	if b, err := s.st.LiveStream(ctx, k.Stream); err == nil {
		host = b.Streamer
		if card, err := s.st.Card(ctx, b.Streamer); err == nil && card.Name != "" {
			title = card.Name
		} else {
			title = s.st.PersonName(ctx, b.Streamer)
		}
	}
	return title, k.Day, "", "", 0, host
}

// kijkAllowed: a stream still plays (or plays back) for a kijklink holder:
// the streamer may still stream it as set up, nothing about the audience
// beyond that; a signed-in viewer must not be blocked by or block the host.
func (s *server) kijkAllowed(ctx context.Context, c store.FWConfig, b store.LiveStream, acct int64) bool {
	o, err := s.broadcastOptions(ctx, c, b.Streamer, b.Event)
	if err != nil {
		return false
	}
	if b.State == "ended" {
		if !o.Settings.Enabled && b.Event != 0 || !o.permitted(b.LiveSettings) {
			return false
		}
	} else if o.check(b) != nil {
		return false
	}
	if acct != 0 && acct != b.Streamer {
		if s.st.BlockedBy(ctx, b.Streamer, acct) || s.st.BlockedBy(ctx, acct, b.Streamer) || b.Workspace != 0 && s.st.ReleaseBlocked(ctx, b.Workspace, acct) {
			return false
		}
	}
	return true
}

// kijkSource: what a working kijklink plays now: the live stream, else the
// newest recording while the link lasts (never for "na de avond"). It
// stands in for the stream's own public key in publicSource.
func (s *server) kijkSource(ctx context.Context, token string, acct int64) (store.PublicLive, store.FWConfig, bool, bool) {
	var zero store.PublicLive
	k, err := s.st.KijklinkByToken(ctx, token)
	if err != nil {
		return zero, store.FWConfig{}, false, false
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() || !k.Active(s.now().Unix()) {
		return zero, c, false, true
	}
	title, day, _, _, band, _ := s.kijkName(ctx, k)
	streams := s.kijkStreams(ctx, k)
	for _, b := range streams {
		if b.State == "live" && b.Object.State == "ready" && s.kijkAllowed(ctx, c, b, acct) {
			return store.PublicLive{Key: token, Title: title, Date: day, Event: b.Event, Stream: b.ID, Workspace: band, Owner: b.Streamer,
				Parts: 1, Started: b.Started, Record: b.Record}, c, true, true
		}
	}
	if k.Term == "night" {
		return zero, c, false, true
	}
	for _, b := range streams {
		if b.State != "ended" || !b.Record || !s.kijkAllowed(ctx, c, b, acct) {
			continue
		}
		parts, err := s.st.BroadcastParts(ctx, b.ID)
		if err != nil {
			continue
		}
		n := 0
		for _, p := range parts {
			if p.State == "ready" {
				n++
			}
		}
		if n > 0 {
			return store.PublicLive{Key: token, Title: title, Date: day, Event: b.Event, Stream: b.ID, Workspace: band, Owner: b.Streamer,
				Replay: true, Parts: n, Started: b.Started, Stopped: b.Stopped, Until: k.Until, Record: true}, c, true, true
		}
	}
	return zero, c, false, true
}

// resolveKijk: what a kijklink shows when nothing plays: Komend before the
// night, Afgelopen after a stream, "geen uitzending" after a night without
// one, "niet uitgezonden" when the night was cancelled or Live went off, and
// "werkt niet meer" once revoked or expired. ok is false for an unknown token.
func (s *server) resolveKijk(r *http.Request, token string) (watchResolved, bool) {
	ctx := r.Context()
	k, err := s.st.KijklinkByToken(ctx, token)
	if err != nil || s.publicOff {
		return watchResolved{}, false
	}
	v := watchResolved{Kijk: &k}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return v, false
	}
	now := s.now()
	if !k.Active(now.Unix()) {
		v.State = kijkGone
		return v, true
	}
	title, day, start, part, band, host := s.kijkName(ctx, k)
	v.Title, v.Band, v.Host = title, band, host
	if k.Event != 0 {
		e, err := s.st.SceneEvent(ctx, k.Event)
		ls, lerr := s.st.LiveSettings(ctx, k.Event)
		if err != nil || lerr != nil || e.State == "geschrapt" || !ls.Enabled {
			v.State = kijkOff
			return v, true
		}
	}
	streams := s.kijkStreams(ctx, k)
	for _, b := range streams {
		if b.State != "ended" {
			// Live but not playable now (reconnecting): the poster waits.
			break
		}
		v.State = watchEnded
		return v, true
	}
	// Before the night, or on it: Komend with its countdown until 06:00
	// the next morning; after that the night had no stream.
	if k.Event != 0 {
		d, err := time.ParseInLocation("2006-01-02", day, time.Local)
		if err == nil && now.Before(d.AddDate(0, 0, 1).Add(6*time.Hour)) {
			v.State = watchUpcoming
			v.Row = publicLiveRow{Upcoming: true, Event: k.Event, Key: token, Band: band, Host: host, Title: title, Date: day, Start: start, Part: part, ServerNow: now.UnixMilli()}
			if start != "" {
				if at, err := time.ParseInLocation("2006-01-02 15:04", day+" "+start, time.Local); err == nil {
					v.Row.Scheduled = at.UnixMilli()
				}
			}
			return v, true
		}
		v.State = kijkNone
		return v, true
	}
	// A home stream: the link was made on the stream, which has not begun
	// (or is reconnecting); the poster waits for it.
	v.State = watchUpcoming
	v.Row = publicLiveRow{Upcoming: true, Key: token, Host: host, Title: title, Date: day, ServerNow: now.UnixMilli()}
	return v, true
}

// kijkPreview: the line a chat app shows for the link: the public name,
// "live" and the night's date and start, nothing else (no venue, setlist or
// names), in the page's language.
func kijkPreview(v *watchView, res watchResolved) {
	if res.State == kijkGone || res.Title == "" {
		v.Title = v.Labels["kijkGone"]
		v.Desc = v.Labels["kijkCard"]
		return
	}
	when := res.Kijk.Day
	if d, err := time.ParseInLocation("2006-01-02", res.Kijk.Day, time.Local); err == nil {
		when = shortDate(v.Lang, d)
	}
	if res.Row.Start != "" {
		when += ", " + res.Row.Start
	}
	v.Title = strings.ReplaceAll(v.Labels["kijkTitle"], "{name}", res.Title) + " · " + when
	v.Desc = v.Labels["kijkCard"]
}

// shortDate: "za 14 feb" in the page's language, without the year.
func shortDate(lang string, d time.Time) string {
	days := map[string][7]string{
		"nl": {"zo", "ma", "di", "wo", "do", "vr", "za"},
		"en": {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"},
		"de": {"So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."},
		"fr": {"dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."},
	}
	months := map[string][12]string{
		"nl": {"jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"},
		"en": {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"},
		"de": {"Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."},
		"fr": {"janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."},
	}
	if _, ok := days[lang]; !ok {
		lang = "nl"
	}
	day := strconv.Itoa(d.Day())
	if lang == "en" {
		return days[lang][d.Weekday()] + " " + day + " " + months[lang][d.Month()-1]
	}
	if lang == "de" {
		day += "."
	}
	return days[lang][d.Weekday()] + " " + day + " " + months[lang][d.Month()-1]
}

// kijkICS: "Zet in mijn agenda" on a kijklink's poster: one entry with the
// public name and the start, the link as its URL; no venue or notes.
func (s *server) kijkICS(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	res, ok := s.resolveKijk(r, key)
	if !ok || res.State != watchUpcoming || res.Row.Date == "" {
		http.NotFound(w, r)
		return
	}
	acct, _ := s.publicViewer(r)
	labels := watchLabels()[s.watchLanguage(r, acct)]
	link := s.baseURL(r) + "/kijken/" + key
	var b strings.Builder
	add := func(l string) { b.WriteString(fold(l)) }
	add("BEGIN:VCALENDAR")
	add("VERSION:2.0")
	add("PRODID:-//Akkoord//Kijklink//NL")
	add("CALSCALE:GREGORIAN")
	add("METHOD:PUBLISH")
	add("BEGIN:VEVENT")
	add(fmt.Sprintf("UID:kijklink-%d@%s", res.Kijk.ID, icsText(r.Host)))
	add("DTSTAMP:" + time.Unix(res.Kijk.Created, 0).UTC().Format("20060102T150405Z"))
	if start, err := time.Parse("2006-01-02 15:04", res.Row.Date+" "+res.Row.Start); err == nil {
		add("DTSTART:" + start.Format("20060102T150405"))
		add("DURATION:PT2H")
	} else if d, err := time.Parse("2006-01-02", res.Row.Date); err == nil {
		add("DTSTART;VALUE=DATE:" + d.Format("20060102"))
		add("DTEND;VALUE=DATE:" + d.AddDate(0, 0, 1).Format("20060102"))
	}
	add("SUMMARY:" + icsText(strings.ReplaceAll(labels["kijkTitle"], "{name}", res.Title)))
	add("DESCRIPTION:" + icsText(link))
	add("URL:" + link)
	add("END:VEVENT")
	add("END:VCALENDAR")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="kijklink.ics"`)
	w.Write([]byte(b.String()))
}

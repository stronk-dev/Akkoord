package server

import (
	"context"
	"encoding/hex"
	"net/http"
	"strconv"
	"sync"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One watch link per night and per musician card (P0-32). It stays the
// same before, during and after: the page shows Komend, Nu live, Afgelopen
// or Terugkijken by what the visitor may see now. Audience rules are those
// of the stream: a public stream plays here for anyone, a stream for the
// band or its aanhang opens the signed-in player for whoever belongs to it.
const (
	watchUpcoming = "upcoming" // Komend: the night has Live on and has not started
	watchLive     = "live"     // Nu live
	watchReplay   = "replay"   // Terugkijken
	watchEnded    = "ended"    // Afgelopen: over, nothing to watch back
	watchIdle     = "idle"     // a card that is not live now
	watchPrivate  = "private"  // not public; signing in may help
)

type watchResolved struct {
	State  string
	Row    publicLiveRow // live, replay: the stream's public row; upcoming: the plan
	Stream string        // live, replay: the stream's own public key
	App    string        // live for a signed-in viewer of a non-public stream: the app's player
	Link   store.WatchLink
	Title  string // ended, idle: the public name (band, host or card), or ""
	Band   int64
	Host   int64
	Latest int64           // ended: the newest stream of the night, for its release
	Kijk   *store.Kijklink // the page is a kijklink (E79)
}

func validWatchKey(key string) bool {
	if len(key) != 32 {
		return false
	}
	_, err := hex.DecodeString(key)
	return err == nil
}

// resolveWatch: what the watch link shows to this viewer right now.
func (s *server) resolveWatch(r *http.Request, l store.WatchLink) (watchResolved, bool) {
	ctx := r.Context()
	v := watchResolved{Link: l}
	acct, valid := s.publicViewer(r)
	if !valid || s.publicOff {
		return v, false
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return v, false
	}
	ids, err := s.st.WatchStreams(ctx, l)
	if err != nil {
		return v, false
	}
	// A night hosted by a person: Volgen follows the host's card, also
	// while a co-host streams it.
	var host int64
	if l.Event != 0 {
		if e, err := s.st.SceneEvent(ctx, l.Event); err == nil && e.Band == 0 {
			host = e.HostAccount
		}
	}
	defer func() {
		if host != 0 && v.Row.Band == 0 && v.Row.Host != host {
			v.Row.Host = host
		}
	}()
	// Nu live: a public stream plays on this page; any other stream the
	// signed-in viewer may watch opens in the app.
	for _, id := range ids {
		if key := s.st.StreamPublicKey(ctx, id); key != "" {
			if row, ok := s.publicLiveFor(r, key); ok && !row.Replay {
				v.State, v.Row, v.Stream = watchLive, row, key
				return v, true
			}
		}
	}
	if acct != 0 {
		for _, id := range ids {
			if b, err := s.st.LiveStream(ctx, id); err == nil && s.mayWatch(ctx, c, b, acct) {
				v.State, v.App = watchLive, "/live/"+strconv.FormatInt(id, 10)
				return v, true
			}
		}
	}
	if l.Event != 0 {
		if plans := s.watchPlansFor(ctx, store.SceneLiveScope{Event: l.Event}, acct, acct != 0); len(plans) == 1 {
			v.State, v.Row = watchUpcoming, plans[0]
			return v, true
		}
	}
	for _, id := range ids {
		if key := s.st.StreamPublicKey(ctx, id); key != "" {
			if row, ok := s.publicLiveFor(r, key); ok && row.Replay {
				v.State, v.Row, v.Stream = watchReplay, row, key
				return v, true
			}
		}
	}
	if len(ids) > 0 {
		v.Latest = ids[0]
	}
	if l.Event != 0 {
		e, err := s.st.SceneEvent(ctx, l.Event)
		ls, lerr := s.st.LiveSettings(ctx, l.Event)
		if err != nil || lerr != nil || !ls.Enabled || e.State == "geschrapt" {
			return v, false
		}
		v.Band, v.Host = e.Band, e.HostAccount
		if ls.Audience == "public" && s.st.PublicLiveEvent(ctx, l.Event) && !s.st.PublicAgendaOff(ctx) {
			v.State, v.Title = watchEnded, e.BandName
			return v, true
		}
		if acct == 0 {
			// A night for the band or its aanhang asks to sign in; a public
			// night taken off the agenda is simply gone.
			v.State = watchPrivate
			return v, ls.Audience != "public"
		}
		if s.broadcastAudience(ctx, store.LiveStream{LiveSettings: ls, Workspace: e.Band, Streamer: e.HostAccount, Event: l.Event}, acct) {
			v.State, v.Title = watchEnded, e.BandName
			return v, true
		}
		return v, false
	}
	card, err := s.st.Card(ctx, l.Account)
	if err != nil || !card.On {
		return v, false
	}
	v.Host, v.State = l.Account, watchIdle
	// Before going live the preview names the musician as their public
	// page does (P0-35); signed in, whoever may see the card reads its name.
	if v.Title = s.publicCardName(ctx, l.Account); v.Title == "" && acct != 0 && s.st.CardChannelVisible(ctx, acct, l.Account) {
		v.Title = card.Name
	}
	return v, true
}

// watchStatus: the poster and the idle page ask whether to reload.
func (s *server) watchLinkStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	key := r.PathValue("key")
	if !validWatchKey(key) {
		writeErr(w, 404, "not found")
		return
	}
	l, err := s.st.WatchLinkByKey(r.Context(), key)
	if err != nil {
		// A kijklink: live or replay plays; otherwise its still state.
		state := ""
		if row, ok := s.publicLiveFor(r, key); ok {
			state = watchLive
			if row.Replay {
				state = watchReplay
			}
		} else if v, ok := s.resolveKijk(r, key); ok {
			state = v.State
		}
		if state == "" {
			writeErr(w, 404, "not found")
			return
		}
		writeJSON(w, 200, map[string]any{"state": state, "path": "/kijken/" + key})
		return
	}
	v, ok := s.resolveWatch(r, l)
	if !ok {
		writeErr(w, 404, "not found")
		return
	}
	path := "/kijken/" + key
	if v.App != "" {
		path = v.App
	}
	writeJSON(w, 200, map[string]any{"state": v.State, "path": path})
}

// The preview card: T69's landscape card around the band's published
// logo, or the plain card. Nothing that the public band page does not show.
type watchCards struct {
	sync.Mutex
	items map[string][]byte
}

func (s *server) watchPreview(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	ctx := r.Context()
	var band int64
	if validWatchKey(key) {
		if l, err := s.st.WatchLinkByKey(ctx, key); err == nil && l.Event != 0 {
			if e, err := s.st.SceneEvent(ctx, l.Event); err == nil {
				band = e.Band
			}
		} else if k, kerr := s.st.KijklinkByToken(ctx, key); kerr == nil {
			if k.Event != 0 && k.Active(s.now().Unix()) {
				if e, err := s.st.SceneEvent(ctx, k.Event); err == nil {
					band = e.Band
				}
			}
		} else if err != nil {
			if rows, err := s.st.PublicLive(ctx, 0, 0, key, !s.st.PublicAgendaOff(ctx)); err == nil && len(rows) == 1 {
				band = rows[0].Workspace
			}
		}
	}
	var logo []byte
	id := "plain"
	if band != 0 {
		if p, err := s.st.BandPageOf(ctx, band); err == nil && p.Public.On && p.Public.Logo {
			if _, b, version, err := s.st.BandLogo(ctx, band); err == nil && len(b) > 0 {
				logo, id = b, strconv.FormatInt(band, 10)+"/"+strconv.FormatInt(version, 10)
			}
		}
	}
	cache := &s.watchCards
	cache.Lock()
	data := cache.items[id]
	cache.Unlock()
	if data == nil {
		data = releaseCardJPEG(logo)
		cache.Lock()
		if cache.items == nil || len(cache.items) >= 24 {
			cache.items = make(map[string][]byte)
		}
		cache.items[id] = data
		cache.Unlock()
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "public, max-age=600")
	w.Write(data)
}

// The night's or card's watch link for a signed-in person who may see the
// stream or the night's Live block ("" when Live was never switched on).
func (s *server) nightWatchPath(ctx context.Context, event int64) string {
	if key := s.st.NightWatchKey(ctx, event); key != "" {
		return "/kijken/" + key
	}
	return ""
}

func (s *server) cardWatchPath(ctx context.Context, acct int64) string {
	if key := s.st.CardWatchKey(ctx, acct); key != "" {
		return "/kijken/" + key
	}
	return ""
}

// watchCard: the link preview a chat app shows (og and twitter tags): the
// public name and the state, T69's card image. A private night shows none.
func (s *server) watchCard(r *http.Request, v *watchView, res watchResolved) {
	base := s.baseURL(r)
	path := v.Key
	if v.Link != "" {
		path = v.Link
	}
	v.URL, v.Image = base+"/kijken/"+path, base+"/kijken/kaart/"+path
	label := v.Labels["live"]
	switch {
	case v.Row.Upcoming:
		label = v.Labels["soon"]
	case v.Row.Replay:
		label = v.Labels["replay"]
	case res.State == watchEnded:
		label = v.Labels["ended"]
	case res.State == watchIdle:
		label = v.Labels["notLive"]
	case res.State == watchPrivate:
		label = v.Labels["video"]
	}
	name := v.Row.Title
	if res.State == watchEnded || res.State == watchIdle {
		name = res.Title
	}
	v.Title = label
	if res.State == watchEnded || res.State == watchIdle {
		v.Name = name
	}
	if name != "" && res.State != watchPrivate {
		v.Title = name + " · " + label
	}
	v.Desc = label + " · " + v.Labels["card"]
}

// watchNext: after the night, where to go: the public band or musician page,
// and a public release made from the stream.
func (s *server) watchNext(ctx context.Context, v *watchView, res watchResolved) {
	if res.Band != 0 {
		if p, err := s.st.BandPageOf(ctx, res.Band); err == nil && p.Public.On && p.Public.Slug != "" {
			v.Page, v.PageLabel = "/p/"+p.Public.Slug, v.Labels["bandPage"]
			if res.Latest != 0 {
				if ids, err := s.st.StreamReleases(ctx, res.Latest); err == nil {
					for _, id := range ids {
						if _, ok := s.publicRelease(ctx, res.Band, id); ok {
							v.Release = v.Page + "/r/" + strconv.FormatInt(id, 10)
							break
						}
					}
				}
			}
		}
		return
	}
	if res.Host == 0 {
		return
	}
	if p := s.st.CardPage(ctx, res.Host); p.On && p.Slug != "" {
		if _, _, _, ok := s.publicMusician(ctx, p.Slug); ok {
			v.Page, v.PageLabel = "/muzikant/"+p.Slug, v.Labels["musicianPage"]
			if res.Latest != 0 {
				if ids, err := s.st.StreamReleases(ctx, res.Latest); err == nil {
					for _, id := range ids {
						if _, ok := s.musicianRelease(ctx, res.Host, id); ok {
							v.Release = v.Page + "/r/" + strconv.FormatInt(id, 10)
							break
						}
					}
				}
			}
		}
	}
}

// watchAlias: the API under a watch link answers for the stream it shows
// now (live or replay); any other key is returned unchanged.
func (s *server) watchAlias(r *http.Request, key string) string {
	if !validWatchKey(key) {
		return key
	}
	l, err := s.st.WatchLinkByKey(r.Context(), key)
	if err != nil {
		return key
	}
	if v, ok := s.resolveWatch(r, l); ok && v.Stream != "" {
		return v.Stream
	}
	return key
}

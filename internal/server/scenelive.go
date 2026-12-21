package server

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type liveSceneItem struct {
	ID        int64  `json:"id"`
	Band      int64  `json:"band,omitempty"`
	Card      int64  `json:"card,omitempty"`
	Event     int64  `json:"event,omitempty"`
	Title     string `json:"title"`
	Followed  bool   `json:"followed"`
	CanFollow bool   `json:"can_follow"`
	Day       string `json:"day,omitempty"`
	Part      string `json:"part,omitempty"`
	Start     string `json:"start,omitempty"`
	Started   int64  `json:"started,omitempty"`
	Until     int64  `json:"until,omitempty"`
	Seconds   int64  `json:"seconds,omitempty"`
	Path      string `json:"path,omitempty"`
	Release   int64  `json:"release,omitempty"`
	Audio     bool   `json:"audio,omitempty"`
}

type liveSceneList struct {
	Live     []liveSceneItem `json:"live"`
	Upcoming []liveSceneItem `json:"upcoming"`
	Earlier  []liveSceneItem `json:"earlier"`
}

// One list serves the listening room, calendar and owner pages. This
// endpoint never asks an edge for a viewer count, URL or tracking token.
func (s *server) sceneLive(w http.ResponseWriter, r *http.Request) {
	var scope store.SceneLiveScope
	q := r.URL.Query()
	for name, dest := range map[string]*int64{"band": &scope.Band, "card": &scope.Card, "event": &scope.Event} {
		if !q.Has(name) {
			continue
		}
		n, err := strconv.ParseInt(q.Get(name), 10, 64)
		if err != nil || n <= 0 || len(q[name]) != 1 || scope != (store.SceneLiveScope{}) {
			writeErr(w, 400, "invalid scope")
			return
		}
		*dest = n
	}
	if q.Has("now") {
		if q.Get("now") != "1" || len(q["now"]) != 1 {
			writeErr(w, 400, "invalid scope")
			return
		}
		scope.Now = true
	}
	ctx, viewer := r.Context(), member(r)
	c, err := s.st.Frameworks(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	list, err := s.st.SceneBroadcasts(ctx, scope)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := liveSceneList{Live: []liveSceneItem{}, Upcoming: []liveSceneItem{}, Earlier: []liveSceneItem{}}
	if len(list) == 0 {
		writeJSON(w, 200, out)
		return
	}
	bands, err := s.st.Follows(ctx, viewer.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	cards, err := s.st.CardFollows(ctx, viewer.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	tiers, err := s.st.AccountTiers(ctx, viewer.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, v := range list {
		i := liveSceneItem{ID: v.ID, Title: v.Title, Event: v.Event, Band: v.Band, Card: v.Card, Day: v.Day, Part: v.Part, Start: v.Start, Started: v.Started, Until: v.Until}
		if v.Card != 0 {
			if !s.st.CardChannelVisible(ctx, viewer.Account, v.Host) {
				continue
			}
			i.Followed, i.CanFollow = cards[v.Host], v.Host != viewer.Account
		} else if v.Band != 0 {
			i.Followed, i.CanFollow = bands[v.Band], !store.Full(tiers[v.Band])
		}
		if i.Day == "" && i.Started > 0 {
			i.Day = time.Unix(i.Started, 0).Format(time.DateOnly)
		}
		switch v.State {
		case "upcoming":
			if c.Ready() && s.upcomingLive(ctx, c, v, viewer.Account) {
				if v.Public && v.Band != 0 {
					i.Path = "/kijken/agenda/" + strconv.FormatInt(v.Event, 10)
				}
				out.Upcoming = append(out.Upcoming, i)
			}
		case "live", "interrupted":
			if !c.Ready() {
				continue
			}
			b, err := s.st.LiveStream(ctx, v.ID)
			if err != nil || b.Trial || !s.mayWatch(ctx, c, b, viewer.Account) {
				continue
			}
			i.Path = "/live/" + strconv.FormatInt(v.ID, 10)
			out.Live = append(out.Live, i)
		case "ended":
			if source, _, ok := s.publicSource(ctx, v.Key, viewer.Account); ok && source.Stream == v.ID && source.Replay {
				i.Path = "/kijken/" + v.Key
			} else if !s.sceneLiveSound(ctx, c, viewer, v, tiers, &i) {
				continue
			}
			i.Seconds = max(v.Stopped-v.Started, 0)
			out.Earlier = append(out.Earlier, i)
		}
	}
	sort.SliceStable(out.Live, func(i, j int) bool { return out.Live[i].Followed && !out.Live[j].Followed })
	writeJSON(w, 200, out)
}

// Event settings announce a planned broadcast, never a private preview.
// Check the current host and audience without requiring today's start window.
func (s *server) upcomingLive(ctx context.Context, c store.FWConfig, v store.SceneBroadcast, acct int64) bool {
	o, err := s.broadcastOptions(ctx, c, v.Host, v.Event)
	if err != nil || !o.Settings.Enabled || !o.permitted(o.Settings) || o.Budget.Hours > 0 && o.Budget.Seconds >= o.Budget.Hours*3600 || o.Settings.Record && o.Budget.Check(0) != nil {
		return false
	}
	return s.broadcastAudience(ctx, store.LiveStream{LiveSettings: o.Settings, Workspace: v.Band, Streamer: v.Host, Event: v.Event}, acct)
}

// Only an independently released listening copy may replace an unavailable
// public player. Check both the replay term and the release's own audience.
func (s *server) sceneLiveSound(ctx context.Context, c store.FWConfig, m store.Member, v store.SceneBroadcast, tiers map[int64]string, i *liveSceneItem) bool {
	if s.publicOff {
		return false
	}
	b, err := s.st.LiveStream(ctx, v.ID)
	if err != nil || b.Trial || !b.Rights || !b.Record || b.State != "ended" || b.Audience != "public" || b.Replay == "none" || b.Replay == "30d" && b.ReplayUntil <= time.Now().Unix() {
		return false
	}
	o, err := s.broadcastOptions(ctx, c, b.Streamer, b.Event)
	if err != nil || !o.Settings.Enabled || b.Event != 0 && o.Settings.Audience != "public" || !o.permitted(b.LiveSettings) || !s.broadcastAudience(ctx, b, m.Account) {
		return false
	}
	ids, err := s.st.StreamReleases(ctx, v.ID)
	if err != nil {
		return false
	}
	for _, id := range ids {
		x, err := s.st.ReleaseByID(ctx, id)
		if err != nil || x.ReleaseAt != 0 || x.Band != v.Band || v.Card != 0 && x.Account != v.Host || !s.st.ReleaseShownTo(ctx, m.Account, tiers[x.Band], x) {
			continue
		}
		if x.MediaID != 0 {
			video, sound, err := s.videoSource(ctx, x)
			if err != nil || sound.Size <= 0 || video.SourceStream != v.ID || video.SourceMoment != 0 {
				continue
			}
		}
		i.Release, i.Audio = id, true
		if v.Card != 0 {
			i.Path = "/scene/muzikanten/" + strconv.FormatInt(v.Card, 10)
		} else {
			i.Path = "/scene/bands/" + strconv.FormatInt(v.Band, 10)
		}
		i.Path += "/r/" + strconv.FormatInt(id, 10)
		return true
	}
	return false
}

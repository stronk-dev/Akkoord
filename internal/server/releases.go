package server

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/image/draw"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Releases (DESIGN §7.0.5): a lid turns one of the band's published takes
// into a release with its own page: a title, a cover, a note, a day and an
// audience. The rule of who sees it is store.ReleaseVisible; anything a
// viewer may not see is a 404, the same as an unknown id.
//
//	GET  /api/band/releases               the band's releases, withdrawn ones too (lids)
//	POST /api/band/releases               {recording or media_id, title?, note?, day?, audience, download?, replies?, own_work?, cover?}
//	PUT  /api/band/releases/{id}          the same fields; {state: "withdrawn"} = Intrekken
//	PUT  /api/band/releases/{id}/cover    an image body (JPEG, PNG, WebP, ≤ 2 MB), or {cover: none|logo}
//	GET  /api/directory/{id}/channel      a band's releases the viewer may see, newest first
//	GET  /api/releases/{id}               one release page
//	GET  /api/releases/{id}/audio         the take (Range, no-store)
//	GET  /api/releases/{id}/cover         the cover image or the band's logo
//	GET  /api/releases/{id}/download      the take as a file, only while download and eigen werk
//
// Never on a release: song text, chords, scat, setlist, session, other
// takes, member names, the uploader, play or follower numbers. The note is
// refused when it quotes a line of the take's song (lyricsGuard).

func (s *server) releaseRoutes(mux *http.ServeMux) {
	s.releaseDraftRoutes(mux)
	mux.Handle("GET /api/releases/{id}/upcoming", s.auth(s.upcomingRelease))
	mux.Handle("GET /api/releases/{id}/upcoming/cover", s.auth(s.upcomingCover))
	mux.Handle("PUT /api/releases/{id}/reminder", s.auth(s.setReminder))
	mux.Handle("GET /api/me/releases/public-page", s.auth(s.getReleasePage))
	mux.Handle("GET /api/band/releases/public-page", s.auth(s.getReleasePage))
	mux.Handle("GET /api/releases/{id}/comments", s.auth(s.releaseComments))
	mux.Handle("POST /api/releases/{id}/comments", s.auth(s.releaseComments))
	mux.Handle("PUT /api/releases/{id}/comments/{msg}", s.auth(s.releaseComments))
	mux.Handle("DELETE /api/releases/{id}/comments/{msg}", s.auth(s.releaseComments))
	mux.Handle("GET /api/band/releases/prefill/{id}", s.auth(s.releaseSuggestions))
	mux.Handle("GET /api/me/releases/prefill", s.auth(s.releaseSuggestions))
	mux.Handle("PUT /api/releases/{id}/credit", s.auth(s.answerCredit))
	mux.Handle("GET /api/band/releases", s.auth(s.bandReleases))
	mux.Handle("POST /api/band/releases", s.auth(s.postRelease))
	mux.Handle("PUT /api/band/releases/{id}", s.auth(s.putRelease))
	mux.Handle("PUT /api/band/releases/{id}/cover", s.auth(s.putReleaseCover))
	mux.Handle("GET /api/directory/{id}/channel", s.auth(s.bandChannel))
	mux.Handle("GET /api/releases/{id}", s.auth(s.getRelease))
	mux.Handle("GET /api/releases/{id}/video", s.auth(s.releaseVideo))
	mux.Handle("GET /api/releases/{id}/play", s.auth(s.releaseVideoPlay))
	mux.Handle("GET /api/releases/{id}/audio", s.auth(s.releaseAudio))
	mux.Handle("GET /api/releases/{id}/cover", s.auth(s.releaseCoverImage))
	mux.Handle("GET /api/releases/{id}/download", s.auth(s.releaseDownload))
	s.followRoutes(mux) // following.go
	// The band's own numbers (numbers.go).
	s.numbersRoutes(mux)
	s.cardPublishRoutes(mux)
	s.musicianQuestionRoutes(mux) // Vraag deze muzikant: the musician reads and removes (musicianquestion.go)
	s.listenRoutes(mux)
}

const (
	releaseTitleMax = 80
	releaseNoteMax  = 1000
	coverPx         = 1200
)

// releaseView is a release as a viewer sees it. The lid fields are only
// filled for the band's own lids.
type releaseView struct {
	Announce   *bool          `json:"announce,omitempty"`
	Listeners  *releaseCounts `json:"listeners,omitempty"`
	ToldCount  *int           `json:"told_count,omitempty"`
	ToldAt     int64          `json:"told_at,omitempty"`
	ReleasedAt int64          `json:"released_at,omitempty"`
	// The owner's own count (numbers.go, E83): people who listened, since
	// listen_since (unix ms) when counting began after the release.
	Listened         *int   `json:"listened,omitempty"`
	ListenSince      int64  `json:"listen_since,omitempty"`
	IncludeFollowers bool   `json:"include_followers,omitempty"`
	Work             string `json:"work"`
	SongID           int64  `json:"song_id,omitempty"`
	Makers           string `json:"makers,omitempty"`
	VideoLocked      bool   `json:"video_locked,omitempty"`
	MediaID          int64  `json:"media_id,omitempty"`
	Video            string `json:"video,omitempty"`
	LowVideo         string `json:"low_video,omitempty"`
	Premiere         bool   `json:"premiere,omitempty"`
	PremiereStart    int64  `json:"premiere_start,omitempty"`
	PremiereUntil    int64  `json:"premiere_until,omitempty"`
	ServerNow        int64  `json:"server_now,omitempty"`
	CommentMode      string `json:"comment_mode,omitempty"`

	ReleaseAt     int64            `json:"release_at,omitempty"`
	Recs          []store.Rec      `json:"recs,omitempty"`
	Recommendable bool             `json:"recommendable,omitempty"`
	RecOwners     []store.RecOwner `json:"rec_owners,omitempty"`

	CoverOnly bool                  `json:"cover_only,omitempty"`
	Wave      string                `json:"wave,omitempty"`
	Credits   []store.ReleaseCredit `json:"credits,omitempty"`
	Links     []store.ReleaseLink   `json:"links,omitempty"`
	Kind      string                `json:"kind"`
	Saved     bool                  `json:"saved,omitempty"`
	Card      int64                 `json:"card,omitempty"`
	ID        int64                 `json:"id"`
	Band      int64                 `json:"band"`
	BandName  string                `json:"band_name"`
	Title     string                `json:"title"`
	Note      string                `json:"note,omitempty"`
	Day       string                `json:"day"`
	Cover     string                `json:"cover"`               // none | logo | image
	CoverURL  string                `json:"cover_url,omitempty"` // when there is a picture to show
	Audio     string                `json:"audio,omitempty"`
	Download  string                `json:"download,omitempty"`
	Duration  float64               `json:"duration,omitempty"`
	Audience  string                `json:"audience"`          // who it reaches now
	Updated   bool                  `json:"updated,omitempty"` // the take was re-cut since: "Bijgewerkt"
	Page      string                `json:"page"`              // the app path of its page
	Mine      bool                  `json:"mine,omitempty"`    // a lid of the band: may edit and withdraw
	// Public: the page for people without an account (/p/{slug}/r/{id}),
	// while the release is public now and the band's public page is on.
	Public string `json:"public_url,omitempty"`
	// For the band's lids (Band → Profiel → Releases).
	Recording int64  `json:"recording,omitempty"`
	TakeName  string `json:"take_name,omitempty"`
	Chosen    string `json:"chosen,omitempty"` // the audience the band chose (Audience may be narrower)
	OwnWork   bool   `json:"own_work,omitempty"`
	AllowDown bool   `json:"allow_download,omitempty"`
	Replies   string `json:"replies,omitempty"`
	State     string `json:"state,omitempty"`
	Hidden    bool   `json:"hidden,omitempty"` // hidden by a moderator
	Gone      bool   `json:"take_gone,omitempty"`
	// Followed: on the release page for someone outside the band, whether
	// they follow it (Volgen); absent for the band's own members.
	Followed *bool  `json:"followed,omitempty"`
	Post     string `json:"post,omitempty"` // the announcing post's page, right after Uitbrengen
}

// releaseCtx is one release with what the rules need.
type releaseCtx struct {
	videoEditor bool
	video       store.Media
	take        store.CardRecording
	card        store.MusicianCard
	x           store.Release
	rec         store.Recording
	recOK       bool // the take is still a recording of the band
	own         bool // the take's eigen werk tick now
	aud         string
	tier        string // the viewer's tier in the band
	inAudience  bool
}

func (c releaseCtx) live() bool { return c.x.State == "live" && !c.x.ModHidden && c.recOK }

func (c releaseCtx) visible() bool {
	return c.live() && (c.x.ReleaseAt == 0 || c.tier == store.TierLid) && c.inAudience
}

// loadRelease reads release id for the request's account. A release whose
// take left the band is withdrawn on the way (the take follows).
func (s *server) loadRelease(ctx context.Context, m store.Member, id int64) (releaseCtx, error) {
	x, err := s.st.ReleaseByID(ctx, id)
	if err != nil {
		return releaseCtx{}, err
	}
	return s.releaseContext(ctx, m, x, nil)
}

func (s *server) releaseContext(ctx context.Context, m store.Member, x store.Release, tiers map[int64]string) (releaseCtx, error) {
	c := releaseCtx{x: x, videoEditor: x.Account != 0 && x.Account == m.Account || x.Band != 0 && m.Workspace.ID == x.Band && m.ID != 0 && m.ID == x.CreatedBy}
	if x.Account != 0 {
		c.card, _ = s.st.Card(ctx, x.Account)
		if x.MediaID != 0 {
			s.loadReleaseVideo(ctx, &c)
		} else {
			c.take, _ = s.st.CardRecording(ctx, x.CardRecording)
		}
		c.own, c.aud = x.OwnWork, x.Audience
		c.inAudience = true
		c.recOK = (x.MediaID == 0 || c.recOK) && s.st.ReleaseShownTo(ctx, m.Account, "", x)
		if m.Account == x.Account {
			c.tier = store.TierLid
		}
		return c, nil
	}
	if x.MediaID != 0 {
		s.loadReleaseVideo(ctx, &c)
	} else if x.Recording != 0 {
		if rec, err := s.st.Recording(ctx, x.Band, x.Recording); err == nil && rec.ReleaseSource() {
			c.rec, c.recOK = rec, true
		}
	}
	if !c.recOK && x.MediaID == 0 && x.State == "live" {
		if err := s.withdrawRelease(ctx, x.ID); err != nil {
			return c, err
		}
		c.x.State = "withdrawn"
	}
	if x.MediaID == 0 {
		c.own = c.recOK && s.st.ReleaseOwnWork(ctx, x, c.rec)
	}
	c.aud = store.EffectiveAudience(x.Audience, c.own, s.st.ReleaseCoversOn(ctx))
	if tiers == nil {
		var err error
		if tiers, err = s.st.AccountTiers(ctx, m.Account); err != nil {
			return c, err
		}
	}
	c.tier = tiers[x.Band]
	c.inAudience = s.st.ReleaseInAudience(ctx, m.Account, c.tier, x, c.own)
	return c, nil
}

// view builds what the viewer sees of c.
func (s *server) releaseOut(ctx context.Context, c releaseCtx, bandName string) releaseView {
	x := c.x
	id := strconv.FormatInt(x.ID, 10)
	work := x.Work
	if work == "" && c.own {
		work = "own"
	}
	if x.Account != 0 && !c.own {
		work = "cover"
	}
	v := releaseView{Work: work, CoverOnly: work == "cover", Kind: x.Kind, ID: x.ID, Band: x.Band, BandName: bandName, Title: x.Title, Note: x.Note, Day: x.Day, Cover: x.Cover, Audience: c.aud,
		Page: "/scene/bands/" + strconv.FormatInt(x.Band, 10) + "/r/" + id}
	switch x.Cover {
	case "image":
		if x.CoverV > 0 {
			v.CoverURL = "/api/releases/" + id + "/cover?v=" + strconv.FormatInt(x.CoverV, 10)
		} else {
			v.Cover = "none"
		}
	case "logo":
		if _, _, lv, err := s.st.BandLogo(ctx, x.Band); err == nil {
			v.CoverURL = "/api/releases/" + id + "/cover?v=l" + strconv.FormatInt(lv, 10)
		} else {
			v.Cover = "none"
		}
	}
	if c.live() {
		if c.video.ID != 0 {
			v.Video = "/api/releases/" + id + "/video?v=s"
			if c.video.LowCopy {
				v.LowVideo = "/api/releases/" + id + "/video?v=z"
			}
		}
		v.Audio, v.Duration = "/api/releases/"+id+"/audio", c.rec.Duration
		v.Updated = x.TakeRev > 0 && c.rec.SourceRev > x.TakeRev
		if x.Download && c.own {
			v.Download = "/api/releases/" + id + "/download"
		}
	}
	if tierMay(c.tier, ruleBeheer) {
		if c.videoEditor {
			v.MediaID = x.MediaID
		} else if x.MediaID != 0 {
			v.VideoLocked = true
		}
		if x.ReleaseAt == 0 && c.live() {
			v.ReleasedAt = x.CreatedAt
			n, since := s.st.Listens(ctx, x.ID)
			v.Listened = &n
			if since > x.CreatedAt {
				v.ListenSince = since
			}
			if x.ToldAt != 0 {
				v.ToldCount, v.ToldAt = &x.ToldCount, x.ToldAt
			}
		}
		v.IncludeFollowers = x.IncludeFollowers
		v.SongID, v.Makers = x.SongID, x.Makers
		v.ReleaseAt = x.ReleaseAt
		if x.ReleaseAt != 0 {
			v.Announce = &x.Announce
		}
		v.Mine, v.Recording, v.Chosen, v.OwnWork, v.AllowDown, v.Replies, v.State, v.Hidden, v.Gone =
			true, x.Recording, x.Audience, c.own, x.Download, x.Replies, x.State, x.ModHidden, !c.recOK
		if c.recOK {
			v.TakeName = c.rec.Name
		}
	}
	if x.Account != 0 {
		v.Card, v.BandName = c.card.ID, c.card.Name
		v.Page = musicianPath(v.Card) + "/r/" + id
		v.Duration = c.take.Duration
		if v.Mine {
			v.Recording, v.TakeName = x.CardRecording, c.take.Name
		}
		if x.ReleaseAt == 0 && c.live() && c.own && c.aud == store.AudPublic {
			if path := s.cardPublicPath(ctx, x.Account); path != "" {
				v.Public = path + "/r/" + id
			}
		}
	} else if x.ReleaseAt == 0 && c.live() && c.own && c.aud == store.AudPublic {
		if slug := s.publicSlug(ctx, x.Band); slug != "" {
			v.Public = "/p/" + slug + "/r/" + id
		}
	}
	if !c.live() {
		v.Audio, v.Download = "", ""
	}
	if x.Premiere && c.live() {
		now := s.now().UnixMilli()
		if x.ReleaseAt != 0 && v.Mine {
			v.Premiere, v.PremiereStart = true, x.ReleaseAt
		} else if x.PremiereLive(now) {
			v.Premiere, v.PremiereStart, v.PremiereUntil = true, x.CreatedAt, x.PremiereUntil
		}
	}
	return v
}

// publicSlug: band ws's public page slug while that page may be shown ("" otherwise).
func (s *server) publicSlug(ctx context.Context, ws int64) string {
	if s.publicOff || !s.st.MayPublic(ctx, ws) {
		return ""
	}
	if p, err := s.st.BandPageOf(ctx, ws); err == nil && p.Public.On && p.Public.Slug != "" {
		return p.Public.Slug
	}
	return ""
}

// releaseReq is the form; a field left out keeps its value (on a new
// release: its default).
type releaseReq struct {
	Announce         *bool                 `json:"announce"`
	IncludeFollowers *bool                 `json:"include_followers"`
	RecordingID      int64                 `json:"recording_id"`
	DraftID          int64                 `json:"draft_id"`
	DraftUpdatedAt   int64                 `json:"draft_updated_at"`
	SongID           int64                 `json:"song_id"`
	MediaID          int64                 `json:"media_id"`
	Premiere         *bool                 `json:"premiere"`
	ReleaseAt        *int64                `json:"release_at"`
	Rights           bool                  `json:"rights"`
	Credits          []store.ReleaseCredit `json:"credits"`
	Links            []string              `json:"links"`
	Kind             *string               `json:"kind"`
	Recording        int64                 `json:"recording"`
	Title            *string               `json:"title"`
	Note             *string               `json:"note"`
	Day              *string               `json:"day"`
	Audience         *string               `json:"audience"`
	Download         *bool                 `json:"download"`
	Replies          *string               `json:"replies"`
	OwnWork          *bool                 `json:"own_work"`
	PageURL          string                `json:"page_url"`
	EnablePage       bool                  `json:"enable_page"`
	Cover            *string               `json:"cover"`
	State            *string               `json:"state"`
	// Post: on a new release, also announce it on the band's channel with
	// this text ("" = a fixed line with the title; posts.go).
	Post *string `json:"post"`
}

// refuse answers a refused form with what the app explains.
func refuseRelease(w http.ResponseWriter, why string) {
	msg := map[string]string{
		"probation":   "public releases require an established account",
		"disabled":    "public pages disabled",
		"profile":     "public profile unavailable",
		"address":     "check the proposed public address",
		"no_duration": "a premiere needs a known duration",
		"rights":      "public release requires everyone’s agreement",
		"details":     "invalid release links or credits",
		"own_work":    "public and download need eigen werk",
		"covers":      "covers stay with the band's aanhang on this server",
		"lyrics":      "no song text in the note",
		"other":       "someone else's track is never released",
	}[why]
	writeJSON(w, http.StatusBadRequest, map[string]any{"error": msg, why: true})
}

// applyRelease merges req into x for take rec and checks the rules. It
// returns the reason a save is refused ("" when it may be saved).
func (s *server) applyRelease(ctx context.Context, m store.Member, x *store.Release, rec store.Recording, req releaseReq) (string, error) {
	if req.DraftID < 0 || req.DraftUpdatedAt < 0 || (req.DraftID == 0) != (req.DraftUpdatedAt == 0) || x.ID != 0 && req.DraftID != 0 {
		return "", errBadAudience
	}
	x.DraftID, x.DraftUpdatedAt = req.DraftID, req.DraftUpdatedAt
	x.EnablePage = req.EnablePage
	if req.IncludeFollowers != nil {
		x.IncludeFollowers = x.Account == 0 && *req.IncludeFollowers
	}
	if req.RecordingID != 0 && req.RecordingID != x.Recording {
		return "", errBadAudience
	}
	if req.MediaID != 0 && req.MediaID != x.MediaID || x.MediaID != 0 && req.Recording != 0 {
		return "", errBadAudience
	}
	if req.ReleaseAt != nil && *req.ReleaseAt != x.ReleaseAt {
		if x.ID != 0 && x.ReleaseAt == 0 || *req.ReleaseAt <= s.now().UnixMilli() || *req.ReleaseAt > 253402300799999 {
			return "", errBadAudience
		}
		x.ReleaseAt = *req.ReleaseAt
	}
	if x.ReleaseAt != 0 {
		if req.Announce != nil {
			x.Announce = *req.Announce
		} else if x.ID == 0 {
			x.Announce = true
		}
	}
	if req.Premiere != nil && x.Premiere != *req.Premiere {
		if x.ReleaseAt <= s.now().UnixMilli() {
			return "", errBadAudience
		}
		x.Premiere = *req.Premiere
		x.PremiereHost = 0
		if x.Premiere && x.Account == 0 {
			x.PremiereHost = m.Account
		}
	}
	if x.Premiere && x.ReleaseAt != 0 && rec.Duration <= 0 {
		return "no_duration", nil
	}
	if rec.OtherArtists() {
		return "other", nil
	}
	// The eigen werk tick as it would be after this save; it is stored
	// only when the save is not refused.
	own := x.OwnWork
	if x.Account == 0 && x.MediaID == 0 && x.ID == 0 {
		own = s.st.TakeOwnWork(ctx, m.Workspace.ID, rec)
	}
	if req.OwnWork != nil {
		own = rec.OwnWork || *req.OwnWork
	}
	if req.SongID != 0 && (x.Account != 0 || x.SongID != 0 && req.SongID != x.SongID || rec.Song != 0 && req.SongID != rec.Song) {
		return "", errBadAudience
	}
	if x.Account == 0 && x.SongID == 0 {
		x.SongID = req.SongID
		if x.SongID == 0 && x.MediaID == 0 {
			x.SongID = rec.Song
		}
	}
	if x.SongID != 0 {
		song, err := s.st.Song(ctx, m.Workspace.ID, x.SongID)
		if err != nil {
			return "", err
		}
		if song.VersionOf != 0 {
			return "", errBadAudience
		}
		own = song.Work == "own"
		// Older forms sent only a checkbox. An affirmative answer can fill
		// a blank declaration but can never override a confirmed cover.
		if req.SongID == 0 && req.OwnWork != nil && *req.OwnWork != own && song.Work != "cover" {
			x.WorkBase, x.EditorID = song.Rev, m.ID
			own = *req.OwnWork
		}
	}
	if req.Kind != nil {
		x.Kind = *req.Kind
	} else if x.ID == 0 {
		switch {
		case x.Account != 0:
			x.Kind = "demo"
		case rec.Origin == store.OriginStudio:
			x.Kind = "studio"
		case rec.Event != 0:
			x.Kind = "live"
		case rec.Source != 0:
			if src, err := s.st.Recording(ctx, m.Workspace.ID, rec.Source); err == nil {
				if src.Event != 0 {
					x.Kind = "live"
				} else if src.Kind == store.KindSession || src.Kind == "" {
					x.Kind = "demo"
				}
			}
		}
	}
	if !store.ValidReleaseKind(x.Kind) {
		return "", errBadAudience
	}
	if req.Title != nil {
		x.Title = cleanName(*req.Title, releaseTitleMax)
	}
	if strings.TrimSpace(x.Title) == "" {
		x.Title = cleanName(rec.Name, releaseTitleMax)
	}
	if req.Note != nil {
		x.Note = cleanBio(*req.Note, releaseNoteMax)
	}
	if req.Day != nil {
		x.Day = strings.TrimSpace(*req.Day)
	}
	if !validDay(x.Day) {
		x.Day = rec.Day
	}
	wasPublic := x.ID != 0 && x.Audience == store.AudPublic
	if req.Audience != nil {
		x.Audience = *req.Audience
	}
	if !store.ValidAudience(x.Audience) {
		return "", errBadAudience
	}
	if req.Download != nil {
		x.Download = *req.Download
	}
	if req.Replies != nil {
		x.Replies = *req.Replies
	}
	if x.Replies == "" {
		x.Replies = "on"
	}
	if !store.ValidReplies(x.Replies) {
		return "", errBadAudience
	}
	if req.Cover != nil {
		switch c := *req.Cover; {
		case c == "none" || c == "logo":
			x.Cover = c
		case c == "image" && x.CoverV > 0:
			x.Cover = c
		default:
			return "", errBadAudience
		}
	}
	if x.Cover == "" {
		x.Cover = "none"
	}
	x.OwnWork = own
	switch {
	case (x.Audience == store.AudPublic || x.Download) && !own:
		return "own_work", nil
	case !own && x.Audience != store.AudAanhang && !s.st.ReleaseCoversOn(ctx):
		return "covers", nil
	case x.MediaID != 0 && x.Account == 0 && s.quotesAnySong(ctx, m.Workspace.ID, x.Title):
		return "lyrics", nil
	case x.Account != 0 && s.cardQuote(ctx, x.Account, x.Title, x.Note), x.Account == 0 && s.quotesAnySong(ctx, m.Workspace.ID, x.Note):
		return "lyrics", nil
	}
	if x.Audience == store.AudPublic && !wasPublic && !req.Rights {
		return "rights", nil
	}
	if why := s.checkReleasePage(ctx, m, x, req, wasPublic); why != "" {
		return why, nil
	}
	if why, err := s.releaseDetails(ctx, m, x, req); err != nil || why != "" {
		return why, err
	}
	return "", nil
}

var errBadAudience = errors.New("bad choice")

func (s *server) bandReleases(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	xs, err := s.st.BandReleases(ctx, m.Workspace.ID, false)
	if err != nil {
		serverErr(w, err)
		return
	}
	tiers := map[int64]string{m.Workspace.ID: m.Tier}
	out := []releaseView{}
	for _, x := range xs {
		c, err := s.releaseContext(ctx, m, x, tiers)
		if err != nil {
			serverErr(w, err)
			return
		}
		out = append(out, s.releaseOut(ctx, c, m.Workspace.Name))
	}
	writeJSON(w, http.StatusOK, map[string]any{"releases": out, "covers": s.st.ReleaseCoversOn(ctx), "public_page": s.publicSlug(ctx, m.Workspace.ID)})
}

func (s *server) postRelease(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	var req releaseReq
	if !readJSON(w, r, &req) {
		return
	}
	if req.RecordingID != 0 {
		if req.Recording != 0 || req.MediaID != 0 {
			writeErr(w, 400, "one source required")
			return
		}
		req.Recording = req.RecordingID
	}
	x := store.Release{Band: m.Workspace.ID, CreatedBy: m.ID, Recording: req.Recording, MediaID: req.MediaID, Audience: store.AudAanhang, Replies: "on"}
	var rec store.Recording
	var err error
	if x.MediaID != 0 {
		_, rec, err = s.videoSource(ctx, x)
	} else {
		rec, err = s.st.Recording(ctx, m.Workspace.ID, req.Recording)
	}
	if err != nil || x.MediaID == 0 && !rec.ReleaseSource() {
		writeErr(w, http.StatusNotFound, "not a band recording")
		return
	}
	x.TakeRev = rec.SourceRev
	why, err := s.applyRelease(ctx, m, &x, rec, req)
	if errors.Is(err, errBadAudience) {
		writeErr(w, http.StatusBadRequest, "audience aanhang|scene|public, replies on|aanhang|off, cover none|logo")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if why != "" {
		refuseRelease(w, why)
		return
	}
	var postBody string
	if req.Post != nil {
		t := strings.TrimSpace(*req.Post)
		if t == "" {
			t = "Nieuw uitgebracht: " + x.Title
		}
		body, ok := cleanText(t, store.PostMax)
		if !ok {
			writeErr(w, http.StatusBadRequest, "a post is at most 2000 characters")
			return
		}
		if s.quotesAnySong(ctx, m.Workspace.ID, body) {
			refuseRelease(w, "lyrics")
			return
		}
		if !s.allowSocialText(w, r, body) {
			return
		}
		postBody = body
	}
	if x.ReleaseAt != 0 && postBody != "" {
		if !bandPostLimit.allow(m.Workspace.ID, postsPerDay, 24*time.Hour) {
			channelTooMany(w)
			return
		}
		x.ScheduledPost = postBody
		postBody = ""
	}
	if !s.prepareVideoRelease(w, r, x) {
		return
	}
	x, err = s.st.CreateRelease(ctx, m, x)
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "draft changed")
		return
	case errors.Is(err, store.ErrConflict):
		existing := s.st.LiveRelease(ctx, rec.ID, true)
		if req.MediaID != 0 {
			existing = s.st.LiveVideoRelease(ctx, req.MediaID)
		}
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already released", "release": existing})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	listeners := s.tellFollowers(ctx, &x, nil)
	s.releaseChanged(r, rec.ID)
	c, err := s.releaseContext(ctx, m, x, map[int64]string{m.Workspace.ID: m.Tier})
	if err != nil {
		serverErr(w, err)
		return
	}
	v := s.releaseOut(ctx, c, m.Workspace.Name)
	v.Listeners = listeners
	if postBody != "" && bandPostLimit.allow(m.Workspace.ID, postsPerDay, 24*time.Hour) {
		// The release announces itself on the channel, as the band, for the
		// audience it reaches (a public release: also on the public page).
		aud := store.AudScene
		if c.aud == store.AudAanhang || c.aud == store.AudPublic {
			aud = c.aud
		}
		if id, err := s.st.CreateChannelPost(ctx, m, store.ChannelPostIn{Body: postBody, Audience: aud, Replies: x.Replies, Release: x.ID, AsBand: true}); err == nil {
			v.Post = store.PostPage(m.Workspace.ID, id)
			s.postChanged(r, m.Workspace.ID, id)
		}
	}
	writeJSON(w, http.StatusCreated, v)
}

// ownRelease: release {id} of the caller's band (else 404).
func (s *server) ownRelease(w http.ResponseWriter, r *http.Request) (store.Release, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Release{}, false
	}
	x, err := s.st.ReleaseByID(r.Context(), id)
	if err != nil || x.Band == 0 || x.Band != member(r).Workspace.ID {
		writeErr(w, http.StatusNotFound, "not found")
		return x, false
	}
	return x, true
}

func (s *server) putRelease(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	x, ok := s.ownRelease(w, r)
	if !ok {
		return
	}
	var req releaseReq
	if !readJSON(w, r, &req) {
		return
	}
	if x.State != "live" {
		writeErr(w, http.StatusConflict, "withdrawn")
		return
	}
	if req.State != nil {
		if *req.State != "withdrawn" {
			writeErr(w, http.StatusBadRequest, "state: withdrawn")
			return
		}
		if err := s.withdrawRelease(ctx, x.ID); err != nil {
			serverErr(w, err)
			return
		}
		x.State = "withdrawn"
	} else {
		// Followers who could not hear it before and can now (a wider
		// audience) hear of it once; other edits tell nobody.
		before := s.releaseAudience(ctx, x)
		var rec store.Recording
		var err error
		if x.MediaID != 0 {
			_, rec, err = s.videoSource(ctx, x)
			if err != nil || x.CreatedBy != m.ID {
				writeErr(w, 404, "video")
				return
			}
		} else {
			rec, err = s.st.Recording(ctx, m.Workspace.ID, x.Recording)
		}
		if err != nil || x.MediaID == 0 && !rec.ReleaseSource() {
			s.withdrawRelease(ctx, x.ID)
			writeErr(w, http.StatusConflict, "withdrawn")
			return
		}
		why, err := s.applyRelease(ctx, m, &x, rec, req)
		if errors.Is(err, errBadAudience) {
			writeErr(w, http.StatusBadRequest, "audience aanhang|scene|public, replies on|aanhang|off, cover none|logo|image")
			return
		}
		if err != nil {
			storeErr(w, err)
			return
		}
		if why != "" {
			refuseRelease(w, why)
			return
		}
		if err := s.st.UpdateRelease(ctx, x); err != nil {
			storeErr(w, err)
			return
		}
		s.previewCards.drop(x.ID)
		if y, err := s.st.ReleaseByID(ctx, x.ID); err == nil {
			s.tellFollowers(ctx, &y, before)
		}
	}
	s.releaseChanged(r, x.Recording)
	x, _ = s.st.ReleaseByID(ctx, x.ID)
	c, err := s.releaseContext(ctx, m, x, map[int64]string{m.Workspace.ID: m.Tier})
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.releaseOut(ctx, c, m.Workspace.Name))
}

// putReleaseCover: an image body becomes the cover (re-encoded to a square
// JPEG without metadata); JSON {cover: none|logo} switches back.
func (s *server) putReleaseCover(w http.ResponseWriter, r *http.Request) {
	x, ok := s.ownRelease(w, r)
	if ok {
		s.writeReleaseCover(w, r, x)
	}
}
func (s *server) writeReleaseCover(w http.ResponseWriter, r *http.Request, x store.Release) {
	ctx := r.Context()
	if x.State != "live" {
		writeErr(w, http.StatusConflict, "withdrawn")
		return
	}
	if strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		var req struct {
			Cover string `json:"cover"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if req.Cover != "none" && (x.Account != 0 || req.Cover != "logo") {
			writeErr(w, http.StatusBadRequest, "cover none|logo")
			return
		}
		x.Cover = req.Cover
		if err := s.st.UpdateRelease(ctx, x); err != nil {
			storeErr(w, err)
			return
		}
		s.previewCards.drop(x.ID)
		if x.Account == 0 {
			s.releaseChanged(r, x.Recording)
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	b, _, ok := readImage(w, r)
	if !ok {
		return
	}
	jpg, err := squareJPEG(b, coverPx)
	if err != nil {
		writeErr(w, http.StatusUnsupportedMediaType, "PNG, JPEG or WebP only")
		return
	}
	v, err := s.st.SetReleaseCover(ctx, x.ID, "image/jpeg", jpg)
	if err == nil {
		s.previewCards.drop(x.ID)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if x.Account == 0 {
		s.releaseChanged(r, x.Recording)
	}
	writeJSON(w, http.StatusOK, map[string]int64{"cover": v})
}

// squareJPEG crops the middle square of an image and writes it at most px
// wide as a JPEG: nothing of the upload's metadata survives.
func squareJPEG(b []byte, px int) ([]byte, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > maxPixels {
		return nil, errNotImage
	}
	src, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, errNotImage
	}
	bd := src.Bounds()
	side := min(bd.Dx(), bd.Dy())
	x0, y0 := bd.Min.X+(bd.Dx()-side)/2, bd.Min.Y+(bd.Dy()-side)/2
	sq := image.NewRGBA(image.Rect(0, 0, side, side))
	draw.Draw(sq, sq.Bounds(), src, image.Pt(x0, y0), draw.Src)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, fitImage(sq, px), &jpeg.Options{Quality: 85}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// releaseChanged: the band's release lists may refresh (the take's menu
// reads its release when it is opened).
func (s *server) releaseChanged(r *http.Request, _ int64) {
	s.hub.publish(member(r).Workspace.ID, liveEvent{Type: "changed", Topic: "releases", Client: clientID(r)})
}

// visibleRelease: release {id} when the caller may see it (else 404).
func (s *server) visibleRelease(w http.ResponseWriter, r *http.Request) (releaseCtx, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return releaseCtx{}, false
	}
	c, err := s.loadRelease(r.Context(), member(r), id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		serverErr(w, err)
		return c, false
	}
	if err != nil || !c.visible() {
		writeErr(w, http.StatusNotFound, "not found")
		return c, false
	}
	return c, true
}

func (s *server) getRelease(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("withdrawal") == "1" {
		s.withdrawnRelease(w, r)
		return
	}
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	b, _ := s.st.Band(r.Context(), c.x.Band)
	v := s.releaseOut(r.Context(), c, b.Name)
	if post := s.st.Announcement(r.Context(), member(r).Account, c.x.ID); post != 0 {
		if _, err := s.st.Message(r.Context(), member(r), s.st.PostRoot(r.Context(), post)); err == nil {
			v.Post = store.PostPage(c.x.Band, post)
			if c.x.Account != 0 {
				v.Post = musicianPath(c.card.ID) + "/bericht/" + strconv.FormatInt(post, 10)
			}
		}
	}
	v.Wave = s.releaseWavePath(c)
	if c.x.ReleaseAt == 0 {
		v.ReleasedAt = c.x.CreatedAt
	} else if v.Mine {
		counts := s.previewCounts(r.Context(), c.x)
		v.Listeners = &counts
	}
	if yes, _ := s.st.CanDiscuss(r.Context(), member(r).Account, c.x); yes {
		v.CommentMode = c.x.Replies
	}
	for _, credit := range s.st.Credits(r.Context(), c.x.ID, member(r).Account, v.Mine && c.x.Band != 0) {
		if !credit.Declined || credit.Request != 0 {
			v.Credits = append(v.Credits, credit)
		}
	}
	v.Links = s.st.ReleaseLinks(r.Context(), c.x.ID)
	v.Saved = s.st.ReleaseSaved(r.Context(), member(r).Account, c.x.ID)
	v.Recs = s.st.Recs(r.Context(), member(r).Account, c.x.ID, v.Mine, false)
	if !v.Mine {
		v.RecOwners = s.st.RecOwners(r.Context(), member(r).Account)
	}
	if c.x.Account != 0 && !v.Mine {
		follows, _ := s.st.CardFollows(r.Context(), member(r).Account)
		f := follows[c.x.Account]
		v.Followed = &f
	} else if !store.Full(c.tier) { // Volgen on the page (following.go); private, no count
		follows, _ := s.st.Follows(r.Context(), member(r).Account)
		f := follows[c.x.Band]
		v.Followed = &f
	}
	if v.Premiere {
		v.ServerNow = s.now().UnixMilli()
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) releaseAudio(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok || s.recDir == "" && c.video.ID == 0 {
		if ok {
			writeErr(w, http.StatusNotFound, "not found")
		}
		return
	}
	s.servePlay(w, r, c, member(r).Account)
}

func (s *server) releaseDownload(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	if !c.x.Download || !c.own || s.recDir == "" && c.video.ID == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if c.video.ID != 0 {
		s.serveReleaseSound(w, r, c, true)
		return
	}
	if c.x.Account != 0 {
		s.cardDownload(w, r, c)
		return
	}
	f, err := s.original(r.Context(), c.rec.ID, c.rec.Ext)
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	name := strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`"\/:*?<>|`, r) {
			return '-'
		}
		return r
	}, c.x.Title)
	w.Header().Set("Content-Type", c.rec.Mime)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+"."+c.rec.Ext+`"`)
	http.ServeContent(w, r, "", time.Unix(c.rec.CreatedAt, 0), f)
}

func (s *server) releaseCoverImage(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	switch c.x.Cover {
	case "image":
		if mime, b, v, err := s.st.ReleaseCover(ctx, c.x.ID); err == nil {
			serveSocialImage(w, r, mime, b, v)
			return
		}
	case "logo":
		if mime, b, v, err := s.st.BandLogo(ctx, c.x.Band); err == nil {
			// The logo's version carries an "l" in the release's URL.
			q := r.URL.Query()
			if q.Get("v") == "l"+strconv.FormatInt(v, 10) {
				q.Set("v", strconv.FormatInt(v, 10))
				r.URL.RawQuery = q.Encode()
			}
			serveSocialImage(w, r, mime, b, v)
			return
		}
	}
	writeErr(w, http.StatusNotFound, "no cover")
}

// bandChannel: a band's releases and posts the caller may see, newest first. Its name
// for anyone signed in who may see one of them (an aanhang member reaches
// the band's releases here, not through the directory).
func (s *server) bandChannel(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	b, err := s.st.Band(ctx, id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	xs, err := s.st.BandReleases(ctx, id, true)
	if err != nil {
		serverErr(w, err)
		return
	}
	tiers, err := s.st.AccountTiers(ctx, m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := []releaseView{}
	for _, x := range xs {
		c, err := s.releaseContext(ctx, m, x, tiers)
		if err != nil {
			serverErr(w, err)
			return
		}
		if c.visible() {
			out = append(out, s.releaseOut(ctx, c, b.Name))
		}
	}
	upcoming, err := s.upcomingList(ctx, m.Account, id, false)
	if err != nil {
		serverErr(w, err)
		return
	}
	posts := s.bandPosts(ctx, m, id, b.Name, 50) // posts.go
	tier := tiers[id]
	if len(out) == 0 && len(posts) == 0 && len(upcoming) == 0 && !store.Full(tier) && tier != store.TierAanhang {
		if p, err := s.st.BandCard(ctx, m, id); err != nil || !pageVisible(p) {
			writeErr(w, http.StatusNotFound, "not found") // nothing to show of a band the caller cannot see
			return
		}
	}
	follows, _ := s.st.Follows(ctx, m.Account)
	// may_post: a lid of this band, signed in as that band (Kanaal's composer).
	// public_page: the band's public page slug, for the composer's
	// "Iedereen, ook zonder account" ("" while off; only to the band's lids).
	mayPost := tierMay(tier, ruleBeheer) && m.Workspace.ID == id
	pub := ""
	if mayPost {
		pub = s.publicSlug(ctx, id)
	}
	writeJSON(w, http.StatusOK, map[string]any{"band": id, "name": b.Name, "releases": out, "upcoming": upcoming, "posts": posts, "lid": tierMay(tier, ruleBeheer),
		"followed": follows[id], "own": store.Full(tier), "may_post": mayPost, "public_page": pub})
}

// adminReleaseCovers {on}: Covers uitbrengen binnen de server (Beheer →
// Mededeling en server). Off turns live cover releases beyond the aanhang
// into aanhang releases.
func (s *server) adminReleaseCovers(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	bands, err := s.st.SetReleaseCovers(r.Context(), s.actor(r), req.On)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, ws := range bands {
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "releases"})
	}
	w.WriteHeader(http.StatusNoContent)
}

// Melden on a release: the reporter must see it; the snapshot is what they saw.
func init() {
	reportKinds["release"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx := r.Context()
		c, err := s.loadRelease(ctx, member(r), id)
		if err != nil || !c.visible() {
			return reportTarget{}, store.ErrNotFound
		}
		owner := c.card.Name
		if c.x.Band != 0 {
			b, _ := s.st.Band(ctx, c.x.Band)
			owner = b.Name
		}
		text := "Release: " + c.x.Title + " · " + owner + ", " + c.x.Day
		if c.x.Note != "" {
			text += " · " + c.x.Note
		}
		return reportTarget{Account: c.x.Account, Band: c.x.Band, Label: c.x.Title + " · " + owner, Snapshot: []store.SnapItem{{ID: id, Who: owner, Text: text, Reported: true}}}, nil
	}
}

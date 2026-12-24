package server

import (
	"context"
	"fmt"
	"html/template"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The press kit (E98, leader's decision C29; DESIGN §6.6): one link next to
// the public band page for venues, festivals and press, who have no account
// and want none. It assembles what the band already has, each part only when
// a lid ticked it, and is off by default with every part unticked: nothing
// becomes public by default.
//
//	GET /api/band/presskit         the picks, which parts have content, the link (lid)
//	PUT /api/band/presskit         {on, bio, photos, tracks, live, plot, contact, contact_text} (lid)
//	GET /p/{slug}/perskit          the page: no script, print-friendly, in the visitor's language
//	GET /p/{slug}/perskit/photo    the group photo, while Foto's is ticked
//	GET /p/{slug}/perskit/logo     the logo, while Foto's is ticked
//
// The clip (W75, leader's decision 24 Dec 2026): a lid picks one short
// clip, from one of the band's public releases or a take marked Openbaar on
// the public page, and the second it starts at. The kit and the public band
// page play it, while the kit is on, through the source's own signed public
// route with a media fragment (#t=start,end): no new file, no new public
// path, never song text. Only the pick is stored; whether the source is
// still public is read at each request, so a withdrawn release or a take no
// longer Openbaar drops the clip from both pages at once.
//
// Parts: Stukje (the band's bio), Foto's (group photo and logo, and the
// photos of the night that are already on the public page under E77's
// consent rules), Muziek (public releases, already public), Live (public
// replays, already public), Podiumplan (the band's saved stage plot, people
// by role and never by name) and Contact (a booking line the band typed,
// dated, and the public question form when it is on). The kit goes with
// the public page: off, hidden by beheer or not allowed is a 404 here too.

const (
	kitContactMax = 300
	kitClipLen    = 30 // seconds: "a short clip" (the leader's example, 30 s live)
)

func (s *server) pressKitRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/presskit", s.auth(s.getPressKit))
	mux.Handle("PUT /api/band/presskit", s.auth(s.putPressKit))
}

func (s *server) pressKitPublicRoutes(mux *http.ServeMux, lim *rateLimit) {
	mux.HandleFunc("GET /p/{slug}/perskit", lim.wrap(s.pressKitPage))
	mux.HandleFunc("GET /p/{slug}/perskit/photo", lim.image(s.pressKitImage))
	mux.HandleFunc("GET /p/{slug}/perskit/logo", lim.image(s.pressKitImage))
}

// kitHas: which parts have something to show, so the editor can say so.
type kitHas struct {
	Bio    bool `json:"bio"`
	Photos bool `json:"photos"`
	Tracks int  `json:"tracks"`
	Live   int  `json:"live"`
	Plot   bool `json:"plot"`
	Ask    bool `json:"ask"`
}

func (s *server) getPressKit(w http.ResponseWriter, r *http.Request) {
	ctx, ws := r.Context(), member(r).Workspace.ID
	k, err := s.st.PressKitOf(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	p, err := s.st.BandPageOf(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	has := kitHas{Bio: strings.TrimSpace(b.Bio) != "", Photos: b.Photo != 0 || b.Logo != 0, Ask: p.Public.Ask}
	has.Tracks = len(s.publicReleases(ctx, ws))
	has.Live = len(s.kitReplays(r, ws, pubText{}))
	if plot, err := s.st.StagePlot(ctx, ws); err == nil && plot.Rev > 0 {
		has.Plot = true
	}
	out := map[string]any{"kit": k, "has": has, "clips": s.kitClipChoices(ctx, ws, p), "clip_len": kitClipLen}
	if k.ClipKind != "" {
		_, out["clip_ok"] = s.kitClipSource(ctx, ws, p, k.ClipKind, k.ClipID)
	}
	if p.Public.On && p.Public.Slug != "" && s.publicRefused(r, ws) == "" {
		out["url"] = "/p/" + p.Public.Slug + "/perskit"
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) putPressKit(w http.ResponseWriter, r *http.Request) {
	var k store.PressKit
	if !readJSON(w, r, &k) {
		return
	}
	m := member(r)
	if k.On {
		if why := s.publicRefused(r, m.Workspace.ID); why != "" {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "public pages are off", "refused": why})
			return
		}
	}
	k.Text = cleanBio(k.Text, kitContactMax)
	switch k.ClipKind {
	case "":
		k.ClipID, k.ClipStart = 0, 0
	case "release", "take":
		ctx := r.Context()
		old, err := s.st.PressKitOf(ctx, m.Workspace.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		p, err := s.st.BandPageOf(ctx, m.Workspace.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		src, ok := s.kitClipSource(ctx, m.Workspace.ID, p, k.ClipKind, k.ClipID)
		// A new pick must be public now; the stored one may have gone private
		// since (the pages leave it out) without blocking the other ticks.
		if !ok && (old.ClipKind != k.ClipKind || old.ClipID != k.ClipID) {
			writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "the clip's source is not public", "clip": true})
			return
		}
		k.ClipStart = max(k.ClipStart, 0)
		if ok && src.Duration > 0 && float64(k.ClipStart) >= src.Duration {
			k.ClipStart = max(int(src.Duration)-kitClipLen, 0)
		}
	default:
		writeErr(w, http.StatusBadRequest, "clip_kind")
		return
	}
	out, err := s.st.SavePressKit(r.Context(), m, k)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// kitClipChoice: one source the clip may come from, for the editor.
type kitClipChoice struct {
	Kind     string  `json:"kind"` // release | take
	ID       int64   `json:"id"`
	Title    string  `json:"title"`
	Day      string  `json:"day,omitempty"`
	Duration float64 `json:"duration,omitempty"`
	src      string  // the signed public audio route
	href     string  // the release's public page; a take has none
}

// kitClipChoices: what is public now and plays without an account: the
// public releases (a video release by its sound, as on its own page) and,
// while the public page shows takes, the takes marked Openbaar.
func (s *server) kitClipChoices(ctx context.Context, ws int64, p store.BandPage) []kitClipChoice {
	out := []kitClipChoice{}
	slug := p.Public.Slug
	if !p.Public.On || slug == "" {
		return out
	}
	for _, c := range s.publicReleases(ctx, ws) {
		if s.recDir == "" && c.video.ID == 0 {
			continue
		}
		id := strconv.FormatInt(c.x.ID, 10)
		out = append(out, kitClipChoice{Kind: "release", ID: c.x.ID, Title: c.x.Title, Day: c.x.Day, Duration: c.rec.Duration,
			src: s.relURL(slug, ws, c.x.ID, "a"), href: "/p/" + slug + "/r/" + id})
	}
	if p.Public.Takes && s.recDir != "" {
		takes, _ := s.st.PageTakes(ctx, ws, false)
		for _, tk := range takes {
			if tk.Public {
				out = append(out, kitClipChoice{Kind: "take", ID: tk.ID, Title: tk.Name, Day: tk.Day, Duration: tk.Duration, src: s.takeURL(slug, ws, tk.ID)})
			}
		}
	}
	return out
}

// kitClipSource: the clip's source when it is public now.
func (s *server) kitClipSource(ctx context.Context, ws int64, p store.BandPage, kind string, id int64) (kitClipChoice, bool) {
	if kind == "" || id == 0 {
		return kitClipChoice{}, false
	}
	for _, c := range s.kitClipChoices(ctx, ws, p) {
		if c.Kind == kind && c.ID == id {
			return c, true
		}
	}
	return kitClipChoice{}, false
}

// kitClipView: the clip as the kit and the public page show it.
type kitClipView struct {
	Title, Date, Src, Span, Href string
}

// kitClip: the kit's clip for a page, nil without one or when its source
// is no longer public. The player gets the source's own signed route with
// a media fragment, so it starts at the chosen second and stops after
// kitClipLen seconds.
func (s *server) kitClip(ctx context.Context, ws int64, p store.BandPage, k store.PressKit, t pubText, base string) *kitClipView {
	c, ok := s.kitClipSource(ctx, ws, p, k.ClipKind, k.ClipID)
	if !ok {
		return nil
	}
	start, end := k.ClipStart, k.ClipStart+kitClipLen
	if c.Duration > 0 && float64(end) > c.Duration {
		end = max(int(c.Duration+0.5), start+1)
	}
	v := &kitClipView{Title: c.Title, Src: fmt.Sprintf("%s#t=%d,%d", c.src, start, end), Span: mmss(start) + "–" + mmss(end)}
	if c.Day != "" && t.words != nil {
		v.Date = t.Long(c.Day)
	}
	if c.href != "" {
		v.Href = base + c.href
	}
	return v
}

// mmss: whole seconds as m:ss, zero included.
func mmss(sec int) string { return fmt.Sprintf("%d:%02d", sec/60, sec%60) }

// kitReplays: the band's public replays, one per night, newest first, at most three.
func (s *server) kitReplays(r *http.Request, ws int64, t pubText) []publicLiveRow {
	var out []publicLiveRow
	for _, row := range s.publicLiveRows(r.Context(), ws, 0) {
		if !row.Replay || slices.ContainsFunc(out, func(o publicLiveRow) bool { return o.Href() == row.Href() }) {
			continue
		}
		if row.Date != "" && t.words != nil {
			row.Date = t.Long(row.Date)
		}
		out = append(out, row)
		if len(out) == 3 {
			break
		}
	}
	return out
}

// kitPlot: the stage plot for the public: people by their roles in the
// page's language, never by name; an input's Wie is its role; nobody who
// is out of the line-up.
func kitPlot(t pubText, b plotBody) plotBody {
	out := plotBody{House: b.House, Note: b.Note, anon: true, Items: []plotItem{}, Inputs: []plotInput{}}
	for _, it := range b.Items {
		if it.K == "persoon" {
			if it.Out {
				continue
			}
			it.L = strings.Join(t.roleNames(it.Roles), " · ")
			it.For, it.Omitted = "", nil
		}
		out.Items = append(out.Items, it)
	}
	for _, in := range b.Inputs {
		if in.Out {
			continue
		}
		in.Who = ""
		if in.Ref != nil && in.Ref.Role != "" {
			in.Who = t.roleNames([]string{in.Ref.Role})[0]
		}
		out.Inputs = append(out.Inputs, in)
	}
	return out
}

type kitView struct {
	Name, Slug, Initials, Region, URL, PageURL, Image, Desc, Base string
	Genres                                                        []string
	Indexable, Empty, Ask                                         bool
	Bio, Photo, Logo                                              string
	Nights                                                        []publicNightBlock
	Releases                                                      []publicRel
	Replays                                                       []publicLiveRow
	Plot                                                          template.HTML
	Contact, ContactDate                                          string
	Langs                                                         []langLink
	Clip                                                          *kitClipView // W75
}

func (s *server) pressKitPage(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	k, err := s.st.PressKitOf(ctx, ws)
	if err != nil || !k.On {
		notFoundPage(w, r)
		return
	}
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	t := s.publicText(w, r)
	slug, base := p.Public.Slug, s.baseURL(r)
	v := kitView{Name: b.Name, Slug: slug, Initials: bandInitials(b.Name), Region: regionName(p.Region), Genres: p.Genres,
		Indexable: p.Public.Indexable, PageURL: base + "/p/" + slug, Base: base, Langs: t.Links(r)}
	v.URL = v.PageURL + "/perskit"
	v.Image = v.PageURL + "/og.jpg?v=" + bandCardKey(p.Public.Logo, b.Photo, b.Logo)
	if k.Bio {
		v.Bio = strings.TrimSpace(b.Bio)
	}
	if k.Photos {
		if b.Photo != 0 {
			v.Photo = "/p/" + slug + "/perskit/photo?v=" + strconv.FormatInt(b.Photo, 10)
		}
		if b.Logo != 0 {
			v.Logo = "/p/" + slug + "/perskit/logo?v=" + strconv.FormatInt(b.Logo, 10)
		}
		v.Nights, _ = s.publicPhotoBlock(ctx, ws, p) // only nights already public, under E77's rules
	}
	if k.Tracks {
		v.Releases = s.publicRelRows(ctx, ws, slug, b.Logo, t)
		for i := range v.Releases {
			v.Releases[i].Href = base + v.Releases[i].Href
		}
	}
	if k.Live {
		v.Replays = s.kitReplays(r, ws, t)
	}
	if k.Plot {
		if plot, err := s.st.StagePlot(ctx, ws); err == nil && plot.Rev > 0 {
			if body, _, err := s.stageBody(ctx, ws, 0, plot); err == nil {
				v.Plot = template.HTML(plotSection(t, kitPlot(t, body)))
			}
		}
	}
	v.Clip = s.kitClip(ctx, ws, p, k, t, base)
	if k.Contact {
		v.Contact, v.Ask = k.Text, p.Public.Ask
		if k.TextAt > 0 && k.Text != "" {
			v.ContactDate = t.Date(time.UnixMilli(k.TextAt).Format(time.DateOnly))
		}
	}
	v.Empty = v.Clip == nil && v.Bio == "" && v.Photo == "" && v.Logo == "" && len(v.Nights) == 0 && len(v.Releases) == 0 && len(v.Replays) == 0 && v.Plot == "" && v.Contact == "" && !v.Ask
	v.Desc = v.Bio
	if v.Desc == "" {
		v.Desc = strings.Join(append([]string{t.T("pub.kit.forVenues")}, v.Genres...), " · ")
	}
	v.Desc = strings.Join(strings.Fields(v.Desc), " ")
	if rs := []rune(v.Desc); len(rs) > 200 {
		v.Desc = string(rs[:199]) + "…"
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Content-Security-Policy", publicCSP("'none'"))
	if !v.Indexable {
		h.Set("X-Robots-Tag", "noindex, nofollow")
	}
	if err := pressKitTmpl.Execute(w, t, v); err != nil {
		serverErr(w, err)
	}
}

// pressKitImage: the group photo or logo while the kit and Foto's are on.
func (s *server) pressKitImage(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	if k, err := s.st.PressKitOf(ctx, ws); err != nil || !k.On || !k.Photos {
		notFoundPage(w, r)
		return
	}
	var mime string
	var data []byte
	var ver int64
	var err error
	if strings.HasSuffix(r.URL.Path, "/logo") {
		mime, data, ver, err = s.st.BandLogo(ctx, ws)
	} else {
		mime, data, ver, err = s.st.BandPhoto(ctx, ws)
	}
	if err != nil {
		notFoundPage(w, r)
		return
	}
	w.Header().Set("X-Robots-Tag", "noindex")
	serveSocialImage(w, r, mime, data, ver) // short-lived: unticking takes effect soon
}

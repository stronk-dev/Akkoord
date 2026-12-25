package server

import (
	"encoding/json"
	"errors"
	"html"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A set's group link (M21, band leader 25 Dec 2026: "Groepslink zoals
// datum"; UX §4bb, DESIGN §6). The passive member opens the set from its
// line in the group chat the night before, in whatever browser the chat
// app opens; the set's app page needs a session there. So a set's Delen
// hands the chat
//
//	POST /api/setlists/{id}/link   → {link: "/setlijst/{token}"} (made on first use, store/setlink.go)
//	GET  /setlijst/{token}         the set without sign-in, rate limited
//
// The page shows the band, the set's name, day and place, the order with
// each song's key and length (and the breaks), and per song its scat sheet
// as on the Lesbrief: chords, sections, part cues with singers numbered
// (M31), never lyrics, member names, item notes or the band's section
// names (rule 1). A signed-in member of the band who opens it lands on the
// set in the app. Real text and their own part come only on a personal link
// (the date's brief, W85, with the W91 gate). A link preview or crawler, a
// HEAD and a prefetch get only the generic card ("Een setlijst van je band").
// A lid revokes it in Band → Leden → Links; a deleted set ends it.

func (s *server) setLinkRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("POST /api/setlists/{id}/link", s.auth(s.setGroupLink))
	mux.HandleFunc("GET /setlijst/{token}", limits.limit(s.publicSetLink))
}

// setGroupLink: the set's group link, for Delen.
func (s *server) setGroupLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	tok, err := s.st.SetLink(r.Context(), member(r), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"link": "/setlijst/" + tok})
}

func setLinkGone(w http.ResponseWriter, r *http.Request) {
	t := textFor(requestLang(r))
	langHeaders(w, r, t.Lang)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusNotFound)
	io.WriteString(w, goneHTML(t, t.T("pub.set.title"), t.T("pub.g.goneH"), t.T("pub.set.gone")))
}

// setLinkSong: one song of the set as the group link shows it.
type setLinkSong struct {
	lessonSongView
	Length int // seconds, from the song's Duration field; 0 unknown
}

// setLinkRow: one line of the order: a song (N > 0) or a break.
type setLinkRow struct {
	N      int
	Title  string
	Key    string
	Length int
	Break  bool
}

func (s *server) publicSetLink(w http.ResponseWriter, r *http.Request) {
	lessonHeaders(w)
	tok := r.PathValue("token")
	if !strings.HasPrefix(tok, "l") || len(tok) > 64 {
		setLinkGone(w, r)
		return
	}
	ctx := r.Context()
	l, err := s.st.ResolveShareLink(ctx, tok)
	if err != nil || l.Kind != "setlist" || l.Rights != "public-scat" {
		setLinkGone(w, r)
		return
	}
	sl, err := s.st.Setlist(ctx, l.WorkspaceID, l.TargetID)
	if err != nil {
		setLinkGone(w, r)
		return
	}
	t := s.publicText(w, r)
	e := html.EscapeString
	head := `<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">` +
		appCardMeta(s.baseURL(r), t.Lang, "set")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	// A preview fetcher builds its card from the generic tags alone (W91):
	// no band, set, song or day.
	if previewFetch(r) {
		io.WriteString(w, head+`<title>`+e(appCardText[t.Lang]["set"][0])+`</title></head><body></body></html>`)
		return
	}
	// A signed-in member of the band gets the full set in the app.
	if c, err := r.Cookie(sessionCookie); err == nil {
		if slug, ok := s.st.SetLinkSession(ctx, c.Value, l.WorkspaceID); ok {
			http.Redirect(w, r, setAppPath(slug, sl.ID), http.StatusSeeOther)
			return
		}
	}
	band, slug := s.st.SetLinkBand(ctx, l.WorkspaceID)
	var body setBody
	json.Unmarshal(sl.Body, &body)
	brief := store.LessonBrief{Scat: true, Ref: l.Ref} // the scat sheet, seeded per link and song
	items := s.lessonItems(ctx, l.WorkspaceID, sl)
	byItem := map[int]lessonItem{}
	for _, x := range items {
		byItem[x.Item] = x
	}
	var rows []setLinkRow
	var songs []setLinkSong
	total := 0
	for i, it := range body.Items {
		if it.Break {
			if len(rows) > 0 && !rows[len(rows)-1].Break {
				rows = append(rows, setLinkRow{Break: true})
			}
			continue
		}
		x, ok := byItem[i]
		if !ok {
			continue
		}
		sv := s.lessonSong(x.doc, x.set, brief, false) // an open link: singers numbered (M31)
		sv.Grips, sv.Moved = nil, false
		sv.Anchor = "s" + strconv.Itoa(x.N)
		n := scat.Length(x.doc.Body)
		total += n
		songs = append(songs, setLinkSong{lessonSongView: sv, Length: n})
		rows = append(rows, setLinkRow{N: x.N, Title: sv.Title, Key: sv.Key, Length: n})
	}
	if n := len(rows); n > 0 && rows[n-1].Break {
		rows = rows[:n-1]
	}

	var sb strings.Builder
	sb.WriteString(head + `<title>` + e(sl.Name) + ` · ` + e(band) + `</title><style>` + plotCSS + `
h2{font:700 18px Archivo,Inter,system-ui,sans-serif;margin:18px 0 6px}h3{font:700 16px Archivo,Inter,system-ui,sans-serif;margin:0}
.song{border-top:1px solid #d8d2ca;padding:14px 0}.meta{color:#6b645c;margin:2px 0 8px}
.order{list-style:none;padding:0;margin:0 0 8px}.order li{display:flex;gap:10px;align-items:baseline;border-top:1px solid #eee7df;padding:8px 0}
.order a{flex:1;min-width:0;color:inherit;text-decoration:none;font-weight:650;min-height:24px}.order .k,.order .d{color:#6b645c;font-variant-numeric:tabular-nums;white-space:nowrap}
.order .brk{justify-content:center;color:#6b645c;font-size:13px;text-transform:uppercase;letter-spacing:.05em}
.sec{margin:8px 0}.sec h4{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#6b645c;margin:0 0 3px}
.bars{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 4px}.bar{min-width:64px;flex:0 1 auto;border-left:2px solid #141210;padding:4px 10px 4px 8px;background:#f6f3ef;border-radius:0 6px 6px 0;font-weight:650;white-space:nowrap}
.bar+.bar{border-left-color:#d8d2ca}.rep{align-self:center;font-size:12px;font-weight:700;color:#6b645c;padding:0 4px}.cue{margin:4px 0 2px;font-size:13px;font-style:italic;color:#6b645c}.ln{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;white-space:pre;overflow-x:auto;margin:2px 0;color:#6b645c}
.member{border:1px solid #d8d2ca;border-radius:10px;padding:10px 14px;margin:14px 0}.member a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:10px;background:#141210;color:#fff;text-decoration:none;font-weight:700}
` + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(sl.Name) + `</h1><p class="sub">` + e(t.T("pub.set.sub", "band", band)) + `</p>`)
	var when []string
	if body.Date != "" {
		when = append(when, t.Long(body.Date))
	}
	if body.Place != "" {
		when = append(when, body.Place)
	}
	if len(when) > 0 {
		sb.WriteString(`<p class="meta">` + e(strings.Join(when, " · ")) + `</p>`)
	}
	if len(songs) == 0 {
		sb.WriteString(`<p class="meta">` + e(t.T("pub.set.empty")) + `</p>`)
	} else {
		sum := t.N("pub.set.songs", len(songs))
		if total > 0 {
			sum += " · " + t.T("pub.set.minutes", "n", (total+30)/60)
		}
		sb.WriteString(`<h2>` + e(t.T("pub.set.order")) + `</h2><p class="meta">` + e(sum) + `</p><ol class="order">`)
		for _, x := range rows {
			if x.Break {
				sb.WriteString(`<li class="brk">` + e(t.T("pub.set.break")) + `</li>`)
				continue
			}
			sb.WriteString(`<li><a href="#s` + strconv.Itoa(x.N) + `">` + strconv.Itoa(x.N) + `. ` + e(x.Title) + `</a>`)
			if x.Key != "" {
				sb.WriteString(`<span class="k">` + e(x.Key) + `</span>`)
			}
			if x.Length > 0 {
				sb.WriteString(`<span class="d">` + e(mmss(x.Length)) + `</span>`)
			}
			sb.WriteString(`</li>`)
		}
		sb.WriteString(`</ol><p class="meta">` + e(t.T("pub.g.scatNote")) + `</p>`)
		for i, x := range songs {
			sb.WriteString(`<section class="song" id="` + e(x.Anchor) + `"><h3>` + strconv.Itoa(i+1) + `. ` + e(x.Title) + `</h3>`)
			var meta []string
			if x.Artist != "" {
				meta = append(meta, e(x.Artist))
			}
			if x.Key != "" {
				meta = append(meta, e(t.T("pub.g.key", "key", x.Key)))
			}
			if x.Capo > 0 {
				meta = append(meta, e(t.T("pub.g.capo", "n", x.Capo)))
			}
			if x.Tempo > 0 {
				meta = append(meta, e(t.T("pub.g.tempo", "n", x.Tempo)))
			}
			if x.Length > 0 {
				meta = append(meta, e(mmss(x.Length)))
			}
			if len(meta) > 0 {
				sb.WriteString(`<p class="meta">` + strings.Join(meta, " · ") + `</p>`)
			}
			if strings.TrimSpace(x.Sheet) != "" {
				sb.WriteString(chartHTML(x.Sheet))
			}
			sb.WriteString(`</section>`)
		}
	}
	// A member who opened it in a browser without their session: one way in,
	// back to this set in the app, with the text and their own part.
	sb.WriteString(`<div class="member"><p class="meta">` + e(t.T("pub.set.memberLine")) + `</p><a href="` + e(setAppPath(slug, sl.ID)) + `">` + e(t.T("pub.set.signIn")) + `</a></div>`)
	sb.WriteString(`<p class="foot">` + e(t.T("pub.set.foot", "band", band)) + ` <a href="/privacy">` + e(t.T("pub.privacy")) + `</a></p>`)
	sb.WriteString(langSwitchHTML(t, r))
	sb.WriteString(`</body></html>`)
	io.WriteString(w, sb.String())
}

// setAppPath: the set's page in the app, under its band.
func setAppPath(slug string, id int64) string {
	if slug == "" {
		return "/setlijsten/" + strconv.FormatInt(id, 10)
	}
	return "/b/" + url.PathEscape(slug) + "/setlijsten/" + strconv.FormatInt(id, 10)
}

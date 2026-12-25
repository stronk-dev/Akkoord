package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The personal gig brief (DESIGN §13, docs/UX.md Draaiboek): one link per
// outsider, made from the gig's line-up for one invaller or quiet member,
// so they know what to play without an account. The routes are in brief.go.
// What the page may show is the allowlist below (personalView); song text
// leaves only as scat (rule 1, scat.Sheet seeded per link and song), unless a
// lid ticked *Met echte tekst* for this one person's link (W85, the rule's
// one exception): then that link alone shows the band's own sheet.

// briefSong: one song of the gig's set as a personal brief resolves it.
type briefSong struct {
	Item SetItem
	Doc  store.SongDoc
	Join bool // runs on from the song before it in the brief: one medley slot (E88)
}

// briefSet: the songs of a setlist in order, each in the version the set
// pins (as the Lesbrief); deleted songs and breaks left out.
func (s *server) briefSet(r *http.Request, ws, setlist int64) []briefSong {
	ctx := r.Context()
	sl, err := s.st.Setlist(ctx, ws, setlist)
	if err != nil {
		return nil
	}
	var body setBody
	json.Unmarshal(sl.Body, &body)
	var out []briefSong
	prev := -2 // the item index of the last song kept
	for i, it := range body.Items {
		if it.Song == 0 {
			continue
		}
		d, err := s.st.Song(ctx, ws, it.Song)
		if err != nil || d.VersionOf != 0 {
			continue
		}
		join := it.Join && prev == i-1
		prev = i
		if it.Version != 0 {
			if x, err := s.st.Song(ctx, ws, it.Version); err == nil && x.VersionOf == it.Song {
				d = x
			}
		}
		out = append(out, briefSong{it, d, join})
	}
	return out
}

// briefDate: the songs of the brief's date (M23): its set, or without one
// the songs of its rehearsal programme in order, each song once (a programme
// may come back to a song for another section), in the band's version.
func (s *server) briefDate(r *http.Request, ws int64, ev store.Event) []briefSong {
	if ev.Setlist != 0 {
		return s.briefSet(r, ws, ev.Setlist)
	}
	l, err := s.st.DateSongs(r.Context(), ws, ev.ID)
	if err != nil {
		return nil
	}
	var out []briefSong
	seen := map[int64]bool{}
	for _, x := range l.Songs {
		if seen[x.Song] {
			continue
		}
		seen[x.Song] = true
		d, err := s.st.Song(r.Context(), ws, x.Song)
		if err != nil || d.VersionOf != 0 {
			continue
		}
		out = append(out, briefSong{Item: SetItem{Song: x.Song}, Doc: d})
	}
	return out
}

// briefSetSongs: the song ids of the brief's date (the reference takes are per song).
func (s *server) briefSetSongs(r *http.Request, ws int64, ev store.Event) []int64 {
	var ids []int64
	for _, x := range s.briefDate(r, ws, ev) {
		if !slices.Contains(ids, x.Item.Song) {
			ids = append(ids, x.Item.Song)
		}
	}
	return ids
}

// briefChapter: the chapter of rec that is song's reference take.
func briefChapter(rec store.Recording, ref store.BriefRef, song int64) (recChapter, bool) {
	var chs []recChapter
	json.Unmarshal(rec.Chapters, &chs)
	for _, c := range chs {
		if c.Song == song && (ref.Chapter == "" || c.ID == ref.Chapter) && c.ID != "" {
			return c, true
		}
	}
	return recChapter{}, false
}

// briefWhole: the chapter is the whole recording (a take of one song), so
// the original can be played as it is, without a cut.
func briefWhole(rec store.Recording, c recChapter) bool {
	var skips []recSpan
	json.Unmarshal(rec.Skips, &skips)
	return len(skips) == 0 && c.Start <= 1 && c.End >= rec.Duration-1
}

// briefRefState: "play" when the reference take of song can be heard on the
// link now, "wait" while this server cuts it, "" when it cannot.
func (s *server) briefRefState(r *http.Request, ws, song int64, ref store.BriefRef) (store.Recording, recChapter, string) {
	if s.recDir == "" {
		return store.Recording{}, recChapter{}, ""
	}
	rec, err := s.st.Recording(r.Context(), ws, ref.Recording)
	if err != nil {
		return rec, recChapter{}, ""
	}
	c, ok := briefChapter(rec, ref, song)
	if !ok {
		return rec, c, ""
	}
	if briefWhole(rec, c) {
		return rec, c, "play"
	}
	if _, err := os.Stat(s.derivedPath(rec.ID, chapterFile(rec.Rev, c.ID))); err == nil {
		return rec, c, "play"
	}
	if !s.derives("chapter") {
		return rec, c, ""
	}
	// A cut that failed is not promised again; a newer edit of the
	// recording (a higher rev) asks for a new cut.
	var state string
	var rev int64
	s.st.DB.QueryRowContext(r.Context(), `SELECT state, coalesce(json_extract(spec_json,'$.rev'),0) FROM jobs WHERE workspace_id=? AND recording_id=? AND kind='chapter' AND chapter=?`,
		ws, rec.ID, c.ID).Scan(&state, &rev)
	if state == "failed" && rev >= rec.Rev {
		return rec, c, ""
	}
	return rec, c, "wait"
}

// briefCut asks once for the cut of a reference take (deduplicated by the
// job queue: a queued or running cut is left alone, a failed one is not retried).
func (s *server) briefCut(ws int64, rec store.Recording, c recChapter, by int64) {
	if s.jobs != nil {
		s.jobs.derive(store.JobSpec{Workspace: ws, Recording: rec.ID, Kind: "chapter", Chapter: c.ID, Input: store.JobInput{By: by, Rev: rec.Rev}})
	}
}

// briefCutRefs asks for the cuts of the set's reference takes that are not
// there yet, so the person hears each song's take, not the whole rehearsal.
func (s *server) briefCutRefs(r *http.Request, ws, event int64) {
	if s.recDir == "" || s.jobs == nil || !s.derives("chapter") {
		return
	}
	e, err := s.st.Event(r.Context(), ws, event)
	if err != nil {
		return
	}
	songs := s.briefSetSongs(r, ws, e)
	refs, err := s.st.BriefRefs(r.Context(), ws, songs)
	if err != nil {
		return
	}
	by := member(r).ID
	for _, song := range songs {
		ref, ok := refs[song]
		if !ok {
			continue
		}
		rec, c, state := s.briefRefState(r, ws, song, ref)
		if state == "wait" {
			s.briefCut(ws, rec, c, by)
		}
	}
}

// personalView is everything a personal brief may show: the allowlist.
type personalView struct {
	Band, Day, Until, Place, Start string
	Kind                           string // optreden | repetitie (W33: one person's rehearsal briefing)
	Person                         string
	Roles                          []string         // the parts they play that night
	NotInLineup                    bool             // a member the line-up no longer has
	Details                        store.GigDetails // Public() plus contact, phone, catering
	Fee                            int64            // cents, this person's only
	Songs                          []personalSong
	Reserve                        []personalSong  // the evening's Achter de hand, by title (W84)
	Wait                           bool            // some reference takes are still being cut
	Answer                         string          // the person's reply: "ja", "nee" or ""
	CanAnswer                      bool            // until the gig's day
	Changed                        store.GigChange // set and times changed since the link was made (S87)
	Reading                        briefReading    // how their part reads the sheet (W81)
	Folded                         bool            // some lane of another part is folded
	Lyrics                         bool            // a lid ticked Met echte tekst for this link (W85)
	Gate                           bool            // ticked, not yet opened on this device: scat and Songtekst tonen (W91)
	Varies                         bool            // their part differs per song (W86)
}

type personalSong struct {
	Song int64
	lessonSongView
	Ref    string // "play", "wait" or ""
	Join   bool   // runs on from the song before it: the same medley slot (E88)
	Medley string // the medley's name, on its first song
	// W81: the person's own part.
	Written string     // the written key's label ("B♭") when the sheet is in it
	Concert string     // the key it sounds in
	Form    []formStep // the road map before the sheet
	// W86: the part in this song's own Bezetting.
	Part  briefPart
	Roles []string // what they play in this song, when it follows the Bezetting
	Out   bool     // they sit this song out
}

func (s *server) personalBrief(r *http.Request, t pubText, ws store.Workspace, ev store.Event, b store.Brief) (personalView, error) {
	ctx := r.Context()
	v := personalView{Band: ws.Name, Kind: ev.Kind, Day: t.Long(ev.Day), Until: t.Long(briefUntil(ev)), Place: ev.Place, Start: ev.Start, Person: b.Name,
		Answer: b.Answer, CanAnswer: ev.Day >= time.Now().Format(time.DateOnly)}
	if ev.Details != nil {
		v.Details = ev.Details.Public()
		v.Details.Contact, v.Details.Phone, v.Details.Catering = ev.Details.Contact, ev.Details.Phone, ev.Details.Catering
	}
	// The part follows the line-up for a member; for someone outside the
	// band it is what the band tapped when making the link.
	if b.Member != 0 {
		l, _, err := s.st.EventLineup(ctx, ws.ID, ev.ID)
		if err != nil {
			return v, err
		}
		for _, sl := range l {
			if sl.Member == b.Member && sl.Role != "" && !slices.Contains(v.Roles, sl.Role) {
				v.Roles = append(v.Roles, sl.Role)
			}
		}
		v.NotInLineup = len(v.Roles) == 0
	} else if b.Role != "" {
		v.Roles = []string{b.Role}
	}
	// W86: a member's part follows each song's own Bezetting for that
	// evening (the date's swap per role, W71, and a decision per song); the
	// line-up's roles stay when the Bezetting has them in no song.
	var songParts map[[2]int64]store.SongPartsOf
	perSong := false
	if b.Member != 0 {
		var err error
		if songParts, perSong, err = s.st.EventSongParts(ctx, ws.ID, ev.ID, b.Member); err != nil {
			return v, err
		}
	}
	v.Lyrics = b.Lyrics
	v.Fee = b.Fee
	if b.MemberFee > 0 {
		v.Fee = b.MemberFee
	}
	v.Changed, _ = s.st.GigChanges(ctx, ws.ID, ev.ID, b.CreatedAt, true)
	set := s.briefDate(r, ws.ID, ev)
	if len(set) == 0 {
		return v, nil
	}
	ids := make([]int64, 0, len(set))
	for _, x := range set {
		ids = append(ids, x.Item.Song)
	}
	refs, err := s.st.BriefRefs(ctx, ws.ID, ids)
	if err != nil {
		return v, err
	}
	sc := store.LessonBrief{Scat: true, Ref: b.Ref} // the scat sheet, seeded per link and song
	v.Reading = readingFor(v.Roles)
	// Their part that night, kept before the Bezetting takes over the head.
	lineup, lineupReading := v.Roles, v.Reading
	if perSong { // the head names what they play in the set's songs
		if !slices.ContainsFunc(set, func(x briefSong) bool { return len(songParts[[2]int64{x.Item.Song, x.Item.Version}].Labels) > 0 }) {
			perSong = false
		} else {
			v.Roles, v.NotInLineup, v.Reading = nil, false, briefReading{}
		}
	}
	// one: a song as this person reads it, in the given part (W81, W85, W86).
	one := func(x briefSong, part briefPart, reading briefReading) personalSong {
		// A personal link: the singers by name (M31).
		sv := s.lessonSong(x.Doc, x.Item, sc, true)
		if b.Lyrics { // the band's own sheet, for this one person (W85)
			sv.Sheet = scat.TransposeChart(strings.TrimRight(scat.Text(x.Doc.Body), "\n"), x.Item.Transpose, scat.FlatKey(sv.Key))
		}
		sv.Grips, sv.Moved = nil, false
		ps := personalSong{Song: x.Item.Song, lessonSongView: sv, Join: x.Join, Medley: x.Item.Medley, Part: part}
		if n := reading.Semis; n != 0 { // the written key, as Blad lezen Automatisch
			ps.Written, ps.Concert = reading.Label, sv.Key
			if sv.Key != "" {
				ps.Key = scat.TransposeKey(sv.Key, n)
			}
			ps.Sheet = scat.TransposeChart(sv.Sheet, n, scat.FlatKey(ps.Key))
		}
		// Their own sung lines (W79): their vocal parts in this song and their name.
		ps.Part.Voices, ps.Part.Keys = scat.MyVoices(ps.Part.Roles, b.Name), scat.PlaysKeys(ps.Part.Roles)
		if ps.Part.Out {
			ps.Part.Voices, ps.Part.Keys = nil, false
		}
		ps.Form = briefForm(x.Doc.Body, ps.Part)
		for _, l := range scat.SheetLanes(ps.Sheet) {
			v.Folded = v.Folded || !ps.Part.own(l.Name)
		}
		return ps
	}
	var first []string
	for i, x := range set {
		reading := v.Reading
		part := briefPart{Roles: v.Roles, Lyrics: b.Lyrics}
		var roles []string
		out := false
		if perSong {
			own := songParts[[2]int64{x.Item.Song, x.Item.Version}]
			roles, out = own.Labels, len(own.Labels) == 0
			part = briefPart{Roles: own.Words, Out: out, Lyrics: b.Lyrics}
			reading = readingFor(own.Words)
			v.Reading.Ask = v.Reading.Ask || reading.Ask
			for _, r := range own.Labels {
				if !slices.ContainsFunc(v.Roles, func(x string) bool { return strings.EqualFold(x, r) }) {
					v.Roles = append(v.Roles, r)
				}
			}
			if i == 0 {
				first = own.Labels
			}
			v.Varies = v.Varies || !slices.Equal(first, own.Labels)
		}
		ps := one(x, part, reading)
		ps.Roles, ps.Out = roles, out
		if ref, ok := refs[x.Item.Song]; ok {
			var rec store.Recording
			var c recChapter
			rec, c, ps.Ref = s.briefRefState(r, ws.ID, x.Item.Song, ref)
			if ps.Ref == "wait" { // a reference set after the link was made gets its cut on the next view
				s.briefCut(ws.ID, rec, c, 0)
			}
			v.Wait = v.Wait || ps.Ref == "wait"
		}
		v.Songs = append(v.Songs, ps)
	}
	// Achter de hand (W84, I15 R4): the evening's reserve under the set, by
	// title, each in the band's version and key; their part is the one the
	// song's Bezetting gives them, else their part that night. No reference
	// takes: those stay the set's.
	if ev.Setlist == 0 {
		return v, nil
	}
	sl, err := s.st.Setlist(ctx, ws.ID, ev.Setlist)
	if err != nil {
		return v, nil
	}
	var body setBody
	json.Unmarshal(sl.Body, &body)
	docs, err := s.eveningReserve(ctx, ws.ID, body)
	if err != nil {
		return v, err
	}
	for _, d := range docs {
		x := briefSong{Item: SetItem{Song: d.ID}, Doc: d}
		part, reading, roles := briefPart{Roles: lineup, Lyrics: b.Lyrics}, lineupReading, []string(nil)
		if own := songParts[[2]int64{d.ID, 0}]; perSong && len(own.Labels) > 0 {
			part, reading, roles = briefPart{Roles: own.Words, Lyrics: b.Lyrics}, readingFor(own.Words), own.Labels
		} else if perSong {
			roles = lineup
		}
		ps := one(x, part, reading)
		ps.Roles = roles
		v.Reserve = append(v.Reserve, ps)
	}
	return v, nil
}

// euro: cents as "€ 75,00" ("€75.00" in English).
func euro(c int64) string { return fmt.Sprintf("€ %d,%02d", c/100, c%100) }

func (t pubText) euro(c int64) string {
	switch t.Lang {
	case "en":
		return fmt.Sprintf("€%d.%02d", c/100, c%100)
	case "de", "fr":
		return fmt.Sprintf("%d,%02d €", c/100, c%100)
	}
	return euro(c)
}

func personalBriefPage(t pubText, r *http.Request, v personalView, origin, base string) string {
	e := html.EscapeString
	var sb strings.Builder
	what := t.T("pub.p.gig")
	if v.Kind == "repetitie" {
		what = t.T("pub.p.rehearsal")
	}
	title := what + " · " + v.Band + " · " + v.Day
	desc := t.T("pub.g.personalDesc", "name", v.Person)
	sb.WriteString(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">`)
	sb.WriteString(linkCardMeta(origin, title, desc))
	sb.WriteString(`<title>` + e(title) + `</title><style>` + plotCSS + `
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:0 0 14px}dt{color:#6b645c}dd{margin:0;overflow-wrap:anywhere}
a{color:#141210}h2{font:700 18px Archivo,Inter,system-ui,sans-serif;margin:18px 0 6px}h3{font:700 16px Archivo,Inter,system-ui,sans-serif;margin:0}
.who{font-size:17px;margin:6px 0 2px}.who b{font-weight:700}.warn{background:#fdf1ee;border-left:3px solid #e2462c;padding:8px 10px;border-radius:0 6px 6px 0}
.fee{font-size:17px;background:#f6f3ef;border-radius:8px;padding:8px 12px;display:inline-block;margin:4px 0 0}
.cal{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid #d8d2ca;border-radius:8px;text-decoration:none;font-weight:650;margin:4px 0 8px}
.over{padding-left:1.6em;margin:0 0 6px}.over li{margin:3px 0}.over a{text-decoration:none}.over span{color:#6b645c}
.song{border-top:1px solid #d8d2ca;padding:14px 0}.meta{color:#6b645c;margin:2px 0 8px}
.sec{margin:8px 0}.sec h4{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#6b645c;margin:0 0 3px}
.bars{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 4px}.bar{min-width:64px;flex:0 1 auto;border-left:2px solid #141210;padding:4px 10px 4px 8px;background:#f6f3ef;border-radius:0 6px 6px 0;font-weight:650;white-space:nowrap}
.bar+.bar{border-left-color:#d8d2ca}.rep{align-self:center;font-size:12px;font-weight:700;color:#6b645c;padding:0 4px}.ln{font:13px/1.35 ui-monospace,Menlo,Consolas,monospace;white-space:pre;overflow-x:auto;margin:2px 0;color:#6b645c}
.ref{margin:8px 0 0}.ref audio{display:block;width:100%;margin-top:4px}
.form{list-style:none;display:flex;flex-wrap:wrap;gap:6px;padding:0;margin:4px 0 10px}.form li{border:1px solid #d8d2ca;border-radius:999px;padding:3px 10px;font-weight:650;white-space:nowrap}
.form li.mine{background:#141210;border-color:#141210;color:#fff}.form .n,.form .x{font-weight:500;color:#6b645c}.form li.mine .n,.form li.mine .x{color:#e9e4dd}
.songpart{margin:0 0 6px;font-size:15px}.songpart.sitout{color:#6b645c;font-style:italic}.cue{margin:4px 0 2px;font-size:13px;font-style:italic;color:#6b645c}.ly{margin:2px 0 6px;font-size:16px;line-height:1.45;overflow-wrap:anywhere}
.cue.mine{color:#b63521;font-weight:700;font-style:normal}.ln.mine,.ly.mine{font-weight:700;color:#141210;background:#f2c94c33;border-radius:3px}.form .h{font-weight:700;font-size:12px;letter-spacing:.04em;color:#b63521}.form li.mine .h{color:#f2c94c}
.lane{margin:4px 0;border-left:2px solid #d8d2ca;padding-left:8px}.lane.mine{border-left-color:#141210}
.lane summary{display:flex;align-items:center;gap:4px;min-height:44px;font-size:13px;font-weight:700;color:#6b645c;list-style:none}.lane summary::-webkit-details-marker{display:none}
.lane summary::before{content:"";width:0;height:0;border:5px solid transparent;border-left:6px solid currentColor;border-right:0;margin-right:6px;transition:transform .15s}.lane[open]>summary::before{transform:rotate(90deg)}.lane.mine summary{color:#141210}.lane summary span{font-weight:500}
.rsvp{background:#f6f3ef;border-radius:10px;padding:10px 12px;margin:10px 0}.rsvp p{margin:0 0 8px}.rsvp form{display:flex;flex-wrap:wrap;gap:8px}
.said.yes b{color:#1d7a46}.said.no b{color:#b0341f}
.btn{min-height:44px;padding:0 16px;border:1px solid #d8d2ca;border-radius:8px;background:#fff;color:#141210;font:650 15px Inter,system-ui,sans-serif;cursor:pointer}
.btn.pri{background:#141210;border-color:#141210;color:#fff}
.gate{background:#f6f3ef;border-radius:10px;padding:10px 12px;margin:10px 0}.gate p{margin:0 0 8px}
` + changedCSS + langCSS + `</style></head><body>`)
	sb.WriteString(`<h1>` + e(what) + ` · ` + e(v.Band) + `</h1><p class="sub">` + e(v.Day))
	if v.Place != "" {
		sb.WriteString(` · ` + e(v.Place))
	}
	sb.WriteString(`</p>` + changedHTML(t, v.Changed) + `<p class="who">` + e(t.T("pub.g.for")) + ` <b class="person">` + e(v.Person) + `</b>`)
	if len(v.Roles) > 0 {
		sb.WriteString(` · ` + e(t.T("pub.g.yourPart")) + ` <b class="role">` + e(strings.Join(t.roleNames(v.Roles), ", ")) + `</b>`)
	}
	sb.WriteString(`</p>`)
	// Ik speel mee (E14): the band counts someone outside it on the part
	// only once they confirm; Toch niet takes it back until the gig.
	if v.CanAnswer || v.Answer != "" {
		sb.WriteString(`<div class="rsvp" id="meedoen">`)
		switch v.Answer {
		case "ja":
			sb.WriteString(`<p class="said yes"><b>` + e(t.T("pub.g.saidYes")) + `</b> ` + e(t.T("pub.g.bandKnows")) + `</p>`)
		case "nee":
			sb.WriteString(`<p class="said no"><b>` + e(t.T("pub.g.saidNo")) + `</b> ` + e(t.T("pub.g.bandKnows")) + `</p>`)
		default:
			sb.WriteString(`<p class="said">` + e(t.T("pub.g.askPlay")) + `</p>`)
		}
		if v.CanAnswer {
			sb.WriteString(`<form method="post" action="` + e(base+"/antwoord") + `">`)
			switch v.Answer {
			case "ja":
				sb.WriteString(`<button class="btn" name="answer" value="nee">` + e(t.T("pub.g.notAfterAll")) + `</button>`)
			case "nee":
				sb.WriteString(`<button class="btn pri" name="answer" value="ja">` + e(t.T("pub.g.yesAfterAll")) + `</button>`)
			default:
				sb.WriteString(`<button class="btn pri" name="answer" value="ja">` + e(t.T("pub.g.yes")) + `</button><button class="btn" name="answer" value="nee">` + e(t.T("pub.g.no")) + `</button>`)
			}
			sb.WriteString(`</form>`)
		}
		sb.WriteString(`</div>`)
	}
	if v.NotInLineup {
		sb.WriteString(`<p class="warn">` + e(t.T("pub.g.notInLineup")) + `</p>`)
	}
	d := v.Details
	if d.SetStart == "" {
		d.SetStart = v.Start
	}
	var times []string
	rows := [][2]string{{t.T("pub.g.load"), d.LoadIn}, {t.T("pub.g.soundcheck"), d.Soundcheck}, {t.T("pub.g.doors"), d.Doors}, {t.T("pub.g.setStart"), d.SetStart}, {t.T("pub.g.setEnd"), d.SetEnd}, {t.T("pub.g.curfew"), d.Curfew}}
	if v.Kind == "repetitie" { // a rehearsal has no draaiboek: only when it begins
		rows = [][2]string{{t.T("pub.g.begins"), v.Start}}
	}
	for _, x := range rows {
		if x[1] != "" {
			times = append(times, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if len(times) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.times") + `</h2><dl class="times">` + strings.Join(times, "") + `</dl>`)
	}
	var facts []string
	for _, x := range [][2]string{{t.T("pub.g.place"), v.Place}, {t.T("pub.g.address"), d.Address}, {t.T("pub.g.parking"), d.Parking}} {
		if x[1] != "" {
			facts = append(facts, `<dt>`+x[0]+`</dt><dd>`+e(x[1])+`</dd>`)
		}
	}
	if d.Contact != "" || d.Phone != "" {
		c := e(d.Contact)
		if d.Phone != "" {
			tel := strings.Map(func(r rune) rune {
				if r == '+' || r >= '0' && r <= '9' {
					return r
				}
				return -1
			}, d.Phone)
			c = strings.TrimSpace(c + ` <a href="tel:` + e(tel) + `">` + e(d.Phone) + `</a>`)
		}
		facts = append(facts, `<dt>`+t.T("pub.g.contact")+`</dt><dd class="contact">`+c+`</dd>`)
	}
	if d.Catering != "" {
		facts = append(facts, `<dt>`+t.T("pub.g.food")+`</dt><dd class="catering">`+e(d.Catering)+`</dd>`)
	}
	if len(facts) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.where") + `</h2><dl class="facts">` + strings.Join(facts, "") + `</dl>`)
	}
	sb.WriteString(`<a class="cal" href="` + e(base+"/agenda.ics") + `">` + t.T("pub.g.ics") + `</a>`)
	if v.Fee > 0 {
		sb.WriteString(`<h2>` + e(t.T("pub.g.fee")) + `</h2><p class="fee">` + e(t.T("pub.g.feeFor")) + ` <b>` + t.euro(v.Fee) + `</b></p>`)
	}
	// songBody: a song's facts, their part in it, its road map, the sheet and
	// the reference take; the caller wrote the section's head.
	songBody := func(x personalSong) {
		var meta []string
		if x.Artist != "" {
			meta = append(meta, e(x.Artist))
		}
		if x.Key != "" {
			meta = append(meta, e(t.T("pub.g.key", "key", x.Key)))
		}
		if x.Written != "" && x.Concert != "" {
			meta = append(meta, e(t.T("pub.g.written", "written", x.Written, "concert", x.Concert)))
		} else if x.Written != "" {
			meta = append(meta, e(x.Written))
		}
		if x.Capo > 0 {
			meta = append(meta, e(t.T("pub.g.capo", "n", x.Capo)))
		}
		if x.Tempo > 0 {
			meta = append(meta, e(t.T("pub.g.tempo", "n", x.Tempo)))
		}
		if len(meta) > 0 {
			sb.WriteString(`<p class="meta">` + strings.Join(meta, " · ") + `</p>`)
		}
		switch { // W86: their part in this song, when it is not the same in every song
		case x.Out:
			sb.WriteString(`<p class="songpart sitout">` + e(t.T("pub.g.sitOut")) + `</p>`)
		case v.Varies && len(x.Roles) > 0:
			sb.WriteString(`<p class="songpart">` + e(t.T("pub.g.yourPart")) + ` <b>` + e(strings.Join(t.roleNames(x.Roles), ", ")) + `</b></p>`)
		}
		sb.WriteString(formHTML(t, x.Form))
		if strings.TrimSpace(x.Sheet) != "" {
			sb.WriteString(chartPartHTML(t, x.Sheet, &x.Part))
		}
		switch x.Ref {
		case "play":
			sb.WriteString(`<div class="ref"><b>` + e(t.T("pub.g.ref")) + `</b><audio controls preload="none" src="` + e(base+"/referentie/"+strconv.FormatInt(x.Song, 10)) + `"></audio></div>`)
		case "wait":
			sb.WriteString(`<p class="meta ref">` + e(t.T("pub.g.refWait")) + `</p>`)
		}
		sb.WriteString(`</section>`)
	}
	if len(v.Songs) > 0 {
		sb.WriteString(`<h2>` + t.T("pub.g.setlist") + `</h2><ol class="over">`)
		// One numbered slot per song or medley (E88): a medley's songs follow
		// one another in its line, each with its own key and tempo.
		slot := make([]int, len(v.Songs)) // the slot number of each song
		size := map[int]int{}             // songs per slot
		n := 0
		for i, x := range v.Songs {
			if !x.Join || i == 0 {
				n++
			}
			slot[i] = n
			size[n]++
		}
		pos := map[int]int{}
		for i, x := range v.Songs {
			var meta []string
			if x.Key != "" {
				meta = append(meta, e(x.Key))
			}
			if x.Tempo > 0 {
				meta = append(meta, strconv.Itoa(x.Tempo)+" bpm")
			}
			medley := size[slot[i]] > 1
			first := i == 0 || slot[i-1] != slot[i]
			if first {
				sb.WriteString(`<li>`)
				if medley {
					label := "Medley"
					if x.Medley != "" {
						label += " · " + e(x.Medley)
					}
					sb.WriteString(`<b class="medley">` + label + `:</b> `)
				}
			} else {
				sb.WriteString(` → `)
			}
			sb.WriteString(`<a href="#s` + strconv.Itoa(i+1) + `">` + e(x.Title) + `</a>`)
			if len(meta) > 0 {
				sb.WriteString(` <span>· ` + strings.Join(meta, " · ") + `</span>`)
			}
			if i == len(v.Songs)-1 || slot[i+1] != slot[i] {
				sb.WriteString(`</li>`)
			}
		}
		note := "pub.g.scatNote"
		if v.Lyrics {
			note = "pub.g.lyricsNote"
		}
		sb.WriteString(`</ol>`)
		if len(v.Reserve) > 0 {
			sb.WriteString(`<p class="meta resjump"><a href="#reserve">` + e(t.N("pub.g.reserveJump", len(v.Reserve))) + `</a></p>`)
		}
		if v.Gate { // the text loads only once the person taps (W91, brieftext.go)
			sb.WriteString(`<form class="gate" id="tekst" method="post" action="` + e(base+"/tekst") + `"><p>` + e(t.T("pub.g.lyricsGate")) + `</p><button class="btn pri">` + e(t.T("pub.g.lyricsShow")) + `</button></form>`)
		} else {
			sb.WriteString(`<p class="meta">` + e(t.T(note)) + `</p>`)
		}
		if v.Reading.Ask {
			sb.WriteString(`<p class="meta concert">` + e(t.T("pub.g.concert")) + `</p>`)
		}
		if v.Folded {
			sb.WriteString(`<p class="meta lanes">` + e(t.T("pub.g.lanesNote")) + `</p>`)
		}
		for i, x := range v.Songs {
			pos[slot[i]]++
			sb.WriteString(`<section class="song" id="s` + strconv.Itoa(i+1) + `"><h3>` + strconv.Itoa(slot[i]) + `. ` + e(x.Title) + `</h3>`)
			if size[slot[i]] > 1 {
				sb.WriteString(`<p class="meta medley">Medley, ` + strconv.Itoa(pos[slot[i]]) + ` van ` + strconv.Itoa(size[slot[i]]) + `: zonder stop door</p>`)
			}
			songBody(x)
		}
	}
	// Achter de hand (W84): after the set, not numbered and not counted in
	// it; the overview links here so the person sees early what may come up.
	if len(v.Reserve) > 0 {
		sb.WriteString(`<h2 id="reserve">` + e(t.T("pub.g.reserve")) + `</h2><p class="meta">` + e(t.T("pub.g.reserveNote")) + `</p><ul class="over res">`)
		for i, x := range v.Reserve {
			var meta []string
			if x.Key != "" {
				meta = append(meta, e(x.Key))
			}
			if x.Tempo > 0 {
				meta = append(meta, strconv.Itoa(x.Tempo)+" bpm")
			}
			sb.WriteString(`<li><a href="#r` + strconv.Itoa(i+1) + `">` + e(x.Title) + `</a>`)
			if len(meta) > 0 {
				sb.WriteString(` <span>· ` + strings.Join(meta, " · ") + `</span>`)
			}
			sb.WriteString(`</li>`)
		}
		sb.WriteString(`</ul>`)
		for i, x := range v.Reserve {
			sb.WriteString(`<section class="song res" id="r` + strconv.Itoa(i+1) + `"><h3>` + e(x.Title) + `</h3>`)
			songBody(x)
		}
	}
	foot := "pub.g.footPersonal"
	if v.Lyrics || v.Gate {
		foot = "pub.g.footPersonalLyrics"
	}
	sb.WriteString(`<p class="foot">` + e(t.T(foot, "until", v.Until)) + `</p>` + langSwitchHTML(t, r) + `</body></html>`)
	return sb.String()
}

// publicBriefICS: the gig as one calendar entry from the link (no note,
// no setlist name, no contact: the file travels further than the page).
func (s *server) publicBriefICS(w http.ResponseWriter, r *http.Request) {
	ws, ev, _, ok := s.briefByToken(w, r)
	if !ok {
		return
	}
	x := store.Event{ID: ev.ID, Day: ev.Day, Part: ev.Part, Kind: ev.Kind, Start: ev.Start, Place: ev.Place, State: ev.State, Rev: ev.Rev, UpdatedAt: ev.UpdatedAt}
	if ev.Details != nil {
		p := ev.Details.Public()
		x.Details = &p
	}
	h := w.Header()
	h.Set("Content-Type", "text/calendar; charset=utf-8")
	name := "optreden.ics"
	if ev.Kind == "repetitie" {
		name = "repetitie.ics"
	}
	h.Set("Content-Disposition", `attachment; filename="`+name+`"`)
	io.WriteString(w, icsCalendar(ws.Name, r.Host, []store.FeedBand{{Name: ws.Name, UID: "brief", Events: []store.Event{x}}}, nil))
}

// publicBriefRef plays a personal link's reference take of a song in the
// gig's set: the cut of that chapter, or the original when the take is the
// whole recording. Never another part of a rehearsal.
func (s *server) publicBriefRef(w http.ResponseWriter, r *http.Request) {
	ws, ev, b, ok := s.briefByToken(w, r)
	if !ok {
		return
	}
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil || !b.Personal() || !slices.Contains(s.briefSetSongs(r, ws.ID, ev), song) {
		briefGonePage(w, r)
		return
	}
	refs, err := s.st.BriefRefs(r.Context(), ws.ID, []int64{song})
	ref, has := refs[song]
	if err != nil || !has {
		briefGonePage(w, r)
		return
	}
	rec, c, state := s.briefRefState(r, ws.ID, song, ref)
	if state != "play" {
		briefGonePage(w, r)
		return
	}
	if briefWhole(rec, c) {
		s.serveTakeFile(w, r, rec)
		return
	}
	f, err := os.Open(s.derivedPath(rec.ID, chapterFile(rec.Rev, c.ID)))
	if err != nil {
		briefGonePage(w, r)
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	w.Header().Set("Content-Type", "audio/webm")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, "", st.ModTime(), f)
}

// publicBriefAnswer: the person of a personal brief answers on the page
// (a plain form, no script): "ja" (Ik speel mee) or "nee" (Toch niet). The
// token is the authority; the same answer again changes nothing. Whoever
// made the link hears it in the bell, and the line-up counts the part.
func (s *server) publicBriefAnswer(w http.ResponseWriter, r *http.Request) {
	briefHeaders(w)
	tok := r.PathValue("token")
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	b, ev, changed, err := s.st.AnswerBrief(r.Context(), tok, r.PostFormValue("answer"), time.Now().Format(time.DateOnly))
	switch {
	case errors.Is(err, store.ErrNotFound):
		briefGonePage(w, r)
		return
	case errors.Is(err, store.ErrBriefPerson):
		http.Error(w, "bad answer", http.StatusBadRequest)
		return
	case errors.Is(err, store.ErrBriefClosed):
	case err != nil:
		serverErr(w, err)
		return
	}
	if changed {
		s.pingNotices(r, s.st.NotifyBriefAnswer(r.Context(), b, ev))
		s.hub.publish(b.Band, liveEvent{Type: "changed", Topic: "planner"})
	}
	http.Redirect(w, r, "/optreden/"+tok+"#meedoen", http.StatusSeeOther)
}

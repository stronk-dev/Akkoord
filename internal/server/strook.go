package server

import (
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The avondstrook (K27 step 2, docs/UX.md): one evening as lanes of songs and
// talk, for the date page's Erna and Opnames → Momenten.
//
//	GET /api/recordings/strook?night={key}  key: a night (store.NightKey) or a day (YYYY-MM-DD)
//	  -> {night, lanes: [{id?, label, duration, clock?, segs, marks, comments, photos}]}
//
// A lane is one session recording of that evening. It is read the way the
// viewer may see it:
//   - the viewer may open the recording (their own round, a helper's, or one
//     shared whole): its id and name, every chapter as a song segment (with
//     the take where one is published and visible), the skips as talk, the
//     recorder marks, its timed comments;
//   - only published takes of it are visible: no id, no name ("Opname van
//     <uploader>"), only the segments of those takes, their comments mapped to
//     the source's time. Nothing else of the source.
//
// Photos of the night land on a lane when both its clock and the photo's time
// are known. A night with nothing visible is 404.

var dayRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

type strookSeg struct {
	Start   float64 `json:"start"`
	End     float64 `json:"end"`
	Kind    string  `json:"kind"` // song | talk
	Song    int64   `json:"song,omitempty"`
	Title   string  `json:"title,omitempty"`
	Take    int64   `json:"take,omitempty"`
	Chapter string  `json:"chapter,omitempty"`
}

type strookComment struct {
	At   float64 `json:"at"`
	Take int64   `json:"take,omitempty"`
}

type strookPhoto struct {
	At float64 `json:"at"`
	ID int64   `json:"id"`
}

type strookLane struct {
	ID       int64           `json:"id,omitempty"`
	Label    string          `json:"label"`
	Duration float64         `json:"duration"`
	Clock    *float64        `json:"clock,omitempty"` // seconds since local midnight at its start
	Segs     []strookSeg     `json:"segs"`
	Marks    []float64       `json:"marks"`
	Comments []strookComment `json:"comments"`
	Photos   []strookPhoto   `json:"photos"`
	startMS  int64
}

func (s *server) getStrook(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	ctx := r.Context()
	key := r.URL.Query().Get("night")
	night, day := "", ""
	switch {
	case store.NightPattern.MatchString(key):
		night = key
	case dayRE.MatchString(key):
		day = key
	default:
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	srcs, err := s.st.NightSources(ctx, m.Workspace.ID, night, day)
	if err != nil {
		serverErr(w, err)
		return
	}
	tier, _ := s.st.MemberTier(ctx, m)
	var photos []store.Media
	if n, ok := store.ParseNight(key); ok {
		photos, _ = s.st.NightMedia(ctx, m.Workspace.ID, n)
	}
	lanes := []strookLane{}
	for _, src := range srcs {
		full, err := s.st.CanSee(ctx, m.Workspace.ID, src, m.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		all, err := s.st.SourceTakes(ctx, m.Workspace.ID, src.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		takes := map[string]store.Recording{} // chapter id -> a take the viewer sees
		for _, t := range all {
			if ok, err := s.st.CanSee(ctx, m.Workspace.ID, t, m.ID); err == nil && ok {
				takes[t.SourceChapter] = t
			}
		}
		if !full && len(takes) == 0 {
			continue
		}
		var chs []recChapter
		var skips []recSpan
		json.Unmarshal(src.Chapters, &chs)
		json.Unmarshal(src.Skips, &skips)
		l := strookLane{Duration: src.Duration, Segs: []strookSeg{}, Marks: []float64{}, Comments: []strookComment{}, Photos: []strookPhoto{}}
		if full {
			l.ID, l.Label = src.ID, src.Name
		}
		if l.Label == "" {
			l.Label = "Opname van " + src.UploadedBy
		}
		for _, c := range chs {
			t, pub := takes[c.ID]
			if !full && !pub {
				continue
			}
			seg := strookSeg{Start: c.Start, End: c.End, Kind: "song", Song: c.Song, Chapter: c.ID}
			if full {
				seg.Title = c.Title
			}
			if pub {
				seg.Take = t.ID
				if seg.Song == 0 {
					seg.Song = t.Song
				}
				if seg.Title == "" {
					seg.Title = t.Name
				}
				if cs, err := s.st.RecComments(ctx, m, t.ID); err == nil {
					for _, cm := range cs {
						if cm.Parent == 0 && !cm.Deleted {
							l.Comments = append(l.Comments, strookComment{At: c.Start + cm.At, Take: t.ID})
						}
					}
				}
			}
			if !full {
				seg.Chapter = ""
			}
			l.Segs = append(l.Segs, seg)
			if full {
				for _, mk := range c.Marks {
					l.Marks = append(l.Marks, mk.T)
				}
			}
		}
		if full {
			for _, sk := range skips {
				l.Segs = append(l.Segs, strookSeg{Start: sk.Start, End: sk.End, Kind: "talk"})
			}
			if cs, err := s.st.RecComments(ctx, m, src.ID); err == nil {
				for _, cm := range cs {
					if cm.Parent == 0 && !cm.Deleted {
						l.Comments = append(l.Comments, strookComment{At: cm.At})
					}
				}
			}
		}
		sort.SliceStable(l.Segs, func(i, j int) bool { return l.Segs[i].Start < l.Segs[j].Start })
		sort.Float64s(l.Marks)
		sort.SliceStable(l.Comments, func(i, j int) bool { return l.Comments[i].At < l.Comments[j].At })
		if c, ok := s.st.RecClock(ctx, src.ID); ok && c.Start > 0 {
			l.startMS = c.Start + c.Offset
			t := time.UnixMilli(l.startMS).In(time.Local)
			sec := float64(t.Hour()*3600+t.Minute()*60+t.Second()) + float64(t.Nanosecond())/1e9
			l.Clock = &sec
			for _, p := range photos {
				if p.TakenAt <= 0 || !mayViewMedia(m.ID, tier, p, false) {
					continue
				}
				at := float64(p.TakenAt-l.startMS) / 1000
				if at >= 0 && at <= l.Duration {
					l.Photos = append(l.Photos, strookPhoto{At: at, ID: p.ID})
				}
			}
			sort.SliceStable(l.Photos, func(i, j int) bool { return l.Photos[i].At < l.Photos[j].At })
		}
		lanes = append(lanes, l)
	}
	if len(lanes) == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	// By clock (a lane without one after those with), then by recording.
	sort.SliceStable(lanes, func(i, j int) bool {
		a, b := lanes[i], lanes[j]
		if (a.startMS > 0) != (b.startMS > 0) {
			return a.startMS > 0
		}
		return a.startMS < b.startMS
	})
	writeJSON(w, http.StatusOK, map[string]any{"night": key, "lanes": lanes})
}

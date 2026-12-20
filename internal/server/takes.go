package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"

	"strconv"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Published takes (DESIGN §9): "Selectie publiceren". The uploader picks the
// chapters of a recording (chapter flag `omit` marks the ones left out,
// saved with the edit document like any change) and publishes them: every
// selected chapter becomes its own small recording, a take of that song,
// holding only that chapter's audio minus its skips, with its own timeline,
// waveform, conversation and favourites. Takes are shared with the band the
// moment they exist; the source stays where it is (typically the uploader's
// own round). Publishing again adds the chapters that have no take yet and
// replaces the audio of the ones whose edges, gain or skips changed, in
// place (same id, rev + 1, conversation and favourites kept, timed comments
// moved with the chapter's start); unchanged ones are left alone, withdrawn
// ones come back.
//
//	POST /api/recordings/{id}/publish  {rev}  uploader -> {state, render, created, updated, unchanged, reshared, job?}
//	POST /api/recordings  {take_of, chapter, rev, size, type, peaks?}  without ffmpeg: the browser renders a chapter and uploads it
//	PUT  /api/recordings/{id}/keep     {kept} "Bewaard"
//
// A take is an ordinary recording under the one visibility rule
// (store.CanSee, RecordingVisible, the live audience). Nothing of the source
// reaches it: not its id or chapter id (never serialised), audio, peaks,
// skips, other chapters or comments. Its audio is a separate file, so
// deleting the source leaves every take playable.

const takeBitrate = "160k" // the band's copy of these songs: more than the 96k listening proxy

// takeSpec is what a take was cut from: the source spans and levels (the
// audio) and the chapter's title, song, setlist item and markers.
type takeSpec struct {
	// Present only on a pending browser replacement. A stale completion
	// must not overwrite edits, re-share a withdrawal or recreate a deletion.
	Base    *takeUploadBase `json:"base,omitempty"`
	Keeps   []recSpan       `json:"k"`
	Gain    float64         `json:"g,omitempty"`  // the chapter's
	RecGain float64         `json:"rg,omitempty"` // the whole recording's
	Norm    bool            `json:"n,omitempty"`  // the recording is normalised
	Title   string          `json:"t,omitempty"`
	Song    int64           `json:"s,omitempty"`
	Version int64           `json:"v,omitempty"` // the song version (migration 0049)
	Item    *int            `json:"i,omitempty"`
	Marks   []recMark       `json:"m,omitempty"`
}

type takeUploadBase struct {
	ID         int64  `json:"id"`
	Rev        int64  `json:"rev"`
	Visibility string `json:"visibility"`
}

func (s takeSpec) audio() string {
	b, _ := json.Marshal(takeSpec{Keeps: s.Keeps, Gain: s.Gain, RecGain: s.RecGain, Norm: s.Norm})
	return string(b)
}
func (s takeSpec) String() string { b, _ := json.Marshal(s); return string(b) }
func (s takeSpec) start() float64 {
	if len(s.Keeps) == 0 {
		return 0
	}
	return s.Keeps[0].Start
}

func parseSpec(v string) takeSpec { var s takeSpec; json.Unmarshal([]byte(v), &s); return s }

// takePlan: one chapter of a source on the take's own clock.
type takePlan struct {
	spec     takeSpec
	baked    bool       // the levels are in the audio (server render)
	chapter  recChapter // the take's single chapter (ID to be filled in)
	duration float64
}

// planTake cuts chapter c of src out of its skips (nil: nothing playable).
// baked: the levels the uploader set (the recording's normalising and gain,
// the chapter's gain) are applied to the audio (server render), so the take
// does not apply the gains again; the browser render applies none, so the
// take carries them (see takeRecord).
func planTake(src store.Recording, skips []recSpan, c recChapter, baked bool) *takePlan {
	keeps := keepSpansOf(skips, c.Start, min(c.End, src.Duration))
	if len(keeps) == 0 {
		return nil
	}
	p := &takePlan{spec: takeSpec{Keeps: keeps, Gain: c.Gain, RecGain: src.Gain, Norm: src.Norm, Title: c.Title, Song: c.Song, Version: c.Version, Item: c.Item, Marks: c.Marks}, baked: baked}
	var marks []recMark
	used := make([]bool, len(c.Marks))
	for _, k := range keeps {
		for i, mk := range c.Marks {
			if !used[i] && mk.T >= k.Start && mk.T <= k.End {
				used[i] = true
				marks = append(marks, recMark{T: roundMS(p.duration + mk.T - k.Start), Label: mk.Label})
			}
		}
		p.duration = roundMS(p.duration + k.End - k.Start)
	}
	p.chapter = recChapter{Start: 0, End: p.duration, Title: c.Title, Song: c.Song, Version: c.Version, Item: c.Item, Marks: marks, Keep: c.Keep}
	if !baked {
		p.chapter.Gain = c.Gain
	}
	return p
}

// takeName: the chapter's title, else the source's name and the chapter's number.
func takeName(src store.Recording, c recChapter, i int) string {
	if c.Title != "" {
		return c.Title
	}
	return cleanName(fmt.Sprintf("%s %d", src.Name, i+1), 120)
}

// takeRecord is what a plan becomes for the store; old: the take it
// replaces (its chapter id and keeper flag stay), or nil.
func takeRecord(src store.Recording, c recChapter, i int, p *takePlan, old *store.Recording) store.Recording {
	ch := p.chapter
	ch.ID = newChapterID()
	if old != nil {
		var oc []recChapter
		json.Unmarshal(old.Chapters, &oc)
		if len(oc) > 0 {
			ch.ID, ch.Keep = oc[0].ID, ch.Keep || oc[0].Keep
		}
	}
	out := store.Recording{Name: takeName(src, c, i), Duration: p.duration, Source: src.ID, SourceChapter: c.ID, SourceRev: src.Rev, SourceSpec: p.spec.String(), Norm: src.Norm}
	if !p.baked {
		out.Gain = src.Gain
	}
	out.Chapters, _ = json.Marshal([]recChapter{ch})
	return out
}

// chapterPub is a source chapter's publication state for the source's viewers.
type chapterPub struct {
	PartsReady bool   `json:"parts_ready,omitempty"`
	Chapter    string `json:"chapter"`
	State      string `json:"state"`          // published | changed | withdrawn (no entry: not published)
	Take       int64  `json:"take,omitempty"` // when the viewer may see the take
	Name       string `json:"name,omitempty"` // and its name
}

// publication lists the state of src's chapters (src was checked visible to viewer).
func (s *server) publication(ctx context.Context, ws int64, src store.Recording, viewer int64) []chapterPub {
	takes, err := s.st.SourceTakes(ctx, ws, src.ID)
	if err != nil || len(takes) == 0 {
		return nil
	}
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(src.Chapters, &chs)
	json.Unmarshal(src.Skips, &skips)
	byCh := map[string]store.Recording{}
	for _, t := range takes {
		byCh[t.SourceChapter] = t
	}
	var out []chapterPub
	for _, c := range chs {
		t, ok := byCh[c.ID]
		if !ok {
			continue
		}
		pub := chapterPub{Chapter: c.ID, State: "published"}
		if p := planTake(src, skips, c, true); p == nil || p.spec.String() != t.SourceSpec {
			pub.State = "changed"
		}
		if t.Visibility == "private" {
			pub.State = "withdrawn"
		}
		if t.VisibleTo(viewer) {
			pub.Take, pub.Name = t.ID, t.Name
			pub.PartsReady = s.hasParts(t)
		}
		out = append(out, pub)
	}
	return out
}

// publishResult answers POST …/publish.
type publishResult struct {
	State     string   `json:"state"` // done | queued (server job) | browser (render these here)
	Render    []string `json:"render,omitempty"`
	Created   int      `json:"created,omitempty"` // set by the job (in its result) or the browser
	Updated   int      `json:"updated,omitempty"` // titles, songs or markers changed: no new audio needed
	Unchanged int      `json:"unchanged,omitempty"`
	Reshared  int      `json:"reshared,omitempty"` // withdrawn takes shared again
	Job       *jobView `json:"job,omitempty"`
}

// publishTakes publishes the saved selection of a recording at rev.
func (s *server) publishTakes(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Rev  int64   `json:"rev"`
		Text *string `json:"text"` // the uploader's line for the band (the batch's digest)
		Post *bool   `json:"post"` // post the digest card in Algemeen (on by default in the app)
		// Chapter restricts the publication to that one chapter (Knip aanpassen).
		Chapter string `json:"chapter"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Text != nil {
		t, _ := cleanText(*q.Text, 500)
		q.Text = &t
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	src, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !s.mayPublish(w, m, src, q.Rev) {
		return
	}
	s.recAudience(w, r, src)
	ctx := r.Context()
	// The batch ("sessie") the takes join: one per source, so one notice and
	// one digest for the band, also when more songs are published later.
	if _, err := s.st.EnsureBatch(ctx, m.Workspace.ID, src.ID, m.ID, q.Text, q.Post); err != nil {
		serverErr(w, err)
		return
	}
	res, status, msg, err := s.publishChapters(ctx, m, src, q.Rev, q.Chapter)
	switch {
	case err != nil:
		serverErr(w, err)
	case status != 0:
		writeErr(w, status, msg)
	default:
		writeJSON(w, http.StatusOK, res)
	}
}

// publishChapters publishes the saved selection of src at rev (only: just
// that chapter, which must be playable): chapters without a take or with new
// audio are rendered (a server job, else listed for the browser), changed
// words update the take in place, withdrawn takes come back. A refusal is a
// status and message; err is a server error.
func (s *server) publishChapters(ctx context.Context, m store.Member, src store.Recording, rev int64, only string) (publishResult, int, string, error) {
	var res publishResult
	takes, err := s.st.SourceTakes(ctx, m.Workspace.ID, src.ID)
	if err != nil {
		return res, 0, "", err
	}
	byCh := map[string]store.Recording{}
	for _, t := range takes {
		byCh[t.SourceChapter] = t
	}
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(src.Chapters, &chs)
	json.Unmarshal(src.Skips, &skips)
	playable := false
	for i, c := range chs {
		if only != "" && c.ID != only {
			continue
		}
		p := planTake(src, skips, c, s.derives("publish"))
		if (c.Omit && only == "") || p == nil {
			continue
		}
		playable = true
		t, ok := byCh[c.ID]
		if !ok || parseSpec(t.SourceSpec).audio() != p.spec.audio() {
			res.Render = append(res.Render, c.ID) // new audio: rendered below
			continue
		}
		if t.SourceSpec != p.spec.String() {
			// Same audio: only the chapter's words changed. The gain stays as the take has it.
			nt := takeRecord(src, c, i, p, &t)
			var nc, oc []recChapter
			json.Unmarshal(nt.Chapters, &nc)
			json.Unmarshal(t.Chapters, &oc)
			if len(oc) > 0 {
				nc[0].Gain = oc[0].Gain
			}
			nt.Chapters, _ = json.Marshal(nc)
			if err := s.st.UpdateTakeMeta(ctx, m.Workspace.ID, t.ID, t.Rev, nt); err != nil {
				if errors.Is(err, store.ErrStale) || errors.Is(err, store.ErrNotFound) {
					return res, http.StatusConflict, "recording changed, publish again", nil
				}
				return res, 0, "", err
			}
			res.Updated++
			s.publishChanged(m.Workspace.ID, t.ID)
		} else if t.Visibility != "private" {
			res.Unchanged++
		}
		if t.Visibility == "private" {
			if err := s.reshareTake(ctx, m, t.ID); err != nil {
				return res, 0, "", err
			}
			res.Reshared++
		}
	}
	if !playable {
		return res, http.StatusBadRequest, "no chapters selected", nil
	}
	switch {
	case len(res.Render) == 0:
		res.State = "done"
	case s.derives("publish"):
		res.State = "queued"
		jv, err := s.jobs.enqueue(store.JobSpec{Workspace: m.Workspace.ID, Recording: src.ID, Kind: "publish", Chapter: only, Input: store.JobInput{By: m.ID, Rev: rev}})
		if err != nil {
			return res, 0, "", err
		}
		res.Job = &jv
	default:
		res.State = "browser"
	}
	return res, 0, "", nil
}

// mayPublish: only the uploader publishes the current revision of a complete recording.
func (s *server) mayPublish(w http.ResponseWriter, m store.Member, src store.Recording, rev int64) bool {
	switch {
	case src.Parent != 0:
		writeErr(w, http.StatusBadRequest, "a condensed version follows its recording")
	case src.Take:
		writeErr(w, http.StatusBadRequest, "a take is published already")
	case src.Uploader != m.ID:
		writeErr(w, http.StatusForbidden, "only the uploader publishes")
	case src.State == "uploading":
		writeErr(w, http.StatusConflict, "upload not complete")
	case src.Origin == store.OriginLes:
		writeErr(w, http.StatusBadRequest, "a lesson stays personal")
	case rev <= 0 || rev != src.Rev:
		writeErr(w, http.StatusConflict, "stale")
	default:
		return true
	}
	return false
}

// reshareTake: a withdrawn take is the band's again (with its history).
func (s *server) reshareTake(ctx context.Context, m store.Member, id int64) error {
	if err := s.st.ShareRecording(ctx, m.Workspace.ID, id, true); err != nil {
		return err
	}
	s.takeShared(m.Workspace.ID, id, m.ID, m.DisplayName, false)
	return nil
}

// takeShared: the band hears about the take (only its own id). derive: the
// server derives its waveform, duration and listening proxy.
func (s *server) takeShared(ws, id, by int64, name string, derive bool) {
	if derive {
		s.derive(ws, id)
	}
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/" + strconv.FormatInt(id, 10) + "/share", Member: by, By: name}, nil)
	s.announceBatch(ws, id)
}

// announceBatch: the first shared take of a batch tells the band once: a
// notice for everyone but the uploader and, when the uploader chose so, a
// digest card in Algemeen. Later takes of the batch, updates and re-shares
// say nothing more (the card and notice show them live).
func (s *server) announceBatch(ws, take int64) {
	ctx := context.Background()
	a, first, err := s.st.AnnounceTake(ctx, ws, take)
	if err != nil || !first {
		return
	}
	if ids := s.st.NotifyBatch(ctx, ws, a.Uploader, a.Batch); len(ids) > 0 {
		s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "notices"})
	}
	if !a.Post || a.Uploader == 0 {
		return
	}
	up, err := s.st.MemberByID(ctx, ws, a.Uploader)
	if err != nil {
		return
	}
	conv, err := s.st.BandChannel(ctx, up, "Algemeen")
	if err != nil {
		return
	}
	msg, err := s.st.AddMessage(ctx, up, store.Message{Conv: conv.ID, Body: a.Text, Card: jsonRaw(storedCard{Kind: "sessie", ID: a.Batch})})
	if err != nil {
		return
	}
	s.st.SetBatchMessage(ctx, a.Batch, msg.ID)
	people, _ := s.st.People(ctx, up, conv)
	ids := make([]int64, len(people))
	for i, p := range people {
		ids[i] = p.ID
	}
	s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(conv.ID, 10), By: up.DisplayName, Member: up.ID})
}

// takeWork is one chapter that needs new audio: its plan, the take it
// replaces (nil: a new take) and the recipe that renders it.
type takeWork struct {
	i      int
	c      recChapter
	p      *takePlan
	old    *store.Recording
	recipe mediaproc.RenderRecipe
}

// takesPlan lists the chapters of src whose take is missing or whose audio
// changed. A take installed by an earlier attempt drops out, so a retry
// skips finished takes.
//
// only: just that chapter (a publish job for one take, JobSpec.Chapter);
// "" plans every chapter.
func (s *server) takesPlan(ctx context.Context, ws int64, src store.Recording, only string) ([]takeWork, error) {
	takes, err := s.st.SourceTakes(ctx, ws, src.ID)
	if err != nil {
		return nil, err
	}
	byCh := map[string]store.Recording{}
	for _, t := range takes {
		byCh[t.SourceChapter] = t
	}
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(src.Chapters, &chs)
	json.Unmarshal(src.Skips, &skips)
	gains := chapterGains(chs)
	var todo []takeWork
	for i, c := range chs {
		if only != "" && c.ID != only {
			continue
		}
		p := planTake(src, skips, c, true)
		if (c.Omit && only == "") || p == nil {
			continue
		}
		wk := takeWork{i: i, c: c, p: p, recipe: mediaproc.RenderRecipe{Keeps: spans(p.spec.Keeps), Gains: gains, Duration: src.Duration,
			RecGain: src.Gain, Norm: src.Norm, Limiter: src.Gain > 0 || src.Gain+c.Gain > 0, Bitrate: takeBitrate}}
		if t, ok := byCh[c.ID]; !ok {
			todo = append(todo, wk)
		} else if parseSpec(t.SourceSpec).audio() != p.spec.audio() {
			wk.old = &t
			todo = append(todo, wk)
		}
	}
	return todo, nil
}

// takesJob renders the chapters that need new audio: ffmpeg decodes the
// stored file (without loudness normalisation, which would listen across the
// cuts), the server keeps exactly the chapter's spans with 20 ms fades and
// its gain, and a second ffmpeg encodes only those samples into a new file.
// Each take's row is inserted or replaced (rev-checked) together with moving
// its file into place.
func (s *server) takesJob(ctx context.Context, q *job, src store.Recording, file string) error {
	if src.Rev != q.rev {
		return errors.New("the recording changed since; publish again")
	}
	todo, err := s.takesPlan(ctx, q.ws, src, q.Chapter)
	if err != nil {
		return err
	}
	done := 0
	for k, wk := range todo {
		if err := s.roomFor(int64(max(wk.p.duration, 60) * 24000 * 2)); err != nil {
			return err
		}
		tmp := q.temp(s.derivedPath(src.ID, "take.webm"))
		progress := func(f float64) { s.progress(q, (float64(k)+f*0.99)/float64(len(todo))) }
		if err := s.ff.mp().RenderRecipe(ctx, file, tmp, wk.recipe, progress); err != nil {
			return err
		}
		err := s.takeInstall(ctx, q.ws, q.by, src, wk, tmp)
		os.Remove(tmp)
		if err != nil {
			return err
		}
		done++
		s.jobs.mu.Lock()
		q.Result = int64(done)
		s.jobs.mu.Unlock()
	}
	return nil
}

// takeInstall stores one rendered take of a publish job (local or worker).
func (s *server) takeInstall(ctx context.Context, ws, by int64, src store.Recording, wk takeWork, file string) error {
	st, err := os.Stat(file)
	if err != nil {
		return err
	}
	t := takeRecord(src, wk.c, wk.i, wk.p, wk.old)
	t.Ext, t.Mime, t.Size = "webm", "audio/webm", st.Size()
	return s.installTake(ctx, ws, src, t, wk.old, file, 0, by, src.UploadedBy)
}

// installTake stores a rendered take: a new row (shared with the band) or
// new audio for old in place. file is moved to the take's audio path inside
// the store's transaction. drop: the upload row file came from (browser).
func (s *server) installTake(ctx context.Context, ws int64, src store.Recording, t store.Recording, old *store.Recording, file string, drop, by int64, name string) error {
	var err error
	if old == nil {
		t.ID, err = s.st.CreateTake(ctx, ws, src.ID, t.SourceRev, by, t, s.linkRender(file, t.Ext))
	} else {
		unlock := s.recLocks.lock(old.ID)
		defer unlock()
		t.LocalToken = rand.Text()
		if err = s.st.ReserveTakeFile(ctx, ws, old.ID, t.LocalToken, t.Ext); err != nil {
			return err
		}
		shift := parseSpec(t.SourceSpec).start() - parseSpec(old.SourceSpec).start()
		err = s.st.ReplaceTake(ctx, ws, *old, t, shift, drop, func() error {
			return s.linkRender(file, t.Ext)(old.ID, t.LocalToken)
		})
		t.ID = old.ID
	}
	if err != nil {
		if drop != 0 {
			return err
		}
		if errors.Is(err, store.ErrNotFound) {
			return errGone
		}
		if errors.Is(err, store.ErrStale) {
			return errors.New("the recording changed since; publish again")
		}
		return err
	}
	if old == nil {
		s.takeShared(ws, t.ID, by, name, true)
		return nil
	}
	s.jobs.forget(old.ID)
	// New audio in place: what was derived from the old file goes, and is made again.
	for _, f := range s.recordingFiles(*old, true) {
		os.Remove(f)
	}
	if drop != 0 {
		s.cleanupRecordings(ctx, []int64{drop})
	}
	s.sweepTakeFiles(ctx)
	s.cleanRetiredParts(ctx, false)
	s.sweepDeletedRecordings(ctx)
	s.derive(ws, old.ID)
	if old.Visibility == "private" { // withdrawn: publishing brings it back
		s.takeShared(ws, old.ID, by, name, false)
	} else {
		s.publishChanged(ws, old.ID)
	}
	return nil
}

// takeUpload validates the start of a browser-rendered take's upload. On a
// refusal it writes the error and returns a recording with SourceRev 0.
func (s *server) takeUpload(w http.ResponseWriter, r *http.Request, q *recReq) store.Recording {
	m := member(r)
	src, err := s.st.Recording(r.Context(), m.Workspace.ID, q.TakeOf)
	if err == nil {
		var see bool
		if see, err = s.st.CanSee(r.Context(), m.Workspace.ID, src, m.ID); err == nil && !see {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusBadRequest, "unknown recording")
		return store.Recording{}
	}
	if err != nil {
		serverErr(w, err)
		return store.Recording{}
	}
	if !s.mayPublish(w, m, src, q.Rev) {
		return store.Recording{}
	}
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(src.Chapters, &chs)
	json.Unmarshal(src.Skips, &skips)
	i := -1
	for k, c := range chs {
		if c.ID == q.Chapter && q.Chapter != "" {
			i = k
		}
	}
	var p *takePlan
	if i >= 0 {
		p = planTake(src, skips, chs[i], false)
	}
	if p == nil {
		writeErr(w, http.StatusBadRequest, "no such chapter, or nothing playable in it")
		return store.Recording{}
	}
	takes, err := s.st.SourceTakes(r.Context(), m.Workspace.ID, src.ID)
	if err != nil {
		serverErr(w, err)
		return store.Recording{}
	}
	var old *store.Recording
	for k := range takes {
		if takes[k].SourceChapter == q.Chapter {
			old = &takes[k]
		}
	}
	if old != nil && parseSpec(old.SourceSpec).audio() == p.spec.audio() {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "unchanged", "take": old.ID})
		return store.Recording{}
	}
	peaks, msg := peaksOf(q.Peaks)
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return store.Recording{}
	}
	if old != nil {
		p.spec.Base = &takeUploadBase{ID: old.ID, Rev: old.Rev, Visibility: old.Visibility}
	}
	rec := takeRecord(src, chs[i], i, p, old)
	rec.Day, rec.Part, rec.Event, rec.OwnSetlist, rec.Peaks = src.Day, src.Part, src.Event, src.OwnSetlist, peaks
	rec.Origin = src.Origin // a take shares its source's evening
	return rec
}

// completeTake finishes a browser-rendered take: new audio for the chapter's
// existing take, or a new take shared with the band. Returns the take's id.
func (s *server) completeTake(ctx context.Context, m store.Member, up store.Recording) (int64, error) {
	if up.Source == 0 {
		return 0, store.ErrStale
	}
	takes, err := s.st.SourceTakes(ctx, m.Workspace.ID, up.Source)
	if err != nil {
		return 0, err
	}
	spec := parseSpec(up.SourceSpec)
	for k := range takes {
		if t := takes[k]; t.SourceChapter == up.SourceChapter && t.ID != up.ID {
			if spec.Base == nil || spec.Base.ID != t.ID || spec.Base.Rev != t.Rev || spec.Base.Visibility != t.Visibility {
				return 0, store.ErrStale
			}
			spec.Base = nil
			up.SourceSpec = spec.String()
			src := store.Recording{ID: up.Source}
			err := s.installTake(ctx, m.Workspace.ID, src, up, &t, s.audioPath(up.ID, up.Ext), up.ID, m.ID, m.DisplayName)
			return t.ID, err
		}
	}
	if spec.Base != nil {
		return 0, store.ErrStale
	}
	if err := s.st.PublishTake(ctx, m.Workspace.ID, up.ID); err != nil {
		return 0, err
	}
	s.takeShared(m.Workspace.ID, up.ID, m.ID, m.DisplayName, true)
	return up.ID, nil
}

// keepRecording marks a recording "Bewaard" (a keeper): kept recordings
// never move to the archive. Anyone who may see it may mark it.
func (s *server) keepRecording(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Kept *bool `json:"kept"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Kept == nil {
		writeErr(w, http.StatusBadRequest, "kept required")
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	switch {
	case rec.Parent != 0:
		writeErr(w, http.StatusBadRequest, "a condensed version follows its recording")
		return
	case rec.State == "uploading":
		writeErr(w, http.StatusConflict, "upload not complete")
		return
	}
	m := member(r)
	if err := s.st.SetKept(r.Context(), m.Workspace.ID, rec.ID, *q.Kept); err != nil {
		serverErr(w, err)
		return
	}
	s.recAudience(w, r, rec)
	s.writeRecording(w, r, rec.ID)
}

// diskUse is what deleting rec frees: its audio, everything derived from it
// and its condensed version (takes are separate files and stay).
func (s *server) diskUse(rec store.Recording) int64 {
	var n int64
	for _, f := range s.recordingFiles(rec, false) {
		if st, err := os.Stat(f); err == nil {
			n += st.Size()
		}
	}
	if rec.Short != nil {
		n += rec.Short.Size
	}
	return n
}

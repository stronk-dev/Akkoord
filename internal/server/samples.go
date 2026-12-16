package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/samples"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Sample songs ("Voorbeeldliedjes", docs/DESIGN.md §4c). An empty band's
// Liedjes offers them with one click:
//
//	POST   /api/songs/samples  add the sample songs, each with its generated
//	                           backing track (a Spoor of kind backing), and the
//	                           Voorbeeld-sessie in Opnames. Idempotent: keys the
//	                           band already has are skipped. -> {added, tracks, session, songs}
//	DELETE /api/songs/samples  soft-delete every sample song, delete every
//	                           sample recording. -> {songs, recordings}
//
// Lid only (tiers.go lidOnly). The songs and audio are embedded in the binary
// (internal/samples). Without recordings on the server (no -recordings dir)
// only the songs are added. No ffmpeg is needed: the files are WebM/Opus with
// their duration and overview peaks precomputed; the server derives proxies
// and multi-resolution peaks as for any upload when it has ffmpeg.

// sampleMu serialises adding and removing, so a double click adds nothing twice.
var sampleMu sync.Mutex

func (s *server) addSamples(w http.ResponseWriter, r *http.Request) {
	sampleMu.Lock()
	defer sampleMu.Unlock()
	m := member(r)
	ws := m.Workspace.ID
	list, err := samples.Songs()
	if err != nil {
		serverErr(w, err)
		return
	}
	have, err := s.st.SampleSongs(r.Context(), ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	added, tracks, session := 0, 0, false
	fresh := map[string]bool{} // songs (re)made now: a recording left from an earlier copy is made again
	for _, sg := range list {
		if _, ok := have[sg.Key]; ok {
			continue
		}
		id, err := s.st.CreateSampleSong(r.Context(), ws, m.ID, sg.Key, sg.Body)
		if err != nil {
			serverErr(w, err)
			return
		}
		have[sg.Key] = id
		fresh[sg.Key] = true
		added++
	}
	if s.recDir != "" {
		recs, err := s.st.SampleRecordings(r.Context(), ws)
		if err != nil {
			serverErr(w, err)
			return
		}
		day := time.Now().Format("2006-01-02")
		stale := func(key string) {
			if id, ok := recs[key]; ok {
				if old, err := s.st.DeleteRecording(r.Context(), ws, id); err == nil {
					s.removeFiles(old)
				}
				delete(recs, key)
			}
		}
		for _, sg := range list {
			if fresh[sg.Key] {
				stale(sg.Key)
			}
			if _, ok := recs[sg.Key]; ok || sg.Track.File == "" {
				continue
			}
			rec := store.Recording{Name: "Begeleiding (gegenereerd)", Day: day, Kind: store.KindBacking, SongID: have[sg.Key]}
			if err := s.addSampleAudio(r, sg.Key, sg.Track, rec); err != nil {
				serverErr(w, err)
				return
			}
			tracks++
		}
		a, err := samples.Session()
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, c := range a.Chapters {
			if fresh[c.Song] {
				stale(samples.SessionKey)
			}
		}
		if _, ok := recs[samples.SessionKey]; !ok {
			chs := make([]recChapter, 0, len(a.Chapters))
			for _, c := range a.Chapters {
				chs = append(chs, recChapter{ID: newChapterID(), Start: c.Start, End: c.End, Title: c.Title, Song: have[c.Song]})
			}
			cj, _ := json.Marshal(chs)
			rec := store.Recording{Name: "Voorbeeld-sessie", Day: day, Chapters: cj}
			if a.File != "" {
				if err := s.addSampleAudio(r, samples.SessionKey, a, rec); err != nil {
					serverErr(w, err)
					return
				}
				session = true
			}
		}
		if tracks > 0 || session {
			s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings", By: m.DisplayName, Member: m.ID, Client: clientID(r)}, nil)
		}
	}
	out, err := s.st.SampleSongs(r.Context(), ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"added": added, "tracks": tracks, "session": session, "songs": out})
}

// addSampleAudio stores one generated recording like a finished upload: the
// row (published, shared with the band), then its file next to the uploads.
func (s *server) addSampleAudio(r *http.Request, key string, a samples.Audio, rec store.Recording) error {
	data, err := a.Data()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.recDir, 0o700); err != nil {
		return err
	}
	pk, _ := json.Marshal(a.Peaks)
	ref := a.PeakRef
	rec.Duration, rec.Peaks, rec.PeakRef, rec.Size = a.Duration, pk, &ref, int64(len(data))
	m := member(r)
	rec, err = s.st.CreateSampleRecording(r.Context(), m, key, rec)
	if err != nil {
		return err
	}
	if err := os.WriteFile(s.audioPath(rec.ID, "webm"), data, 0o600); err != nil {
		s.st.DeleteRecording(r.Context(), m.Workspace.ID, rec.ID)
		return err
	}
	s.derive(m.Workspace.ID, rec.ID) // proxies and fine peaks when the server has ffmpeg
	return nil
}

func (s *server) removeSamples(w http.ResponseWriter, r *http.Request) {
	sampleMu.Lock()
	defer sampleMu.Unlock()
	m := member(r)
	n, recs, err := s.st.RemoveSamples(r.Context(), m.Workspace.ID)
	for _, rec := range recs {
		if s.recDir != "" {
			s.removeFiles(rec)
		}
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		serverErr(w, err)
		return
	}
	if len(recs) > 0 {
		s.hub.publishTo(m.Workspace.ID, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings", By: m.DisplayName, Member: m.ID, Client: clientID(r)}, nil)
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": n, "recordings": len(recs)})
}

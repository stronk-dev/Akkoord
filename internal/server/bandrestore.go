package server

import (
	"encoding/json"
	"errors"
	"io"
	"os"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Restoring the media of a band bundle (import-band, DESIGN §9f, V07) runs
// offline, before the server starts on the files. It uses the same rules as
// an upload, so a restored file is never treated more loosely than a new
// one: the container is sniffed from the bytes, a photo loses its metadata
// and gets its display copy and thumbnail here, a video's metadata boxes are
// blanked, and whatever cannot be cleaned here waits hidden for this
// server's own media processing (mclean), exactly as an upload would.

// MaxSongFile is the largest PDF on a song (the upload route's limit).
const MaxSongFile = maxSongFile

// SniffRecording names an audio container from its first bytes, or "" when
// it is not one a recording may be.
func SniffRecording(head []byte) (ext, mime string) { return sniffAudio(head) }

// RestoredEdit checks a restored recording's edit document by the rules of
// an edit in the app: name, night, state, duration, chapters, skips, markers
// and gain. songs are the bundle's song keys a chapter may name. Chapter ids
// must already be valid and unique (takes and favourites point at them).
// It returns the normalised chapters and skips.
func RestoredEdit(name, day, part, state string, duration, gain float64, chapters, skips []byte, songs map[int64]bool) (json.RawMessage, json.RawMessage, error) {
	q := recReq{Name: name, Day: day, Part: part, State: state, Duration: duration, Gain: &gain}
	if json.Unmarshal(chapters, &q.Chapters) != nil || json.Unmarshal(skips, &q.Skips) != nil {
		return nil, nil, errors.New("chapters or skips are not a list")
	}
	ids := map[string]bool{}
	for _, c := range q.Chapters {
		if !validChapterID(c.ID) || ids[c.ID] {
			return nil, nil, errors.New("chapter ids must be unique lowercase letters and digits")
		}
		ids[c.ID] = true
	}
	if _, msg := q.levels(); msg != "" {
		return nil, nil, errors.New(msg)
	}
	r, msg := q.edit(songs)
	if msg != "" {
		return nil, nil, errors.New(msg)
	}
	if r.Name != name {
		return nil, nil, errors.New("name must be a clean line of at most 120 characters")
	}
	return r.Chapters, r.Skips, nil
}

// RestoredMedia is a photo or video made ready from a verified file.
type RestoredMedia struct {
	Kind, Ext, Mime string
	Width, Height   int
	Duration        float64
	TakenAt         int64  // unix ms the file itself says (exif, container), 0: none
	State           string // ready | processing (waits for this server, hidden)
	Warn            string // "meta": the location could not be removed here
	Display, Thumb  bool
	Staged          []string // suffixes of the files written next to the stem
}

// PrepareMedia turns the verified file src into a stored original stem+".o"
// (src is consumed) and, for a photo, its copies stem+".d" and stem+".t".
// An unreadable photo is an error, as at upload.
func PrepareMedia(src, stem string) (RestoredMedia, error) {
	var out RestoredMedia
	head := make([]byte, 16)
	f, err := os.Open(src)
	if err != nil {
		return out, err
	}
	n, _ := io.ReadFull(f, head)
	f.Close()
	out.Kind, out.Ext, out.Mime = sniffMedia(head[:n])
	orig := stem + ".o"
	switch {
	case out.Kind == "photo" && out.Ext != "heic":
		it := store.Media{Ext: out.Ext, TakenSrc: "upload"}
		if err := (&server{}).stripPhoto(src, orig, &it); err != nil {
			return out, errNotImage
		}
		os.Remove(src)
		out.Staged = append(out.Staged, ".o")
		if it.TakenSrc == "exif" {
			out.TakenAt = it.TakenAt
		}
		w, h, err := photoCopies(orig, stem+".d", stem+".t", it.Width)
		if err != nil {
			return out, errNotImage
		}
		out.Staged = append(out.Staged, ".d", ".t")
		out.Width, out.Height, out.Display, out.Thumb, out.State = w, h, true, true, "ready"
	case out.Kind == "photo": // HEIC: blanked and converted by this server (mclean), hidden until then
		if err := os.Rename(src, orig); err != nil {
			return out, err
		}
		out.Staged, out.State = []string{".o"}, "processing"
	case out.Kind == "video":
		if err := os.Rename(src, orig); err != nil {
			return out, err
		}
		out.Staged, out.State = []string{".o"}, "ready"
		if out.Ext == "webm" {
			out.State, out.Warn = "processing", "meta" // nothing in Go cleans a WebM
			break
		}
		mi, err := blankMovMeta(orig)
		if err != nil {
			out.State, out.Warn = "processing", "meta"
			break
		}
		out.Duration, out.Width, out.Height, out.TakenAt = mi.Duration, mi.Width, mi.Height, mi.Created
	default:
		return out, errNotImage
	}
	return out, nil
}

// MediaFile is the stored name of item id's file with a PrepareMedia suffix.
func MediaFile(id int64, ext, suffix string) string {
	switch suffix {
	case ".d":
		return mDisplay(id)
	case ".t":
		return mThumb(id)
	}
	return mOrig(id, ext)
}

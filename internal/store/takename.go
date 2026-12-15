package store

import (
	"encoding/json"
	"strings"
)

// Take naming (DESIGN §9, web/src/music/takename.ts; keep the two in step).
// A segment has an optional band song and a free title. Linked to a song,
// the name is the song's title (live) and the own title is a subtitle
// ("eerste poging", "warmup"); a title equal to the song's is none, and one
// that starts with the song's title and a separator gives what follows.
// Not linked, the own title is the name.

const subSeps = " \t:·-–—,/|("

// SubtitleOf is the subtitle a free title gives next to the song's title.
func SubtitleOf(title, song string) string {
	t, s := strings.TrimSpace(title), strings.TrimSpace(song)
	if t == "" || s == "" {
		return t
	}
	lt, ls := strings.ToLower(t), strings.ToLower(s)
	if lt == ls {
		return ""
	}
	if strings.HasPrefix(lt, ls) && len(t) >= len(s) {
		rest := t[len(s):]
		trimmed := strings.TrimLeft(rest, subSeps)
		if trimmed != rest {
			sep := rest[:len(rest)-len(trimmed)]
			sub := strings.TrimSpace(trimmed)
			if strings.Contains(sep, "(") {
				sub = strings.TrimSpace(strings.TrimSuffix(sub, ")"))
			}
			return sub
		}
	}
	return t
}

// TakeName names a segment: the song's title and the subtitle when linked
// (songTitle != ""), else its own title or fallback.
func TakeName(title, songTitle, fallback string) (string, string) {
	if st := strings.TrimSpace(songTitle); st != "" {
		return st, SubtitleOf(title, st)
	}
	if t := strings.TrimSpace(title); t != "" {
		return t, ""
	}
	return fallback, ""
}

// nameTake derives a take's name from its one chapter and its song's
// current title (songTitle, "" when not linked or gone): the song renames
// the take, the chapter's own title is the subtitle. The stored name is the
// fallback (what it was called when published).
func nameTake(r *Recording, songTitle string) {
	var chs []struct {
		Title string `json:"title"`
		Song  int64  `json:"song"`
	}
	if json.Unmarshal(r.Chapters, &chs) != nil || len(chs) == 0 {
		return
	}
	if songTitle != "" {
		r.Song, r.SongTitle = chs[0].Song, songTitle
	}
	r.Name, r.Subtitle = TakeName(chs[0].Title, songTitle, r.Name)
}

// TakeCtx is what the app's context pills show for a recording a member
// sees (web/src/app/takepills.ts): its song (live title, reference), its
// sessie, day, planner event and setlist, Bewaard and favourite, and who
// published it. Never anything about a take's source.
type TakeCtx struct {
	Song       int64  `json:"song,omitempty"`
	SongTitle  string `json:"song_title,omitempty"`
	Subtitle   string `json:"subtitle,omitempty"`
	Reference  bool   `json:"reference,omitempty"`
	Batch      int64  `json:"batch,omitempty"`
	Day        string `json:"day,omitempty"`
	Part       string `json:"part,omitempty"`
	Event      int64  `json:"event,omitempty"`
	EventKind  string `json:"event_kind,omitempty"`
	Setlist    int64  `json:"setlist,omitempty"`
	SetName    string `json:"setlist_name,omitempty"`
	Kept       bool   `json:"kept,omitempty"`
	Faved      bool   `json:"faved,omitempty"`
	Uploader   int64  `json:"uploader,omitempty"`
	UploadedBy string `json:"uploaded_by,omitempty"`
}

// Ctx is r's context for the pills (r was checked visible to the viewer).
func (r Recording) Ctx() TakeCtx {
	return TakeCtx{Song: r.Song, SongTitle: r.SongTitle, Subtitle: r.Subtitle, Reference: r.Reference, Batch: r.Batch, Day: r.Day, Part: r.Part,
		Event: r.Event, EventKind: r.EventKind, Setlist: r.Setlist, SetName: r.SetName, Kept: r.Kept, Faved: r.Faved, Uploader: r.Uploader, UploadedBy: r.UploadedBy}
}

// takeNameSQL is the SQL form of a recording's name for alias a: a take
// by its song's current title, else its chapter's own title, else the
// stored name (for lists that do not load whole recordings).
func takeNameSQL(a string) string {
	return `CASE WHEN ` + a + `.source_rev > 0 THEN coalesce(nullif((SELECT s.title FROM songs s WHERE s.workspace_id = ` + a + `.workspace_id AND s.deleted_at IS NULL
		AND s.id = json_extract(` + a + `.chapters_json, '$[0].song')), ''), nullif(trim(json_extract(` + a + `.chapters_json, '$[0].title')), ''), ` + a + `.name) ELSE ` + a + `.name END`
}

package store

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"
)

// OwnSound is a player's own sound for a band cue (W80, M68; DESIGN §4 "Part
// cues"): the band's word ("orgel", "clean") stays in the song text, what the
// player dials on their own instrument ("A12", "preset 3") is theirs alone,
// like Bekijken and the private pen. Nobody else reads it. Song 0 is the
// sound for that word in all the member's songs (own_sound_words); a song's
// own value (own_sounds) overrides it there.
type OwnSound struct {
	Song  int64  `json:"song"`
	Cue   string `json:"cue"`
	Patch string `json:"patch"`
}

// ErrBadSound: an empty cue, or a cue or patch longer than 40 characters.
var ErrBadSound = errors.New("cue 1..40, patch 0..40 characters")

// SoundKey is the key a sound is kept under: the band's word in lower case
// with single spaces (web/src/song/cues.ts soundKey).
func SoundKey(cue string) string { return strings.Join(strings.Fields(strings.ToLower(cue)), " ") }

// MyOwnSounds lists the member's own sounds for the band's songs.
func (s *Store) MyOwnSounds(ctx context.Context, workspaceID, memberID int64) ([]OwnSound, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT o.song_id, o.cue, o.patch FROM own_sounds o JOIN songs s ON s.id = o.song_id
		WHERE o.member_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL ORDER BY o.song_id, o.cue`, memberID, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OwnSound{}
	words, err := s.DB.QueryContext(ctx, `SELECT cue, patch FROM own_sound_words WHERE member_id = ? ORDER BY cue`, memberID)
	if err != nil {
		return nil, err
	}
	for words.Next() {
		var o OwnSound
		if err := words.Scan(&o.Cue, &o.Patch); err != nil {
			words.Close()
			return nil, err
		}
		out = append(out, o)
	}
	words.Close()
	for rows.Next() {
		var o OwnSound
		if err := rows.Scan(&o.Song, &o.Cue, &o.Patch); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// SetMyOwnSound stores the member's sound for a cue of a band song; an empty
// patch removes it.
func (s *Store) SetMyOwnSound(ctx context.Context, workspaceID, memberID, songID int64, cue, patch string) (OwnSound, error) {
	cue, patch = SoundKey(cue), strings.TrimSpace(patch)
	if cue == "" || utf8.RuneCountInString(cue) > 40 || utf8.RuneCountInString(patch) > 40 {
		return OwnSound{}, ErrBadSound
	}
	if _, err := s.Song(ctx, workspaceID, songID); err != nil {
		return OwnSound{}, err
	}
	out := OwnSound{Song: songID, Cue: cue, Patch: patch}
	if patch == "" {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM own_sounds WHERE member_id = ? AND song_id = ? AND cue = ?`, memberID, songID, cue)
		return out, err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO own_sounds(member_id, song_id, cue, patch, updated_at) VALUES (?,?,?,?,?)
		ON CONFLICT(member_id, song_id, cue) DO UPDATE SET patch = excluded.patch, updated_at = excluded.updated_at`,
		memberID, songID, cue, patch, now())
	return out, err
}

// SetMyWordSound stores the member's sound for a cue word in all their songs
// of this band (M68); an empty patch removes it. song, when not 0, is the
// band song it was set from: that song's own value goes, so the new sound
// shows there too.
func (s *Store) SetMyWordSound(ctx context.Context, workspaceID, memberID, songID int64, cue, patch string) (OwnSound, error) {
	cue, patch = SoundKey(cue), strings.TrimSpace(patch)
	if cue == "" || utf8.RuneCountInString(cue) > 40 || utf8.RuneCountInString(patch) > 40 {
		return OwnSound{}, ErrBadSound
	}
	if songID != 0 {
		if _, err := s.Song(ctx, workspaceID, songID); err != nil {
			return OwnSound{}, err
		}
		if _, err := s.DB.ExecContext(ctx, `DELETE FROM own_sounds WHERE member_id = ? AND song_id = ? AND cue = ?`, memberID, songID, cue); err != nil {
			return OwnSound{}, err
		}
	}
	out := OwnSound{Cue: cue, Patch: patch}
	if patch == "" {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM own_sound_words WHERE member_id = ? AND cue = ?`, memberID, cue)
		return out, err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO own_sound_words(member_id, cue, patch, updated_at) VALUES (?,?,?,?)
		ON CONFLICT(member_id, cue) DO UPDATE SET patch = excluded.patch, updated_at = excluded.updated_at`, memberID, cue, patch, now())
	return out, err
}

package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Emoji reactions (any single emoji, never text), the old word keys read as
// their emoji, the read marker for the "Nieuw" line, and the richer cards.
func TestChatReactionsReadAtAndRichCards(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "Een")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	alg := channel(t, a, "Algemeen")
	_, m1 := post(t, a, alg.ID, map[string]any{"text": "**hoi** allemaal"})

	for _, k := range []string{"👍", "❤️", "👍🏽", "🧑‍🎤", "🇳🇱", "1️⃣", "🎵"} {
		var re msgRes
		if code := b.do("POST", "/api/messages/"+itoa(m1.ID)+"/reactions", map[string]any{"key": k, "on": true}, &re); code != 200 {
			t.Fatalf("react %q = %d", k, code)
		}
	}
	ownersComplete(t, st)
	for _, k := range []string{"", "a", "duim", "👍a", "<img>", "1", "👍 ", "😀😀😀😀😀😀😀😀😀😀😀"} {
		if code := b.do("POST", "/api/messages/"+itoa(m1.ID)+"/reactions", map[string]any{"key": k, "on": true}, nil); code != 400 {
			t.Fatalf("react %q = %d, want 400", k, code)
		}
	}
	// A reaction stored by the first version ("hart") reads as ❤️, merged with
	// the same person's ❤️, and switching ❤️ off removes both.
	if _, err := st.DB.ExecContext(ctx, `INSERT INTO message_reactions(message_id, member_id, reaction, at) VALUES (?, ?, 'hart', 1), (?, ?, 'duim', 2)`,
		m1.ID, memberID(t, b), m1.ID, memberID(t, a)); err != nil {
		t.Fatal(err)
	}
	var p convRes
	a.do("GET", "/api/convs/"+itoa(alg.ID), nil, &p)
	got := map[string][]string{}
	for _, r := range p.Messages[0].Reactions {
		got[r.Key] = r.Who
	}
	if len(got["❤️"]) != 1 || len(got["👍"]) != 2 || got["hart"] != nil || got["duim"] != nil {
		t.Fatalf("legacy reactions = %v", got)
	}
	var re msgRes
	b.do("POST", "/api/messages/"+itoa(m1.ID)+"/reactions", map[string]any{"key": "❤️", "on": false}, &re)
	for _, r := range re.Reactions {
		if r.Key == "❤️" {
			t.Fatalf("❤️ off left %+v", r)
		}
	}

	// read_at: when I last read it, before this visit marks it read again.
	var first struct {
		ReadAt int64 `json:"read_at"`
	}
	b.do("GET", "/api/convs/"+itoa(alg.ID)+"?seen=1", nil, &first)
	var second struct {
		ReadAt int64 `json:"read_at"`
	}
	b.do("GET", "/api/convs/"+itoa(alg.ID)+"?seen=1", nil, &second)
	if second.ReadAt == 0 || second.ReadAt < first.ReadAt {
		t.Fatalf("read_at = %d then %d", first.ReadAt, second.ReadAt)
	}

	// Cards: a song with tempo and capo (header only), a setlist with its
	// first titles, a recording with a small waveform.
	var s struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Snel\nKey: Am\nTempo: 132 bpm\n\n[Couplet]\nAm\nTempo: 40 staat in de tekst\n"}, &s)
	_, sm := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "song", "id": s.ID}})
	if sm.Card["tempo"] != 132.0 || sm.Card["key"] != "Am" {
		t.Fatalf("song card = %+v", sm.Card)
	}
	var sl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Najaar", "items": []any{map[string]any{"song": s.ID}, map[string]any{"break": true}}}, &sl)
	_, lm := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "setlist", "id": sl.ID}})
	if lm.Card["songs"] != 1.0 || len(lm.Card["titles"].([]any)) != 1 {
		t.Fatalf("setlist card = %+v", lm.Card)
	}
	rec, _ := recWithSong(t, a)
	peaks := make([]int, 200)
	for i := range peaks {
		peaks[i] = (i % 50) - 25
	}
	if err := st.DB.QueryRowContext(ctx, `UPDATE recordings SET peaks_json = ? WHERE id = ? RETURNING id`, string(jsonRaw(peaks)), rec.ID).Scan(new(int64)); err != nil {
		t.Fatal(err)
	}
	_, rm := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "recording", "id": rec.ID}})
	if w, _ := rm.Card["wave"].([]any); len(w) != 48 {
		t.Fatalf("recording card wave = %+v", rm.Card)
	}
	_, cm := post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "recording", "id": rec.ID, "chapter": rec.Chapters[0].ID}})
	if w, _ := cm.Card["wave"].([]any); len(w) != 48 {
		t.Fatalf("chapter card wave = %+v", cm.Card)
	}
}

func TestSongTempoAndValidReaction(t *testing.T) {
	for body, want := range map[string]int{
		"Title: x\nTempo: 96\n":              96,
		"BPM: 120 (ca.)\n\n[Intro]\nC\n":     120,
		"Title: x\n\n[Couplet]\nTempo: 99\n": 0, // in the song text, not the header
		"Tempo: snel\n":                      0,
		"Tempo: 5\n":                         0,
	} {
		if got := songTempo(body); got != want {
			t.Errorf("songTempo(%q) = %d, want %d", body, got, want)
		}
	}
	if !store.ValidReaction("✅") || !store.ValidReaction("❓") || store.ValidReaction("✅x") || store.ValidReaction("#") {
		t.Fatal("ValidReaction")
	}
}

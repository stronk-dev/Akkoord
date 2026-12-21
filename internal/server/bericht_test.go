package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Bericht (K50, DESIGN §10.8, §10.10): a one-on-one with a bandmate from
// their card, and a private message between two people is always told.

func bandNotices(t *testing.T, c *client) []store.BandNotice {
	t.Helper()
	var ns []store.BandNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	return ns
}

func dmNotices(ns []store.BandNotice, conv int64) []store.BandNotice {
	var out []store.BandNotice
	for _, n := range ns {
		if n.Kind == "dm" && n.Conv == conv {
			out = append(out, n)
		}
	}
	return out
}

// Noor writes Bram from his card in Leden: no channel, a Gesprek only the
// two of them read; every message tells Bram (bell, push and e-mail line
// without the text), a burst once; Bram sees it on the Vandaag message tile.
func TestBerichtBandmate(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, wolven, "Noor")
	bram := joined(t, ts, st, wolven, "Bram")
	sanne := joined(t, ts, st, wolven, "Sanne")
	fan := joined(t, ts, st, wolven, "Fien")
	ws := slugOf(t, st, wolven)
	noorID, bramID, fanID := meIn(t, noor, "").ID, meIn(t, bram, "").ID, meIn(t, fan, "").ID
	st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE id = ?`, fanID)

	var channels int
	st.DB.QueryRow(`SELECT count(*) FROM conversations WHERE workspace_id = ?`, wolven).Scan(&channels)

	// ---- Bericht: opens the Gesprek, no message, no channel, no notice ----
	var open struct{ Conv int64 }
	want(t, noor.do("POST", "/api/members/"+itoa(bramID)+"/gesprek", nil, &open), 200)
	conv := open.Conv
	if conv == 0 {
		t.Fatal("no conversation")
	}
	var again struct{ Conv int64 }
	want(t, noor.do("POST", "/api/members/"+itoa(bramID)+"/gesprek", nil, &again), 200)
	want(t, bram.do("POST", "/api/members/"+itoa(noorID)+"/gesprek", nil, &again), 200)
	if again.Conv != conv {
		t.Fatalf("a second Gesprek: %d, %d", again.Conv, conv)
	}
	var after int
	st.DB.QueryRow(`SELECT count(*) FROM conversations WHERE workspace_id = ?`, wolven).Scan(&after)
	if after != channels {
		t.Fatal("Bericht made a band channel")
	}
	// Not with yourself, aanhang, someone of another band, or a block.
	want(t, noor.do("POST", "/api/members/"+itoa(noorID)+"/gesprek", nil, nil), 400)
	want(t, noor.do("POST", "/api/members/"+itoa(fanID)+"/gesprek", nil, nil), 403)
	want(t, fan.do("POST", "/api/members/"+itoa(noorID)+"/gesprek", nil, nil), 403)
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	kees := joined(t, ts, st, kraaien, "Kees")
	want(t, kees.do("POST", "/api/members/"+itoa(bramID)+"/gesprek", nil, nil), 404)
	want(t, noor.do("POST", "/api/members/999999/gesprek", nil, nil), 404)

	// Empty: only Noor lists it; Bram has no notice yet.
	if g := gesprekken(t, noor, ""); len(g) != 1 || g[0].ID != conv || g[0].Other != "Bram · Wolven" {
		t.Fatalf("noor's gesprekken = %+v", g)
	}
	if g := gesprekken(t, bram, ""); len(g) != 0 {
		t.Fatalf("an empty Gesprek shows for Bram: %+v", g)
	}
	if len(dmNotices(bandNotices(t, bram), conv)) != 0 {
		t.Fatal("a notice before any message")
	}

	// ---- the first message tells Bram: bell, alert without the text ----
	code, first := postIn(t, noor, ws, conv, map[string]any{"text": "Kun je op 14 maart?"})
	want(t, code, 201)
	ns := dmNotices(bandNotices(t, bram), conv)
	if len(ns) != 1 || ns[0].By != "Noor" || ns[0].ConvTitle != "Noor · Wolven" || ns[0].Count != 1 || ns[0].Message != first.ID {
		t.Fatalf("bram's dm notice = %+v", ns)
	}
	al := alertOf(ns[0])
	if al == nil || al.Kind != "talk" || al.Title != "Wolven" || al.Body != "Noor stuurde je een bericht" || al.Path != "/overleg/"+itoa(conv)+"#m"+itoa(first.ID) {
		t.Fatalf("alert = %+v", al)
	}
	if strings.Contains(al.Title+al.Body+al.Path, "maart") {
		t.Fatal("the message text in a push or e-mail line")
	}
	firstID := ns[0].ID

	// ---- a burst folds: same notice (no second push), newest message, count ----
	_, second := postIn(t, noor, ws, conv, map[string]any{"text": "Of anders de 21e"})
	postIn(t, noor, ws, conv, map[string]any{"text": "Laat maar weten"})
	ns = dmNotices(bandNotices(t, bram), conv)
	if len(ns) != 1 || ns[0].ID != firstID || ns[0].Count != 3 || ns[0].Message == second.ID || ns[0].Message == first.ID {
		t.Fatalf("burst = %+v", ns)
	}
	if al := alertOf(ns[0]); al.Body != "Noor stuurde je 3 berichten" {
		t.Fatalf("burst alert = %+v", al)
	}

	// ---- after a pause, a new notice (told again), still one in the bell ----
	st.DB.Exec(`UPDATE scene_notices SET created_at = created_at - 11*60*1000 WHERE kind = 'dm'`)
	postIn(t, noor, ws, conv, map[string]any{"text": "Hallo?"})
	ns = dmNotices(bandNotices(t, bram), conv)
	if len(ns) != 1 || ns[0].ID == firstID || ns[0].Count != 4 {
		t.Fatalf("after a pause = %+v", ns)
	}

	// ---- Vandaag: direct messages have their own count, never a task ----
	v, _ := startOf(t, bram, ws)
	chat := v.messages(t)
	if chat.Count != 4 || len(chat.Rows) != 1 || len(chat.Previews) != 1 ||
		chat.Previews[0].Line != "Hallo?" || chat.Previews[0].At == 0 {
		t.Fatalf("message tile = %+v", chat)
	}
	td := chat.Rows[0]
	if td.Kind != "gesprek" || td.Group != "" || td.Href != "/overleg/"+itoa(conv) || !strings.Contains(td.Title, "Noor · Wolven") || !strings.Contains(td.Title, "4 nieuw") {
		t.Fatalf("gesprek row = %+v", td)
	}
	if v, _ := startOf(t, noor, ws); v.messages(t).Count != 0 {
		t.Fatal("own messages make a row")
	}

	// ---- reading it reads the notice; the next message starts a new one ----
	want(t, bram.do("GET", "/api/convs/"+itoa(conv)+"?seen=1", nil, nil), 200)
	ns = dmNotices(bandNotices(t, bram), conv)
	if len(ns) != 1 || !ns[0].Read {
		t.Fatalf("after reading = %+v", ns)
	}
	if v, _ := startOf(t, bram, ws); strings.Contains(strings.Join(v.kinds(""), ","), "gesprek") {
		t.Fatal("the row stays after reading")
	}
	postIn(t, bram, ws, conv, map[string]any{"text": "Ja, 14 maart kan"})
	if g := gesprekken(t, bram, ""); len(g) != 1 {
		t.Fatal("Bram lists it once written")
	}
	ns = dmNotices(bandNotices(t, noor), conv)
	if len(ns) != 1 || ns[0].By != "Bram" || ns[0].Count != 1 {
		t.Fatalf("noor's notice = %+v", ns)
	}

	// ---- visibility: Sanne (same band) never reads it ----
	want(t, sanne.do("GET", "/api/convs/"+itoa(conv), nil, nil), 404)
	want(t, sanne.do("GET", "/api/convs/"+itoa(conv)+"/messages", nil, nil), 404)
	want(t, sanne.do("POST", "/api/convs/"+itoa(conv)+"/messages", map[string]any{"text": "ik ook"}, nil), 404)
	if len(gesprekken(t, sanne, "")) != 0 || len(dmNotices(bandNotices(t, sanne), conv)) != 0 {
		t.Fatal("a third bandmate sees it")
	}
	if _, body := raw(t, sanne, "/api/convs?kind=channel"); strings.Contains(body, "maart") {
		t.Fatal("in a bandmate's channel list")
	}

	// ---- muted: no notice; blocked: no notice and no Bericht ----
	want(t, noor.do("GET", "/api/convs/"+itoa(conv)+"?seen=1", nil, nil), 200)
	st.DB.Exec(`UPDATE account_reads SET muted = 1 WHERE conversation_id = ? AND account_id = ?`, conv, accountOf(t, noor))
	postIn(t, bram, ws, conv, map[string]any{"text": "stil"})
	if ns := dmNotices(bandNotices(t, noor), conv); len(ns) != 1 || !ns[0].Read {
		t.Fatalf("muted, still told: %+v", ns)
	}
	st.DB.Exec(`UPDATE account_reads SET muted = 0 WHERE conversation_id = ?`, conv)
	want(t, bram.do("POST", "/api/person-blocks", map[string]int64{"member": noorID}, nil), 201)
	var refused map[string]any
	want(t, bram.do("POST", "/api/members/"+itoa(noorID)+"/gesprek", nil, &refused), 409)
	if refused["message"] == nil {
		t.Fatalf("blocked answer = %v", refused)
	}
	if code, _ := postIn(t, noor, ws, conv, map[string]any{"text": "?"}); code != 403 {
		t.Fatalf("post to someone who blocked you = %d", code)
	}
	var unread int
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices WHERE account_id = ? AND conversation_id = ? AND read_at IS NULL`, accountOf(t, bram), conv).Scan(&unread)
	if unread != 0 || len(dmNotices(bandNotices(t, bram), conv)) != 0 {
		t.Fatal("blocked, still told")
	}
}

// A burst of messages in a Gesprek is one push (the folded notice keeps its
// id); after a pause the next message is pushed again. Never the text.
func TestBerichtPushBurst(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	slug := slugOf(t, st, ws)
	if code := fp.subscribe(bram, "/bram", "talk"); code != 200 {
		t.Fatalf("subscribe = %d", code)
	}
	var open struct{ Conv int64 }
	want(t, noor.do("POST", "/api/members/"+itoa(meID(bram))+"/gesprek", nil, &open), 200)
	for _, text := range []string{"Kun je op 14 maart?", "Of de 21e", "Laat maar weten"} {
		if code, _ := postIn(t, noor, slug, open.Conv, map[string]any{"text": text}); code != 201 {
			t.Fatalf("post = %d", code)
		}
	}
	m := fp.waitFor(t, "/bram", 1)[0]
	if m.Kind != "talk" || m.Title != "De Wolven" || !strings.HasPrefix(m.Body, "Noor stuurde je ") || !strings.Contains(m.Path, "/overleg/"+itoa(open.Conv)+"#m") {
		t.Fatalf("push = %+v", m)
	}
	if strings.Contains(m.Body+m.Title, "maart") {
		t.Fatal("message text in a push")
	}
	time.Sleep(150 * time.Millisecond)
	if got := fp.messages("/bram"); len(got) != 1 {
		t.Fatalf("a burst pushed %d times: %+v", len(got), got)
	}
	st.DB.Exec(`UPDATE scene_notices SET created_at = created_at - 11*60*1000 WHERE kind = 'dm'`)
	postIn(t, noor, slug, open.Conv, map[string]any{"text": "Hallo?"})
	if got := fp.waitFor(t, "/bram", 2); got[1].Body != "Noor stuurde je 4 berichten" {
		t.Fatalf("after a pause = %+v", got[1])
	}
}

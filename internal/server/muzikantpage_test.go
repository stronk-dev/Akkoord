package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The page per musician in Scene (U65, DESIGN §6.6): the card as in the
// list with a level per instrument in words, Contact for players (the
// sender sees the card's name, never a band the card does not show), and
// Vragen om in te vallen for a lid, which asks that person first only when
// the invallerlijst's own rules (list, region, free, no blocks) let them be
// asked at all.

type cardPageRes struct {
	Card    store.PublicCard `json:"card"`
	Posts   []store.Post     `json:"posts"`
	Contact bool             `json:"contact"`
	Inval   *struct {
		Can    prikCan            `json:"can"`
		Events []store.InvalEvent `json:"events"`
		Region string             `json:"region"`
	} `json:"inval"`
	Sample *cardSample `json:"sample"`
}

func cardID(t *testing.T, c *client) int64 {
	t.Helper()
	var mine struct{ Card store.MusicianCard }
	want(t, c.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	return mine.Card.ID
}

func TestMusicianPage(t *testing.T) {
	w := newInvalWorld(t)
	ev := w.gig(invalDay, "20:30")
	// Kees shows his card with levels: one for an instrument not on the card,
	// one with an unknown step; both are dropped.
	card := map[string]any{"on": true, "name": "Kees K", "instruments": []string{"basgitaar", "zang"}, "region": "utrecht", "genres": []string{"funk"},
		"levels": map[string]any{"basgitaar": map[string]any{"step": "podium", "line": "strak in de pocket"}, "zang": map[string]any{"step": "10"}, "drums": map[string]any{"step": "leert"}}}
	want(t, w.kees.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	kees := cardID(t, w.kees)

	var p cardPageRes
	code, raw, _ := w.lars.raw("GET", "/api/muzikanten/"+itoa(kees), nil, nil)
	json.Unmarshal(raw, &p)
	if code != 200 || p.Card.Name != "Kees K" || len(p.Card.Levels) != 1 || p.Card.Levels["bas"].Step != "podium" || p.Card.Levels["bas"].Line != "strak in de pocket" {
		t.Fatalf("page = %d %s", code, raw)
	}
	// Never a band the card does not show, never a number for a level.
	for _, bad := range []string{"Koperkapel", `"level":`, `"step":3`} {
		if strings.Contains(string(raw), bad) {
			t.Fatalf("the page holds %q: %s", bad, raw)
		}
	}
	if !p.Contact || p.Inval == nil || !p.Inval.Can.OK || p.Inval.Region != "utrecht" || len(p.Inval.Events) != 1 || p.Inval.Events[0].ID != ev.ID {
		t.Fatalf("Lars's actions: %s", raw)
	}
	// An invaller of De Wolven may make contact but not ask (asking is a lid's).
	w.st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Piet'`)
	p = cardPageRes{}
	want(t, w.piet.do("GET", "/api/muzikanten/"+itoa(kees), nil, &p), 200)
	if !p.Contact || p.Inval != nil {
		t.Fatalf("invaller's actions: %+v", p)
	}
	// My own page offers neither.
	p = cardPageRes{}
	want(t, w.kees.do("GET", "/api/muzikanten/"+itoa(kees), nil, &p), 200)
	if !p.Card.Mine || p.Contact || p.Inval != nil {
		t.Fatalf("own page: %+v", p)
	}
	// A card that is off, or unknown, is not found.
	want(t, w.lars.do("GET", "/api/muzikanten/999999", nil, nil), 404)

	// Vragen om in te vallen from Kees's card: Kees is asked.
	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht", "card": kees}, &res), 201)
	if got := strings.Join(w.asked(res.Requests[0].ID), ","); got != "Kees" {
		t.Fatalf("asked from the card: %s", got)
	}
	// From the card of someone who blocked Lars: the block still holds, silently.
	want(t, w.bram.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Bram", "instruments": []string{"contrabas"}, "region": "utrecht"}, nil), 200)
	want(t, w.bram.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"contrabas"}, "last_minute": true, "region": "utrecht"}, nil), 200)
	res.Requests = nil
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"contrabas"}, "region": "utrecht", "card": cardID(t, w.bram)}, &res), 201)
	if got := w.asked(res.Requests[0].ID); len(got) != 0 {
		t.Fatalf("a blocked person was asked from their card: %v", got)
	}

	// Contact from the page: the sender sees the card's name only.
	if err := w.st.SetPrivacy(t.Context(), w.accts["Kees"], store.Privacy{ContactOpen: true}); err != nil {
		t.Fatal(err)
	}
	want(t, w.lars.do("POST", "/api/contact", map[string]any{"card": kees, "text": "Hoi Kees, zin om eens te spelen?"}, nil), 201)
	var lc, kc struct{ Incoming, Outgoing []store.Contact }
	want(t, w.lars.do("GET", "/api/contact", nil, &lc), 200)
	if len(lc.Outgoing) != 1 || lc.Outgoing[0].To != "Kees K" {
		t.Fatalf("Lars's outgoing: %+v", lc.Outgoing)
	}
	want(t, w.kees.do("GET", "/api/contact", nil, &kc), 200)
	if len(kc.Incoming) != 1 || !strings.HasPrefix(kc.Incoming[0].From, "Lars") {
		t.Fatalf("Kees's incoming: %+v", kc.Incoming)
	}
	// A card that is off takes no contact request.
	card["on"] = false
	want(t, w.kees.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	want(t, w.piet.do("POST", "/api/contact", map[string]any{"card": kees, "text": "Hoi"}, nil), 404)
	want(t, w.lars.do("GET", "/api/muzikanten/"+itoa(kees), nil, nil), 404)
}

// Zo klinkt het: one live release of a band shown on the card that reaches
// everyone signed in; the page plays it only to whom the release rule
// admits, and drops it when the band is no longer on the card.
func TestMusicianSample(t *testing.T) {
	f := newReleaseFixture(t)
	code, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "audience": "scene"})
	if code != 201 {
		t.Fatalf("release = %d", code)
	}
	id := int64(rel["id"].(float64))
	var mine struct {
		Samples []sampleOption `json:"samples"`
	}
	want(t, f.b.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	if len(mine.Samples) != 1 || mine.Samples[0].ID != id || mine.Samples[0].Title != "Nachtbus" {
		t.Fatalf("options = %+v", mine.Samples)
	}
	card := map[string]any{"on": true, "name": "Bas", "instruments": []string{"bas"}, "bands": []int64{}, "sample": id}
	// Only with its band on the card.
	want(t, f.b.do("PUT", "/api/me/muzikantkaart", card, nil), 400)
	card["bands"] = []int64{f.ws}
	want(t, f.b.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	bas := cardID(t, f.b)

	var p cardPageRes
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(bas), nil, &p), 200)
	if p.Sample == nil || p.Sample.Title != "Nachtbus" || p.Sample.Audio != "/api/releases/"+itoa(id)+"/audio" || p.Sample.BandName != "One" {
		t.Fatalf("Olga's page: %+v", p.Sample)
	}
	want(t, f.other.do("GET", p.Sample.Audio, nil, nil), 200)
	// A band One blocked sees the card but never the sample.
	p = cardPageRes{}
	want(t, f.banned.do("GET", "/api/muzikanten/"+itoa(bas), nil, &p), 200)
	if p.Sample != nil {
		t.Fatalf("a blocked band sees the sample: %+v", p.Sample)
	}
	// An aanhang-only release is no option.
	want(t, f.a.do("PUT", "/api/band/releases/"+itoa(id), map[string]any{"audience": "aanhang"}, nil), 200)
	p = cardPageRes{}
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(bas), nil, &p), 200)
	if p.Sample != nil {
		t.Fatalf("an aanhang release plays on the card: %+v", p.Sample)
	}
	want(t, f.b.do("GET", "/api/me/muzikantkaart", nil, &mine), 200)
	if len(mine.Samples) != 0 {
		t.Fatalf("aanhang release offered: %+v", mine.Samples)
	}
	// Back to scene, then the band is unticked: the sample goes with it.
	want(t, f.a.do("PUT", "/api/band/releases/"+itoa(id), map[string]any{"audience": "scene"}, nil), 200)
	card["bands"], card["sample"] = []int64{}, 0
	want(t, f.b.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	f.st.DB.Exec(`UPDATE musician_cards SET sample_release = ? WHERE id = ?`, id, bas) // as if left over
	p = cardPageRes{}
	want(t, f.other.do("GET", "/api/muzikanten/"+itoa(bas), nil, &p), 200)
	if p.Sample != nil {
		t.Fatalf("a band off the card still plays: %+v", p.Sample)
	}
}

// Faces on the scene agenda (U65): who comes, by their own tick, only to
// whom the event page names them (the host, or someone going who shows
// their own name). Never approximate hidden attendees from counts.
func TestSceneAgendaFaces(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	lars := joined(t, ts, st, wolven, "Lars")
	sanne := joined(t, ts, st, koper, "Sanne")
	kees := joined(t, ts, st, koper, "Kees")
	piet := joined(t, ts, st, koper, "Piet")
	anna := joined(t, ts, st, koper, "Anna")
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	var ev store.Event
	want(t, lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(3), "part": "avond", "kind": "optreden", "state": "bevestigd"}, &ev), 201)
	want(t, lars.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]any{"visibility": "hub", "kind": "gig", "region": "Utrecht"}, nil), 200)
	for _, x := range []struct {
		c    *client
		show bool
	}{{sanne, true}, {kees, true}, {piet, false}} { // in this order: the faces follow it
		want(t, x.c.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "publiek", "show_name": x.show}, nil), 200)
	}
	faces := func(c *client) (bool, []string) {
		var ag struct{ Items []store.AgendaItem }
		want(t, c.do("GET", "/api/scene/agenda", nil, &ag), 200)
		if len(ag.Items) != 1 {
			t.Fatalf("agenda: %+v", ag)
		}
		var names []string
		for _, f := range ag.Items[0].Faces {
			names = append(names, f.Name)
		}
		return ag.Items[0].Others, names
	}
	for c, wantFaces := range map[*client]string{lars: "Sanne,Kees", kees: "Sanne,Kees", piet: "", anna: ""} {
		more, got := faces(c)
		if more || strings.Join(got, ",") != wantFaces {
			t.Errorf("more=%v, names=%v, want only %q", more, got, wantFaces)
		}
	}
	for _, c := range []*client{piet, anna} {
		want(t, c.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "publiek", "show_name": true}, nil), 200)
	}
	if more, names := faces(lars); !more || len(names) != 3 {
		t.Fatalf("four attendees: got %v, more %v", names, more)
	}
}

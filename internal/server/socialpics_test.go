package server

import (
	"context"
	"io"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// getPic fetches a scoped picture URL: status and Cache-Control.
func getPic(t *testing.T, c *client, url string) (int, string) {
	t.Helper()
	res := c.rawT("GET", url, "", nil, nil)
	defer res.Body.Close()
	io.Copy(io.Discard, res.Body)
	return res.StatusCode, res.Header.Get("Cache-Control")
}

type picMsg struct {
	ID     int64
	Body   string
	AsBand bool `json:"as_band"`
	Pic    string
}

func picMsgs(t *testing.T, c *client, conv int64) map[string]picMsg {
	t.Helper()
	var out struct{ Messages []picMsg }
	want(t, c.do("GET", "/api/convs/"+itoa(conv), nil, &out), 200)
	m := map[string]picMsg{}
	for _, x := range out.Messages {
		m[x.Body] = x
	}
	return m
}

// Pleinen show pictures (16 Dec): the author's band-member avatar, or the band logo for a post
// als band, through a message-scoped route. Only for the plein's audience,
// never for a message by someone the viewer blocked, and no member or
// account id in the URL.
func TestPleinPictures(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sanne := joined(t, ts, st, wolven, "Sanne")
	lotte := joined(t, ts, st, wolven, "Lotte")
	kees := joined(t, ts, st, koper, "Kees")
	wim := joined(t, ts, st, koper, "Wim")
	setTierDB(t, st, lotte, store.TierAanhang)
	setTierDB(t, st, wim, store.TierWacht)
	makeAdmin(t, st, kees)
	gear := seedPlein(t, kees, "Gear", "onderwerp", "", "muzikanten")
	utrecht := seedPlein(t, kees, "Utrecht", "onderwerp", "", "muzikanten")

	img := pngBytes(t)
	sid := meID(sanne)
	if res := sanne.rawT("PUT", "/api/members/"+itoa(sid)+"/avatar", "image/png", img, nil); res.StatusCode != 200 {
		t.Fatalf("avatar upload = %d", res.StatusCode)
	}
	for _, p := range []map[string]any{{"text": "Mijn pedalboard"}, {"text": "Namens de band", "as_band": true}} {
		if code, _, j := pleinPost(t, sanne, gear.Conv, p); code != 201 {
			t.Fatalf("post = %d %v", code, j)
		}
	}
	pleinPost(t, kees, gear.Conv, map[string]any{"text": "Zonder foto"})
	if code, _, _ := pleinPost(t, kees, utrecht.Conv, map[string]any{"text": "Elders hier"}); code != 201 {
		t.Fatal("kees posts in utrecht")
	}

	ms := picMsgs(t, kees, gear.Conv)
	own, band, none := ms["Mijn pedalboard"], ms["Namens de band"], ms["Zonder foto"]
	re := regexp.MustCompile(`^/api/pleinen/` + itoa(gear.ID) + `/messages/` + itoa(own.ID) + `/avatar\?v=\d+$`)
	if !re.MatchString(own.Pic) {
		t.Fatalf("own pic = %q", own.Pic)
	}
	if band.Pic != "" || none.Pic != "" {
		t.Fatalf("no logo / no avatar, still a pic: %q %q", band.Pic, none.Pic)
	}
	_, rawJSON := raw(t, kees, "/api/convs/"+itoa(gear.Conv))
	if strings.Contains(rawJSON, "/members/") || strings.Contains(rawJSON, "/accounts/") {
		t.Fatalf("a member route leaked: %s", rawJSON)
	}
	if code, cc := getPic(t, kees, own.Pic); code != 200 || cc != "private, max-age=300" {
		t.Fatalf("kees gets sanne's pic = %d %q", code, cc)
	}
	if code, _ := getPic(t, kees, "/api/pleinen/"+itoa(gear.ID)+"/messages/"+itoa(none.ID)+"/avatar"); code != 404 {
		t.Fatalf("no avatar = %d", code)
	}
	// The other band's member route stays closed: only the plein route works.
	if code, _ := getPic(t, kees, "/api/members/"+itoa(sid)+"/avatar"); code != 404 {
		t.Fatalf("member route across bands = %d", code)
	}

	// Als band: the band logo, once there is one.
	if res := sanne.rawT("PUT", "/api/band/logo", "image/png", img, nil); res.StatusCode != 200 {
		t.Fatalf("logo upload = %d", res.StatusCode)
	}
	band = picMsgs(t, kees, gear.Conv)["Namens de band"]
	if band.Pic == "" {
		t.Fatal("band post without the logo")
	}
	if code, _ := getPic(t, kees, band.Pic); code != 200 {
		t.Fatalf("band logo = %d", code)
	}

	// Not the audience: aanhang (no Muzikantkaart) on a plein, wacht anywhere.
	if code, _ := getPic(t, lotte, own.Pic); code != 403 {
		t.Fatalf("aanhang on a plein = %d", code)
	}
	if code, _ := getPic(t, wim, own.Pic); code != 403 {
		t.Fatalf("wacht = %d", code)
	}
	// A message of another plein under this plein's path.
	lm := picMsgs(t, kees, utrecht.Conv)["Elders hier"]
	if code, _ := getPic(t, kees, "/api/pleinen/"+itoa(gear.ID)+"/messages/"+itoa(lm.ID)+"/avatar"); code != 403 {
		t.Fatalf("message of another plein = %d", code)
	}

	// Blocked: no pic in the list, the route refuses. (Blocking needs the
	// person to be known: their band is listed in the directory.)
	want(t, sanne.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil), 200)
	if code := kees.do("POST", "/api/person-blocks", map[string]any{"member": sid}, nil); code != 201 {
		t.Fatalf("block = %d", code)
	}
	if p := picMsgs(t, kees, gear.Conv)["Mijn pedalboard"].Pic; p != "" {
		t.Fatalf("blocked author still has a pic: %q", p)
	}
	if code, _ := getPic(t, kees, own.Pic); code != 403 {
		t.Fatalf("blocked author's pic = %d", code)
	}
}

// The Muzikantkaart shows a photo only with "Foto tonen" (off by default):
// the member picture of the first band shown on the card, through a
// card-scoped route; never to someone who blocked the person.
func TestCardPhoto(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	a := joined(t, ts, st, w1, "Anna")
	b := joined(t, ts, st, w1, "Bas")
	c := joined(t, ts, st, w1, "Cor")
	setTierDB(t, st, c, store.TierAanhang)
	aid := meID(a)
	if res := a.rawT("PUT", "/api/members/"+itoa(aid)+"/avatar", "image/png", pngBytes(t), nil); res.StatusCode != 200 {
		t.Fatalf("avatar upload = %d", res.StatusCode)
	}
	cards := func() []store.PublicCard {
		var out []store.PublicCard
		want(t, b.do("GET", "/api/muzikanten", nil, &out), 200)
		return out
	}
	card := map[string]any{"on": true, "name": "Anna K", "bands": []int64{w1}}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	cs := cards()
	if len(cs) != 1 || cs[0].Photo != "" {
		t.Fatalf("photo off by default: %+v", cs)
	}
	photo := "/api/muzikanten/" + itoa(cs[0].ID) + "/photo"
	if code, _ := getPic(t, b, photo); code != 404 {
		t.Fatalf("photo while off = %d", code)
	}
	// On, but no band shown: no picture to take.
	card["photo"], card["bands"] = true, []int64{}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	if cs = cards(); cs[0].Photo != "" {
		t.Fatalf("photo without a band: %q", cs[0].Photo)
	}
	card["bands"] = []int64{w1}
	var saved store.MusicianCard
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, &saved), 200)
	if !saved.Photo {
		t.Fatal("photo flag not saved")
	}
	cs = cards()
	if !regexp.MustCompile(`^` + photo + `\?v=\d+$`).MatchString(cs[0].Photo) {
		t.Fatalf("photo url = %q", cs[0].Photo)
	}
	if code, cc := getPic(t, b, cs[0].Photo); code != 200 || cc != "private, max-age=300" {
		t.Fatalf("photo = %d %q", code, cc)
	}
	if code, _ := getPic(t, c, cs[0].Photo); code != 403 { // Muzikanten is for musicians: aanhang only with a card on (tiers.go musicianRoutes)
		t.Fatalf("aanhang without a card sees a card photo = %d", code)
	}
	want(t, b.do("POST", "/api/person-blocks", map[string]any{"member": aid}, nil), 201)
	if cs = cards(); len(cs) == 1 && cs[0].Photo != "" {
		t.Fatalf("blocked, still a photo: %q", cs[0].Photo)
	}
	if code, _ := getPic(t, b, photo); code != 403 {
		t.Fatalf("blocked photo = %d", code)
	}
}

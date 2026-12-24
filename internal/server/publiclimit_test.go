package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// W89: the images a public page embeds have a budget of their own, so a
// photo-rich page never uses up a visitor's page views; both budgets still
// end in 429. Content-hashed bundles are outside the limiter.
func TestPublicImagesHaveTheirOwnBudget(t *testing.T) {
	ok := func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) }
	get := func(h http.HandlerFunc) int {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/p/x", nil)
		r.RemoteAddr = "192.0.2.7:4000"
		h(w, r)
		return w.Code
	}
	// One minute's window: retry once when the minute turned during a round.
	for try := 0; ; try++ {
		minute := time.Now().Unix() / 60
		lim := &rateLimit{perIP: publicPerIP, global: publicGlobal}
		page, img := lim.wrap(ok), lim.image(ok)
		var pageCodes, imgCodes []int
		for i := 0; i < publicImagesPerIP; i++ {
			imgCodes = append(imgCodes, get(img))
		}
		for i := 0; i < publicPerIP; i++ {
			pageCodes = append(pageCodes, get(page))
		}
		overPage, overImg := get(page), get(img)
		if time.Now().Unix()/60 != minute && try == 0 {
			continue
		}
		for i, c := range imgCodes {
			if c != 204 {
				t.Fatalf("image %d = %d: images must not share the page budget", i, c)
			}
		}
		for i, c := range pageCodes {
			if c != 204 {
				t.Fatalf("page %d after %d images = %d: images ate the page views", i, publicImagesPerIP, c)
			}
		}
		if overPage != 429 || overImg != 429 {
			t.Fatalf("over the budgets: page %d, image %d; both must answer 429", overPage, overImg)
		}
		break
	}

	// Through the real routes: a visitor who used up the page views still
	// gets the band's logo and the page's hashed bundles.
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Drie")
	joined(t, ts, st, ws, "Anna")
	m, _ := st.Members(ctx, ws)
	mem := m[0]
	mem.Workspace.ID, mem.Workspace.Slug = ws, slugOf(t, st, ws)
	p, err := st.SaveBandPage(ctx, mem, store.BandPage{Genres: []string{}, Public: store.PublicPage{On: true, Bio: true}})
	if err != nil || p.Public.Slug == "" {
		t.Fatal(err)
	}
	url := ts.URL + "/p/" + p.Public.Slug
	for try := 0; ; try++ {
		minute := time.Now().Unix() / 60
		code, body, _ := pubGet(t, url, nil)
		if code != 200 {
			if try == 0 && code == 429 {
				time.Sleep(time.Until(time.Unix((minute+1)*60, 0)))
				continue
			}
			t.Fatalf("page = %d", code)
		}
		_ = body
		_, shell, _ := pubGet(t, ts.URL+"/", nil) // the app shell names its content-hashed bundles
		asset := regexp.MustCompile(`(?:src|href)="(/[^"]+\.[0-9a-f]{6,}\.(?:js|css|woff2))"`).FindStringSubmatch(shell)
		if asset == nil {
			t.Fatal("no content-hashed bundle in the app shell")
		}
		for i := 1; i < publicPerIP; i++ {
			pubGet(t, url, nil)
		}
		pageOver, _, _ := pubGet(t, url, nil)
		logo, _, _ := pubGet(t, url+"/logo", nil) // no logo shown: 404, never 429
		bundle, _, _ := pubGet(t, ts.URL+asset[1], nil)
		if time.Now().Unix()/60 != minute && try == 0 {
			time.Sleep(time.Until(time.Unix((minute+1)*60, 0)))
			continue
		}
		if pageOver != 429 {
			t.Fatalf("page over the limit = %d", pageOver)
		}
		if logo == 429 {
			t.Fatal("the logo shares the page budget")
		}
		if bundle != 200 {
			t.Fatalf("bundle %s after the page budget = %d", asset[1], bundle)
		}
		break
	}
}

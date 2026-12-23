package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"fmt"
	"html/template"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"golang.org/x/image/draw"
)

//go:embed releaseplayer.js
var releasePlayerJS string

// releaseListenJS reports one real listen (numbers.go, E83). The detail page
// and the embed carry it; feeds and lists stay script-free.
//
//go:embed releaselisten.js
var releaseListenJS string

func scriptHash(js string) string {
	h := sha256.Sum256([]byte(js))
	return "'sha256-" + base64.StdEncoding.EncodeToString(h[:]) + "'"
}

var releasePlayerPolicy = publicCSP("'none'") + "; script-src " + scriptHash(releasePlayerJS) + " " + scriptHash(releaseListenJS) + "; connect-src 'self'"

// releaseEmbedPolicy: the frame any site may embed, with the listen report
// only. It never reads the visitor's session.
var releaseEmbedPolicy = publicCSP("*") + "; script-src " + scriptHash(releaseListenJS) + "; connect-src 'self'"

// Only the detail page gets the player. Feeds and lists are independent of
// the visitor's session and keep the script-free policy; the frame gets the
// listen report alone.
func (s *server) releasePlayer(w http.ResponseWriter, r *http.Request, c releaseCtx, v *pubReleaseView, ask bool) {
	h := w.Header()
	h.Add("Vary", "Cookie")
	h.Set("Content-Security-Policy", releasePlayerPolicy)
	v.Script = template.JS(releasePlayerJS) // a fixed embedded asset
	v.ListenJS = template.JS(releaseListenJS)
	v.Ask = ask
	v.Wave = s.releaseWavePath(c)
	t := s.pageText(r)
	v.Date = t.Long(time.UnixMilli(c.x.CreatedAt).Format(time.DateOnly))
	v.Image = v.URL + "/og.jpg"
	if i := bytes.IndexByte([]byte(v.Cover), '?'); i >= 0 {
		v.Image += v.Cover[i:]
	}
	duration := int(max(c.rec.Duration, c.take.Duration))
	kind := t.T("pub.r.kind.single")
	switch c.x.Kind {
	case "studio", "live", "demo", "clip", "video":
		kind = t.T("pub.r.kind." + c.x.Kind)
	}
	v.Desc = kind
	if duration > 0 {
		v.Desc += fmt.Sprintf(" · %d:%02d", duration/60, duration%60)
	}
	v.Desc += " · " + t.T("pub.r.listenOn")
	s.publicReleaseVideo(r, c, v)
	viewer, ok := s.publicViewer(r)
	if !ok || viewer == 0 {
		// Signed out: the account door opens the sign-in over the landing
		// page, which can be closed and returns to this release either way
		// (login.ts loginReturn); signed in, the follow button is here.
		v.Login = "/?terug=" + url.QueryEscape(v.OwnerURL+"/r/"+strconv.FormatInt(c.x.ID, 10))
		return
	}
	h.Set("Cache-Control", "private, no-store, no-transform")
	if c.x.Band != 0 && s.st.ReleaseBlocked(r.Context(), c.x.Band, viewer) {
		return
	}
	if f := s.watchFollow(r.Context(), viewer, c.x.Band, c.x.Account); f != nil {
		v.Following = f.Following
		id := strconv.FormatInt(f.ID, 10)
		v.FollowPath = "/api/scene/follow/" + id
		if f.Kind != "band" {
			v.FollowPath = "/api/muzikanten/" + id + "/follow"
		}
	}
}

// A bounded in-memory cache for social previews. A hit never bypasses the
// current audience check or the publisher's choice of artwork.
type releaseCardCache struct {
	sync.Mutex
	items      map[int64]releaseCard
	generation uint64
}
type releaseCard struct {
	key  string
	data []byte
}

func (c *releaseCardCache) drop(id int64) {
	c.Lock()
	defer c.Unlock()
	c.generation++
	if id == 0 {
		clear(c.items)
	} else {
		delete(c.items, id)
	}
}
func (s *server) withdrawRelease(ctx context.Context, id int64) error {
	err := s.st.WithdrawRelease(ctx, id)
	if err == nil {
		s.previewCards.drop(id)
	}
	return err
}

func (s *server) pubReleasePreview(w http.ResponseWriter, r *http.Request) {
	_, c, ok := s.pubRelease(w, r)
	if ok {
		s.serveReleasePreview(w, r, c)
	}
}

func (s *server) serveReleasePreview(w http.ResponseWriter, r *http.Request, c releaseCtx) {
	ctx := r.Context()
	key := c.x.Cover + "/" + s.publicReleaseCoverPath(ctx, c, "")
	cache := &s.previewCards
	cache.Lock()
	stored, gen := cache.items[c.x.ID], cache.generation
	data := stored.data
	cache.Unlock()
	if data == nil || stored.key != key {
		var cover []byte
		switch c.x.Cover {
		case "image":
			_, cover, _, _ = s.st.ReleaseCover(ctx, c.x.ID)
		case "logo":
			_, cover, _, _ = s.st.BandLogo(ctx, c.x.Band)
		}
		data = releaseCardJPEG(cover)
		cache.Lock()
		// A hide during rendering must not put an evicted card back.
		if gen == cache.generation {
			if cache.items == nil || len(cache.items) >= 24 {
				cache.items = make(map[int64]releaseCard)
			}
			cache.items[c.x.ID] = releaseCard{key, data}
		}
		cache.Unlock()
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Write(data)
}

// Expand the square cover into a landscape card with a decorative record
// behind it. The fallback uses the same palette as the in-page sleeve.
func releaseCardJPEG(cover []byte) []byte {
	dst := image.NewRGBA(image.Rect(0, 0, 1200, 630))
	cream := color.RGBA{255, 248, 233, 255}
	ink := color.RGBA{23, 37, 35, 255}
	orange := color.RGBA{255, 116, 78, 255}
	mint := color.RGBA{182, 223, 200, 255}
	draw.Draw(dst, dst.Bounds(), image.NewUniform(cream), image.Point{}, draw.Src)
	for y := -272; y < 272; y++ {
		for x := -272; x < 272; x++ {
			r := x*x + y*y
			if r > 272*272 {
				continue
			}
			col := ink
			switch {
			case r < 10*10:
				col = cream
			case r < 97*97:
				col = orange
			case r%(32*32) < 120:
				col = color.RGBA{53, 71, 68, 255}
			}
			dst.SetRGBA(x+778, y+315, col)
		}
	}
	src, _, _ := image.Decode(bytes.NewReader(cover))
	if src != nil {
		b := src.Bounds()
		size := min(b.Dx(), b.Dy())
		offset := image.Pt((b.Dx()-size)/2, (b.Dy()-size)/2)
		draw.CatmullRom.Scale(dst, image.Rect(150, 40, 700, 590), src, image.Rect(0, 0, size, size).Add(b.Min).Add(offset), draw.Over, nil)
	} else {
		for y := 0; y < 550; y++ {
			for x := 0; x < 550; x++ {
				col := orange
				switch {
				case (x-275)*(x-275)+(y-275)*(y-275) < 149*149:
					col = ink
				case 3*x+2*y > 2270:
					col = mint
				case 3*x+2*y > 1900:
					col = ink
				case 3*x+2*y < 805:
					col = color.RGBA{255, 192, 113, 255}
				}
				dst.SetRGBA(150+x, 40+y, col)
			}
		}
	}
	var buf bytes.Buffer
	jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 88})
	return buf.Bytes()
}

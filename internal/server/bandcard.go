package server

// Link preview cards for the band page and the Uitagenda (O10). A chat app
// shows a large card only for an image of at least 600×315; the app icon
// (512×512) gave a bare link. As the release card (releasepreview.go), the
// card is made here from what the band itself made public: the group photo,
// else the logo, else the same drawn sleeve. Nothing leaves the server.
//
//	GET /p/{slug}/og.jpg       the band page's card (1200×630 JPEG)
//	GET /uitagenda/og.jpg      the Uitagenda's card (the brand, fixed)

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"golang.org/x/image/draw"

	"github.com/stronk-dev/akkoord/web"
)

const cardW, cardH = 1200, 630

// bandCardKey: which public picture the card shows, by its version, so a new
// photo or logo (or switching them off) makes a new card and a new URL.
func bandCardKey(logoOn bool, photo, logo int64) string {
	switch {
	case logoOn && photo != 0:
		return "photo-" + strconv.FormatInt(photo, 10)
	case logoOn && logo != 0:
		return "logo-" + strconv.FormatInt(logo, 10)
	}
	return "art"
}

func (s *server) publicCard(w http.ResponseWriter, r *http.Request) {
	ws, p, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		notFoundPage(w, r)
		return
	}
	key := bandCardKey(p.Public.Logo, b.Photo, b.Logo)
	cache := &s.bandCards
	cache.Lock()
	stored, gen := cache.items[ws], cache.generation
	cache.Unlock()
	data := stored.data
	if data == nil || stored.key != key {
		data = nil
		switch {
		case strings.HasPrefix(key, "photo-"):
			if _, pic, _, err := s.st.BandPhoto(ctx, ws); err == nil {
				data = photoCardJPEG(pic)
			}
		case strings.HasPrefix(key, "logo-"):
			if _, pic, _, err := s.st.BandLogo(ctx, ws); err == nil {
				data = releaseCardJPEG(pic)
			}
		}
		if data == nil {
			data = releaseCardJPEG(nil)
		}
		cache.Lock()
		if gen == cache.generation {
			if cache.items == nil || len(cache.items) >= 24 {
				cache.items = make(map[int64]releaseCard)
			}
			cache.items[ws] = releaseCard{key, data}
		}
		cache.Unlock()
	}
	serveCard(w, data)
}

// serveCard: short and private caching, like a social picture, so a page
// taken offline or a photo switched off is soon gone from caches too.
func serveCard(w http.ResponseWriter, data []byte) {
	h := w.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Cache-Control", "private, max-age=300")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Content-Length", strconv.Itoa(len(data)))
	w.Write(data)
}

// photoCardJPEG fills the card with the group photo, cropped to 1200×630
// around its middle (a little above, where faces are). nil when the photo
// does not decode.
func photoCardJPEG(pic []byte) []byte {
	src, _, err := image.Decode(bytes.NewReader(pic))
	if err != nil {
		return nil
	}
	b := src.Bounds()
	if b.Dx() < 2 || b.Dy() < 2 {
		return nil
	}
	crop := b
	if b.Dx()*cardH > b.Dy()*cardW { // wider than the card: trim the sides
		cw := b.Dy() * cardW / cardH
		crop.Min.X += (b.Dx() - cw) / 2
		crop.Max.X = crop.Min.X + cw
	} else { // taller: keep the upper middle
		ch := b.Dx() * cardH / cardW
		crop.Min.Y += (b.Dy() - ch) * 2 / 5
		crop.Max.Y = crop.Min.Y + ch
	}
	dst := image.NewRGBA(image.Rect(0, 0, cardW, cardH))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, crop, draw.Src, nil)
	return cardJPEG(dst)
}

// cardJPEG keeps a card under the 600 KB some apps allow for a preview.
func cardJPEG(img image.Image) []byte {
	var buf bytes.Buffer
	for _, q := range []int{86, 74, 60} {
		buf.Reset()
		jpeg.Encode(&buf, img, &jpeg.Options{Quality: q})
		if buf.Len() < 500*1024 {
			break
		}
	}
	return buf.Bytes()
}

var agendaCard = sync.OnceValue(func() []byte { return agendaCardJPEG() })

func (s *server) agendaPreview(w http.ResponseWriter, r *http.Request) {
	if !s.publicAgendaOn(r) {
		agendaNotFound(w, r)
		return
	}
	serveCard(w, agendaCard())
}

// agendaCardJPEG: the mascot beside a calendar sheet in the Uitagenda's
// colours. No text: the title and description travel in the meta tags.
func agendaCardJPEG() []byte {
	dst := image.NewRGBA(image.Rect(0, 0, cardW, cardH))
	cream := color.RGBA{255, 247, 236, 255}
	wood := color.RGBA{42, 29, 22, 255}
	red := color.RGBA{226, 70, 44, 255}
	tile := color.RGBA{255, 241, 224, 255}
	line := color.RGBA{234, 223, 210, 255}
	draw.Draw(dst, dst.Bounds(), image.NewUniform(cream), image.Point{}, draw.Src)
	if f, err := web.Files.Open("brand/akkoord-logo-512.png"); err == nil {
		if logo, err := png.Decode(f); err == nil {
			draw.CatmullRom.Scale(dst, image.Rect(90, 85, 550, 545), logo, logo.Bounds(), draw.Over, nil)
		}
		f.Close()
	}
	rect := func(x0, y0, x1, y1, radius int, c color.RGBA) {
		for y := y0; y < y1; y++ {
			for x := x0; x < x1; x++ {
				dx, dy := 0, 0
				if x < x0+radius {
					dx = x0 + radius - x
				} else if x >= x1-radius {
					dx = x - (x1 - radius - 1)
				}
				if y < y0+radius {
					dy = y0 + radius - y
				} else if y >= y1-radius {
					dy = y - (y1 - radius - 1)
				}
				if dx*dx+dy*dy <= radius*radius {
					dst.SetRGBA(x, y, c)
				}
			}
		}
	}
	// The sheet: a shadow, the page, a header band with two rings, a 7×4 grid
	// of days with three marked as evenings out.
	rect(628, 128, 1118, 548, 28, line)
	rect(620, 116, 1110, 536, 28, color.RGBA{255, 255, 255, 255})
	rect(620, 116, 1110, 206, 28, red)
	rect(620, 180, 1110, 206, 0, red)
	rect(712, 92, 736, 150, 12, wood)
	rect(994, 92, 1018, 150, 12, wood)
	for row := 0; row < 4; row++ {
		for col := 0; col < 7; col++ {
			x, y := 648+col*64, 228+row*74
			c := tile
			switch row*7 + col {
			case 5, 13, 26:
				c = red
			case 9, 20:
				c = wood
			}
			rect(x, y, x+52, y+60, 10, c)
		}
	}
	return cardJPEG(dst)
}

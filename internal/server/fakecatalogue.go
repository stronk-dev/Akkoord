package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// A synthetic MusicBrainz core export: two invented recordings, one with an
// ISRC and one with a Spotify link. Built with tar and bzip2 by hand.
const fakeExport = "QlpoOTFBWSZTWY19HskAAdl/19bwAYBAA//wJB9DMP/v3+AIAAQACAAACAAEAAhAAbwFUDSp7UTJtIDTTR6TIyAAMg0GgZDmAAmTAAmEwTCGAIwAcwAEyYAEwmCYQwBGABJIU8mgIaFNpphQZNPRPKeU9NTEAep04C4penDc+/IjPReJgxAwgapIANHVoZ3XIBeYqSQkhgE0OUuGn86xxCiXGOCvA7mz5wqBdQLGJhVoc9ERaLJsUYLuTfY52QdzxQP1H127HLsbK2dFwhdbGNhITZa4YxdwmBcd314cvKIqwTCsFTstwAsXhneL+PYmafD6VVCqFMKxMeNWvVv2Rsj3/A7cLrBSkLlkq0+N0c1tOsTEZEro3IuyoqE8VLCpprMkhR4xFmvdlspyZbaZQRQKcrH231OFhm6aV1E7IvxzdZXngaqqv8zOZAeOpgQRnLJKuCUFPqTNvcF0Ngo1oXxhb2G0UYXSPeV89R6NvvlQ/2u1VwYk68XnKLW+yg8m+4vwONgpIjtpaeYCbQ+Ao1ooI64hNDILTl5VgToZYhd8baKKacUv8Kea1xAeMK0xf06PFvvvkSNesT+GewVsHug9Ud88J6lAp1bcZEXcJ1aVeKdkBdvYK6HQVvQXuN3EQH/F3JFOFCQjX0eyQA=="

// fakeReleases answers the dataset hosts with the synthetic export, so both
// the local builder and the stand-in worker run the real download and build
// code without a network. Every other request fails.
func fakeReleases() *http.Client {
	archive, _ := base64.StdEncoding.DecodeString(fakeExport)
	const base = "https://ftp.musicbrainz.org/pub/musicbrainz/data/fullexport/"
	return &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		var b []byte
		switch r.URL.String() {
		case base + "LATEST":
			b = []byte("20261201-000000")
		case base + "20261201-000000/SHA256SUMS":
			b = []byte(fmt.Sprintf("%x *mbdump.tar.bz2", sha256.Sum256(archive)))
		case base + "20261201-000000/mbdump.tar.bz2":
			if r.Header.Get("Range") != "" {
				return &http.Response{StatusCode: 416, Body: io.NopCloser(strings.NewReader(""))}, nil
			}
			b = archive
		default:
			return &http.Response{StatusCode: 404, Body: io.NopCloser(strings.NewReader(""))}, nil
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b)), ContentLength: int64(len(b))}, nil
	})}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func fakeFree(string) (uint64, bool) { return 45 << 30, true }

// fakeCatalogueWorker runs the worker's catalogue service in process, in
// place of the private link. A file next to its directory pauses it.
type fakeCatalogueWorker struct {
	svc     *catalogue.Service
	pause   string
	revoked atomic.Bool
}

func (f *fakeCatalogueWorker) HasCatalogue() bool {
	_, err := os.Stat(f.pause)
	return err != nil && !f.revoked.Load()
}

// revoke stands in for Toegang intrekken on a test instance: the worker is
// gone for good and the catalogue follows the real revocation path.
func (f *fakeCatalogueWorker) revoke(s *server) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		f.revoked.Store(true)
		s.catalogueRevoked(r.Context())
		s.adminChanged()
		w.WriteHeader(204)
	}
}
func (f *fakeCatalogueWorker) Catalogue(ctx context.Context, op string, body []byte) ([]byte, error) {
	if !f.HasCatalogue() {
		return nil, recstore.ErrUnavailable
	}
	out, code := f.svc.Handle(ctx, op, body)
	switch code {
	case "":
		return out, nil
	case "stale":
		return nil, vaultlink.ErrStale
	case "refused":
		return nil, vaultlink.ErrRefused
	case "conflict":
		return nil, vaultlink.ErrIntegrity
	}
	return nil, recstore.ErrUnavailable
}

// WithFakeCatalogueWorker is for TEST INSTANCES ONLY: a stand-in storage
// worker that offers the catalogue, and synthetic dataset downloads for
// both sides. Touch <data>.catalogue-worker.paused to take it offline.
func WithFakeCatalogueWorker(dataPath string) Option {
	return func(s *server) {
		dir := catalogueDir(dataPath)
		if dir == "" {
			return
		}
		dir += "-worker"
		svc, err := catalogue.OpenService(dir, 50<<30, fakeFree)
		if err != nil {
			slog.Error("fake catalogue worker unavailable", "err", err)
			return
		}
		svc.HTTP = fakeReleases()
		s.catalogueHTTP, s.catalogueFree = svc.HTTP, fakeFree
		s.catRemote = &fakeCatalogueWorker{svc: svc, pause: dir + ".paused"}
		s.catalogueTick = time.Second
	}
}

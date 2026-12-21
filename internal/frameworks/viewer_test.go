package frameworks_test

import (
	"testing"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
)

func TestViewer(t *testing.T) {
	f := fwfake.New()
	api, err := fw.New(fwfake.Endpoint, "test", f)
	if err != nil {
		t.Fatal(err)
	}
	for protocol, path := range map[string]string{"HLS": "/hls/index.m3u8", "WHEP": "/whep/stream"} {
		got, err := api.Viewer(t.Context(), "opaque", protocol, "short", "https://app.test")
		if err != nil || got != "https://playback.test"+path {
			t.Fatal(protocol, got, err)
		}
	}
	for _, args := range [][3]string{{"id", "WHIP", "short"}, {"", "WHEP", "short"}, {"id", "HLS", ""}} {
		if _, err := api.Viewer(t.Context(), args[0], args[1], args[2], ""); err != fw.Invalid {
			t.Fatal("invalid viewer request", err)
		}
	}
	if len(f.Calls) != 2 {
		t.Fatal("invalid requests sent")
	}
	f.Fail = 403
	if url, err := api.Viewer(t.Context(), "id", "HLS", "expired", ""); url != "" || err != fw.Auth {
		t.Fatal("resolver failure", url, err)
	}
}

package server

import "testing"

func TestWatchOrigin(t *testing.T) {
	for raw, want := range map[string]string{
		"https://playback.test/live?fwjwt=short":       "https://playback.test",
		"https://[::1]:9443/p":                         "https://[::1]:9443",
		"http://playback.test/":                        "",
		"https://viewer@playback.test/":                "",
		"https://*.test/":                              "",
		"https://playback.test;/":                      "",
		"https://playback.test:443;script-src/":        "",
		"https://playback.test/%20?more=*.example.org": "https://playback.test",
	} {
		if got := watchOrigin(raw); got != want {
			t.Errorf("%q: got %q want %q", raw, got, want)
		}
	}
}

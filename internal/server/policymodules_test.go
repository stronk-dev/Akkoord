package server

import (
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestPrivacySettings(t *testing.T) {
	ts, st := setupWith(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	a := joined(t, ts, st, ws, "Rosa")
	makeAdmin(t, st, a)
	out := newClient(t, ts.URL)
	page := func() string { _, b, _ := out.raw("GET", "/privacy", nil, nil); return string(b) }
	initial := page()
	if !strings.Contains(initial, "pushdienst van je browsermaker") || !strings.Contains(initial, "Deezer") || strings.Contains(initial, "mailserver van de beheerder") || strings.Contains(initial, "Spotify koppelt") || strings.Contains(initial, "haal deze") || strings.Contains(initial, "{{") {
		for _, key := range []string{"pushdienst van je browsermaker", "Deezer", "mailserver van de beheerder", "Spotify koppelt", "haal deze", "{{"} {
			t.Logf("%s: %v", key, strings.Contains(initial, key))
		}
		t.FailNow()
	}
	if strings.Contains(initial, "Openbaar luisteren") || !strings.Contains(initial, "Geheime luisterlinks") {
		t.Fatal("the public directory starts off, private preview links remain available")
	}
	if err := st.SetPublicDiscover(ctx, store.CLI, true); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSecretCaps(ctx, store.CLI, st.SecretCaps(ctx), store.SecretCaps{Days: 7, Plays: 24}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPush(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPublicAgenda(ctx, store.CLI, false); err != nil {
		t.Fatal(err)
	}
	set := func(key, raw string) {
		if _, err := st.DB.Exec("INSERT OR REPLACE INTO server_settings(key,value) VALUES(?,?)", key, raw); err != nil {
			t.Fatal(err)
		}
	}
	set("song_lookup", `{"SpotifyID":"demo","SpotifySecret":"secret-example","YouTubeKey":"test-api","Deezer":false}`)
	set("spotify_link", `{"on":true}`)
	set(keyMailRelay, `{"host":"mail.example.org","port":465,"mode":"tls","from":"post@example.org","test_ok":true,"digest":true}`)
	changed := page()
	for _, missing := range []string{"pushdienst van je browsermaker", "Meldingen op je apparaat", "Openbare agenda", "Deezer", "secret-example", "mail.example.org", "test-api"} {
		if strings.Contains(changed, missing) {
			t.Errorf("unexpected %q", missing)
		}
	}
	for _, want := range []string{"Openbaar luisteren", "7 dagen en 24 luisterbeurten", "Spotify koppelt", "YouTube Data API", "mailserver van de beheerder", "weekoverzicht"} {
		if !strings.Contains(changed, want) {
			t.Errorf("missing %q", want)
		}
	}
	custom := "Eigen tekst.\n- **Meldingen op je apparaat** staan aan."
	want(t, a.do("PUT", "/api/admin/policies/privacy", map[string]string{"text": custom}, nil), 204)
	var policies []struct {
		Key, Text, Template string
		Differences         []string
		Destinations        []policyDestination
	}
	want(t, a.do("GET", "/api/admin/policies", nil, &policies), 200)
	for _, p := range policies {
		if p.Key == "privacy" {
			if p.Text != custom || !strings.Contains(page(), "Eigen tekst.") || !strings.Contains(strings.Join(p.Differences, " "), "Push op apparaten staat uit") || !strings.Contains(p.Template, "YouTube Data API") {
				t.Errorf("saved text or flags: %v", p.Differences)
			}
			for _, d := range p.Destinations {
				if d.Host.Host == "api.deezer.com" && !d.Enabled {
					return
				}
			}
		}
	}
	t.Fatal("missing disabled lookup host")
}

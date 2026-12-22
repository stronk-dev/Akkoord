package store

import "testing"

// The card refuses what looks like a secret and keeps where one is.
func TestLooksSecret(t *testing.T) {
	for _, v := range []string{
		"wachtwoord: kerstboom2026", "root password=Hunter22", "API key: abc", "pin = 1234",
		"6Jq0ZbT1yYx/3mVv9u+PZkq2N4hR8wLcE5sA7dF0gHI=", // base64 of 32 bytes
		"ABCD-1234-EFGH-5678-JKMN-9PQR-STVW",           // a recovery code
		"-----BEGIN OPENSSH PRIVATE KEY-----",
		"token ghp_8Fq2LmZx0rT5vW9yB3nK7cD1eA4hJ6sU",
		"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", // hex
	} {
		if !LooksSecret(v) {
			t.Errorf("not refused: %q", v)
		}
	}
	for _, v := range []string{
		"VPS bij een hoster in Amsterdam, 2 kernen",
		"/srv/akkoord/compose.yml en /srv/akkoord/.env op de VPS",
		"/home/anna/akkoord2026/deploy/docker/compose.yml",
		"In de wachtwoordkluis van de band (map Server)",
		"Het wachtwoord staat in Bitwarden, kluis Band",
		"De USB-schijf zit aan de VPS-host; kluis staat bij Bas thuis",
		"Anna, maandelijks van de bandrekening (± 6 euro)",
		"door Anna voor deze band ook voor onze zaal",
		"akkoord.example.org, registrar in Nederland, verloopt in maart 2027",
	} {
		if LooksSecret(v) {
			t.Errorf("refused, but only says where: %q", v)
		}
	}
}

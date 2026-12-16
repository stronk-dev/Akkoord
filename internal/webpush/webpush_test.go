package webpush

import (
	"bytes"
	"crypto/ecdh"
	"strings"
	"testing"
	"time"
)

func b(t *testing.T, s string) []byte {
	t.Helper()
	v, err := DecodeKey(s)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// RFC 8291 Appendix A: the whole message, byte for byte.
func TestRFC8291Vector(t *testing.T) {
	plain := b(t, "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24")
	if string(plain) != "When I grow up, I want to be a watermelon" {
		t.Fatalf("plaintext %q", plain)
	}
	asPriv := b(t, "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
	asPub := b(t, "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8")
	uaPub := b(t, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
	uaPriv := b(t, "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")
	salt := b(t, "DGv6ra1nlYgDCS1FRnbzlw")
	auth := b(t, "BTBZMqHH6r4Tts7J_aSIgg")
	cipherText := b(t, "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ")

	as, err := ecdh.P256().NewPrivateKey(asPriv)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(as.PublicKey().Bytes(), asPub) {
		t.Fatal("as_public does not match as_private")
	}
	// Intermediate values from the appendix.
	ua, _ := ecdh.P256().NewPrivateKey(uaPriv)
	secret, _ := ua.ECDH(as.PublicKey())
	if !bytes.Equal(secret, b(t, "kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs")) {
		t.Fatal("ecdh_secret")
	}
	cek, nonce, err := keys(secret, auth, salt, uaPub, asPub)
	if err != nil || !bytes.Equal(cek, b(t, "oIhVW04MRdy2XN9CiKLxTg")) || !bytes.Equal(nonce, b(t, "4h_95klXJ5E_qnoN")) {
		t.Fatalf("CEK %x / NONCE %x", cek, nonce)
	}

	got, err := encrypt(plain, uaPub, auth, as, salt)
	if err != nil {
		t.Fatal(err)
	}
	want := append(append(append(append([]byte{}, salt...), 0, 0, 0x10, 0, 65), asPub...), cipherText...)
	if !bytes.Equal(got, want) {
		t.Fatalf("message differs from RFC 8291 A:\n got %s\nwant %s", B64.EncodeToString(got), B64.EncodeToString(want))
	}
	back, err := Decrypt(got, ua, auth)
	if err != nil || !bytes.Equal(back, plain) {
		t.Fatalf("decrypt: %q %v", back, err)
	}
}

func TestEncryptRoundTrip(t *testing.T) {
	ua, _ := ecdh.P256().GenerateKey(nil)
	auth := bytes.Repeat([]byte{7}, 16)
	msg := []byte(`{"title":"De Wolven","body":"Anna noemde je in Algemeen"}`)
	a, err := Encrypt(msg, ua.PublicKey().Bytes(), auth)
	if err != nil {
		t.Fatal(err)
	}
	c, _ := Encrypt(msg, ua.PublicKey().Bytes(), auth)
	if bytes.Equal(a, c) {
		t.Fatal("two messages must use fresh keys and salts")
	}
	if bytes.Contains(a, []byte("Anna")) {
		t.Fatal("plaintext visible")
	}
	got, err := Decrypt(a, ua, auth)
	if err != nil || !bytes.Equal(got, msg) {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := Decrypt(a, ua, bytes.Repeat([]byte{8}, 16)); err == nil {
		t.Fatal("wrong auth secret decrypted")
	}
	if _, err := Encrypt(make([]byte, MaxPlaintext+1), ua.PublicKey().Bytes(), auth); err != ErrTooLong {
		t.Fatal("too long accepted")
	}
	if _, err := Encrypt(msg, []byte{4, 1, 2}, auth); err != ErrKey {
		t.Fatal("bad key accepted")
	}
}

func TestVAPID(t *testing.T) {
	k, err := NewKey()
	if err != nil {
		t.Fatal(err)
	}
	k2, err := ParseKey(KeyBytes(k))
	if err != nil || !bytes.Equal(PublicKey(k2), PublicKey(k)) {
		t.Fatal("stored key does not round-trip")
	}
	now := time.Now()
	h, err := Authorization(k, "https://fcm.googleapis.com/fcm/send/abc:def", "https://akkoord.example", now.Add(12*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	c, pub, err := Verify(h, now)
	if err != nil {
		t.Fatal(err)
	}
	if c.Aud != "https://fcm.googleapis.com" || c.Sub != "https://akkoord.example" || !bytes.Equal(pub, PublicKey(k)) {
		t.Fatalf("claims %+v", c)
	}
	if _, _, err := Verify(h, now.Add(13*time.Hour)); err == nil {
		t.Fatal("expired token verified")
	}
	// A tampered signature, or a different key in k=, fails.
	other, _ := NewKey()
	i := strings.Index(h, ", k=")
	if _, _, err := Verify(h[:i]+", k="+B64.EncodeToString(PublicKey(other)), now); err == nil {
		t.Fatal("verified against the wrong key")
	}
	bad := []byte(h)
	bad[i-3] ^= 1
	if _, _, err := Verify(string(bad), now); err == nil {
		t.Fatal("tampered signature verified")
	}
}

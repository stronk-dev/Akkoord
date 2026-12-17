// Package vaulttest creates disposable credentials for private loopback tests.
package vaulttest

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Certificates returns three credential directories. Both clients chain to
// the private test CA, but the server pins only the first one.
func Certificates(t testing.TB) (server, worker, alternate string) {
	t.Helper()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	write := func(dir, file, kind string, der []byte) {
		t.Helper()
		check(os.WriteFile(filepath.Join(dir, file), pem.EncodeToMemory(&pem.Block{Type: kind, Bytes: der}), 0600))
	}
	now := time.Now()
	ca := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "Akkoord isolated test CA"},
		NotBefore: now.Add(-time.Minute), NotAfter: now.Add(time.Hour),
		KeyUsage: x509.KeyUsageCertSign, IsCA: true, BasicConstraintsValid: true,
	}
	pub, signer, err := ed25519.GenerateKey(rand.Reader)
	check(err)
	root, err := x509.CreateCertificate(rand.Reader, ca, ca, pub, signer)
	check(err)
	server, worker, alternate = t.TempDir(), t.TempDir(), t.TempDir()
	for i, dir := range []string{server, worker, alternate} {
		cert := &x509.Certificate{
			SerialNumber: big.NewInt(int64(i) + 2), NotBefore: ca.NotBefore, NotAfter: ca.NotAfter,
			KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
		}
		if dir == server {
			cert.IPAddresses = []net.IP{net.IPv4(127, 0, 0, 1)}
			cert.ExtKeyUsage = []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}
		}
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		check(err)
		leaf, err := x509.CreateCertificate(rand.Reader, cert, ca, pub, signer)
		check(err)
		key, err := x509.MarshalPKCS8PrivateKey(priv)
		check(err)
		write(dir, "ca.pem", "CERTIFICATE", root)
		write(dir, "cert.pem", "CERTIFICATE", leaf)
		write(dir, "key.pem", "PRIVATE KEY", key)
		if dir == worker {
			write(server, "peer.pem", "CERTIFICATE", leaf)
		}
	}
	return server, worker, alternate
}
